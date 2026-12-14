// Added 2026-12-04, GPL-2.0. Dependency-free deterministic ZIP/XPI builder.
import { readFileSync, readdirSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const result = spawnSync(process.execPath, ["scripts/check.mjs"], { cwd: root, stdio: "inherit" });
if (result.status !== 0) process.exit(result.status || 1);
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
const runtime = ["manifest.json", "background.js", "options.html", "options.js", "import.html", "import.js", "messageLinks.html", "messageLinks.js", "LICENSE", "NOTICE.txt", "ATTRIBUTIONS.md", "PRIVACY.md", "README.md", "CHANGELOG.md",
  ...["odooClient.js", "odooAddress.js", "crmConfig.js", "thunderbirdMail.js", "opportunityImport.js", "requestScheduler.js", "recordTargets.js", "recordSearch.js", "importReviewState.js", "messageLinks.js", "messageIndicators.js"].map(f => `lib/${f}`),
  ...readdirSync(resolve(root, "icons")).filter(f => /^odooify-(16|32|48|96|128)\.png$/.test(f)).map(f => `icons/${f}`)];
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const locals = [], central = [];
  let offset = 0;
  for (const path of files.sort()) {
    const name = Buffer.from(path.replaceAll("\\", "/"));
    const data = readFileSync(resolve(root, path));
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8);
    entry.writeUInt16LE(0x21, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, name, data); central.push(entry, name); offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
// Only project source belongs in the public source archive. In particular,
// browser profiles and arbitrary local files must not enter it accidentally.
const sourceRoots = new Set([".github", "addons.thunderbird.net", "artwork", "icons", "images", "lib", "scripts", "test"]);
const sourceRootFiles = new Set([
  ".gitattributes", ".gitignore", ".prettierrc", "LICENSE", "NOTICE.txt", "ATTRIBUTIONS.md", "PRIVACY.md", "PUBLISHING.md",
  "README.md", "README.upstream.md", "CHANGELOG.md", "Makefile", "package.json", "web-ext-config.cjs", "thunderbird2odoo.svg",
  "manifest.json", "background.js", "options.html", "options.js", "import.html", "import.js", "messageLinks.html", "messageLinks.js",
  "dialog.html", "dialog.js", "displayScript.js",
]);
const excludedNames = new Set([".git", ".aws", ".codex", ".agents", ".vscode", ".idea", ".cache", "node_modules", "dist", "coverage", "__pycache__", ".ds_store", "thumbs.db"]);
function excludedSourceName(name) {
  return excludedNames.has(name.toLowerCase()) || /^\.env(?:\.|$)/i.test(name) || /\.(?:pem|key|p12|pfx|log|swp|swo|kate-swp)$/i.test(name) || name.endsWith("~");
}
function sourceFiles(dir = "") {
  return readdirSync(resolve(root, dir)).filter(name => !excludedSourceName(name)).flatMap(name => {
    if (!dir && !sourceRoots.has(name) && !sourceRootFiles.has(name)) return [];
    const path = dir ? `${dir}/${name}` : name;
    const info = lstatSync(resolve(root, path));
    if (info.isSymbolicLink()) return [];
    return info.isDirectory() ? sourceFiles(path) : info.isFile() ? [path] : [];
  });
}
mkdirSync(resolve(root, "dist"), { recursive: true });
const hashes = [];
for (const [name, files] of [[`odooify-${manifest.version}.xpi`, runtime], [`odooify-${manifest.version}-source.zip`, sourceFiles()]]) {
  const data = zip(files);
  writeFileSync(resolve(root, "dist", name), data);
  hashes.push(`${createHash("sha256").update(data).digest("hex")}  ${name}`);
  process.stdout.write(`Built dist/${name} (${data.length} bytes)\n`);
}
writeFileSync(resolve(root, "dist", "SHA256SUMS.txt"), hashes.join("\n") + "\n");
