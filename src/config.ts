import { linkSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

type Env = Record<string, string | undefined>;
export type Settings = { botToken: string; chatIds: string[] };
export type Config = Settings & { dbPath: string };

export function configDirectory(env: Env = process.env): string {
  return resolve(env.OPENTELEGRAMGPT_HOME || join(homedir(), ".config", "openTelegramGPT"));
}

function ensurePrivateDirectory(directory: string) {
  mkdirSync(directory, { mode: 0o700, recursive: true });
  if (process.platform !== "win32" && (statSync(directory).mode & 0o077) !== 0) {
    throw new Error("The openTelegramGPT directory must be private (mode 0700).");
  }
}

export function validateBotToken(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9]\d*:[A-Za-z0-9_-]{16,}$/.test(value)
      || !Number.isSafeInteger(Number(value.split(":")[0]))) {
    throw new Error("Enter a valid Telegram bot token from BotFather or run bun run setup.");
  }
  return value;
}

export function parseChatIds(input: unknown): string[] {
  const values = typeof input === "string" ? input.split(",").map((id) => id.trim()) : input;
  if (!Array.isArray(values) || values.length === 0 || !values.every((id) =>
    typeof id === "string" && /^-?[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)))) {
    throw new Error("Provide one or more comma-separated numeric Telegram chat IDs or run bun run setup.");
  }
  return [...new Set<string>(values)];
}

export function readSettings(directory: string): Settings | undefined {
  let raw: string;
  try {
    raw = readFileSync(join(directory, "config.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Could not read the Telegram configuration file.");
  }
  let data: Partial<Settings> | null;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("The Telegram configuration file contains invalid JSON.");
  }
  return { botToken: validateBotToken(data?.botToken), chatIds: parseChatIds(data?.chatIds) };
}

export function loadConfig(env: Env = process.env): Config {
  const directory = configDirectory(env);
  const saved = env.TELEGRAM_BOT_TOKEN !== undefined && env.TELEGRAM_CHAT_IDS !== undefined
    ? undefined : readSettings(directory);
  const botToken = validateBotToken(env.TELEGRAM_BOT_TOKEN ?? saved?.botToken);
  const botId = botToken.split(":")[0];
  const sameBot = saved?.botToken.split(":")[0] === botId;
  const chatIds = parseChatIds(env.TELEGRAM_CHAT_IDS ?? (sameBot ? saved?.chatIds : undefined));
  ensurePrivateDirectory(directory);
  return { botToken, chatIds, dbPath: join(directory, `bot-${botId}.sqlite`) };
}

export function saveSettings(directory: string, settings: Settings, replaceExisting: boolean) {
  ensurePrivateDirectory(directory);
  const path = join(directory, "config.json");
  const temp = join(directory, `config-${randomUUID()}.tmp`);
  const content = JSON.stringify({ botToken: validateBotToken(settings.botToken), chatIds: parseChatIds(settings.chatIds) }, null, 2);
  writeFileSync(temp, content + "\n", { flag: "wx", mode: 0o600 });
  try {
    if (replaceExisting) {
      renameSync(temp, path);
    } else {
      // The link only succeeds when the destination still does not exist.
      linkSync(temp, path);
    }
  } finally {
    try {
      unlinkSync(temp);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
