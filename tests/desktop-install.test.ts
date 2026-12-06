import { afterEach, beforeEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { desktopVersion, installDesktop } from "../src/install.ts";

const repo = resolve(import.meta.dir, "..");
let root: string, home: string, release: string, catalogPath: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "telegram-install-"));
  home = join(root, "User Home");
  release = join(root, "Application Data", "releases", desktopVersion);
  catalogPath = join(home, ".agents", "plugins", "marketplace.json");
  mkdirSync(join(release, "src"), { recursive: true });
  writeFileSync(join(release, "src", "server.ts"), "");
  for (const asset of ["plugin.json", "skills/telegram/SKILL.md"]) {
    const path = join("plugins", "open-telegram-gpt", asset);
    cpSync(join(repo, path), join(release, path));
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function saveMarketplace(data: unknown) {
  mkdirSync(dirname(catalogPath), { recursive: true });
  writeFileSync(catalogPath, JSON.stringify(data));
}

test("installs a personal marketplace from a stable release and repeats without duplicates", () => {
  const first = installDesktop(home, process.execPath, release);
  const before = readFileSync(catalogPath, "utf8");
  expect(first.marketplace).toBe("Personal plugins");
  expect(JSON.parse(before).plugins[0].source.path).toBe(first.source);
  expect(first.source.startsWith("./")).toBe(true);
  const plugin = resolve(home, first.source);
  const server = JSON.parse(readFileSync(join(plugin, "mcp.json"), "utf8")).mcpServers.telegram;
  expect(server).toEqual({ type: "stdio", command: process.execPath,
    args: ["--no-env-file", join(release, "src", "server.ts")], cwd: release });
  expect(existsSync(join(plugin, "skills", "telegram", "SKILL.md"))).toBe(true);
  expect(installDesktop(home, process.execPath, release)).toEqual(first);
  expect(readFileSync(catalogPath, "utf8")).toBe(before);
});

test("retains the existing catalog name, metadata, unrelated entries and policies on upgrade", () => {
  const existing = { name: "another", source: { source: "local", path: "./plugins/another" } };
  const policy = { installation: "AVAILABLE", authentication: "ON_USE" };
  saveMarketplace({
    name: "team", interface: { displayName: "My tools" }, custom: { theme: 1 },
    plugins: [existing, { name: "open-telegram-gpt", policy,
      source: { source: "local", path: "./.local/share/openTelegramGPT/desktop/0.0.1/plugin" } }],
  });
  const installed = installDesktop(home, process.execPath, release);
  expect(installed.marketplace).toBe("My tools");
  expect(JSON.parse(readFileSync(catalogPath, "utf8"))).toEqual({
    name: "team", interface: { displayName: "My tools" }, custom: { theme: 1 },
    plugins: [existing, { name: "open-telegram-gpt", policy, source: { source: "local", path: installed.source } }],
  });
});

test("preserves malformed catalogs and declines conflicts with other local plugins", () => {
  saveMarketplace({ name: "personal", plugins: [{ name: "open-telegram-gpt", source: { source: "local", path: "./my-tool" } }] });
  const original = readFileSync(catalogPath, "utf8");
  expect(() => installDesktop(home, process.execPath, release)).toThrow("different");
  expect(readFileSync(catalogPath, "utf8")).toBe(original);
  writeFileSync(catalogPath, "[invalid");
  expect(() => installDesktop(home, process.execPath, release)).toThrow();
  expect(readFileSync(catalogPath, "utf8")).toBe("[invalid");
});

test("leaves an occupied plugin directory intact", () => {
  const destination = join(home, ".local/share/openTelegramGPT/desktop", desktopVersion, "plugin");
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(destination, "notes"), "keep");
  expect(() => installDesktop(home, process.execPath, release)).toThrow("already occupies");
  expect(readFileSync(join(destination, "notes"), "utf8")).toBe("keep");
  expect(existsSync(catalogPath)).toBe(false);
});
