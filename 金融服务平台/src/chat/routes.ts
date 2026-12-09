import { PassThrough } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { check } from "../values.ts";
import { ChatRuntime } from "./runtime.ts";

const base = "/api/chat";
const conversation = `${base}/conversations/:id`;

function customer(req: FastifyRequest) {
  check(req.qingheSession.role === "customer", "请切换到客户工作台使用智能客服。");
  return req.qingheSession;
}

function payload(req: FastifyRequest) {
  check(typeof req.body === "object" && req.body !== null && !Array.isArray(req.body), "无效的 JSON 请求。");
  return req.body as Record<string, unknown>;
}

type ConversationParams = { Params: { id: string } };

export function registerChatRoutes(app: FastifyInstance, chat: ChatRuntime) {
  app.get(base, req => chat.state(customer(req)));
  app.post(`${base}/conversations`, req => chat.create(customer(req)));
  app.get<ConversationParams>(conversation, req => chat.read(customer(req), req.params.id));
  app.post<ConversationParams>(`${conversation}/stop`, req => chat.stop(customer(req), req.params.id));
  app.post<ConversationParams>(`${conversation}/confirm`, req => {
    const { token, confirmed } = payload(req);
    return chat.confirm(customer(req), req.params.id, token, confirmed);
  });

  for (const operation of ["messages", "retry"]) {
    app.post<ConversationParams>(`${conversation}/${operation}`, async (req, reply) => {
      const session = customer(req);
      let text: string | null = null;
      if (operation === "messages") {
        const input = payload(req).text;
        check(typeof input === "string" && input.trim().length > 0, "请输入需要咨询的问题。");
        text = input.trim();
        check(text.length <= 2500, "一条消息最多输入 2500 个字符。");
      }
      const prepared = chat.prepare(session, req.params.id, text);
      const abort = new AbortController();
      const stream = new PassThrough();
      const emit = (event: string, data: unknown) => {
        if (!stream.destroyed && !abort.signal.aborted) stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      reply.raw.once("close", () => {
        if (!reply.raw.writableFinished) abort.abort();
      });
      reply.header("cache-control", "no-store, no-transform");
      reply.header("x-accel-buffering", "no");
      reply.type("text/event-stream; charset=utf-8").send(stream);
      const heartbeat = setInterval(() => {
        if (!stream.destroyed && !abort.signal.aborted) stream.write(": heartbeat\n\n");
      }, 15_000);
      heartbeat.unref();
      void Promise.resolve().then(() => chat.run(prepared, emit, abort.signal)).catch(() => {
        const message = chat.fail(prepared);
        emit("error", { message, error: "客服回复未完成，请重试。" });
      }).finally(() => {
        clearInterval(heartbeat);
        stream.end();
      });
      return reply;
    });
  }
}
