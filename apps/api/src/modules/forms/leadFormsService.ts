import { createHash } from "node:crypto";
import { Prisma, prisma, withTenant, type TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord, ValidationError } from "../records/recordsService.js";
import { hashPropertyValue } from "../properties/propertiesService.js";
import { identifyVisitor } from "../tracking/trackingService.js";

/**
 * Honeypot spam protection (added 2026-12-19, see docs/ARCHITECTURE.md ->
 * "Honeypot spam protection for lead forms") - grounded in HubSpot
 * Community complaints that its own form spam filtering is "super lax"
 * even with its CAPTCHA toggle on, with users resorting to honeypot
 * fields as a workaround themselves. Free (no CAPTCHA vendor, no extra
 * click for a real visitor) - a hidden input a real browser never fills
 * in, but a naive bot that fills every field in a form will. The field
 * name is derived per-form (not a single fixed name like "website") so a
 * bot can't hardcode one honeypot name across every Nova-hosted form.
 */
export function honeypotFieldNameFor(formId: string): string {
  return `hp_${createHash("sha256").update(formId).digest("hex").slice(0, 12)}`;
}

export const DISPLAY_TYPES = ["inline", "popup", "slide_in", "banner"] as const;
export type LeadFormDisplayType = (typeof DISPLAY_TYPES)[number];

export const FIELD_RULE_OPERATORS = ["equals", "not_equals", "is_not_empty", "is_empty"] as const;
export type FieldRuleOperator = (typeof FIELD_RULE_OPERATORS)[number];
export interface FieldRule {
  /** The field this rule shows/hides. */
  fieldName: string;
  showWhen: { property: string; operator: FieldRuleOperator; value?: string };
}

/**
 * Conditional/dependent form fields (added 2026-12-19, see
 * docs/ARCHITECTURE.md -> "Conditional/dependent form fields") - validates
 * at the one place fieldRules can be set, same posture as
 * validateDisplayRules above. Unlike HubSpot (one rule per property,
 * gated behind Pro/Enterprise), there's no cap here and no tier to gate -
 * the only hard requirements are that both ends of every rule are real
 * fields on this form, a field doesn't gate itself, and there's no cycle
 * (A shows B, B shows A) that would make every field in the cycle
 * permanently hidden.
 */
function validateFieldRules(fieldNames: string[], fieldRules: FieldRule[] | undefined): void {
  if (!fieldRules) return;
  const validNames = new Set(fieldNames);
  const ruleByField = new Map<string, FieldRule>();

  for (const rule of fieldRules) {
    if (!validNames.has(rule.fieldName)) {
      throw new ValidationError(`fieldRules references unknown field "${rule.fieldName}".`);
    }
    if (!validNames.has(rule.showWhen.property)) {
      throw new ValidationError(`fieldRules references unknown trigger field "${rule.showWhen.property}".`);
    }
    if (rule.fieldName === rule.showWhen.property) {
      throw new ValidationError(`A field can't gate its own visibility ("${rule.fieldName}").`);
    }
    if (!FIELD_RULE_OPERATORS.includes(rule.showWhen.operator)) {
      throw new ValidationError(`fieldRules operator must be one of: ${FIELD_RULE_OPERATORS.join(", ")}.`);
    }
    if ((rule.showWhen.operator === "equals" || rule.showWhen.operator === "not_equals") && !rule.showWhen.value) {
      throw new ValidationError(`"${rule.showWhen.operator}" requires a value to compare against.`);
    }
    if (ruleByField.has(rule.fieldName)) {
      throw new ValidationError(`fieldRules has more than one rule for field "${rule.fieldName}".`);
    }
    ruleByField.set(rule.fieldName, rule);
  }

  // Cycle check: walk each field's dependency chain (fieldName -> its
  // trigger property -> that property's own trigger property -> ...);
  // if the walk revisits a node already on the current path, that's a
  // cycle.
  for (const startField of ruleByField.keys()) {
    const path = new Set<string>();
    let current: string | undefined = startField;
    while (current) {
      if (path.has(current)) {
        throw new ValidationError(`fieldRules has a cycle involving "${current}".`);
      }
      path.add(current);
      current = ruleByField.get(current)?.showWhen.property;
    }
  }
}

/** Multi-layer-aware: a dependent field whose own trigger field is itself
 * hidden is treated as hidden too (the user never saw the trigger field,
 * so its raw value - whatever it happens to hold - shouldn't count). No
 * depth limit needed - validateFieldRules already rejects cycles at
 * creation/update time. */
function evaluateFieldVisibility(
  fieldName: string,
  values: Record<string, string>,
  ruleByField: Map<string, FieldRule>,
  cache: Map<string, boolean>,
): boolean {
  if (cache.has(fieldName)) return cache.get(fieldName)!;
  const rule = ruleByField.get(fieldName);
  if (!rule) {
    cache.set(fieldName, true);
    return true;
  }
  const triggerVisible = evaluateFieldVisibility(rule.showWhen.property, values, ruleByField, cache);
  const rawValue = triggerVisible ? (values[rule.showWhen.property] ?? "") : "";
  let visible: boolean;
  switch (rule.showWhen.operator) {
    case "equals":
      visible = rawValue === rule.showWhen.value;
      break;
    case "not_equals":
      visible = rawValue !== rule.showWhen.value;
      break;
    case "is_not_empty":
      visible = rawValue !== "";
      break;
    case "is_empty":
      visible = rawValue === "";
      break;
  }
  cache.set(fieldName, visible);
  return visible;
}

export type LeadFormTriggerConfig =
  | { trigger: "time_delay"; delaySeconds: number }
  | { trigger: "scroll_percent"; percent: number }
  | { trigger: "exit_intent" };

/** Shared by createLeadForm and updateLeadFormDisplay - a bad
 * displayType/triggerConfig must be rejected at the one place either can
 * be set, not discovered later by the widget script silently doing
 * nothing on a tenant's live site. */
function validateDisplayRules(displayType: string, triggerConfig: unknown): asserts triggerConfig is LeadFormTriggerConfig | undefined {
  if (!DISPLAY_TYPES.includes(displayType as LeadFormDisplayType)) {
    throw new ValidationError(`displayType must be one of: ${DISPLAY_TYPES.join(", ")}`);
  }
  if (triggerConfig === undefined || triggerConfig === null) return;
  if (typeof triggerConfig !== "object") throw new ValidationError("triggerConfig must be an object.");
  const config = triggerConfig as Record<string, unknown>;
  if (config.trigger === "time_delay") {
    if (typeof config.delaySeconds !== "number" || config.delaySeconds <= 0) {
      throw new ValidationError("time_delay trigger requires a positive delaySeconds.");
    }
  } else if (config.trigger === "scroll_percent") {
    if (typeof config.percent !== "number" || config.percent <= 0 || config.percent > 100) {
      throw new ValidationError("scroll_percent trigger requires a percent between 1 and 100.");
    }
  } else if (config.trigger === "exit_intent") {
    // No further fields.
  } else {
    throw new ValidationError('trigger must be one of: time_delay, scroll_percent, exit_intent.');
  }
}

export async function listLeadForms(db: TenantDb, tenantId: string) {
  return db.leadForm.findMany({
    where: { tenantId },
    include: { objectType: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function createLeadForm(
  db: TenantDb,
  params: {
    tenantId: string;
    name: string;
    objectTypeName: string;
    fieldNames: string[];
    successMessage?: string;
    displayType?: string;
    triggerConfig?: LeadFormTriggerConfig;
    fieldRules?: FieldRule[];
    createdBy: string;
  },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const validNames = new Set(objectType.properties.map((p) => p.name));
  const fieldNames = params.fieldNames.filter((n) => validNames.has(n));

  const displayType = params.displayType ?? "inline";
  validateDisplayRules(displayType, params.triggerConfig);
  validateFieldRules(fieldNames, params.fieldRules);

  return db.leadForm.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: objectType.id,
      name: params.name,
      fieldNames,
      successMessage: params.successMessage,
      displayType,
      triggerConfig: displayType === "inline" || !params.triggerConfig ? undefined : params.triggerConfig,
      fieldRules:
        params.fieldRules && params.fieldRules.length > 0 ? (params.fieldRules as unknown as Prisma.InputJsonValue) : undefined,
      createdBy: params.createdBy,
    },
    include: { objectType: true },
  });
}

/** Editing a form's conditional field-visibility rules after creation -
 * its own endpoint, same "one concern per update function" shape as
 * updateLeadFormDisplay below (not bundled into it - display rules and
 * field rules are unrelated concerns that happen to live on the same
 * row). `fieldRules: null`/`[]` clears every rule (back to "every field
 * always visible"). */
export async function updateLeadFormFieldRules(db: TenantDb, params: { tenantId: string; formId: string; fieldRules: FieldRule[] | null }) {
  const form = await db.leadForm.findFirstOrThrow({ where: { id: params.formId, tenantId: params.tenantId } });
  const fieldNames = form.fieldNames as string[];
  validateFieldRules(fieldNames, params.fieldRules ?? undefined);

  return db.leadForm.update({
    where: { id: form.id },
    data: {
      fieldRules:
        params.fieldRules && params.fieldRules.length > 0 ? (params.fieldRules as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
    include: { objectType: true },
  });
}

/** Editing a form's display rules after creation - the only mutable
 * fields on a LeadForm today (name/fieldNames/successMessage have no
 * update path either, same scope-boundary reasoning as
 * pipelinesService.ts's updateStageRequiredProperties). `triggerConfig:
 * null` clears it (back to "show immediately"). */
export async function updateLeadFormDisplay(
  db: TenantDb,
  params: { tenantId: string; formId: string; displayType: string; triggerConfig: LeadFormTriggerConfig | null },
) {
  validateDisplayRules(params.displayType, params.triggerConfig);
  const form = await db.leadForm.findFirstOrThrow({ where: { id: params.formId, tenantId: params.tenantId } });
  return db.leadForm.update({
    where: { id: form.id },
    data: {
      displayType: params.displayType,
      triggerConfig: params.displayType === "inline" || !params.triggerConfig ? Prisma.JsonNull : params.triggerConfig,
    },
    include: { objectType: true },
  });
}

export async function deleteLeadForm(db: TenantDb, tenantId: string, formId: string) {
  await db.leadForm.deleteMany({ where: { id: formId, tenantId } });
}

/**
 * No session exists yet at this point (a site visitor's browser, not a
 * logged-in tenant member) - tenant scoping starts from the tenant's own
 * slug, same as publicPagesRoutes.ts and signup/login. Looked up via the
 * plain `prisma` client (not withTenant) for the same reason those do:
 * there is no tenant context to set yet, this IS how it gets established.
 */
export async function getPublicLeadForm(tenantSlug: string, formId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const form = await db.leadForm.findFirst({
      where: { id: formId, tenantId: tenant.id },
      include: { objectType: { include: { properties: true } } },
    });
    if (!form) return null;
    return { form, tenantId: tenant.id };
  });
}

/** Fire-and-forget from the public form routes - never blocks or fails the
 * form render/submission itself (analytics is best-effort, same philosophy
 * as pagesService.ts's recordPageView). `referrer`/`utm*` are captured once
 * at view/submit time from the request itself - see publicLeadFormRoutes.ts. */
export async function recordFormView(
  db: TenantDb,
  params: {
    tenantId: string;
    formId: string;
    isConversion?: boolean;
    /** Set when this row represents a submission dropped by the honeypot
     * check (see honeypotFieldNameFor above) rather than a real view or
     * conversion - lets getFormAnalytics surface a "blocked as spam"
     * count so the protection isn't invisible to the tenant. */
    isSpam?: boolean;
    referrer?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
  },
) {
  await db.leadFormView.create({
    data: {
      tenantId: params.tenantId,
      formId: params.formId,
      isConversion: params.isConversion ?? false,
      isSpam: params.isSpam ?? false,
      referrer: params.referrer || undefined,
      utmSource: params.utmSource || undefined,
      utmMedium: params.utmMedium || undefined,
      utmCampaign: params.utmCampaign || undefined,
    },
  });
}

/** Live-computed, never cached - same shape as pagesService.ts's
 * getPageAnalytics (byDay/bySource use the identical three-tier
 * attribution precedence: explicit utm_source, else the referrer's
 * hostname, else "direct"). */
export async function getFormAnalytics(db: TenantDb, tenantId: string, formId: string) {
  await db.leadForm.findFirstOrThrow({ where: { id: formId, tenantId } });

  const [totalViews, totalSubmissions, spamBlockedCount, recentViews] = await Promise.all([
    db.leadFormView.count({ where: { tenantId, formId, isConversion: false, isSpam: false } }),
    db.leadFormView.count({ where: { tenantId, formId, isConversion: true } }),
    db.leadFormView.count({ where: { tenantId, formId, isSpam: true } }),
    db.leadFormView.findMany({
      where: { tenantId, formId, isSpam: false, createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600_000) } },
      select: { createdAt: true, isConversion: true, utmSource: true, referrer: true },
    }),
  ]);

  const byDay = new Map<string, { views: number; submissions: number }>();
  const bySource = new Map<string, number>();
  for (const v of recentViews) {
    const day = v.createdAt.toISOString().slice(0, 10);
    const bucket = byDay.get(day) ?? { views: 0, submissions: 0 };
    if (v.isConversion) bucket.submissions += 1;
    else bucket.views += 1;
    byDay.set(day, bucket);

    let source = "direct";
    if (v.utmSource) {
      source = v.utmSource;
    } else if (v.referrer) {
      try {
        source = new URL(v.referrer).hostname;
      } catch {
        source = v.referrer;
      }
    }
    bySource.set(source, (bySource.get(source) ?? 0) + 1);
  }

  return {
    formId,
    totalViews,
    totalSubmissions,
    spamBlockedCount,
    conversionRate: totalViews > 0 ? totalSubmissions / totalViews : 0,
    byDay: Array.from(byDay.entries())
      .map(([day, counts]) => ({ day, ...counts }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    bySource: Array.from(bySource.entries())
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count),
  };
}

export async function submitLeadForm(params: {
  tenantId: string;
  formId: string;
  values: Record<string, string>;
  /** Present when the embedding page's tracking script stamped a visitor
   * id onto this form's iframe src (lib/trackingScript.ts) and
   * formRenderer.ts round-tripped it as a hidden field. De-anonymizes that
   * visitor onto whatever record this submission creates/updates - see
   * trackingService.ts's identifyVisitor. */
  visitorToken?: string;
  /** Same iframe-src-stamping mechanism as visitorToken above (the tracking
   * script copies these from the embedding page's own URL onto the form
   * iframe's src) - a direct, form-level fallback source for a newly
   * created Contact when no visitor history is available at all (e.g. the
   * form's embedding page has no tracking script on it). See
   * docs/ARCHITECTURE.md -> "UTM/source attribution on Contacts" for why
   * this and the visitor-history-based path in identifyVisitor coexist
   * rather than one replacing the other. */
  utmSource?: string;
}) {
  return withTenant(params.tenantId, async (db) => {
    const form = await db.leadForm.findFirstOrThrow({
      where: { id: params.formId, tenantId: params.tenantId },
      include: { objectType: { include: { properties: true } } },
    });
    const fieldNames = form.fieldNames as string[];

    // Hidden fields (per fieldRules) are dropped server-side too, not just
    // hidden in the rendered HTML - otherwise a direct POST to the submit
    // endpoint could set a value the visitor was never shown a control for.
    const fieldRules = (form.fieldRules as FieldRule[] | null) ?? undefined;
    const ruleByField = new Map<string, FieldRule>();
    for (const rule of fieldRules ?? []) ruleByField.set(rule.fieldName, rule);
    const visibilityCache = new Map<string, boolean>();

    const properties: Record<string, unknown> = {};
    for (const name of fieldNames) {
      if (!evaluateFieldVisibility(name, params.values, ruleByField, visibilityCache)) continue;
      const raw = params.values[name];
      if (raw !== undefined && raw !== "") properties[name] = raw;
    }

    // A returning visitor submitting the same form again with the same
    // unique value (almost always "email") must update their existing
    // record, not fail with a UniqueConstraintError - createRecord()'s
    // uniqueness check has no "or merge into the match" option, only
    // "reject". Checked against EVERY unique property this form actually
    // submits (not hardcoded to "email"), same generic posture as the rest
    // of this app's property system.
    const uniqueDefs = form.objectType.properties.filter((p) => p.isUnique);
    let existingRecordId: string | null = null;
    for (const def of uniqueDefs) {
      const value = properties[def.name];
      if (value === undefined) continue;
      const match = await db.propertyUniqueValue.findUnique({
        where: {
          objectTypeId_propertyName_valueHash: {
            objectTypeId: form.objectTypeId,
            propertyName: def.name,
            valueHash: hashPropertyValue(value),
          },
        },
      });
      if (match) {
        existingRecordId = match.recordId;
        break;
      }
    }

    const record = existingRecordId
      ? await updateRecord(db, {
          tenantId: params.tenantId,
          recordId: existingRecordId,
          properties,
          actorType: "SYSTEM",
          actorId: `lead_form:${form.id}`,
        })
      : await createRecord(db, {
          tenantId: params.tenantId,
          objectTypeId: form.objectTypeId,
          properties,
          actorType: "SYSTEM",
          actorId: `lead_form:${form.id}`,
        });

    // Only "contact" carries the original_utm_source/latest_utm_source
    // properties (seedDefaults.ts) - a form targeting some other object
    // type (e.g. "company") has nowhere meaningful to put this.
    if (form.objectType.name === "contact" && params.utmSource) {
      const existingProps = record.properties as Record<string, unknown>;
      await updateRecord(db, {
        tenantId: params.tenantId,
        recordId: record.id,
        properties: {
          latest_utm_source: params.utmSource,
          ...(existingProps.original_utm_source ? {} : { original_utm_source: params.utmSource }),
        },
        actorType: "SYSTEM",
        actorId: `lead_form:${form.id}`,
      }).catch(() => {});
    }

    if (params.visitorToken) {
      // Best-effort, same posture as every other analytics write in this
      // app - a tracking hiccup must never fail the form submission itself.
      await identifyVisitor(db, { tenantId: params.tenantId, visitorToken: params.visitorToken, recordId: record.id }).catch(
        () => {},
      );
    }

    return record;
  });
}
