import { Store, code, now, today, shiftDay, type Entry } from "./storage.ts";
import {
  amount,
  check,
  integer,
  field,
  money,
  result,
  type Params,
  type Details,
} from "./values.ts";
import { products } from "./catalog.ts";

export function spend(s: Store, n: number) {
  check(!s.setting("freeze"), "日常账户已开启支出保护。");
  check(s.balance("main") >= n, "日常账户可用余额不足。");
}
export function transfer(s: Store, p: Params) {
  const from = p.source;
  check(from === "main" || from === "reserve", "请选择转出账户。");
  const to = from === "main" ? "reserve" : "main",
    names = { main: "日常账户", reserve: "储备账户" };
  const n = amount(p.amount);
  if (from === "main") {
    spend(s, n);
    const used = s.number(
      "SELECT coalesce(-sum(cents),0) FROM tx WHERE acct='main' AND kind='账户互转' AND cents<0 AND substr(at,1,10)=?",
      today(),
    );
    check(
      used + n <= s.setting<number>("limit"),
      "超过日常账户今日剩余转出限额。",
    );
  }
  check(s.balance(from) >= n, "转出账户余额不足。");
  const ref = code("TR");
  s.entry(from, -n, "转至" + names[to], "账户互转", ref, names[to]);
  s.entry(to, n, names[from] + "转入", "账户互转", ref, names[from]);
  return result(ref, {
    转出: names[from],
    转入: names[to],
    金额: money(n),
    转出后余额: money(s.balance(from)),
  });
}
export function preference(s: Store, a: string, p: Params) {
  let value: string | number | boolean;
  let show = (v: unknown) => String(v);
  switch (a) {
    case "reminder":
      value = integer(p.value, 1, 7, [1, 3, 7]);
      show = (v) => "提前 " + v + " 天";
      break;
    case "limit":
      value = amount(p.value, 10000, 5000000);
      show = (v) => money(Number(v));
      break;
    case "contact":
      value = field(p, "value", 40);
      break;
    default:
      check(p.value === "on" || p.value === "off", "请选择开关状态。");
      value = p.value === "on";
      show = (v) => (v ? "开启" : "关闭");
  }
  const old = s.setting(a);
  check(value !== old, "当前已是所选设置。");
  s.set(a, value);
  return result(code("SET"), { 原设置: show(old), 新设置: show(value) });
}
export function receipt(s: Store, p: Params) {
  const tx = s.first<Entry>("SELECT * FROM tx WHERE id=?", p.tx ?? null);
  check(tx, "请选择一笔现有流水。");
  const old = s.first<{ id: string }>(
    "SELECT id FROM receipts WHERE tx=?",
    tx.id,
  );
  const id = old?.id ?? code("RC");
  if (!old) s.run("INSERT INTO receipts VALUES(?,?,?)", id, tx.id, now());
  return result(id, {
    原流水: tx.id,
    交易: tx.label,
    入账金额: money(tx.cents),
    账务状态: "已入账",
  });
}
export function investment(s: Store, a: string, p: Params) {
  const prod = products.find((x) => x.id === p.product);
  check(prod, "请选择有效产品。");
  const n = amount(p.amount);
  const details: Details = {
    产品: prod.name,
    金额: money(n),
    模拟净值: "1.00 元",
  };
  if (a === "buy") {
    check(n >= prod.min, "未达到产品起购金额。");
    spend(s, n);
    const ref = code("LOT"),
      unlock = shiftDay(today(), prod.days);
    s.run("INSERT INTO lots VALUES(?,?,?,?)", ref, prod.id, n, unlock);
    s.entry("main", -n, "申购" + prod.name, "投资", ref, prod.name);
    return result(ref, { ...details, 可赎回日: unlock });
  }
  const lots = s.all<{ id: string; cents: number }>(
    "SELECT * FROM lots WHERE product=? AND unlock<=? AND cents>0 ORDER BY unlock,rowid",
    prod.id,
    today(),
  );
  check(
    lots.reduce((sum, l) => sum + l.cents, 0) >= n,
    "可赎回份额不足，请核对持有期。",
  );
  let left = n;
  for (const l of lots) {
    const take = Math.min(left, l.cents);
    s.run("UPDATE lots SET cents=cents-? WHERE id=?", take, l.id);
    left -= take;
    if (!left) break;
  }
  return result(
    s.entry("main", n, "赎回" + prod.name, "投资", prod.id, prod.name),
    { ...details, 到账账户: "日常账户" },
  );
}
export function reward(s: Store) {
  const points = s.setting<number>("points");
  check(points >= 300, "可用积分不足 300。");
  const id = code("CP");
  s.run("INSERT INTO vouchers VALUES(?,?)", id, now());
  s.set("points", points - 300);
  return result(id, {
    权益: "青禾商户体验券",
    使用积分: "300",
    兑换后积分: String(points - 300),
  });
}
