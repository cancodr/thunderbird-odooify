// Added 2026-12-04, GPL-2.0. Portable checks for the Elkor fork.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["background.js", "options.js", "import.js", "messageLinks.js", ...readdirSync(resolve(root, "lib")).filter(f => f.endsWith(".js")).map(f => `lib/${f}`)];
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) { process.stderr.write(result.stderr); process.exit(result.status || 1); }
}
const tests = readdirSync(resolve(root, "test")).filter(f => f.endsWith(".test.js")).map(f => `test/${f}`);
const result = spawnSync(process.execPath, ["--test", ...tests], { cwd: root, stdio: "inherit" });
process.exit(result.status ?? 1);
