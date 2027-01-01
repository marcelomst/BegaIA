// Path: /root/begasist/lib/astra/hotelVersionIndex.ts
import { absentCollection, cqlRecord, queryKB } from "@/lib/categories/normalizeCategoryRegistry";
import { getAstraDB, getCassandraClient } from "./connection";
import { createHash } from "node:crypto";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { normalizeForEmbedding } from "@/lib/retrieval/utils";
import { getOriginalTextChunksFromAstra } from "./hotelTextCollection";
import type { HotelContent, HotelVersionIndex } from "@/types/hotelContent";
import {
  getHotelContent, upsertHotelContent,
  normalizeVersionToNumber,
  normalizeVersionToTag,
} from "./hotelContent";

/**
 * Documento en Astra:
 * - Usa tu tipo público HotelVersionIndex
 * - Añade _id (Astra) y updatedAt
 * - Guarda metacampos derivados para conveniencia
 */
type HotelVersionIndexDb = HotelVersionIndex & {
  _id: string;                   // generado por Astra
  updatedAt: string;             // ISO
  currentVersionTag?: string | null;
  currentVersionNumber?: number | null;
  lastVersionTag?: string | null;
  lastVersionNumber?: number | null;
  // currentId/lastId quedan deprecados: aceptamos null y no los gestionamos.
};

const COLLECTION_NAME = "hotel_version_index";


type Scope = Pick<HotelContent, "hotelId" | "category" | "promptKey" | "lang">;
type Publication = Scope & { version: string };
class VersionConflict extends Error {
  constructor() { super("KB version occupied"); }
}

export function getCollectionName(hotelId: string) {
  return `${hotelId}_collection`;
}

function vectorKey({ hotelId, category, promptKey, lang, version }: Publication) {
  return { hotelId, category, promptKey, targetLang: lang, version };
}

type VectorRow = Record<string, unknown>;
function isRecord(value: unknown): value is VectorRow {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Collection.findOne and find().toArray() already deserialize the Data API
// envelope. At this boundary "document" is always stored data.
function matchesFields(row: VectorRow, fields: VectorRow) {
  return Object.entries(fields).every(([key, value]) => Object.hasOwn(row, key) && row[key] === value);
}

// Nested declarations can constrain a physical row, never supply missing fields.
export function canonicalVector(row: unknown, filters: VectorRow) {
  if (!isRecord(row) || !matchesFields(row, filters)) return null;
  const { hotelId, category, promptKey, targetLang, version, originalName } = row;
  if (!["hotelId", "category", "promptKey", "targetLang", "version", "originalName"].every(k => Object.hasOwn(row, k))) return null;
  const text = Object.hasOwn(row, "text") ? row.text : Object.hasOwn(row, "pageContent") ? row.pageContent : undefined;
  if (typeof hotelId !== "string" || typeof category !== "string" || typeof promptKey !== "string" ||
      typeof targetLang !== "string" || typeof originalName !== "string" || typeof text !== "string" ||
      ![hotelId, category, promptKey, targetLang, originalName, text].every(v => v.trim()) ||
      !(typeof version === "string" && version.trim() || Number.isSafeInteger(version))) return null;
  const expected = {
    hotelId, category, promptKey, targetLang, version, originalName, text, pageContent: text,
    categoryId: category + "/" + promptKey, sourceVersion: version, vectorVersion: version, audience: "public",
  };
  function consistent(layer: unknown, depth: number): boolean {
    if (depth > 5 || !isRecord(layer)) return false;
    if (("similarity" in layer && !Number.isFinite(layer.similarity)) ||
        ("$similarity" in layer && !Number.isFinite(layer.$similarity))) return false;
    if (Object.entries(expected).some(([k,v]) => k in layer && layer[k] !== v)) return false;
    return ["document", "metadata", "doc_json"].every(k =>
      layer[k] == null || consistent(layer[k], depth + 1));
  }
  if (!consistent(row, 0)) return null;
  return { ...expected, _id: row._id };
}

export async function vectorVersionOccupied(scope: Publication) {
  const key = vectorKey(scope);
  const collection = (await getAstraDB()).collection(getCollectionName(scope.hotelId));
  const result = await collection.findOne(key);
  if (result == null) return false;
  // Even a corrupt payload reserves its physical key. Never overwrite it.
  if (!isRecord(result) || !matchesFields(result, key)) throw new VersionConflict();
  return true;
}

export function explicitVersion(value: unknown) {
  if ((typeof value !== "number" && typeof value !== "string") ||
      !/^v?[1-9][0-9]*$/.test(String(value)) || !Number.isSafeInteger(normalizeVersionToNumber(value))) {
    throw new VersionConflict();
  }
  return normalizeVersionToTag(value);
}

// An empty index alone does not establish that a candidate is unused.
export async function selectFreeVersion(scope: Scope, requested?: unknown,
    originalName = `${scope.promptKey}.${scope.lang}.txt`) {
  const { hotelId, category, promptKey, lang } = scope;
  const explicit = requested === undefined ? undefined : explicitVersion(requested);
  const index = await getCurrentVersionFromIndex(hotelId, category, promptKey, lang);
  const current = index && normalizeVersionToTag(index.currentVersion);
  let number = current ? normalizeVersionToNumber(current) + 1 : 1;
  for (;;) {
    const version = explicit ?? explicitVersion(number);
    if (version !== current && !await vectorVersionOccupied({ ...scope, version }) &&
        !await getHotelContent(hotelId, category, promptKey, lang, version) &&
        !(await getOriginalTextChunksFromAstra({ hotelId, originalName, version })).length) return version;
    if (explicit) throw new VersionConflict();
    number++;
  }
}

// The single-document vectorizer may use the hydrated form of the indexed body.
export async function vectorSourceText(hotelId: string, source: string) {
  const { getHotelConfig } = await import("@/lib/config/hotelConfig.server");
  const { hydrateTextFromConfig } = await import("@/lib/kb/hydrateFromConfig");
  const cfg = await getHotelConfig(hotelId);
  if (cfg && cfg.hotelId !== hotelId) throw new VersionConflict();
  const text = cfg ? hydrateTextFromConfig(source, cfg) : source;
  return text.replace(/\[\[[\s\S]*?\]\]/g, " ").replace(/\s{2,}/g, " ").trim();
}

// Use the same splitting, normalization and chunk identity at insertion and activation.
export async function publicationChunks(key: Publication, originalName: string, body: string) {
  const { hotelId, category, promptKey, lang, version } = key;
  const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 1500, chunkOverlap: 200 });
  const parts = await splitter.splitText(body);
  return parts.map((part, index) => ({
    text: normalizeForEmbedding(part),
    id: createHash("sha256").update([hotelId, category, promptKey, lang, version, originalName, index].join("|")).digest("hex"),
  }));
}

export async function assertPublicationMatch(doc: HotelContent) {
  const version = explicitVersion(doc.version);
  const scope = { hotelId: doc.hotelId, category: doc.category, promptKey: doc.promptKey, lang: doc.lang, version };
  const key = vectorKey(scope);
  const collection = (await getAstraDB()).collection(getCollectionName(doc.hotelId));
  const rows = await collection.find(key).toArray();
  const vectors = rows.map(row => {
    const vector = canonicalVector(row, key);
    if (!vector) throw new VersionConflict();
    return vector;
  });
  const originalName = vectors.length ? vectors[0].originalName : `${doc.promptKey}.${doc.lang}.txt`;
  if (typeof originalName !== "string" || !originalName.trim() || !doc.body?.trim()) throw new VersionConflict();
  const original = await getOriginalTextChunksFromAstra({ hotelId: doc.hotelId, originalName, version });
  const text = original.map(c => c.textPart).join("");
  if (original.length && (original.some(c => c.targetLang !== doc.lang) ||
      (text !== doc.body && (!vectors.length || text !== await vectorSourceText(doc.hotelId, doc.body))))) {
    throw new VersionConflict();
  }
  if (!vectors.length) return; // A text-only publication does not promise vector availability.
  if (!original.length) throw new VersionConflict();
  const chunks = await publicationChunks(scope, originalName, text);
  const expected = new Map(chunks.map(c => [c.id, c.text]));
  if (vectors.length !== expected.size) throw new VersionConflict();
  for (const row of vectors) {
    if (row.originalName !== originalName || typeof row._id !== "string" ||
        expected.get(row._id) !== row.text) throw new VersionConflict();
    expected.delete(row._id);
  }
}

export async function persistTextPublication(doc: Omit<HotelContent, "version">, requested: unknown, activate: boolean) {
  try {
    const version = await selectFreeVersion(doc, requested);
    const up = await upsertHotelContent({ ...doc, version });
    if (activate) {
      const { hotelId, category, promptKey, lang } = doc;
      await setCurrentVersionInIndex({ hotelId, category, promptKey, lang, currentVersion: version });
    }
    return { status: 200, body: { ok: true, hotelContentId: up.id, version } };
  } catch (error) {
    return error instanceof VersionConflict
      ? { status: 409, body: { error: "KB version unavailable" } }
      : { status: 500, body: { error: "KB publication failed" } };
  }
}

/**
 * Upsert por clave lógica (hotelId, category, promptKey, lang).
 * Promueve current* y desplaza a last*.
 * currentId y lastId usan el _id real de Astra de hotel_content.
 */
export async function setCurrentVersionInIndex(params: {
  hotelId: string;
  category: string;
  promptKey: string;
  lang: string;
  currentVersion: string | number;
  // currentId deprecado: se ignora (lookup se basa solo en clave lógica + currentVersion)
  currentId?: string;
}) {
  const { hotelId, category, promptKey, lang } = params;
  const version = explicitVersion(params.currentVersion);
  const content = await getHotelContent(hotelId, category, promptKey, lang, version);
  if (!content || String(params.currentVersion) !== version) throw new VersionConflict();
  await assertPublicationMatch(content);
  const col = getAstraDB().collection<HotelVersionIndexDb>(COLLECTION_NAME);
  const now = new Date().toISOString();

  const currentVersionTag = normalizeVersionToTag(params.currentVersion);
  const currentVersionNumber = normalizeVersionToNumber(params.currentVersion);
  // Validar UUID (CQL define columnas uuid). Si el id no es UUID, lo dejamos undefined para que persista como null.
  // Ignorar currentId: dejamos null para columnas uuid si existen.
  const effectiveCurrentId = undefined;
  const filter = { hotelId, category, promptKey, lang };

  try {
    const existing = await col.findOne(filter);
    if (existing && Object.entries(filter).some(([key,value]) => existing[key as keyof typeof existing] !== value)) {
      throw new Error("KB record identity mismatch");
    }

    if (!existing) {
      const doc: Omit<HotelVersionIndexDb, "_id"> = {
        hotelId, category, promptKey, lang,
        currentVersion: params.currentVersion,
        lastVersion: undefined,
        currentId: undefined,
        lastId: undefined,
        updatedAt: now,
        currentVersionTag,
        currentVersionNumber,
        lastVersionTag: null,
        lastVersionNumber: null,
      };
      const ins: any = await col.insertOne(doc);
      return { id: ins?.insertedId || ins?._id || ins?.id, created: true };
    }

    const updated: Partial<HotelVersionIndexDb> = {
      lastVersion: existing.currentVersion ?? null,
      lastId: undefined,
      lastVersionTag:
        existing.currentVersionTag ??
        normalizeVersionToTag(existing.currentVersion ?? null),
      lastVersionNumber:
        existing.currentVersionNumber ??
        normalizeVersionToNumber(existing.currentVersion ?? null),
      currentVersion: params.currentVersion,
      currentId: undefined,
      currentVersionTag,
      currentVersionNumber,
      updatedAt: now,
    };

    await col.updateOne({ ...filter, _id: existing._id }, { $set: updated }, { upsert: true });
    return { id: existing._id, created: false };
  } catch (e: any) {
    if (!absentCollection(e)) throw e;
    // Fallback CQL
    const client = getCassandraClient();
    try {
      // Leer existente
      const sel = await client.execute(
        `SELECT "currentVersion", "currentId", "lastVersion", "lastId" FROM "${process.env.ASTRA_DB_KEYSPACE}"."hotel_version_index"
         WHERE "hotelId"=? AND category=? AND "promptKey"=? AND lang=? LIMIT 1`,
        [hotelId, category, promptKey, lang], { prepare: true }
      );
      const row = sel.first();
      const lastVersion = row ? (row.get("currentVersion") as string | null) : null;
      const lastId = row ? (row.get("currentId") as any) : null;

      await client.execute(
        `INSERT INTO "${process.env.ASTRA_DB_KEYSPACE}"."hotel_version_index"
         ("hotelId", category, "promptKey", lang, "currentVersion", "currentId", "lastVersion", "lastId")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [hotelId, category, promptKey, lang, params.currentVersion as any, null, lastVersion ?? null, null],
        { prepare: true }
      );
      return { id: undefined as any, created: !row };
    } finally { await client.shutdown(); }
  }
}

export async function getCurrentVersionFromIndex(hotelId: string, category: string, promptKey: string, lang: string) {
  const key = { hotelId, category, promptKey, lang };
  let row;
  try {
    row = await (await getAstraDB()).collection(COLLECTION_NAME).findOne(key);
  } catch (error) {
    if (!absentCollection(error)) throw error;
    const [first] = await queryKB(
      `SELECT * FROM "${process.env.ASTRA_DB_KEYSPACE}"."hotel_version_index"
       WHERE "hotelId"=? AND category=? AND "promptKey"=? AND lang=? LIMIT 1`, Object.values(key));
    row = first && cqlRecord(first, [...Object.keys(key), "currentVersion", "currentId", "lastVersion", "lastId"]);
  }
  if (!row) return null;
  if (Object.entries(key).some(([k,v]) => row[k] !== v) ||
      !["number", "string"].includes(typeof row.currentVersion) ||
      !/^v?[0-9]+$/.test(String(row.currentVersion)) ||
      !Number.isSafeInteger(normalizeVersionToNumber(row.currentVersion)) ||
      (row.currentVersionTag != null && row.currentVersionTag !== normalizeVersionToTag(row.currentVersion)) ||
      (row.currentVersionNumber != null && row.currentVersionNumber !== normalizeVersionToNumber(row.currentVersion))) throw new Error("Invalid version index");
  return row as HotelVersionIndexDb;
}
