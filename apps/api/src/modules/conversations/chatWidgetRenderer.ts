/**
 * The one public-facing embed in this app that ships real client-side
 * JavaScript (vanilla, no framework/bundler) - unlike lead forms/booking
 * pages, which are deliberately no-JS <form> pages, live message polling
 * is the entire point of a chat widget and can't be done without it. All
 * server-rendered values here are tenant-controlled config (the slug),
 * not visitor input, but still escaped on principle.
 */
export function renderChatWidgetHtml(params: { tenantSlug: string }): string {
  const base = `/public/chat/${encodeURIComponent(params.tenantSlug)}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Chat</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; display: flex; flex-direction: column; height: 100vh; color: #1a1a1a; }
  #messages { flex: 1; overflow-y: auto; padding: 0.75rem; display: flex; flex-direction: column; gap: 0.5rem; }
  .msg { max-width: 80%; padding: 0.5rem 0.75rem; border-radius: 10px; font-size: 0.9rem; line-height: 1.4; white-space: pre-wrap; word-break: break-word; }
  .msg.visitor { align-self: flex-end; background: #1a1a1a; color: #fff; }
  .msg.agent { align-self: flex-start; background: #f0f0f0; }
  #options { display: flex; flex-direction: column; gap: 0.4rem; align-self: flex-start; max-width: 80%; }
  #options button { padding: 0.45rem 0.75rem; border: 1px solid #1a1a1a; border-radius: 999px; background: #fff; color: #1a1a1a; font: inherit; font-size: 0.85rem; cursor: pointer; text-align: left; }
  #options button:hover { background: #1a1a1a; color: #fff; }
  #identify { display: flex; gap: 0.4rem; padding: 0.5rem; border-bottom: 1px solid #eee; }
  #identify input { flex: 1; min-width: 0; padding: 0.4rem; border: 1px solid #ccc; border-radius: 6px; font-size: 0.85rem; }
  #composer { display: flex; gap: 0.4rem; padding: 0.5rem; border-top: 1px solid #eee; }
  #composer input { flex: 1; padding: 0.5rem; border: 1px solid #ccc; border-radius: 6px; font: inherit; }
  #composer button { padding: 0.5rem 1rem; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; cursor: pointer; }
  #status { font-size: 0.75rem; color: #999; text-align: center; padding: 0.25rem; }
</style>
</head>
<body>
<div id="identify">
  <input id="name" type="text" placeholder="Your name (optional)" />
  <input id="email" type="email" placeholder="Your email (optional)" />
</div>
<div id="messages"></div>
<div id="status"></div>
<form id="composer">
  <input id="text" type="text" placeholder="Type a message..." autocomplete="off" required />
  <button type="submit">Send</button>
</form>
<script>
(function () {
  var BASE = ${JSON.stringify(base)};
  var STORAGE_KEY = "nova_chat_visitor_token";
  var visitorToken = localStorage.getItem(STORAGE_KEY);
  if (!visitorToken) {
    visitorToken = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
    localStorage.setItem(STORAGE_KEY, visitorToken);
  }

  var conversationId = null;
  var lastMessageAt = null;
  var messagesEl = document.getElementById("messages");
  var statusEl = document.getElementById("status");
  var nameEl = document.getElementById("name");
  var emailEl = document.getElementById("email");
  var textEl = document.getElementById("text");

  var optionsEl = null;

  function renderMessage(m) {
    var div = document.createElement("div");
    // BOT reads like an AGENT message (left-aligned, grey bubble) - the
    // visitor doesn't need the widget to visually distinguish a chatflow
    // reply from a human one, only the agent-side inbox does that.
    div.className = "msg " + (m.senderType === "VISITOR" ? "visitor" : "agent");
    div.textContent = m.body;
    messagesEl.appendChild(div);
    lastMessageAt = m.createdAt;
  }

  function clearOptions() {
    if (optionsEl) {
      optionsEl.remove();
      optionsEl = null;
    }
  }

  function renderOptions(options) {
    clearOptions();
    if (!options || options.length === 0) return;
    optionsEl = document.createElement("div");
    optionsEl.id = "options";
    options.forEach(function (o) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = o.label;
      btn.addEventListener("click", function () {
        selectOption(o.id);
      });
      optionsEl.appendChild(btn);
    });
    messagesEl.appendChild(optionsEl);
    scrollToBottom();
  }

  function selectOption(optionId) {
    clearOptions();
    fetch(BASE + "/" + conversationId + "/options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorToken: visitorToken, optionId: optionId }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error("option failed");
        return res.json();
      })
      .then(function (data) {
        renderMessage(data.visitorMessage);
        if (data.botMessage) renderMessage(data.botMessage);
        scrollToBottom();
        renderOptions(data.options);
      })
      .catch(function () {
        setStatus("Could not send - try again.");
      });
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function start() {
    fetch(BASE + "/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorToken: visitorToken, name: nameEl.value || undefined, email: emailEl.value || undefined }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error("start failed");
        return res.json();
      })
      .then(function (data) {
        conversationId = data.conversation.id;
        data.messages.forEach(renderMessage);
        renderOptions(data.options);
        scrollToBottom();
        setStatus("");
        poll();
      })
      .catch(function () {
        setStatus("Could not connect. Refresh to try again.");
      });
  }

  function poll() {
    if (!conversationId) return;
    var url = BASE + "/" + conversationId + "/messages?visitorToken=" + encodeURIComponent(visitorToken);
    if (lastMessageAt) url += "&after=" + encodeURIComponent(lastMessageAt);
    fetch(url)
      .then(function (res) {
        if (!res.ok) throw new Error("poll failed");
        return res.json();
      })
      .then(function (messages) {
        if (messages.length > 0) {
          messages.forEach(renderMessage);
          scrollToBottom();
        }
      })
      .catch(function () {
        // transient - next poll will retry
      })
      .finally(function () {
        setTimeout(poll, 3000);
      });
  }

  document.getElementById("composer").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!conversationId || !textEl.value.trim()) return;
    var body = textEl.value;
    textEl.value = "";
    // Typing instead of clicking tells the server to stop the chatflow
    // (see addVisitorMessage) - drop any buttons still shown so the
    // widget doesn't keep offering choices that no longer do anything.
    clearOptions();
    fetch(BASE + "/" + conversationId + "/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorToken: visitorToken, body: body }),
    })
      .then(function (res) {
        if (!res.ok) throw new Error("send failed");
        return res.json();
      })
      .then(function (m) {
        renderMessage(m);
        scrollToBottom();
      })
      .catch(function () {
        setStatus("Message failed to send - try again.");
      });
  });

  start();
})();
</script>
</body>
</html>`;
}
