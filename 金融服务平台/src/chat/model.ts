import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { createModels, type Api, type Model } from "@earendil-works/pi-ai";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";

const defaultModel = "deepseek-flash";

export interface ChatModel {
  model: Model<Api>;
  stream: StreamFn;
}

export function extractDeepSeekKey(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const label = /^\s*(?:deepseek(?:\s+api(?:\s+key)?|\s+密钥)?|deepseek_api_key)\s*(?:[:：=]\s*(.*))?\s*$/i;
  const matches = lines.flatMap((line, index) => {
    const match = label.exec(line);
    if (!match) return [];
    const value = match[1]?.trim() || lines[index + 1]?.trim() || "";
    // The labelled entry may prefix its value with a short Chinese description.
    const token = /^(?:[\p{Script=Han}\s：:（）()\p{P}]{0,24})?(sk-[A-Za-z0-9_-]{16,})$/u.exec(value);
    return token ? [token[1]] : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function readDeepSeekKey(): string | undefined {
  const direct = process.env.DEEPSEEK_API_KEY?.trim();
  if (direct && /^sk-[A-Za-z0-9_-]{16,}$/.test(direct)) return direct;
  const explicit = process.env.QINGHE_DEEPSEEK_KEY_FILE?.trim();
  if (explicit) return keyFromFile(explicit);

  let ancestor = fileURLToPath(new URL("../../", import.meta.url));
  while (ancestor !== dirname(ancestor)) {
    if (basename(ancestor).toLowerCase() === "desktop") {
      return keyFromFile(join(ancestor, "keys.txt"));
    }
    ancestor = dirname(ancestor);
  }
  return keyFromFile(join(homedir(), "Desktop", "keys.txt"));
}

function keyFromFile(file: string): string | undefined {
  try {
    return extractDeepSeekKey(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function loadDeepSeek(): ChatModel | null {
  const key = readDeepSeekKey();
  if (!key) return null;
  const models = createModels();
  models.setProvider(deepseekProvider());
  const model = models.getModel("deepseek", process.env.QINGHE_DEEPSEEK_MODEL ?? defaultModel);
  if (!model) return null;
  return {
    model,
    stream: (requested, context, options) => models.streamSimple(requested, context, {
      ...options,
      apiKey: key,
      maxRetries: 0,
      maxTokens: 1000,
      temperature: 0.2,
    }),
  };
}
