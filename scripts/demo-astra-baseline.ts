// Path: /scripts/demo-astra-baseline.ts

import { pathToFileURL } from "node:url";
import {
  applyBaseline,
  assertTargetIdentity,
  BaselineContractError,
  buildRecoveryPlan,
  computeTargetFingerprint,
  planBaseline,
  verifyBaseline,
} from "@/lib/demoAstraBaseline/contract";
import type { TargetIdentityInput } from "@/lib/demoAstraBaseline/contract";

type Command = "fingerprint" | "plan" | "verify" | "verify-active" | "apply" | "recovery";

type CliArgs = Readonly<{
  command: Command;
  endpoint: string;
  keyspace: string;
  expectedFingerprint: string;
  confirmation: string;
  recoveryConfirmation: string;
}>;

const options = new Set(["endpoint", "keyspace", "expected-target-fingerprint", "confirm", "confirm-recovery"]);

export function parseDemoAstraBaselineArgs(argv: string[]): CliArgs {
  const values = argv.slice(2);
  const first = values[0] ?? "plan";
  const rawCommand = first.startsWith("--") ? "plan" : first;
  if (!["fingerprint", "plan", "verify", "verify-active", "apply", "recovery"].includes(rawCommand)) {
    throw new BaselineContractError("CLI_COMMAND_INVALID");
  }
  const parsed = new Map<string, string>();
  for (let i = first.startsWith("--") ? 0 : 1; i < values.length; i++) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(values[i]);
    if (!match || !options.has(match[1])) throw new BaselineContractError("CLI_OPTION_INVALID");
    const [, name, inline] = match;
    if (parsed.has(name)) throw new BaselineContractError("CLI_OPTION_DUPLICATE");
    const value = (inline ?? values[++i])?.trim();
    if (!value || value.startsWith("-")) throw new BaselineContractError("CLI_OPTION_AMBIGUOUS");
    parsed.set(name, value);
  }
  const readOption = (name: string) => parsed.get(name) ?? "";
  return {
    command: rawCommand as Command,
    endpoint: readOption("endpoint"),
    keyspace: readOption("keyspace"),
    expectedFingerprint: readOption("expected-target-fingerprint"),
    confirmation: readOption("confirm"),
    recoveryConfirmation: readOption("confirm-recovery"),
  };
}

function toTarget(args: CliArgs): TargetIdentityInput {
  return {
    endpoint: args.endpoint,
    keyspace: args.keyspace,
    expectedFingerprint: args.expectedFingerprint,
  };
}

function printSanitized(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function formatSanitizedCliFailure(error: unknown): string {
  const code = error instanceof BaselineContractError && /^[A-Z][A-Z0-9_]{1,80}$/.test(error.code) ? error.code : "UNEXPECTED_FAILURE";
  return JSON.stringify({ ok: false, code });
}

export async function runDemoAstraBaselineCli(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const args = parseDemoAstraBaselineArgs(argv);
  if (args.command === "fingerprint") {
    printSanitized({
      mode: "fingerprint",
      writes: false,
      fingerprint: computeTargetFingerprint(args.endpoint, args.keyspace),
    });
    return;
  }

  if (args.command === "recovery") {
    printSanitized(buildRecoveryPlan(toTarget(args)));
    return;
  }

  const target = assertTargetIdentity(toTarget(args));
  const token = String(env.BEGASIST_DEMO_ASTRA_APPLICATION_TOKEN ?? "").trim();
  if (!token) throw new BaselineContractError("DEMO_ASTRA_TOKEN_REQUIRED");
  const { AstraDataApiBaselineAdapter } = await import("@/lib/demoAstraBaseline/astraAdapter");
  const adapter = new AstraDataApiBaselineAdapter({
    endpoint: target.endpoint,
    keyspace: target.keyspace,
    token,
  });

  try {
    if (args.command === "plan") {
      printSanitized(await planBaseline(toTarget(args), adapter));
      return;
    }
    if (args.command === "verify" || args.command === "verify-active") {
      printSanitized(await verifyBaseline(toTarget(args), adapter, args.command === "verify-active" ? "active" : "frozen"));
      return;
    }
    printSanitized(await applyBaseline({ ...toTarget(args), confirmation: args.confirmation, recoveryConfirmation: args.recoveryConfirmation }, adapter));
  } finally {
    await adapter.close();
  }
}

async function main(): Promise<void> {
  try {
    await runDemoAstraBaselineCli(process.argv);
  } catch (error) {
    process.stderr.write(`${formatSanitizedCliFailure(error)}\n`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) void main();
