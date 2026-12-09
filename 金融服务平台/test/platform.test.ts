import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server.ts";
import { Store, today, shiftDay } from "../src/storage.ts";
import { amount } from "../src/values.ts";

let temp: string,
  path: string,
  app: ReturnType<typeof createApp>,
  cookie: string;
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "qinghe-test-"));
  path = join(temp, "trial.sqlite3");
  app = createApp(path);
  cookie = "";
});
afterEach(async () => {
  await app.close();
  rmSync(temp, { recursive: true, force: true });
});
async function request(route: string, data?: object, as = cookie) {
  const response = await app.inject({
    method: data ? "POST" : "GET",
    url: "/api/" + route,
    headers: { cookie: as },
    payload: data,
  });
  if (response.cookies.length)
    cookie = response.cookies[0].name + "=" + response.cookies[0].value;
  return response;
}
async function state() {
  return (await request("state")).json();
}
type P = Record<string, string | number>;
async function preview(action: string, params: P = {}) {
  const r = await request("preview", { action, params });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token as string;
}
async function confirm(token: string) {
  const r = await request("confirm", { token, confirmed: true });
  assert.equal(r.statusCode, 200, r.body);
  return r.json();
}
async function act(a: string, p: P = {}) {
  return confirm(await preview(a, p));
}
async function reject(action: string, params: P) {
  assert.equal((await request("preview", { action, params })).statusCode, 400);
}
async function staff() {
  assert.equal((await request("role", { role: "staff" })).statusCode, 200);
}
test("退款审批、原流水关联、角色边界和重复确认", async () => {
  const before = await state(),
    tx = "TX-PAY-0500",
    token = await preview("dispute", { tx, reason: "核对扣款" });
  assert.equal((await state()).cases.length, 0);
  const r = await confirm(token);
  assert.deepEqual(await confirm(token), r);
  assert.deepEqual((await state()).accounts, before.accounts);
  await reject("dispute", { tx, reason: "重复" });
  await reject("decide", { case: r.ref, decision: "yes", reason: "核准" });
  await act("note", { case: r.ref, reason: "补充交易时间" });
  await staff();
  const approved = await act("decide", {
    case: r.ref,
    decision: "yes",
    reason: "已核对",
  });
  assert.equal(approved.status, "已核准");
  const end = await state();
  assert.equal(end.accounts.main - before.accounts.main, 50000);
  assert.equal(end.events.length, 3);
  assert.equal(
    end.tx.filter(
      (x: { kind: string; ref: string }) => x.kind === "退款" && x.ref === tx,
    ).length,
    1,
  );
  await reject("decide", { case: r.ref, decision: "yes", reason: "重复" });
});
test("延期申请、过期申请与审批后日期", async () => {
  const loan = "LN-26001",
    initial = (await state()).bills;
  const r = await act("extend", { loan, days: 7 });
  assert.deepEqual((await state()).bills, initial);
  await staff();
  await act("decide", { case: r.ref, decision: "yes", reason: "核准" });
  const updated = (await state()).bills;
  for (let i = 0; i < initial.length; i++)
    assert.equal(updated[i].due, shiftDay(initial[i].due, 7));
  await reject("extend", { loan, days: 7 });
  await act("repay", { loan });
  const stale = await act("extend", { loan, days: 4 });
  await act("repay", { loan });
  await reject("decide", {
    case: stale.ref,
    decision: "yes",
    reason: "原期次变更",
  });
  await act("decide", {
    case: stale.ref,
    decision: "no",
    reason: "原期次已还",
  });
});
test("放款分期尾差与提前结清", async () => {
  const before = (await state()).accounts.main;
  const r = await act("apply_loan", {
    amount: "1000.01",
    months: 3,
    reason: "教学借款",
  });
  await staff();
  const approved = await act("decide", {
    case: r.ref,
    decision: "yes",
    reason: "资料齐全",
  });
  const loan = approved.details["新合同"];
  const snapshot = await state(),
    bills = snapshot.bills.filter((b: { loan: string }) => b.loan === loan);
  assert.equal(
    bills.reduce(
      (sum: number, b: { principal: number }) => sum + b.principal,
      0,
    ),
    100001,
  );
  assert.equal(snapshot.accounts.main - before, 100001);
  await act("settle", { loan });
  await reject("repay", { loan });
  assert.ok(
    (await state()).bills
      .filter((b: { loan: string }) => b.loan === loan)
      .every((b: { status: string }) => b.status === "已结清"),
  );
});
test("冻结、转出限额、双边记账与明确确认", async () => {
  await act("freeze", { value: "on" });
  await reject("transfer", { source: "main", amount: 100 });
  await reject("buy", { product: "P01", amount: 100 });
  await act("freeze", { value: "off" });
  await act("limit", { value: 150 });
  const before = (await state()).accounts,
    t = await preview("transfer", { source: "main", amount: 100 });
  assert.equal(
    (await request("confirm", { token: t, confirmed: false })).statusCode,
    400,
  );
  await confirm(t);
  await reject("transfer", { source: "main", amount: 51 });
  const after = (await state()).accounts;
  assert.equal(after.reserve - before.reserve, 10000);
  assert.equal(before.main - after.main, 10000);
});
test("产品持有期与赎回到账", async () => {
  const initial = (await state()).accounts.main;
  await act("buy", { product: "P02", amount: 1000 });
  await reject("redeem", { product: "P02", amount: 1 });
  await act("buy", { product: "P01", amount: 500 });
  await act("redeem", { product: "P01", amount: 500 });
  assert.equal((await state()).accounts.main, initial - 100000);
});
test("到期检查不会重复扣款或发送提醒", async () => {
  const s = new Store(path);
  s.run("UPDATE bills SET due=? WHERE n=1", today());
  s.db.close();
  const before = (await state()).accounts.main;
  await act("autopay", { value: "on" });
  assert.equal((await act("run_due")).details["已扣期次"], "1");
  const paid = (await state()).accounts.main;
  assert.ok(paid < before);
  assert.equal((await act("run_due")).details["新增提醒"], "0");
  assert.equal((await state()).accounts.main, paid);
});
test("回单、偏好、积分、预约、撤回、评价、工单及重启", async () => {
  const r = await act("receipt", { tx: "TX-COFFEE" });
  assert.equal((await act("receipt", { tx: "TX-COFFEE" })).ref, r.ref);
  await act("contact", { value: "林青 / 家人" });
  await act("subscription", { value: "off" });
  await act("reminder", { value: 7 });
  for (let i = 0; i < 4; i++) await act("reward");
  await reject("reward", {});
  assert.equal((await state()).settings.points, 80);
  const p = { day: shiftDay(today(), 2), slot: "14:00", reason: "咨询" },
    apt = await act("appointment", p);
  await reject("appointment", p);
  await act("withdraw", { case: apt.ref });
  await act("appointment", p);
  await act("feedback", { rating: 5, reason: "已收到回单" });
  await act("service", {
    subject: "申请说明",
    reason: "核对版本",
    ref: "LN-26001",
  });
  const before = await state();
  await app.close();
  app = createApp(path);
  cookie = "";
  const after = await state();
  assert.deepEqual(after.settings, before.settings);
  assert.deepEqual(after.cases, before.cases);
  assert.deepEqual(after.receipts, before.receipts);
});
test("试算精度、跨会话令牌和过期状态不会污染账本", async () => {
  assert.equal((await state()).scenes.length, 50);
  const token = await preview("transfer", { source: "main", amount: 100 });
  const original = cookie;
  assert.equal(
    (await request("confirm", { token, confirmed: true }, "")).statusCode,
    400,
  );
  cookie = original;
  await act("transfer", { source: "main", amount: 50 });
  const before = (await state()).accounts;
  assert.equal(
    (await request("confirm", { token, confirmed: true })).statusCode,
    400,
  );
  assert.deepEqual((await state()).accounts, before);
  await reject("transfer", { source: "main", amount: "1.999" });
  await reject("transfer", { source: "main", amount: "NaN" });
  assert.equal(amount("1.001e1"), 1001);
  const p = await request("plan", {
    income: 8000,
    expense: 4500,
    budget: 2000,
    debt1: 1500,
    rate1: 18,
    debt2: 5000,
    rate2: 4,
  });
  assert.match(p.json().details["债务 1"], /1,500.00/);
  assert.match(p.json().details["债务 2"], /500.00/);
});
