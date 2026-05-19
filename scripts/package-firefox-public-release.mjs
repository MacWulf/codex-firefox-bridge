import path from "node:path";
import {
  assertZipNoBlockedEntries,
  assertZipNoSecrets,
  copyStableArtifact,
  createZipFromDirectory,
  publicSourceBlockedPatterns,
  readPackageMeta,
  releaseDir,
  releaseTimestamp,
  stagePublicSource,
} from "./firefox-release-lib.mjs";

const meta = readPackageMeta();
const packageName = "codex-firefox-public-source";
const stagingRoot = path.join(releaseDir, "staging", packageName);
const files = stagePublicSource(stagingRoot);

const versioned = path.join(releaseDir, `${packageName}-${meta.version}-${releaseTimestamp()}.zip`);
await createZipFromDirectory(stagingRoot, versioned, packageName);
await assertZipNoBlockedEntries(versioned, publicSourceBlockedPatterns);
await assertZipNoSecrets(versioned);
const stable = copyStableArtifact(versioned, `${packageName}.zip`);

console.log(JSON.stringify({ artifact: versioned, stable, files: files.length }, null, 2));
