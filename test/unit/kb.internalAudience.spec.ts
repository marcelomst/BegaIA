// Path: test/unit/kb.internalAudience.spec.ts
import { expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from "next/server";
import { POST as seed } from "@/app/api/category/seed-to-hotel/route";
import { POST as sync } from "@/app/api/hotel-content/sync-from-seed/route";
import { POST as hydrate } from "@/app/api/hotel-content/persist-hydrated/route";
import { POST as upload } from "@/app/api/hotels/upload-docs/route";
import { POST as vectorize } from "@/app/api/hotel-content/vectorize-one/route";
import { setCurrentVersionInIndex, selectFreeVersion } from "@/lib/astra/hotelVersionIndex";
import { POST as publish } from "@/app/api/kb/generate/route";
import { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";
import { upsertHotelContent } from "@/lib/astra/hotelContent";
import { loadDocumentFileForHotel as ingest, searchFromAstra as search } from "@/lib/retrieval";
const f=vi.hoisted(()=>({config:vi.fn(),read:vi.fn(),save:vi.fn(),insertOne:vi.fn(),find:vi.fn(),embed:vi.fn(),findOne:vi.fn(),storage:vi.fn(),generate:vi.fn()}));
vi.mock("@/lib/auth/jwt",()=>({verifyJWT:async(token:string)=>({hotelId:token==="demo"?"hotel999":"a",email:"manager@example.test",roleLevel:10})}));
vi.mock("@/lib/config/hotelConfig.server",()=>({getHotelConfig:f.config}));
vi.mock("@/lib/astra/bootstrap",()=>({assertAstraCollectionsExist:vi.fn()}));
vi.mock("@/lib/kb/generator",async load=>({...await load<typeof import("@/lib/kb/generator")>(),generateKbFilesFromTemplates:f.generate}));
vi.mock("@/lib/astra/hotelTextCollection",()=>({saveOriginalTextChunksToAstra:f.save,getOriginalTextChunksFromAstra:f.read}));
vi.mock("@langchain/openai",()=>({OpenAIEmbeddings:class {embedQuery=f.embed; constructor(opts:any){expect(opts.model).toBe("text-embedding-ada-002");}}}));
vi.mock("@/lib/astra/connection",()=>({
  getAstraDB:()=>({collection:f.storage}),
  getHotelAstraCollection:()=>({find:f.find}),
}));
const args={hotelId:"a",textContent:"Hello",originalName:"a.txt",targetLang:"es",versionOverride:"v2"};
const filters={category:"amenities",promptKey:"parking",targetLang:"es"};
const internal={category:"support",promptKey:"channel_manager"};
beforeEach(()=>{
  vi.clearAllMocks();
  f.config.mockImplementation(async(hotelId:string)=>({hotelId,hotelName:"Demo",defaultLanguage:"es"}));
  f.read.mockResolvedValue([]);
  f.save.mockReset();
  f.storage.mockImplementation((name:string)=>({insertOne:f.insertOne,findOne:(q:any)=>f.findOne(name,q)}));
  f.embed.mockResolvedValue(Array(1536).fill(0.1));
  f.findOne.mockImplementation((name,q)=>name==="hotel_version_index"?{...q,currentVersion:"v2"}:null);
});
it("blocks internal originals, embeddings, writes and exact public queries",async()=>{
  await expect(ingest({...args,enforcedCategory:internal.category,enforcedPromptKey:internal.promptKey})).rejects.toThrow();
  expect(await search("x","a",internal)).toEqual([]);
  for (const call of [f.save,f.embed,f.insertOne,f.find]) expect(call).not.toHaveBeenCalled();
});
it("filters previously stored internal, foreign, unidentified and stale vectors",async()=>{
  const row={...filters,hotelId:"a",originalName:"parking.es.txt",text:"ok",version:"v2"};
  f.find.mockReturnValue({toArray:async()=>[row,{...row,...internal},{...row,hotelId:"b"},{text:"unknown"},
    {...row,version:"v10"},{...row,metadata:{audience:"internal"}}]});
  expect(await search("x","a")).toEqual(["ok"]);
});
it("uses exact published version and vector contract",async()=>{
  f.findOne.mockResolvedValue(null);
  await ingest({...args,enforcedCategory:filters.category,enforcedPromptKey:filters.promptKey});
  const expected={...filters,hotelId:"a",originalName:"a.txt",version:"v2"};
  expect(f.save).toHaveBeenCalledWith(expect.objectContaining({
    hotelId:"a",version:"v2",targetLang:"es",originalName:"a.txt",textContent:"Hello",
  }));
  expect(f.insertOne.mock.calls[0][0]).toMatchObject({...expected,sourceVersion:"v2",vectorVersion:"v2"});
  expect(f.insertOne.mock.calls[0][0].$vector).toHaveLength(1536);
  f.findOne.mockImplementation((name,q)=>name==="hotel_version_index"?{...q,currentVersion:"v2"}:null);
  f.find.mockReturnValue({toArray:async()=>[]});
  await search("x","a",{...filters,originalName:"a.txt"});
  expect(f.find).toHaveBeenCalledWith(expected,expect.anything());
  await search("x","a",{...filters,version:"v10"});
  expect(f.find).toHaveBeenCalledTimes(1);
});
it("rejects unreadable audience",async()=>{
  f.findOne.mockImplementation((name,q)=>({...q,templates:{es:"broken"}}));
  expect(await search("x","a",filters)).toEqual([]);
  expect(f.find).not.toHaveBeenCalled();
});
it("does not infer public audience for unclassified originals",async()=>{
  await expect(ingest(args)).rejects.toThrow();
  expect(f.save).not.toHaveBeenCalled();
  expect(f.embed).not.toHaveBeenCalled();
});
it("blocks public retrieval when registry storage fails",async()=>{
  f.findOne.mockRejectedValueOnce(Error("forbidden"));
  expect(await search("x","a",filters)).toEqual([]);
  expect(f.find).not.toHaveBeenCalled();
});
it.each(["es","en","pt","it"])("keeps the historical language filter with identifiable vectors %s",async lang=>{
  f.find.mockImplementation(q=>({toArray:async()=>["es","en","pt"].map(targetLang=>({
    ...filters,hotelId:"a",version:"v2",targetLang,originalName:"parking."+targetLang+".txt",text:targetLang
  })).filter(row=>!q.targetLang||q.targetLang===row.targetLang)}));
  expect(await search("x","a",{category:filters.category},lang)).toEqual(lang==="it"?["es","en","pt"]:[lang]);
});

it("does not insert incompatible vectors",async()=>{
  f.findOne.mockResolvedValue(null);
  f.embed.mockResolvedValueOnce(Array(5).fill(0));
  await expect(ingest({...args,enforcedCategory:"amenities",enforcedPromptKey:"parking"})).rejects.toThrow("Invalid vector");
  expect(f.insertOne).not.toHaveBeenCalled();
});

const route = {hotelId:"a",category:filters.category,promptKey:filters.promptKey,desiredLang:"es"};
const vector = {hotelId:"a", ...filters, originalName:"parking.es.txt", version:"v2", text:"public"};
async function checkVisibility(expected:string[]) {
  expect(await search("x","a",filters,"es")).toEqual(expected);
  expect(await search("x","a",{},"es")).toEqual(expected);
}

it.each([
  [true, undefined, true], [true,true,true], [true,false,false], [false,true,false], [false,undefined,false],
] as const)("B01 registry %s override %s enabled %s",async(global,override,enabled)=>{
  f.find.mockReturnValue({toArray:async()=>[vector]});
  f.findOne.mockImplementation((name,q)=>{
    if(name==="category_registry") return {...q,enabled:global};
    if(name==="category_overrides") return override==null?null:{...q,enabled:override};
    if(name==="hotel_version_index") return {...q,currentVersion:"v2"};
    if(name==="hotel_content") return {...q,body:"public"};
    return null;
  });
  const result=await resolveCategoryForHotel(route);
  expect(result.enabled).toBe(enabled);
  expect(result.content?.body).toBe(enabled?"public":undefined);
  expect(await search("x","a",filters,"es")).toEqual(enabled?["public"]:[]);
  if(!enabled) expect(f.find).not.toHaveBeenCalled();
  expect(await search("x","a",{},"es")).toEqual(enabled?["public"]:[]);
  if(!enabled) expect(f.findOne.mock.calls.some(([name])=>["hotel_version_index","hotel_content"].includes(name))).toBe(false);
});

it.each([
  {sourceVersion:"v1"}, {vectorVersion:"v1"}, {metadata:{version:"v1"}},
  {metadata:{hotelId:"b"}}, {metadata:{audience:"internal"}}, {doc_json:{metadata:{sourceVersion:"v1"}}},
  {metadata:{vectorVersion:"v10"}}, {version:undefined}, {targetLang:"en"}, {hotelId:"b"},
])("B03 rejects contradictory or incomplete identity %j",async patch=>{
  f.find.mockReturnValue({toArray:async()=>[
    {...vector,sourceVersion:"v2",vectorVersion:"v2"},
    {...vector,text:"legacy",$similarity:0.99},
    {...vector,...patch,text:"unsafe"},
  ]});
  await checkVisibility(["public","legacy"]);
});

it.each(["missing","error","foreign","wrongLanguage","contradiction","globalOnly"])("B02 refuses %s activation",async mode=>{
  f.find.mockReturnValue({toArray:async()=>[vector]});
  f.findOne.mockImplementation((name,q)=>{
    if(name==="hotel_content") return {...q,body:"global"};
    if(name!=="hotel_version_index") return null;
    if(mode==="error") throw Error("denied");
    if(mode==="missing" || (mode==="globalOnly" && q.hotelId!=="system")) return null;
    return {...q,currentVersion:"v2",...(mode==="foreign"?{hotelId:"b"}:mode==="wrongLanguage"?{lang:"en"}:
      mode==="contradiction"?{currentVersionTag:"v1"}:{})};
  });
  await checkVisibility([]);
  if(mode==="globalOnly") {
    const resolution=await resolveCategoryForHotel(route);
    expect(resolution.content?.hotelId).toBe("system");
    expect(resolution.publishedVersion).toBeUndefined();
  }
});

// Only provider storage, the generator input and embeddings are synthetic.
// Run the handler, ingestion, content/index writes, resolver and both retrieval paths.
function memoryStore(){
  type Row=Record<string,any>;
  const vectors:Row[]=[], contents:Row[]=[], indexes:Row[]=[];
  const originals:Row[]=[];
  const state={failure:"",vectors,contents,indexes,originals};
  const match=(row:Row,q:Row)=>Object.entries(q).every(([k,v])=>row[k]===v);
  f.save.mockImplementation(async doc=>originals.push({...doc,chunkIndex:0,textPart:doc.textContent}));
  f.read.mockImplementation(async q=>originals.filter(row=>match(row,q)));
  f.find.mockImplementation(q=>({toArray:async()=>vectors.filter(row=>match(row,q))}));
  f.storage.mockImplementation((name:string)=>{
    if(name==="category_registry") return {findOne:async(q:Row)=>({...q,enabled:true,audience:"public"})};
    if(name==="category_overrides") return {findOne:async()=>null};
    const rows=({hotel999_collection:vectors,a_collection:vectors,hotel_content:contents,hotel_version_index:indexes} as Record<string,Row[]>)[name];
    if(!rows) throw Error("Unexpected storage");
    return {
      find:f.find,
      findOne:async(q:Row)=>{
        if(state.failure==="read:"+name) throw Error("provider unavailable");
        return rows.find(row=>match(row,q))??null;
      },
      insertOne:async(row:Row)=>{
        if(state.failure===name) throw Error("simulated failure");
        const _id=row._id??String(rows.length);
        if(rows.some(r=>r._id===_id)) throw Error("duplicate");
        rows.push({...row,_id});
        return {insertedId:_id};
      },
      updateOne:async(q:Row,update:Row)=>{
        if(state.failure===name) throw Error("simulated failure");
        Object.assign(rows.find(row=>match(row,q))!,update.$set);
        return {matchedCount:1};
      },
    };
  });
  return state;
}
async function publication(text:string){
  f.generate.mockReturnValue({"amenities/parking.es.txt":text});
  return publish(new NextRequest("http://localhost/api/kb/generate",{
    method:"POST",headers:{authorization:"Bearer fixture"},
    body:JSON.stringify({hotelId:"a",upload:true,autoEnrich:false}),
  }));
}
it.each(["hotel_content","hotel_version_index"])("B02 first publication fails at %s",async failure=>{
  const store=memoryStore();
  store.failure=failure;
  expect((await publication("draft")).status).toBe(500);
  expect(store.vectors.map(v=>v.text)).toEqual(["draft"]);
  expect(store.contents).toHaveLength(failure==="hotel_content"?0:1);
  expect(store.indexes).toHaveLength(0);
  expect((await resolveCategoryForHotel(route)).content).toBeUndefined();
  await checkVisibility([]);
  store.failure="";
  expect((await publication("released")).status).toBe(200);
  expect(store.indexes[0].currentVersion).toBe("v2");
  await checkVisibility(["released"]);
});
it.each(["hotel_content","hotel_version_index"])("B02 preserves active content after %s fails",async failure=>{
  const store=memoryStore();
  expect((await publication("live")).status).toBe(200);
  await checkVisibility(["live"]);
  store.failure=failure;
  expect((await publication("draft")).status).toBe(500);
  expect(store.vectors.map(v=>v.text)).toEqual(["live","draft"]);
  expect(store.indexes[0].currentVersion).toBe("v1");
  expect((await resolveCategoryForHotel(route)).content?.body).toBe("live");
  await checkVisibility(["live"]);
});
it("B02 protects active content and vector IDs from replacement",async()=>{
  const store=memoryStore();
  expect((await publication("live")).status).toBe(200);
  await expect(ingest({...args,originalName:"parking.es.txt",versionOverride:"v1",
    enforcedCategory:"amenities",enforcedPromptKey:"parking"})).rejects.toThrow("occupied");
  await expect(upsertHotelContent({...store.contents[0],body:"replacement"} as any)).rejects.toThrow("protected");
  expect(store.contents[0].body).toBe("live");
  await checkVisibility(["live"]);
});
it("B02 direct upload stays private until indexed and cannot join a different publication",async()=>{
  const store=memoryStore();
  const uploaded=await ingest({...args,versionOverride:undefined,enforcedCategory:"amenities",enforcedPromptKey:"parking"});
  expect(store.vectors).toHaveLength(1);
  await checkVisibility([]);
  store.indexes.push({hotelId:"a",category:"amenities",promptKey:"parking",lang:"es",currentVersion:uploaded.version});
  await checkVisibility(["Hello"]);
  expect((await publication("next")).status).toBe(200);
  await checkVisibility(["next"]);
});

it("B02 does not replace an existing deterministic vector on duplicate insert",async()=>{
  const store=memoryStore();
  store.vectors.push({_id:"occupied",...vector});
  const storage=f.storage.getMockImplementation()!;
  const replaceOne=vi.fn();
  f.storage.mockImplementation(name=>name==="a_collection" ? {
    findOne:async()=>null, insertOne:async()=>{throw Error("duplicate ID");}, replaceOne,
  } : storage(name));
  expect((await publication("draft")).status).toBe(500);
  expect(replaceOne).not.toHaveBeenCalled();
  expect(store.vectors[0].text).toBe("public");
  expect(store.indexes).toHaveLength(0);
  await checkVisibility([]);
});

it("B02 cannot use a request version or a filter to activate orphaned vectors",async()=>{
  const store=memoryStore();
  store.vectors.push(vector);
  expect(await search("x","a",{...filters,version:"v2"},"es")).toEqual([]);
  expect(await search("x","a",{version:"v2"},"es")).toEqual([]);
});

it("B02 preserves indexed vectorization and rejects a second attempt on the same version",async()=>{
  const store=memoryStore();
  const identity={hotelId:"a",category:"amenities",promptKey:"parking",lang:"es"};
  store.indexes.push({...identity,currentVersion:"v2"});
  store.contents.push({...identity,version:"v2",body:"Hello"});
  const single={...args,enforcedCategory:"amenities",enforcedPromptKey:"parking",
    metadata:{sourceVersion:"v2",fromHotelContent:true}};
  await ingest(single);
  await expect(ingest({...single,textContent:"different"})).rejects.toThrow("occupied");
  await checkVisibility(["Hello"]);
});

// B02-R1: all routes share the same physical rows, even after failed publication.
const demoScope = {hotelId:"hotel999", category:"amenities", promptKey:"amenities_list", lang:"es"};
const demoFilter = {category:"amenities", promptKey:"amenities_list", targetLang:"es"};
const handlers = [
  ["seed-to-hotel",seed], ["sync-from-seed",sync], ["persist-hydrated",hydrate],
] as const;
function adminRequest(fields:Record<string,unknown> = {}) {
  return new NextRequest("http://localhost/api/", {
    method:"POST", headers:{authorization:"Bearer demo"},
    body:JSON.stringify({hotelId:"hotel999",categoryId:"amenities/amenities_list",lang:"es",...fields}),
  });
}
async function uploadDraft() {
  const form=new FormData();
  form.set("hotelId","hotel999");
  form.set("category","amenities");
  form.set("promptKey","amenities_list");
  form.set("file",new Blob(["BORRADOR"],{type:"text/plain"}),"manual.txt");
  const response=await upload(new NextRequest("http://localhost/api/hotels/upload-docs",{
    method:"POST",headers:{authorization:"Bearer demo"},body:form,
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({version:"v1"});
}
async function visibleDemo(expected:string[]) {
  for (const query of [demoFilter,{}]) {
    expect(await search("x","hotel999",query,"es")).toEqual(expected);
  }
}
for (const [name,handler] of handlers) {
  it.each(["direct","hotel_content","hotel_version_index"])("B02-R1 "+name+" isolates pending %s",async source=>{
    const store=memoryStore();
    if(source==="direct") await uploadDraft();
    else {
      store.failure=source;
      f.generate.mockReturnValue({"amenities/amenities_list.es.txt":"BORRADOR"});
      expect((await publish(adminRequest({upload:true}))).status).toBe(500);
      store.failure="";
    }
    expect(store.indexes).toHaveLength(0);
    expect(store.vectors).toHaveLength(1);
    expect(store.vectors[0]).toMatchObject({...demoFilter,hotelId:"hotel999",version:"v1",text:"BORRADOR"});
    expect(store.contents).toHaveLength(source==="hotel_version_index"?1:0);
    await visibleDemo([]);
    const previous=structuredClone(store);
    const explicit=await handler(adminRequest({version:"v1",overrideBody:"PUBLICADO"}));
    expect(explicit.status).toBe(409);
    expect(store).toEqual(previous);
    await visibleDemo([]);
    const automatic=await handler(adminRequest({overrideBody:"PUBLICADO"}));
    expect(automatic.status).toBe(200);
    expect(await automatic.json()).toMatchObject({ok:true,version:"v2"});
    expect(store.indexes).toMatchObject([{...demoScope,currentVersion:"v2"}]);
    expect(store.originals).toEqual(previous.originals);
    expect(store.vectors).toEqual(previous.vectors);
    expect(store.contents.slice(0,-1)).toEqual(previous.contents);
    const current=store.contents.at(-1)!;
    expect(current).toMatchObject({...demoScope,version:"v2"});
    expect(current.body.trim()).toBeTruthy();
    expect(current.body).not.toContain("BORRADOR");
    expect((await resolveCategoryForHotel({...demoScope,desiredLang:"es"})).content?.body).toBe(current.body);
    await visibleDemo([]); // Text is published, but no vectors for v2 yet.
  });
  it("B02-R1 "+name+" supports explicit free versions and protects the active one",async()=>{
    const store=memoryStore();
    expect((await handler(adminRequest({version:"v4"}))).status).toBe(200);
    const before=structuredClone(store);
    expect((await handler(adminRequest({version:"v4"}))).status).toBe(409);
    expect(store).toEqual(before);
    store.failure="read:hotel999_collection";
    expect((await handler(adminRequest())).status).toBe(500);
    store.failure="";
    expect(store).toEqual(before);
  });
}

it("B02-R1 vectorizes the new indexed text without exposing the old vector",async()=>{
  const store=memoryStore();
  await uploadDraft();
  expect((await seed(adminRequest({overrideBody:"PUBLICADO"}))).status).toBe(200);
  await visibleDemo([]);
  expect((await vectorize(adminRequest({version:"v2"}))).status).toBe(200);
  expect(store.vectors.map(v=>[v.version,v.text])).toEqual([["v1","BORRADOR"],["v2","PUBLICADO"]]);
  await visibleDemo(["PUBLICADO"]);
  store.failure="hotel_version_index";
  expect((await sync(adminRequest())).status).toBe(500);
  expect(store.indexes[0].currentVersion).toBe("v2");
  await visibleDemo(["PUBLICADO"]);
});

it("B02-R1 the common setter refuses cross activation even when a caller bypasses selection",async()=>{
  const store=memoryStore();
  await uploadDraft();
  const doc={...demoScope,version:"v1",type:"standard" as const,body:"PUBLICADO"};
  await expect(upsertHotelContent(doc)).rejects.toThrow();
  expect(store.contents).toHaveLength(0);
  store.contents.push(doc);
  await expect(setCurrentVersionInIndex({...demoScope,currentVersion:"v1"})).rejects.toThrow();
  expect(store.indexes).toHaveLength(0);
  await visibleDemo([]);
});

it("B02-R1 validates every vector even when the original agrees with the proposed body",async()=>{
  const store=memoryStore();
  await uploadDraft();
  store.contents.push({...demoScope,version:"v1",body:"BORRADOR"});
  store.vectors[0].text="UNRELATED";
  await expect(setCurrentVersionInIndex({...demoScope,currentVersion:"v1"})).rejects.toThrow();
  expect(store.indexes).toHaveLength(0);
  await visibleDemo([]);
});

it("B02-R1 keeps automatic occupancy scoped to hotel, category, prompt and language",async()=>{
  memoryStore();
  await uploadDraft();
  expect(await selectFreeVersion(demoScope)).toBe("v2");
  for(const change of [{hotelId:"a"},{category:"other"},{promptKey:"parking"},{lang:"pt"}]) {
    expect(await selectFreeVersion({...demoScope,...change})).toBe("v1");
  }
});

it("B02-R1 skips orphaned originals, text-only drafts and preserves prior data",async()=>{
  const store=memoryStore();
  store.originals.push({hotelId:"hotel999",originalName:"amenities_list.es.txt",version:"v1",targetLang:"es",textPart:"orphan"});
  store.contents.push({...demoScope,version:"v2",body:"unpublished"});
  const previous=structuredClone(store);
  for (const version of ["v1","v2","v03","bad",null]) {
    expect((await seed(adminRequest({version}))).status).toBe(409);
    expect(store).toEqual(previous);
  }
  expect((await seed(adminRequest())).status).toBe(200);
  expect(store.indexes[0].currentVersion).toBe("v3");
  expect(store.originals).toEqual(previous.originals);
  expect(store.contents[0]).toEqual(previous.contents[0]);
});

it.each([false,true])("B02-R1 explicit ingestion cannot attach foreign text to a stored version, active=%s",async active=>{
  const store=memoryStore();
  store.contents.push({...demoScope,version:"v1",body:"PUBLICADO"});
  if(active) store.indexes.push({...demoScope,currentVersion:"v1"});
  await expect(ingest({hotelId:"hotel999",enforcedCategory:"amenities",enforcedPromptKey:"amenities_list",
    originalName:"amenities_list.es.txt",targetLang:"es",textContent:"BORRADOR",versionOverride:"v1",
    metadata:{fromHotelContent:true,sourceVersion:"v1"}})).rejects.toThrow("occupied");
  expect(store.originals).toHaveLength(0);
  expect(store.vectors).toHaveLength(0);
  await visibleDemo([]);
});

it("B02-R1 publishes all 25 generated hotel999 documents through the real write and activation paths",async()=>{
  const store=memoryStore();
  const {SYNTHETIC_HOTEL_CONFIG}=await import("@/lib/demoAstraBaseline/manifest");
  const generator=await vi.importActual<typeof import("@/lib/kb/generator")>("@/lib/kb/generator");
  f.config.mockResolvedValue(structuredClone(SYNTHETIC_HOTEL_CONFIG));
  f.generate.mockImplementationOnce(generator.generateKbFilesFromTemplates);
  const response=await publish(adminRequest({upload:true,autoEnrich:false}));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ok:true,uploaded:25});
  expect(store.indexes).toHaveLength(25);
  expect(store.contents).toHaveLength(25);
  expect(store.originals).toHaveLength(25);
  for(const {hotelId,category,promptKey,lang,currentVersion} of store.indexes){
    expect({hotelId,lang,currentVersion}).toEqual({hotelId:"hotel999",lang:"es",currentVersion:"v1"});
    const matching=store.vectors.filter(v=>v.hotelId===hotelId && v.category===category &&
      v.promptKey===promptKey && v.targetLang===lang && v.version===currentVersion);
    expect(matching.length).toBeGreaterThan(0);
    expect(await search("x",hotelId,{category,promptKey,targetLang:lang},lang)).toEqual(matching.map(v=>v.text));
  }
  expect(await search("x","hotel999",{},"es")).toEqual(store.vectors.map(v=>v.text));
});

it("B02-R1 refuses a vector whose wrapped retrieval text differs from its original",async()=>{
  const store=memoryStore();
  await uploadDraft();
  store.contents.push({...demoScope,version:"v1",body:"BORRADOR"});
  store.vectors[0].document={...demoFilter,text:"OTRA PUBLICACIÓN"};
  await expect(setCurrentVersionInIndex({...demoScope,currentVersion:"v1"})).rejects.toThrow();
  expect(store.indexes).toHaveLength(0);
  await visibleDemo([]);
});

it("B02-R1 prevents a nested document from overriding the active source during vectorization",async()=>{
  const store=memoryStore();
  expect((await seed(adminRequest({overrideBody:"PUBLICADO"}))).status).toBe(200);
  const previous=structuredClone(store);
  await expect(ingest({hotelId:"hotel999",enforcedCategory:"amenities",enforcedPromptKey:"amenities_list",
    originalName:"amenities_list.es.txt",targetLang:"es",textContent:"PUBLICADO",versionOverride:"v1",
    metadata:{fromHotelContent:true,sourceVersion:"v1",document:{text:"BORRADOR"}}})).rejects.toThrow();
  expect(store).toEqual(previous);
  await visibleDemo([]);
});

it("B02-R1 preserves system fallback without authorizing a local pending vector",async()=>{
  const store=memoryStore();
  const global={...demoScope,hotelId:"system"};
  store.contents.push({...global,version:"v1",body:"GLOBAL"});
  store.indexes.push({...global,currentVersion:"v1"});
  await uploadDraft();
  const resolved=await resolveCategoryForHotel({...demoScope,desiredLang:"es"});
  expect(resolved.content).toMatchObject({...global,body:"GLOBAL"});
  expect(resolved.publishedVersion).toBeUndefined();
  await visibleDemo([]);
  expect((await seed(adminRequest({overrideBody:"PUBLICADO"}))).status).toBe(200);
  expect(store.indexes).toMatchObject([{...global,currentVersion:"v1"},{...demoScope,currentVersion:"v2"}]);
  expect(store.contents[0]).toMatchObject({...global,body:"GLOBAL"});
  await visibleDemo([]);
});

it.each(["hotel_content","hotel_version_index","original"])("B02-R1 fails closed when reading %s fails",async source=>{
  const store=memoryStore();
  if(source==="original") f.read.mockRejectedValueOnce(Error("provider unavailable"));
  else store.failure="read:"+source;
  const before=structuredClone(store);
  expect((await seed(adminRequest())).status).toBe(500);
  expect(store).toEqual(before);
});

// The physical query matches only top-level fields. Retrieval also receives
// over-inclusive results so a mock filter cannot make these checks pass.
const publishedVector = {
  hotelId:"hotel999", ...demoFilter, version:"v1", originalName:"amenities_list.es.txt", text:"PUBLICADO",
};
for (const [name, handler] of handlers) {
  it.each(["explicit","automatic"])("B02-R1 canonical "+name+" excludes distributed identity (%s)",async mode=>{
    const store=memoryStore();
    const pending={
      hotelId:"hotel999",targetLang:"es",text:"PUBLICADO",
      document:{...demoFilter,version:"v1",text:"BORRADOR"},
    };
    store.vectors.push(pending);
    const before=structuredClone(store.vectors);
    const delivered=overinclusiveRetrieval(store);
    await visibleDemo([]);
    expect(delivered).toHaveBeenCalled();
    const response=await handler(adminRequest({overrideBody:"PUBLICADO",...(mode==="explicit"?{version:"v1"}:{})}));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ok:true,version:"v1"});
    expect(store.indexes).toMatchObject([{...demoScope,currentVersion:"v1"}]);
    expect(store.contents).toMatchObject([{...demoScope,version:"v1"}]);
    const resolved=await resolveCategoryForHotel({...demoScope,desiredLang:"es"});
    expect(resolved.content?.body).toBe(store.contents[0].body);
    expect(resolved.content?.body?.trim()).toBeTruthy();
    expect(resolved.content?.body).not.toContain("BORRADOR");
    delivered.mockClear();
    await visibleDemo([]);
    expect(delivered).toHaveBeenCalledTimes(2);
    expect(store.vectors).toEqual(before);
  });
}

it("B02-R1 canonical rejects contradictory nested text on a previously activated physical vector",async()=>{
  const store=memoryStore();
  expect((await seed(adminRequest({overrideBody:"PUBLICADO"}))).status).toBe(200);
  expect((await vectorize(adminRequest({version:"v1"}))).status).toBe(200);
  await visibleDemo(["PUBLICADO"]);
  expect(store.vectors[0]).toMatchObject(publishedVector);
  store.vectors[0].document={...publishedVector,text:"BORRADOR"};
  const before=structuredClone(store);
  await visibleDemo([]);
  expect(await selectFreeVersion(demoScope)).toBe("v2");
  await expect(setCurrentVersionInIndex({...demoScope,currentVersion:"v1"})).rejects.toThrow();
  expect(store).toEqual(before);
});

it.each([
  ["flat",publishedVector,true],
  ["SDK WithSim",{...publishedVector,$similarity:0.99},true],
  ["SDK record with coherent stored document",{...publishedVector,document:{...publishedVector},$similarity:0.99},true],
  ["invalid text declaration",{...publishedVector,text:undefined,pageContent:"PUBLICADO"},false],
  ["coherent nested",{...publishedVector,document:{...publishedVector}},true],
  ["metadata",{...publishedVector,metadata:{...demoFilter,audience:"public",sourceVersion:"v1"},
    doc_json:{pageContent:"PUBLICADO",metadata:{categoryId:"amenities/amenities_list",vectorVersion:"v1"}}},true],
  ["missing original",{...publishedVector,originalName:undefined},false],
  ["missing physical category",{...publishedVector,category:undefined,metadata:demoFilter},false],
  ["split identity",{hotelId:"hotel999",targetLang:"es",document:publishedVector},false],
  ["ambiguous wrapper",{_id:"physical",document:publishedVector},false],
  ["conflicting text",{...publishedVector,document:{text:"BORRADOR"}},false],
  ["conflicting pageContent",{...publishedVector,doc_json:{pageContent:"BORRADOR"}},false],
  ["nested version",{...publishedVector,document:{version:"v2"}},false],
  ["nested tenant",{...publishedVector,document:{metadata:{hotelId:"other"}}},false],
  ["nested audience",{...publishedVector,metadata:{document:{metadata:{audience:"internal"}}}},false],
  ["nested source",{...publishedVector,document:{doc_json:{metadata:{sourceVersion:"v2"}}}},false],
  ["nested original",{...publishedVector,metadata:{originalName:"different.txt"}},false],
  ["nested category",{...publishedVector,document:{categoryId:"amenities/parking"}},false],
] as const)("B02-R1 canonical representation %s",async(_,row,allowed)=>{
  const store=memoryStore();
  store.indexes.push({...demoScope,currentVersion:"v1"});
  store.contents.push({...demoScope,version:"v1",body:"PUBLICADO"});
  const delivered=vi.fn(async()=>[row]);
  f.find.mockReturnValue({toArray:delivered});
  await visibleDemo(allowed?["PUBLICADO"]:[]);
  expect(delivered).toHaveBeenCalledTimes(2);
});

it("B02-R1 canonical accepts historical pageContent with complete physical identity",async()=>{
  const store=memoryStore();
  store.indexes.push({...demoScope,currentVersion:"v1"});
  store.contents.push({...demoScope,version:"v1",body:"PUBLICADO"});
  const {text,...identity}=publishedVector;
  store.vectors.push({...identity,pageContent:text});
  await visibleDemo(["PUBLICADO"]);
});

it("B02-R1 canonical transport preserves the same physical key for occupancy, activation and retrieval",async()=>{
  const store=memoryStore();
  await uploadDraft();
  const storage=f.storage.getMockImplementation()!;
  // Simulate the SDK extracting the HTTP response at the operation boundary.
  const find=f.find.getMockImplementation()!;
  f.find.mockImplementation((query,options)=>({toArray:async()=>{
    const documents=await find(query).toArray();
    const response={data:{documents}};
    return response.data.documents.map((row:Record<string,unknown>)=>
      options?.includeSimilarity ? {...row,$similarity:0.98} : row);
  }}));
  f.storage.mockImplementation(name=>{
    const collection=storage(name);
    if(name!=="hotel999_collection") return collection;
    return {...collection,findOne:async(query:Record<string,unknown>)=>{
      const response={data:{document:await collection.findOne(query)}};
      return response.data.document;
    }};
  });
  expect(await selectFreeVersion(demoScope)).toBe("v2");
  await expect(selectFreeVersion(demoScope,"v1")).rejects.toThrow();
  await visibleDemo([]);
  const doc={...demoScope,version:"v1",type:"standard" as const,body:"BORRADOR"};
  await upsertHotelContent(doc);
  await setCurrentVersionInIndex({...demoScope,currentVersion:"v1"});
  expect(store.indexes).toMatchObject([{...demoScope,currentVersion:"v1"}]);
  await visibleDemo(["BORRADOR"]); // Explicitly published here with matching original and chunk ID.
});

function overinclusiveRetrieval(store:ReturnType<typeof memoryStore>) {
  // Occupancy and activation query the real top-level keys. Both searches
  // receive every stored row, even those a provider filter would discard.
  const physicalFind=f.find.getMockImplementation()!;
  const storage=f.storage.getMockImplementation()!;
  f.storage.mockImplementation(name=>{
    const collection=storage(name);
    return name==="hotel999_collection" ? {...collection,find:physicalFind} : collection;
  });
  const delivered=vi.fn(async()=>store.vectors);
  f.find.mockReturnValue({toArray:delivered});
  return delivered;
}

const pendingDocument={...publishedVector,text:"BORRADOR"};
it.each([
  ["simple",{document:pendingDocument}],
  ["numeric similarity",{document:pendingDocument,similarity:0.93}],
  ["invalid similarity",{document:pendingDocument,similarity:{audience:"internal"}}],
  ["physical id",{_id:"physical",document:pendingDocument}],
  ["double",{document:{document:pendingDocument}}],
  ["SDK score imitation",{document:pendingDocument,$similarity:0.93}],
] as const)("B02-R1 physical wrapper %s cannot gain publication authority",async(_,row)=>{
  const store=memoryStore();
  store.vectors.push(structuredClone(row));
  const delivered=overinclusiveRetrieval(store);
  await visibleDemo([]);
  expect(delivered).toHaveBeenCalled();
  expect(await selectFreeVersion(demoScope)).toBe("v1");
  expect(await selectFreeVersion(demoScope,"v1")).toBe("v1");
  const response=await seed(adminRequest({overrideBody:"PUBLICADO"}));
  expect(response.status).toBe(200);
  expect(store.contents).toMatchObject([{...demoScope,version:"v1",body:"PUBLICADO"}]);
  expect(store.indexes).toMatchObject([{...demoScope,currentVersion:"v1"}]);
  expect(store.vectors).toEqual([row]);
  delivered.mockClear();
  await visibleDemo([]);
  expect(delivered).toHaveBeenCalledTimes(2);
  expect((await vectorize(adminRequest({version:"v1"}))).status).toBe(200);
  await visibleDemo(["PUBLICADO"]);
  expect(store.vectors).toHaveLength(2);
  expect(store.vectors[0]).toEqual(row);

  // Even if the provider over-returns the imitation on an exact lookup,
  // it cannot stand in for a matching physical row at either write guard.
  const storage=f.storage.getMockImplementation()!;
  f.storage.mockImplementation(name=>name==="hotel999_collection"
    ? {findOne:async()=>row,find:()=>({toArray:delivered})} : storage(name));
  const before=structuredClone(store);
  await expect(selectFreeVersion(demoScope)).rejects.toThrow();
  await expect(setCurrentVersionInIndex({...demoScope,currentVersion:"v1"})).rejects.toThrow();
  expect(store).toEqual(before);
});

it.each([
  {similarity:{audience:"internal"}}, {$similarity:"0.93"}, {similarity:Number.NaN},
])("B02-R1 rejects invalid scores even on a complete physical row %j",async score=>{
  const store=memoryStore();
  store.indexes.push({...demoScope,currentVersion:"v1"});
  store.contents.push({...demoScope,version:"v1",body:"PUBLICADO"});
  store.vectors.push({...publishedVector,...score});
  await visibleDemo([]);
});
