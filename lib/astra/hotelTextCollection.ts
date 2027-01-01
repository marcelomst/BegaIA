// Path: lib/astra/hotelTextCollection.ts
import { types } from "cassandra-driver";
import { getCassandraClient } from "./connection";
import { cqlRecord } from "@/lib/categories/normalizeCategoryRegistry";

type Partition = { hotelId: string; originalName: string; version: string };
const fields = ["hotelId", "originalName", "version", "chunkIndex", "id", "author", "targetLang", "textPart", "uploadedAt", "uploader"];
const table = () => `"${process.env.ASTRA_DB_KEYSPACE}"."hotel_text_collection"`;
const where = '"hotelId"=? AND "originalName"=? AND version=?';

export class OriginalIdentityMismatch extends Error {}

export function orderedOriginal(rows: unknown[], key: Partition) {
  if (!Array.isArray(rows)) throw new Error("Invalid original");
  const chunks = rows.map((record: any) => {
    let row = record;
    for (let n = 0; n < 3; n++) {
      if (!row || typeof row !== "object" || Object.entries(key).some(([k,v]) => k in row && row[k] !== v)) {
        throw new OriginalIdentityMismatch("Original identity mismatch");
      }
      if (!row.document) break;
      row = row.document;
    }
    if (Object.entries(key).some(([k,v]) => row[k] !== v)) throw new OriginalIdentityMismatch();
    if (typeof row.textPart !== "string" ||
        !Number.isSafeInteger(row.chunkIndex)) throw new Error("Invalid chunk");
    return row;
  }).sort((a,b) => a.chunkIndex - b.chunkIndex);
  if (chunks.some((chunk, i) => chunk.chunkIndex !== i ||
      ["targetLang", "author", "uploader", "uploadedAt"].some(k => String(chunk[k]) !== String(chunks[0][k])))) throw new Error("Incomplete original");
  return chunks;
}

async function readPartition(client: ReturnType<typeof getCassandraClient>, key: Partition) {
  const { hotelId, originalName, version } = key;
  if (![hotelId, originalName, version].every(s => typeof s === "string" && s.trim())) throw new Error("Invalid partition");
  const result = await client.execute(`SELECT * FROM ${table()} WHERE ${where} ORDER BY "chunkIndex" ASC`,
    [hotelId, originalName, version], { prepare: true });
  const rows = [];
  for await (const record of result.pageState ? result : result.rows) rows.push(cqlRecord(record, fields));
  return orderedOriginal(rows, { hotelId, originalName, version });
}

export async function getOriginalTextChunksFromAstra(key: Partition) {
  const client = getCassandraClient();
  if (!client) throw new Error("CQL unavailable");
  try { return await readPartition(client, key); }
  finally { await client.shutdown(); }
}

export async function saveOriginalTextChunksToAstra(args: Partition & {
  uploader: string; author?: string | null; uploadedAt: string; textContent: string;
  category?: string; promptKey?: string; targetLang?: string; replace?: boolean;
}) {
  const { hotelId, originalName, version, uploader, textContent, author, targetLang } = args;
  const key = { hotelId, originalName, version };
  const client = getCassandraClient();
  if (!client) throw new Error("CQL unavailable");
  try {
    const previous = await readPartition(client, key);
    if (previous.length && !args.replace) {
      if (previous.map(c => c.textPart).join("") === textContent && previous.every(c => c.targetLang === (targetLang ?? null))) return;
      throw new Error("Explicit original replacement required");
    }
    const chars = Array.from(textContent);
    const parts = [];
    for (let start = 0; start < chars.length || start === 0; start += 8000) parts.push(chars.slice(start, start + 8000).join(""));
    const uploadedAt = new Date(args.uploadedAt);
    if (!Number.isFinite(uploadedAt.getTime())) throw new Error("Invalid upload date");
    const statements = parts.map((part, index) => ({
      query: `INSERT INTO ${table()} ("hotelId","originalName",version,"chunkIndex",id,author,"targetLang","textPart","uploadedAt",uploader)
              VALUES (?,?,?,?,?,?,?,?,?,?)`,
      params: [hotelId, originalName, version, index, previous[index]?.id ?? types.Uuid.random(), author ?? null,
        targetLang ?? null, part, uploadedAt, uploader],
    }));
    for (const chunk of previous.slice(parts.length)) {
      statements.push({ query: `DELETE FROM ${table()} WHERE ${where} AND "chunkIndex"=?`,
        params: [hotelId, originalName, version, chunk.chunkIndex] });
    }
    // One partition only. An oversized batch fails without deleting the published original first.
    await client.batch(statements, { prepare: true, logged: true });
  } finally { await client.shutdown(); }
}

export async function listOriginalTextChunksForHotel(_hotelId: string): Promise<never> {
  throw new Error("A complete original partition is required");
}
