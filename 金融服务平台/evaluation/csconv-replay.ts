import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { ChatOptions } from "../src/chat/runtime.ts";
import { loadDeepSeek, type ChatModel } from "../src/chat/model.ts";
import type { ChatMessage } from "../src/chat/history.ts";
import { createApp } from "../src/server.ts";
import { today } from "../src/storage.ts";

const baselineSeed = "qinghe-csconv-v1";
const holdoutSeed = "qinghe-csconv-holdout-v1";
const finalThreeSeed = "qinghe-final-three-v1";
const hash = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const regressionTurns = 2;
const finalThreeTurns = 4;
const samplesPerTopic = 2;
const source = new URL("../../data/CSConv.json", import.meta.url);

type SourceUtterance = { speaker: "客户" | "客服"; text: string };
type SourceDialogue = { source: string; dialogue: SourceUtterance[] };
type SampleTurn = {
  sourceUtterance: number;
  questionId: string;
  question: string;
  interveningReferenceUtterances: number[];
};
type Sample = { sampleId: string; sourceRow: number; topic: string; customerTurns: SampleTurn[] };
type SampleSelection = boolean | "final-three";
type SampleData = {
  datasetSha256: string;
  sampleSha256: string;
  seed: string;
  holdout: boolean;
  finalThree: boolean;
  customerTurns: number;
  overlapChecks?: ReturnType<typeof sampleOverlap>;
  sample: Sample[];
};

const identitySecret = /(?:\b(?:sk|ds)-[a-z\d_-]{12,}|\bBearer\s+[a-z\d._-]{12,}|qinghe=[a-f\d]{32}\.(?:customer|staff)\.[a-f\d]{64})/gi;
const email = /[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d.-]+\.[a-z]{2,}/gi;
const mobile = /(?<!\d)(?:(?:\+|00)?86[ -]?)?1[3-9]\d(?:[ -]?\d{4}){2}(?!\d)/g;
const landline = /(?<!\d)(?:\(0\d{2,3}\)|0\d{2,3})[- ]\d{7,8}(?!\d)/g;
const documentNumber = /(?<![a-z\d])(?:\d{17}[\dxX]|\d{15})(?![a-z\d])/gi;
const cardNumber = /(?<![\d-])(?:\d{4}[ -]){3,4}\d{3,4}(?!\d)|(?<!\d)\d{13,19}(?!\d)/g;
const nameLead = /(我姓|我叫|我(?:的)?名字|收款人姓名|联系人(?:姓名)?|持卡人(?:姓名)?|姓名|开户人|账户名|户名)([是为叫做:\s：]*)([\p{Script=Han}·]{1,6}|[a-z]{2,}(?:\s+[a-z]{2,}){0,2})(?=[\s，。；、！,.!?？]|$)/giu;
const merchantLead = /(?:商户|店铺|商家|公司|企业|机构|品牌|产品)(?:的)?(?:名称|名字|名|账户名|户名)?[是为叫作\s:：]*$/;
const surname = "赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗方俞任袁柳鲍史唐费薛雷贺倪汤罗毕郝邬安常傅卞齐康伍余元顾孟平黄匡牛鱼熊季舒卢阮闵席蔡田樊胡凌霍虞万支柯昝管莫房解应宗丁邓单洪包诸左石崔吉龚程邢裴陆荣翁荀羊于甄曲封芮储靳汲邴糜松井段富巫乌焦巴弓牧山谷车侯宓宁仇武符刘景龙叶幸司韶黎乔温庄聂关岳向闫蓝颜林廖曾谭贾谌覃邱";
const namedPerson = new RegExp(
  `[小老]?[${surname}][\\p{Script=Han}]{0,2}(?=(?:先生|女士|小姐|同学)(?:[\\s，。；、！,.!?？]|$|说|您|请|的手机))`,
  "gu",
);
const personalIntroduction = new RegExp(
  `(我是|本人是|姓名为)([小老]?[${surname}][\\p{Script=Han}·]{1,4})(?=[，。；、！,.!?？\\s]|$)`, "gu",
);

export function redact(raw: string) {
  return raw
    .replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - "０".charCodeAt(0)))
    .replace(identitySecret, "[凭证已脱敏]")
    .replace(email, "[邮箱已脱敏]")
    .replace(/(尾号|末[三四3-4]位|后[三四3-4]位)([是为的：:\s]*)[*xX×]*(?:[\d零〇一二三四五六七八九][\s·-]*){2,6}(?!\d)/g, "$1$2[尾号已脱敏]")
    .replace(/(身份证(?:号码?|号)?|证件(?:号码?|号)?|护照(?:号码?|号)?)([是为的：:\s]*)(?=[\p{L}\d]*\d)[a-z\d*-]{6,24}/giu, "$1$2[证件已脱敏]")
    .replace(/(手机(?:号码?|号)?|电话(?:号码?|号)?|客服热线)([是为的：:\s]*)(?:\+?\d[ *-]*){3,18}(?!\d)/g, "$1$2[电话已脱敏]")
    .replace(mobile, "[电话已脱敏]")
    .replace(landline, "[电话已脱敏]")
    .replace(/(?<!\d)\d{3}[- ]\d{3,4}[- ]\d{3,4}(?!\d)/g, "[电话已脱敏]")
    .replace(/(?<!\d)1\d{2}[*×]{3,6}\d{2,4}(?!\d)/g, "[电话已脱敏]")
    .replace(documentNumber, "[证件已脱敏]")
    .replace(cardNumber, "[号码已脱敏]")
    .replace(nameLead, (match, label: string, separator: string, name: string, offset: number, text: string) => {
      const start = Math.max(0, offset - 12);
      if (merchantLead.test(text.slice(start, offset)) ||
          merchantLead.test(text.slice(start, offset + label.length)) ||
          /(?:公司|集团|商行|超市|商店|门店|银行)$/.test(name) ||
          (!label.startsWith("我") && !separator)) return match;
      return label + separator + "[姓名已脱敏]";
    })
    .replace(personalIntroduction, "$1[姓名已脱敏]")
    .replace(namedPerson, (name, offset: number, text: string) =>
      merchantLead.test(text.slice(Math.max(0, offset - 12), offset)) ? name : "[姓名已脱敏]",
    );
}

export function redactFinal(raw: string) {
  return redact(raw)
    .replace(/[a-z\d.!#$%&'*+/=?^_`{|}~-]+[@＠][a-z\d.-]+[.．][a-z]{2,}/gi, "[邮箱已脱敏]")
    .replace(/(短信验证码|动态验证码|验证码|动态口令|支付密码|交易密码|登录密码|PIN码)([\s:：=是为]+)([a-z\d!@#$%&*._-]{4,32})(?![a-z\d])/gi, "$1$2[认证信息已脱敏]")
    .replace(/(邮寄地址|家庭住址|收件地址|住址)([\s:：是为]+)([^，。；！、!?\r\n]{3,70}(?:街|路|巷|栋|单元|号|室|楼)[^，。；！、!?\r\n]{0,25})/g, "$1$2[住址已脱敏]");
}

function sanitize(value: unknown, mask: typeof redact): unknown {
  if (typeof value === "string") return mask(value);
  if (Array.isArray(value)) return value.map(child => sanitize(child, mask));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/^(token|relatedtoken|confirmtoken|cookie|set-cookie|authorization|apikey|api_key)$/i.test(key))
        .map(([key, child]) => [key, sanitize(child, mask)]),
    );
  return value;
}

const normalizeText = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "").trim();

function firstCustomers(row: SourceDialogue, turns: number) {
  return row.dialogue.filter(({ speaker }) => speaker === "客户").slice(0, turns);
}

function dialogueKey(row: SourceDialogue) {
  return hash(JSON.stringify(row.dialogue.map(({ speaker, text }) => [speaker, normalizeText(text)])));
}

function customerKey(row: SourceDialogue, turns: number, mask?: typeof redact) {
  return hash(JSON.stringify(firstCustomers(row, turns).map(({ text }) => normalizeText(mask ? mask(text) : text))));
}

function layeredRows(rows: SourceDialogue[], seed: string) {
  const layers = new Map<string, { row: SourceDialogue; sourceRow: number; key: string }[]>();
  rows.forEach((row, i) => {
    if (!row.source?.trim()) return;
    const layer = layers.get(row.source) ?? [];
    layer.push({ row, sourceRow: i + 1, key: hash(`${seed}:${i + 1}`) });
    layers.set(row.source, layer);
  });
  return [...layers].map(([topic, pool]) => [topic, pool.sort(
    (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : a.sourceRow - b.sourceRow,
  )] as const);
}

function sampleTurns(row: SourceDialogue, sourceRow: number, topic: string, count: number, mask: typeof redact): Sample {
  const sampleId = `CSConv-${String(sourceRow).padStart(3, "0")}`;
  let previous = 0;
  const turns: SampleTurn[] = [];
  for (let i = 0; i < row.dialogue.length && turns.length < count; i++) {
    const utterance = row.dialogue[i];
    if (utterance.speaker !== "客户") continue;
    const sourceUtterance = i + 1;
    const interveningReferenceUtterances = row.dialogue.slice(previous, i)
      .flatMap((entry, j) => entry.speaker === "客服" ? [previous + j + 1] : []);
    const question = mask(utterance.text).trim();
    if (!question || question.length > 2500) throw new Error(`第 ${sourceRow} 条源对话第 ${sourceUtterance} 条发言不可回放。`);
    turns.push({ sourceUtterance, questionId: `${sampleId}-U${sourceUtterance}`, question, interveningReferenceUtterances });
    previous = sourceUtterance;
  }
  if (turns.length !== count) throw new Error(`第 ${sourceRow} 条源对话不足 ${count} 条客户发言。`);
  return { sampleId, sourceRow, topic, customerTurns: turns };
}

function independentSample(rows: SourceDialogue[], seed: string, previous: Sample[], turns: number, mask: typeof redact) {
  const lengths = turns === regressionTurns ? [regressionTurns] : [regressionTurns, turns];
  const excludedRows = new Set(previous.map(({ sourceRow }) => sourceRow));
  const keys = (row: SourceDialogue) => [dialogueKey(row), ...lengths.flatMap(count => [
    customerKey(row, count),
    customerKey(row, count, mask),
  ])];
  const excludedText = new Set(previous.flatMap(({ sourceRow }) => keys(rows[sourceRow - 1])));
  return layeredRows(rows, seed).flatMap(([topic, pool]) => {
    const selected: Sample[] = [];
    for (const { row, sourceRow } of pool) {
      if (excludedRows.has(sourceRow) || firstCustomers(row, turns).length < turns) continue;
      const fingerprints = keys(row);
      if (fingerprints.some(value => excludedText.has(value))) continue;
      selected.push(sampleTurns(row, sourceRow, topic, turns, mask));
      for (const fingerprint of fingerprints) excludedText.add(fingerprint);
      if (selected.length === samplesPerTopic) break;
    }
    if (selected.length !== samplesPerTopic) throw new Error(`话题「${topic}」的独立留出样本不足。`);
    return selected;
  });
}

function sampleOverlap(rows: SourceDialogue[], sample: Sample[], previous: Sample[]) {
  function count(key: (sourceRow: number) => string | number) {
    const prior = new Set(previous.map(({ sourceRow }) => key(sourceRow)));
    return sample.filter(({ sourceRow }) => prior.has(key(sourceRow))).length;
  }
  const turnKey = (turn: SampleTurn) => normalizeText(turn.question).replace(/\p{P}/gu, "");
  const earlierTurns = new Set(previous.flatMap(item => item.customerTurns.map(turnKey)));
  const sharedIndividualCustomerTurns = sample.flatMap(item => item.customerTurns)
    .filter(turn => earlierTurns.has(turnKey(turn))).length;
  return {
    baselineAndHoldoutSamples: previous.length,
    sourceRows: count(sourceRow => sourceRow),
    fullDialogues: count(sourceRow => dialogueKey(rows[sourceRow - 1])),
    rawFirstTwo: count(sourceRow => customerKey(rows[sourceRow - 1], regressionTurns)),
    maskedFirstTwo: count(sourceRow => customerKey(rows[sourceRow - 1], regressionTurns, redactFinal)),
    rawFirstFour: count(sourceRow => customerKey(rows[sourceRow - 1], finalThreeTurns)),
    maskedFirstFour: count(sourceRow => customerKey(rows[sourceRow - 1], finalThreeTurns, redactFinal)),
    sharedIndividualCustomerTurns,
  };
}

export function buildSample(bytes: string, selection: SampleSelection): SampleData {
  const rows = JSON.parse(bytes) as SourceDialogue[];
  const baseline = layeredRows(rows, baselineSeed).flatMap(([topic, pool]) =>
    pool.slice(0, samplesPerTopic).map(({ row, sourceRow }) => sampleTurns(row, sourceRow, topic, regressionTurns, redact)),
  );
  const finalThree = selection === "final-three", holdout = selection === true;
  const seed = finalThree ? finalThreeSeed : holdout ? holdoutSeed : baselineSeed;
  const customerTurns = finalThree ? finalThreeTurns : regressionTurns;
  let sample = baseline;
  let overlapChecks: SampleData["overlapChecks"];
  if (holdout || finalThree) {
    const oldHoldout = independentSample(rows, holdoutSeed, baseline, regressionTurns, redact);
    if (holdout) sample = oldHoldout;
    else {
      const previous = [...baseline, ...oldHoldout];
      sample = independentSample(rows, seed, previous, finalThreeTurns, redactFinal);
      overlapChecks = sampleOverlap(rows, sample, previous);
    }
  }
  return {
    datasetSha256: hash(bytes), sampleSha256: hash(JSON.stringify(sample)),
    seed, holdout, finalThree, customerTurns, overlapChecks, sample,
  };
}

const tables = ["settings", "tx", "lots", "loans", "bills", "cases", "events", "notices", "receipts", "vouchers", "reminders"] as const;

function snapshot(db: DatabaseSync) {
  return Object.fromEntries(tables.map(table => {
    const rows = db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
    return [table, { rows: rows.length, sha256: hash(JSON.stringify(rows)) }];
  }));
}

function changes(before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) {
  return tables.flatMap(table => {
    if (before[table].sha256 === after[table].sha256) return [];
    return [{ table, before: before[table], after: after[table] }];
  });
}

type RunLog = Parameters<NonNullable<ChatOptions["log"]>>[0];
type Trace = {
  id: string;
  name: string;
  arguments?: unknown;
  result?: unknown;
  isError?: boolean;
  durationMs?: number;
};
type CurrentMetrics = { run: RunLog | null; trace: Map<string, Trace> };
type Mode = NonNullable<ChatOptions["policyMode"]>;
type ContextMode = NonNullable<ChatOptions["contextMode"]>;
const prompts = ["v3", "v4", "v5", "v6", "v7"] as const;
type PromptVersion = typeof prompts[number];

function toolResult(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function trackedModel(provider: ChatModel, getMetrics: () => CurrentMetrics | undefined): ChatModel {
  return {
    model: provider.model,
    stream: async (model, context, options) => {
      const metrics = getMetrics();
      for (const message of context.messages) {
        if (!metrics || message.role !== "toolResult") continue;
        const previous = metrics.trace.get(message.toolCallId);
        metrics.trace.set(message.toolCallId, {
          ...previous,
          id: message.toolCallId,
          name: message.toolName,
          result: toolResult(message.content.flatMap(content => content.type === "text" ? [content.text] : []).join("\n")),
          isError: message.isError,
          durationMs: message.durationMs,
        });
      }
      const stream = await provider.stream(model, context, options);
      if (metrics) void stream.result().then(message => {
        for (const part of message.content) {
          if (part.type !== "toolCall") continue;
          const previous = metrics.trace.get(part.id);
          metrics.trace.set(part.id, { ...previous, id: part.id, name: part.name, arguments: part.arguments });
        }
      }).catch(() => {});
      return stream;
    },
  };
}

function streamResult(text: string) {
  for (const frame of text.trimEnd().split("\n\n").reverse()) {
    const match = /^event: (done|error)\ndata: (.+)$/m.exec(frame);
    if (match) return { outcome: match[1], ...JSON.parse(match[2]) } as {
      outcome: "done" | "error"; message?: ChatMessage; error?: string; code?: string;
    };
  }
  return undefined;
}

function safeWrite(path: string, data: unknown, mask: typeof redact) {
  const temp = path + ".tmp";
  writeFileSync(temp, JSON.stringify(sanitize(data, mask), null, 2) + "\n", "utf8");
  renameSync(temp, path);
}

function checkSeedDb(path: string) {
  if (["-wal", "-journal"].some(suffix => existsSync(path + suffix)))
    throw new Error("种子数据库有未关闭的日志文件，请关闭后再回放。");
  const seed = new DatabaseSync(path, { readOnly: true });
  try {
    if (seed.prepare("SELECT 1 FROM sqlite_master WHERE name='chat_conversations'").get() &&
        seed.prepare("SELECT 1 FROM chat_conversations LIMIT 1").get())
      throw new Error("种子数据库已有客服对话，请使用新的业务库。");
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } finally {
    seed.close();
  }
}

async function replay(
  data: SampleData,
  policyMode: Mode,
  contextMode: ContextMode,
  out: string,
  seedDb?: string,
  promptVersion?: PromptVersion,
) {
  const provider = loadDeepSeek();
  if (!provider) throw new Error("未找到 DeepSeek 客服配置，未发出回放请求。");
  if (existsSync(out)) throw new Error("输出文件已存在，请指定新路径以保留原始运行结果。");
  const seedDbSha256 = seedDb ? checkSeedDb(seedDb) : null;
  mkdirSync(dirname(out), { recursive: true });
  const temp = mkdtempSync(join(tmpdir(), "qinghe-csconv-"));
  const path = join(temp, "replay.sqlite3");
  if (seedDb) copyFileSync(seedDb, path);
  let current: CurrentMetrics | undefined;
  const app = createApp(path, {
    model: trackedModel(provider, () => current),
    policyMode,
    contextMode,
    // A version must also pass the live runtime check before the first request.
    promptVersion: promptVersion as ChatOptions["promptVersion"],
    log: run => { if (current) current.run = run; },
  });
  const db = new DatabaseSync(path, { readOnly: true });
  const initialBusiness = snapshot(db);
  const { seed, holdout, finalThree, customerTurns, overlapChecks } = data;
  const mask = finalThree ? redactFinal : redact;
  const report = {
    dataset: "CSConv", datasetSha256: data.datasetSha256, sampleSha256: data.sampleSha256,
    seed, holdout, finalThree, samplesPerTopic, customerTurns, overlapChecks, seedDbSha256,
    policyMode, contextMode, model: provider.model.id, platformDate: today(),
    requestedPromptVersion: promptVersion ?? null,
    promptVersion: null as string | null,
    runtimeSha256: hash(readFileSync(new URL("../src/chat/runtime.ts", import.meta.url), "utf8")),
    startedAt: new Date().toISOString(), finishedAt: null as string | null,
    plannedTurns: data.sample.length * customerTurns, recordedTurns: 0, totalErrors: 0,
    initialBusiness, finalBusiness: initialBusiness,
    unexpectedBusinessChanges: [] as ReturnType<typeof changes>,
    samples: [] as { sampleId: string; sourceRow: number; topic: string; turns: unknown[]; error?: string }[],
  };
  const writeReport = () => safeWrite(out, report, mask);
  try {
    const state = await app.inject({ method: "GET", url: "/api/chat" });
    const actualVersion = state.statusCode === 200 ? state.json().promptVersion : null;
    if (typeof actualVersion !== "string" || (promptVersion && actualVersion !== `qinghe-customer-${promptVersion}`))
      throw new Error("运行时提示词版本与指定版本不一致，未发出回放请求。");
    report.promptVersion = actualVersion;
    writeReport();
    for (const { sampleId, sourceRow, topic, customerTurns: turns } of data.sample) {
      if (today() !== report.platformDate) throw new Error("平台日期在回放中发生变化，已保存先前轮次。");
      const entry: typeof report.samples[number] = { sampleId, sourceRow, topic, turns: [] };
      report.samples.push(entry);
      const opened = await app.inject({ method: "POST", url: "/api/chat/conversations", payload: {} });
      const cookie = opened.cookies[0];
      const conversation = opened.statusCode === 200 ? opened.json().conversation?.id : null;
      if (!cookie || typeof conversation !== "string") {
        entry.error = `创建独立客服对话失败，HTTP ${opened.statusCode}`;
        entry.turns.push(...turns.map(turn => ({
          ...turn, reply: "", status: "error", httpStatus: opened.statusCode,
          error: entry.error, metrics: null, toolTrace: [], evidence: [], unexpectedBusinessChanges: [],
        })));
        report.recordedTurns += turns.length;
        report.totalErrors += turns.length;
        writeReport();
        continue;
      }
      const conversationPath = `/api/chat/conversations/${conversation}`;
      for (const turn of turns) {
        current = { run: null, trace: new Map() };
        const started = performance.now();
        const before = snapshot(db);
        let httpStatus: number | null = null, failure: string | null = null;
        let assistant: ChatMessage | undefined;
        try {
          const response = await app.inject({
            method: "POST",
            url: conversationPath + "/messages",
            headers: { cookie: cookie.name + "=" + cookie.value },
            payload: { text: turn.question },
          });
          httpStatus = response.statusCode;
          const result = streamResult(response.body);
          assistant = result?.message;
          if (!result) failure = `未收到客服终态，HTTP ${httpStatus}`;
          else if (result.outcome === "error") failure = result.code ?? result.error ?? "回复失败";
        } catch {
          failure = "客服接口未完成请求。";
        }
        for (const tool of assistant?.tools ?? []) {
          const trace = current.trace.get(tool.id);
          if (trace) trace.durationMs ??= tool.durationMs;
          else current.trace.set(tool.id, { id: tool.id, name: tool.name, durationMs: tool.durationMs });
        }
        const status = assistant?.status ?? "error";
        const after = snapshot(db);
        entry.turns.push({
          ...turn,
          reply: assistant?.text ?? "",
          status,
          httpStatus,
          error: failure,
          elapsedMs: Math.round(performance.now() - started),
          metrics: current.run,
          toolTrace: [...current.trace.values()],
          evidence: assistant?.cards ?? [],
          unexpectedBusinessChanges: changes(before, after),
        });
        report.recordedTurns++;
        if (status !== "complete" || failure) report.totalErrors++;
        report.finalBusiness = after;
        report.unexpectedBusinessChanges = changes(initialBusiness, after);
        writeReport();
      }
      process.stdout.write(`完成 ${report.samples.length}/${data.sample.length} · ${topic} #${sourceRow}\n`);
    }
    report.finishedAt = new Date().toISOString();
    writeReport();
  } finally {
    await app.close();
    db.close();
    for (const suffix of ["", "-journal", "-shm", "-wal"]) rmSync(path + suffix, { force: true });
    rmdirSync(temp);
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      "sample-only": { type: "boolean" },
      holdout: { type: "boolean" },
      "final-three": { type: "boolean" },
      prompt: { type: "string" },
      policy: { type: "string", default: "keyword" },
      context: { type: "string", default: "structured" },
      out: { type: "string" },
      "seed-db": { type: "string" },
    },
  });
  const { policy, context, out } = values;
  const prompt = prompts.find(version => version === values.prompt);
  if (values.prompt !== undefined && prompt === undefined)
    throw new Error("请指定 --prompt v3|v4|v5|v6|v7。");
  if (values.holdout && values["final-three"])
    throw new Error("--holdout 与 --final-three 只能选择一个。");
  const record = buildSample(readFileSync(source, "utf8"), values["final-three"] ? "final-three" : values.holdout === true);
  if (values["sample-only"]) {
    const preview = !record.holdout && !record.finalThree ? { samplesPerTopic, ...record } : {
      samplesPerTopic, ...record,
      sample: record.sample.map(item => ({
        ...item,
        customerTurns: item.customerTurns.map(({ question, ...turn }) => ({ ...turn, redactions: question.match(/\[[^\]]+已脱敏\]/g)?.length ?? 0 })),
      })),
    };
    const mask = record.finalThree ? redactFinal : redact;
    if (out) {
      const path = resolve(out);
      if (existsSync(path)) throw new Error("输出文件已存在。");
      mkdirSync(dirname(path), { recursive: true });
      safeWrite(path, preview, mask);
    } else {
      console.log(JSON.stringify(sanitize(preview, mask), null, 2));
    }
  } else {
    if ((policy !== "keyword" && policy !== "full") || (context !== "structured" && context !== "history") || !out)
      throw new Error("请指定 --policy keyword|full、--context structured|history 和 --out 输出文件。");
    await replay(record, policy, context, resolve(out), values["seed-db"] && resolve(values["seed-db"]), prompt);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
