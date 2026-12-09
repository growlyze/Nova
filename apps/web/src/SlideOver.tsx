import type { ReactNode } from "react";

/**
 * Shared right-hand slide-over panel for a settings "create" or "edit"
 * flow (inviting a user, creating a property, creating a permission set)
 * - see styles.css's own doc comment on .slide-over-backdrop for why this
 * replaced always-open inline forms throughout Settings.tsx.
 */
export function SlideOver({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="slide-over-backdrop" onClick={onClose}>
      <div className="slide-over" onClick={(e) => e.stopPropagation()}>
        <div className="slide-over-header">
          <h3>{title}</h3>
          <button type="button" className="btn-secondary slide-over-close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="slide-over-body">{children}</div>
      </div>
    </div>
  );
}
