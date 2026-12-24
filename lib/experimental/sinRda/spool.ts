// Path: lib/experimental/sinRda/spool.ts
import { constants } from "node:fs";
import { link, lstat, open, readdir, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Capture } from "./capture";

export const maxBytes = 128 * 1024;
export const retentionMs = 24 * 60 * 60 * 1000;
const maxCaptures = 32;
let pending = 0;
let writes = Promise.resolve();

export async function privateDirectory(directory: string) {
  if (!isAbsolute(directory) || await realpath(directory) !== resolve(directory)) throw new Error("Invalid evidence directory");
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid?.()) {
    throw new Error("Evidence directory must be owned and mode 0700");
  }
  return resolve(directory);
}

export async function readEvidence(file: string) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o777) !== 0o600 ||
        info.size > maxBytes || Date.now() - info.mtimeMs >= retentionMs) throw new Error("Evidence unavailable");
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxBytes || bytesRead !== info.size) throw new Error("Invalid evidence size");
    return JSON.parse(buffer.toString("utf8", 0, bytesRead)) as unknown;
  } finally {
    await fd.close();
  }
}

export async function publishEvidence(directory: string, name: string, body: unknown) {
  const bytes = JSON.stringify(body);
  if (Buffer.byteLength(bytes) > maxBytes) throw new Error("Evidence exceeds its size limit");
  const temporary = join(directory, `.sin-rda-${randomUUID()}.tmp`);
  const fd = await open(temporary, "wx", 0o600);
  try {
    await fd.writeFile(bytes);
    await fd.close();
    await link(temporary, join(directory, name));
  } finally {
    await fd.close();
    await unlink(temporary);
  }
}

export async function pruneEvidence(directory: string) {
  const names = (await readdir(directory)).filter(name =>
    /^[a-f0-9]{64}(?:\.[a-f0-9-]{36})?\.(capture|report|input|original)\.json$/.test(name) ||
    /^\.sin-rda-[a-f0-9-]{36}\.tmp$/.test(name));
  let captures = 0;
  for (const name of names) {
    const file = join(directory, name);
    try {
      const info = await lstat(file);
      if (info.isFile() && Date.now() - info.mtimeMs >= retentionMs) await unlink(file);
      else if (name.endsWith(".capture.json")) captures++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return captures;
}

export function storeCapture(directory: string, capture: Capture) {
  if (pending >= 8) return;
  pending++;
  setImmediate(() => {
    writes = writes.then(async () => {
      const destination = await privateDirectory(directory);
      const guardPath = join(destination, ".sin-rda-capture.lock");
      const guard = await open(guardPath, "wx", 0o600);
      try {
        if (await pruneEvidence(destination) < maxCaptures) {
          await publishEvidence(destination, `${capture.key}${capture.lifecycle ? `.${capture.lifecycle.attemptRef}` : ""}.capture.json`, capture);
        }
      } finally {
        await guard.close();
        await unlink(guardPath);
      }
    }).catch(() => {
      // A duplicate, saturated or unavailable private destination cannot affect the turn.
    }).finally(() => { pending--; });
  });
}
