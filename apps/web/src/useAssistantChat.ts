import { useState } from "react";
import { api } from "./api.js";

export interface AssistantMessage {
  role: "user" | "assistant" | "error";
  content: string;
}

/** Shared chat state/logic behind both the full `/assistant` page and the
 * always-visible floating AssistantWidget - one real implementation, not
 * two copies of the same API-calling code to keep in sync. */
export function useAssistantChat() {
  const [aiMessage, setAiMessage] = useState("");
  const [aiHistory, setAiHistory] = useState<AssistantMessage[]>([]);
  const [aiBusy, setAiBusy] = useState(false);

  async function askAssistant(e: React.FormEvent) {
    e.preventDefault();
    const message = aiMessage;
    setAiHistory((h) => [...h, { role: "user", content: message }]);
    setAiMessage("");
    setAiBusy(true);
    try {
      const result = await api.askAssistant(message);
      setAiHistory((h) => [...h, { role: "assistant", content: result.reply }]);
    } catch (err) {
      setAiHistory((h) => [...h, { role: "error", content: err instanceof Error ? err.message : "Something went wrong" }]);
    } finally {
      setAiBusy(false);
    }
  }

  async function clearChat() {
    await api.clearAssistant();
    setAiHistory([]);
  }

  return { aiMessage, setAiMessage, aiHistory, aiBusy, askAssistant, clearChat };
}
