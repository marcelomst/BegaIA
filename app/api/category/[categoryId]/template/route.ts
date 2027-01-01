import { kbAccess, denied, readRegistry } from "@/lib/categories/normalizeCategoryRegistry";
import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";



// In Next.js 15, params for dynamic API routes must be awaited
export async function GET(
    req: NextRequest,
    ctx: { params: Promise<{ categoryId: string }> }
) {
    const search = req.nextUrl.searchParams;
    const access = await kbAccess(req, search.get("hotelId"));
    if (access.status !== 200) return denied(access.status);
    const { categoryId: rawCategoryId } = await ctx.params;
    const categoryId = decodeURIComponent(rawCategoryId).trim();
    const lang = search.get("lang")?.toLowerCase();
    try {
        const doc = await readRegistry(categoryId);
        if (!doc) return NextResponse.json({ error: "No existe" }, { status: 404 });
        const { name, enabled, templates } = doc;
        return NextResponse.json({ ok: true, categoryId, name, enabled, templates,
            ...(lang ? { template: templates && Object.hasOwn(templates,lang) ? templates[lang] : null } : {}) });
    } catch { return denied(403); }
}
