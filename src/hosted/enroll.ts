import { accountDirectory, checkAccountsRoot } from "./accounts.ts";
import { setup } from "../setup.ts";

const root = process.env.TELEGRAM_ACCOUNTS_DIR;
const issuer = process.env.OAUTH_ISSUER;
const [subject] = process.argv.slice(2);

try {
  if (!root || !issuer || !subject?.trim() || process.argv.length !== 3) {
    throw new Error("Set TELEGRAM_ACCOUNTS_DIR and OAUTH_ISSUER, then run bun run hosted:enroll '<verified OAuth subject>'.");
  }
  const directory = accountDirectory(root, issuer, subject);
  checkAccountsRoot(root);
  process.stderr.write(`Linking a Telegram account to the workspace identity ${JSON.stringify(subject)} at ${issuer}.\n`);
  await setup(directory);
} catch (error) {
  process.stderr.write((error instanceof Error && error.name !== "AbortError" ? error.message : "Enrollment cancelled.") + "\n");
  process.exitCode = 1;
}
