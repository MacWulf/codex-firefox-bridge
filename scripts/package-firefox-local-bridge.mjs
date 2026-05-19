import fs from "node:fs";
import path from "node:path";
import {
  assertPathExists,
  assertZipNoBlockedEntries,
  assertZipNoSecrets,
  copyStableArtifact,
  createZipFromDirectory,
  readPackageMeta,
  releaseDir,
  releaseTimestamp,
  root,
  stageDirectory,
} from "./firefox-release-lib.mjs";

const meta = readPackageMeta();
const required = [
  ["bridge CLI", path.join(root, "dist", "bridge", "cli.js")],
  ["native host runtime", path.join(root, "dist", "native-host", "bin.js")],
  ["native host installer", path.join(root, "dist", "installer", "cli.js")],
];
for (const [label, filePath] of required) {
  assertPathExists(filePath, label);
}

const packageName = "codex-firefox-local-bridge";
const stagingRoot = stageDirectory(path.join(releaseDir, "staging", packageName));
const copies = [
  ["dist/bridge", "bridge"],
  ["dist/native-host", "native-host"],
  ["dist/installer", "installer"],
  ["dist/app-server-bridge", "app-server-bridge"],
  ["dist/bridge-diagnostics", "bridge-diagnostics"],
  ["dist/bridge-secrets", "bridge-secrets"],
  ["dist/extension", "extension"],
];
for (const [sourceRelative, targetRelative] of copies) {
  const source = path.join(root, sourceRelative);
  const target = path.join(stagingRoot, targetRelative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
}

fs.writeFileSync(
  path.join(stagingRoot, "package.json"),
  `${JSON.stringify(
    {
      name: packageName,
      version: meta.version,
      private: true,
      type: "module",
      bin: {
        "codex-firefox-bridge": "bridge/cli.js",
        "codex-firefox-native-host-install": "installer/cli.js",
      },
      scripts: {
        install: "node installer/cli.js",
      },
    },
    null,
    2,
  )}\n`,
);

fs.writeFileSync(
  path.join(stagingRoot, "INSTALL.md"),
  `# Codex Firefox local bridge

This package contains only the local native-messaging bridge needed by the Firefox extension.

## Install

1. Install Codex CLI separately.
2. Run:

\`\`\`powershell
node installer/cli.js --gecko-id=codex-firefox@example.local --host-source-dir=native-host --bridge-entry=bridge/cli.js --bridge-runtime-source-dir=.
\`\`\`

Native host name: \`com.openai.codexextension.firefox\`.

Windows manifests are registered below Mozilla NativeMessagingHosts under HKCU by default.
Use HKLM only for machine-wide managed installs.

## Release note

Unsigned extension zips are for AMO upload or temporary development install only.
Firefox users need an AMO-signed extension build for normal release/beta distribution.
No OpenAI API key, bearer token, cookie, or native host secret is copied into this artifact.
`,
);

const versioned = path.join(releaseDir, `${packageName}-${meta.version}-${releaseTimestamp()}.zip`);
await createZipFromDirectory(stagingRoot, versioned, packageName);
await assertZipNoBlockedEntries(versioned);
await assertZipNoSecrets(versioned);
const stable = copyStableArtifact(versioned, `${packageName}.zip`);

console.log(JSON.stringify({ artifact: versioned, stable }, null, 2));
