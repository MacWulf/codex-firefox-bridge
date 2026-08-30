import assert from "node:assert/strict";
import { access, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { mkdtemp } from "node:fs/promises";

import { installFirefoxNativeHost } from "./install.js";

test("macOS install creates an executable native host Waterfox can discover", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "codex-firefox-mac-test-"));
  context.after(() => rm(root, { recursive: true, force: true }));

  const runtimeSource = join(root, "built");
  const hostSource = join(runtimeSource, "native-host");
  const bridgeEntry = join(runtimeSource, "bridge", "cli.js");
  await mkdir(hostSource, { recursive: true });
  await mkdir(join(runtimeSource, "bridge"), { recursive: true });
  await mkdir(join(runtimeSource, "app-server-bridge"), { recursive: true });
  await writeFile(join(hostSource, "bin.js"), "// host\n");
  await writeFile(bridgeEntry, "// bridge\n");

  const manifestDir = join(root, "Mozilla", "NativeMessagingHosts");
  const result = await installFirefoxNativeHost({
    geckoId: "codex-firefox@example.local",
    hostSourceDir: hostSource,
    bridgeEntryPath: bridgeEntry,
    appSupportDir: join(root, "CodexFirefox"),
    manifestDir,
    nodeExecutablePath: "/opt/example/node",
    platformName: "darwin",
  });

  assert.equal(result.platform, "darwin");
  assert.equal(result.registryKey, undefined);
  assert.deepEqual(result.registryViews, []);
  assert.equal(result.manifestPath, join(manifestDir, `${result.hostName}.json`));
  await access(result.installedBridgeEntryPath);

  const launcherMode = (await stat(result.launcherPath)).mode & 0o777;
  assert.equal(launcherMode, 0o755);
  const launcher = await readFile(result.launcherPath, "utf8");
  assert.match(launcher, /^#!\/bin\/sh\n/u);
  assert.match(launcher, /BRIDGE_ENTRY=/u);
  assert.match(launcher, /CODEX_FIREFOX_DIAGNOSTICS_DIR=/u);
  assert.match(launcher, /'\/opt\/example\/node'/u);

  const manifest = JSON.parse(await readFile(result.manifestPath, "utf8"));
  assert.equal(manifest.path, result.launcherPath);
  assert.deepEqual(manifest.allowed_extensions, ["codex-firefox@example.local"]);
});
