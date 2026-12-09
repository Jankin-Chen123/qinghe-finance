import type { SQLInputValue } from "node:sqlite";
import { actions, products, type Action } from "../catalog.ts";
import { shiftDay, today, type Bill, type Entry, type Store, type Ticket } from "../storage.ts";
import { amount, check, integer, money, type Details, type Params } from "../values.ts";

export type Detail = { label: string; value: string };
export type RecordsCard = { kind: "records"; title: string; details: Detail[]; rows?: Detail[][] };
export const detailsList = (details: Details): Detail[] =>
  Object.entries(details).map(([label, value]) => ({ label, value }));

function records(title: string, details: Details, rows?: Details[]): RecordsCard {
  const card: RecordsCard = { kind: "records", title, details: detailsList(details) };
  if (rows) card.rows = rows.map(detailsList);
  return card;
}

function found(title: string, rows: Details[], unit: string, details: Details = {}) {
  return records(title, { 查询结果: rows.length ? `${rows.length} ${unit}` : "无符合条件的记录", ...details }, rows);
}

const accountNames = { main: "日常账户", reserve: "储备账户" };
const flag = (value: boolean) => (value ? "已开启" : "未开启");
const timestamp = (value: string) => value.replace("T", " ");
const exact = (value: string | number | undefined) => String(value ?? "").trim().toUpperCase();
const pageLimit = (p: Params, fallback = 8) => integer(p.limit ?? fallback, 1, 20);
const pageOffset = (p: Params) => integer(p.offset ?? 0, 0, 10000);

export function queryAccount(s: Store, p: Params) {
  const section = p.section ?? "balance";
  if (section === "preferences") return records("账户设置", {
    支出保护: flag(s.setting<boolean>("freeze")),
    日转出限额: money(s.setting<number>("limit")),
    会员自动续费: flag(s.setting<boolean>("subscription")),
    自动还款: flag(s.setting<boolean>("autopay")),
    还款提醒: `提前 ${s.setting("reminder")} 天`,
    紧急联系人: s.setting<string>("contact"),
  });
  if (section === "benefits") {
    const rows = s.all<{ id: string; at: string }>(
      "SELECT id,at FROM vouchers ORDER BY at DESC,rowid DESC LIMIT ? OFFSET ?",
      pageLimit(p), pageOffset(p),
    );
    return records("会员与权益", {
      积分余额: String(s.setting("points")),
      模拟商户券: "每张 300 积分",
      会员自动续费: flag(s.setting<boolean>("subscription")),
      会员每期费用: "¥29.00",
    }, rows.map(({ id, at }) => ({ 券号: id, 兑换时间: timestamp(at) })));
  }
  if (section === "security") return records("账户安全", {
    身份核验: "本机预置教学客户已核验",
    支出保护: flag(s.setting<boolean>("freeze")),
    教学信用摘要: "685 分",
    预置设备: "本机浏览器 · DEV-01",
    模拟经办标识: "QH-001",
  });
  check(section === "balance", "账户查询分类无效。");
  const main = s.balance("main"), reserve = s.balance("reserve");
  const investments = s.number("SELECT coalesce(sum(cents),0) FROM lots WHERE cents>0");
  const remainingPrincipal = s.number("SELECT coalesce(sum(principal),0) FROM bills WHERE status='待还'");
  const used = s.number(
    "SELECT coalesce(-sum(cents),0) FROM tx WHERE acct='main' AND kind='账户互转' AND cents<0 AND substr(at,1,10)=?",
    today(),
  );
  return records("账户余额", {
    平台日期: today(),
    日常账户余额: money(main),
    储备账户余额: money(reserve),
    理财持仓价值: money(investments),
    总资产: money(main + reserve + investments),
    贷款剩余本金: money(remainingPrincipal),
    今日剩余转出限额: money(Math.max(0, s.setting<number>("limit") - used)),
    支出保护: flag(s.setting<boolean>("freeze")),
  });
}

function validDate(text: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && shiftDay(text, 0) === text;
}

export type CustomerEntry = Entry & { at: string; payment: string; acct: keyof typeof accountNames };
type TxRow = CustomerEntry & { receipt: string | null; case_ids: string | null; refund: string | null };

export function queryTransactions(s: Store, p: Params) {
  const conditions: string[] = [], values: SQLInputValue[] = [];
  const add = (condition: string, ...args: SQLInputValue[]) => {
    conditions.push(condition);
    values.push(...args);
  };
  if (p.tx) add("t.id=?", exact(p.tx));
  if (p.keyword) add(
    "instr(lower(t.id||' '||t.label||' '||t.kind||' '||coalesce(t.merchant,'')||' '||coalesce(t.ref,'')),?)>0",
    String(p.keyword).trim().toLowerCase(),
  );
  if (p.direction === "in") add("t.cents>0");
  if (p.direction === "out") add("t.cents<0");
  if (p.account) {
    check(p.account === "main" || p.account === "reserve", "账户类型无效。");
    add("t.acct=?", p.account);
  }
  if (p.amount !== undefined) add("abs(t.cents)=?", amount(p.amount));
  if (p.disputable) add("t.kind='消费' AND t.cents<0");
  for (const [key, condition] of [["from", "substr(t.at,1,10)>=?"], ["to", "substr(t.at,1,10)<=?"]]) {
    if (!p[key]) continue;
    const date = String(p[key]);
    check(validDate(date), "请输入有效日期，格式为 YYYY-MM-DD。");
    add(condition, date);
  }
  check(!p.from || !p.to || String(p.from) <= String(p.to), "开始日期应早于或等于结束日期。");
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const rows = s.all<TxRow>(
    `SELECT t.*, (SELECT id FROM receipts WHERE tx=t.id) AS receipt,
      (SELECT group_concat(id,'、') FROM cases WHERE ref=t.id) AS case_ids,
      (SELECT id FROM tx WHERE kind='退款' AND ref=t.id LIMIT 1) AS refund
      FROM tx AS t ${where} ORDER BY t.at DESC,t.rowid DESC LIMIT ? OFFSET ?`,
    ...values, pageLimit(p), pageOffset(p),
  );
  return found("交易明细", rows.map((row) => ({
    流水号: row.id,
    交易: row.label,
    商户或对手方: row.merchant || "—",
    入账金额: money(row.cents),
    账户: accountNames[row.acct],
    交易时间: timestamp(row.at),
    支付状态: row.payment,
    账务状态: "已入账",
    类型: row.kind,
    ...(row.case_ids && { 关联工单: row.case_ids }),
    ...(row.ref && { 关联编号: row.ref }),
    ...(row.receipt && { 回单号: row.receipt }),
    ...(row.refund && { 退款流水: row.refund }),
  })), "笔");
}

type Loan = { id: string; principal: number; rate_bp: number; created: string; outstanding: number };

export function queryLoans(s: Store, p: Params) {
  const loan = exact(p.loan);
  const rows = s.all<Loan>(
    `SELECT l.*, (SELECT coalesce(sum(principal),0) FROM bills
      WHERE loan=l.id AND status='待还') AS outstanding FROM loans AS l
      WHERE (?='' OR l.id=?) ORDER BY l.created DESC,l.rowid DESC LIMIT ? OFFSET ?`,
    loan, loan, pageLimit(p), pageOffset(p),
  );
  return found("贷款合同", rows.map((row) => ({
    合同号: row.id,
    产品: "青禾周转贷",
    合同本金: money(row.principal),
    剩余本金: money(row.outstanding),
    固定年利率: `${row.rate_bp / 100}%`,
    还款方式: "等额本金",
    条款版本: "1.0",
    签订时间: timestamp(row.created),
    合同状态: row.outstanding ? "还款中" : "已结清",
  })), "份");
}

export function queryBills(s: Store, p: Params) {
  const loan = exact(p.loan);
  const mode = p.mode ?? (p.period ? "all" : "next");
  check(mode === "next" || mode === "open" || mode === "all", "账单查询范围无效。");
  const period = p.period === undefined ? null : integer(p.period, 1, 12);
  const rows = s.all<Bill>(
    `SELECT b.* FROM bills AS b WHERE (?='' OR b.loan=?) AND (? IS NULL OR b.n=?)
      AND (?='all' OR b.status='待还')
      AND (?<>'next' OR b.n=(SELECT min(n) FROM bills WHERE loan=b.loan AND status='待还'))
      ORDER BY b.due,b.loan,b.n LIMIT ? OFFSET ?`,
    loan, loan, period, period, mode, mode, pageLimit(p, 12), pageOffset(p),
  );
  return found("还款账单", rows.map((row) => ({
    合同号: row.loan,
    期次: String(row.n),
    到期日: row.due,
    本金: money(row.principal),
    利息: money(row.interest),
    账单合计: money(row.principal + row.interest),
    状态: row.status === "待还" && row.due < today() ? "已逾期" : row.status,
    已办延期: row.extended ? "是" : "否",
  })), "期", { 平台日期: today() });
}

export function queryProducts(_s: Store, p: Params) {
  if (p.type === "insurance") return records("教学保障计划", {
    保单号: "INS-26001",
    状态: "演示保障期内",
    服务: "保单资料与理赔材料由专员核对",
  });
  const product = exact(p.product);
  return found("理财产品", products.filter((row) => !product || row.id === product).map((row) => ({
    产品编号: row.id,
    产品: row.name,
    风险级别: row.risk,
    演示参考年化: row.rate,
    起购金额: money(row.min),
    教学净值: "¥1.00",
    最短持有期: `${row.days} 天`,
  })), "款");
}

export function queryHoldings(s: Store, p: Params) {
  const product = exact(p.product), lot = exact(p.lot), day = today();
  const totals = s.first<{ total: number; redeemable: number }>(
    `SELECT coalesce(sum(cents),0) total,coalesce(sum(CASE WHEN unlock<=? THEN cents ELSE 0 END),0) redeemable
      FROM lots WHERE cents>0 AND (?='' OR product=?) AND (?='' OR id=?)`,
    day, product, product, lot, lot,
  )!;
  const rows = s.all<{ id: string; product: string; cents: number; unlock: string }>(
    `SELECT id,product,cents,unlock FROM lots WHERE cents>0 AND (?='' OR product=?) AND (?='' OR id=?)
      ORDER BY unlock,rowid LIMIT ? OFFSET ?`,
    product, product, lot, lot, pageLimit(p), pageOffset(p),
  );
  return found("理财持仓", rows.map((row) => ({
    批次号: row.id,
    产品编号: row.product,
    产品: products.find((product) => product.id === row.product)?.name ?? row.product,
    持仓价值: money(row.cents),
    可赎回日: row.unlock,
    状态: row.unlock <= day ? "可赎回" : "持有期内",
  })), "批", { 平台日期: day, 持仓总价值: money(totals.total), 可赎回总额: money(totals.redeemable) });
}

export function queryCases(s: Store, p: Params) {
  const id = exact(p.case), ref = exact(p.ref);
  const keyword = String(p.keyword ?? "").trim(), status = String(p.status ?? "");
  const rows = s.all<Ticket & { at: string }>(
    `SELECT * FROM cases WHERE (?='' OR id=?) AND (?='' OR upper(ref)=?)
      AND (?='' OR instr(title,?)>0) AND (?='' OR status=?)
      ORDER BY at DESC,rowid DESC LIMIT ? OFFSET ?`,
    id, id, ref, ref, keyword, keyword, status, status, pageLimit(p), id ? 0 : pageOffset(p),
  );
  const list = rows.map((row) => ({
    工单号: row.id,
    事项: row.title,
    业务: actions[row.kind as Action] ?? row.kind,
    状态: row.status,
    关联编号: row.ref || "—",
    受理时间: timestamp(row.at),
  }));
  if (id && list[0]) {
    const row = rows[0];
    const payload = JSON.parse(row.payload);
    let submitted: Details;
    switch (row.kind) {
      case "dispute":
        submitted = { 提交原因: payload.reason, 争议金额: money(payload.cents) };
        break;
      case "extend":
        submitted = {
          申请延期的期次: String(payload.n), 原到期日: payload.due,
          申请到期日: payload.new, 申请顺延天数: String(payload.days),
        };
        break;
      case "apply_loan":
        submitted = { 申请本金: money(payload.cents), 分期期数: String(payload.months), 申请用途: payload.purpose };
        break;
      default:
        submitted = Object.fromEntries(Object.entries(payload)
          .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    }
    const events = s.all<{ actor: string; at: string; body: string }>(
      "SELECT actor,at,body FROM events WHERE case_id=? ORDER BY id DESC LIMIT ? OFFSET ?",
      id, pageLimit(p), pageOffset(p),
    );
    return records("工单详情", { ...list[0], ...submitted }, events.map((event) => ({
      时间: timestamp(event.at), 角色: event.actor, 记录: event.body,
    })));
  }
  return found("服务工单", list, "条");
}

export function queryReceipts(s: Store, p: Params) {
  type Receipt = { id: string; tx: string; at: string; label: string; merchant: string; cents: number };
  const id = exact(p.receipt), tx = exact(p.tx);
  const rows = s.all<Receipt>(
    `SELECT r.*,t.label,t.merchant,t.cents FROM receipts r JOIN tx t ON t.id=r.tx
      WHERE (?='' OR r.id=?) AND (?='' OR t.id=?) ORDER BY r.at DESC,r.rowid DESC LIMIT ? OFFSET ?`,
    id, id, tx, tx, pageLimit(p), pageOffset(p),
  );
  return found("交易回单", rows.map((row) => ({
    回单号: row.id,
    原流水号: row.tx,
    生成时间: timestamp(row.at),
    交易: row.label,
    交易对象: row.merchant || "—",
    入账金额: money(row.cents),
  })), "张");
}

export function queryNotices(s: Store, p: Params) {
  type Notice = { title: string; detail: string; at: string; ref: string };
  const ref = exact(p.ref);
  const rows = s.all<Notice>(
    "SELECT title,detail,at,ref FROM notices WHERE (?='' OR upper(ref)=?) ORDER BY id DESC LIMIT ? OFFSET ?",
    ref, ref, pageLimit(p), pageOffset(p),
  );
  return found("站内信", rows.map((row) => ({
    标题: row.title, 内容: row.detail, 关联编号: row.ref, 时间: timestamp(row.at),
  })), "条");
}
