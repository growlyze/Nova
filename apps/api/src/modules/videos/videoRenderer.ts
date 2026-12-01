import { escapeHtml, safeUrl } from "../../lib/html.js";

const DIRECT_VIDEO_EXTENSIONS = [".mp4", ".webm", ".ogg", ".ogv"];

function isDirectVideoFile(url: string): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return DIRECT_VIDEO_EXTENSIONS.some((ext) => pathname.endsWith(ext));
  } catch {
    return false;
  }
}

/** Embeds either a direct video file (<video>) or a platform embed URL
 * (<iframe> - YouTube/Vimeo/Wistia's own "/embed/..." player URL, NOT
 * their regular share/watch page URL, which refuses to be framed). A
 * documented simplification the admin UI's own hint text calls out. */
export function renderVideoHtml(params: { title: string; description?: string | null; embedUrl: string }): string {
  const player = isDirectVideoFile(params.embedUrl)
    ? `<video controls style="width:100%;border-radius:8px;"><source src="${safeUrl(params.embedUrl)}" /></video>`
    : `<iframe src="${safeUrl(params.embedUrl)}" title="${escapeHtml(params.title)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen style="width:100%;aspect-ratio:16/9;border:none;border-radius:8px;"></iframe>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(params.title)}</title>
<style>body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }</style>
</head>
<body>
<h1>${escapeHtml(params.title)}</h1>
${player}
${params.description ? `<p>${escapeHtml(params.description)}</p>` : ""}
</body>
</html>`;
}
