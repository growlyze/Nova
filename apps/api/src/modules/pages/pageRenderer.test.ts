import { describe, expect, it } from "vitest";
import { renderPageHtml } from "./pageRenderer.js";

describe("renderPageHtml", () => {
  it("escapes text content so a tenant-authored block can't inject script", () => {
    const html = renderPageHtml(
      { title: "Test", blocks: [{ type: "heading", text: "<script>alert(1)</script>" }] },
      "test-tenant",
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("rejects a javascript: URL in a button href", () => {
    const html = renderPageHtml(
      { title: "Test", blocks: [{ type: "button", text: "Click", href: "javascript:alert(1)" }] },
      "test-tenant",
    );
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="#"');
  });

  it("allows a normal https URL in a button href", () => {
    const html = renderPageHtml(
      { title: "Test", blocks: [{ type: "button", text: "Visit", href: "https://example.com/page" }] },
      "test-tenant",
    );
    expect(html).toContain('href="https://example.com/page"');
  });

  it("renders every known block type", () => {
    const html = renderPageHtml(
      {
        title: "Test",
        blocks: [
          { type: "heading", text: "Hi", level: 1 },
          { type: "paragraph", text: "Body text" },
          { type: "image", url: "https://example.com/a.png", alt: "A" },
          { type: "button", text: "Go", href: "https://example.com" },
          { type: "divider" },
          { type: "spacer", height: 80 },
          { type: "html", html: "<div class=\"custom\">raw</div>" },
          {
            type: "columns",
            columns: [
              [{ type: "heading", text: "Left", level: 3 }],
              [{ type: "heading", text: "Right", level: 3 }],
            ],
          },
          { type: "form", formId: "form-123" },
          { type: "video", videoId: "video-456" },
        ],
      },
      "acme",
    );
    expect(html).toContain("<h1>Hi</h1>");
    expect(html).toContain("<p>Body text</p>");
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).toContain("<hr />");
    expect(html).toContain('style="height:80px"');
    expect(html).toContain('<div class="custom">raw</div>'); // unescaped, by design - see pageRenderer.ts
    expect(html).toContain("nova-columns");
    expect(html).toContain("<h3>Left</h3>");
    expect(html).toContain("<h3>Right</h3>");
    expect(html).toContain("/public/forms/acme/form-123");
    expect(html).toContain("/public/videos/acme/video-456");
  });

  it("renders a dynamic block's fallback visibly and match content in an inert template", () => {
    const html = renderPageHtml(
      {
        title: "Test",
        blocks: [
          {
            type: "dynamic",
            condition: { property: "lifecycle_stage", operator: "equals", value: "customer" },
            matchBlocks: [{ type: "heading", text: "Welcome back", level: 2 }],
            fallbackBlocks: [{ type: "heading", text: "Welcome", level: 2 }],
          },
        ],
      },
      "acme",
    );
    expect(html).toContain('<div data-nova-dynamic="nova-dyn-0">');
    expect(html).toContain("<h2>Welcome</h2>");
    expect(html).toContain('<template data-nova-dynamic-match="nova-dyn-0">');
    expect(html).toContain("<h2>Welcome back</h2>");
  });

  it("appends the tracking script and swap script only when a dynamic block is present", () => {
    const withoutDynamic = renderPageHtml({ title: "Test", blocks: [{ type: "paragraph", text: "Hi" }] }, "acme");
    expect(withoutDynamic).not.toContain("/public/tracking/acme/t.js");
    expect(withoutDynamic).not.toContain("data-nova-dynamic");

    const withDynamic = renderPageHtml(
      {
        title: "Test",
        blocks: [
          {
            type: "dynamic",
            condition: { property: "lifecycle_stage", operator: "equals", value: "customer" },
            matchBlocks: [],
            fallbackBlocks: [],
          },
        ],
      },
      "acme",
    );
    expect(withDynamic).toContain("/public/tracking/acme/t.js");
    expect(withDynamic).toContain("window.nova && window.nova.visitorId");
    expect(withDynamic).toContain('"id":"nova-dyn-0"');
    expect(withDynamic).toContain('"property":"lifecycle_stage"');
  });

  it("renders a raw button href when no pageId is given (blog posts never pass one)", () => {
    const html = renderPageHtml(
      { title: "Test", blocks: [{ type: "button", text: "Go", href: "https://example.com" }] },
      "acme",
    );
    expect(html).toContain('href="https://example.com/"');
    expect(html).not.toContain("/click?to=");
  });

  it("routes a button href through the click-tracking redirect when pageId is given", () => {
    const html = renderPageHtml(
      { title: "Test", blocks: [{ type: "button", text: "Go", href: "https://example.com/pricing" }] },
      "acme",
      undefined,
      undefined,
      "page-123",
    );
    expect(html).toContain('href="');
    expect(html).toContain("/public/pages/acme/page-123/click?to=");
    expect(html).toContain(encodeURIComponent("https://example.com/pricing"));
  });

  it("routes a button nested inside a columns block through click tracking too", () => {
    const html = renderPageHtml(
      {
        title: "Test",
        blocks: [{ type: "columns", columns: [[{ type: "button", text: "Go", href: "https://example.com" }], []] }],
      },
      "acme",
      undefined,
      undefined,
      "page-123",
    );
    expect(html).toContain("/public/pages/acme/page-123/click?to=");
  });

  it("escapes a </script>-containing condition value so it can't break out of the inline swap script", () => {
    const html = renderPageHtml(
      {
        title: "Test",
        blocks: [
          {
            type: "dynamic",
            condition: { property: "name", operator: "equals", value: "</script><script>alert(1)</script>" },
            matchBlocks: [],
            fallbackBlocks: [],
          },
        ],
      },
      "acme",
    );
    expect(html).not.toContain("</script><script>alert(1)</script>");
    expect(html).toContain("\\u003c/script>\\u003cscript>alert(1)\\u003c/script>");
  });
});
