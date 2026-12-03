import { Link } from "react-router-dom";
import { type ApiScope } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

/**
 * Zapier/Make.com/n8n setup guide (added 2026-12-04). This app cannot get
 * itself LISTED in any of those three platforms' app directories from
 * here - that needs an external, non-code developer-partner submission to
 * each platform, which only the tenant's own team can pursue later if they
 * want. What this page closes instead is the real gap: the private-app-
 * token/outgoing-webhook/incoming-webhook plumbing already fully works
 * with each platform's own generic connector (Zapier's "Webhooks by
 * Zapier", Make's "Webhooks"/"HTTP" modules, n8n's "Webhook" trigger /
 * "HTTP Request" node) - it was just buried as bare CRUD panels in
 * Settings with no guidance on how to actually wire it up. See
 * docs/ARCHITECTURE.md -> "Automation platforms guide (Zapier/Make/n8n)".
 */

/** Read-only, select-on-click code block - same convention as every other
 * copyable snippet in this app (BookingPages.tsx/Forms.tsx/
 * CustomTables.tsx's embed snippets), not a new clipboard-API pattern. */
function CodeBlock({ value, rows = 3 }: { value: string; rows?: number }) {
  return (
    <textarea
      readOnly
      rows={rows}
      className="embed-snippet"
      value={value}
      onClick={(e) => (e.target as HTMLTextAreaElement).select()}
    />
  );
}

/** A realistic example payload for POSTing a new record - built from the
 * `contact` object type's actual current properties on this tenant (not a
 * guessed/hardcoded shape), same "use the real object type" reasoning
 * Target Accounts' buying-committee role datalist uses for example values. */
function useExampleContactPayload(): string {
  const { objectTypes } = useObjectTypes();
  const contactType = objectTypes.find((t) => t.name === "contact");
  if (!contactType) return `{ "properties": { "email": "jane@example.com" } }`;

  const example: Record<string, string> = {};
  for (const p of contactType.properties) {
    if (p.fieldType === "EMAIL") example[p.name] = "jane@example.com";
    else if (p.fieldType === "PHONE") example[p.name] = "+15551234567";
    else if (p.name === "first_name") example[p.name] = "Jane";
    else if (p.name === "last_name") example[p.name] = "Doe";
  }
  return JSON.stringify({ properties: example }, null, 2);
}

const WEBHOOK_PAYLOAD_EXAMPLE = JSON.stringify(
  {
    eventType: "record.created",
    payload: {
      objectType: "contact",
      recordId: "b3f1b6b0-...",
      before: null,
      after: { first_name: "Jane", last_name: "Doe", email: "jane@example.com" },
    },
  },
  null,
  2,
);

const RECORD_SCOPE: ApiScope = "crm.write";

function OutboundSteps({ triggerStepName }: { triggerStepName: string }) {
  return (
    <ol>
      <li>
        Go to <Link to="/settings?tab=integrations">Settings → API &amp; Webhooks</Link> and create an{" "}
        <strong>Outgoing webhook</strong>, with the events you want (e.g. "record.created").
      </li>
      <li>
        Copy the URL {triggerStepName} gives you for its webhook-catching step, and paste it in as this subscription's URL.
      </li>
      <li>
        Copy the signing secret shown once at creation if you want to verify <code>X-Nova-Signature</code> on your end (an
        HMAC-SHA256 of the raw request body) - optional, but recommended for anything public-facing.
      </li>
      <li>Trigger the event in Nova once (e.g. create a test contact) so the platform can detect the payload shape automatically.</li>
    </ol>
  );
}

function InboundSteps({ actionStepName }: { actionStepName: string }) {
  const exampleBody = useExampleContactPayload();
  const recordsUrl = `${window.location.origin}/api/records/contact`;
  return (
    <>
      <p>Two ways to send data into Nova, depending on how much you need:</p>
      <h5>Simplest: just create a record (no auth needed)</h5>
      <ol>
        <li>
          Go to <Link to="/settings?tab=integrations">Settings → API &amp; Webhooks</Link>, create an{" "}
          <strong>Incoming webhook</strong> for the object type you want (e.g. Contacts).
        </li>
        <li>Point {actionStepName}'s request at that URL with a plain JSON body of properties - no token, no headers needed.</li>
      </ol>
      <h5>Full control: look up, update, or create via the real API</h5>
      <ol>
        <li>
          Go to <Link to="/settings?tab=integrations">Settings → API &amp; Webhooks</Link>, create a{" "}
          <strong>Private app token</strong> with at least the <code>{RECORD_SCOPE}</code> scope. Copy it now - it's only shown once.
        </li>
        <li>
          Set {actionStepName}'s request to <code>POST</code> <code>{recordsUrl}</code> with header{" "}
          <code>Authorization: Bearer &lt;your token&gt;</code> and a JSON body like:
        </li>
      </ol>
      <CodeBlock
        rows={6}
        value={`curl -X POST ${recordsUrl} \\\n  -H "Authorization: Bearer <your token>" \\\n  -H "Content-Type: application/json" \\\n  -d '${exampleBody.replace(/\n\s*/g, " ")}'`}
      />
    </>
  );
}

export function AutomationPlatforms() {
  return (
    <section>
      <h2>Zapier, Make.com &amp; n8n</h2>
      <p>
        None of these three platforms require Nova to be listed in their app directory before you can connect - each has its
        own generic webhook/HTTP tooling that works with any app's API today. Getting Nova into their official app
        directories is a separate, non-technical submission process to each platform (not something built here) - this page
        is the quick-start for connecting right now with what already exists.
      </p>
      <p>
        Everything below is built on the same three primitives, managed in{" "}
        <Link to="/settings?tab=integrations">Settings → API &amp; Webhooks</Link>: Private app tokens, Outgoing webhooks,
        and Incoming webhooks.
      </p>

      <hr />

      <h3>Zapier</h3>
      <p>Use Zapier's own built-in "Webhooks by Zapier" app - no custom Zapier integration needed.</p>
      <h4>Trigger a Zap when something happens in Nova</h4>
      <OutboundSteps triggerStepName={`Zapier's "Webhooks by Zapier → Catch Hook" trigger step`} />
      <p>Example payload Zapier will receive:</p>
      <CodeBlock rows={9} value={WEBHOOK_PAYLOAD_EXAMPLE} />
      <h4>Have a Zap create or update something in Nova</h4>
      <InboundSteps actionStepName={`Zapier's "Webhooks by Zapier → POST" action`} />

      <hr />

      <h3>Make.com</h3>
      <p>Use Make's built-in "Webhooks" and "HTTP" modules.</p>
      <h4>Trigger a scenario when something happens in Nova</h4>
      <OutboundSteps triggerStepName={`Make's "Webhooks → Custom webhook" trigger module`} />
      <p>Example payload Make will receive:</p>
      <CodeBlock rows={9} value={WEBHOOK_PAYLOAD_EXAMPLE} />
      <h4>Have a scenario create or update something in Nova</h4>
      <InboundSteps actionStepName={`Make's "HTTP → Make a request" module`} />

      <hr />

      <h3>n8n</h3>
      <p>Use n8n's built-in "Webhook" trigger node and "HTTP Request" node.</p>
      <h4>Trigger a workflow when something happens in Nova</h4>
      <OutboundSteps triggerStepName={`n8n's "Webhook" trigger node`} />
      <p>Example payload n8n will receive:</p>
      <CodeBlock rows={9} value={WEBHOOK_PAYLOAD_EXAMPLE} />
      <h4>Have a workflow create or update something in Nova</h4>
      <InboundSteps actionStepName={`n8n's "HTTP Request" node`} />
    </section>
  );
}
