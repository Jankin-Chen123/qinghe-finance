import { randomBytes, randomUUID } from "node:crypto";
import type { Session } from "../platform.ts";
import { Store } from "../storage.ts";
import { check, type Result } from "../values.ts";
import type { ChatEvidenceCard } from "./tools.ts";
import type { LoanCheck } from "./loan-evidence.ts";

export const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });

export interface ChatConversation {
  id: string;
  title: string;
  updatedAt: string;
}

export interface ChatToolTrace {
  id: string;
  name: string;
  status: "running" | "complete" | "error";
  durationMs?: number;
  origin?: "runtime";
}

export interface EvidenceSource {
  kind: ChatEvidenceCard["kind"] | "receipt";
  messageId: string;
  toolCallId?: string;
  toolName?: string;
  observedAt: string;
}

export type SavedEvidenceCard = ChatEvidenceCard & { source?: EvidenceSource };
export type BudgetReason = "turn_model_calls" | "session_hourly_calls" | "service_daily_calls" | "turn_tool_calls";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  status: "running" | "complete" | "stopped" | "error";
  createdAt: string;
  cards?: SavedEvidenceCard[];
  tools?: ChatToolTrace[];
  record?: Result | null;
  relatedMessageId?: string;
  relatedToken?: string;
  loanCheck?: LoanCheck;
}

export interface RunDetails {
  provider: string;
  model: string;
  responseModel: string | null;
  piAgentVersion: string;
  piAiVersion: string;
  promptVersion: string;
  policyMode: "keyword" | "full";
  contextMode: "history" | "structured";
  modelCalls: number;
  toolCalls: number;
  usage: ReturnType<typeof emptyUsage>;
  tools: ChatToolTrace[];
  evidence: EvidenceSource[];
  recalledEvidence: EvidenceSource[];
  elapsedMs: number;
  failure: string | null;
  budgetReason: BudgetReason | null;
}

export function sessionSigningKey(store: Store) {
  store.db.exec("CREATE TABLE IF NOT EXISTS platform_metadata (k TEXT PRIMARY KEY,v TEXT NOT NULL)");
  store.run("INSERT OR IGNORE INTO platform_metadata VALUES('session-signing-key', ?)", randomBytes(32).toString("hex"));
  return Buffer.from(store.first<{ v: string }>("SELECT v FROM platform_metadata WHERE k='session-signing-key'")!.v, "hex");
}

const timestamp = () => new Date().toISOString();
const message = (role: ChatMessage["role"], text: string, status: ChatMessage["status"] = "complete"): ChatMessage =>
  ({ id: randomUUID(), role, status, text, createdAt: timestamp() });

export class ChatHistory {
  store: Store;

  constructor(store: Store) {
    this.store = store;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS chat_conversations (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_conversations_by_owner ON chat_conversations(owner, updated_at);
      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
        role TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL, confirms TEXT
      );
      CREATE INDEX IF NOT EXISTS chat_messages_by_conversation ON chat_messages(conversation_id);
      CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_by_confirmation ON chat_messages(confirms) WHERE confirms IS NOT NULL;
      CREATE TABLE IF NOT EXISTS chat_runs (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
        owner TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL, details TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS chat_one_active_run ON chat_runs(owner) WHERE status='running';
      CREATE TABLE IF NOT EXISTS chat_model_calls (
        id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES chat_runs(id), owner TEXT NOT NULL, started_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_calls_by_owner ON chat_model_calls(owner, started_at);
      CREATE INDEX IF NOT EXISTS chat_calls_by_time ON chat_model_calls(started_at);
    `);
    store.transaction(() => {
      const interrupted = store.all<{ body: string }>("SELECT body FROM chat_messages WHERE status='running'");
      for (const row of interrupted) {
        const previous: ChatMessage = JSON.parse(row.body);
        previous.status = "stopped";
        for (const tool of previous.tools ?? []) {
          if (tool.status === "running") tool.status = "error";
        }
        this.save(previous);
      }
      store.run(`
        UPDATE chat_runs SET status='stopped', details=json_set(details,
          '$.modelCalls', (SELECT count(*) FROM chat_model_calls WHERE run_id=chat_runs.id),
          '$.failure', 'interrupted_restart') WHERE status='running'
      `);
    });
  }

  list(session: Session) {
    return this.store.all<ChatConversation>(
      "SELECT id,title,updated_at AS updatedAt FROM chat_conversations WHERE owner=? ORDER BY updated_at DESC,rowid DESC",
      session.sid,
    );
  }

  create(session: Session): ChatConversation {
    const result = { id: randomUUID(), title: "新对话", updatedAt: timestamp() };
    this.store.run("INSERT INTO chat_conversations VALUES(?,?,?,?)", result.id, session.sid, result.title, result.updatedAt);
    return result;
  }

  conversation(session: Session, id: string): ChatConversation {
    const result = this.store.first<ChatConversation>(
      "SELECT id,title,updated_at AS updatedAt FROM chat_conversations WHERE id=? AND owner=?", id, session.sid,
    );
    check(result, "对话不存在。");
    return result;
  }

  messages(id: string, limit?: number): ChatMessage[] {
    const rows = limit === undefined
      ? this.store.all<{ body: string }>("SELECT body FROM chat_messages WHERE conversation_id=? ORDER BY rowid", id)
      : this.store.all<{ body: string }>("SELECT body FROM chat_messages WHERE conversation_id=? ORDER BY rowid DESC LIMIT ?", id, limit).reverse();
    return rows.map(row => JSON.parse(row.body));
  }

  active(session: Session) {
    return !!this.store.first("SELECT 1 FROM chat_runs WHERE owner=? AND status='running'", session.sid);
  }

  begin(session: Session, id: string, text: string | null, details: RunDetails, invalidateEarlierPreview: () => void) {
    return this.store.transaction(() => {
      const conversation = this.conversation(session, id);
      check(!this.active(session), "已有客服回复正在生成，请先停止或等待结束。");
      const recent = this.messages(id, 20);
      const user = text === null ? null : message("user", text);
      let previous: ChatMessage | undefined;
      if (user) this.insert(id, user);
      else {
        previous = recent.pop();
        check(previous?.role === "assistant" && (previous.status === "stopped" || previous.status === "error"), "只有最后一条中断或失败的回复可以重试。");
        check(recent.at(-1)?.role === "user", "找不到原始用户消息。");
        this.store.run("DELETE FROM chat_messages WHERE id=?", previous.id);
      }
      invalidateEarlierPreview();
      const assistant = message("assistant", "", "running");
      this.insert(id, assistant);
      this.store.run("INSERT INTO chat_runs VALUES(?,?,?,?,?,?)", assistant.id, id, session.sid, "running", assistant.createdAt, JSON.stringify(details));
      const title = user && recent.length === 0
        ? Array.from(user.text.replace(/\s+/g, " ")).slice(0, 24).join("")
        : conversation.title;
      this.store.run("UPDATE chat_conversations SET title=?,updated_at=? WHERE id=?", title, timestamp(), id);
      return { user, assistant, replacesId: previous?.id, recent };
    });
  }

  reserveCall(session: Session, runId: string, sessionLimit: number, dailyLimit: number) {
    return this.store.transaction<BudgetReason | null>(() => {
      const now = Date.now();
      const hourly = this.store.number("SELECT count(*) FROM chat_model_calls WHERE owner=? AND started_at>?", session.sid, now - 3_600_000);
      const daily = this.store.number("SELECT count(*) FROM chat_model_calls WHERE started_at>?", now - 86_400_000);
      if (hourly >= sessionLimit) return "session_hourly_calls";
      if (daily >= dailyLimit) return "service_daily_calls";
      this.store.run("INSERT INTO chat_model_calls(run_id,owner,started_at) VALUES(?,?,?)", runId, session.sid, now);
      return null;
    });
  }

  private insert(conversationId: string, entry: ChatMessage) {
    this.store.run("INSERT INTO chat_messages VALUES(?,?,?,?,?,?)", entry.id, conversationId, entry.role, entry.status, JSON.stringify(entry), entry.relatedToken ?? null);
  }

  save(entry: ChatMessage) {
    this.store.run("UPDATE chat_messages SET status=?,body=? WHERE id=?", entry.status, JSON.stringify(entry), entry.id);
  }

  finish(id: string, entry: ChatMessage, details: RunDetails) {
    this.store.transaction(() => {
      this.save(entry);
      this.store.run("UPDATE chat_runs SET status=?,details=? WHERE id=?", entry.status, JSON.stringify(details), entry.id);
      this.store.run("UPDATE chat_conversations SET updated_at=? WHERE id=?", timestamp(), id);
    });
  }

  confirmation(id: string, token: string) {
    const row = this.store.first<{ body: string }>("SELECT body FROM chat_messages WHERE conversation_id=? AND confirms=?", id, token);
    return row ? JSON.parse(row.body) as ChatMessage : undefined;
  }

  confirmMessage(id: string, related: ChatMessage, token: string, title: string, result: Result | null) {
    const prior = this.confirmation(id, token);
    if (prior) return prior;
    const summary = result ? `${title} · ${result.status}${result.ref ? `（${result.ref}）` : ""}` : `${title} · 已取消`;
    const entry = { ...message("system", summary), record: result, relatedMessageId: related.id, relatedToken: token };
    this.insert(id, entry);
    this.store.run("UPDATE chat_conversations SET updated_at=? WHERE id=?", timestamp(), id);
    return entry;
  }
}
