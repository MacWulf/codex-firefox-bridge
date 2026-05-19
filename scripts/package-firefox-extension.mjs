import path from "node:path";
import {
  assertPathExists,
  assertZipNoBlockedEntries,
  assertZipNoSecrets,
  copyStableArtifact,
  createZipFromDirectory,
  readPackageMeta,
  readZipListing,
  releaseDir,
  root,
} from "./firefox-release-lib.mjs";

const meta = readPackageMeta();
const sourceDir = path.join(root, "extension-dist");
assertPathExists(path.join(sourceDir, "manifest.json"), "built Firefox extension manifest");

const versioned = path.join(releaseDir, `codex-firefox-${meta.version}-extension.zip`);
await createZipFromDirectory(sourceDir, versioned);
await assertZipNoBlockedEntries(versioned);
await assertZipNoSecrets(versioned);
const stable = copyStableArtifact(versioned, "codex-firefox-extension.zip");

console.log(JSON.stringify({ artifact: versioned, stable, entries: await readZipListing(versioned) }, null, 2));
