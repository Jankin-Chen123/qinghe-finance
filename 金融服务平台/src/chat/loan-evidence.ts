import { amount, money, type Params } from "../values.ts";
import type { RecordsCard } from "./queries.ts";

type LoanMode = "next" | "overdue" | "settlement" | "open" | "schedule";
export type LoanCheck = { mode: LoanMode; loan?: string; period?: number };
type LoanTool = "query_loans" | "query_bills";
export type ReadLoanTool = (name: LoanTool, input: Params, project: (card: RecordsCard) => RecordsCard) => Promise<RecordsCard | undefined>;

const otherPerson = /他人|别人|第三方|(?:朋友|同事|家人|父母|爸爸|妈妈|配偶|爱人|老公|老婆|孩子|客户)(?:的)?(?:贷款|借款|合同|账单|还款|逾期)|(?:我(?:的)?|替|帮)(?:朋友|同事|家人|父母|爸|妈|配偶|爱人|老公|老婆|孩子|客户)|(?:他|她)的(?:贷款|借款|合同|账单|还款|逾期)|代查|替(?:他|她)/;
const cancelled = /取消|不用查|别查|不查了|先不查|不想查|不查账|改问|换(?:个|一个)问题|先不(?:看|核对)|等会儿再查/;
const differentProduct = /信用卡|花呗|白条|房贷|车贷|其他银行|转账|理财|基金|退款|保险|积分|会员/;
const theoretical = /怎么算|如何算|如何计算|计算方式|通用规则|一般情况|假设|会不会|举例|科普|流程是什么|利率是多少|贷款利率|收费标准|(?:有无|有没(?:有)?|要不要|是否).{0,3}(?:罚息|手续费)|是否(?:收费|影响)/;
const externalAttribution = /(?:对方|陌生|来电|短信|电话|催收).*(?:是谁|归属|发的|发来|官方|平台发|冒用|真不真|真假)|(?:是谁|归属|发的|发来|官方|平台发|冒用|真不真|真假).*(?:短信|电话|来电|催收)/;
const own = /本人|自己的|我的|我名下|我这(?:一)?(?:笔|期|个|边)|我(?:目前|现在|想查|想核对|还|已|要|该|得|需要|欠)|帮我(?:查|核对|看|确认)|给我(?:查|核对|看)/;
const verify = /查|核对|看|确认|到底|实际|是多少|多少|哪天|几号|几期|哪一期|有没有|有无|还没|是否|到期了吗|逾期了吗/;
const personalFact = /还款账单|贷款账单|账单金额|应还|待还|未还|已还|还款|还(?:要|需|了|剩|多|有|欠)|结清(?:金|款|金额|要|需|多)|[贷借]款(?:账务|余额)|剩余本金|欠款|逾期(?:账单|金|款|多|了|是|期|吗|有没有)|(?:本期|当期|这期|下期|下一期).{0,8}(?:多少|到期|几号)|到期(?:金|款|日|时间)|(?:什么时候|哪天|几号)到期/;
const contractPattern = /\bLN-[A-Z0-9]{3,24}\b/g;
const basicContinuation = /^(?:(?:我(?:的)?|就是|请查|查|看|选|选这笔|就这笔|合同(?:编号|号)?(?:是|为)?)\s*[：:\s]*)*LN-[A-Z0-9]{3,24}[。.!！?？\s]*$/;
const supplemental = /^(?:(?:哦|啊|好的|我)[，、,\s]*)?(?:(?:没有|没有找到|不知道|忘了|找不到|记不清)(?:贷款)?合同(?:号|编号)?|(?:身份证|证件|身份)(?:号|号码)?(?:的)?(?:后四位|末四位|后4位|尾号)(?:是|为|[：:\s])?\s*\d{2,6}|(?:只查|就查|查|看|核对)?(?:本期|这期|当期|下期|下一期|第\s*[一二三四五六七八九十两\d]{1,3}\s*期))(?:[，。.!！?？\s]*)$/;

function targetMode(text: string): LoanMode | undefined {
  if (/结清|一次(?:性)?还清|全还清/.test(text)) return "settlement";
  if (/逾期|过期|拖欠/.test(text)) return "overdue";
  if (/剩余|全部待还|总共还欠|还欠|一共(?:要|需)?还/.test(text)) return "open";
  if (/已还|历史账单|全部期次|还款计划|第\s*[一二三四五六七八九十两\d]{1,3}\s*期/.test(text)) return "schedule";
  if (personalFact.test(text)) return "next";
  return undefined;
}

function periodNumber(text: string) {
  const raw = /第\s*([一二三四五六七八九十两\d]{1,3})\s*期/.exec(text)?.[1];
  if (!raw) return undefined;
  const chinese = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
  const n = raw === "两" ? 2 : /^\d+$/.test(raw) ? Number(raw) : chinese.indexOf(raw);
  return n >= 1 && n <= 12 ? n : undefined;
}

export function classifyLoanCheck(input: string, previous?: LoanCheck): LoanCheck | undefined {
  const text = input.normalize("NFKC").trim().toUpperCase();
  if (otherPerson.test(text) || cancelled.test(text) || differentProduct.test(text) || theoretical.test(text) || externalAttribution.test(text)) return;
  if (text.includes("如果") && !/(?:现在|今天|当前|马上).{0,4}(?:结清|一次性还清)/.test(text)) return;
  const numbers = [...new Set(text.match(contractPattern) ?? [])];
  if (numbers.length > 1) return;
  const mode = targetMode(text);
  const explicit = mode && verify.test(text) && (own.test(text) || !!numbers[0]);
  const continued = previous && (basicContinuation.test(text) || supplemental.test(text) || (mode && verify.test(text)));
  if (!explicit && !continued) return;
  const selectedMode = mode ?? previous?.mode ?? "next";
  const period = periodNumber(text) ?? (selectedMode === previous?.mode ? previous?.period : undefined);
  return { mode: selectedMode, loan: numbers[0] ?? previous?.loan, period };
}

function projectRows(card: RecordsCard, labels: readonly string[]) {
  return (card.rows ?? []).map(row => row.filter(field => labels.includes(field.label)));
}

function field(row: NonNullable<RecordsCard["rows"]>[number], label: string) {
  return row.find(item => item.label === label)?.value;
}

function cents(value: string) {
  return amount(value.replace(/[¥,]/g, ""), 0);
}

const scopeText: Record<LoanMode, string> = {
  next: "首个待还期次", overdue: "已到期且仍未还的期次", settlement: "首个待还期次与剩余本金",
  open: "全部未还期次", schedule: "还款期次及账单状态",
};

export async function collectLoanEvidence(scope: LoanCheck, read: ReadLoanTool): Promise<{ note: string; contract?: string } | undefined> {
  const contracts = await read("query_loans", scope.loan ? { loan: scope.loan, limit: 1 } : { limit: 8 }, card => ({
    ...card,
    details: [{ label: "查询范围", value: scope.loan ? `本人合同 ${scope.loan}` : "本人合同，最多返回 8 份" }, ...card.details],
    rows: projectRows(card, (card.rows?.length ?? 0) > 1
      ? ["合同号", "产品", "签订时间", "合同状态"] : ["合同号", "剩余本金", "合同状态"]),
  }));
  if (!contracts) return;
  if (!contracts.rows?.length) return { note: "在查询范围内没有找到该合同。仅说明查询结果，需要时请客户补充一个定位线索。" };
  if (contracts.rows.length > 1) return { note: "查到多个本人合同候选。只列出候选合同并请客户选定一个，不查询或合并各合同账单。" };
  const contract = field(contracts.rows[0], "合同号");
  if (!contract) return;
  const mode = scope.period ? "all" : scope.mode === "overdue" || scope.mode === "open" ? "open" : scope.mode === "schedule" ? "all" : "next";
  const bills = await read("query_bills", { loan: contract, mode, limit: 12, ...(scope.period ? { period: scope.period } : {}) }, card => {
    const rows = projectRows(card, ["合同号", "期次", "到期日", "本金", "利息", "账单合计", "状态"]);
    const relevant = scope.mode === "overdue" ? rows.filter(row => field(row, "状态") === "已逾期") : rows;
    const details = [
      { label: "查询范围", value: `本人合同 ${contract} · ${scope.period ? `第 ${scope.period} 期` : scopeText[scope.mode]}` },
      ...card.details.filter(item => item.label === "平台日期"),
    ];
    if (scope.mode === "overdue") {
      const total = relevant.reduce((sum, row) => sum + cents(field(row, "账单合计") ?? "0"), 0);
      details.push({ label: "逾期账单合计", value: money(total) });
    }
    if (scope.mode === "settlement" && !scope.period && relevant.length === 1) {
      const principal = field(contracts.rows![0], "剩余本金");
      const interest = field(relevant[0], "利息");
      if (principal && interest) details.push({ label: "按当前账单试算结清金额", value: money(cents(principal) + cents(interest)) });
    }
    return { ...card, details, rows: relevant };
  });
  if (!bills) return { contract, note: "已经找到合同，账单读取未完成。仅引用已读取的字段，无法核实的金额应如实说明。" };
  return { contract, note: "按当前用户问题使用已查合同和账单。金额与期次以标注的合同范围为准，试算不等于扣款或办理；没有相应账单时如实说明查询范围。" };
}
