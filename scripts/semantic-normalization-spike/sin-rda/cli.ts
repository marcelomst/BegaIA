// Path: scripts/semantic-normalization-spike/sin-rda/cli.ts
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { open, unlink } from "node:fs/promises";
import { privateDirectory, pruneEvidence, publishEvidence, readEvidence } from "../../../lib/experimental/sinRda/spool";
import { admissibleSinInput, attemptRefSchema, evaluateCapture, parseCapture } from "./process";

export async function runPilotCommand([command, path, key, ...extras]: string[]) {
  const attemptMode = extras[0] === "--attempt";
  const attempt = attemptMode ? extras[1] : undefined;
  const originalPinFlag = attemptMode && command === "evaluate" && extras.at(-2) === "--original-guardian-sha256";
  const originalGuardianSha256 = originalPinFlag ? extras.at(-1) : undefined;
  const rest = attemptMode ? extras.slice(2, originalPinFlag ? -2 : undefined) : extras;
  const [observations, pinFlag, guardianSha256] = rest;
  const stem = attempt ? `${key}.${attempt}` : key;
  if (!path || !["export-input", "evaluate", "prune"].includes(command) ||
      (command === "prune" ? key !== undefined || extras.length > 0 : !key || !/^[a-f0-9]{64}$/.test(key)) ||
      (attemptMode && !attemptRefSchema.safeParse(attempt).success) ||
      (originalPinFlag && !/^[a-f0-9]{64}$/.test(originalGuardianSha256 ?? "")) ||
      (command !== "evaluate" && rest.length > 0) ||
      (observations !== undefined && (!/^[\w-][\w.-]*$/.test(observations) ||
        (attemptMode && observations !== `${stem}.observations.json`))) ||
      (rest.length > 1 && (!attemptMode || rest.length !== 3 || pinFlag !== "--guardian-sha256" ||
        !/^[a-f0-9]{64}$/.test(guardianSha256)))) {
    throw new Error("Usage: cli.ts prune <directory> | cli.ts <export-input|evaluate> <directory> <capture-key> [--attempt <uuid>] [<observations-file> [--guardian-sha256 <digest>]] [--original-guardian-sha256 <digest>]");
  }
  const directory = await privateDirectory(path);
  const lockPath = join(directory, ".sin-rda-consumer.lock");
  const lock = await open(lockPath, "wx", 0o600);
  try {
    await pruneEvidence(directory);
    if (command === "prune") return;
    const capture = parseCapture(await readEvidence(join(directory, `${stem}.capture.json`)));
    if (capture.key !== key || capture.lifecycle?.attemptRef !== attempt) throw new Error("Capture key or attempt mismatch");
    if (command === "export-input") {
      const input = admissibleSinInput(capture);
      if (!input) throw new Error("Inadmissible SIN input");
      await publishEvidence(directory, `${stem}.input.json`, input);
      return;
    }
    const original = await readEvidence(join(directory, `${stem}.original.json`)).catch(() => undefined);
    const originalAccreditation = originalGuardianSha256 && original !== undefined ? {
      guardianSha256: originalGuardianSha256,
      evidence: await readEvidence(join(directory, `${stem}.original-accreditation.json`)).catch(() => undefined),
      exportedInput: await readEvidence(join(directory, `${stem}.input.json`)).catch(() => undefined),
    } : undefined;
    const persisted = observations === undefined ? undefined : await readEvidence(join(directory, observations));
    await publishEvidence(directory, `${stem}.report.json`,
      evaluateCapture(capture, original, persisted, guardianSha256, originalAccreditation));
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPilotCommand(process.argv.slice(2)).catch(() => {
    process.stderr.write("SIN–RDA: operation failed or artifact already exists. Check arguments, permissions and capture key.\n");
    process.exitCode = 1;
  });
}
