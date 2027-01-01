import { getAstraDB } from "@/lib/astra/connection";
import type { CategoryOverrides } from "@/types/categoryOverrides";
import type { CategoryResolved } from "@/types/categoryResolved";
import type { HotelContent } from "@/types/hotelContent";
import type { PromptType } from "@/types/prompt";

type CategoryResolvedInternal = Omit<CategoryResolved, "debug" | "content"> & {
    publishedVersion?: string | number;
    content?: {
        id?: string;
        hotelId: string;
        category: string;
        promptKey: string;
        lang: string;
        version: string | number;
        type?: PromptType;
        title?: string;
        body?: string;
        raw?: Record<string, any>;
    };
    debug?: {
        reason?: string;
        sources?: Array<"registry" | "override" | "hotel_content" | "fallback_system" | "version_index">;
    };
};


import { InvalidRegistry, absentCollection, cqlRecord, normalizeFilters, publicCategory, queryKB, readRegistry } from "./normalizeCategoryRegistry";
import { getHotelContent } from "@/lib/astra/hotelContent";
import { getCurrentVersionFromIndex } from "@/lib/astra/hotelVersionIndex";

export async function getCategoryOverride(hotelId: string, categoryId: string): Promise<CategoryOverrides | null> {
    const fields = ["hotelId","categoryId","enabled","preferLang","preferVersion","preferContentId",
        "routerOverrideCategory","routerOverridePromptKey","retrieverOverrideTopK","retrieverOverrideFilters","notes","createdAt","updatedAt"];
    let row;
    try {
        row = await (await getAstraDB()).collection("category_overrides").findOne({ hotelId, categoryId });
    } catch (error) {
        if (!absentCollection(error)) throw error;
        const [first] = await queryKB(
            `SELECT ${fields.map(k => '"'+k+'"').join(", ")} FROM "${process.env.ASTRA_DB_KEYSPACE}"."category_overrides"
             WHERE "hotelId"=? AND "categoryId"=? LIMIT 1`, [hotelId, categoryId]);
        row = first && cqlRecord(first, fields);
    }
    if (!row) return null;
    if (row.hotelId !== hotelId || row.categoryId !== categoryId) {
        return { hotelId: row.hotelId, categoryId: row.categoryId, enabled: false } as CategoryOverrides;
    }
    return { ...row, retrieverOverrideFilters: normalizeFilters(row.retrieverOverrideFilters) } as CategoryOverrides;
}

export async function resolveCategoryForHotel(opts: {
    hotelId: string;
    category: string;
    promptKey: string;
    desiredLang?: string;
}): Promise<CategoryResolvedInternal> {
    const { hotelId, category, promptKey, desiredLang } = opts;
    const categoryId = `${category}/${promptKey}`;

    // 1) leer registry (global)
    const registry = await readRegistry(categoryId);

    // 2) leer override (por hotel)
    const override = await getCategoryOverride(hotelId, categoryId);

    // 3) idioma final
    const lang =
        override?.preferLang ??
        desiredLang ??
        "es";

    const registryRouter = registry?.router ?? {};
    const registryRetriever = registry?.retriever ?? {};
    const registryRetrieverFilters = registryRetriever.filters;
    // 4) routing final
    const router = {
        category: override?.routerOverrideCategory ?? registryRouter?.category ?? registry?.routerCategory ?? category,
        promptKey: override?.routerOverridePromptKey ?? registryRouter?.promptKey ?? registry?.routerPromptKey ?? promptKey,
    };

    // 5) retriever final (merge simple)
    const baseFilters: Record<string, string> = {
        // aseguramos que si alguien no puso filtros, igual filtramos por la categoría
        category,
        promptKey,
    };
    const retriever = {
        topK: override?.retrieverOverrideTopK ?? registryRetriever?.topK ?? registry?.retrieverTopK ?? 6,
        filters: {
            ...(registryRetrieverFilters ?? {}),
            ...(override?.retrieverOverrideFilters ?? {}),
            ...baseFilters,
        },
    };


    let content: HotelContent | null = null;
    let publishedVersion: string | number | undefined;
    const sources: NonNullable<NonNullable<CategoryResolvedInternal["debug"]>["sources"]> = [];
    if (registry) sources.push("registry");
    if (override) sources.push("override");
    const valid = !override || (override.hotelId === hotelId && override.categoryId === categoryId);
    const enabled = valid && override?.enabled !== false && publicCategory(categoryId, registry);
    if (enabled) {
        for (const owner of new Set([hotelId, "system"])) {
            const local = owner === hotelId;
            const idx = await getCurrentVersionFromIndex(owner, category, promptKey, lang);
            if (!idx?.currentVersion) continue;
            sources.push("version_index");
            // A global index only authorizes global content. Preferences cannot activate a draft.
            const version = idx.currentVersion;
            if (local) publishedVersion = version;
            if (local && override?.preferContentId) {
                content = await getHotelContent(owner, category, promptKey, lang, version, override.preferContentId);
            }
            content ??= await getHotelContent(owner, category, promptKey, lang, version);
            if (content && "audience" in content && content.audience !== "public") throw new InvalidRegistry();
            if (content) {
                sources.push(local ? "hotel_content" : "fallback_system");
                break;
            }
        }
    }

    return {
        categoryId,
        hotelId,
        publishedVersion,
        enabled,
        registry: registry ?? undefined,
        override: override ?? undefined,
        router,
        retriever,
        lang,
        content: content
            ? {
                id: (content as any)._id ?? (content as any).id,
                hotelId: content.hotelId,
                category: content.category,
                promptKey: content.promptKey,
                lang: content.lang,
                version: content.version,
                type: content.type,
                title: (content as any).title,
                body: content.body,
                raw: content as any,
            }
            : undefined,
        debug: {
            reason: content ? "resolved" : "no-content",
            sources,
        },
    };
}
