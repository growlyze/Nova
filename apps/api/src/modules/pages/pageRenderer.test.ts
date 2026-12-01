import { describe, expect, it } from "vitest";
import { renderPageHtml } from "./pageRenderer.js";

describe("renderPageHtml", () => {
  it("escapes text content so a tenant-authored block can't inject script", () => {
    const html = renderPageHtml({
      title: "Test",
      blocks: [{ type: "heading", text: "<script>alert(1)</script>" }],
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("rejects a javascript: URL in a button href", () => {
    const html = renderPageHtml({
      title: "Test",
      blocks: [{ type: "button", text: "Click", href: "javascript:alert(1)" }],
    });
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="#"');
  });

  it("allows a normal https URL in a button href", () => {
    const html = renderPageHtml({
      title: "Test",
      blocks: [{ type: "button", text: "Visit", href: "https://example.com/page" }],
    });
    expect(html).toContain('href="https://example.com/page"');
  });

  it("renders every known block type", () => {
    const html = renderPageHtml({
      title: "Test",
      blocks: [
        { type: "heading", text: "Hi", level: 1 },
        { type: "paragraph", text: "Body text" },
        { type: "image", url: "https://example.com/a.png", alt: "A" },
        { type: "button", text: "Go", href: "https://example.com" },
        { type: "divider" },
      ],
    });
    expect(html).toContain("<h1>Hi</h1>");
    expect(html).toContain("<p>Body text</p>");
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).toContain("<hr />");
  });
});
