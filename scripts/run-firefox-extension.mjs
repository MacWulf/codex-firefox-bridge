import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webExtBin = path.join(root, "node_modules", "web-ext", "bin", "web-ext.js");

const args = ["run", "--source-dir", "extension-dist"];

if (process.env.CFI_FIREFOX_BIN || process.env.FIREFOX_BIN) {
  args.push("--firefox", process.env.CFI_FIREFOX_BIN || process.env.FIREFOX_BIN);
}

if (process.env.CFI_FIREFOX_PROFILE) {
  args.push("--firefox-profile", process.env.CFI_FIREFOX_PROFILE);
}

args.push(...process.argv.slice(2));
const child = spawn(process.execPath, [webExtBin, ...args], {
  cwd: root,
  stdio: "inherit",
  shell: false,
  windowsHide: false,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
