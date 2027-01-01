// Path: test/unit/kb.documentAccess.spec.ts
import { expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from "next/server";
import { GET as chunks } from "@/app/api/hotel-texts/route";
import { GET as rebuild } from "@/app/api/hotel-texts-rebuild/route";
import { GET as original } from "@/app/api/hotel-document-original/route";
import { GET as documents } from "@/app/api/hotel-documents/route";
import { GET as details } from "@/app/api/hotel-document-details/route";
import { GET as list } from "@/app/api/hotel-content/list/route";
import { GET as get } from "@/app/api/hotel-content/get/route";
import { GET as template } from "@/app/api/category/[categoryId]/template/route";
import { POST as preview } from "@/app/api/kb/generate/route";
import { POST as vector } from "@/app/api/hotel-content/vectorize/route";
import { POST as one } from "@/app/api/hotel-content/vectorize-one/route";
import { POST as seed } from "@/app/api/category/seed-to-hotel/route";
import { POST as sync } from "@/app/api/hotel-content/sync-from-seed/route";
import { POST as persist } from "@/app/api/hotel-content/persist-hydrated/route";
import { POST as upload } from "@/app/api/hotels/upload-docs/route";
import { SYNTHETIC_HOTEL_CONFIG as demo } from "@/lib/demoAstraBaseline/manifest";
import registry from "@/seeds/category_registry.json";
import { projectRegistry } from "@/lib/demoAstraBaseline/contract";
import pageUpload from "@/pages/api/upload-hotel-document";

const f=vi.hoisted(()=>({write:vi.fn(),activate:vi.fn(),preflight:vi.fn(),read:vi.fn(),db:vi.fn(),ingest:vi.fn(),config:vi.fn(),parse:vi.fn(),collection:vi.fn()}));
vi.mock("@/lib/auth/jwt",()=>({verifyJWT:vi.fn(async (token:string)=> {
  if (token==="demo-manager") return {hotelId:"hotel999",email:"staff@example.test",userId:"u",roleLevel:10};
  const role=({manager:10,technical:1,standard:20,guest:30,super:0} as Record<string,number>)[token];
  return role==null?null:{hotelId:role===0?"system":"a",roleLevel:role,email:"actor@example.test"};
})}));
vi.mock("formidable",()=>({IncomingForm:class {parse=f.parse;}}));
vi.mock("pdf-parse",()=>({default:vi.fn()}));
vi.mock("@/lib/astra/connection",()=>({getAstraDB:f.db,getHotelAstraCollection:f.collection,getCassandraClient:f.db}));
vi.mock("@/lib/astra/hotelTextCollection",async load=>({
  ...await load<typeof import("@/lib/astra/hotelTextCollection")>(),getOriginalTextChunksFromAstra:f.read
}));
vi.mock("@/lib/config/hotelConfig.server",()=>({getHotelConfig:f.config}));
vi.mock("@/lib/retrieval",()=>({loadDocumentFileForHotel:f.ingest,vectorizeHotelKb:f.ingest,getCollectionName:(id:string)=>id+"_collection"}));
vi.mock("@/lib/retrieval/index",()=>({loadDocumentFileForHotel:f.ingest,vectorizeHotelKb:f.ingest,getCollectionName:(id:string)=>id+"_collection"}));
vi.mock("@/lib/astra/bootstrap",()=>({assertAstraCollectionsExist:f.preflight}));
vi.mock("@/lib/astra/hotelContent",async load=>({
  ...await load<typeof import("@/lib/astra/hotelContent")>(),upsertHotelContent:f.write,
}));
vi.mock("@/lib/astra/hotelVersionIndex",async load=>({
  ...await load<typeof import("@/lib/astra/hotelVersionIndex")>(),setCurrentVersionInIndex:f.activate,
}));
vi.mock("@langchain/openai",()=>({ChatOpenAI:vi.fn()}));

const key={hotelId:"a",originalName:"private",version:"v1"};
const first={...key,chunkIndex:0,textPart:"sensitive"};
const second={...first,chunkIndex:1,textPart:"🌊"};
const categoryId="support/channel_manager";
const ctx={params:Promise.resolve({categoryId})};
function request(token="manager",hotelId="a",headers:Record<string,string>={},body?:any){
  const url="http://localhost/api/?"+new URLSearchParams({...key,hotelId,categoryId,lang:"es"});
  return new NextRequest(url,{headers:{...(token?{authorization:"Bearer "+token}:{}),...headers},
    ...(body?{method:"POST",body:body instanceof FormData?body:JSON.stringify({hotelId,categoryId,...body})}:{})});
}
beforeEach(()=>{
  vi.clearAllMocks();
  f.read.mockResolvedValue([second,first]);
  f.db.mockReturnValue({collection:()=>({findOne:async()=>null})});
});
const readers={chunks,rebuild,original,documents,details,list,get,template:(r:NextRequest)=>template(r,ctx)};
const writers={preview,vector,one,seed,sync,persist,upload};
function untouched(){
  for(const spy of Object.values(f)) expect(spy).not.toHaveBeenCalled();
}
it.each([
  ["","a",{},401],["invalid","a",{},401],["standard","a",{},403],["guest","a",{},403],
  ["manager","b",{},403],["technical","system",{},403],["manager","a",{"x-hotel-id":"b"},403],
  ["manager","a",{"x-hotel-id":"system"},403],["","a",{"x-admin-key":"service"},401],
  ["","a",{"x-admin-key":"wrong"},401],
] as [string,string,Record<string,string>,number][])("rejects %s %s %j before sensitive operations",async(token,hotel,headers,status)=>{
  vi.stubEnv("ADMIN_API_KEY","service");
  try {
    for (const handler of Object.values(readers)){
      const res=await handler(request(token,hotel,headers));
      expect(res.status).toBe(status);
      expect(await res.text()).not.toMatch(/private|sensitive|preview/);
    }
    for (const handler of Object.values(writers)){
      const res=await handler(request(token,hotel,headers,{upload:false}));
      expect(res.status).toBe(status);
      expect(await res.text()).not.toMatch(/private|sensitive|preview/);
    }
    expect((await preview(request(token,hotel,headers,{upload:true}))).status).toBe(status);
    untouched();
  } finally {vi.unstubAllEnvs();}
});
it("rejects key-only pages upload before multipart parsing",async()=>{
  const res={status:vi.fn().mockReturnThis(),json:vi.fn()};
  await pageUpload({method:"POST",headers:{"x-admin-key":"service"},cookies:{}} as any,res as any);
  expect(res.status).toHaveBeenCalledWith(401);
  untouched();
});
function publishing(internal?:string) {
  f.config.mockResolvedValue(structuredClone(demo));
  f.db.mockReturnValue({collection:(name:string)=>{
    expect(name).toBe("category_registry");
    return {findOne:async({categoryId}: {categoryId:string})=>{
      const entry=registry.find(item=>item.categoryId===categoryId);
      if (!entry) return null;
      return projectRegistry(categoryId===internal ? {...entry,audience:"internal"} : entry);
    }};
  }});
  f.ingest.mockResolvedValue({ok:true,count:1,version:"v4"});
  f.write.mockResolvedValue({versionTag:"v4"});
  return new NextRequest("http://localhost/api/kb/generate",{
    method:"POST", headers:{authorization:"Bearer demo-manager","x-hotel-id":"hotel999"},
    body:JSON.stringify({hotelId:"hotel999",upload:true,autoEnrich:false}),
  });
}
it("allows authorized generation and publication, binding content and activation to hotel999",async()=>{
  const req=publishing();
  const response=await preview(req);
  expect(response.status).toBe(200);
  const output=await response.json();
  expect(f.preflight).toHaveBeenCalledWith(["hotel999_collection"]);
  expect(output.results).toHaveLength(25);
  expect(output.results.filter((r:any)=>r.skipped).map((r:any)=>r.file)).toEqual([]);
  expect(output.uploaded).toBe(25);
  expect(f.ingest).toHaveBeenCalledTimes(output.uploaded);
  expect(f.write).toHaveBeenCalledTimes(output.uploaded);
  expect(f.activate).toHaveBeenCalledTimes(output.uploaded);
  f.ingest.mock.calls.forEach(([doc],i)=>{
    expect(doc).toMatchObject({hotelId:"hotel999",uploader:"staff@example.test",targetLang:"es"});
    expect(doc.textContent.trim()).toBeTruthy();
    expect(doc.enforcedPromptKey).not.toBe("channel_manager");
    const scope={hotelId:"hotel999",category:doc.enforcedCategory,promptKey:doc.enforcedPromptKey,lang:"es"};
    expect(f.write.mock.calls[i][0]).toMatchObject({...scope,version:"v4",body:doc.textContent});
    expect(f.activate.mock.calls[i][0]).toMatchObject({...scope,currentVersion:"v4"});
    expect(f.ingest.mock.invocationCallOrder[i]).toBeLessThan(f.write.mock.invocationCallOrder[i]);
    expect(f.write.mock.invocationCallOrder[i]).toBeLessThan(f.activate.mock.invocationCallOrder[i]);
  });
});
it("does not ingest or activate registry-internal documents during publication",async()=>{
  const req=publishing("retrieval_based/room_info");
  const response=await preview(req);
  expect(response.status).toBe(200);
  expect(f.ingest.mock.calls.some(([doc])=>doc.enforcedPromptKey==="room_info")).toBe(false);
  expect(f.activate.mock.calls.some(([doc])=>doc.promptKey==="room_info")).toBe(false);
  expect((await response.json()).uploaded).toBe(24);
});
it("never activates a failed ingestion",async()=>{
  const req=publishing();
  f.ingest.mockRejectedValueOnce(new Error("private provider details"));
  const response=await preview(req);
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("private provider details");
  expect(f.write).not.toHaveBeenCalled();
  expect(f.activate).not.toHaveBeenCalled();
});
it("binds multipart hotel and uploader to the JWT",async()=>{
  const form=new FormData();
  form.append("file",new Blob(["test"]),"x.txt");
  form.append("uploader","spoof");
  form.append("category","amenities");
  form.append("promptKey","parking");
  form.append("hotelId","b");
  expect((await upload(request("manager","a",{},form))).status).toBe(403);
  untouched();
  form.set("hotelId","a");
  f.ingest.mockResolvedValue({ok:true});
  expect((await upload(request("manager","a",{"x-user-email":"spoof"},form))).status).toBe(200);
  expect(f.ingest).toHaveBeenCalledWith(expect.objectContaining({uploader:"actor@example.test",hotelId:"a"}));
});
it.each(["technical","manager"])("rebuilds private originals for %s",async token=>{
  expect((await (await chunks(request(token))).json()).doc).toEqual([first,second]);
  for (const handler of [original,rebuild]) expect(await (await handler(request(token))).text()).toBe("sensitive🌊");
});
it.each([[],[{...first,hotelId:"b"}],[{...first,version:"v2"}],[{...first,originalName:"wrong"}],
  [second],[first,first],[{...first,textPart:3}],[{hotelId:"b",document:first}]].map(rows=>({rows})))("rejects missing or incompatible chunks $rows",async ({rows})=>{
  f.read.mockResolvedValue(rows);
  for(const read of [chunks,rebuild,original]){
    const res=await read(request());
    const mismatch=rows.some(row=>Object.entries(key).some(([k,v])=>k in row && (row as any)[k]!==v));
    expect(res.status).toBe(!rows.length ? 404 : mismatch ? 403 : 500);
    expect(await res.text()).not.toMatch(/sensitive|private|mismatch|Invalid/);
  }
});
it("rejects foreign chunks and previews even if returned by storage",async()=>{
  f.collection.mockReturnValue({find:()=>({toArray:async()=>[{...first,hotelId:"b",text:"sensitive"}]})});
  for(const handler of [documents,details]){
    const res=await handler(request());
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("sensitive");
  }
});
it("keeps direct system playbook administration restricted to Super",async()=>{
  f.db.mockReturnValue({collection:()=>({findOne:async()=>({_id:"1",promptKey:"p",version:"v1",text:"sensitive"})})});
  const req=request("super","system");
  const res=await original(new NextRequest(req.url+"&id=1",{headers:req.headers}));
  expect(await res.text()).toBe("sensitive");
});
it("allows internal template administration but blocks publication and vectorization",async()=>{
  const tpl={body:"sensitive",audience:"internal"};
  f.db.mockReturnValue({collection:()=>({findOne:async()=>({categoryId,templates:{es:JSON.stringify(tpl)}})})});
  expect((await (await template(request(),ctx)).json()).template).toEqual(tpl);
  for(const handler of [one,seed,persist,sync]){
    expect((await handler(request("manager","a",{},{}))).status).toBe(403);
  }
  expect(f.ingest).not.toHaveBeenCalled();
  expect(f.config).not.toHaveBeenCalled();
});

it("reads the indexed hotel version and restricts single vectorization to it",async()=>{
  const current = {hotelId:"a",category:"amenities",promptKey:"parking",lang:"es"};
  f.db.mockReturnValue({collection:(name:string)=>({findOne:async(q:any)=>{
    if(name==="category_registry") return null;
    if(name==="hotel_version_index") return {...current,currentVersion:"v2"};
    return {...q,body:"Contenido",title:"Title"};
  }})});
  const req=request();
  const url=new URL(req.url);
  url.searchParams.delete("version");
  url.searchParams.set("categoryId","amenities/parking");
  const result=await get(new NextRequest(url,{headers:req.headers}));
  expect(await result.json()).toMatchObject({source:"hotel",version:"v2",content:{body:"Contenido"}});
  const post=(version:string)=>one(request("manager","a",{},{categoryId:"amenities/parking",version}));
  expect((await post("v10")).status).toBe(403);
  expect(f.ingest).not.toHaveBeenCalled();
  f.ingest.mockResolvedValue({count:1,version:"v2"});
  expect((await post("v2")).status).toBe(200);
  expect(f.ingest).toHaveBeenCalledWith(expect.objectContaining({
    versionOverride:"v2",uploader:"actor@example.test",hotelId:"a",textContent:"Contenido",
  }));
});

it("refuses public upload without a classification",async()=>{
  const form=new FormData();
  form.append("file",new Blob(["hello"]),"file.txt");
  expect((await upload(request("manager","a",{},form))).status).toBe(403);
  untouched();
});

it("does not let multipart change a pages tenant or spoof the uploader",async()=>{
  const res={status:vi.fn().mockReturnThis(),json:vi.fn()};
  const req={method:"POST",headers:{},cookies:{token:"manager"}} as any;
  const form=(hotelId:string)=>f.parse.mockResolvedValue([
    {hotelId:[hotelId],category:["amenities"],promptKey:["parking"],uploader:["spoof"]},
    {file:[{originalFilename:"a.txt",filepath:"/nonexistent-fixture/a.txt",mimetype:"text/plain"}]}]);
  form("b");
  await pageUpload(req,res as any);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(f.ingest).not.toHaveBeenCalled();
  form("a");
  await pageUpload(req,res as any);
  expect(f.ingest).toHaveBeenCalledWith(expect.objectContaining({hotelId:"a",uploader:"actor@example.test"}));
});
