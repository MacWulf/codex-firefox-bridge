import { spawnSync } from "node:child_process";

export const WINDOWS_REGISTRY_VIEWS = ["/reg:32", "/reg:64"] as const;
export type WindowsRegistryView = (typeof WINDOWS_REGISTRY_VIEWS)[number];

export type RegistryCommandResult = {
  status: number | null;
  stderr?: string | Buffer | null;
  stdout?: string | Buffer | null;
};

export type RegistryCommandRunner = (command: string, args: string[]) => RegistryCommandResult;

export type RegistryWritePlan = {
  command: "reg";
  args: string[];
  registryKey: string;
  manifestPath: string;
  view: WindowsRegistryView;
};

export function createFirefoxRegistryWritePlans(registryKey: string, manifestPath: string): RegistryWritePlan[] {
  if (registryKey.includes("\\Google\\")) {
    throw new Error(`Firefox registry key must not target Google Chrome root: ${registryKey}`);
  }
  if (!registryKey.includes("\\Mozilla\\NativeMessagingHosts\\")) {
    throw new Error(`Firefox registry key must target Mozilla NativeMessagingHosts root: ${registryKey}`);
  }

  return WINDOWS_REGISTRY_VIEWS.map((view) => ({
    command: "reg",
    args: ["add", registryKey, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f", view],
    registryKey,
    manifestPath,
    view,
  }));
}

export function writeFirefoxRegistryEntries(
  registryKey: string,
  manifestPath: string,
  runner: RegistryCommandRunner = defaultRegistryCommandRunner,
): RegistryWritePlan[] {
  const plans = createFirefoxRegistryWritePlans(registryKey, manifestPath);
  for (const plan of plans) {
    const result = runner(plan.command, plan.args);
    if (result.status !== 0) {
      const stderr = stringifyProcessOutput(result.stderr).trim();
      throw new Error(stderr || `Failed to register ${registryKey} ${plan.view}`);
    }
  }

  return plans;
}

function defaultRegistryCommandRunner(command: string, args: string[]): RegistryCommandResult {
  return spawnSync(command, args, { encoding: "utf8" });
}

function stringifyProcessOutput(value: string | Buffer | null | undefined): string {
  if (value == null) {
    return "";
  }
  return Buffer.isBuffer(value) ? value.toString("utf8") : value;
}
