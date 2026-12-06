import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { configDirectory, parseChatIds, readSettings, saveSettings, validateBotToken } from "./config.ts";
import { TelegramClient, TelegramError } from "./telegram.ts";

export async function setup() {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error("Run bun run setup in an interactive terminal, or set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_IDS.");
  }
  const directory = configDirectory();
  const previous = readSettings(directory);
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
  const ask = (question: string) => term.question(question, { signal: stop.signal });
  try {
    if (previous && (await ask("Replace the saved bot configuration? [y/N] ")).trim().toLowerCase() !== "y") return;
    let token = process.env.TELEGRAM_BOT_TOKEN;
    if (token === undefined) {
      const hint = previous ? " (Enter to keep current)" : "";
      process.stderr.write(`BotFather token${hint}, input hidden: `);
      muted = true;
      try {
        token = (await ask("")).trim() || previous?.botToken;
      } finally {
        muted = false;
        process.stderr.write("\n");
      }
    }
    const botToken = validateBotToken(token);
    const client = new TelegramClient(botToken);
    const bot = await client.getBotIdentity();
    if (bot.id !== botToken.split(":")[0]) throw new Error("Telegram returned an unexpected bot ID.");
    console.log(`Connected to @${bot.username}.`);
    let selection = process.env.TELEGRAM_CHAT_IDS;
    if (selection === undefined) {
      await ask(`Send /start to @${bot.username} or /start@${bot.username} in a group, then press Enter to look for chats. `);
      let choices: Map<string, string> = new Map();
      try {
        choices = await client.discoverChats();
      } catch (error) {
        if (!(error instanceof TelegramError)) throw error;
        console.log(`${error.message} You can enter chat IDs manually.`);
      }
      for (const [id, label] of choices) {
        const display = label.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 100);
        console.log(`  ${id}  ${display}`);
      }
      const sameBot = previous?.botToken.split(":")[0] === bot.id;
      const saved = sameBot ? previous?.chatIds.join(",") : undefined;
      const hint = saved ? ` [Enter to keep ${saved}]` : "";
      selection = (await ask(`Allowed chat IDs, comma-separated${hint}: `)).trim() || saved;
    }
    const chatIds = parseChatIds(selection);
    console.log(`Allow @${bot.username} to read, send and reply in: ${chatIds.join(", ")}.`);
    if ((await ask("Save this configuration? [y/N] ")).trim().toLowerCase() !== "y") return;
    saveSettings(directory, { botToken, chatIds }, previous !== undefined);
    console.log(`Saved configuration in ${directory}.`);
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
