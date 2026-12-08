import type { PageBlock } from "./pagesService.js";

/**
 * Goal-tagged starter templates (added 2026-12-09, see
 * docs/ARCHITECTURE.md -> "Landing page goal-tagged starter templates") -
 * HubSpot lets a new landing page start from a goal ("Collect leads",
 * "Promote content", "Coming soon", ...) instead of a blank canvas; this
 * mirrors that with a small, fixed set of goals, each seeding `blocks` at
 * creation time with a sensible starting layout built only from this
 * app's own existing block types (pagesService.ts's BLOCK_TYPES) - no new
 * rendering path, no block type pagesService.ts/pageRenderer.ts don't
 * already support. A "form"/"video" block is seeded with an empty id
 * (BlockList.tsx's existing per-type editor is how the tenant then picks
 * a real form/video) - same "placeholder block, wire it up after" posture
 * as creating one by hand already has.
 */
export const PAGE_GOALS = ["lead_generation", "click_through", "event_registration", "coming_soon", "thank_you"] as const;
export type PageGoal = (typeof PAGE_GOALS)[number];

export const PAGE_GOAL_LABELS: Record<PageGoal, string> = {
  lead_generation: "Collect leads",
  click_through: "Click-through",
  event_registration: "Event registration",
  coming_soon: "Coming soon",
  thank_you: "Thank you page",
};

function heading(text: string): PageBlock {
  return { type: "heading", level: 1, text };
}
function paragraph(text: string): PageBlock {
  return { type: "paragraph", text };
}

export const STARTER_BLOCKS_BY_GOAL: Record<PageGoal, PageBlock[]> = {
  lead_generation: [
    heading("Get your free guide"),
    paragraph("Tell us a little about yourself and we'll send it right over."),
    { type: "form", formId: "" },
  ],
  click_through: [
    heading("See it in action"),
    paragraph("A short pitch for whatever you're sending people here to check out."),
    { type: "button", text: "Learn more", href: "" },
  ],
  event_registration: [
    heading("Save your seat"),
    paragraph("Date, time, and why it's worth attending go here."),
    { type: "divider" },
    { type: "form", formId: "" },
  ],
  coming_soon: [heading("Something's coming"), paragraph("We're putting the finishing touches on this - check back soon.")],
  thank_you: [heading("Thank you!"), paragraph("We've got what we need - we'll be in touch shortly.")],
};

export function getStarterBlocksForGoal(goal: PageGoal): PageBlock[] {
  return STARTER_BLOCKS_BY_GOAL[goal];
}
