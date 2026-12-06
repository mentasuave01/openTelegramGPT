import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { accountFile, configDirectory } from "./config.ts";
import { desktopVersion, installDesktop } from "./install.ts";
import { setup } from "./setup.ts";

async function install(): Promise<void> {
  const { marketplace } = installDesktop(homedir(), process.execPath, resolve(import.meta.dir, ".."));
  console.log(`Registered Unofficial Telegram Assistant in your “${marketplace}” marketplace.`);
  if (!existsSync(accountFile(configDirectory()))) {
    let connect = false;
    if (process.stdin.isTTY && process.stderr.isTTY) {
      const terminal = createInterface({ input: process.stdin, output: process.stderr });
      try {
        const choice = await terminal.question("Connect your Telegram account on this computer now? [y/N] ");
        connect = /^y(es)?$/i.test(choice.trim());
      } finally {
        terminal.close();
      }
    }
    if (connect) await setup();
    else console.log("Run the Install launcher again when you are ready to connect your Telegram account.");
  }
  console.log(`Restart ChatGPT Desktop. In Work mode or Codex, open Plugins → ${marketplace}, select Unofficial Telegram Assistant, and click Install. Select it with @ in a local chat.`);
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (!args.length) await install();
    else if (args.length === 1 && args[0] === "--setup") await setup();
    else if (args.length === 1 && args[0] === "--version") console.log(desktopVersion);
    else if (args.length === 1 && args[0] === "--help") {
      console.log("Run the Install launcher to register the plugin. Use --setup to connect another account or --version to print the release version.");
    } else throw new Error("Unknown installer option. Use --help.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not install Unofficial Telegram Assistant.");
    process.exitCode = 1;
  }
}
