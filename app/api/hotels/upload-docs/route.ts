import { kbAccess, denied } from "@/lib/categories/normalizeCategoryRegistry";
// Path: app/api/hotels/upload-docs/route.ts
import { NextRequest, NextResponse } from "next/server";
import { loadDocumentFileForHotel } from "@/lib/retrieval";

export async function POST(req: NextRequest) {
  const access = await kbAccess(req, req.headers.get("x-hotel-id"));
  if (access.status !== 200) return denied(access.status);
  try {
    const form = await req.formData();
    if (["hotelId", "file", "category", "promptKey"].some(k => form.getAll(k).length > 1) ||
        form.has("audience") || (form.has("hotelId") && form.get("hotelId") !== access.hotelId)) return denied(403);
    if (!form.get("category") || !form.get("promptKey")) return denied(403);
    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Archivo requerido" }, { status: 400 });
    const result = await loadDocumentFileForHotel({
      hotelId: access.hotelId, uploader: access.email,
      textContent: await file.text(), originalName: file.name, mimeType: file.type,
      enforcedCategory: form.get("category")?.toString(),
      enforcedPromptKey: form.get("promptKey")?.toString(),
    });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: "Processing error" }, { status: 500 });
  }
}
