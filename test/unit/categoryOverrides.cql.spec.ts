// Path: test/unit/categoryOverrides.cql.spec.ts
import { expect, it, vi } from 'vitest';
const execute = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/jwt", () => ({}));
vi.mock("@/lib/astra/connection", () => ({
  getAstraDB: () => ({ collection: () => ({ findOne: () => { throw Error("Collection does not exist"); } }) }),
  getCassandraClient: () => ({ execute, shutdown: vi.fn() }),
}));
import { getCategoryOverride } from "@/lib/categories/resolveCategory";
it("binds both keys and retains quoted names and native filters", async () => {
  execute.mockImplementation((q,[hotelId,categoryId],opts) => {
    expect(q).toContain('"retrieverOverrideFilters"');
    expect(q).toContain('WHERE "hotelId"=? AND "categoryId"=?');
    expect(opts.prepare).toBe(true);
    return {rows:[{hotelId,categoryId,preferLang:hotelId,retrieverOverrideFilters:new Map([["hotelId",hotelId]])}]};
  });
  for (const hotel of ["a","b"]) expect(await getCategoryOverride(hotel,"amenities/parking"))
    .toMatchObject({hotelId:hotel,preferLang:hotel,retrieverOverrideFilters:{hotelId:hotel}});
});
it("distinguishes absence from provider failure", async () => {
  execute.mockResolvedValueOnce({rows:[]}).mockRejectedValueOnce(Error("denied"));
  expect(await getCategoryOverride("a","x/y")).toBeNull();
  await expect(getCategoryOverride("a","x/y")).rejects.toThrow("denied");
});
