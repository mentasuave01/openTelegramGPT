import { randomUUID } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type AccountConfig = { apiId: number; apiHash: string; session: string };
type Env = Record<string, string | undefined>;

export function configDirectory(env: Env = process.env): string {
  return resolve(env.OPENTELEGRAMGPT_HOME || join(homedir(), ".config", "openTelegramGPT"));
}

export function accountFile(directory: string): string {
  return join(directory, "account.json");
}

export function validateApiKeys(apiId: unknown, apiHash: unknown): { apiId: number; apiHash: string } {
  if (typeof apiId !== "number" || !Number.isInteger(apiId) || apiId < 1 || apiId > 0x7fffffff) {
    throw new Error("The Telegram API ID must be a positive 32-bit integer.");
  }
  if (typeof apiHash !== "string" || !/^[0-9a-f]{32}$/i.test(apiHash)) {
    throw new Error("Enter the 32-character API hash from my.telegram.org.");
  }
  return { apiId, apiHash };
}

function validateConfig(raw: unknown): AccountConfig {
  if (!raw || typeof raw !== "object" || !("apiId" in raw) || !("apiHash" in raw)
      || !("session" in raw) || typeof raw.session !== "string" || !raw.session.trim()) {
    throw new Error("The Telegram account file is incomplete. Run bun run setup to reconnect.");
  }
  return { ...validateApiKeys(raw.apiId, raw.apiHash), session: raw.session };
}

function verifyPrivateDirectory(directory: string): void {
  const info = lstatSync(directory);
  if (!info.isDirectory() || (process.platform !== "win32" && (info.mode & 0o077) !== 0)) {
    throw new Error("Use a private directory for openTelegramGPT (mode 0700 on Unix).");
  }
}

export function loadConfig(env: Env = process.env): AccountConfig {
  const directory = configDirectory(env);
  const path = accountFile(directory);
  if (!existsSync(path)) {
    throw new Error("Connect your Telegram account by running bun run setup in the openTelegramGPT checkout.");
  }
  verifyPrivateDirectory(directory);
  const info = lstatSync(path);
  if (!info.isFile() || (process.platform !== "win32" && (info.mode & 0o077) !== 0)) {
    throw new Error("Use a private account.json file (mode 0600 on Unix).");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Could not read the Telegram account file. Run bun run setup to reconnect.");
  }
  return validateConfig(raw);
}

export function saveConfig(directory: string, config: AccountConfig, replace: boolean): void {
  const content = JSON.stringify(validateConfig(config));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  verifyPrivateDirectory(directory);
  const path = accountFile(directory);
  const temp = join(directory, `account-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    if (replace) renameSync(temp, path);
    else linkSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
