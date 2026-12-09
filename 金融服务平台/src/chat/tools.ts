import type { AgentTool } from "@earendil-works/pi-agent-core";
import { actions, groups, products, type Action } from "../catalog.ts";
import {
  cancelChatPreview,
  chatPreviewStatus,
  confirm,
  invalidateChatPreviews,
  preview,
  type PreviewInvalidation,
  type PreviewStatus,
  type Session,
} from "../platform.ts";
import { shiftDay, today, type Store } from "../storage.ts";
import { check, field, money, plan, type Params, type Result } from "../values.ts";
import { searchPolicies, type Policy } from "./policies.ts";
import {
  detailsList,
  queryAccount,
  queryBills,
  queryCases,
  queryHoldings,
  queryLoans,
  queryNotices,
  queryProducts,
  queryReceipts,
  queryTransactions,
  type CustomerEntry,
  type Detail,
  type RecordsCard,
} from "./queries.ts";

export { allPolicies, searchPolicies } from "./policies.ts";
export type { PreviewStatus } from "../platform.ts";
export type { Detail } from "./queries.ts";
export type PolicyMode = "keyword" | "full";
export type PreviewCard = {
  kind: "preview";
  token: string;
  action: Action;
  title: string;
  details: Detail[];
  expiresAt: string;
  status: PreviewStatus;
};
export type PoliciesCard = { kind: "policies"; title: string; items: Policy[] };
export type ChatEvidenceCard = PreviewCard | PoliciesCard | RecordsCard;

function requireCustomer(session: Session) {
  check(session.role === "customer", "请在客户工作台使用站内客服。");
}

export class ChatPreviewState {
  invalidate(s: Store, session: Session, status: PreviewInvalidation = "superseded") {
    requireCustomer(session);
    invalidateChatPreviews(s, session, status);
  }

  invalidateToken(s: Store, session: Session, token: string, status: PreviewInvalidation = "superseded") {
    requireCustomer(session);
    invalidateChatPreviews(s, session, status, token);
  }

  status(s: Store, session: Session, token: string) {
    requireCustomer(session);
    return chatPreviewStatus(s, session, token);
  }

  confirm(s: Store, session: Session, token: unknown, confirmed: unknown, onFinish?: (result: Result | null) => void) {
    requireCustomer(session);
    if (confirmed === false) return cancelChatPreview(s, session, token, onFinish);
    return confirm(s, session, token, confirmed, "chat", onFinish);
  }
}

type ToolContext = {
  store: Store;
  session: Session;
  previewState: ChatPreviewState;
  userText: string;
  recentUserTexts?: readonly string[];
  policyMode?: PolicyMode;
  onCard: (card: ChatEvidenceCard) => void;
};

type Choice = { id: string; description: string; cues: string[]; day?: string };
const normalize = (value: string) => value.normalize("NFKC").toUpperCase();
const identifier = (value: string | number | undefined) => normalize(String(value ?? "").trim());

function choiceFromText(text: string, choices: Choice[], ids: RegExp) {
  const normalized = normalize(text);
  const explicit = normalized.match(ids);
  if (explicit) return choices.filter((choice) => explicit.includes(choice.id));
  const dates = choices.some((choice) => choice.day);
  let day = dates ? normalized.match(/\d{4}-\d{2}-\d{2}/)?.[0] : undefined;
  if (dates && !day) {
    if (normalized.includes("昨天")) day = shiftDay(today(), -1);
    else if (normalized.includes("前天")) day = shiftDay(today(), -2);
    else if (normalized.includes("今天")) day = today();
  }
  const hasCue = (choice: Choice) => choice.cues.some((cue) => cue && normalized.includes(normalize(cue)));
  const cueSpecified = choices.some(hasCue);
  return choices.filter((choice) =>
    (cueSpecified || day) && (!cueSpecified || hasCue(choice)) && (!day || choice.day === day),
  );
}

function checkChoice(c: ToolContext, chosen: string, choices: Choice[], ids: RegExp, subject: string) {
  const current = normalize(c.userText);
  const explicit = current.match(ids);
  if (explicit) {
    check(new Set(explicit).size === 1 && explicit[0] === chosen, `请先向用户确认要办理的${subject}，当前消息指定了其他编号或多个编号。`);
    return;
  }
  if (choices.length < 2) return;
  let matching = choiceFromText(current, choices, ids);
  if (!matching.length && /^(原因|用途|备注|因为|说明|延期|顺延|金额|赎回金额|赎回|申购|买|延后|\d)/.test(current.trim()) &&
    !/(不是|换|改成|另一|不要)/.test(current)) {
    const previous = c.recentUserTexts?.at(-1) ?? "";
    matching = choiceFromText(previous, choices, ids);
  }
  check(matching.length === 1 && matching[0].id === chosen,
    `有多项候选${subject}，请让用户选定再预览：` +
    choices.slice(0, 8).map(({ id, description }) => `${id}（${description}）`).join("、") + "。",
  );
}

function verifyTarget(c: ToolContext, action: Action, params: Params) {
  const s = c.store;
  if (action === "dispute" || action === "receipt") {
    const tx = identifier(params.tx);
    const selected = s.first<CustomerEntry>("SELECT * FROM tx WHERE id=?", tx);
    params.tx = tx;
    if (!selected) return;
    const eligible = action === "dispute" ? "AND kind='消费' AND cents<0" : "";
    const rows = s.all<CustomerEntry>(`SELECT * FROM tx WHERE abs(cents)=? ${eligible} ORDER BY at DESC,rowid DESC`, Math.abs(selected.cents));
    checkChoice(c, tx, rows.map((row) => ({
      id: row.id,
      description: `${row.merchant || row.label}，${row.at.slice(0, 10)}，${money(Math.abs(row.cents))}`,
      cues: [row.merchant, row.label],
      day: row.at.slice(0, 10),
    })), /\bTX-[A-Z0-9-]+/g, "交易");
  }
  if (action === "extend" || action === "repay" || action === "settle") {
    const loan = identifier(params.loan);
    params.loan = loan;
    const rows = s.all<{ loan: string; due: string }>(
      "SELECT loan,min(due) AS due FROM bills WHERE status='待还' GROUP BY loan ORDER BY due,loan",
    );
    checkChoice(c, loan, rows.map((row) => ({
      id: row.loan, description: `下一待还期 ${row.due}`, cues: [], day: row.due,
    })), /\bLN-[A-Z0-9-]+/g, "合同");
  }
  if (action === "redeem" || action === "buy") {
    const product = identifier(params.product);
    params.product = product;
    const toChoice = (item: typeof products[number]) => ({
      id: item.id, description: item.name, cues: [item.name, item.name.split("·").at(-1)!],
    });
    const explicit = choiceFromText(c.userText, products.map(toChoice), /\bP\d{2}\b/g);
    check(!explicit.length || (explicit.length === 1 && explicit[0].id === product),
      "请先向用户核对要办理的产品，当前消息指定了其他产品或多个产品。");
    const options = action === "buy" ? products
      : products.filter((item) => s.first("SELECT 1 FROM lots WHERE product=? AND cents>0", item.id));
    checkChoice(c, product, options.map(toChoice), /\bP\d{2}\b/g, "产品");
  }
  if (action === "note" || action === "withdraw") {
    const id = identifier(params.case);
    params.case = id;
    const rows = s.all<{ id: string; title: string }>(
      "SELECT id,title FROM cases WHERE status='待处理' ORDER BY at DESC,rowid DESC",
    );
    checkChoice(c, id, rows.map((row) => ({
      id: row.id, description: row.title, cues: [row.title],
    })), /\bSR-[A-Z0-9-]+/g, "工单");
  }
}

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const int = (description: string, minimum: number, maximum: number) => ({
  type: "integer", description, minimum, maximum,
});
const oneOf = (description: string, values: readonly string[]) => ({ type: "string", description, enum: values });
const moneyArg = (description: string) => ({ type: ["number", "string"], description });
const pagination = {
  limit: int("一页返回条数，默认 8", 1, 20),
  offset: int("从第几条开始，默认 0", 0, 10000),
};
const txId = str("准确流水号，如 TX-PAY-0500");
const loanId = str("准确贷款合同号，如 LN-26001");
const productId = str("准确产品编号，如 P01");
const caseId = str("准确工单号，以 SR- 开头");
const reason = str("用户提供的事由或说明");
const value = oneOf("开启或关闭，on 表示开启，off 表示关闭", ["on", "off"]);
const amountArg = moneyArg("用户指定的办理金额，单位元，精确到分");

const generalActions = {
  transfer: { source: oneOf("转出账户，main 日常或 reserve 储备", ["main", "reserve"]), amount: amountArg },
  freeze: { value },
  autopay: { value },
  subscription: { value },
  limit: { value: moneyArg("用户指定的新单日转出限额，单位元") },
  reminder: { value: int("提前天数，限 1、3 或 7", 1, 7) },
  contact: { value: str("用户填写的模拟联系人称呼及关系") },
  receipt: { tx: txId },
  buy: { product: productId, amount: amountArg },
  repay: { loan: loanId },
  settle: { loan: loanId },
  apply_loan: { amount: amountArg, months: int("期数，限 3、6 或 12", 3, 12), reason },
  service: { subject: str("用户申请的服务事项"), reason, ref: str("已知的关联业务编号，选填") },
  appointment: { day: str("预约日期 YYYY-MM-DD"), slot: oneOf("预约时段", ["09:30", "14:00", "16:00"]), reason },
  reward: {},
  feedback: { rating: int("评分 1 至 5", 1, 5), reason },
  note: { case: caseId, reason },
  withdraw: { case: caseId },
} satisfies Partial<Record<Action, Record<string, object>>>;
type GeneralAction = keyof typeof generalActions;

function params(raw: unknown): Params {
  check(raw && typeof raw === "object" && !Array.isArray(raw), "请填写办理参数。");
  check(Object.values(raw).every((value) => typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))), "办理参数格式无效。");
  return raw as Params;
}

function draft(c: ToolContext, action: Action, p: Params): PreviewCard {
  verifyTarget(c, action, p);
  const response = preview(c.store, c.session, action, p, "chat");
  return {
    kind: "preview",
    token: response.token,
    action: response.action,
    title: response.title,
    details: detailsList(response.details),
    expiresAt: new Date(response.expires * 1000).toISOString(),
    status: "pending",
  };
}

export function createCustomerTools(c: ToolContext): AgentTool[] {
  requireCustomer(c.session);

  function tool(
    name: string,
    label: string,
    description: string,
    properties: Record<string, object>,
    required: string[],
    resolve: (p: Params) => ChatEvidenceCard,
  ): AgentTool {
    return {
      name, label, description,
      parameters: { type: "object", properties, required, additionalProperties: false },
      executionMode: "sequential",
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        const card = resolve(params(input));
        try {
          c.onCard(card);
        } catch (error) {
          if (card.kind === "preview") c.previewState.invalidateToken(c.store, c.session, card.token, "cancelled");
          throw error;
        }
        const visible = card.kind === "preview"
          ? { title: card.title, details: card.details, status: "等待用户点击卡片确认，业务尚未执行。" }
          : card;
        return { content: [{ type: "text", text: JSON.stringify(visible) }], details: undefined };
      },
    };
  }

  type Query = (s: Store, p: Params) => RecordsCard;
  function query(name: string, label: string, description: string, props: Record<string, object>, fn: Query) {
    return tool(name, label, description, props, [], (p) => c.store.transaction(() => fn(c.store, p), false));
  }

  const tools = [
    query("query_transactions", "核对交易", "按条件读取本人账本。支付状态与账务入账状态独立。办理前查证原流水，同金额多笔时须先请用户选定。",
      {
        tx: txId, keyword: str("原流水号、交易标签、商户、分类或关联编号的关键词"),
        direction: oneOf("收支方向", ["in", "out"]), account: oneOf("账户", ["main", "reserve"]),
        amount: moneyArg("交易绝对金额，单位元"), from: str("最早交易日 YYYY-MM-DD"),
        to: str("最晚交易日 YYYY-MM-DD"), disputable: int("值为 1 时只查已入账消费扣款", 1, 1),
        ...pagination,
      }, queryTransactions),
    query("query_loans", "查合同", "查询本人合同、本金、利率、条款版本和合同状态。",
      { loan: loanId, ...pagination }, queryLoans),
    query("query_bills", "查账单", "默认查询各合同下一待还期。可查指定期次、所有未还账单或完整计划。",
      { loan: loanId, period: int("指定期次", 1, 12), mode: oneOf("下一待还期、未还或完整计划", ["next", "open", "all"]), ...pagination }, queryBills),
    query("query_products", "查产品", "查询教学理财产品、风险、参考年化和持有期，或查询预置教学保单摘要。",
      { product: productId, type: oneOf("产品类型，默认理财", ["fund", "insurance"]) }, queryProducts),
    query("query_holdings", "查持仓", "查询本人理财持仓批次、可赎回日和当前可赎回总额；确认赎回前先核对持有期。",
      { product: productId, lot: str("准确持仓批次编号"), ...pagination }, queryHoldings),
    query("query_cases", "查工单", "查询本人服务记录和处理状态；按工单号查询时返回处理时间线。",
      { case: caseId, ref: str("准确关联交易、合同或业务编号"), keyword: str("事项标题关键词"), status: str("精确工单状态"), ...pagination }, queryCases),
    query("query_account", "查账户", "查询本人余额、剩余转出限额、账户设置、教学账户安全信息或积分权益。",
      { section: oneOf("查询类别，默认余额", ["balance", "preferences", "security", "benefits"]), ...pagination }, queryAccount),
    query("query_receipts", "查回单", "查本人已生成的交易回单。用户要求生成时使用对应办理预览。",
      { receipt: str("准确回单号"), tx: txId, ...pagination }, queryReceipts),
    query("query_notices", "查站内信", "查本人站内信和关联业务编号。",
      { ref: str("准确关联业务编号"), ...pagination }, queryNotices),
    tool("simulate_budget", "收支试算", "按用户提供的金额执行收支、应急储备与还款预算试算。",
      {
        income: moneyArg("月收入，元"), expense: moneyArg("月必要开支，元"), budget: moneyArg("可用于还款的月预算，元"),
        debt1: moneyArg("第一笔债务余额，元"), rate1: num("第一笔债务年利率，百分数，如 8.2"),
        debt2: moneyArg("第二笔债务余额，元"), rate2: num("第二笔债务年利率，百分数，如 8.2"),
      }, ["income", "expense", "budget"],
      (p) => ({ kind: "records", title: "收支与债务试算", details: detailsList(plan(p)) })),
    tool("preview_dispute", "预览交易争议", "按准确原流水和用户的争议原因核验并生成办理预览。商户支付失败、账本已扣款时可按原交易核查。匹配多笔时先澄清。",
      { tx: txId, reason }, ["tx", "reason"], (p) => draft(c, "dispute", p)),
    tool("preview_extension", "预览还款延期", "试算指定合同下一期的新到期日和延期费，并生成申请预览；确认提交后等待经办。",
      { loan: loanId, days: int("用户指定的顺延天数", 1, 30) }, ["loan", "days"], (p) => draft(c, "extend", p)),
    tool("preview_redemption", "预览持仓赎回", "核验指定产品的可赎回持仓与金额，并生成赎回预览。",
      { product: productId, amount: amountArg }, ["product", "amount"], (p) => draft(c, "redeem", p)),
    tool("preview_handoff", "预览人工交接", "在用户明确要求人工核查或转接时预览服务工单。已核事实必须来自平台查询，用户陈述要注明客述，无法核实的事实列为待核。确认后服务中心与经办台均可查。",
      {
        subject: str("简短交接事项标题，不超过 45 字"),
        request: str("真实用户的诉求，不超过 60 字"),
        facts: str("已查证的业务状态以及明确标为客述的信息，不超过 100 字；无已核事实时写待核"),
        pending: str("需要经办核查或答复的具体事项，不超过 80 字"),
        ref: str("准确的关联交易、合同或已有工单号，选填"),
      }, ["subject", "request", "facts", "pending"], (p) => {
        const subject = "人工交接 · " + field(p, "subject", 45);
        const reason = [
          "用户诉求：" + field(p, "request", 60),
          "已核事实或客述：" + field(p, "facts", 100),
          "待人工处理：" + field(p, "pending", 80),
        ].join("\n");
        return draft(c, "service", p.ref ? { subject, reason, ref: field(p, "ref", 90) } : { subject, reason });
      }),
    tool("preview_action", "预览其他客户办理", "生成其他客户业务的预览，用户需点击卡片确认。各 action 及参数：" +
      Object.entries(generalActions).map(([action, fields]) => `${action} ${actions[action as GeneralAction]}[${Object.keys(fields).join("、")}]`).join("；"),
      {
        action: oneOf("客户侧业务编码", Object.keys(generalActions)),
        source: generalActions.transfer.source, amount: amountArg, value: moneyArg("业务所需设置值；开关为 on/off"),
        tx: txId, product: productId, loan: loanId, case: caseId, reason,
        months: generalActions.apply_loan.months, subject: generalActions.service.subject,
        ref: generalActions.service.ref, day: generalActions.appointment.day, slot: generalActions.appointment.slot,
        rating: generalActions.feedback.rating,
      }, ["action"], ({ action, ...p }) => {
        check(typeof action === "string" && Object.hasOwn(generalActions, action), "不支持该项客户办理。");
        const fields = generalActions[action as GeneralAction];
        const scoped = Object.fromEntries(Object.entries(p).filter(([key]) => Object.hasOwn(fields, key)));
        return draft(c, action as GeneralAction, scoped);
      }),
  ];
  if (c.policyMode !== "full") tools.unshift(tool(
    "search_policies", "检索业务规则", "从本平台规则目录按中文关键词、场景编号或业务组查询条款；引用返回的编号和版本。",
    { query: str("关键词或 KB-001 形式的完整条款编号，可填写多个编号"), limit: int("条数，默认 6", 1, 8), group: oneOf("业务分类", groups) },
    ["query"], (p) => ({
      kind: "policies", title: "相关业务规则",
      items: searchPolicies(String(p.query ?? ""), p.limit === undefined ? 6 : Number(p.limit), p.group === undefined ? undefined : String(p.group)),
    }),
  ));
  return tools;
}
