"use strict";
(() => {
  const byId = (id) => document.getElementById(id);
  const panel = byId("chatPanel");
  const launcher = byId("chatLauncher");
  const composer = byId("chatComposer");
  const input = byId("chatInput");
  const transcript = byId("chatTranscript");
  const history = byId("chatHistoryPane");
  const historyToggle = byId("chatHistory");
  const stopButton = byId("chatStop");
  const sendButton = byId("chatSend");
  const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short" });
  const time = new Intl.DateTimeFormat("zh-CN", { timeStyle: "short" });
  const storageKey = "qinghe.chat.conversation";
  const openKey = "qinghe.chat.open";
  const markdown = window.markdownit({ html: false, breaks: true });
  // Keep model-provided links and images inert inside the customer workspace.
  markdown.renderer.rules.link_open = markdown.renderer.rules.link_close = () => "";
  markdown.renderer.rules.image = (tokens, index, options, env, renderer) =>
    markdown.utils.escapeHtml(renderer.renderInlineAsText(tokens[index].children, options, env));
  const prompts = ["为什么扣了两笔会员费？", "帮我看看最近的工单", "怎么关闭会员自动续费？"];
  const toolNames = {
    search_policies: "检索业务规则",
    query_transactions: "核对交易",
    query_loans: "查询合同",
    query_bills: "查询待还账单",
    query_products: "查询产品",
    query_holdings: "查询持仓",
    query_cases: "查询工单",
    query_account: "查询账户与设置",
    query_receipts: "查询回单",
    query_notices: "查询站内信",
    simulate_budget: "收支试算",
    preview_dispute: "预览交易争议",
    preview_extension: "预览还款延期",
    preview_redemption: "预览持仓赎回",
    preview_handoff: "预览人工交接",
    preview_action: "预览业务办理",
  };
  const cardLabels = {
    pending: "待确认",
    confirmed: "已确认",
    cancelled: "已取消",
    expired: "已过期，请重新提出办理请求",
    superseded: "已失效，请以新的对话内容为准",
    unavailable: "本次预览不可办理",
  };
  let available;
  let loaded = false;
  let conversations = [];
  let selected;
  let messages = [];
  let request = "";
  let stopping = false;
  let confirmingToken;
  let reconnectNeeded = false;
  let poll;
  let deltaFrame;
  let restoreFocus;
  let followPolicy;

  function readStorage(area, key) {
    try {
      return window[area].getItem(key);
    } catch {
      return null;
    }
  }

  function writeStorage(area, key, value) {
    try {
      window[area].setItem(key, value);
    } catch {
      // The conversation remains available during this page visit.
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(text, className) {
    const node = element("button", className, text);
    node.type = "button";
    return node;
  }

  function summary(className, key, title) {
    const node = element("details", className);
    node.dataset.section = key;
    node.append(element("summary", "", title));
    return node;
  }

  function showWarning(text = "", reconnect = false) {
    reconnectNeeded = reconnect;
    const node = byId("chatError");
    node.hidden = !text;
    byId("chatErrorText").textContent = text;
    byId("chatReconnect").hidden = !reconnectNeeded;
  }

  function announce(text) {
    byId("chatAnnouncement").textContent = text;
  }

  function latest() {
    return messages.at(-1);
  }

  function loading() {
    return request !== "" || stopping || latest()?.status === "running";
  }

  function canChat() {
    return loaded && available === true && !reconnectNeeded;
  }

  function canRetry() {
    return (
      canChat() &&
      !loading() &&
      latest()?.role === "assistant" &&
      ["stopped", "error"].includes(latest().status)
    );
  }

  function chatPath(id, suffix = "") {
    return "/api/chat/conversations/" + encodeURIComponent(id) + suffix;
  }

  async function response(path, body, streamed = false) {
    const headers = { Accept: streamed ? "text/event-stream" : "application/json" };
    const options = { headers };
    if (body !== undefined) {
      Object.assign(options, { method: "POST", body: JSON.stringify(body) });
      headers["Content-Type"] = "application/json";
    }
    const result = await fetch(path, options);
    if (!result.ok) {
      const data = await result.json().catch(() => ({}));
      throw new Error(data.error || "客服请求失败，请稍后重试。");
    }
    return result;
  }

  async function json(path, body) {
    return (await response(path, body)).json();
  }

  function rememberConversation(conversation) {
    conversations = conversations.filter((item) => item.id !== conversation.id);
    conversations.push(conversation);
    conversations.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    selected = conversation;
    writeStorage("localStorage", storageKey, conversation.id);
  }

  function useConversation(data) {
    rememberConversation(data.conversation);
    messages = data.messages;
  }

  async function syncConversation(id) {
    const data = await json(chatPath(id));
    useConversation(data);
  }

  async function connect() {
    if (request || stopping) return;
    clearTimeout(poll);
    request = "connect";
    showWarning();
    render();
    try {
      const data = await json("/api/chat");
      available = data.available;
      conversations = data.conversations;
      const saved = selected?.id || readStorage("localStorage", storageKey);
      const current = conversations.find((item) => item.id === saved) || conversations[0];
      if (current) {
        await syncConversation(current.id);
      } else {
        selected = undefined;
        messages = [];
      }
      loaded = true;
    } catch (error) {
      showWarning(error.message, true);
    } finally {
      request = "";
      render(true);
      schedulePoll();
    }
  }

  function renderControls() {
    const status = byId("chatServiceStatus");
    const conversationTitle = selected?.title || "新对话";
    status.dataset.available = String(canChat());
    if (reconnectNeeded) status.textContent = "连接中断";
    else if (!loaded) status.textContent = "正在连接";
    else status.textContent = available ? "在线 · 教学模拟" : "暂不可用 · 教学模拟";
    byId("chatConversationTitle").textContent = conversationTitle;
    byId("chatConversationTitle").title = conversationTitle;
    byId("chatNew").disabled =
      !canChat() || loading() || Boolean(selected && !messages.length);
    historyToggle.disabled = !loaded;
    sendButton.disabled = !canChat() || loading() || !input.value.trim();
    stopButton.hidden = latest()?.status !== "running" && !stopping;
    stopButton.disabled = stopping;
    stopButton.lastChild.textContent = stopping ? " 正在停止…" : " 停止";
    historyToggle.setAttribute("aria-expanded", String(!history.hidden));
  }

  function renderHistory() {
    if (history.hidden) return;
    const fragment = document.createDocumentFragment();
    if (!conversations.length) fragment.append(element("p", "", "暂无历史对话"));
    for (const item of conversations) {
      const row = button("");
      row.disabled = loading() || reconnectNeeded;
      row.dataset.conversation = item.id;
      if (item.id === selected?.id) row.setAttribute("aria-current", "true");
      const stamp = new Date(item.updatedAt);
      row.append(
        element("span", "", item.title || "新对话"),
        element("time", "", Number.isFinite(+stamp) ? date.format(stamp) : ""),
      );
      if (Number.isFinite(+stamp)) row.lastChild.dateTime = item.updatedAt;
      fragment.append(row);
    }
    history.replaceChildren(fragment);
  }

  function renderEmpty() {
    const node = element("div", "chat-welcome");
    if (request === "connect" && !loaded) {
      node.append(element("h3", "", "正在连接客服"));
      return node;
    }
    node.append(
      element("h3", "", "你好，需要什么帮助？"),
      element(
        "p",
        "",
        loaded && !available
          ? "客服暂不可用，仍可查看历史对话。"
          : "可以咨询业务规则、查询教学账户记录，或预览要办理的事项。",
      ),
    );
    if (!canChat()) return node;
    const list = element("div", "chat-prompts");
    for (const prompt of prompts) {
      const pick = button(prompt);
      pick.disabled = loading();
      pick.dataset.prompt = prompt;
      const arrow = element("span", "chat-prompt-arrow", "↗");
      arrow.setAttribute("aria-hidden", "true");
      pick.append(arrow);
      list.append(pick);
    }
    node.append(list);
    return node;
  }

  function formatMessage(target, message) {
    const text = message.text || "";
    target.dataset.waiting = String(message.status === "running" && !text);
    if (!text) {
      target.textContent = message.status === "running" ? "正在处理…" : "";
      target.hidden = message.status !== "running";
      return;
    }
    target.hidden = false;
    if (message.role !== "assistant") {
      target.textContent = text;
      return;
    }
    target.classList.add("chat-markdown");
    target.innerHTML = markdown.render(text);
  }

  function renderDetails(details) {
    const node = document.createElement("dl");
    for (const { label, value } of details) {
      node.append(element("dt", "", label), element("dd", "", value));
    }
    return node;
  }

  function cardStatus(card, message) {
    if (card.status !== "pending") return card.status;
    const deadline = Date.parse(card.expiresAt);
    if (!Number.isFinite(deadline)) return "unavailable";
    if (deadline <= Date.now()) return "expired";
    if (message !== latest()) return "superseded";
    const lastPreview = message.cards.findLast((item) => item.token);
    if (lastPreview !== card) return "superseded";
    return "pending";
  }

  function canConfirm(card, message) {
    return (
      loaded &&
      !reconnectNeeded &&
      !loading() &&
      message.status === "complete" &&
      cardStatus(card, message) === "pending"
    );
  }

  function renderPreview(card, message) {
    const node = element("section", "chat-card");
    const status = cardStatus(card, message);
    const date = new Date(card.expiresAt);
    const newStatus = confirmingToken === card.token
      ? "正在核对办理结果…"
      : status === "pending" && message.status === "running"
        ? "正在准备预览"
        : cardLabels[status] || cardLabels.unavailable;
    node.dataset.preview = card.token;
    node.append(element("h3", "", card.title || "办理预览"));
    if (card.description) node.append(element("p", "", card.description));
    const state = element("p", "", newStatus);
    state.dataset.cardState = status;
    node.append(state);
    if (card.details?.length) node.append(renderDetails(card.details));
    const actions = element("div", "chat-card-actions");
    if (status === "pending") {
      const confirm = button("确认办理", "chat-button");
      confirm.dataset.confirm = "true";
      const cancel = button("取消", "chat-button chat-button-muted");
      cancel.dataset.confirm = "false";
      confirm.disabled = cancel.disabled = !canConfirm(card, message);
      actions.append(confirm, cancel);
      if (Number.isFinite(+date)) {
        const expires = element("small", "", time.format(date) + " 到期");
        actions.append(expires);
      }
    }
    if (actions.childElementCount) node.append(actions);
    return node;
  }

  function renderEvidence(card, key) {
    if (card.kind === "policies") {
      const items = card.items || [];
      const node = summary("chat-references", key, card.title || "引用规则");
      const list = document.createElement("ul");
      for (const item of items) {
        const row = document.createElement("li");
        const label = [item.name, item.id, item.version && "v" + String(item.version).replace(/^v/, "")]
          .filter(Boolean)
          .join(" · ");
        if (item.id) {
          const link = button(label);
          link.dataset.policy = item.id;
          row.append(link);
        } else {
          row.append(label);
        }
        if (item.policy) row.append(element("p", "", item.policy));
        list.append(row);
      }
      node.append(list);
      return node;
    }
    const node = summary("chat-card chat-references", key, card.title || "查询记录");
    if (card.details?.length) node.append(renderDetails(card.details));
    const rows = card.rows || [];
    for (const row of rows) if (row.length) node.append(renderDetails(row));
    return node;
  }

  function renderToolStates(message) {
    const tools = message.tools;
    const processing = tools.filter((item) => item.status === "running").length;
    const heading = processing ? "正在查询或核对" : "处理步骤";
    const node = summary(
      "chat-tools",
      message.id + "-tools",
      heading + " · " + tools.length,
    );
    const list = document.createElement("ol");
    const labels = { running: "进行中", complete: "已完成", error: "未完成" };
    for (const item of tools) {
      const label = item.label || toolNames[item.name] || "平台服务";
      list.append(element("li", "", label + " · " + (labels[item.status] || "已记录")));
    }
    node.append(list);
    return node;
  }

  function renderMessage(message) {
    const role = message.role === "user" ? "user" : "assistant";
    const node = element("article", "chat-message chat-message-" + role);
    node.dataset.message = message.id;
    const author = message.role === "system" ? "平台回执" : role === "user" ? "你" : "青禾客服";
    node.append(element("div", "chat-author", author));
    const text = element("div", "chat-message-text");
    formatMessage(text, message);
    node.append(text);
    if (message.record) {
      const receipt = summary("chat-card chat-references", message.id + "-receipt", "查看办理回执");
      receipt.open = true;
      const { status, ref, details } = message.record;
      const fields = Object.entries(details || {}).map(([label, value]) => ({ label, value }));
      if (ref) fields.unshift({ label: "业务编号", value: ref });
      if (status) fields.unshift({ label: "办理状态", value: status });
      if (fields.length) receipt.append(renderDetails(fields));
      node.append(receipt);
    }
    if (message.tools?.length) node.append(renderToolStates(message));
    for (const [index, card] of (message.cards || []).entries()) {
      if (card.kind === "preview" || card.token) {
        node.append(renderPreview(card, message));
      } else if (["policies", "records"].includes(card.kind)) {
        node.append(renderEvidence(card, message.id + "-card-" + index));
      }
    }
    if (message.status === "stopped" || message.status === "error") {
      const state = message.status === "stopped" ? "已停止回复" : "回复中断";
      const meta = element("div", "chat-meta");
      meta.append(element("span", "", state));
      if (message === latest()) {
        const retry = button("重试回复", "chat-inline");
        retry.dataset.retry = "true";
        retry.disabled = !canRetry();
        meta.append(retry);
      }
      node.append(meta);
    }
    return node;
  }

  function nearBottom() {
    return transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop < 48;
  }

  function render(jump = false) {
    renderControls();
    renderHistory();
    const scroll = jump || nearBottom();
    const oldTop = transcript.scrollTop;
    const expanded = new Map(
      Array.from(transcript.querySelectorAll("details"), (node) => [node.dataset.section, node.open]),
    );
    const content = document.createDocumentFragment();
    if (messages.length) {
      for (const message of messages) content.append(renderMessage(message));
    } else {
      content.append(renderEmpty());
    }
    for (const detail of content.querySelectorAll("details")) {
      if (expanded.has(detail.dataset.section)) detail.open = expanded.get(detail.dataset.section);
    }
    transcript.replaceChildren(content);
    transcript.scrollTop = scroll ? transcript.scrollHeight : oldTop;
  }

  function scheduleDelta() {
    if (deltaFrame) return;
    deltaFrame = requestAnimationFrame(() => {
      deltaFrame = undefined;
      const message = latest();
      const node = transcript.lastElementChild;
      if (!message || node?.dataset.message !== message.id) return;
      const scroll = nearBottom();
      formatMessage(node.querySelector(".chat-message-text"), message);
      if (scroll) transcript.scrollTop = transcript.scrollHeight;
    });
  }

  function setMessage(message) {
    if (!message) return;
    const index = messages.findIndex((item) => item.id === message.id);
    if (index === -1) messages.push(message);
    else messages[index] = message;
  }

  async function watchStream(result, onEvent) {
    if (!result.body || !result.headers.get("content-type")?.includes("text/event-stream")) {
      throw new Error("客服连接未进入回复状态，请重试。");
    }
    const reader = result.body.getReader();
    const decode = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decode.decode(value, { stream: !done });
        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop();
        if (done && buffer.trim()) chunks.push(buffer);
        for (const frame of chunks) {
          const lines = frame.split(/\r?\n/);
          const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
          const data = lines
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (event && data && onEvent(event, JSON.parse(data))) return;
        }
        if (done) throw new Error("回复连接中断。");
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  function handleEvent(event, payload) {
    if (event === "start") {
      if (payload.replacesId) {
        messages = messages.filter((item) => item.id !== payload.replacesId);
      }
      for (const item of messages) {
        for (const card of item.cards || []) {
          if (card.status === "pending") card.status = "superseded";
        }
      }
      setMessage(payload.user);
      setMessage(payload.assistant);
      if (payload.conversation) rememberConversation(payload.conversation);
      announce("客服正在回复");
      render(true);
    } else if (event === "delta" && latest()?.status === "running") {
      latest().text = (latest().text || "") + payload.text;
      scheduleDelta();
    } else if (event === "tool" && latest()?.status === "running") {
      const tool = payload.tool || payload;
      const tools = (latest().tools ||= []);
      const index = tools.findIndex((item) => item.id === tool.id);
      if (index === -1) tools.push(tool);
      else tools[index] = tool;
      render();
    } else if (event === "card" && latest()?.status === "running" && payload.card) {
      (latest().cards ||= []).push(payload.card);
      render();
    } else if (event === "done" || event === "error") {
      setMessage(payload.message);
      if (payload.conversation) rememberConversation(payload.conversation);
      const stopped = latest()?.status === "stopped";
      if (event === "error" && !stopped) {
        showWarning(payload.error || "客服回复中断，可重试该轮对话。");
      }
      announce(stopped ? "已停止回复" : event === "error" ? "回复中断" : "客服已回复");
      return true;
    }
    return false;
  }

  async function createConversation() {
    useConversation(await json("/api/chat/conversations", {}));
  }

  async function run(text, retry = false) {
    if (loading() || !canChat() || (retry ? !canRetry() : !text)) return;
    const priorUser = messages.findLast((item) => item.role === "user");
    request = "stream";
    showWarning();
    announce("正在发送");
    render();
    try {
      if (!selected) await createConversation();
      const path = chatPath(selected.id, retry ? "/retry" : "/messages");
      const result = await response(path, retry ? {} : { text }, true);
      await watchStream(result, (event, data) => {
        if (event === "start" && !retry && input.value.trim() === text) {
          input.value = "";
        }
        return handleEvent(event, data);
      });
    } catch (error) {
      showWarning(error.message);
      announce("回复连接中断");
    } finally {
      if (selected) {
        try {
          await syncConversation(selected.id);
          const newestUser = messages.findLast((item) => item.role === "user");
          if (
            !retry && newestUser?.id !== priorUser?.id &&
            newestUser?.text === text && input.value.trim() === text
          ) {
            input.value = "";
          }
        } catch {
          showWarning("暂时无法同步对话，请重新连接。", true);
          // An interrupted connection must not leave a local preview actionable.
        }
      }
      request = "";
      render();
      schedulePoll();
    }
  }

  function schedulePoll() {
    clearTimeout(poll);
    if (!selected || request || stopping || reconnectNeeded || latest()?.status !== "running") {
      return;
    }
    const id = selected.id;
    poll = setTimeout(async () => {
      try {
        const data = await json(chatPath(id));
        if (request || stopping || selected?.id !== id) return;
        useConversation(data);
        if (latest()?.status !== "running") announce("对话已同步");
        render();
      } catch {
        if (request || stopping || selected?.id !== id) return;
        showWarning("暂时无法同步对话，请重新连接。", true);
        render();
      }
      schedulePoll();
    }, 850);
  }

  async function stop() {
    if (!selected || stopping || latest()?.status !== "running") return;
    const id = selected.id;
    stopping = true;
    showWarning();
    render();
    try {
      await json(chatPath(id, "/stop"), {});
      if (!request) await syncConversation(id);
      announce("已请求停止");
    } catch (error) {
      showWarning(error.message);
    } finally {
      stopping = false;
      render();
      schedulePoll();
    }
  }

  async function chooseConversation(id) {
    if (loading() || reconnectNeeded || (id ? !loaded : !canChat())) return;
    request = "choose";
    showWarning();
    render();
    try {
      if (id) await syncConversation(id);
      else await createConversation();
      input.value = "";
      history.hidden = true;
      announce(id ? "已打开历史对话" : "已新建对话");
    } catch (error) {
      showWarning(error.message);
    } finally {
      request = "";
      render(true);
      schedulePoll();
    }
  }

  async function confirm(token, confirmed) {
    const message = latest();
    const card = message?.cards?.find((item) => item.token === token);
    if (!selected || !card || !canConfirm(card, message)) return;
    const id = selected.id;
    confirmingToken = token;
    request = "confirm";
    showWarning();
    announce("正在核对办理结果");
    render();
    try {
      const result = await json(chatPath(id, "/confirm"), { token, confirmed });
      if (result.message) {
        card.status = confirmed ? "confirmed" : "cancelled";
        setMessage(result.message);
      }
      if (confirmed && result.record) {
        try {
          await refresh();
        } catch {
          showWarning("办理结果已记录，暂时无法刷新平台页面。");
        }
      }
      announce("办理状态已更新");
    } catch (error) {
      showWarning(error.message);
    } finally {
      try {
        await syncConversation(id);
      } catch {
        showWarning("暂时无法核对办理状态，请重新连接。", true);
      }
      confirmingToken = undefined;
      request = "";
      render(true);
    }
  }

  function filterPolicy(id) {
    followPolicy = id;
    panel.close();
  }

  function open(source) {
    if (panel.open || launcher.hidden) return;
    restoreFocus = source;
    panel.showModal();
    launcher.setAttribute("aria-expanded", "true");
    writeStorage("sessionStorage", openKey, "yes");
    if (source && matchMedia("(pointer: fine)").matches) input.focus();
    if (!loaded || reconnectNeeded) void connect();
    else render(true);
  }

  launcher.addEventListener("click", () => open(launcher));
  document.addEventListener("click", (event) => {
    const source = event.target.closest("[data-chat-open]");
    if (source) open(source);
  });
  function updateRole() {
    launcher.hidden = S?.role === "staff";
    if (launcher.hidden) {
      loaded = false;
      if (panel.open) panel.close();
    }
  }
  document.addEventListener("qinghe:rolechange", updateRole);
  byId("chatClose").addEventListener("click", () => panel.close());
  panel.addEventListener("close", () => {
    launcher.setAttribute("aria-expanded", "false");
    writeStorage("sessionStorage", openKey, "no");
    if (followPolicy) {
      const id = followPolicy;
      followPolicy = undefined;
      const applyFilter = () => {
        const field = byId("kbFilter");
        if (!field) return;
        field.value = id;
        kbResults();
        field.focus();
      };
      if (location.hash === "#knowledge") applyFilter();
      else {
        window.addEventListener("hashchange", applyFilter, { once: true });
        route("knowledge");
      }
    } else {
      (restoreFocus?.isConnected ? restoreFocus : launcher).focus();
    }
    restoreFocus = undefined;
  });
  historyToggle.addEventListener("click", () => {
    history.hidden = !history.hidden;
    renderControls();
    renderHistory();
  });
  history.addEventListener("click", (event) => {
    const id = event.target.closest("[data-conversation]")?.dataset.conversation;
    if (id) void chooseConversation(id);
  });
  byId("chatNew").addEventListener("click", () => void chooseConversation());
  byId("chatReconnect").addEventListener("click", () => void connect());
  stopButton.addEventListener("click", () => void stop());
  input.addEventListener("input", renderControls);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    if (!sendButton.disabled) composer.requestSubmit();
  });
  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(input.value.trim());
  });
  transcript.addEventListener("click", (event) => {
    const target = event.target.closest(
      "button[data-retry], button[data-confirm], button[data-policy], button[data-prompt]",
    );
    if (!target) return;
    if (target.dataset.retry) void run("", true);
    if (target.dataset.confirm) {
      const token = target.closest("[data-preview]").dataset.preview;
      void confirm(token, target.dataset.confirm === "true");
    }
    if (target.dataset.policy) filterPolicy(target.dataset.policy);
    if (target.dataset.prompt) {
      input.value = target.dataset.prompt;
      input.focus();
      renderControls();
    }
  });
  // Expired cards disappear from the action surface even if the user leaves the panel idle.
  setInterval(() => {
    if (!panel.open) return;
    const message = latest();
    const expired = message?.cards?.some(
      (card) => card.status === "pending" && cardStatus(card, message) === "expired",
    );
    if (expired && transcript.querySelector('[data-card-state="pending"]')) render();
  }, 1000);

  updateRole();
  if (readStorage("sessionStorage", openKey) === "yes") open();
})();
