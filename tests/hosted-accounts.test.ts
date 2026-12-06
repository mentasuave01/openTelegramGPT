import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { AccountError } from "../src/account.ts";
import { saveConfig } from "../src/config.ts";
import { accountDirectory, createAccountResolver } from "../src/hosted/accounts.ts";

const issuer = "https://login.example";
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "hosted-accounts-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function provision(subject: string) {
  const directory = accountDirectory(root, issuer, subject);
  saveConfig(directory, { apiId: 1, apiHash: "a".repeat(32), session: subject }, false);
  return directory;
}

function session(
  list: () => Promise<void> = async () => {},
  close: () => Promise<void> = async () => {},
) {
  return {
    async listChats() { await list(); return { chats: [], next_offset: null }; },
    async readMessages() { throw new AccountError("Simulated read error."); },
    async sendMessage(): Promise<never> { throw new Error("Unexpected send"); },
    close,
  };
}

test("opaque subject strings remain in their issuer's private directory", () => {
  const first = accountDirectory(root, issuer, "../alice/bob");
  expect(dirname(first)).toBe(root);
  expect(basename(first)).toMatch(/^[a-f0-9]{64}$/);
  expect(accountDirectory(root, issuer, "../alice/bob")).toBe(first);
  expect(accountDirectory(root, issuer, "../ALICE/bob")).not.toBe(first);
  expect(accountDirectory(root, issuer + "/other", "../alice/bob")).not.toBe(first);
});

test("an unlinked subject cannot inherit the desktop account, even if the desktop home is configured", async () => {
  const oldHome = process.env.OPENTELEGRAMGPT_HOME;
  process.env.OPENTELEGRAMGPT_HOME = provision("desktop");
  try {
    const resolve = createAccountResolver(root, issuer, () => session());
    const tools = resolve("new-user");
    await expect(tools.listChats({ limit: 1 })).rejects.toThrow("Ask the service operator");
  } finally {
    if (oldHome === undefined) delete process.env.OPENTELEGRAMGPT_HOME;
    else process.env.OPENTELEGRAMGPT_HOME = oldHome;
  }
});

test("symlinked roots, user directories, and account files cannot cross identities", async () => {
  const real = provision("alice");
  const bob = accountDirectory(root, issuer, "bob");
  const safeRoot = join(root, "nested-root");
  const linkedRoot = join(root, "root-link");
  mkdirSync(safeRoot, { mode: 0o700 });
  symlinkSync(safeRoot, linkedRoot, "dir");
  expect(() => createAccountResolver(linkedRoot, issuer)).toThrow();
  if (process.platform !== "win32") {
    chmodSync(safeRoot, 0o755);
    expect(() => createAccountResolver(safeRoot, issuer)).toThrow();
  }
  let created = 0;
  const resolve = createAccountResolver(root, issuer, () => { created++; return session(); });
  symlinkSync(real, bob, "dir");
  await expect(resolve("bob").listChats({ limit: 1 })).rejects.toThrow("connection is unavailable");
  renameSync(bob, bob + "-old-link");
  mkdirSync(bob, { mode: 0o700 });
  symlinkSync(join(real, "account.json"), join(bob, "account.json"));
  await expect(resolve("bob").listChats({ limit: 1 })).rejects.toThrow("connection is unavailable");
  expect(created).toBe(0);
});

test("concurrent callers serialize per user, run independently across users and close on error", async () => {
  provision("alice");
  provision("bob");
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const events: string[] = [];
  const resolve = createAccountResolver(root, issuer, ({ session: owner }) => {
    events.push("open " + owner);
    return session(async () => {
      if (owner === "alice") { started.resolve(); await release.promise; }
    }, async () => { events.push("close " + owner); });
  });
  const first = resolve("alice").listChats({ limit: 1 });
  await started.promise;
  const second = resolve("alice").readMessages({ chat_id: "me", limit: 1 });
  try {
    await resolve("bob").listChats({ limit: 1 });
    expect(events).toEqual(["open alice", "open bob", "close bob"]);
  } finally {
    release.resolve();
  }
  await first;
  await expect(second).rejects.toThrow("Simulated read error");
  expect(events).toEqual(["open alice", "open bob", "close bob", "close alice", "open alice", "close alice"]);
});
