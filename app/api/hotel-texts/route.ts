import { kbAccess, denied } from "@/lib/categories/normalizeCategoryRegistry";
// /app/api/hotel-texts/route.ts

import { NextRequest, NextResponse } from "next/server";
import { getOriginalTextChunksFromAstra, orderedOriginal, OriginalIdentityMismatch } from "@/lib/astra/hotelTextCollection";

// GET /api/hotel-texts?hotelId=hotel999&originalName=hotel-demo-en-textonly.pdf&version=v1
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const hotelId = searchParams.get("hotelId");
    const access = await kbAccess(req, hotelId);
    if (access.status !== 200) return denied(access.status);
    if (!hotelId) return denied(403);
    const originalName = searchParams.get("originalName");
    const version = searchParams.get("version");

    if (!originalName || !version) {
      return NextResponse.json(
        { error: "Faltan parámetros requeridos: hotelId, originalName, version" },
        { status: 400 }
      );
    }

    const doc = orderedOriginal(await getOriginalTextChunksFromAstra({ hotelId, originalName, version }), { hotelId, originalName, version });

    if (!doc.length) {
      return NextResponse.json(
        { error: "No encontrado" },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, doc });
  } catch (error) {
    if (error instanceof OriginalIdentityMismatch) return denied(403);
    return NextResponse.json({ error: "Document unavailable" }, { status: 500 });
  }
}
