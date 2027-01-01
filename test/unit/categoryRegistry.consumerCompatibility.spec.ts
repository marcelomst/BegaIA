// Path: test/unit/categoryRegistry.consumerCompatibility.spec.ts
import { expect, it, vi } from 'vitest';
import seed from "@/seeds/category_registry.json";
import { projectRegistry, restoreRegistry } from "@/lib/demoAstraBaseline/contract";
import { normalizeCategoryRegistry as normalize, pickTemplate, publicCategory, readRegistry } from "@/lib/categories/normalizeCategoryRegistry";
const execute = vi.hoisted(() => vi.fn());
vi.mock("@/lib/astra/connection", () => ({
  getAstraDB: () => ({ collection: () => ({ findOne: () => { throw Error("Collection does not exist"); } }) }),
  getCassandraClient: () => ({ execute, shutdown: vi.fn() }),
}));
vi.mock("@/lib/auth/jwt", () => ({}));

it("preserves 27 categories and 81 templates per representation", () => {
  expect(seed).toHaveLength(27);
  let count = 0;
  for (const source of seed) {
    const row = projectRegistry(source);
    expect(restoreRegistry(row)).toEqual(source);
    for (const input of [source, row, { ...source, templates: JSON.stringify(source.templates) },
        { ...row, templates: new Map(Object.entries(row.templates as object)),
          retrieverFilters: new Map(Object.entries(source.retriever.filters)) }]) {
      const result = normalize(input);
      expect(result.router).toEqual(source.router);
      expect(result.retriever).toEqual(source.retriever);
      expect(result.intents).toEqual(source.intents);
      expect(publicCategory(source.categoryId,result)).toBe(source.enabled && source.audience !== "internal");
      for (const [lang, template] of Object.entries(source.templates)) {
        const selected = pickTemplate(result.templates, lang);
        expect(selected?.lang).toBe(lang);
        expect(selected?.tpl).toMatchObject(template);
        count++;
      }
    }
  }
  expect(count).toBe(81 * 4);
});

it.each([{ templates:"{" }, { templates:{ es:"bad" } }, { templates:{ es:{ body:"x", audience:"?" } } },
  { templates:{ es:{ body:"x", audience:"internal" }, en:{ body:"y", audience:"public" } } },
  { intents:[5] }, { retrieverFilters:{ key:1 } }, { routerCategory:"wrong" }])("rejects malformed or conflicting metadata %j", input => {
  expect(() => normalize({ ...seed[0], ...input })).toThrow();
});

it("reads 81 exact language templates through prepared CQL and driver getters",async()=>{
  execute.mockImplementation((query,[id],opts)=>{
    expect(query).toContain('WHERE "categoryId"=?');
    expect(opts.prepare).toBe(true);
    const row=projectRegistry(seed.find(c=>c.categoryId===id)!);
    for (const k of ["templates","retrieverFilters"]) row[k]=new Map(Object.entries(row[k] as object));
    return {rows:[{get:(field:string)=>row[field]}]};
  });
  for (const item of seed) {
    const registry=await readRegistry(item.categoryId);
    for (const lang of ["es","en","pt"] as const) {
      expect(pickTemplate(registry?.templates,lang)?.tpl).toEqual({
        ...item.templates[lang], ...(item.audience ? {audience:item.audience} : {}),
      });
    }
  }
  expect(execute).toHaveBeenCalledTimes(27);
});
