import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountFile, loadConfig, saveConfig } from "../src/config.ts";
import { configureAccount } from "../src/setup.ts";

test("legacy bot data and the active personal session survive a failed sign-in", async () => {
  const directory = mkdtempSync(join(tmpdir(), "opentelegramgpt-config-"));
  const env = { OPENTELEGRAMGPT_HOME: directory };
  const previous = { apiId: 12345, apiHash: "a".repeat(32), session: "fixture-session" };
  try {
    const legacy = join(directory, "config.json");
    writeFileSync(legacy, '{"chatIds":["123"]}', { mode: 0o600 });
    expect(() => loadConfig(env)).toThrow("bun run setup");
    saveConfig(directory, previous, false);

    const answers = ["y", "54321", "b".repeat(32)];
    const login = async () => { throw new Error("simulated login failure"); };
    await expect(configureAccount(directory, async () => answers.shift()!, login)).rejects.toThrow("login failure");

    expect(loadConfig(env)).toEqual(previous);
    expect(readFileSync(legacy, "utf8")).toBe('{"chatIds":["123"]}');
    if (process.platform !== "win32") expect(statSync(accountFile(directory)).mode & 0o777).toBe(0o600);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
