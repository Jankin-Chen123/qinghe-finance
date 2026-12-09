import { Store, code, today, shiftDay, type Bill } from "./storage.ts";
import {
  check,
  field,
  amount,
  integer,
  money,
  result,
  BusinessError,
  type Params,
  type Details,
} from "./values.ts";
import { spend } from "./accounts.ts";

export function nextBill(s: Store, loan: string) {
  const b = s.first<Bill>(
    "SELECT * FROM bills WHERE loan=? AND status='待还' ORDER BY n LIMIT 1",
    loan,
  );
  check(b, "该合同没有待还账单。");
  return b;
}
function pay(s: Store, b: Bill) {
  const due = b.principal + b.interest;
  spend(s, due);
  s.entry(
    "main",
    -due,
    "偿还贷款第 " + b.n + " 期",
    "贷款还款",
    b.loan,
    "青禾信贷",
  );
  s.run("UPDATE bills SET status='已还' WHERE loan=? AND n=?", b.loan, b.n);
  return due;
}
export function applyLoan(s: Store, p: Params) {
  const cents = amount(p.amount, 100000, 5000000),
    months = integer(p.months, 3, 12, [3, 6, 12]),
    purpose = field(p, "reason", 160);
  return result(
    s.ticket("apply_loan", "周转贷申请", "", { cents, months, purpose }),
    {
      本金: money(cents),
      分期期数: String(months),
      固定年利率: "4.8%",
      用途: purpose,
    },
    "待处理",
  );
}
export function loanAction(s: Store, a: string, p: Params) {
  const loan = field(p, "loan"),
    b = nextBill(s, loan);
  const details: Details = {
    合同: loan,
    当前期次: String(b.n),
    当前到期日: b.due,
  };
  if (a === "repay")
    return result(loan, { ...details, 扣款金额: money(pay(s, b)) });
  if (a === "settle") {
    const principal = s.number(
        "SELECT sum(principal) FROM bills WHERE loan=? AND status='待还'",
        loan,
      ),
      n = principal + b.interest;
    spend(s, n);
    const ref = s.entry(
      "main",
      -n,
      "提前结清贷款",
      "贷款还款",
      loan,
      "青禾信贷",
    );
    s.run(
      "UPDATE bills SET status='已结清' WHERE loan=? AND status='待还'",
      loan,
    );
    return result(ref, {
      ...details,
      剩余本金: money(principal),
      本期利息: money(b.interest),
      结清扣款: money(n),
    });
  }
  const days = integer(p.days, 1, 30);
  check(!b.extended, "本期已办理过延期。");
  check(
    !s.first(
      "SELECT 1 FROM cases WHERE kind='extend' AND ref=? AND status='待处理'",
      loan,
    ),
    "本合同已有待处理的延期申请。",
  );
  const due = shiftDay(b.due, days);
  const id = s.ticket("extend", "还款延期申请", loan, {
    days,
    n: b.n,
    due: b.due,
    new: due,
  });
  return result(
    id,
    { ...details, 顺延天数: String(days), 拟调整至: due, 延期费: "¥0.00" },
    "待处理",
  );
}
export function runDue(s: Store) {
  const day = today(),
    limit = shiftDay(day, s.setting<number>("reminder"));
  const paid: string[] = [],
    failures: string[] = [],
    blocked = new Set<string>();
  let alerts = 0,
    total = 0;
  for (const b of s.all<Bill>(
    "SELECT * FROM bills WHERE status='待还' AND due<=? ORDER BY due,loan,n",
    limit,
  )) {
    if (
      s.run("INSERT OR IGNORE INTO reminders VALUES(?,?,?)", b.loan, b.n, b.due)
        .changes
    ) {
      alerts++;
      s.notify(
        "账单提醒",
        b.loan + " 第 " + b.n + " 期到期日 " + b.due,
        b.loan,
      );
    }
    if (b.due > day || !s.setting("autopay")) continue;
    if (blocked.has(b.loan)) {
      failures.push(b.loan + " / " + b.n + " · 前期未结清");
      continue;
    }
    try {
      total += pay(s, b);
      paid.push(b.loan + " 第 " + b.n + " 期");
    } catch (e) {
      if (!(e instanceof BusinessError)) throw e;
      blocked.add(b.loan);
      failures.push(b.loan + " / " + b.n + " · " + e.message);
    }
  }
  return result(code("JOB"), {
    新增提醒: String(alerts),
    已扣期次: String(paid.length),
    扣款总额: money(total),
    账单明细: paid.join("、") || "无",
    未扣原因: failures.join("；") || "无",
  });
}
