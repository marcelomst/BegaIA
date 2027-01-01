import { kbAccess, denied } from "@/lib/categories/normalizeCategoryRegistry";
import { NextRequest, NextResponse } from "next/server";
import { getOriginalTextChunksFromAstra, orderedOriginal, OriginalIdentityMismatch } from "@/lib/astra/hotelTextCollection";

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

    // Recupera chunks (Astra puede envolverlos)
    const chunks = orderedOriginal(await getOriginalTextChunksFromAstra({ hotelId, originalName, version }), { hotelId, originalName, version });

    if (!chunks || chunks.length === 0) {
      return NextResponse.json({ error: "No encontrado" }, { status: 404 });
    }

    const texto = chunks.map(chunk => chunk.textPart).join("");

    return new NextResponse(texto, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `inline; filename="${encodeURIComponent(originalName)}.txt"`
      }
    });
  } catch (error) {
    if (error instanceof OriginalIdentityMismatch) return denied(403);
    return NextResponse.json({ error: "Document unavailable" }, { status: 500 });
  }
}
