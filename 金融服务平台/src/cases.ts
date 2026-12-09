import { Store, today, shiftDay, type Entry, type Ticket } from "./storage.ts";
import { nextBill } from "./loans.ts";
import {
  check,
  field,
  integer,
  money,
  result,
  type Params,
  type Details,
} from "./values.ts";

export function dispute(s: Store, p: Params) {
  const t = s.first<Entry>(
    "SELECT * FROM tx WHERE id=? AND kind='消费' AND cents<0",
    p.tx ?? null,
  );
  check(t, "请选择已入账的商户扣款。");
  const reason = field(p, "reason");
  check(
    !s.first(
      "SELECT 1 FROM cases WHERE kind='dispute' AND ref=? AND status IN ('待处理','已核准')",
      t.id,
    ),
    "该交易已有待处理或已核准的争议单。",
  );
  return result(
    s.ticket("dispute", "交易争议 · " + t.merchant, t.id, {
      reason,
      cents: -t.cents,
    }),
    { 原交易: t.id, 商户: t.merchant, 争议金额: money(-t.cents), 原因: reason },
    "待处理",
  );
}
export function requestService(s: Store, a: string, p: Params) {
  let title: string,
    target = "",
    details: Details;
  if (a === "service") {
    title = field(p, "subject", 70);
    target = String(p.ref ?? "").slice(0, 90);
    details = {
      事项: title,
      关联编号: target || "无",
      情况说明: field(p, "reason"),
    };
  } else if (a === "appointment") {
    const day = String(p.day ?? "");
    check(
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
        !Number.isNaN(Date.parse(day)) &&
        shiftDay(day, 0) === day,
      "请选择有效日期。",
    );
    check(
      day > today() && day <= shiftDay(today(), 30),
      "可预约明天起 30 天内的时段。",
    );
    const slot = String(p.slot);
    check(["09:30", "14:00", "16:00"].includes(slot), "时段无效。");
    target = day + " " + slot;
    title = "顾问预约";
    check(
      !s.first(
        "SELECT 1 FROM cases WHERE kind='appointment' AND ref=? AND status NOT IN ('已撤回','已驳回')",
        target,
      ),
      "该时段已有预约。",
    );
    details = { 预约时段: target, 事项: field(p, "reason") };
  } else {
    title = "服务反馈";
    details = {
      评分: integer(p.rating, 1, 5) + " / 5",
      反馈: String(p.reason ?? "").slice(0, 300) || "无补充",
    };
  }
  return result(s.ticket(a, title, target, details), details, "待处理");
}
function approve(s: Store, c: Ticket, details: Details) {
  const p = JSON.parse(c.payload);
  switch (c.kind) {
    case "dispute": {
      const tx = s.first<Entry>("SELECT * FROM tx WHERE id=?", c.ref);
      check(tx, "原始流水不存在。");
      s.entry(tx.acct, -tx.cents, "争议退款", "退款", tx.id, tx.merchant);
      details["退款入账"] = money(-tx.cents);
      break;
    }
    case "extend": {
      const b = nextBill(s, c.ref);
      check(
        b.n === p.n && b.due === p.due && !b.extended,
        "账单已变更，请驳回旧申请并重新试算。",
      );
      s.run(
        "UPDATE bills SET due=date(due,?) WHERE loan=? AND status='待还'",
        "+" + p.days + " days",
        c.ref,
      );
      s.run("UPDATE bills SET extended=1 WHERE loan=? AND n=?", c.ref, b.n);
      details["新到期日"] = p.new;
      break;
    }
    case "apply_loan": {
      const contract = "LN-" + c.id.slice(3);
      s.schedule(contract, p.cents, p.months, shiftDay(today(), 30));
      s.entry("main", p.cents, "周转贷放款", "放款", contract, "青禾信贷");
      details["新合同"] = contract;
      details["到账金额"] = money(p.cents);
      break;
    }
  }
}
export function updateCase(s: Store, a: string, p: Params, staff: boolean) {
  const c = s.first<Ticket>("SELECT * FROM cases WHERE id=?", p.case ?? null);
  check(c, "工单不存在。");
  check(c.status === "待处理", "当前工单已结束。");
  const details: Details = { 工单: c.id, 事项: c.title };
  let status: string;
  if (a === "note") {
    const body = field(p, "reason");
    s.event(c.id, body, staff ? "经办员" : "客户");
    return result(c.id, { ...details, 追加说明: body }, "待处理");
  }
  if (a === "withdraw") {
    status = "已撤回";
    s.event(c.id, "客户撤回申请");
  } else {
    check(staff, "请先切换到教学经办台。");
    check(p.decision === "yes" || p.decision === "no", "请选择处理结果。");
    const comment = field(p, "reason");
    status = "已驳回";
    if (p.decision === "yes") {
      approve(s, c, details);
      status = ["dispute", "extend", "apply_loan", "appointment"].includes(
        c.kind,
      )
        ? "已核准"
        : "已答复";
    }
    details["处理结果"] = status;
    details["书面答复"] = comment;
    s.event(c.id, status + " · " + comment, "经办员");
  }
  s.run("UPDATE cases SET status=? WHERE id=?", status, c.id);
  return result(c.id, details, status);
}
