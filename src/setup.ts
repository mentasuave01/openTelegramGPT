import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { TelegramClient } from "telegram";
import { Logger, LogLevel } from "telegram/extensions/Logger.js";
import { StringSession } from "telegram/sessions/index.js";
import { accountFile, configDirectory, saveConfig, validateApiKeys } from "./config.ts";
import { pluginName } from "./plugin-info.ts";

type Ask = (label: string, hidden?: boolean) => Promise<string>;

async function signIn(apiId: number, apiHash: string, ask: Ask): Promise<string> {
  const phoneNumber = (await ask("Phone number with country code (input hidden): ", true)).trim();
  if (!/^\+[1-9]\d{5,14}$/.test(phoneNumber)) throw new Error("Enter a phone number like +15551234567.");
  const session = new StringSession("");
  const client = new TelegramClient(session, apiId, apiHash, {
    connectionRetries: 2, deviceModel: pluginName, baseLogger: new Logger(LogLevel.NONE),
  });
  try {
    await client.start({
      phoneNumber,
      phoneCode: async () => (await ask("Telegram login code (input hidden): ", true)).trim(),
      password: () => ask("Telegram two-step verification password (input hidden): ", true),
      firstAndLastNames: async () => { throw new Error("EXISTING_ACCOUNT_REQUIRED"); },
      onError: error => { throw error; },
    });
    const user = await client.getMe();
    if (user.bot) throw new Error("EXISTING_ACCOUNT_REQUIRED");
    return session.save();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    if (error instanceof Error && error.message === "EXISTING_ACCOUNT_REQUIRED") {
      throw new Error("Use the number of an existing personal Telegram account.");
    }
    const code = error && typeof error === "object" && "errorMessage" in error ? error.errorMessage : undefined;
    const hints: Record<string, string> = {
      PHONE_CODE_INVALID: "The Telegram login code was incorrect.",
      PHONE_CODE_EXPIRED: "The Telegram login code expired.",
      PASSWORD_HASH_INVALID: "The Telegram two-step verification password was incorrect.",
      PHONE_NUMBER_INVALID: "Telegram rejected the phone number.",
      API_ID_INVALID: "Telegram rejected the API ID or API hash.",
      FLOOD_WAIT: "Telegram has temporarily limited login attempts. Try again later.",
    };
    throw new Error(typeof code === "string" && Object.hasOwn(hints, code) ? hints[code] :
      "Telegram sign-in failed. Check the account details and connection, then run bun run setup again.");
  } finally {
    await client.destroy();
  }
}

export async function configureAccount(directory: string, ask: Ask, login = signIn): Promise<boolean> {
  const replace = existsSync(accountFile(directory));
  if (replace && (await ask("Replace the saved personal Telegram connection? [y/N] ")).trim().toLowerCase() !== "y") {
    return false;
  }
  const rawId = (await ask("API ID from my.telegram.org: ")).trim();
  const rawHash = (await ask("API hash (input hidden): ", true)).trim();
  const { apiId, apiHash } = validateApiKeys(Number(rawId), rawHash);
  const session = await login(apiId, apiHash, ask);
  saveConfig(directory, { apiId, apiHash, session }, replace);
  return true;
}

export async function setup(directory = configDirectory()): Promise<void> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error("Run bun run setup in an interactive terminal.");
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (muted) done();
      else process.stderr.write(chunk, done);
    },
  });
  const term = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const stop = new AbortController();
  term.on("SIGINT", () => stop.abort());
  term.on("close", () => stop.abort());
  const ask: Ask = async (label, hidden = false) => {
    process.stderr.write(label);
    muted = hidden;
    try {
      return await term.question("", { signal: stop.signal });
    } finally {
      muted = false;
      if (hidden) process.stderr.write("\n");
    }
  };
  try {
    console.log("Connect your personal Telegram account. Get your API ID and hash under API development tools at https://my.telegram.org.");
    if (await configureAccount(directory, ask)) {
      console.log("Telegram account connected. Restart the plugin to use this session.");
    }
  } finally {
    term.close();
  }
}

if (import.meta.main) {
  try {
    await setup();
  } catch (error) {
    console.error(error instanceof Error && error.name !== "AbortError" ? error.message : "Setup cancelled.");
    process.exitCode = 1;
  }
}
