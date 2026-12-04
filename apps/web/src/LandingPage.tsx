/**
 * Marketing landing page (added 2026-12-04) - what a brand-new visitor
 * sees before signing in or signing up, instead of going straight to the
 * bare AuthScreen form. See docs/ARCHITECTURE.md -> "Marketing landing
 * page" for the full reasoning, including why this deliberately has no
 * fake customer counts/logos/testimonials: this app has no real
 * customers yet, so unlike a real SaaS homepage's social-proof strip,
 * every claim here maps to something actually built and shipped in this
 * codebase - a "built differently" architecture section stands in for
 * social proof instead of fabricating any.
 */

const HUB_CARDS: { icon: string; name: string; bullets: [string, string] }[] = [
  {
    icon: "\u{1F9E9}",
    name: "Smart CRM",
    bullets: [
      "Custom properties, pipelines, and associations on every object - contacts, companies, deals, tickets, or anything you define.",
      "Live rollups, dedup tooling, CSV import/export, team-based permissions, a full audit log, and deal forecasting - all included.",
    ],
  },
  {
    icon: "\u{1F4E3}",
    name: "Marketing",
    bullets: [
      "Landing pages with custom themes and smart content, lead forms, email sequences and blasts, and lead scoring.",
      "SEO recommendations, A/B testing, a built-in blog, and NPS/CSAT surveys - no bolt-on tools required.",
    ],
  },
  {
    icon: "\u{1F4BC}",
    name: "Sales",
    bullets: [
      "Quotes with e-signature, a products catalog, and booking pages with automatic round-robin meeting assignment.",
      "Sales sequences, playbooks, and calling - built on the same records your whole team already works in.",
    ],
  },
  {
    icon: "\u{1F3A7}",
    name: "Service",
    bullets: [
      "A full help desk with ticket queues, automatic assignment rules, SLAs, and canned replies.",
      "A knowledge base, a live conversations inbox, and a customer portal - support that doesn't live in a separate tool.",
    ],
  },
  {
    icon: "\u{1F310}",
    name: "CMS & Pages",
    bullets: [
      "Build and host real pages with custom themes, smart/dynamic content blocks, and embeddable forms.",
      "The same SEO and A/B testing tools your marketing team already uses, applied directly to what you publish.",
    ],
  },
  {
    icon: "\u{2699}\u{FE0F}",
    name: "Operations & automation",
    bullets: [
      "A visual workflow builder - name it, pick a trigger, add actions - with sandboxed custom-code steps when you need them.",
      "A real REST API, signed webhooks, and private app tokens that connect to Zapier, Make.com, n8n, or anything else.",
    ],
  },
];

function NavBar({ onGetStarted, onLogin }: { onGetStarted: () => void; onLogin: () => void }) {
  return (
    <header className="landing-nav">
      <span className="landing-wordmark">Nova</span>
      <div className="landing-nav-actions">
        <button type="button" className="landing-btn-secondary" onClick={onLogin}>
          Log in
        </button>
        <button type="button" onClick={onGetStarted}>
          Get started free
        </button>
      </div>
    </header>
  );
}

export function LandingPage({ onGetStarted, onLogin }: { onGetStarted: () => void; onLogin: () => void }) {
  return (
    <div className="landing-page">
      <NavBar onGetStarted={onGetStarted} onLogin={onLogin} />

      <section className="landing-hero">
        <span className="landing-eyebrow">AI-Native CRM Platform</span>
        <h1 className="landing-hero-title">Run your whole business on one CRM that actually keeps up.</h1>
        <p className="landing-hero-subtitle">
          Marketing, sales, service, a website, and automation - on one generic, fully customizable data model, with an
          AI assistant built in from day one, not bolted on.
        </p>
        <div className="landing-cta-row">
          <button type="button" onClick={onGetStarted}>
            Get started free
          </button>
          <button type="button" className="landing-btn-secondary" onClick={onLogin}>
            Log in
          </button>
        </div>
      </section>

      <section className="landing-ai-spotlight">
        <div className="landing-ai-copy">
          <span className="landing-eyebrow landing-eyebrow-purple">Built-in AI Assistant</span>
          <h2>Tell it what you want done. It does it.</h2>
          <p>
            Nova's assistant lives right inside your CRM and can take real action on your records - not just answer
            questions about them. Create records, update properties, and more, in plain English.
          </p>
        </div>
        <div className="landing-ai-chat-mock" aria-hidden="true">
          <div className="landing-chat-bubble landing-chat-user">create 5 test contacts</div>
          <div className="landing-chat-bubble landing-chat-agent">
            Done - created 5 contacts. Want me to add them to a list or assign an owner?
          </div>
        </div>
      </section>

      <section className="landing-hub-grid-section">
        <h2 className="landing-section-title">Everything a growing team needs, in one place.</h2>
        <div className="landing-hub-grid">
          {HUB_CARDS.map((hub) => (
            <div key={hub.name} className="landing-hub-card">
              <span className="landing-hub-icon" aria-hidden="true">
                {hub.icon}
              </span>
              <strong>{hub.name}</strong>
              <ul>
                {hub.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="landing-built-different">
        <h2 className="landing-section-title">Built differently, from the ground up.</h2>
        <p>
          Most CRMs treat custom objects and custom fields as an upsell. In Nova, every object - Contacts, Companies,
          Deals, Tickets, or anything you create yourself - runs on the exact same engine: the same properties,
          pipelines, associations, permissions, and workflow triggers. There's no "custom object add-on" and no
          enterprise tier gating how far you can shape your own data. It's generic and tenant-definable from the
          first day you sign up.
        </p>
      </section>

      <section className="landing-final-cta">
        <h2>Get started - free.</h2>
        <button type="button" onClick={onGetStarted}>
          Get started free
        </button>
      </section>

      <footer className="landing-footer">
        <span className="landing-wordmark">Nova</span>
        <span className="landing-footer-tagline">One CRM. Every team. Built to keep up.</span>
        <span className="landing-footer-copyright">&copy; {new Date().getFullYear()} Nova.</span>
      </footer>
    </div>
  );
}
