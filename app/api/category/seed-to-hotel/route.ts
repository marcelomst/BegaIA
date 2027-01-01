import { kbAccess, denied, readRegistry, publicCategory } from "@/lib/categories/normalizeCategoryRegistry";
import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { persistTextPublication } from "@/lib/astra/hotelVersionIndex";
import type { HotelContent } from "@/types/hotelContent";

import { getBaseTemplateFromCode } from "@/lib/prompts/sourceOfTruth";

function normalize(v: string | null | undefined) {
    return (v ?? "").trim().replace(/^"([\s\S]*)"$/, "$1").replace(/^'([\s\S]*)'$/, "$1");
}

function inferType(category: string, promptKey: string): HotelContent["type"] {
    const PLAYBOOK_KEYS = new Set([
        "reservation_flow",
        "modify_reservation",
        "reservation_snapshot",
        "reservation_verify",
        "ambiguity_policy",
    ]);
    return PLAYBOOK_KEYS.has(promptKey) ? "playbook" : "standard";
}

function extractTitle(body: string | undefined): string | undefined {
    if (!body) return undefined;
    const m = body.match(/^\s*#\s+(.+)\s*$/m);
    return m ? m[1].trim() : undefined;
}

export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => ({}));
    const hotelId: string = (body?.hotelId || "").trim();
    const access = await kbAccess(req, hotelId);
    if (access.status !== 200) return denied(access.status);
    if (!hotelId) return denied(403);
    const categoryId: string = (body?.categoryId || "").trim();
    const lang: string = (body?.lang || "es").trim().toLowerCase();
    // Default: marcar la versión como current salvo que explícitamente se envíe setCurrent=false
    const setCurrent: boolean = body?.setCurrent !== false;
    const overrideTitle: string | undefined = typeof body?.overrideTitle === "string" ? body.overrideTitle : undefined;
    const overrideBody: string | undefined = typeof body?.overrideBody === "string" ? body.overrideBody : undefined;

    if (!hotelId || !categoryId || !categoryId.includes("/")) {
        return NextResponse.json({ error: "hotelId y categoryId requeridos" }, { status: 400 });
    }
    const [category, promptKey] = categoryId.split("/");
    const registry = await readRegistry(categoryId).catch(() => false as const);
    if (registry === false || !publicCategory(categoryId, registry)) return denied(403);

    let template: { title?: string; body?: string } | null = null;
    // 1) Fuente de verdad en código: templates.ts
    template = getBaseTemplateFromCode(categoryId, lang);

    // 2) Fallback legacy: seed local (mientras exista transición)
    if (!template) {
        try {
            const fs = await import("fs");
            const path = await import("path");
            const file = path.resolve(process.cwd(), "seeds/category_registry.json");
            if (fs.existsSync(file)) {
                const raw = fs.readFileSync(file, "utf8");
                const list = JSON.parse(raw) as Array<any>;
                const entry = list.find((x) => x?.categoryId === categoryId);
                const tpl = entry?.templates?.[lang];
                if (tpl) template = tpl;
            }
        } catch {
            // ignorar: seguimos con DB/CQL
        }
    }

    template ??= registry?.templates?.[lang] ?? null;

    const effectiveBody = overrideBody ?? template?.body;
    const effectiveTitle = overrideTitle ?? template?.title;
    if (!effectiveBody) {
        return NextResponse.json({ error: `Template inexistente para ${categoryId} (${lang}). Agrega seeds/category_registry.json o envía overrideBody.` }, { status: 404 });
    }

    const record: Omit<HotelContent, "version"> = {
        hotelId,
        category,
        promptKey,
        lang,
        type: inferType(category, promptKey),
        title: effectiveTitle || extractTitle(effectiveBody),
        body: effectiveBody,
    };

    const result = await persistTextPublication(record, body.version, setCurrent);
    return NextResponse.json(result.body, { status: result.status });
}
