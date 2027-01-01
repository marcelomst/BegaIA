// Path: test/unit/systemPlaybook.consumerCompatibility.spec.ts
import { expect, it, vi } from 'vitest';
import { readFileSync } from "node:fs";
import { getSystemPlaybooks, getLatestPlaybook, getPlaybookText } from "@/lib/astra/systemPlaybook";
const find=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/astra/connection",()=>({getAstraDB:()=>({collection:()=>({find})})}));
const docs=readFileSync("seeds/system_playbook.seed.jsonl","utf8").split("\n").filter(s=>s.startsWith("{"))
  .map(s=>({...JSON.parse(s),langIso1:"es",uploadedAt:"2026-11-25T00:00:00.000Z"}));
it.each([true,false])("recovers all three playbooks, wrapped=%s",async wrapped=>{
  find.mockImplementation((filter,opts)=>{
    expect(opts.sort).toEqual({uploadedAt:-1});
    return {toArray:async()=>docs.filter(d=>typeof filter.promptKey!=="string" || filter.promptKey===d.promptKey)
      .flatMap(d=>[d,{...d,uploadedAt:"2020",text:"old"}]).map(d=>wrapped?{document:d}:d)};
  });
  const all=await getSystemPlaybooks(["reservation_flow","modify_reservation","ambiguity_policy"],"es");
  expect(docs).toHaveLength(3);
  for (const doc of docs) {
    expect(doc.version).toBe("1.0.0");
    expect(all[doc.promptKey]).toEqual(doc);
    expect(await getLatestPlaybook({promptKey:doc.promptKey,langIso1:"es"})).toEqual(doc);
    expect(await getPlaybookText(doc.promptKey,"es")).toBe(doc.text);
    expect(await getPlaybookText(doc.promptKey,"en")).toBeNull();
  }
});
