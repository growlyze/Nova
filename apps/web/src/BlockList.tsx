import { useState } from "react";
import { LIST_OPERATORS, type LeadFormDto, type ListOperator, type PageBlockDto, type VideoDto } from "./api.js";

const SIMPLE_BLOCK_TYPES: PageBlockDto["type"][] = ["heading", "paragraph", "image", "button", "divider", "spacer", "html", "form", "video"];

function emptyBlock(type: PageBlockDto["type"]): PageBlockDto {
  switch (type) {
    case "heading":
      return { type, text: "", level: 2 };
    case "paragraph":
      return { type, text: "" };
    case "image":
      return { type, url: "", alt: "" };
    case "button":
      return { type, text: "", href: "" };
    case "divider":
      return { type };
    case "spacer":
      return { type, height: 40 };
    case "html":
      return { type, html: "" };
    case "columns":
      return { type, columns: [[], []] };
    case "form":
      return { type, formId: "" };
    case "video":
      return { type, videoId: "" };
    case "dynamic":
      return { type, condition: { property: "", operator: "equals", value: "" }, matchBlocks: [], fallbackBlocks: [] };
  }
}

/**
 * A real drag-drop block canvas (added 2026-12-02 - see
 * docs/ARCHITECTURE.md -> "CMS page builder depth"), replacing the
 * original fixed up/down-arrow-only block list. Recursive: a "columns"
 * block's own columns are each rendered with a nested BlockList -
 * `allowColumns={false}` on that nested instance is what
 * pagesService.ts's validateBlocks also enforces server-side (no columns
 * inside columns), so the add-block picker here never even offers it one
 * level down, instead of letting a user build something the server would
 * then reject on save.
 *
 * Reordering uses native HTML5 drag-and-drop (no new dependency) PLUS
 * up/down buttons kept alongside it - drag alone is awkward on touch/
 * keyboard, and this is the one place in the app dense enough with
 * interactive children that losing keyboard reorder would be a real
 * regression, not just a style preference.
 *
 * "dynamic" (added 2026-12-02) is the other container block type, gated by
 * the same `allowColumns` flag as "columns" - both share the identical
 * one-level-deep nesting rule pagesService.ts's validateBlocks enforces
 * server-side, so neither offers itself (or the other) one level down.
 */
export function BlockList({
  blocks,
  onChange,
  allowColumns,
  forms,
  videos,
}: {
  blocks: PageBlockDto[];
  onChange: (blocks: PageBlockDto[]) => void;
  allowColumns: boolean;
  forms: LeadFormDto[];
  videos: VideoDto[];
}) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [newBlockType, setNewBlockType] = useState<PageBlockDto["type"]>("heading");
  const [newColumnCount, setNewColumnCount] = useState<2 | 3>(2);

  const blockTypes = allowColumns ? [...SIMPLE_BLOCK_TYPES, "columns" as const, "dynamic" as const] : SIMPLE_BLOCK_TYPES;

  function update(index: number, next: PageBlockDto) {
    onChange(blocks.map((b, i) => (i === index ? next : b)));
  }

  function remove(index: number) {
    onChange(blocks.filter((_, i) => i !== index));
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  function drop(targetIndex: number) {
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      setOverIndex(null);
      return;
    }
    const next = [...blocks];
    const [moved] = next.splice(dragIndex, 1);
    next.splice(targetIndex, 0, moved);
    onChange(next);
    setDragIndex(null);
    setOverIndex(null);
  }

  return (
    <div className="block-list">
      {blocks.map((block, index) => (
        <div
          key={index}
          className={`block-editor${overIndex === index ? " block-editor-drag-over" : ""}`}
          draggable
          onDragStart={() => setDragIndex(index)}
          onDragOver={(e) => {
            e.preventDefault();
            setOverIndex(index);
          }}
          onDragLeave={() => setOverIndex((cur) => (cur === index ? null : cur))}
          onDrop={() => drop(index)}
          onDragEnd={() => {
            setDragIndex(null);
            setOverIndex(null);
          }}
        >
          <div className="block-editor-header">
            <span className="block-drag-handle" title="Drag to reorder" aria-hidden="true">
              ⠿
            </span>
            <strong>{block.type}</strong>
            <span className="block-editor-actions">
              <button type="button" onClick={() => move(index, -1)} aria-label="Move up">
                ↑
              </button>
              <button type="button" onClick={() => move(index, 1)} aria-label="Move down">
                ↓
              </button>
              <button type="button" className="danger-button" onClick={() => remove(index)}>
                Remove
              </button>
            </span>
          </div>

          {(block.type === "heading" || block.type === "paragraph") && (
            <input placeholder="Text" value={block.text} onChange={(e) => update(index, { ...block, text: e.target.value })} />
          )}
          {block.type === "image" && (
            <>
              <input placeholder="Image URL" value={block.url} onChange={(e) => update(index, { ...block, url: e.target.value })} />
              <input placeholder="Alt text" value={block.alt ?? ""} onChange={(e) => update(index, { ...block, alt: e.target.value })} />
            </>
          )}
          {block.type === "button" && (
            <>
              <input placeholder="Button text" value={block.text} onChange={(e) => update(index, { ...block, text: e.target.value })} />
              <input placeholder="Link URL" value={block.href} onChange={(e) => update(index, { ...block, href: e.target.value })} />
            </>
          )}
          {block.type === "spacer" && (
            <label>
              Height (px)
              <input
                type="number"
                min={0}
                max={400}
                value={block.height ?? 40}
                onChange={(e) => update(index, { ...block, height: Number(e.target.value) })}
              />
            </label>
          )}
          {block.type === "html" && (
            <textarea
              placeholder="<div>Custom HTML</div>"
              rows={4}
              className="embed-snippet"
              value={block.html}
              onChange={(e) => update(index, { ...block, html: e.target.value })}
            />
          )}
          {block.type === "form" && (
            <select value={block.formId} onChange={(e) => update(index, { ...block, formId: e.target.value })}>
              <option value="">Select a form...</option>
              {forms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          {block.type === "video" && (
            <select value={block.videoId} onChange={(e) => update(index, { ...block, videoId: e.target.value })}>
              <option value="">Select a video...</option>
              {videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
            </select>
          )}
          {block.type === "columns" && (
            <div className="block-columns">
              {block.columns.map((col, colIndex) => (
                <div className="block-column" key={colIndex}>
                  <span className="nova-hint">Column {colIndex + 1}</span>
                  <BlockList
                    blocks={col}
                    onChange={(next) =>
                      update(index, { ...block, columns: block.columns.map((c, i) => (i === colIndex ? next : c)) })
                    }
                    allowColumns={false}
                    forms={forms}
                    videos={videos}
                  />
                </div>
              ))}
            </div>
          )}
          {block.type === "dynamic" && (
            <div className="block-dynamic">
              <span className="nova-hint">Show different content based on the visitor's record:</span>
              <div className="inline-form">
                <input
                  placeholder="Property (e.g. lifecycle_stage)"
                  value={block.condition.property}
                  onChange={(e) => update(index, { ...block, condition: { ...block.condition, property: e.target.value } })}
                />
                <select
                  value={block.condition.operator}
                  onChange={(e) =>
                    update(index, { ...block, condition: { ...block.condition, operator: e.target.value as ListOperator } })
                  }
                >
                  {LIST_OPERATORS.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
                {!["is_empty", "is_not_empty"].includes(block.condition.operator) && (
                  <input
                    placeholder="Value"
                    value={block.condition.value ?? ""}
                    onChange={(e) => update(index, { ...block, condition: { ...block.condition, value: e.target.value } })}
                  />
                )}
              </div>

              <span className="nova-hint">Shown when the condition matches:</span>
              <div className="block-column">
                <BlockList
                  blocks={block.matchBlocks}
                  onChange={(next) => update(index, { ...block, matchBlocks: next })}
                  allowColumns={false}
                  forms={forms}
                  videos={videos}
                />
              </div>

              <span className="nova-hint">Shown otherwise (also what search engines and first-time visitors see):</span>
              <div className="block-column">
                <BlockList
                  blocks={block.fallbackBlocks}
                  onChange={(next) => update(index, { ...block, fallbackBlocks: next })}
                  allowColumns={false}
                  forms={forms}
                  videos={videos}
                />
              </div>
            </div>
          )}
        </div>
      ))}

      <div className="inline-form">
        <select value={newBlockType} onChange={(e) => setNewBlockType(e.target.value as PageBlockDto["type"])}>
          {blockTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {newBlockType === "columns" && (
          <select value={newColumnCount} onChange={(e) => setNewColumnCount(Number(e.target.value) as 2 | 3)}>
            <option value={2}>2 columns</option>
            <option value={3}>3 columns</option>
          </select>
        )}
        <button
          type="button"
          onClick={() => {
            const block = emptyBlock(newBlockType);
            onChange([
              ...blocks,
              block.type === "columns" ? { ...block, columns: Array.from({ length: newColumnCount }, () => []) } : block,
            ]);
          }}
        >
          Add block
        </button>
      </div>
    </div>
  );
}
