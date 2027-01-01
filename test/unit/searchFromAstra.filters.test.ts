// Path: /root/begasist/test/unit/searchFromAstra.filters.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mocks
let capturedFilter: any = null;
let capturedOptions: any = null;

vi.mock('@/lib/astra/connection', () => {
    return {
        getHotelAstraCollection: vi.fn(async () => ({
            find: (filter: any, options: any = {}) => {
                capturedFilter = { ...(filter || {}) };
                capturedOptions = { ...(options || {}) };
                return {
                    toArray: async () => [{ ...filter, originalName: 'amenities_list.es.txt', text: 'chunk-1' }, { ...filter, originalName: 'amenities_list.es.txt', text: 'chunk-2' }],
                } as any;
            },
        })),
    };
});

vi.mock('@/lib/categories/resolveCategory', () => {
    return {
        resolveCategoryForHotel: vi.fn(async (opts: any) => ({
            categoryId: `${opts.category}/${opts.promptKey}`,
            hotelId: opts.hotelId,
            enabled: true,
            router: { category: opts.category, promptKey: opts.promptKey },
            retriever: {
                topK: 7,
                filters: {
                    category: opts.category,
                    promptKey: opts.promptKey,
                    version: 'v4',
                    status: 'active',
                    extra_ignored: 'x',
                },
            },
            lang: opts.desiredLang, publishedVersion: 'v4',
        })),
    };
});

import { getHotelAstraCollection } from "@/lib/astra/connection";
import { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";
import { lateralResolutionFailure } from "@/lib/kb/createLateralFactualAssessment";

import { searchFromAstra } from '@/lib/retrieval/index';

describe('searchFromAstra: merges registry/overrides filters and topK', () => {
    beforeEach(() => {
        capturedFilter = null;
        capturedOptions = null;
    });

    it('applies merged filters (whitelisted) and topK as limit, and resolved lang', async () => {
        const out = await searchFromAstra(
            'wifi',
            'hotelX',
            { category: 'amenities', promptKey: 'ev_charging' },
            'es'
        );

        expect(Array.isArray(out)).toBe(true);
        expect(capturedFilter).toBeTruthy();
        // base + merged
        expect(capturedFilter.hotelId).toBe('hotelX');
        expect(capturedFilter.category).toBe('amenities');
        expect(capturedFilter.promptKey).toBe('ev_charging');
        expect(capturedFilter.version).toBe('v4');
        // La publicación debe corresponder al idioma de la búsqueda.
        expect(capturedFilter.targetLang).toBe('es');
        // status no existe en metadata vectorial y no debe romper retrieval aunque registry lo declare
        expect((capturedFilter as any).status).toBeUndefined();
        // extra_ignored debe ser filtrado (no permitido)
        expect((capturedFilter as any).extra_ignored).toBeUndefined();

        // topK aplicado como limit
        expect(capturedOptions?.limit).toBe(7);
        // includeSimilarity al tener category/promptKey
        expect(capturedOptions?.includeSimilarity).toBe(true);
    });
});

const scope = { hotelId: "a", category: "amenities", promptKey: "amenities_list", targetLang: "es" };
const route = { category: scope.category, promptKey: scope.promptKey };
const terminal = {
    hotelId: "a", categoryId: "amenities/amenities_list", enabled: true, router: route,
    retriever: { topK: 7, filters: {} }, lang: "es", publishedVersion: "v4",
};
const focal = { createLateral: true };
const resolver = vi.mocked(resolveCategoryForHotel);

describe("FIX04 terminal authorization", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        capturedFilter = capturedOptions = null;
    });

    it.each([
        ["F04-07", { hotelId: "b" }, "tenant_mismatch"],
        ["F04-08", { categoryId: "amenities/parking" }, "incompatible_effective_route"],
        ["F04-09", { registry: { categoryId: "other" } }, "incompatible_effective_route"],
        ["F04-10", { override: { hotelId: "a", categoryId: "other" } }, "incompatible_effective_route"],
        ["F04-11", { router: undefined }, "incompatible_effective_route"],
        ["F04-12", { router: { ...route, promptKey: "parking" } }, "redirect_rejected"],
    ] as const)("%s rejects inconsistent terminal identity", async (_, patch, reason) => {
        const resolution = { ...terminal, ...patch } as Awaited<ReturnType<typeof resolveCategoryForHotel>>;
        expect(lateralResolutionFailure(resolution, scope, "terminal")).toBe(reason);
        resolver.mockResolvedValueOnce(resolution);
        await expect(searchFromAstra("wifi", "a", scope, "es", focal)).rejects.toThrow();
        expect(getHotelAstraCollection).not.toHaveBeenCalled();
        expect(capturedFilter).toBeNull();
    });

    it.each([
        ["F04-13", "system", scope, "es"], ["F04-13 empty", "", scope, "es"],
        ["F04-14 category", "a", { ...scope, category: "" }, "es"],
        ["F04-14 key", "a", { ...scope, promptKey: undefined }, "es"],
        ["F04-14 metadata", "a", { ...scope, promptKey: "wifi" }, "es"],
        ["F04-15 filter", "a", route, "es"], ["F04-15 argument", "a", scope, undefined],
        ["F04-16", "a", scope, "en"],
    ] as const)("%s rejects incomplete scope", async (_, hotelId, filters, lang) => {
        await expect(searchFromAstra("wifi", hotelId, filters, lang, focal)).rejects.toThrow();
        expect(resolver).not.toHaveBeenCalled();
        expect(getHotelAstraCollection).not.toHaveBeenCalled();
    });

    it.each([
        ["F04-21", { category: "reservation" }], ["F04-22", { promptKey: "parking" }],
        ["F04-25 tenant", { hotelId: ["a"] }], ["F04-25 category", { category: { $eq: "amenities" } }],
        ["F04-25 key", { promptKey: ["amenities_list"] }], ["F04-25 null", { targetLang: null }],
        ["F04-25 operator", { targetLang: { $in: ["es"] } }], ["F04-26 version", { version: { $ne: "" } }],
    ] as const)("%s refuses unsafe merge", async (_, filters) => {
        resolver.mockResolvedValueOnce({ ...terminal, retriever: { topK: 7, filters: filters as Record<string, string> } });
        await expect(searchFromAstra("wifi", "a", scope, "es", focal)).rejects.toThrow();
        expect(getHotelAstraCollection).not.toHaveBeenCalled();
        expect(capturedFilter).toBeNull();
    });

    it.each([scope, {}])("F04-17/23/24/26/27/28 exact identity and whitelist %j", async identity => {
        resolver.mockResolvedValueOnce({ ...terminal, retriever: {
            topK: 7, filters: { ...identity, version: "v4", status: "active", extra: "ignored" },
        } });
        const input = { ...scope };
        const pending = searchFromAstra("wifi", "a", input, "es", focal);
        input.targetLang = "en";
        expect(await pending).toEqual(["chunk-1", "chunk-2"]);
        expect(getHotelAstraCollection).toHaveBeenCalledExactlyOnceWith("a");
        expect(capturedFilter).toEqual({ ...scope, version: "v4" });
        expect(capturedOptions).toEqual({ includeSimilarity: true, limit: 7 });
    });

    it.each([undefined, {}, { createLateral: false }])("F04-48/49/50/51/53-56/59 ordinary options %j", async options => {
        const result = await searchFromAstra("wifi", "a", route, "ES", options);
        expect(result).toEqual(["chunk-1", "chunk-2"]);
        expect(capturedFilter).toEqual({ ...scope, version: "v4" });
        expect(capturedOptions).toEqual({ includeSimilarity: true, limit: 7 });
    });

    it("F04-52 incomplete ordinary identity still searches", async () => {
        await searchFromAstra("wifi", "a", { category: "amenities" }, "pt");
        expect(resolver).not.toHaveBeenCalled();
        expect(capturedFilter).toEqual({ hotelId: "a", category: "amenities", targetLang: "pt" });
    });

    it("F04-57 ordinary resolution failure cannot bypass audience and version checks", async () => {
        resolver.mockRejectedValueOnce(new Error("offline"));
        expect(await searchFromAstra("wifi", "a", route, "es")).toEqual([]);
        expect(capturedFilter).toBeNull();
        resolver.mockResolvedValueOnce(terminal);
        expect(await searchFromAstra("wifi", "a", route, "es")).toEqual(["chunk-1", "chunk-2"]);
        expect(capturedFilter).toEqual({ ...scope, version: "v4" });
    });
});
