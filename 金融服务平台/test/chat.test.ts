import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, getSystemMessageText, type Api, type AssistantMessage, type Model, type ToolCall } from "@earendil-works/pi-ai";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { createApp } from "../src/server.ts";
import { Store, shiftDay, today } from "../src/storage.ts";
import type { ChatMessage, SavedEvidenceCard } from "../src/chat/history.ts";
import { extractDeepSeekKey } from "../src/chat/model.ts";
import type { ChatOptions } from "../src/chat/runtime.ts";
import { allPolicies, type PreviewCard } from "../src/chat/tools.ts";

const nativeModel = deepseekProvider().getModels()[0];
const conversationalText = "已为您核对账务。";

function assistant(
  model: Model<Api>, content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
  return {
    api: model.api, provider: model.provider, model: model.id, role: "assistant", content, stopReason,
    timestamp: Date.now(), usage: { input: 42, output: 8, cacheRead: 0, cacheWrite: 0, totalTokens: 50,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

function answer(model: Model<Api>, text = conversationalText) {
  const stream = createAssistantMessageEventStream();
  const partial = assistant(model, [], "pending");
  stream.push({ type: "start", partial });
  stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial });
  stream.push({ type: "done", reason: "stop", message: assistant(model, [{ type: "text", text }]) });
  return stream;
}

function toolCall(model: Model<Api>, call: ToolCall | ToolCall[]) {
  const stream = createAssistantMessageEventStream();
  const calls = Array.isArray(call) ? call : [call];
  const final = assistant(model, calls, "toolUse");
  stream.push({ type: "start", partial: assistant(model, [], "pending") });
  for (const [contentIndex, toolCall] of calls.entries()) stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: final });
  stream.push({ type: "done", reason: "toolUse", message: final });
  return stream;
}

type Log = Parameters<NonNullable<ChatOptions["log"]>>[0];

function fixture(t: TestContext, stream?: StreamFn, options: ChatOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), "qinghe-chat-test-"));
  const path = join(directory, "test.sqlite3");
  const logs: Log[] = [];
  let app = createApp(path, { model: stream ? { model: nativeModel, stream } : null, log: log => logs.push(log), ...options });
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  let cookie = "";
  return {
    get app() { return app; }, get cookie() { return cookie; }, logs, path,
    async restart() {
      await app.close();
      app = createApp(path, { model: null, log: () => {} });
    },
    async request(url: string, payload?: object, as = cookie) {
      const res = await app.inject({ url, method: payload ? "POST" : "GET", payload, headers: { cookie: as } });
      if (res.cookies.length && as === cookie) cookie = `${res.cookies[0].name}=${res.cookies[0].value}`;
      return res;
    },
  };
}

test("客服无模型配置时保留平台功能，密钥解析按独立标签匹配", async t => {
  const app = fixture(t);
  assert.equal((await app.request("/api/chat")).json().available, false);
  assert.equal((await app.request("/api/state")).statusCode, 200);
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  assert.equal((await app.request(`/api/chat/conversations/${id}/messages`, { text: "您好" })).statusCode, 400);
  const mock = "sk-this-is-a-fictional-credential";
  assert.equal(extractDeepSeekKey(`Other: ${mock}\nDeepSeek:\n  示例密钥：${mock}`), mock);
  assert.equal(extractDeepSeekKey(`Other: ${mock}\nDeepSeek: disabled`), undefined);
  assert.equal(extractDeepSeekKey(`DeepSeek: ${mock}\nDeepSeek: ${mock}`), undefined);
});

test("Pi 流式答复、模型调用统计、多对话隔离与重启恢复", async t => {
  const app = fixture(t, model => answer(model));
  const a = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const b = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const resp = await app.request(`/api/chat/conversations/${a}/messages`, { text: "麻烦核对账务" });
  assert.equal(resp.statusCode, 200, resp.body);
  assert.match(resp.headers["content-type"] as string, /text\/event-stream/);
  assert.match(resp.body, /event: start/);
  assert.match(resp.body, /event: delta\ndata: {"text":"已为您核对账务。"}/);
  assert.match(resp.body, /event: done/);
  assert.equal(app.logs[0].modelCalls, 1);
  assert.equal(app.logs[0].usage.totalTokens, 50);
  assert.equal(app.logs[0].piAgentVersion, "1.8.0");
  assert.equal((await app.request(`/api/chat/conversations/${b}`)).json().messages.length, 0);
  assert.equal((await app.request(`/api/chat/conversations/${a}`, undefined, "")).statusCode, 400);
  await app.restart();
  const messages = (await app.request(`/api/chat/conversations/${a}`)).json().messages as ChatMessage[];
  assert.deepEqual(messages.map(entry => entry.text), ["麻烦核对账务", conversationalText]);
  assert.equal((await app.request("/api/chat")).json().conversations.length, 2);
  await app.request("/api/role", { role: "staff" });
  assert.equal((await app.request("/api/chat")).statusCode, 400);
});

test("确认卡隔离、失效及确认记录和业务变更一起保存", async t => {
  const app = fixture(t, (model, context) => context.messages.at(-1)?.role === "toolResult"
    ? answer(model, "已生成确认卡，请核对后提交。")
    : toolCall(model, { type: "toolCall", id: "preview-test", name: "preview_action", arguments: { action: "freeze", value: "on" } }));
  const a = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const b = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const route = (id: string) => `/api/chat/conversations/${id}`;
  const latestCard = async (id: string): Promise<Extract<SavedEvidenceCard, { kind: "preview" }>> => {
    const messages = (await app.request(route(id))).json().messages as ChatMessage[];
    const card = messages.at(-1)?.cards?.find(card => card.kind === "preview");
    assert.ok(card);
    return card;
  };
  const first = await app.request(`${route(a)}/messages`, { text: "请冻结我的账户" });
  assert.match(first.body, /event: tool/);
  assert.match(first.body, /event: card/);
  const outdated = await latestCard(a);
  assert.equal(outdated.status, "pending");
  assert.equal((await app.request("/api/state")).json().settings.freeze, false);
  assert.equal((await app.request("/api/confirm", { token: outdated.token, confirmed: true })).statusCode, 400);
  const second = await app.request(`${route(b)}/messages`, { text: "请冻结我的账户" });
  assert.match(second.body, /event: done/);
  assert.equal((await latestCard(a)).status, "superseded");
  assert.equal((await app.request(`${route(a)}/confirm`, { token: outdated.token, confirmed: true })).statusCode, 400);
  const live = await latestCard(b);
  assert.equal((await app.request(`${route(a)}/confirm`, { token: live.token, confirmed: true })).statusCode, 400);
  const done = await app.request(`${route(b)}/confirm`, { token: live.token, confirmed: true });
  assert.equal(done.statusCode, 200, done.body);
  assert.equal(done.json().message.relatedToken, live.token);
  const duplicate = await app.request(`${route(b)}/confirm`, { token: live.token, confirmed: true });
  assert.equal(duplicate.json().message.id, done.json().message.id);
  assert.equal((await app.request("/api/state")).json().settings.freeze, true);
  assert.equal(app.logs[0].modelCalls, 2);
  assert.equal(app.logs[0].toolCalls, 1);
  assert.equal(typeof app.logs[0].tools[0].durationMs, "number");
  assert.equal(live.source?.toolName, "preview_action");
  assert.equal(app.logs[1].evidence[0].toolCallId, "preview-test");
  await app.restart();
  const persisted = (await app.request(route(b))).json().messages as ChatMessage[];
  assert.equal(persisted.at(-1)?.id, done.json().message.id);
  assert.equal((persisted[1].cards?.[0] as PreviewCard).status, "confirmed");
});

test("历史回执在过期预览清理后仍恢复卡片状态，重复确认保留原办理结果", async t => {
  const app = fixture(t, (model, context) => context.messages.at(-1)?.role === "toolResult"
    ? answer(model, "已生成转账确认卡。")
    : toolCall(model, { type: "toolCall", id: "transfer-test", name: "preview_action", arguments: { action: "transfer", source: "main", amount: 35 } }));
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const route = `/api/chat/conversations/${id}`;
  const submit = async (confirmed: boolean) => {
    const reply = await app.request(`${route}/messages`, { text: "请从日常账户转 35 元到储备账户。" });
    assert.match(reply.body, /event: done/);
    const messages = (await app.request(route)).json().messages as ChatMessage[];
    const card = messages.at(-1)?.cards?.find(card => card.kind === "preview");
    assert.ok(card);
    const response = await app.request(`${route}/confirm`, { token: card.token, confirmed });
    assert.equal(response.statusCode, 200, response.body);
    return { token: card.token, receipt: response.json() };
  };
  const before = (await app.request("/api/state")).json();
  const accepted = await submit(true);
  const rejected = await submit(false);
  const store = new Store(app.path);
  try {
    store.run("UPDATE previews SET expires=0 WHERE token IN (?,?)", accepted.token, rejected.token);
    const cleanup = await app.request("/api/preview", { action: "freeze", params: { value: "on" } });
    assert.equal(cleanup.statusCode, 200, cleanup.body);
    assert.equal(store.number("SELECT count(*) FROM previews WHERE token IN (?,?)", accepted.token, rejected.token), 0);
  } finally {
    store.db.close();
  }
  await app.restart();
  const history = (await app.request(route)).json().messages as ChatMessage[];
  const cards = history.flatMap(entry => entry.cards ?? []).filter(card => card.kind === "preview");
  assert.deepEqual(cards.map(card => [card.token, card.status]), [[accepted.token, "confirmed"], [rejected.token, "cancelled"]]);
  for (const [action, confirmed] of [[accepted, true], [rejected, false]] as const) {
    const retry = await app.request(`${route}/confirm`, { token: action.token, confirmed });
    assert.equal(retry.statusCode, 200, retry.body);
    assert.deepEqual(retry.json(), action.receipt);
    const opposite = await app.request(`${route}/confirm`, { token: action.token, confirmed: !confirmed });
    assert.equal(opposite.statusCode, 400);
  }
  assert.equal((await app.request(route)).json().messages.length, history.length);
  const after = (await app.request("/api/state")).json();
  assert.equal(before.accounts.main - after.accounts.main, 3500);
  assert.equal(after.accounts.reserve - before.accounts.reserve, 3500);
});

test("并行停止一次流式回复，重试复用用户消息，模型预算单独计数", async t => {
  let calls = 0;
  const app = fixture(t, (model, _context, options) => {
    if (++calls > 1) return answer(model);
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "start", partial: assistant(model, [], "pending") });
    options?.signal?.addEventListener("abort", () => {
      stream.push({ type: "error", reason: "aborted", error: assistant(model, [], "aborted") });
    }, { once: true });
    return stream;
  }, { sessionCallLimit: 2 });
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const url = await app.app.listen({ host: "127.0.0.1", port: 0 });
  const path = `/api/chat/conversations/${id}`;
  const res = await fetch(url + `${path}/messages`, {
    method: "POST", headers: { cookie: app.cookie, "content-type": "application/json" }, body: JSON.stringify({ text: "请答复" }),
  });
  assert.equal(res.status, 200);
  assert.equal((await app.request(`${path}/stop`, {})).statusCode, 200);
  assert.match(await res.text(), /"status":"stopped"/);
  const retry = await app.request(`${path}/retry`, {});
  assert.match(retry.body, /"user":null/);
  assert.match(retry.body, /event: done/);
  assert.equal((await app.request(path)).json().messages.length, 2);
  const limited = await app.request(`${path}/messages`, { text: "再次咨询" });
  assert.match(limited.body, /已达到客服调用上限/);
  assert.match(limited.body, /session_hourly_calls/);
  assert.equal(calls, 2);
  assert.equal(app.logs.at(-1)?.modelCalls, 0);
});

test("结构化上下文保留事实来源，纯历史模式使用可见对话", async t => {
  for (const contextMode of ["structured", "history"] as const) {
    let followupPrompt = "";
    const app = fixture(t, (model, context) => {
      const previous = context.messages.at(-1);
      if (previous?.role === "toolResult") return answer(model, "已经查询账户。");
      if (previous?.role === "user" && JSON.stringify(previous.content).includes("后续问题")) {
        followupPrompt = JSON.stringify(context.messages[0]);
        return answer(model);
      }
      return toolCall(model, { type: "toolCall", id: "account-lookup", name: "query_account", arguments: { section: "balance" } });
    }, { contextMode });
    const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
    const route = `/api/chat/conversations/${id}/messages`;
    assert.match((await app.request(route, { text: "查账户余额" })).body, /event: done/);
    assert.match((await app.request(route, { text: "后续问题" })).body, /event: done/);
    const run = app.logs.at(-1);
    assert.equal(run?.contextMode, contextMode);
    if (contextMode === "structured") {
      assert.match(followupPrompt, /历史业务对象与办理回执/);
      assert.equal(run?.recalledEvidence[0].toolCallId, "account-lookup");
    } else {
      assert.doesNotMatch(followupPrompt, /历史业务对象与办理回执/);
      assert.deepEqual(run?.recalledEvidence, []);
    }
  }
});

test("两种规则策略共用外部事件证据边界和人工交接要求", async t => {
  for (const policyMode of ["keyword", "full"] as const) {
    let instructions = "";
    const app = fixture(t, (model, context) => {
      instructions = JSON.stringify(context.messages.find(message => message.role === "system"));
      return answer(model, "当前无法核实该外部消息的发件人。");
    }, { policyMode, promptVersion: "v3" });
    const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
    await app.request(`/api/chat/conversations/${id}/messages`, { text: "这条要我付保证金的短信是平台发的吗？" });
    assert.equal(app.logs[0].promptVersion, "qinghe-customer-v3");
    assert.match(instructions, /不能证实某个具体事件发生、未发生或由谁发起/);
    assert.match(instructions, /查无记录只能说明在已查询范围内未找到对应记录/);
    assert.match(instructions, /无法代替外呼或短信发件记录/);
    assert.match(instructions, /只有客户明确要求转人工或提交人工工单时/);
    assert.match(instructions, /标题保持中性/);
    assert.match(instructions, /用“客户称”标记客户自述/);
  }
});

test("v4 只在 v3 的系统指令中增加一条证据选择策略，默认保持 v3", async t => {
  const key = "QINGHE_CHAT_PROMPT_VERSION";
  const previous = process.env[key];
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  const readInstructions = async (expected: "v3" | "v4", promptVersion?: ChatOptions["promptVersion"]) => {
    let instructions = "";
    let tools: unknown;
    const app = fixture(t, (model, context) => {
      const system = context.messages.find(message => message.role === "system");
      if (system) {
        instructions = getSystemMessageText(system);
        tools = system.toolsAdded;
      }
      return answer(model);
    }, { promptVersion, policyMode: "keyword", contextMode: "structured" });
    assert.equal((await app.request("/api/chat")).json().promptVersion, `qinghe-customer-${expected}`);
    const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
    assert.match((await app.request(`/api/chat/conversations/${id}/messages`, { text: "昨天扣的那笔钱退了吗？" })).body, /event: done/);
    assert.equal(app.logs[0].promptVersion, `qinghe-customer-${expected}`);
    assert.ok(instructions);
    assert.ok(Array.isArray(tools) && tools.length > 0);
    return { instructions, tools };
  };

  delete process.env[key];
  const v3 = await readInstructions("v3");
  const v4 = await readInstructions("v4", "v4");
  process.env[key] = "v4";
  assert.deepEqual(await readInstructions("v4"), v4);
  assert.deepEqual(await readInstructions("v3", "v3"), v3);
  assert.deepEqual(v4.tools, v3.tools);

  const added = v4.instructions.split("\n").filter(line => !v3.instructions.split("\n").includes(line));
  assert.equal(added.length, 1);
  assert.equal(v4.instructions.replace(`\n${added[0]}`, ""), v3.instructions);
  assert.match(added[0], /最少只读查询/);
  assert.match(added[0], /交易流水.*账单.*申请或工单.*合同/);
  assert.match(added[0], /平台能查到的编号由客服查找/);
  assert.match(added[0], /只问客户一个/);
});

test("v5 发送按诉求选择证据的指令，并启用相同的规则检索与上下文配置", async t => {
  let instructions = "";
  let tools: string[] = [];
  const app = fixture(t, (model, context) => {
    const system = context.messages.find(message => message.role === "system");
    if (system) {
      instructions = getSystemMessageText(system);
      tools = system.toolsAdded?.map(tool => tool.name) ?? [];
    }
    return answer(model);
  }, { promptVersion: "v5", policyMode: "keyword", contextMode: "structured" });
  const state = (await app.request("/api/chat")).json();
  assert.equal(state.promptVersion, "qinghe-customer-v5");
  assert.equal(state.policyMode, "keyword");
  assert.equal(state.contextMode, "structured");
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  assert.match((await app.request(`/api/chat/conversations/${id}/messages`, { text: "帮我看看这项业务进展。" })).body, /event: done/);
  assert.equal(app.logs[0].promptVersion, state.promptVersion);
  assert.ok(tools.includes("search_policies"));
  assert.match(instructions, /办理条件、费率和流程查平台规则/);
  assert.match(instructions, /只查询能直接支持当前结论的数据/);
  assert.match(instructions, /外部事实只核对平台记录可以覆盖的部分/);
  assert.match(instructions, /平台可以查到的编号和状态由客服先查/);
  assert.match(instructions, /尽量只问一个/);
  assert.doesNotMatch(instructions, /做回答所需的最少只读查询/);
  assert.doesNotMatch(instructions, /规则索引只用于定位相关条款/);
});

test("v6 在关键词模式传入全部规则编号与标题，细则通过按编号批查获得", async t => {
  let instructions = "";
  const app = fixture(t, (model, context) => {
    if (context.messages.at(-1)?.role === "toolResult") return answer(model, "已查询相关条款。");
    const system = context.messages.find(message => message.role === "system");
    if (system) instructions = getSystemMessageText(system);
    return toolCall(model, {
      type: "toolCall", id: "policy-id-lookup", name: "search_policies", arguments: { query: "KB-017 KB-041", limit: 2 },
    });
  }, { promptVersion: "v6", policyMode: "keyword", contextMode: "structured" });
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const route = `/api/chat/conversations/${id}`;
  assert.match((await app.request(`${route}/messages`, { text: "查询两项业务规则。" })).body, /event: done/);
  assert.equal(app.logs[0].promptVersion, "qinghe-customer-v6");
  assert.equal(app.logs[0].policyMode, "keyword");
  assert.match(instructions, /只查询能直接支持当前结论的数据/);
  assert.match(instructions, /索引标题不能证实细则/);
  const policies = allPolicies();
  const titles = instructions.split("\n").filter(line => /^KB-\d{3} /.test(line));
  assert.equal(titles.length, 50);
  assert.deepEqual(titles, policies.map(({ id, name }) => `${id} ${name}`));
  for (const policy of policies) assert.ok(!instructions.includes(policy.policy));
  const history = (await app.request(route)).json().messages as ChatMessage[];
  const result = history.at(-1)?.cards?.find(card => card.kind === "policies");
  assert.deepEqual(result?.items, policies.filter(({ id }) => ["KB-017", "KB-041"].includes(id)));
});

test("v7 只为本人贷款账务及同一诉求补充执行首答前取证", async t => {
  let evidence = "";
  const app = fixture(t, (model, context) => {
    const system = context.messages.find(message => message.role === "system");
    evidence = system?.sections?.loanEvidence ?? "";
    return answer(model);
  }, { promptVersion: "v7" });
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const route = `/api/chat/conversations/${id}`;
  const send = async (text: string) => {
    const result = await app.request(`${route}/messages`, { text });
    assert.match(result.body, /event: done/);
    return { log: app.logs.at(-1)!, response: result.body };
  };
  for (const text of ["早上好", "我的身份证尾号是 3927", "一般情况下贷款逾期金额怎么算？", "帮我查朋友的贷款本期应还多少。", "催收短信说我的贷款逾期了，是平台发的吗？"]) {
    const { log } = await send(text);
    assert.equal(log.toolCalls, 0, text);
    assert.equal(evidence, "", text);
  }
  const { log, response } = await send("帮我核对我的贷款本期应还多少，哪天到期？");
  assert.equal(log.promptVersion, "qinghe-customer-v7");
  assert.equal(log.toolCalls, 2);
  assert.deepEqual(log.tools.map(tool => tool.name), ["query_loans", "query_bills"]);
  assert.ok(log.tools.every(tool => tool.origin === "runtime" && tool.status === "complete" && typeof tool.durationMs === "number"));
  assert.deepEqual(log.evidence.map(card => card.toolCallId), log.tools.map(tool => tool.id));
  assert.ok(response.indexOf("event: start") < response.indexOf("event: card"));
  assert.ok(response.lastIndexOf("event: card") < response.indexOf("event: delta"));
  assert.match(evidence, /首答前已执行本人信贷只读查询/);
  assert.match(evidence, /账单合计/);
  assert.match(evidence, /首个待还期次/);
  assert.doesNotMatch(evidence, /固定年利率|条款版本/);
  const followup = await send("我不知道合同号。");
  assert.equal(followup.log.toolCalls, 2);
  assert.equal((await send("我不查了，改问会员续费。")).log.toolCalls, 0);
  assert.equal((await send("我的身份证尾号是 3927")).log.toolCalls, 0);
});

test("v7 多合同只显示候选，选定后核对该合同的逾期与结清金额", async t => {
  let evidence = "";
  const app = fixture(t, (model, context) => {
    evidence = context.messages.find(message => message.role === "system")?.sections?.loanEvidence ?? "";
    return answer(model);
  }, { promptVersion: "v7" });
  const loan = "LN-79143";
  const store = new Store(app.path);
  try {
    store.schedule(loan, 69000, 3, shiftDay(today(), -1));
  } finally {
    store.db.close();
  }
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const route = `/api/chat/conversations/${id}`;
  const ask = async (text: string) => {
    assert.match((await app.request(`${route}/messages`, { text })).body, /event: done/);
    const history = (await app.request(route)).json().messages as ChatMessage[];
    return (history.at(-1)?.cards ?? []).filter(card => card.kind === "records");
  };
  const choices = await ask("我想查一下我的逾期金额还有多少。");
  assert.deepEqual(app.logs.at(-1)?.tools.map(tool => tool.name), ["query_loans"]);
  assert.equal(choices[0].rows?.length, 2);
  assert.match(evidence, /请客户选定一个/);
  assert.doesNotMatch(evidence, /账单合计|剩余本金/);
  const verified = await ask(`合同编号是 ${loan}`);
  assert.equal(app.logs.at(-1)?.toolCalls, 2);
  assert.equal(verified[1].rows?.length, 1);
  assert.ok(verified[1].rows?.[0].some(field => field.label === "合同号" && field.value === loan));
  assert.ok(verified[1].details.some(field => field.label === "逾期账单合计" && field.value === "¥232.76"));
  const settlement = await ask("如果我今天结清，需要还多少钱？");
  assert.ok(settlement[1].details.some(field => field.label === "按当前账单试算结清金额" && field.value === "¥692.76"));
  assert.doesNotMatch(evidence, /LN-26001/);
});

test("v7 运行时取证与模型工具使用同一个回合预算", async t => {
  const app = fixture(t, (model, context) => context.messages.at(-1)?.role === "toolResult"
    ? answer(model)
    : toolCall(model, Array.from({ length: 7 }, (_, i) => ({
      type: "toolCall", id: `budget-test-${i}`, name: "query_account", arguments: { section: "balance" },
    }))), { promptVersion: "v7" });
  const id = (await app.request("/api/chat/conversations", {})).json().conversation.id;
  const reply = await app.request(`/api/chat/conversations/${id}/messages`, { text: "查一下我这期贷款还款金额是多少。" });
  assert.match(reply.body, /event: error/);
  const run = app.logs.at(-1)!;
  assert.equal(run.toolCalls, 8);
  assert.equal(run.tools.filter(tool => tool.origin === "runtime").length, 2);
  assert.equal(run.tools.filter(tool => tool.name === "query_account" && tool.status === "complete").length, 6);
  assert.equal(run.budgetReason, "turn_tool_calls");
});
