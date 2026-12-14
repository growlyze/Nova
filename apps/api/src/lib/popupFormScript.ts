/**
 * The embeddable pop-up/slide-in/banner lead-form widget (added
 * 2026-12-14, see docs/ARCHITECTURE.md -> "Pop-up/slide-in lead-capture
 * forms with display rules") - same "served as a real .js file, every
 * browser API call defensively wrapped" posture as lib/trackingScript.ts,
 * since this also runs on a tenant's OWN external site, not Nova's.
 *
 * Deliberately does NOT duplicate trackingScript.ts's visitor-id/
 * localStorage logic - it reads `window.nova.visitorId`, set by that
 * script if it's also on the page (the common case; a tenant pairs the
 * tracking script with any form embed per Forms.tsx's own instructions).
 * Missing entirely is a normal, unidentified case, not an error - the
 * form iframe just loads without a visitorToken query param, same as a
 * plain inline embed with no tracking script on the page at all.
 */
export function renderPopupFormScript(params: {
  formId: string;
  formUrl: string;
  displayType: "popup" | "slide_in" | "banner";
  triggerConfig: unknown;
}): string {
  const formId = JSON.stringify(params.formId);
  const formUrl = JSON.stringify(params.formUrl);
  const displayType = JSON.stringify(params.displayType);
  const triggerConfig = JSON.stringify(params.triggerConfig ?? null);

  return `(function () {
  var FORM_ID = ${formId};
  var FORM_URL = ${formUrl};
  var DISPLAY_TYPE = ${displayType};
  var TRIGGER = ${triggerConfig};
  var DISMISS_KEY = "nova_popup_dismissed_" + FORM_ID;

  function dismissed() {
    try {
      return window.localStorage.getItem(DISMISS_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function remember() {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch (e) {}
  }

  function buildIframeSrc() {
    var src = FORM_URL;
    try {
      if (window.nova && window.nova.visitorId) {
        src += (src.indexOf("?") === -1 ? "?" : "&") + "visitorToken=" + encodeURIComponent(window.nova.visitorId);
      }
    } catch (e) {}
    return src;
  }

  function show() {
    if (dismissed() || document.getElementById("nova-popup-" + FORM_ID)) return;

    var container = document.createElement("div");
    container.id = "nova-popup-" + FORM_ID;

    var box = document.createElement("div");
    var closeBtn = document.createElement("button");
    closeBtn.textContent = "\\u00D7";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.onclick = function () {
      remember();
      container.parentNode && container.parentNode.removeChild(container);
    };

    var iframe = document.createElement("iframe");
    iframe.src = buildIframeSrc();
    iframe.style.border = "none";
    iframe.style.width = "100%";
    iframe.style.height = "100%";

    if (DISPLAY_TYPE === "popup") {
      container.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:999999;";
      box.style.cssText = "position:relative;background:#fff;border-radius:8px;width:min(420px,90vw);height:min(480px,85vh);box-shadow:0 10px 40px rgba(0,0,0,0.25);";
      closeBtn.style.cssText = "position:absolute;top:6px;right:10px;border:none;background:none;font-size:1.5rem;line-height:1;cursor:pointer;color:#444;z-index:1;";
    } else if (DISPLAY_TYPE === "slide_in") {
      container.style.cssText = "position:fixed;bottom:16px;right:16px;z-index:999999;";
      box.style.cssText = "position:relative;background:#fff;border-radius:8px;width:min(340px,90vw);height:420px;box-shadow:0 6px 24px rgba(0,0,0,0.2);";
      closeBtn.style.cssText = "position:absolute;top:4px;right:8px;border:none;background:none;font-size:1.3rem;line-height:1;cursor:pointer;color:#444;z-index:1;";
    } else {
      // banner
      container.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:999999;";
      box.style.cssText = "position:relative;background:#fff;width:100%;height:90px;box-shadow:0 -4px 16px rgba(0,0,0,0.15);";
      closeBtn.style.cssText = "position:absolute;top:50%;right:10px;transform:translateY(-50%);border:none;background:none;font-size:1.3rem;line-height:1;cursor:pointer;color:#444;";
    }

    box.appendChild(closeBtn);
    box.appendChild(iframe);
    container.appendChild(box);
    document.body.appendChild(container);
  }

  function schedule() {
    if (dismissed()) return;
    if (!TRIGGER || TRIGGER.trigger === undefined) {
      show();
      return;
    }
    if (TRIGGER.trigger === "time_delay") {
      setTimeout(show, Math.max(0, TRIGGER.delaySeconds || 0) * 1000);
      return;
    }
    if (TRIGGER.trigger === "scroll_percent") {
      var onScroll = function () {
        var doc = document.documentElement;
        var scrolled = (window.scrollY + window.innerHeight) / Math.max(1, doc.scrollHeight) * 100;
        if (scrolled >= (TRIGGER.percent || 50)) {
          show();
          window.removeEventListener("scroll", onScroll);
        }
      };
      window.addEventListener("scroll", onScroll, { passive: true });
      return;
    }
    if (TRIGGER.trigger === "exit_intent") {
      var onMouseOut = function (e) {
        if (e.clientY <= 0) {
          show();
          document.removeEventListener("mouseout", onMouseOut);
        }
      };
      document.addEventListener("mouseout", onMouseOut);
      return;
    }
    show();
  }

  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule);
})();
`;
}
