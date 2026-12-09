import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { actions, groups, products, scenes, type Action } from "./catalog.ts";
import { Store, shiftDay, today, type Ticket } from "./storage.ts";
import {
  transfer,
  preference,
  receipt,
  investment,
  reward,
} from "./accounts.ts";
import { applyLoan, loanAction, runDue } from "./loans.ts";
import { dispute, requestService, updateCase } from "./cases.ts";
import { check, type Params, type Result } from "./values.ts";

export type Session = { sid: string; role: "customer" | "staff" };
type PreviewSource = "form" | "chat";
export type PreviewInvalidation = "superseded" | "cancelled";
export type PreviewStatus = "pending" | "confirmed" | "expired" | PreviewInvalidation;

type PreviewData = {
  owner: string;
  params: Params;
  source?: PreviewSource;
  invalidated?: PreviewInvalidation;
};
type PreviewRow = {
  action: Action;
  data: string;
  expires: number;
  summary: string;
  result: string | null;
};
const owner = (session: Session) => session.sid + "-" + session.role;

function findPreview(s: Store, session: Session, token: string, source: PreviewSource) {
  const row = s.first<PreviewRow>("SELECT * FROM previews WHERE token=?", token);
  if (!row) return undefined;
  const data = JSON.parse(row.data) as PreviewData;
  check(data.owner === owner(session) && (data.source ?? "form") === source, "请在原工作台确认。");
  return { row, data };
}

export function invalidateChatPreviews(
  s: Store,
  session: Session,
  status: PreviewInvalidation,
  token?: string,
) {
  s.run(
    `UPDATE previews SET data=json_set(data,'$.invalidated',?)
     WHERE result IS NULL AND expires>? AND json_extract(data,'$.owner')=?
       AND json_extract(data,'$.source')='chat' AND json_extract(data,'$.invalidated') IS NULL
       AND (? IS NULL OR token=?)`,
    status,
    Date.now() / 1000,
    owner(session),
    token ?? null,
    token ?? null,
  );
}

export function chatPreviewStatus(s: Store, session: Session, token: string): PreviewStatus {
  const packed = findPreview(s, session, token, "chat");
  if (!packed) return "expired";
  const { row, data } = packed;
  if (row.result) return "confirmed";
  if (data.invalidated) return data.invalidated;
  return row.expires <= Date.now() / 1000 ? "expired" : "pending";
}

function execute(s: Store, a: Action, p: Params, staff: boolean): Result {
  switch (a) {
    case "transfer":
      return transfer(s, p);
    case "freeze":
    case "autopay":
    case "subscription":
    case "limit":
    case "contact":
    case "reminder":
      return preference(s, a, p);
    case "receipt":
      return receipt(s, p);
    case "buy":
    case "redeem":
      return investment(s, a, p);
    case "repay":
    case "settle":
    case "extend":
      return loanAction(s, a, p);
    case "apply_loan":
      return applyLoan(s, p);
    case "run_due":
      return runDue(s);
    case "dispute":
      return dispute(s, p);
    case "feedback":
    case "service":
    case "appointment":
      return requestService(s, a, p);
    case "reward":
      return reward(s);
    case "decide":
      check(staff, "请先切换到教学经办台。");
    case "note":
    case "withdraw":
      return updateCase(s, a, p, staff);
    default:
      throw new Error("Unsupported financial action");
  }
}
function perform(s: Store, a: Action, p: Params, staff: boolean) {
  const res = execute(s, a, p, staff);
  if (
    ![
      "apply_loan",
      "extend",
      "dispute",
      "appointment",
      "feedback",
      "service",
    ].includes(a)
  )
    s.notify(
      actions[a],
      res.status + " · " + (Object.values(res.details).at(-1) ?? ""),
      res.ref,
    );
  return res;
}
export function preview(
  s: Store,
  session: Session,
  action: unknown,
  params: Params,
  source: PreviewSource = "form",
) {
  check(
    typeof action === "string" &&
      Object.hasOwn(actions, action) &&
      action !== "plan",
    "不支持该项办理。",
  );
  const a = action as Action;
  return s.transaction(() => {
    s.db.exec("SAVEPOINT dryrun");
    const res = perform(s, a, params, session.role === "staff");
    s.db.exec("ROLLBACK TO dryrun; RELEASE dryrun");
    const token = randomBytes(24).toString("base64url"),
      time = Math.floor(Date.now() / 1000);
    const data = JSON.stringify({ owner: owner(session), params, source } satisfies PreviewData);
    const expires = time + 300;
    if (source === "chat") invalidateChatPreviews(s, session, "superseded");
    s.run("DELETE FROM previews WHERE expires<?", time - 86400);
    s.run(
      "INSERT INTO previews VALUES(?,?,?,?,?,NULL)",
      token,
      a,
      data,
      JSON.stringify(res.details),
      expires,
    );
    return { token, action: a, title: actions[a], details: res.details, expires };
  });
}

export function cancelChatPreview(
  s: Store,
  session: Session,
  token: unknown,
  onFinish?: (result: null) => void,
) {
  check(typeof token === "string", "请重新预览。");
  s.transaction(() => {
    const status = chatPreviewStatus(s, session, token);
    check(status === "pending" || status === "cancelled", "此办理卡已结束，请重新预览。");
    invalidateChatPreviews(s, session, "cancelled", token);
    onFinish?.(null);
  });
  return null;
}

export function confirm(
  s: Store,
  session: Session,
  token: unknown,
  confirmed: unknown,
  source: PreviewSource = "form",
  onFinish?: (result: Result) => void,
): Result {
  check(confirmed === true, "需要明确确认办理。");
  check(typeof token === "string", "请重新预览。");
  return s.transaction(() => {
    const packed = findPreview(s, session, token, source);
    check(packed, "预览不存在或已过期。");
    const { row, data } = packed;
    if (row.result) {
      const res = JSON.parse(row.result) as Result;
      onFinish?.(res);
      return res;
    }
    check(!data.invalidated, "办理预览已取消或已被替换，请重新核对。");
    check(row.expires > Date.now() / 1000, "预览已过期，请重新核对。");
    const res = perform(s, row.action, data.params, session.role === "staff");
    check(
      isDeepStrictEqual(res.details, JSON.parse(row.summary)),
      "相关业务数据已变化，请重新预览。",
    );
    s.run(
      "UPDATE previews SET result=? WHERE token=?",
      JSON.stringify(res),
      token,
    );
    onFinish?.(res);
    return res;
  });
}
export function state(s: Store, role: Session["role"]) {
  return s.transaction(
    () => ({
      today: today(),
      tomorrow: shiftDay(today(), 1),
      groups,
      scenes,
      actions,
      products,
      role,
      accounts: { main: s.balance("main"), reserve: s.balance("reserve") },
      settings: Object.fromEntries(
        s
          .all<{ k: string; v: string }>("SELECT * FROM settings")
          .map((r) => [r.k, JSON.parse(r.v)]),
      ),
      tx: s.all("SELECT * FROM tx ORDER BY at DESC,rowid DESC"),
      lots: s.all("SELECT * FROM lots WHERE cents>0 ORDER BY unlock"),
      loans: s.all("SELECT * FROM loans ORDER BY created DESC"),
      bills: s.all("SELECT * FROM bills ORDER BY loan,n"),
      cases: s
        .all<Ticket>("SELECT * FROM cases ORDER BY at DESC,rowid DESC")
        .map((c) => ({ ...c, payload: JSON.parse(c.payload) })),
      events: s.all("SELECT * FROM events ORDER BY id"),
      notices: s.all("SELECT * FROM notices ORDER BY id DESC"),
      receipts: s.all("SELECT * FROM receipts ORDER BY at DESC"),
      vouchers: s.all("SELECT * FROM vouchers ORDER BY at DESC"),
    }),
    false,
  );
}
