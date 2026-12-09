import { groups, scenes } from "../catalog.ts";
import { check } from "../values.ts";

export type Policy = {
  id: string;
  group: string;
  name: string;
  policy: string;
  version: string;
};

const catalog: Policy[] = scenes.map(({ id, group, name, policy, version }) => ({
  id, group: groups[group], name, policy, version,
}));

const aliases: Record<string, readonly string[]> = {
  "KB-002": ["查流水", "消费记录", "最近扣款"],
  "KB-003": ["转储备", "账户互转", "没到账"],
  "KB-004": ["多扣", "扣了两次", "退款", "扣错", "争议", "扣款异议", "申诉"],
  "KB-005": ["额度", "转账上限", "日限额", "往外划"],
  "KB-007": ["交易凭证", "打印凭证", "扣款证明", "打张纸", "留凭证"],
  "KB-009": ["取消续订", "会员扣款", "自动续费", "停掉会员", "取消会员"],
  "KB-013": ["借款利率", "借多少钱", "借多少"],
  "KB-015": ["下一期", "几号还", "本期要还"],
  "KB-016": ["缓几天", "缓还", "推迟还款", "晚几天还", "延后"],
  "KB-017": ["一次还清", "提前还清", "全部还清"],
  "KB-018": ["晚还", "没按时还", "罚息", "滞纳金"],
  "KB-019": ["代扣", "自动扣", "到期扣"],
  "KB-020": ["忘了还", "叫我一声", "还款提醒", "提醒还款", "提前通知"],
  "KB-021": ["哪一版", "签署版本", "协议版本", "签约条款"],
  "KB-022": ["基金对比", "参考收益", "风险等级"],
  "KB-023": ["买入", "持有份额", "定期买"],
  "KB-024": ["赎回", "卖掉", "卖出", "取出理财", "什么时候能取", "锁定期", "拿出来", "提前取", "资金取出"],
  "KB-027": ["止损", "锁账户", "锁住", "异常扣费", "账号被盗", "不是我刷", "暂停出账"],
  "KB-033": ["找人工", "转人工", "处理进度", "撤单"],
  "KB-034": ["催款", "催收", "联系偏好", "催款电话"],
  "KB-038": ["回个电话", "给我回电话", "预约回电"],
  "KB-039": ["预约时段", "预约日期", "可选时段", "时间能选", "预约时间"],
  "KB-040": ["换张券", "优惠券"],
  "KB-041": ["积分余额", "兑换记录", "换东西", "攒分", "积分兑换"],
  "KB-044": ["应急金", "每月能存", "收支试算"],
  "KB-046": ["困难帮扶", "还不上", "暂时没钱还"],
  "KB-047": ["登录不上", "收不到验证码"],
  "KB-048": ["上传不了", "页面空白", "提交不了"],
  "KB-049": ["状态不一致", "支付失败但", "失败却扣", "失败还扣", "没付成"],
};

// An utterance can express a business issue by describing two related facts.
const cooccurrences: Record<string, readonly RegExp[]> = {
  "KB-004": [/消费|刷卡|付款|支付|买东西|商户/, /扣款|扣费|扣了|扣过|少了|异议|重复/],
  "KB-005": [/转出|划走|往外|转账|划款/, /最多|每日|每天|上限|限额/],
  "KB-007": [/付款|支付|交易|扣款|扣过/, /证明|凭证|打印|发给/],
  "KB-009": [/会员|订阅|续费/, /下个月|再被收|不想再|停止|关闭|取消/],
  "KB-024": [/理财|持仓|基金|产品/, /用钱|能拿|取钱|变现|到账|赎回|卖掉|卖出/],
  "KB-039": [/顾问|网点|回电|回个电话|业务经理|预约/, /什么时候|几个时间|时段|时间能选|时间可选/],
  "KB-041": [/积分|攒|分值|权益/, /换|扣分|记录|余额/],
};
const explicitIntent: Record<string, RegExp> = {
  "KB-004": /申诉|异议|申请退款|投诉扣费/,
};
const stopWords = new Set(["我想", "请问", "可以", "我的", "什么", "怎么", "时候", "帮我", "查下", "有没有"]);

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function bigrams(text: string) {
  const chars = Array.from(text);
  return new Set(chars.slice(1).map((char, i) => chars[i] + char));
}

const indexed = catalog.map((entry) => ({
  entry,
  title: normalize(entry.name),
  body: normalize(entry.policy),
  aliases: aliases[entry.id] ?? [],
}));
const frequency = new Map<string, number>();
for (const { title, body } of indexed) {
  for (const token of new Set([...bigrams(title), ...bigrams(body)])) {
    frequency.set(token, 1 + (frequency.get(token) ?? 0));
  }
}

export function allPolicies(): Policy[] {
  return catalog.map((entry) => ({ ...entry }));
}

export function searchPolicies(query: string, limit = 6, group?: string): Policy[] {
  check(typeof query === "string" && query.length <= 500, "请输入要查询的条款关键词。");
  check(Number.isInteger(limit) && limit >= 1 && limit <= 8, "返回条数应在 1 至 8 之间。");
  check(group === undefined || groups.includes(group), "业务分类不存在。");
  const text = normalize(query), words = bigrams(text);
  const ids = new Set(query.normalize("NFKC").toUpperCase().match(/\bKB-\d{3}\b/g) ?? []);
  return indexed
    .filter(({ entry }) => !group || entry.group === group)
    .map(({ entry, title, body, aliases }) => {
      if (ids.size) return { entry, score: ids.has(entry.id) ? 100 : 0 };
      let score = title && text.includes(title) ? 14 : 0;
      for (const alias of aliases) if (text.includes(alias)) score += 5;
      if (cooccurrences[entry.id]?.every((pattern) => pattern.test(text))) {
        score += 9;
        if (explicitIntent[entry.id]?.test(text)) score += 12;
      }
      for (const word of words) {
        if (stopWords.has(word)) continue;
        const weight = Math.log(1 + catalog.length / (frequency.get(word) ?? catalog.length));
        if (title.includes(word)) score += 2 * weight;
        else if (body.includes(word)) score += weight;
      }
      return { entry, score };
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit)
    .map(({ entry }) => ({ ...entry }));
}
