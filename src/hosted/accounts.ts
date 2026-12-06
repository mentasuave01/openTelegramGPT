import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { AccountError, createAccount } from "../account.ts";
import { loadConfig, type AccountConfig } from "../config.ts";
import type { createPluginServer } from "../server.ts";

type AccountTools = Parameters<typeof createPluginServer>[0];
type AccountSession = AccountTools & { close(): Promise<void> };

export function accountDirectory(root: string, issuer: string, subject: string): string {
  if (!isAbsolute(root) || !issuer.trim() || !subject.trim()) {
    throw new Error("A private absolute accounts path, issuer and verified subject are required.");
  }
  // Hash the exact pair, including case, delimiters, and any path characters.
  const key = createHash("sha256").update(JSON.stringify([issuer, subject])).digest("hex");
  return join(root, key);
}

export function checkAccountsRoot(root: string) {
  const info = lstatSync(root);
  if (!info.isDirectory() || (process.platform !== "win32" && (info.mode & 0o077) !== 0)) {
    throw new Error("Use a private accounts directory (mode 0700 on Unix).");
  }
}

export function createAccountResolver(
  root: string,
  issuer: string,
  factory: (config: AccountConfig) => AccountSession = createAccount,
): (subject: string) => AccountTools {
  if (!isAbsolute(root) || !issuer.trim()) throw new Error("An absolute accounts path and issuer are required.");
  const accountsRoot = resolve(root);
  checkAccountsRoot(accountsRoot);
  const tails = new Map<string, Promise<void>>();
  let pending = 0;

  async function run<T>(directory: string, operation: (account: AccountSession) => Promise<T>): Promise<T> {
    // Bound both queued and active work. Serialize a user's calls so two clients
    // never use the same MTProto session concurrently in this service process.
    if (pending >= 32) throw new AccountError("The service is busy. Try this request again shortly.");
    pending++;
    const previous = tails.get(directory) ?? Promise.resolve();
    const task = previous.then(async () => {
      let account: AccountSession;
      try {
        checkAccountsRoot(accountsRoot);
        account = factory(loadConfig({ OPENTELEGRAMGPT_HOME: directory }));
      } catch {
        throw new AccountError("Your hosted Telegram connection is unavailable. Ask the service operator to link or repair your account.");
      }
      try {
        return await operation(account);
      } finally {
        // A disconnect failure must not turn a confirmed send into a retry.
        await account.close().catch(() => {
          process.stderr.write("A hosted Telegram client could not disconnect cleanly.\n");
        });
      }
    });
    const tail = task.then(() => {}, () => {});
    tails.set(directory, tail);
    try {
      return await task;
    } finally {
      pending--;
      if (tails.get(directory) === tail) tails.delete(directory);
    }
  }

  return subject => {
    const directory = accountDirectory(accountsRoot, issuer, subject);
    return {
      listChats: args => run(directory, account => account.listChats(args)),
      readMessages: args => run(directory, account => account.readMessages(args)),
      sendMessage: args => run(directory, account => account.sendMessage(args)),
    };
  };
}
