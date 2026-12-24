// Path: scripts/semantic-normalization-spike/sin-rda/cli.ts
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { open, unlink } from "node:fs/promises";
import { maxBytes, privateDirectory, pruneEvidence, publishEvidence, readEvidence } from "../../../lib/experimental/sinRda/spool";
import { admissibleSinInput, attemptRefSchema, developerObservation, evaluateCapture, parseCapture } from "./process";

const run = "run.y9EDBk.bRTZhA";
const custodyRoot = () => join(homedir(), ".local/state/begaia/sin-rda/lab-06/custody", run);
const deadline = Date.parse("2026-12-31T00:00:00-03:00");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const admission = z.strictObject({
  version: z.literal("sin-rda-custody-v1"), authority: z.literal("repo_guardian"),
  authorization: z.literal("AGPT–AH"), purpose: z.literal("SIN-RDA-DEVELOPER-EVIDENCE-01"),
  run: z.literal(run), captureKey: digest, attemptRef: attemptRefSchema,
  expiresAt: z.iso.datetime({ offset: true }), operationalAuthorization: z.literal(false),
  captureSha256: digest, observationsSha256: digest,
  reviewSha256: digest.optional(),
  sin: z.strictObject({ inputSha256: digest, originalSha256: digest, accreditationSha256: digest }).optional(),
});

function checkDeadline(expiresAt: number) {
  if (!Number.isFinite(expiresAt) || expiresAt > deadline || Date.now() >= expiresAt) {
    throw new Error("Invalid or expired custody authorization");
  }
}

// Guardian supplies byte digests out of band. Age is governed only by the custody grant.
async function readPreserved(file: string, expected: string, expiresAt: number) {
  checkDeadline(expiresAt);
  if (!constants.O_NOATIME) throw new Error("Read without timestamp changes unavailable");
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK | constants.O_NOATIME);
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() ||
        (info.mode & 0o777) !== 0o600 || info.size > maxBytes) throw new Error("Invalid custody file");
    const bytes = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size || createHash("sha256").update(bytes.subarray(0, bytesRead)).digest("hex") !== expected) {
      throw new Error("Custody fingerprint mismatch");
    }
    const data: unknown = JSON.parse(bytes.toString("utf8", 0, bytesRead));
    return { data, sha256: expected, mtimeNs: (await fd.stat({ bigint: true })).mtimeNs.toString() };
  } finally {
    await fd.close();
  }
}

function inCustody(directory: string) {
  const root = custodyRoot();
  return directory === root || directory.startsWith(root + sep);
}

async function observeCustody(path: string, key: string, args: string[]) {
  const [attemptFlag, attempt, authorizationFlag, manifest, pinFlag, pin, outputFlag, output] = args;
  if (args.length !== 8 || attemptFlag !== "--attempt" || authorizationFlag !== "--authorization" ||
      pinFlag !== "--guardian-sha256" || outputFlag !== "--output" || !digest.safeParse(pin).success ||
      !attemptRefSchema.safeParse(attempt).success || !digest.safeParse(key).success ||
      resolve(path) !== custodyRoot() || !manifest || !output) throw new Error("Invalid custody arguments");
  checkDeadline(deadline);
  const directory = await privateDirectory(path);
  const destination = await privateDirectory(output);
  if (inCustody(destination) || inCustody(await privateDirectory(dirname(manifest)))) {
    throw new Error("Separate private destination and authorization required");
  }
  const grant = admission.parse((await readPreserved(manifest, pin, deadline)).data);
  const expiresAt = Date.parse(grant.expiresAt);
  checkDeadline(expiresAt);
  if (grant.captureKey !== key || grant.attemptRef !== attempt) throw new Error("Unauthorized attempt");
  const stem = `${key}.${attempt}`;
  const files: Record<string, { sha256: string; mtimeNs: string }> = {};
  const read = async (role: string, sha256: string, root = directory) => {
    const name = `${stem}.${role}.json`;
    const { data, ...source } = await readPreserved(join(root, name), sha256, expiresAt);
    files[name] = source;
    return data;
  };
  const capture = parseCapture(await read("capture", grant.captureSha256));
  if (capture.key !== key || capture.lifecycle?.attemptRef !== attempt) throw new Error("Capture mismatch");
  const observations = await read("observations", grant.observationsSha256);
  const original = grant.sin && await read("original", grant.sin.originalSha256);
  const accreditation = grant.sin && {
    evidence: await read("original-accreditation", grant.sin.accreditationSha256),
    exportedInput: await read("input", grant.sin.inputSha256),
    guardianSha256: grant.sin.accreditationSha256,
  };
  const review = grant.reviewSha256 ? {
    evidence: await read("review", grant.reviewSha256, dirname(manifest)),
    guardianSha256: grant.reviewSha256,
  } : undefined;
  // The inventory digest was consumed by readPreserved. Custody supplies no causal pin.
  const view = developerObservation(capture, original, observations, undefined, accreditation, review);
  if (view.conservation.observations !== "observed" || view.contradictoryProvenance ||
      (grant.sin && view.semantic.original !== "accredited")) {
    throw new Error("Contradictory custody accreditation");
  }
  checkDeadline(expiresAt);
  await publishEvidence(destination, `${stem}.developer.json`, {
    ...view, custody: { run, guardianSha256: pin, expiresAt: grant.expiresAt, files },
  });
}

export async function runPilotCommand([command, path, key, ...extras]: string[]) {
  if (command === "developer") return observeCustody(path, key, extras);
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
  if (inCustody(directory)) throw new Error("Custody requires explicit authorization");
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
