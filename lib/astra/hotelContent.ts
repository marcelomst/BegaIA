// Path: /root/begasist/lib/astra/hotelContent.ts
import { absentCollection, cqlRecord, queryKB } from "@/lib/categories/normalizeCategoryRegistry";
import { getAstraDB, getCassandraClient } from "./connection";
import type { HotelContent } from "@/types/hotelContent";

/**
 * Helpers de versión: aceptamos string|number y derivamos:
 *  - tag: "vN"
 *  - number: N
 */
export function normalizeVersionToTag(v: string | number | null | undefined): string {
  if (v == null) return "v1";
  if (typeof v === "number") return `v${v}`;
  const m = v.match(/^v(\d+)$/i);
  if (m) return `v${m[1]}`;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? `v${n}` : "v1";
}
export function normalizeVersionToNumber(v: string | number | null | undefined): number {
  if (v == null) return 1;
  if (typeof v === "number") return v;
  const m = v.match(/^v(\d+)$/i);
  if (m) return parseInt(m[1], 10);
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : 1;
}

/**
 * Documento almacenado en Astra:
 * - Respeta tu tipo público HotelContent
 * - Añade _id + timestamps
 * - versionTag/versionNumber son metacampos derivados para consultas
 */
export type HotelContentDb = HotelContent & {
  _id: string;             // generado por Astra
  createdAt: string;       // ISO
  updatedAt: string;       // ISO
  versionTag?: string;     // "vN" (derivado)
  versionNumber?: number;  // N   (derivado)
};

const COLLECTION_NAME = "hotel_content";

/**
 * Upsert por clave lógica (hotelId, category, promptKey, lang, version).
 * Si existe → actualiza; si no → inserta.
 * Devuelve el `_id` generado por Astra y metadatos de versión normalizados.
 */
export async function upsertHotelContent(doc: HotelContent) {
  if (!/^v?[0-9]+$/.test(String(doc.version))) throw new Error("Invalid KB version");
  const { getCurrentVersionFromIndex, assertPublicationMatch } = await import("./hotelVersionIndex");
  const active = await getCurrentVersionFromIndex(doc.hotelId, doc.category, doc.promptKey, doc.lang);
  if (active && normalizeVersionToTag(active.currentVersion) === normalizeVersionToTag(doc.version)) {
    throw new Error("Active KB version protected");
  }
  const prior = await getHotelContent(doc.hotelId, doc.category, doc.promptKey, doc.lang, doc.version);
  if (prior && (prior.body !== doc.body || prior.title !== doc.title || prior.type !== doc.type)) {
    throw new Error("KB content version occupied");
  }
  await assertPublicationMatch(doc);
  const col = getAstraDB().collection<HotelContentDb>(COLLECTION_NAME);
  const now = new Date().toISOString();

  const versionTag = normalizeVersionToTag(doc.version);
  const versionNumber = normalizeVersionToNumber(doc.version);

  // Filtro de unicidad lógica
  const filter = {
    hotelId: doc.hotelId,
    category: doc.category,
    promptKey: doc.promptKey,
    lang: doc.lang,
    version: doc.version,
  };

  try {
    const existing = await col.findOne(filter);
    if (existing && Object.entries(filter).some(([key,value]) => existing[key as keyof typeof existing] !== value)) {
      throw new Error("KB record identity mismatch");
    }

    if (existing) {
      await col.updateOne(
        { ...filter, _id: existing._id },
        {
          $set: {
            ...doc,
            updatedAt: now,
            versionTag,
            versionNumber,
          },
          $setOnInsert: {
            createdAt: existing.createdAt ?? now,
          },
        },
        { upsert: true }
      );
      return { id: existing._id, versionTag, versionNumber, created: false };
    }

    // Insertar nuevo documento
    const toInsert: Omit<HotelContentDb, "_id"> = {
      ...doc,
      createdAt: now,
      updatedAt: now,
      versionTag,
      versionNumber,
    };

    const ins: any = await col.insertOne(toInsert);
    const insertedId: string | undefined = ins?.insertedId || ins?._id || ins?.id;
    if (insertedId) {
      return { id: insertedId, versionTag, versionNumber, created: true };
    }

    const inserted = await col.findOne(filter);
    if (!inserted?._id) {
      throw new Error("No se pudo recuperar _id del registro en hotel_content");
    }
    return { id: inserted._id, versionTag, versionNumber, created: true };
  } catch (e: any) {
    if (!absentCollection(e)) throw e;
    // Fallback CQL: upsert por PK lógica
    const client = getCassandraClient();
    try {
      await client.execute(
        `INSERT INTO "${process.env.ASTRA_DB_KEYSPACE}"."hotel_content"
         ("hotelId", category, "promptKey", lang, version, body, "createdAt", title, type, "updatedAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          doc.hotelId,
          doc.category,
          doc.promptKey,
          doc.lang,
          versionTag,
          doc.body ?? null,
          now,
          (doc as any).title ?? null,
          doc.type ?? null,
          now,
        ],
        { prepare: true }
      );
    } finally { await client.shutdown(); }
    // En CQL no hay _id; devolvemos sin id
    return { id: undefined as any, versionTag, versionNumber, created: true };
  }
}

async function contentRows(hotelId: string, category: string, promptKey: string, lang: string,
    version?: string | number, list = false, id?: string) {
  const scope = { hotelId, category, promptKey, lang };
  const key = { ...scope, ...(version == null ? {} : { version }), ...(id ? { _id: id } : {}) };
  let rows;
  try {
    const col = (await getAstraDB()).collection(COLLECTION_NAME);
    const one = list ? null : await col.findOne(key);
    rows = list ? await col.find(scope).toArray() : one ? [one] : [];
  } catch (error) {
    if (!absentCollection(error)) throw error;
    if (id || (!list && version == null)) return [];
    const result = await queryKB(
      `SELECT * FROM "${process.env.ASTRA_DB_KEYSPACE}"."hotel_content"
       WHERE "hotelId"=? AND category=? AND "promptKey"=? AND lang=?${list ? "" : " AND version=?"}`,
      list ? Object.values(scope) : [...Object.values(scope), String(version)]);
    rows = result.map(row => cqlRecord(row, [...Object.keys(scope), "version", "body", "title", "type", "createdAt", "updatedAt"]));
  }
  if (rows.some(row => Object.entries(scope).some(([k,v]) => row[k] !== v) ||
      (id && row._id !== id) || (version != null && String(row.version) !== String(version)))) throw new Error("Content identity mismatch");
  return rows.filter(row => list || id || version != null || row.version == null) as HotelContentDb[];
}

export async function getHotelContent(hotelId: string, category: string, promptKey: string, lang: string,
    version?: string | number, id?: string) {
  return (await contentRows(hotelId, category, promptKey, lang, version, false, id))[0] ?? null;
}

export function listHotelContentVersions(hotelId: string, category: string, promptKey: string, lang: string) {
  return contentRows(hotelId, category, promptKey, lang, undefined, true);
}
