import { useAssistantChat } from "./useAssistantChat.js";

export function Assistant() {
  const { aiMessage, setAiMessage, aiHistory, aiBusy, askAssistant, clearChat } = useAssistantChat();

  return (
    <section>
      <h2>Ask the assistant</h2>
      <div className="ai-transcript">
        {aiHistory.map((m, i) => (
          <p key={i} className={`ai-message ai-message-${m.role}`}>
            <strong>{m.role === "user" ? "You" : m.role === "assistant" ? "Assistant" : "Error"}:</strong> {m.content}
          </p>
        ))}
        {aiHistory.length === 0 && <p>Ask it to create a contact, check your calendar, build a report, and more.</p>}
      </div>
      <form onSubmit={askAssistant}>
        <input
          placeholder='e.g. "Create a contact named Jane Doe, jane@acme.com"'
          value={aiMessage}
          onChange={(e) => setAiMessage(e.target.value)}
        />
        <button type="submit" disabled={aiBusy || !aiMessage}>
          {aiBusy ? "Thinking..." : "Send"}
        </button>
        <button type="button" onClick={clearChat} disabled={aiBusy || aiHistory.length === 0}>
          Clear chat
        </button>
      </form>
    </section>
  );
}
