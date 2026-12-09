import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  allPolicies,
  ChatPreviewState,
  createCustomerTools,
  searchPolicies,
  type ChatEvidenceCard,
  type PolicyMode,
} from "../src/chat/tools.ts";
import { confirm, preview, type Session } from "../src/platform.ts";
import { shiftDay, Store, today } from "../src/storage.ts";

const customer: Session = { sid: "customer", role: "customer" };
const stranger: Session = { sid: "other", role: "customer" };
const staff: Session = { sid: "customer", role: "staff" };
const state = new ChatPreviewState();
let store: Store, cards: ChatEvidenceCard[];

beforeEach(() => {
  store = new Store(":memory:");
  cards = [];
});
afterEach(() => store.db.close());

function tools(userText: string, policyMode?: PolicyMode, recentUserTexts?: string[]) {
  return createCustomerTools({
    store, session: customer, previewState: state, userText, policyMode, recentUserTexts,
    onCard: (card) => cards.push(card),
  });
}

async function run(
  name: string,
  args: Record<string, string | number> = {},
  userText = "",
  recentUserTexts?: string[],
) {
  const tool = tools(userText, undefined, recentUserTexts).find((tool) => tool.name === name);
  assert.ok(tool, name);
  return tool.execute("call", args);
}

function lastCard<K extends ChatEvidenceCard["kind"]>(kind: K) {
  const card = cards.at(-1);
  assert.ok(card?.kind === kind);
  return card as Extract<ChatEvidenceCard, { kind: K }>;
}

const map = (details: { label: string; value: string }[]) =>
  Object.fromEntries(details.map(({ label, value }) => [label, value]));

test("关键词规则和全文对照来自同一份 50 条数据", async () => {
  const all = allPolicies();
  assert.equal(all.length, 50);
  assert.equal(new Set(all.map(({ id }) => id)).size, all.length);
  for (const entry of all) assert.deepEqual(searchPolicies(entry.id), [entry]);
  const disputeRules = searchPolicies("支付显示失败但已经扣款，如何申诉？", 3).map(({ id }) => id);
  assert.equal(disputeRules[0], "KB-004");
  assert.ok(disputeRules.includes("KB-049"));
  assert.equal(searchPolicies("想卖掉持有的理财")[0].id, "KB-024");
  assert.equal(searchPolicies("忘了还款想提前提醒")[0].id, "KB-020");
  assert.deepEqual(searchPolicies("北京天气"), []);
  await run("search_policies", { query: "KB-016" });
  assert.deepEqual(lastCard("policies").items, all.filter(({ id }) => id === "KB-016"));
  assert.ok(!tools("", "full").some(({ name }) => name === "search_policies"));
});

test("分开呈现支付失败、已经入账、持有期和下一待还账单", async () => {
  await run("query_transactions", { amount: 500, direction: "out" });
  const txs = lastCard("records").rows!;
  assert.equal(txs.length, 1);
  assert.deepEqual(
    [map(txs[0]).流水号, map(txs[0]).支付状态, map(txs[0]).账务状态],
    ["TX-PAY-0500", "失败", "已入账"],
  );
  await run("query_transactions", { amount: 500, from: today(), to: today() });
  assert.deepEqual(lastCard("records").rows, []);

  await run("query_bills", { loan: "LN-26001" });
  assert.equal(lastCard("records").rows!.length, 1);
  const first = map(lastCard("records").rows![0]);
  assert.equal(first.期次, "1");
  assert.equal(first.账单合计, "¥3,072.00");

  await run("query_holdings", { product: "P02" });
  const holdings = lastCard("records");
  assert.equal(map(holdings.details).可赎回总额, "¥0.00");
  assert.equal(map(holdings.rows![0]).状态, "持有期内");
});

test("区分同金额消费，要求真实用户选定后才生成可确认卡", async () => {
  store.entry("main", -50000, "打车", "消费", "", "教学打车", today(), "成功", "TX-COLLISION");
  await run("query_transactions", { amount: "500.00", disputable: 1 });
  assert.equal(lastCard("records").rows!.length, 2);

  await assert.rejects(
    run("preview_dispute", { tx: "TX-PAY-0500", reason: "扣款存疑" }, "500 元那笔扣款存疑"),
    /多项候选交易.*TX-COLLISION.*TX-PAY-0500/,
  );
  assert.ok(!cards.some((card) => card.kind === "preview"));
  await assert.rejects(
    run("preview_dispute", { tx: "TX-PAY-0500", reason: "扣款存疑" }, "改查 TX-COLLISION"),
    /指定了其他编号/,
  );
  const response = await run("preview_dispute", { tx: "tx-pay-0500", reason: "扣款存疑" }, "青禾数码商店那一笔");
  const card = lastCard("preview");
  assert.equal(map(card.details).原交易, "TX-PAY-0500");
  assert.ok(!JSON.stringify(response).includes(card.token));
  assert.equal(store.number("SELECT count(*) FROM cases"), 0);
  const result = state.confirm(store, customer, card.token, true)!;
  assert.equal(result.status, "待处理");
  assert.equal(store.number("SELECT count(*) FROM tx WHERE kind='退款'"), 0);
  await run("query_cases", { case: result.ref });
  assert.equal(map(lastCard("records").details).提交原因, "扣款存疑");
  assert.match(map(lastCard("records").rows![0]).记录, /已提交/);
});

test("客户查询、办理预览和站内确认均受工作台与会话限制", async () => {
  assert.throws(() => createCustomerTools({
    store, session: staff, previewState: state, userText: "", onCard() {},
  }), /客户工作台/);
  assert.ok(!tools("").some(({ name }) => /confirm|decide/.test(name)));
  await assert.rejects(run("preview_action", { action: "decide", case: "SR-001" }), /不支持/);
  await assert.rejects(run("preview_action", { action: "run_due" }), /不支持/);

  const form = preview(store, customer, "receipt", { tx: "TX-COFFEE" });
  assert.throws(() => state.confirm(store, customer, form.token, true), /原工作台/);
  await run("preview_action", { action: "receipt", tx: "TX-COFFEE" }, "生成 TX-COFFEE 回单");
  const chat = lastCard("preview");
  assert.throws(() => confirm(store, customer, chat.token, true), /原工作台/);
  assert.throws(() => state.confirm(store, stranger, chat.token, true), /原工作台/);
  assert.throws(() => state.confirm(store, staff, chat.token, true), /客户工作台/);
  const result = state.confirm(store, customer, chat.token, true);
  assert.deepEqual(state.confirm(store, customer, chat.token, true), result);
  assert.equal(store.number("SELECT count(*) FROM receipts"), 1);
});

test("后续预览或新消息会替换旧卡，过期或用户取消后禁止办理", async () => {
  const receipt = (tx: string) => run("preview_action", { action: "receipt", tx }, `生成 ${tx} 回单`);
  await receipt("TX-COFFEE");
  const first = lastCard("preview");
  await receipt("TX-MEMBER");
  const second = lastCard("preview");
  assert.equal(state.status(store, customer, first.token), "superseded");
  assert.throws(() => state.confirm(store, customer, first.token, true), /已被替换/);
  store.transaction(() => state.invalidate(store, customer));
  assert.equal(state.status(store, customer, second.token), "superseded");
  assert.equal(store.number("SELECT count(*) FROM receipts"), 0);

  await receipt("TX-MEMBER");
  const expired = lastCard("preview");
  store.run("UPDATE previews SET expires=0 WHERE token=?", expired.token);
  assert.equal(state.status(store, customer, expired.token), "expired");
  assert.throws(() => state.confirm(store, customer, expired.token, true), /已过期/);

  await receipt("TX-MEMBER");
  const cancelled = lastCard("preview");
  assert.equal(store.first("SELECT 1 FROM previews WHERE token=?", expired.token), undefined);
  assert.equal(state.status(store, customer, expired.token), "expired");
  assert.equal(state.confirm(store, customer, cancelled.token, false), null);
  assert.equal(state.confirm(store, customer, cancelled.token, false), null);
  assert.equal(state.status(store, customer, cancelled.token), "cancelled");
  assert.throws(() => state.confirm(store, customer, cancelled.token, true), /已取消/);
  assert.equal(store.number("SELECT count(*) FROM receipts"), 0);
});

test("确认结果和历史写入同事务，失败时账本保持原样", async () => {
  const before = store.balance("main");
  await run("preview_redemption", { product: "P01", amount: 100 }, "赎回日日盈100元");
  const card = lastCard("preview");
  assert.equal(store.balance("main"), before);
  assert.throws(() => state.confirm(store, customer, card.token, true, () => {
    throw new Error("历史写入失败");
  }), /历史写入失败/);
  assert.equal(state.status(store, customer, card.token), "pending");
  assert.equal(store.balance("main"), before);
  const result = state.confirm(store, customer, card.token, true, (result) => {
    assert.equal(state.status(store, customer, card.token), "confirmed");
    assert.ok(result?.ref);
  });
  assert.equal(result?.status, "已办理");
  assert.equal(store.balance("main") - before, 10_000);
  assert.equal(store.number("SELECT cents FROM lots WHERE id='LOT-001'"), 1_190_000);
});

test("延期确认生成待审申请，未改变还款计划", async () => {
  const due = shiftDay(today(), 3);
  await run("preview_extension", { loan: "LN-26001", days: 7 }, "我的下一期顺延7天");
  const card = lastCard("preview");
  assert.equal(map(card.details).当前到期日, due);
  assert.equal(map(card.details).拟调整至, shiftDay(due, 7));
  assert.equal(map(card.details).延期费, "¥0.00");
  assert.equal(store.number("SELECT count(*) FROM cases"), 0);
  const result = state.confirm(store, customer, card.token, true);
  assert.equal(result?.status, "待处理");
  assert.deepEqual(store.first("SELECT due FROM bills WHERE loan='LN-26001' AND n=1")?.due, due);
  await assert.rejects(
    run("preview_redemption", { product: "P02", amount: 50 }, "赎回月享50元"),
    /可赎回份额不足/,
  );
});

test("人工交接预览确认后进入共用服务队列，保留核查事项与编号", async () => {
  await run("preview_handoff", {
    subject: "核对支付扣款",
    request: "请人工确认这笔订单为何被扣款",
    facts: "平台账本显示 TX-PAY-0500 商户支付失败且已扣账 ¥500.00；客述未收到商品",
    pending: "核对商户订单和扣款状态，回填书面答复",
    ref: "TX-PAY-0500",
  }, "请转人工核查这笔支付");
  const handoff = lastCard("preview");
  assert.equal(handoff.action, "service");
  assert.equal(map(handoff.details).关联编号, "TX-PAY-0500");
  assert.match(map(handoff.details).情况说明, /用户诉求.*扣款\n已核事实或客述.*客述.*\n待人工处理/);
  assert.equal(store.number("SELECT count(*) FROM cases"), 0);

  const submitted = state.confirm(store, customer, handoff.token, true)!;
  const row = store.first<{ kind: string; ref: string; status: string }>(
    "SELECT kind,ref,status FROM cases WHERE id=?", submitted.ref,
  );
  assert.equal(row?.kind, "service");
  assert.equal(row.ref, "TX-PAY-0500");
  assert.equal(row.status, "待处理");
  const staffResponse = preview(store, staff, "decide", {
    case: submitted.ref, decision: "yes", reason: "已核对扣款，书面结果见服务中心。",
  });
  confirm(store, staff, staffResponse.token, true);
  await run("query_cases", { case: submitted.ref });
  const details = lastCard("records");
  assert.equal(map(details.details).状态, "已答复");
  assert.match(map(details.rows![0]).记录, /已核对扣款/);
});
