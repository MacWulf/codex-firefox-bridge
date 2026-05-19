import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const releaseDir = path.join(root, "output", "firefox-release");
export const archiveDate = new Date().toISOString().replace(/[:.]/g, "-");

export const blockedArchivePatterns = [
  /^\.git\//,
  /^\.analysis\//,
  /^\.codex\//,
  /^node_modules\//,
  /^output\//,
  /^web-ext-artifacts\//,
  /^\.playwright-cli\//,
  /^\.tmp\//,
  /(^|\/)\.env($|\.)/,
  /(^|\/)(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|known_hosts)$/,
  /\.(?:pem|key|p12|pfx|crt|cer)$/i,
  /\.(?:log|tmp|bak|swp)$/i,
  /\.map$/i,
];

export const publicSourceBlockedPatterns = [
  ...blockedArchivePatterns,
  /^dist\//,
  /^extension-dist\//,
  /^AGENTS\.md$/i,
  /^CLAUDE\.md$/i,
  /^CODEX\.md$/i,
  /^GEMINI\.md$/i,
  /^MEMORY\.md$/i,
];

export const secretPatterns = [
  /sk-[A-Za-z0-9_-]{20,}/,
  /-----BEGIN (?:RSA |DSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /ghp_[A-Za-z0-9]{30,}/,
  /xox[baprs]-[A-Za-z0-9-]{20,}/,
];

export const binaryExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".zip",
  ".woff",
  ".woff2",
]);

export function readPackageMeta() {
  return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
}

export function releaseTimestamp() {
  return archiveDate;
}

export function assertPathExists(filePath, label = filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing ${label}: ${filePath}`);
  }
}

export function resetReleaseDir() {
  fs.rmSync(releaseDir, { recursive: true, force: true });
  fs.mkdirSync(releaseDir, { recursive: true });
}

export function normalizePath(filePath) {
  return filePath.split(path.sep).join("/");
}

export function listFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return listFiles(full);
    }
    return [full];
  });
}

export async function createZipFromDirectory(sourceDir, zipPath, archiveRoot = "") {
  const zip = new JSZip();
  for (const filePath of listFiles(sourceDir)) {
    const relative = normalizePath(path.relative(sourceDir, filePath));
    const archivePath = archiveRoot ? `${archiveRoot}/${relative}` : relative;
    zip.file(archivePath, fs.readFileSync(filePath), { date: new Date(0) });
  }
  const content = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
    platform: "UNIX",
  });
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.writeFileSync(zipPath, content);
  return zipPath;
}

export async function readZipListing(zipPath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  return Object.keys(zip.files).sort();
}

export async function assertZipNoBlockedEntries(zipPath, patterns = blockedArchivePatterns) {
  const entries = await readZipListing(zipPath);
  const blocked = entries.filter((entry) => patterns.some((pattern) => pattern.test(entry)));
  if (blocked.length > 0) {
    throw new Error(`Blocked entries in ${zipPath}: ${blocked.join(", ")}`);
  }
  return entries;
}

export async function assertZipNoSecrets(zipPath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const leaks = [];
  for (const [entry, file] of Object.entries(zip.files)) {
    if (file.dir || binaryExtensions.has(path.extname(entry).toLowerCase())) {
      continue;
    }
    const text = await file.async("string");
    if (secretPatterns.some((pattern) => pattern.test(text))) {
      leaks.push(entry);
    }
  }
  if (leaks.length > 0) {
    throw new Error(`Potential secrets in ${zipPath}: ${leaks.join(", ")}`);
  }
}

export function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function writeChecksums(files, targetPath = path.join(releaseDir, "checksums.sha256")) {
  const lines = files
    .map((filePath) => `${sha256File(filePath)}  ${path.basename(filePath)}`)
    .sort();
  fs.writeFileSync(targetPath, `${lines.join("\n")}\n`);
  return targetPath;
}

export function copyStableArtifact(sourcePath, stableName) {
  const target = path.join(releaseDir, stableName);
  fs.copyFileSync(sourcePath, target);
  return target;
}

export function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
  return filePath;
}

export function stageDirectory(targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

export function listSourceFiles() {
  try {
    const output = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return output.split(/\r?\n/).filter(Boolean);
  } catch {
    return listFiles(root).map((filePath) => normalizePath(path.relative(root, filePath)));
  }
}

export function stagePublicSource(targetDir) {
  stageDirectory(targetDir);
  const files = listSourceFiles().filter(
    (relativePath) => !publicSourceBlockedPatterns.some((pattern) => pattern.test(relativePath)),
  );
  for (const relativePath of files) {
    const source = path.join(root, relativePath);
    if (!fs.existsSync(source) || fs.statSync(source).isDirectory()) {
      continue;
    }
    const target = path.join(targetDir, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
  return files;
}
