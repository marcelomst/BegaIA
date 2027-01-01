import { kbAccess, denied, readRegistry, publicCategory } from "@/lib/categories/normalizeCategoryRegistry";
import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { getCurrentVersionFromIndex, vectorSourceText } from "@/lib/astra/hotelVersionIndex";
import { getHotelContent, normalizeVersionToTag } from "@/lib/astra/hotelContent";
import { loadDocumentFileForHotel } from "@/lib/retrieval";

function normalize(v: string | null | undefined) {
  return (v ?? "").trim().replace(/^"([\s\S]*)"$/, "$1").replace(/^'([\s\S]*)'$/, "$1");
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const hotelId = normalize(body?.hotelId);
  const access = await kbAccess(req, hotelId);
  if (access.status !== 200) return denied(access.status);
  if (!hotelId) return denied(403);
  const categoryId = normalize(body?.categoryId);
  const lang = normalize(body?.lang || "es").toLowerCase();


  if (!hotelId || !categoryId || !categoryId.includes("/")) {
    return NextResponse.json({ error: "hotelId y categoryId requeridos" }, { status: 400 });
  }
  if (!["es", "en", "pt"].includes(lang)) {
    return NextResponse.json({ error: "lang inválido (es|en|pt)" }, { status: 400 });
  }

  const [category, promptKey] = categoryId.split("/");
  const registry = await readRegistry(categoryId).catch(() => false as const);
  if (registry === false || !publicCategory(categoryId, registry)) return denied(403);

  const current = await getCurrentVersionFromIndex(hotelId, category, promptKey, lang);
  if (!current?.currentVersion) return NextResponse.json({ error: "No published version" }, { status: 404 });
  const sourceVersion = String(current.currentVersion);
  if (body.version != null && body.version !== sourceVersion) return denied(403);
  const doc = await getHotelContent(hotelId, category, promptKey, lang, sourceVersion);
  if (doc && ("audience" in doc && doc.audience !== "public" ||
      doc.hotelId !== hotelId || doc.category !== category || doc.promptKey !== promptKey ||
      doc.lang !== lang || String(doc.version) !== sourceVersion)) return denied(403);
  const sourceBody = doc?.body ?? "";
  if (!sourceBody.trim()) {
    return NextResponse.json({ error: `No hay contenido hotel para ${categoryId} (${lang})` }, { status: 404 });
  }

  let hydratedBody: string;
  try {
    hydratedBody = await vectorSourceText(hotelId, sourceBody);
  } catch {
    return denied(403);
  }

  if (!hydratedBody) return NextResponse.json({ error: "Empty content" }, { status: 422 });
  const load = await loadDocumentFileForHotel({
    hotelId,
    textContent: hydratedBody,
    originalName: `${promptKey}.${lang}.txt`,
    enforcedCategory: category,
    enforcedPromptKey: promptKey,
    targetLang: lang,
    versionOverride: sourceVersion ?? undefined,
    uploader: access.email,
    mimeType: "text/plain",
    metadata: {
      fromHotelContent: true,
      sourceVersion: sourceVersion ?? undefined,
    },
  });

  return NextResponse.json({
    ok: true,
    hotelId,
    categoryId,
    lang,
    sourceVersion,
    deleted: 0,
    indexed: load?.count ?? 0,
    vectorVersion: load?.version ?? null,
    versionAligned: sourceVersion ? normalizeVersionToTag(sourceVersion) === normalizeVersionToTag(load?.version ?? null) : null,
  });
}
