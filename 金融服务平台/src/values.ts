export class BusinessError extends Error {}
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new BusinessError(msg);
}
export type Params = Record<string, string | number>;
export type Details = Record<string, string>;
export type Result = { details: Details; ref: string; status: string };
export const money = (n: number) =>
  "¥" +
  (n / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export function amount(value: unknown, low = 1, high = 10000000000) {
  // Convert decimal text directly to integer cents, including exact scientific notation.
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(
    String(value).trim(),
  );
  const msg = "金额须为非负数，最多两位小数，且在办理范围内。";
  check(m, msg);
  const frac = m[3] ?? m[4] ?? "";
  let digits = ((m[2] ?? "") + frac).replace(/^0+/, "");
  if (!digits) {
    check(low === 0, "金额超出本业务允许范围。");
    return 0;
  }
  check(m[1] !== "-", msg);
  const scale = 2 + Number(m[5] ?? 0) - frac.length;
  if (scale < 0) {
    check(-scale < digits.length && /^0+$/.test(digits.slice(scale)), msg);
    digits = digits.slice(0, scale);
  } else {
    check(scale + digits.length <= String(high).length, msg);
    digits += "0".repeat(scale);
  }
  const n = Number(digits);
  check(n >= low && n <= high, "金额超出本业务允许范围。");
  return n;
}
export function integer(
  v: unknown,
  min: number,
  max: number,
  allowed?: number[],
) {
  check(/^[+-]?\d+$/.test(String(v).trim()), "请选择有效数值。");
  const n = Number(v);
  check(
    Number.isSafeInteger(n) &&
      n >= min &&
      n <= max &&
      (!allowed || allowed.includes(n)),
    "该数值不在可选范围内。",
  );
  return n;
}
export function field(p: Params, k: string, max = 300) {
  const s = p[k];
  check(
    typeof s === "string" && s.trim() && Array.from(s.trim()).length <= max,
    "请完整填写必要信息，并控制在规定长度内。",
  );
  return s.trim();
}
export function plan(p: Params) {
  const income = amount(p.income, 0),
    expense = amount(p.expense, 0),
    budget = amount(p.budget, 0);
  check(
    budget <= Math.max(0, income - expense),
    "还款预算超过收入扣除必要开支后的可用金额。",
  );
  const debts = [1, 2]
    .map((i) => {
      const raw = String(p["rate" + i] ?? 0).trim(),
        rate = Number(raw);
      check(
        /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) &&
          Number.isFinite(rate) &&
          rate >= 0 &&
          rate <= 100,
        "年利率应在 0 至 100 之间。",
      );
      return { i, rate, debt: amount(p["debt" + i] ?? 0, 0) };
    })
    .sort((a, b) => b.rate - a.rate);
  const out: Details = {
    "月结余（分配前）": money(income - expense),
    三个月应急储备目标: money(expense * 3),
  };
  let left = budget;
  for (const { i, debt } of debts) {
    const applied = Math.min(left, debt);
    left -= applied;
    out["债务 " + i] =
      "分配 " + money(applied) + "，剩余 " + money(debt - applied);
  }
  out["分配后可留存"] = money(income - expense - budget + left);
  return out;
}
export function result(
  ref: string,
  details: Details,
  status = "已办理",
): Result {
  return { ref, details, status };
}
