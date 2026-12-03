/**
 * The embeddable tracking snippet itself - served as a real .js file (not
 * inline in an HTML response) so a tenant can drop a single <script> tag
 * onto their own external site. Deliberately minimal and defensive: every
 * browser API call is wrapped so a blocked/unavailable localStorage
 * (private browsing, strict cookie settings, an ancient browser) makes
 * tracking silently no-op rather than ever breaking the host page - this
 * script runs on OTHER people's websites, not Nova's own, so it has to earn
 * that trust the same way Google Analytics/Segment's own snippets do.
 *
 * Visitor identity lives in localStorage, not a cookie - scoped to the
 * TENANT's own site (this script executes first-party there), so it's
 * genuinely one persistent id across that visitor's sessions without
 * depending on third-party cookies at all (increasingly blocked by
 * browsers - see docs/ARCHITECTURE.md -> "Website visitor tracking" for why
 * this was chosen over the cookie approach older tools like this used).
 */
export function renderTrackingScript(params: { tenantSlug: string; apiUrl: string }): string {
  const tenantSlug = JSON.stringify(params.tenantSlug);
  const apiUrl = JSON.stringify(params.apiUrl);

  return `(function () {
  var TENANT = ${tenantSlug};
  var API = ${apiUrl};
  var STORAGE_KEY = "nova_visitor_" + TENANT;

  function getVisitorId() {
    try {
      var id = window.localStorage.getItem(STORAGE_KEY);
      if (!id) {
        id = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2));
        window.localStorage.setItem(STORAGE_KEY, id);
      }
      return id;
    } catch (e) {
      return null;
    }
  }

  var visitorId = getVisitorId();
  if (!visitorId) return;

  function send(path, body) {
    try {
      fetch(API + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(function () {});
    } catch (e) {}
  }

  var params = new URLSearchParams(window.location.search);
  send("/public/tracking/" + TENANT + "/event", {
    visitorToken: visitorId,
    url: window.location.href,
    referrer: document.referrer || null,
    utmSource: params.get("utm_source"),
    utmMedium: params.get("utm_medium"),
    utmCampaign: params.get("utm_campaign"),
  });

  // A plain-HTML lead form embed (publicLeadFormRoutes.ts) runs inside an
  // <iframe> served from Nova's own domain - a different origin than this
  // script, so it can't read STORAGE_KEY itself, and a cross-origin
  // iframe's own Referer header is truncated to just the parent ORIGIN by
  // default (Referrer-Policy: strict-origin-when-cross-origin), never the
  // full path/query - so the form's own GET request can't recover this
  // page's UTM params from Referer either. Stamp both the visitor id AND
  // this page's current UTM params onto the iframe's src as query params
  // instead, so the form submission can be attributed to this same visitor
  // (identify) AND carries a direct, form-level source fallback even
  // before that visitor is identified (leadFormsService.ts's
  // submitLeadForm) - see docs/ARCHITECTURE.md -> "UTM/source attribution
  // on Contacts".
  try {
    var frames = document.querySelectorAll('iframe[src*="/public/forms/"]');
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      try {
        var u = new URL(f.src, window.location.href);
        if (!u.searchParams.get("visitorToken")) {
          u.searchParams.set("visitorToken", visitorId);
        }
        if (!u.searchParams.get("utm_source") && params.get("utm_source")) {
          u.searchParams.set("utm_source", params.get("utm_source"));
        }
        f.src = u.toString();
      } catch (e) {}
    }
  } catch (e) {}

  // Exposed for a tenant's OWN form/signup JS to call directly, e.g.
  // nova.identify("visitor@example.com", "Visitor Name") right after their
  // own form's submit handler runs - the same capability HubSpot's _hsq
  // "identify" call provides.
  window.nova = window.nova || {};
  window.nova.identify = function (email, name) {
    send("/public/tracking/" + TENANT + "/identify", { visitorToken: visitorId, email: email, name: name });
  };
  // Exposed so a Nova-hosted page's own inline dynamic-content swap script
  // (pageRenderer.ts's renderPageHtml) can read the same visitor id without
  // duplicating the localStorage-read logic above.
  window.nova.visitorId = visitorId;
})();
`;
}
