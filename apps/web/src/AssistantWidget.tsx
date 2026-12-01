import { useState } from "react";
import { useAssistantChat } from "./useAssistantChat.js";

/**
 * Always-visible floating AI entry point (bottom-right bubble + slide-up
 * panel), present on every authenticated screen via Layout.tsx - the actual
 * fix for "where is the AI, I can't see it". Before this, the assistant was
 * only reachable by navigating to a buried /assistant nav link; now it's
 * one click away from anywhere, the same pattern HubSpot's own Breeze AI
 * (and most other copilot-style assistants) use.
 */
export function AssistantWidget() {
  const [open, setOpen] = useState(false);
  const { aiMessage, setAiMessage, aiHistory, aiBusy, askAssistant, clearChat } = useAssistantChat();

  return (
    <div className="assistant-widget">
      {open && (
        <div className="assistant-widget-panel">
          <div className="assistant-widget-panel-header">
            <strong>AI Assistant</strong>
            <button type="button" className="assistant-widget-close" aria-label="Close" onClick={() => setOpen(false)}>
              ✕
            </button>
          </div>
          <div className="ai-transcript assistant-widget-transcript">
            {aiHistory.map((m, i) => (
              <p key={i} className={`ai-message ai-message-${m.role}`}>
                <strong>{m.role === "user" ? "You" : m.role === "assistant" ? "Assistant" : "Error"}:</strong> {m.content}
              </p>
            ))}
            {aiHistory.length === 0 && (
              <p>Ask it to create a contact, check your calendar, build a report, and more.</p>
            )}
          </div>
          <form onSubmit={askAssistant} className="assistant-widget-form">
            <input
              placeholder='e.g. "Create a contact named Jane Doe"'
              value={aiMessage}
              onChange={(e) => setAiMessage(e.target.value)}
            />
            <button type="submit" disabled={aiBusy || !aiMessage}>
              {aiBusy ? "..." : "Send"}
            </button>
            <button type="button" onClick={clearChat} disabled={aiBusy || aiHistory.length === 0}>
              Clear
            </button>
          </form>
        </div>
      )}
      <button
        type="button"
        className="assistant-widget-bubble"
        aria-label={open ? "Close AI assistant" : "Open AI assistant"}
        title="AI Assistant"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "✕" : "✨"}
      </button>
    </div>
  );
}
