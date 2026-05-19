import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { createFirefoxExtensionManifest, serializeFirefoxExtensionManifest } from "./manifest.js";

const root = resolve(import.meta.dirname, "..", "..");
const outDir = resolve(root, "extension-dist");

await rm(outDir, { recursive: true, force: true });
await mkdir(resolve(outDir, "images"), { recursive: true });
await writeFile(resolve(outDir, "manifest.json"), serializeFirefoxExtensionManifest(createPackagedManifest()));
await writeFile(resolve(outDir, "popup.html"), popupHtml());
await writeFile(resolve(outDir, "popup.css"), popupCss());
await cp(resolve(root, "dist", "firefox-extension"), resolve(outDir, "firefox-extension"), { recursive: true });
await writeFile(
  resolve(outDir, "firefox-extension", "content.js"),
  stripContentScriptModuleSyntax(await readFile(resolve(outDir, "firefox-extension", "content.js"), "utf8")),
);
await writeFile(resolve(outDir, "firefox-extension", "background-loader.js"), 'import("./background.js");\n');
await mkdir(resolve(outDir, "extension"), { recursive: true });
await cp(resolve(root, "dist", "extension", "contracts.js"), resolve(outDir, "extension", "contracts.js"));
await cp(resolve(root, "dist", "extension", "popup-view.js"), resolve(outDir, "extension", "popup-view.js"));
await cp(resolve(root, "dist", "context-surfaces"), resolve(outDir, "context-surfaces"), { recursive: true });
await cp(resolve(root, "dist", "permission-gate"), resolve(outDir, "permission-gate"), { recursive: true });
await cp(resolve(root, "dist", "browser-control"), resolve(outDir, "browser-control"), { recursive: true });
await cp(resolve(root, "dist", "browser-actions"), resolve(outDir, "browser-actions"), { recursive: true });
await cp(resolve(root, "dist", "remote-debug"), resolve(outDir, "remote-debug"), { recursive: true });
await cp(resolve(root, "dist", "session-grouping"), resolve(outDir, "session-grouping"), { recursive: true });
await cp(resolve(root, "assets", "images", "cursor-chat.png"), resolve(outDir, "images", "cursor-chat.png"));

function createPackagedManifest() {
  const manifest = createFirefoxExtensionManifest();
  manifest.background.service_worker = "firefox-extension/background.js";
  manifest.background.scripts = ["firefox-extension/background-loader.js"];
  return manifest;
}

function popupHtml(): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    "  <title>Codex Browser Bridge</title>",
    '  <link rel="stylesheet" href="popup.css">',
    "</head>",
    "<body>",
    '  <main id="app" aria-live="polite"></main>',
    '  <script type="module" src="firefox-extension/popup.js"></script>',
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function popupCss(): string {
  return [
    ":root{color:#172016;background:#f3efe3;font:14px/1.4 ui-sans-serif,system-ui,sans-serif}",
    "body{margin:0;min-width:340px}",
    ".status-card{padding:18px;border-top:5px solid #a07b32;background:linear-gradient(135deg,#fbf4dc,#e8efe0)}",
    ".status-card.good{border-color:#227a43}",
    ".status-card.bad{border-color:#a33a2b}",
    ".status-card.work{border-color:#356f9f}",
    ".status-card.warn{border-color:#a06a25}",
    ".eyebrow{margin:0 0 8px;text-transform:uppercase;letter-spacing:.12em;font-size:11px;color:#5a654d}",
    "h1{margin:0 0 8px;font-size:18px}",
    "h2{margin:0 0 8px;font-size:15px}",
    "p{margin:0 0 14px}",
    ".permission,.snapshot,.hands-off,.auth{border-top-width:1px}",
    ".snapshot-preview{margin-top:8px;border:1px solid rgba(23,32,22,.18);border-radius:12px;background:rgba(255,255,255,.58);padding:10px}",
    ".snapshot-title{font-weight:800;margin-bottom:4px}",
    ".snapshot-origin{font-size:12px;color:#4d5b44;margin-bottom:8px}",
    ".snapshot-text{white-space:pre-wrap;max-height:110px;overflow:auto;margin:0 0 8px;font:12px/1.35 ui-monospace,SFMono-Regular,Consolas,monospace;color:#172016}",
    ".snapshot-counts,.snapshot-empty,.snapshot-loading,.snapshot-error,.hands-off-warning{font-size:12px;color:#4d5b44}",
    "button{border:0;border-radius:999px;background:#172016;color:#fff;padding:9px 14px;font-weight:700;cursor:pointer;margin:0 8px 8px 0}",
    "button:disabled{opacity:.55;cursor:wait}",
    "",
  ].join("\n");
}

function stripContentScriptModuleSyntax(source: string): string {
  return source.replace(/\nexport\s*\{\};\s*$/u, "\n");
}
