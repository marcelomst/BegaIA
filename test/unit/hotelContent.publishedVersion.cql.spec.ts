// Path: test/unit/hotelContent.publishedVersion.cql.spec.ts
import { expect, it, vi } from 'vitest';
const execute = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/jwt", () => ({}));
vi.mock("@/lib/astra/connection", () => ({
  getAstraDB: () => ({ collection: () => ({ find: () => { throw Error("Collection does not exist"); }, findOne: () => { throw Error("Collection does not exist"); } }) }),
  getCassandraClient: () => ({ execute, shutdown: vi.fn() }),
}));
import { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";
import { listHotelContentVersions } from "@/lib/astra/hotelContent";
const scope = { hotelId:"a", category:"amenities", promptKey:"parking", desiredLang:"es" };
it.each(["v1","v2","v10","system","override","unpublishedPreference"])("reads only the published or preferred version %s", async tag => {
  execute.mockImplementation((q,[hotelId,category,promptKey,lang,version],opts) => {
    expect(opts.prepare).toBe(true);
    expect(q).not.toMatch(/ALLOW FILTERING/);
    if (q.includes("category_registry")) return {rows:[]};
    if (q.includes("category_overrides")) return {rows:["override","unpublishedPreference"].includes(tag) ? [{hotelId,categoryId:category,preferVersion:"v1"}] : []};
    expect(q).toContain('"hotelId"=? AND category=? AND "promptKey"=? AND lang=?');
    const key = {hotelId,category,promptKey,lang};
    if (q.includes("hotel_version_index")) return { rows:tag === "system" && hotelId === "a" ? [] :
        [{ ...key,currentVersion:tag.startsWith("v") ? tag : tag==="override" ? "v1" : "v2" }] };
    return { rows:["v1","v2","v10"].filter(v => !version || v === version).map(v => ({...key,version:v,body:hotelId+v})) };
  });
  const result = await resolveCategoryForHotel(scope);
  expect(result.content?.body).toBe(tag === "system" ? "systemv2" : "a"+(tag === "override" ? "v1" : tag === "unpublishedPreference" ? "v2" : tag));
  expect(await listHotelContentVersions("a","amenities","parking","es")).toHaveLength(3);
});
