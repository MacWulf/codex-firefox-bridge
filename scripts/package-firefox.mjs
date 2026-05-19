import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  readPackageMeta,
  readZipListing,
  releaseDir,
  resetReleaseDir,
  root,
  sha256File,
  writeChecksums,
  writeJson,
} from "./firefox-release-lib.mjs";

function run(scriptName) {
  execFileSync(process.execPath, [path.join(root, "scripts", scriptName)], {
    cwd: root,
    stdio: "inherit",
  });
}

function artifactByName(name) {
  const filePath = path.join(releaseDir, name);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing release artifact: ${name}`);
  }
  return filePath;
}

const meta = readPackageMeta();
resetReleaseDir();
run("package-firefox-extension.mjs");
run("package-firefox-local-bridge.mjs");
run("package-firefox-public-release.mjs");

const manifest = JSON.parse(fs.readFileSync(path.join(root, "extension-dist", "manifest.json"), "utf8"));
const requiredManifestPermissions = [
  "nativeMessaging",
  "storage",
  "alarms",
  "scripting",
  "tabs",
  "history",
  "downloads",
  "bookmarks",
  "topSites",
  "tabGroups",
];
const excludedChromePermissions = ["debugger", "downloads.ui", "favicon", "notifications", "readingList", "sessions"];
const missingRequiredPermissions = requiredManifestPermissions.filter((permission) => !manifest.permissions.includes(permission));
const presentExcludedPermissions = excludedChromePermissions.filter((permission) => manifest.permissions.includes(permission));
if (missingRequiredPermissions.length > 0 || presentExcludedPermissions.length > 0) {
  throw new Error(
    `Firefox manifest permission audit failed: missing=${missingRequiredPermissions.join(",")}; excluded=${presentExcludedPermissions.join(",")}`,
  );
}

const zipNames = fs.readdirSync(releaseDir).filter((name) => name.endsWith(".zip")).sort();
const zipPaths = zipNames.map((name) => path.join(releaseDir, name));
writeChecksums(zipPaths);

const summary = {
  package: meta.name,
  version: meta.version,
  generatedAt: new Date().toISOString(),
  signing: {
    requiredForFirefoxReleaseBeta: true,
    note: "Submit codex-firefox-extension.zip to AMO signing before release/beta distribution.",
  },
  knownWarnings: ["BACKGROUND_SERVICE_WORKER_IGNORED from Firefox MV3 background.service_worker compatibility fallback"],
  manifestPermissionAudit: {
    ok: true,
    requiredManifestPermissions,
    excludedChromePermissions,
    actualPermissions: manifest.permissions,
    note: "No unsupported Chrome-only or unapproved high-risk permissions are requested.",
  },
  requiredArtifacts: [
    path.basename(artifactByName("codex-firefox-extension.zip")),
    path.basename(artifactByName("codex-firefox-local-bridge.zip")),
    path.basename(artifactByName("codex-firefox-public-source.zip")),
    "checksums.sha256",
  ],
  artifacts: await Promise.all(
    zipPaths.map(async (filePath) => ({
      name: path.basename(filePath),
      sha256: sha256File(filePath),
      entries: await readZipListing(filePath),
    })),
  ),
};
writeJson(path.join(releaseDir, "manifest-summary.json"), summary);
fs.writeFileSync(
  path.join(releaseDir, "README.md"),
  `# Codex Firefox release artifacts

Generated for ${meta.name} ${meta.version}.

- \`codex-firefox-extension.zip\`: Firefox extension package for AMO upload/signing.
- \`codex-firefox-local-bridge.zip\`: native messaging bridge + installer package for local host install.
- \`codex-firefox-public-source.zip\`: sanitized source package for review/support.
- \`checksums.sha256\`: SHA-256 checksums for all zip artifacts.
- \`manifest-summary.json\`: machine-readable artifact inventory and signing notes.

Firefox release/beta distribution requires AMO signing. Unsigned zips are only for AMO upload or temporary development install.
`,
);

console.log(JSON.stringify({ releaseDir, artifacts: summary.requiredArtifacts }, null, 2));
