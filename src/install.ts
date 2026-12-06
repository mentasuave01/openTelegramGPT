import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import manifest from "../plugins/open-telegram-gpt/plugin.json";

export const desktopVersion = manifest.version;
const name = manifest.name;
const relativeBase = ".local/share/openTelegramGPT/desktop";
const managedPath = /^\.\/\.local\/share\/openTelegramGPT\/desktop\/(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\/plugin$/;
const marker = ".openTelegramGPT-installer";

type Entry = {
  name?: string;
  source?: { source?: string; path?: string };
  category?: string;
  policy?: { installation: string; authentication: string };
};
type Catalog = { name: string; interface?: { displayName?: string }; plugins: Entry[] };

function readOptionalText(path: string): string | undefined {
  try {
    if (!lstatSync(path).isFile()) throw new Error(`Expected a regular file at ${path}.`);
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function parseCatalog(previous: string | undefined): Catalog {
  if (previous === undefined) {
    return { name: "personal-plugins", interface: { displayName: "Personal plugins" }, plugins: [] };
  }
  const catalog = JSON.parse(previous);
  if (!catalog || typeof catalog.name !== "string" || !catalog.name || !Array.isArray(catalog.plugins)
      || !catalog.plugins.every((item: unknown) => item && typeof item === "object")) {
    throw new Error("The existing personal marketplace has an unsupported format.");
  }
  return catalog;
}

function writeCatalog(path: string, catalog: Catalog, previous: string | undefined): void {
  const staged = join(dirname(path), `.openTelegramGPT-${randomUUID()}.tmp`);
  try {
    const mode = previous === undefined ? 0o600 : lstatSync(path).mode & 0o777;
    writeFileSync(staged, JSON.stringify(catalog, null, 2) + "\n", { flag: "wx", mode });
    if (readOptionalText(path) !== previous) throw new Error("The marketplace changed during installation. Run the installer again.");
    if (previous === undefined) linkSync(staged, path);
    else renameSync(staged, path);
  } finally {
    rmSync(staged, { force: true });
  }
}

function preparePlugin(target: string, release: string, runtime: string): void {
  const source = join(release, "plugins", name);
  const mcp = JSON.stringify({
    $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
    mcpServers: { telegram: { type: "stdio", command: runtime,
      args: ["--no-env-file", join(release, "src", "server.ts")], cwd: release } },
  }, null, 2) + "\n";

  if (existsSync(target)) {
    if (!lstatSync(target).isDirectory() || readOptionalText(join(target, marker)) !== desktopVersion) {
      throw new Error(`Another installation already occupies ${target}.`);
    }
    // A reinstall can pick up a new Bun location without replacing user files.
    if (readOptionalText(join(target, "mcp.json")) !== mcp) {
      const temp = join(target, `.mcp-${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, mcp, { flag: "wx", mode: 0o600 });
        renameSync(temp, join(target, "mcp.json"));
      } finally {
        rmSync(temp, { force: true });
      }
    }
    return;
  }

  const parent = dirname(target);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staged = mkdtempSync(join(parent, ".plugin-"));
  try {
    mkdirSync(join(staged, "skills", "telegram"), { recursive: true });
    for (const asset of ["plugin.json", "skills/telegram/SKILL.md"]) {
      writeFileSync(join(staged, asset), readFileSync(join(source, asset)));
    }
    writeFileSync(join(staged, "mcp.json"), mcp);
    writeFileSync(join(staged, marker), desktopVersion);
    renameSync(staged, target);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

export function installDesktop(home: string, runtime: string, release: string): { marketplace: string; source: string } {
  if (![home, runtime, release].every(isAbsolute)) throw new Error("Absolute home, runtime and release paths are required.");
  if (!existsSync(join(release, "src", "server.ts")) || !existsSync(runtime)) {
    throw new Error("Extract the release and run its Install launcher to prepare the application files and Bun.");
  }

  const base = join(home, relativeBase);
  const target = join(base, desktopVersion, "plugin");
  const source = "./" + relative(resolve(home), target).split(sep).join("/");
  const catalogDir = join(home, ".agents", "plugins");
  const catalogPath = join(catalogDir, "marketplace.json");
  mkdirSync(base, { recursive: true, mode: 0o700 });

  // SQLite provides a cross-process lock that the OS releases if setup exits early.
  const lock = new Database(join(base, ".installer.sqlite"), { create: true });
  try {
    lock.exec("PRAGMA busy_timeout = 10000; BEGIN IMMEDIATE;");
    const previous = readOptionalText(catalogPath);
    const catalog = parseCatalog(previous);
    const matches = catalog.plugins.filter(entry => entry.name === name);
    const entry = matches[0];
    if (matches.length > 1 || (entry && (entry.source?.source !== "local" || !managedPath.test(entry.source.path ?? "")))) {
      throw new Error(`A different ${name} plugin is already registered in ${catalogPath}.`);
    }
    const oldSource = entry?.source?.path;
    if (oldSource && oldSource !== source && existsSync(join(home, oldSource))
        && readOptionalText(join(home, oldSource, marker)) !== managedPath.exec(oldSource)?.[1]) {
      throw new Error(`The registered plugin directory ${oldSource} belongs to another installation.`);
    }
    preparePlugin(target, release, runtime);
    if (entry?.source?.path !== source) {
      if (entry) entry.source = { ...entry.source, source: "local", path: source };
      else catalog.plugins.push({
        name, source: { source: "local", path: source }, category: "Productivity",
        policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      });
      mkdirSync(catalogDir, { recursive: true, mode: 0o700 });
      writeCatalog(catalogPath, catalog, previous);
    }
    return { marketplace: catalog.interface?.displayName || catalog.name, source };
  } finally {
    lock.close();
  }
}
