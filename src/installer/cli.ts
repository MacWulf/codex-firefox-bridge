import { resolve } from "node:path";

import { installFirefoxNativeHost } from "./install.js";

const args = new Map(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith("--"))
    .map((arg) => {
      const [key, ...valueParts] = arg.slice(2).split("=");
      return [key, valueParts.join("=") || "true"];
    }),
);

const geckoId = args.get("gecko-id");
if (!geckoId) {
  console.error(
    "Usage: node dist/installer/cli.js --gecko-id=codex-firefox@example.local [--dry-run=true] [--manifest-dir=/path]",
  );
  process.exit(1);
}

const result = await installFirefoxNativeHost({
  geckoId,
  dryRun: args.get("dry-run") === "true",
  hostSourceDir: resolve(args.get("host-source-dir") ?? "dist/native-host"),
  bridgeEntryPath: resolve(args.get("bridge-entry") ?? "dist/bridge/cli.js"),
  bridgeRuntimeSourceDir: args.get("bridge-runtime-source-dir"),
  appSupportDir: args.get("app-support-dir"),
  manifestDir: args.get("manifest-dir"),
  nodeExecutablePath: args.get("node-executable"),
});

console.log(JSON.stringify(result, null, 2));
