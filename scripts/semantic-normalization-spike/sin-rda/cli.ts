// Path: scripts/semantic-normalization-spike/sin-rda/cli.ts
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { open, unlink } from "node:fs/promises";
import { privateDirectory, pruneEvidence, publishEvidence, readEvidence } from "../../../lib/experimental/sinRda/spool";
import { admissibleSinInput, evaluateCapture, parseCapture } from "./process";

export async function runPilotCommand([command, path, key, ...extras]: string[]) {
  if (extras.length || !path || !["export-input", "evaluate", "prune"].includes(command) ||
      (command === "prune" ? key !== undefined : !key || !/^[a-f0-9]{64}$/.test(key))) {
    throw new Error("Usage: cli.ts prune <directory> | cli.ts <export-input|evaluate> <directory> <capture-key>");
  }
  const directory = await privateDirectory(path);
  const lockPath = join(directory, ".sin-rda-consumer.lock");
  const lock = await open(lockPath, "wx", 0o600);
  try {
    await pruneEvidence(directory);
    if (command === "prune") return;
    const capture = parseCapture(await readEvidence(join(directory, `${key}.capture.json`)));
    if (capture.key !== key) throw new Error("Capture key mismatch");
    if (command === "export-input") {
      const input = admissibleSinInput(capture);
      if (!input) throw new Error("Inadmissible SIN input");
      await publishEvidence(directory, `${key}.input.json`, input);
      return;
    }
    const original = await readEvidence(join(directory, `${key}.original.json`)).catch(() => undefined);
    await publishEvidence(directory, `${key}.report.json`, evaluateCapture(capture, original));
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
