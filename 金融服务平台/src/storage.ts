import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { openingEntries } from "./seed.ts";

export function code(prefix: string) {
  return (
    prefix + "-" + randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()
  );
}
export function now() {
  const d = new Date();
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
export const today = () => now().slice(0, 10);
export function shiftDay(day: string, n: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function shiftMonth(day: string, n: number) {
  const d = new Date(day + "T00:00:00Z");
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  );
  start.setUTCDate(Math.min(d.getUTCDate(), end.getUTCDate()));
  return start.toISOString().slice(0, 10);
}
export interface Bill {
  loan: string;
  n: number;
  due: string;
  principal: number;
  interest: number;
  extended: number;
  status: string;
}
export interface Entry {
  id: string;
  acct: string;
  cents: number;
  kind: string;
  merchant: string;
  label: string;
  ref: string;
}
export interface Ticket {
  id: string;
  kind: string;
  ref: string;
  title: string;
  payload: string;
  status: string;
}

export class Store {
  db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=15000");
    this.transaction(() => {
      this.db.exec(
        readFileSync(new URL("./schema.sql", import.meta.url), "utf8"),
      );
      if (!this.first("SELECT 1 FROM settings WHERE k='limit'")) this.seed();
    });
  }
  transaction<T>(fn: () => T, write = true): T {
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
  all<T = Record<string, SQLInputValue>>(
    sql: string,
    ...args: SQLInputValue[]
  ): T[] {
    return this.db.prepare(sql).all(...args) as T[];
  }
  first<T = Record<string, SQLInputValue>>(
    sql: string,
    ...args: SQLInputValue[]
  ): T | undefined {
    return this.db.prepare(sql).get(...args) as T | undefined;
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args);
  }
  number(sql: string, ...args: SQLInputValue[]) {
    const row = this.first(sql, ...args);
    return Number(row && Object.values(row)[0]);
  }
  setting<T = string | boolean | number>(k: string): T {
    return JSON.parse(
      this.first<{ v: string }>("SELECT v FROM settings WHERE k=?", k)!.v,
    );
  }
  set(k: string, v: unknown) {
    this.run(
      "INSERT OR REPLACE INTO settings VALUES(?,?)",
      k,
      JSON.stringify(v),
    );
  }
  balance(acct: string) {
    return this.number(
      "SELECT coalesce(sum(cents),0) FROM tx WHERE acct=?",
      acct,
    );
  }
  entry(
    acct: string,
    cents: number,
    label: string,
    kind: string,
    ref = "",
    merchant = "",
    at = now(),
    payment = "成功",
    id = code("TX"),
  ) {
    this.run(
      "INSERT INTO tx VALUES(?,?,?,?,?,?,?,?,?)",
      id,
      acct,
      cents,
      label,
      kind,
      ref,
      merchant,
      at,
      payment,
    );
    return id;
  }
  event(id: string, label: string, actor = "客户") {
    this.run(
      "INSERT INTO events(case_id,actor,body,at) VALUES(?,?,?,?)",
      id,
      actor,
      label,
      now(),
    );
  }
  notify(title: string, detail: string, ref: string) {
    this.run(
      "INSERT INTO notices(title,detail,ref,at) VALUES(?,?,?,?)",
      title,
      detail,
      ref,
      now(),
    );
  }
  ticket(kind: string, title: string, ref: string, payload: unknown) {
    const id = code("SR");
    this.run(
      "INSERT INTO cases VALUES(?,?,?,?,?,?,?)",
      id,
      kind,
      title,
      ref,
      JSON.stringify(payload),
      "待处理",
      now(),
    );
    this.event(id, "已提交 · " + title);
    this.notify("服务已受理", title, id);
    return id;
  }
  schedule(id: string, principal: number, months: number, first: string) {
    this.run("INSERT INTO loans VALUES(?,?,?,?)", id, principal, 480, now());
    let remaining = principal;
    for (let i = 0; i < months; i++) {
      const base =
        i + 1 === months ? remaining : Math.floor(principal / months);
      const interest = Math.floor((remaining * 480 + 60000) / 120000);
      this.run(
        "INSERT INTO bills VALUES(?,?,?,?,?,?,0)",
        id,
        i + 1,
        shiftMonth(first, i),
        base,
        interest,
        "待还",
      );
      remaining -= base;
    }
  }
  private seed() {
    const day = today();
    for (const [k, v] of Object.entries({
      limit: 2000000,
      freeze: false,
      autopay: false,
      reminder: 3,
      subscription: true,
      points: 1280,
      contact: "尚未设置",
    }))
      this.set(k, v);
    for (const [
      acct,
      n,
      label,
      kind,
      days,
      clock,
      merchant,
      id,
      pay,
    ] of openingEntries)
      this.entry(
        acct,
        n,
        label,
        kind,
        "",
        merchant,
        shiftDay(day, -days) + "T" + clock,
        pay,
        id,
      );
    this.run(
      "INSERT INTO lots VALUES(?,?,?,?)",
      "LOT-001",
      "P01",
      1200000,
      shiftDay(day, -31),
    );
    this.run(
      "INSERT INTO lots VALUES(?,?,?,?)",
      "LOT-002",
      "P02",
      600000,
      shiftDay(day, 12),
    );
    this.schedule("LN-26001", 1800000, 6, shiftDay(day, 3));
    this.notify(
      "支付状态待核对",
      "商户返回失败，账本已有 500.00 元扣款记录。",
      "TX-PAY-0500",
    );
  }
}
