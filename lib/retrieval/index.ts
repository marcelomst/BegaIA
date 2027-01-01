// Path: /root/begasist/lib/retrieval/index.ts

import * as fs from "fs";
import { OpenAIEmbeddings } from "@langchain/openai";
import { getAstraDB, getHotelAstraCollection } from "@/lib/astra/connection";
import { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";
import {
  lateralResolutionFailure, lateralScopeFailure, lateralRetrievalError, type LateralScope,
} from "@/lib/kb/createLateralFactualAssessment";
import { getHotelContent, normalizeVersionToTag } from "@/lib/astra/hotelContent";

type LoadDocumentArgs = {
  hotelId: string;
  filePath?: string;
  textContent?: string;
  originalName: string;
  uploader?: string;
  mimeType?: string;
  // fuerza category/promptKey (panel o generador)
  enforcedCategory?: string;
  enforcedPromptKey?: string;
  targetLang?: string;
  // Re-vectorization of an existing hotel_content row must keep the source version.
  versionOverride?: string | number;
  // metadata libre
  metadata?: Record<string, any>;
};

export { getCollectionName } from "@/lib/astra/hotelVersionIndex";
import { saveOriginalTextChunksToAstra } from "@/lib/astra/hotelTextCollection";
import {
  canonicalVector, explicitVersion, getCollectionName, getCurrentVersionFromIndex,
  publicationChunks, selectFreeVersion, vectorSourceText, vectorVersionOccupied,
} from "@/lib/astra/hotelVersionIndex";
import { InvalidRegistry, publicCategory, readRegistry } from "@/lib/categories/normalizeCategoryRegistry";

/**
 * Flujo principal de ingestión de documento
 */
export async function loadDocumentFileForHotel(args: LoadDocumentArgs) {
  const {
    hotelId,
    filePath,
    originalName,
    uploader = "system",
    mimeType = "text/plain",
    enforcedCategory,
    enforcedPromptKey,
    targetLang,
    versionOverride,
    metadata = {},
  } = args;

  // An unclassified original has no authority for guest publication.
  if (!enforcedCategory || !enforcedPromptKey) throw new InvalidRegistry();
  const category = enforcedCategory;
  const promptKey = enforcedPromptKey;
  const id = category + "/" + promptKey;
  if (!publicCategory(id, await readRegistry(id)) || ("audience" in metadata && metadata.audience !== "public"))
    throw new InvalidRegistry();
  const raw = args.textContent ?? await fs.promises.readFile(filePath!, "utf8");

  // 2) idioma objetivo
  // En esta versión, si no se indica targetLang, asumimos 'es'.
  const requestedLang = (targetLang || "es").toLowerCase();
  const lang = (requestedLang === 'es' || requestedLang === 'en' || requestedLang === 'pt') ? (requestedLang as 'es' | 'en' | 'pt') : 'es';

  // 3) traducir si hiciera falta (placeholder). En esta versión usamos el texto tal cual
  const textToUse = raw;

  // 4) determinar versión
  const scope = { hotelId, category, promptKey, lang };
  const nextVersion = versionOverride == null
    ? await selectFreeVersion(scope, undefined, originalName)
    : explicitVersion(versionOverride);
  const index = versionOverride == null ? null : await getCurrentVersionFromIndex(hotelId, category, promptKey, lang);
  const current = index && normalizeVersionToTag(index.currentVersion);
  const coll = (await getAstraDB()).collection(getCollectionName(hotelId));
  if (versionOverride != null && await vectorVersionOccupied({ ...scope, version: nextVersion })) {
    throw new Error("KB vector version occupied");
  }
  const active = nextVersion === current;
  if (versionOverride != null) {
    const stored = await getHotelContent(hotelId, category, promptKey, lang, nextVersion);
    if (active && (!metadata.fromHotelContent || metadata.sourceVersion !== nextVersion || !stored)) {
      throw new Error("Active KB version protected");
    }
    if (stored && stored.body !== textToUse &&
        (!active || await vectorSourceText(hotelId, stored.body) !== textToUse)) {
      throw new Error("KB content version occupied");
    }
  }

  // 5) Verificar identidad antes de persistir.
  const identity = { hotelId, originalName, category, promptKey, targetLang: lang, version: nextVersion, sourceVersion: nextVersion };
  if (Object.entries(identity).some(([k,v]) => k in metadata && metadata[k] !== v)) {
    throw new InvalidRegistry();
  }
  // 6) chunking
  const docs = await publicationChunks({ ...scope, version: nextVersion }, originalName, textToUse);

  for (const { text } of docs) {
    if (!canonicalVector({ ...metadata, ...identity, text }, identity)) throw new InvalidRegistry();
  }

  // Backfill an indexed source only as a single insert, never a partial multi-chunk update.
  if (active && docs.length !== 1) throw new Error("Active KB version protected");
  await saveOriginalTextChunksToAstra({
    uploadedAt: new Date().toISOString(), author: metadata.author,
    hotelId,
    originalName,
    version: nextVersion,
    textContent: textToUse,
    targetLang: lang,
    uploader,
  });

  const embeddings = new OpenAIEmbeddings({ model: "text-embedding-ada-002" });
  let inserted = 0;
  for (let i = 0; i < docs.length; i++) {
    const { text: cleanText, id } = docs[i];
    const vector = await embeddings.embedQuery(cleanText);

    if (vector.length !== 1536 || !vector.every(Number.isFinite)) throw new Error("Invalid vector");
    const payload = {
      ...metadata,
      _id: id,
      hotelId,
      category,
      promptKey,
      version: nextVersion,
      text: cleanText,
      targetLang: lang,
      $vector: vector,
      doc_json: {
        pageContent: cleanText,
        metadata: {
          category,
          promptKey,
        },
      },
      originalName,
      uploader,
      mimeType,
      uploadedAt: new Date().toISOString(),
      sourceVersion: (metadata as any)?.sourceVersion ?? nextVersion,
      vectorVersion: nextVersion,
    } as any;
    // Never replace a deterministic ID on collision.
    await coll.insertOne(payload);
    inserted++;

  }

  return {
    ok: true,
    count: inserted,
    version: nextVersion,
  };
}


/**
 * Vectoriza todas las plantillas de la KB de un hotel a partir de seeds/category_registry.json
 * Inserta los chunks en la colección vectorial del hotel.
 * Devuelve { indexed, skipped }
 */
export async function vectorizeHotelKb(hotelId: string): Promise<{ indexed: number; skipped: number }> {
  // Cargar seeds/category_registry.json
  const fs = require("fs");
  const path = require("path");
  const registryPath = path.resolve(process.cwd(), "seeds/category_registry.json");
  if (!fs.existsSync(registryPath)) throw new Error("No se encontró seeds/category_registry.json");
  const raw = fs.readFileSync(registryPath, "utf8");
  const registry = JSON.parse(raw);

  let indexed = 0;
  let skipped = 0;
  // Para cada categoría y cada idioma disponible
  for (const entry of registry) {
    if (!entry.enabled || !entry.templates || !publicCategory(entry.categoryId)) continue;
    const { categoryId, templates } = entry;
    const [category, promptKey] = categoryId.split("/");
    for (const lang of Object.keys(templates)) {
      const tpl = templates[lang];
      if (!tpl?.body) continue;
      // Usar loadDocumentFileForHotel para vectorizar
      try {
        await loadDocumentFileForHotel({
          hotelId,
          filePath: undefined as any, // No hay archivo físico, usamos el body directo
          originalName: `${categoryId}.${lang}.seed`,
          enforcedCategory: category,
          enforcedPromptKey: promptKey,
          targetLang: lang,
          metadata: { fromSeed: true },
          // Sobrescribir lectura de archivo: pasamos el body directo
          // (hack: sobrecargar fs.promises.readFile temporalmente)
        });
        indexed++;
      } catch (e) {
        skipped++;
      }
    }
  }
  return { indexed, skipped };
}

function checkLateralFilters(scope: LateralScope, filters: Record<string, unknown>, partial = false) {
  for (const field of ["hotelId", "category", "promptKey", "targetLang"] as const) {
    if (partial && !Object.hasOwn(filters, field)) continue;
    if (filters[field] !== scope[field]) {
      if (field === "hotelId") throw new Error("create_lateral_hotel_filter_mismatch");
      throw lateralRetrievalError("retrieval_scope_mismatch");
    }
  }
}

/**
 * Búsqueda simple en Astra con filtros básicos y compatibilidad de firma.
 * Firma compat:
 *   searchFromAstra(query, hotelId, filters?, userLang?)
 * Retorna array de textos (doc.text)
 */
export async function searchFromAstra(
  query: string,
  hotelId: string,
  filters?: { category?: string; promptKey?: string; targetLang?: string; originalName?: string; version?: string },
  userLang?: string,
  _options?: { forceVectorSearch?: boolean; allowedIds?: string[]; createLateral?: boolean }
): Promise<string[]> {
  // Capture the authorized scalar values before any asynchronous resolution or merge.
  const lateral = _options?.createLateral === true;
  const scope = lateral ? {
    hotelId, category: filters?.category ?? "", promptKey: filters?.promptKey ?? "", targetLang: filters?.targetLang ?? "",
  } : null;
  if (scope) {
    const reason = lateralScopeFailure(scope);
    if (reason) throw lateralRetrievalError(reason);
    if (scope.targetLang !== userLang) throw lateralRetrievalError("language_mismatch");
    filters = scope;
  }


  // Construye filtros básicos
  const base: Record<string, any> = { hotelId };
  if (!scope && Object.values(filters ?? {}).some(value => value != null && typeof value !== "string")) return [];
  if (filters?.originalName) base.originalName = filters.originalName;
  if (filters?.version) base.version = filters.version;
  const hasCat = !!filters?.category && !!filters?.promptKey;
  if (filters?.category) base.category = filters.category;
  if (filters?.promptKey) base.promptKey = filters.promptKey;

  // Si no se provee targetLang en filtros, y el userLang es soportado, filtra por idioma
  const supported = new Set(['es', 'en', 'pt']);
  const userLangNorm = (userLang || '').toLowerCase();
  const langFilter = filters?.targetLang
    ? (filters!.targetLang)
    : (supported.has(userLangNorm) ? userLangNorm : undefined);
  if (langFilter) base.targetLang = langFilter;

  // Si hay category/promptKey, consultamos registry/overrides para fusionar filtros y topK
  let topK: number | undefined = undefined;
  if (hasCat) {
    try {
      const resolved = await resolveCategoryForHotel({
        hotelId,
        category: String(base.category),
        promptKey: String(base.promptKey),
        desiredLang: typeof base.targetLang === 'string' ? base.targetLang : userLangNorm as any,
      });
      if (scope) {
        const reason = lateralResolutionFailure(resolved, scope, "terminal");
        if (reason) throw lateralRetrievalError(reason);
      }
      // Tomamos lang efectivo si no se especificó targetLang directamente
      if (!base.targetLang && resolved.lang && supported.has(resolved.lang)) {
        base.targetLang = resolved.lang;
      }
      // Merge de filtros (con whitelist de campos existentes en la colección vectorial)
      const allow = new Set(['hotelId', 'category', 'promptKey', 'targetLang', 'version', 'originalName']);
      const mergedFilters: Record<string, any> = { ...resolved.retriever.filters };
      for (const [k, v] of Object.entries(mergedFilters)) {
        if (!allow.has(k)) delete (mergedFilters as any)[k];
      }
      if (resolved.hotelId !== hotelId || resolved.categoryId !== base.category + "/" + base.promptKey) return [];
      if (!resolved.enabled || !publicCategory(base.category + "/" + base.promptKey, resolved.registry)) return [];
      if (scope) checkLateralFilters(scope, mergedFilters, true);
      if (resolved.lang !== base.targetLang || resolved.publishedVersion == null) return [];
      if (mergedFilters.version != null && mergedFilters.version !== resolved.publishedVersion) {
        if (scope) throw lateralRetrievalError("retrieval_scope_mismatch");
        return [];
      }
      mergedFilters.version = resolved.publishedVersion;
      if (scope) {
        // Only version may narrow the authorized identity.
        if (Object.hasOwn(mergedFilters, "version")) {
          const { version } = mergedFilters;
          if (!(typeof version === "string" && version.trim()) && !Number.isFinite(version))
            throw lateralRetrievalError("retrieval_scope_mismatch");
          base.version = version;
        }
      } else {
        if (Object.entries(mergedFilters).some(([key,value]) =>
          (typeof value !== "string" && !(key === "version" && Number.isSafeInteger(value))) || (key in base && value !== base[key]))) return [];
        Object.assign(base, mergedFilters);
      }
      topK = resolved.retriever.topK;
    } catch (error) {
      if (lateral) throw error;
      // No se puede acreditar la audiencia ni la versión publicada.
      return [];
    }
  }

  // Si filtramos por categoría, usamos includeSimilarity; limit opcional por topK
  const includeSimilarity = !!base.category;
  const findOptions: any = includeSimilarity ? { includeSimilarity: true } : {};
  if (typeof topK === 'number' && Number.isFinite(topK)) {
    findOptions.limit = topK;
  }
  if (scope) checkLateralFilters(scope, base);
  const coll = await getHotelAstraCollection(hotelId);
  if (scope) checkLateralFilters(scope, base);
  const rows: any[] = await coll.find(base, findOptions).toArray();

  const resolutions = new Map<string, Awaited<ReturnType<typeof resolveCategoryForHotel>>>();
  const texts: string[] = [];
  for (const row of rows) {
    const doc = canonicalVector(row, base);
    if (!doc) continue;
    const { category, promptKey, targetLang: desiredLang } = doc;
    let version = base.version;
    if (!hasCat) {
      const cacheKey = JSON.stringify([category, promptKey, desiredLang]);
      let resolved = resolutions.get(cacheKey);
      if (!resolved) {
        try {
          resolved = await resolveCategoryForHotel({ hotelId, category, promptKey, desiredLang });
        } catch { return []; }
        resolutions.set(cacheKey, resolved);
      }
      if (resolved.hotelId !== hotelId || resolved.categoryId !== category + "/" + promptKey ||
          !resolved.enabled || !publicCategory(resolved.categoryId, resolved.registry) ||
          resolved.lang !== desiredLang || resolved.publishedVersion == null ||
          (version != null && version !== resolved.publishedVersion) ||
          Object.entries(resolved.retriever.filters ?? {}).some(([k,v]) =>
            ["hotelId","category","promptKey","targetLang","version","originalName"].includes(k) && (doc as Record<string, unknown>)[k] !== v)) continue;
      version = resolved.publishedVersion;
    }
    if (version != null && doc.version === version) texts.push(doc.text);
  }

  return texts;
}
