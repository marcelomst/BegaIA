// Path: test/unit/hotelTextCollection.cql.spec.ts
import { expect, it, vi, beforeEach } from 'vitest';
import { saveOriginalTextChunksToAstra as save, getOriginalTextChunksFromAstra as read } from "@/lib/astra/hotelTextCollection";
const db = vi.hoisted(() => ({execute:vi.fn(),batch:vi.fn(),shutdown:vi.fn()}));
vi.mock("@/lib/astra/connection", () => ({ getCassandraClient: () => db }));
vi.mock("@/lib/auth/jwt", () => ({}));
const base = {hotelId:"a",originalName:"文.txt",version:"v1"};
const write = (textContent:string, key=base,replace=false) => save({...key,textContent,replace,uploader:"staff",uploadedAt:"2026-11-25T00:00:00Z"});
beforeEach(() => {
  const records = new Map<string,any>();
  db.execute.mockImplementation((query,params,opts) => {
    expect(query).toContain('"hotelId"=? AND "originalName"=? AND version=? ORDER BY "chunkIndex" ASC');
    expect(opts.prepare).toBe(true);
    return {rows:[...records.values()].filter(r => [r.hotelId,r.originalName,r.version].every((v,i)=>v===params[i])).reverse()};
  });
  db.batch.mockImplementation((statements,opts) => {
    expect(opts.prepare).toBe(true);
    for (const {query,params} of statements) {
      expect(query).not.toMatch(/category|promptKey|ALLOW FILTERING/);
      const [hotelId,originalName,version,chunkIndex,id,author,targetLang,textPart,uploadedAt,uploader] = params;
      const key = JSON.stringify(params.slice(0,4));
      if (query.startsWith("DELETE")) records.delete(key);
      else records.set(key,{hotelId,originalName,version,chunkIndex,id,author,targetLang,textPart,uploadedAt,uploader});
    }
  });
});
it.each([0,1,8000,8001,16001])("Unicode round trip for %i characters",async size=>{
  const text="🌊".repeat(size);
  await write(text);
  const rows=await read(base);
  expect(rows).toHaveLength(Math.max(1,Math.ceil(size/8000)));
  expect(rows.map(r=>r.textPart).join("")).toBe(text);
});
it("explicit replacement keeps identifiers, other tenants and versions",async()=>{
  const others=[{...base,hotelId:"b"},{...base,version:"v2"}];
  await write("x".repeat(8001));
  const id=(await read(base))[0].id;
  for (const key of others) await write("other",key);
  await expect(write("y")).rejects.toThrow("Explicit");
  await write("y",base,true);
  expect(await read(base)).toEqual([expect.objectContaining({textPart:"y",id})]);
  for (const key of others) expect((await read(key))[0].textPart).toBe("other");
});
