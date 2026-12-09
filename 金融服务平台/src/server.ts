import Fastify, { type FastifyRequest } from "fastify";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Store } from "./storage.ts";
import { BusinessError, check, plan, type Params } from "./values.ts";
import { preview, confirm, state, type Session } from "./platform.ts";
import { sessionSigningKey } from "./chat/history.ts";
import { registerChatRoutes } from "./chat/routes.ts";
import { ChatRuntime, type ChatOptions } from "./chat/runtime.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
declare module "fastify" {
  interface FastifyRequest {
    qingheSession: Session;
  }
}
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function body(req: FastifyRequest) {
  check(object(req.body), "无效的 JSON 请求。");
  return req.body;
}
function params(v: unknown): Params {
  check(
    object(v) &&
      Object.values(v).every(
        (x) =>
          typeof x === "string" ||
          (typeof x === "number" && Number.isFinite(x)),
      ),
    "办理参数无效。",
  );
  return v as Params;
}
export function createApp(
  path = process.env.QINGHE_DB || resolve(root, "instance/qinghe.sqlite3"),
  chatOptions: ChatOptions = {},
) {
  const app = Fastify({ bodyLimit: 32768 });
  const store = new Store(path);
  const secret = sessionSigningKey(store);
  const chat = new ChatRuntime(store, {
    ...chatOptions,
    log: chatOptions.log ?? (details => console.info(JSON.stringify({ event: "chat_run", ...details }))),
  });
  const sign = (value: string) =>
    createHmac("sha256", secret).update(value).digest("hex");
  function cookie(s: Session) {
    const value = s.sid + "." + s.role;
    return (
      "qinghe=" +
      value +
      "." +
      sign(value) +
      "; Path=/; HttpOnly; SameSite=Strict"
    );
  }
  function readSession(header = ""): Session | null {
    const match =
      /(?:^|;\s*)qinghe=([a-f0-9]{32})\.(customer|staff)\.([a-f0-9]{64})(?:;|$)/.exec(
        header,
      );
    if (
      !match ||
      !timingSafeEqual(
        Buffer.from(match[3]),
        Buffer.from(sign(match[1] + "." + match[2])),
      )
    )
      return null;
    return { sid: match[1], role: match[2] as Session["role"] };
  }
  app.addHook("preClose", async () => {
    await chat.close();
  });
  app.addHook("onClose", async () => {
    store.db.close();
  });
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    if (req.method === "POST") {
      if (req.headers.origin) {
        let host = "";
        try {
          host = new URL(req.headers.origin).host;
        } catch {}
        check(host === req.headers.host, "请求来源不一致。");
      }
      check(
        req.headers["content-type"]?.split(";")[0].trim().toLowerCase() ===
          "application/json",
        "请使用 JSON 格式。",
      );
    }
    const old = readSession(req.headers.cookie);
    req.qingheSession = old ?? {
      sid: randomBytes(16).toString("hex"),
      role: "customer",
    };
    if (!old) reply.header("Set-Cookie", cookie(req.qingheSession));
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof BusinessError)
      return reply.code(400).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: "平台暂时无法完成请求。" });
  });
  const assets = [
    ["/", "templates/index.html", "text/html"],
    ["/static/forms.js", "static/forms.js", "text/javascript"],
    ["/static/platform.js", "static/platform.js", "text/javascript"],
    ["/static/platform.css", "static/platform.css", "text/css"],
    ["/static/markdown-it.js", "node_modules/markdown-it/dist/browser/markdown-it.umd.min.js", "text/javascript"],
    ["/static/chat.js", "static/chat.js", "text/javascript"],
    ["/static/chat.css", "static/chat.css", "text/css"],
  ];
  for (const [url, file, type] of assets)
    app.get(url, (_, reply) =>
      reply
        .type(type + "; charset=utf-8")
        .send(readFileSync(resolve(root, file))),
    );
  app.get("/api/state", (req) => state(store, req.qingheSession.role));
  app.post("/api/role", (req, reply) => {
    const role = body(req).role;
    check(role === "staff" || role === "customer", "未知工作台。");
    reply.header("Set-Cookie", cookie({ ...req.qingheSession, role }));
    return { role };
  });
  app.post("/api/plan", (req) => ({ details: plan(params(body(req))) }));
  app.post("/api/preview", (req) => {
    const data = body(req);
    return preview(store, req.qingheSession, data.action, params(data.params));
  });
  app.post("/api/confirm", (req) => {
    const data = body(req);
    return confirm(store, req.qingheSession, data.token, data.confirmed);
  });
  registerChatRoutes(app, chat);
  return app;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { values } = parseArgs({
    options: {
      port: { type: "string", default: "8765" },
      db: { type: "string" },
    },
  });
  const app = createApp(values.db);
  try {
    console.log(
      "青禾金融 " +
        (await app.listen({ host: "127.0.0.1", port: Number(values.port) })),
    );
  } catch (err) {
    await app.close();
    throw err;
  }
}
