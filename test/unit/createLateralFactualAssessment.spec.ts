// Path: test/unit/createLateralFactualAssessment.spec.ts
import { beforeEach, expect, it, vi } from "vitest";
import { answerWithKnowledge } from "@/lib/agents/knowledgeBaseAgent";
import { identifyLateralQuestion } from "@/lib/handlers/pipeline/createLateralDecision";
import { consumeLateral, renderLateral, type LateralContext, type LateralTrace } from "@/lib/kb/createLateralFactualAssessment";

const fixtures = vi.hoisted(() => ({
  open: vi.fn(), vectorFind: vi.fn(), classify: vi.fn(), search: vi.fn(), invoke: vi.fn(), hydrate: vi.fn(), find: vi.fn(),
}));
vi.mock("@/lib/astra/connection", () => ({
  getHotelAstraCollection: fixtures.open,
  getAstraDB: async () => ({ collection: (name: string) => ({ findOne: (query: object) => fixtures.find(name, query) }) }),
  getCassandraClient: () => ({ execute: async () => ({ first: () => null }) }),
}));
vi.mock("@/lib/classifier", () => ({ classifyQuery: fixtures.classify }));
vi.mock("@/lib/retrieval", () => ({ searchFromAstra: fixtures.search }));
vi.mock("@langchain/openai", () => ({ ChatOpenAI: class { invoke = fixtures.invoke; } }));
vi.mock("@/lib/kb/knowledgeBaseHydrator", () => ({
  DefaultKnowledgeBaseHydrator: class { getHydratedContent = fixtures.hydrate; },
}));

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.open.mockResolvedValue({ find: fixtures.vectorFind });
  fixtures.find.mockResolvedValue(null);
  fixtures.classify.mockResolvedValue({ category: "amenities", promptKey: "amenities_list" });
  fixtures.search.mockResolvedValue([]);
  fixtures.invoke.mockResolvedValue({ content: "Sí, es gratis y está incluido." });
  fixtures.hydrate.mockResolvedValue({ text: "" });
});

type Config = NonNullable<LateralContext["config"]>;
async function produce(text = "wifi", amenities: Config["amenities"] = {}, hotelId = "a", config: Config = { hotelId, amenities }) {
  const lateral = { question: identifyLateralQuestion(text)!, config };
  const kb = await answerWithKnowledge({ hotelId, question: text, desiredLang: "es", lateral });
  const verdict = consumeLateral(kb, lateral, hotelId, "es");
  const reply = verdict === "accepted" ? kb.answer : renderLateral(lateral.question, "es");
  return { kb, lateral, verdict, reply, status: kb.lateral?.assessment.status };
}

it("T03 T08 real producer filters and bounded affirmative", async () => {
  const { kb, lateral, verdict, reply } = await produce("wifi", { tags: ["free_wifi"] });
  expect(fixtures.search).toHaveBeenCalledExactlyOnceWith("wifi", "a",
    { category: "amenities", promptKey: "amenities_list", targetLang: "es" }, "es", { createLateral: true });
  expect(fixtures.invoke).not.toHaveBeenCalled();
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect(kb).toMatchObject({ category: "amenities", promptKey: "amenities_list", lateral: {
    originalPromptKey: "amenities_list", effectiveCategory: "amenities", effectivePromptKey: "amenities_list",
    assessment: { status: "confirmed_positive", source: "hotel_config", evidenceRef: "amenities.tags" },
  } });
  expect(verdict).toBe("accepted");
  expect(reply).toBe("El hotel dispone de Wi-Fi.");
  expect(consumeLateral({ ...kb, answer: "Wi-Fi gratis" }, lateral, "a", "es")).toBe("rejected");
  expect(consumeLateral({ ...kb, hotelId: "b" }, lateral, "a", "es")).toBe("unsafe");
});

it("T04 T13 parking and explicit negative", async () => {
  fixtures.classify.mockResolvedValue({ category: "amenities", promptKey: "parking" });
  expect(await produce("parking", { hasParking: false })).toMatchObject({
    verdict: "accepted", status: "confirmed_negative", reply: "El hotel no dispone de estacionamiento.",
    kb: { lateral: { effectivePromptKey: "parking" } },
  });
  const args = wifiArgs();
  const kb = await answerWithKnowledge({ ...args, override: { category: "amenities", promptKey: "parking" } });
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("unsafe");
});

it.each([["reservation", "reservation_flow"], ["cancel_reservation", "cancellation_policy"],
  ["amenities", "wifi"], ["retrieval_based", "room_info"]])("T05 rejects %s/%s", async (category, promptKey) => {
  fixtures.classify.mockResolvedValue({ category, promptKey });
  // An explicit incompatible route must still block even a conclusive fact.
  const args = wifiArgs();
  const kb = await answerWithKnowledge({ ...args, override: { category, promptKey } });
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("unsafe");
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect((await produce("wifi")).verdict).toBe("unsafe");
  expect(fixtures.classify).toHaveBeenCalledTimes(1);
  expect(fixtures.search).not.toHaveBeenCalled();
});

it.each([
  ["category_registry", { enabled: false }],
  ["category_overrides", { enabled: false }],
  ["category_overrides", { routerOverrideCategory: "reservation", routerOverridePromptKey: "reservation_flow" }],
  ["category_overrides", { routerOverridePromptKey: "parking" }],
  ["category_overrides", { hotelId: "b" }],
] as const)("T07 respects %s %j", async (source, override) => {
  fixtures.find.mockImplementation((name, query) => name === source ? { ...query, ...override } : null);
  expect((await produce("wifi", { tags: ["wifi"] })).verdict).toBe("unsafe");
});

it("T04 effective parking override retains the producer key", async () => {
  fixtures.find.mockImplementation((name, query) => name === "category_overrides"
    ? { ...query, routerOverridePromptKey: "parking" } : null);
  expect(await produce("parking", { tags: ["parking"] })).toMatchObject({
    verdict: "accepted", kb: { promptKey: "amenities_list", lateral: { effectivePromptKey: "parking" } },
  });
  expect(fixtures.search.mock.calls[0][2].promptKey).toBe("parking");
});

it("T06 T10 T15 T17 generated claims, missing hydration and empty retrieval", async () => {
  fixtures.classify.mockResolvedValue({ category: "retrieval_based", promptKey: "kb_general" });
  fixtures.hydrate.mockRejectedValue(new Error("offline"));
  expect(await produce()).toMatchObject({ verdict: "rejected", status: "unknown",
    reply: "No tengo confirmado si el hotel dispone de Wi-Fi.", kb: { debug: { usedHydratedTemplate: false } } });
});

it("T09 T20 same question across tenants", async () => {
  expect((await produce("wifi", { tags: ["wifi"] }, "a")).reply).toBe("El hotel dispone de Wi-Fi.");
  expect(await produce("wifi", { notes: "No hay Wi-Fi." }, "b")).toMatchObject({
    verdict: "accepted", status: "confirmed_negative", reply: "El hotel no dispone de Wi-Fi.",
  });
});

it.each([
  ["wifi gratis", "insufficient", "costo"], ["wifi incluido", "rate_dependent", "tarifa"],
  ["wifi ahora", "operationally_dependent", "actual"], ["clave wifi", "insufficient", "detalle"],
  ["parking gratis", "insufficient", "costo"], ["parking incluido", "rate_dependent", "tarifa"],
])("T11 T12 %s", async (text, status, detail) => {
  expect(await produce(text, { tags: ["free_wifi", "parking"] })).toMatchObject({
    verdict: "rejected", status, reply: expect.stringContaining(detail),
  });
});

it("T14 contradictory config", async () => {
  expect(await produce("parking", { tags: ["parking"], hasParking: false })).toMatchObject({
    status: "conflicting", verdict: "rejected", reply: "No tengo confirmado si el hotel dispone de estacionamiento.",
  });
});

it.each(["search", "invoke"] as const)("T16 %s failure remains technical", async key => {
  fixtures[key].mockRejectedValue(new Error(key));
  await expect(produce(key === "invoke" ? "wifi incluido" : "wifi", { tags: ["wifi"] })).rejects.toThrow(key);
  expect(fixtures.search).toHaveBeenCalledTimes(1);
});

it("T18 T19 foreign config and system content do not prove a hotel fact", async () => {
  fixtures.find.mockImplementation((name, query) => name === "hotel_version_index" && query.hotelId === "system"
    ? {...query, currentVersion:"v4"} : name === "hotel_content" && query.hotelId === "system"
    ? { ...query, body: "Hay wifi gratis" } : null);
  fixtures.search.mockResolvedValue(["Hay wifi gratis"]);
  const run = await produce("wifi", {}, "a", { hotelId: "b", amenities: { tags: ["wifi"] } });
  expect(run.kb.contentBody).toBe("Hay wifi gratis");
  const local = await produce("wifi", {}, "a");
  expect(local.kb.contentBody).toBe("Hay wifi gratis");
  expect(local.verdict).toBe("rejected");
  expect(local.reply).toBe("No tengo confirmado si el hotel dispone de Wi-Fi.");
  expect(run.verdict).toBe("rejected");
  expect(run.reply).toBe("No tengo confirmado si el hotel dispone de Wi-Fi.");
});

it.each([["checkin", "14:00"], ["checkout", "11:00"]])("regular %s only", async (subject, time) => {
  fixtures.classify.mockResolvedValue({ category: "retrieval_based", promptKey: "kb_general" });
  const text = "hora " + subject;
  const run = await produce(text, {}, "a", { hotelId: "a", schedules: { checkIn: "14:00", checkOut: "11:00" } });
  expect(run.verdict).toBe("accepted");
  expect(run.reply).toContain(time);
  expect((await produce(text)).reply).toContain("No tengo confirmado el horario");
});

it.each([
  ["es", "No tengo confirmado si el Wi-Fi está incluido en tu tarifa."],
  ["en", "I can't confirm whether Wi-Fi is included in your rate."],
  ["pt", "Não tenho confirmação de que o Wi-Fi esteja incluído na sua tarifa."],
])("T35 %s", (lang, expected) => {
  expect(renderLateral(identifyLateralQuestion("wifi incluido")!, lang)).toBe(expected);
});

it("legacy consumer retains the generated response and original result shape", async () => {
  fixtures.search.mockRejectedValue(new Error("legacy miss"));
  const result = await answerWithKnowledge({ question: "wifi", hotelId: "a" });
  expect(result).not.toHaveProperty("lateral");
  expect(result.answer).toBe("Sí, es gratis y está incluido.");
});

it("T07 refuses an otherwise compatible redirect to disabled parking before retrieval", async () => {
  fixtures.find.mockImplementation((name, query) => name === "category_overrides"
    ? { ...query, ...(query.categoryId === "amenities/parking" ? { enabled: false } : { routerOverridePromptKey: "parking" }) }
    : null);
  expect((await produce("parking", { tags: ["parking"] })).verdict).toBe("unsafe");
  expect(fixtures.search).not.toHaveBeenCalled();
  expect(fixtures.invoke).not.toHaveBeenCalled();
});

it("structured schedule does not require a classifier prompt key", async () => {
  fixtures.classify.mockResolvedValue({ category: "retrieval_based", promptKey: null });
  expect(await produce("hora checkout", {}, "a", { hotelId: "a", schedules: { checkOut: "10:30" } }))
    .toMatchObject({ verdict: "accepted", reply: "El horario de check-out es a las 10:30.",
      kb: { lateral: { originalPromptKey: null, effectivePromptKey: "kb_general" } } });
});

it.each([
  ["wifi", { tags: ["wifi"], notes: "No hay Wi-Fi en el hotel." }],
  ["parking", { hasParking: true, parkingNotes: "No hay estacionamiento." }],
  ["parking", { hasParking: false, notes: "Hay estacionamiento." }],
] as const)("F01 conflicting %s %j", async (subject, amenities) => {
  const run = await produce(subject, structuredClone(amenities) as Config["amenities"]);
  expect(run.status).toBe("conflicting");
  expect(run.verdict).toBe("rejected");
  expect(run.reply).toBe(subject === "wifi" ? "No tengo confirmado si el hotel dispone de Wi-Fi."
    : "No tengo confirmado si el hotel dispone de estacionamiento.");
});

async function useRealSearch(source: "registry" | "override" | "second", filterHotel: string) {
  const { searchFromAstra } = await vi.importActual<typeof import("@/lib/retrieval")>("@/lib/retrieval");
  fixtures.search.mockImplementation(searchFromAstra);
  fixtures.vectorFind.mockImplementation(query => ({ toArray: async () => [{ ...query, originalName: "amenities_list.es.txt", text: "Wi-Fi incluido" }] }));
  let overrides = 0;
  fixtures.find.mockImplementation((name, query) => {
    if (name === "hotel_version_index") return { ...query, currentVersion: "v4" };
    const filters = { hotelId: filterHotel, version: "v4" };
    if (name === "category_registry" && source === "registry") return { ...query, retrieverFilters: filters };
    if (name === "category_overrides" && (source === "override" || (source === "second" && ++overrides === 2)))
      return { ...query, retrieverOverrideFilters: filters };
    return null;
  });
}

it.each(["override", "registry", "second"] as const)("F02 blocks foreign hotel from %s", async source => {
  await useRealSearch(source, "b");
  await expect(produce("wifi", { tags: ["wifi"] })).rejects.toThrow("create_lateral_hotel_filter_mismatch");
  expect(fixtures.open).not.toHaveBeenCalled();
  expect(fixtures.search).toHaveBeenCalledTimes(1);
  expect(fixtures.vectorFind).not.toHaveBeenCalled();
  expect(fixtures.invoke).not.toHaveBeenCalled();
});

it("F02 allows matching filters on the real producer path", async () => {
  await useRealSearch("override", "a");
  expect((await produce("wifi", { tags: ["wifi"] })).verdict).toBe("accepted");
  expect(fixtures.vectorFind).toHaveBeenCalledExactlyOnceWith(
    { hotelId: "a", version: "v4", category: "amenities", promptKey: "amenities_list", targetLang: "es" },
    expect.objectContaining({ limit: 6 }));
});

it("F02 rejects cross-tenant overrides outside the lateral and preserves same-hotel merge", async () => {
  await useRealSearch("override", "b");
  const kb = await answerWithKnowledge({ hotelId: "a", question: "wifi" });
  expect(kb).not.toHaveProperty("lateral");
  expect(fixtures.vectorFind).not.toHaveBeenCalled();
  await useRealSearch("override", "a");
  await answerWithKnowledge({ hotelId: "a", question: "wifi" });
  expect(fixtures.vectorFind).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hotelId: "a", version: "v4" }), expect.anything());
});

it("F01 abstains on qualified or opposing hotel notes", async () => {
  expect(await produce("wifi", { tags: ["wifi"], notes: "Wi-Fi solo en el lobby." }))
    .toMatchObject({ status: "insufficient", verdict: "rejected" });
  expect(await produce("parking", { notes: "Hay estacionamiento.", parkingNotes: "No hay estacionamiento." }))
    .toMatchObject({ status: "conflicting", verdict: "rejected" });
});

it.each([
  ["U+002D", "\u002D"], ["U+2010", "\u2010"], ["U+2011", "\u2011"],
  ["U+2013", "\u2013"], ["U+00A0", "\u00A0"], ["WiFi", ""],
] as const)("F01-R1 rejects conflicting Wi-Fi evidence with %s", async (_, separator) => {
  const run = await produce("wifi", { tags: ["wifi"], notes: `No hay Wi${separator}Fi en el hotel.` });
  expect(run).toMatchObject({
    status: "conflicting", verdict: "rejected", reply: "No tengo confirmado si el hotel dispone de Wi-Fi.",
  });
});

it("F01-R1 normalizes tags and preserves qualified or ambiguous notes", async () => {
  expect(await produce("wifi", { tags: ["Wi\u2011Fi"], notes: "No hay WiFi." }))
    .toMatchObject({ status: "conflicting", verdict: "rejected" });
  for (const notes of ["Wi\u2013Fi solo en el lobby.", "¿Hay Wi\u2010Fi?"]) {
    expect(await produce("wifi", { tags: ["wifi"], notes }))
      .toMatchObject({ status: "insufficient", verdict: "rejected" });
  }
});

it.each(["No Wi\u2011Fi.", "Sem Wi\u2010Fi.", "Sin Wi\u202F\u2014\u202FFi."])(
  "F01-R1 retains explicit negation in %s", async notes => {
    expect(await produce("wifi", { notes })).toMatchObject({
      status: "confirmed_negative", verdict: "accepted", reply: "El hotel no dispone de Wi-Fi.",
    });
  },
);

const stimulus = "¿Ofrecen wifi?";
function wifiArgs(amenities: Config["amenities"] = { tags: ["wifi"] }, hotelId = "hotel_a") {
  return { hotelId, question: stimulus, desiredLang: "es", lateral: {
    trace: {} as LateralTrace, question: identifyLateralQuestion(stimulus.toLowerCase())!, config: { hotelId, amenities },
  } };
}

it.each([
  ["D01", "amenities", "amenities_list", "accepted"],
  ["D02", "amenities", null, "unsafe"],
  ["D03", "amenities", "wifi", "unsafe"],
  ["D04", "amenities", "parking", "unsafe"],
  ["D05", "retrieval_based", null, "accepted"],
  ["D06", "retrieval_based", "room_info", "unsafe"],
  ["D07", "reservation", "reservation_flow", "unsafe"],
  ["D08", "amenities", "amenities_list", "unsafe"],
  ["D09", "amenities", "amenities_list", "unsafe"],
  ["D10", "amenities", "amenities_list", "unsafe"],
  ["D11", "amenities", "amenities_list", "error"],
  ["D12", "amenities", "amenities_list", "error"],
] as const)("FIX03 differential %s (FIX02 classifier %s/%s, verdict %s)", async (id, category, promptKey, before) => {
  fixtures.classify.mockResolvedValue({ category, promptKey });
  const policy = id === "D08" ? { enabled: false } : id === "D09" ? { routerOverridePromptKey: "parking" }
    : id === "D10" ? { preferLang: "pt" } : null;
  fixtures.find.mockImplementation((name, query) => name === "category_overrides" && policy ? { ...query, ...policy } : null);
  if (id === "D11") fixtures.search.mockRejectedValue(new Error(id));
  if (id === "D12") fixtures.invoke.mockRejectedValue(new Error(id));
  const args = wifiArgs();
  const pending = answerWithKnowledge(args);
  if (id === "D11") {
    await expect(pending).rejects.toThrow(id);
    expect(args.lateral.trace.rejection_reason).toBe("retrieval_error");
    return;
  }
  const kb = await pending;
  const expected = ["D08", "D09", "D10"].includes(id) ? before : "accepted";
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect(fixtures.invoke).not.toHaveBeenCalled();
  expect(kb.lateral?.assessment.status).toBe("confirmed_positive");
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe(expected);
  expect(kb.answer).toBe(expected === "accepted" ? "El hotel dispone de Wi-Fi." :
    "No tengo confirmado si el hotel dispone de Wi-Fi.");
  expect(args.lateral.trace).toMatchObject({
    route_origin: "deterministic_lateral", classifier_invoked: false, generation_invoked: false,
    rejection_reason: id === "D08" ? "route_disabled" : id === "D09" ? "incompatible_effective_route"
      : id === "D10" ? "language_mismatch" : null,
  });
});

it.each([
  ["F03-01", { tags: ["wifi"] }, "es", "El hotel dispone de Wi-Fi."],
  ["F03-02", { tags: ["free_wifi"] }, "es", "El hotel dispone de Wi-Fi."],
  ["F03-03", { notes: "No hay Wi-Fi." }, "es", "El hotel no dispone de Wi-Fi."],
  ["F03-10 EN", { tags: ["wifi"] }, "en", "The hotel offers Wi-Fi."],
  ["F03-10 PT", { tags: ["wifi"] }, "pt", "O hotel oferece Wi-Fi."],
] satisfies [string, Config["amenities"], string, string][])("%s F03-04 through F03-08", async (_, amenities, desiredLang, expected) => {
  const args = { ...wifiArgs(amenities), desiredLang };
  fixtures.hydrate.mockRejectedValue(new Error("no template"));
  fixtures.classify.mockRejectedValue(new Error("classifier must not run"));
  fixtures.invoke.mockRejectedValue(new Error("generator must not run"));
  const kb = await answerWithKnowledge(args);
  expect(kb).toMatchObject({ category: "amenities", promptKey: "amenities_list", lang: desiredLang,
    retrieved: [], answer: expected, lateral: { enabled: true, originalPromptKey: "amenities_list",
      effectiveCategory: "amenities", effectivePromptKey: "amenities_list" } });
  expect(consumeLateral(kb, args.lateral, args.hotelId, desiredLang)).toBe("accepted");
  expect(fixtures.search).toHaveBeenCalledExactlyOnceWith(stimulus, "hotel_a",
    { category: "amenities", promptKey: "amenities_list", targetLang: desiredLang }, desiredLang, { createLateral: true });
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect(fixtures.invoke).not.toHaveBeenCalled();
});

it.each([
  ["F03-09", "retrieval_based", "kb_general", "accepted"],
  ["F03-18", "reservation", "reservation_flow", "unsafe"],
])("%s preserves explicit precedence", async (_, category, promptKey, expected) => {
  const args = wifiArgs();
  const kb = await answerWithKnowledge({ ...args, override: { category, promptKey } });
  expect(kb).toMatchObject({ category, promptKey });
  expect(args.lateral.trace.route_origin).toBe("explicit_precedence");
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe(expected);
  expect(fixtures.search).toHaveBeenCalledTimes(expected === "accepted" ? 1 : 0);
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect(fixtures.invoke).not.toHaveBeenCalled();
});

it.each(["hotel_b", "system"])("F03-11/12 foreign config %s", async other => {
  const args = wifiArgs();
  args.lateral.config.hotelId = other;
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("rejected");
  expect(args.lateral.trace).toMatchObject({ tenant_match: false, rejection_reason: "tenant_mismatch" });
  expect(kb.answer).toBe("No tengo confirmado si el hotel dispone de Wi-Fi.");
});

it.each(["F03-16", "F03-17"])("%s refuses a disabled destination or second redirect", async id => {
  fixtures.find.mockImplementation((name, query) => name !== "category_overrides" ? null : {
    ...query, ...(query.categoryId === "amenities/amenities_list"
      ? { routerOverrideCategory: "retrieval_based", routerOverridePromptKey: "kb_general" }
      : id === "F03-16" ? { enabled: false } : { routerOverrideCategory: "amenities", routerOverridePromptKey: "amenities_list" }),
  });
  const args = wifiArgs();
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("unsafe");
  expect(args.lateral.trace.rejection_reason).toBe(id === "F03-16" ? "route_disabled" : "redirect_rejected");
  expect(fixtures.search).not.toHaveBeenCalled();
});

it("F03-24/25 rejects altered answer, proposition and evidence", async () => {
  const args = wifiArgs();
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral({ ...kb, answer: "El Wi-Fi es gratis." }, args.lateral, args.hotelId, "es")).toBe("rejected");
  expect(args.lateral.trace.rejection_reason).toBe("answer_mismatch");
  const route = kb.lateral!;
  for (const change of [{ proposition: "price" as const }, { evidenceRef: "amenities.notes" }, { status: "confirmed_negative" as const }]) {
    const lateral = { ...route, assessment: { ...route.assessment, ...change } };
    expect(consumeLateral({ ...kb, lateral }, args.lateral, args.hotelId, "es")).toBe("rejected");
    expect(args.lateral.trace.rejection_reason).toBe("assessment_mismatch");
  }
});

it("F03-26 resolution failure prevents factual delivery", async () => {
  const args = wifiArgs();
  fixtures.find.mockRejectedValue(new Error("policy unavailable"));
  await expect(answerWithKnowledge(args)).rejects.toThrow("policy unavailable");
  expect(args.lateral.trace.rejection_reason).toBe("resolution_error");
  expect(fixtures.search).not.toHaveBeenCalled();
});

it.each([
  ["F03-29", "¿El wifi está incluido?", "rate_dependent"],
  ["F03-30", "¿El wifi es gratis?", "insufficient"],
  ["F03-31", "¿El wifi funciona ahora?", "operationally_dependent"],
  ["F03-32", "¿Cuál es la clave del wifi?", "insufficient"],
])("%s retains ordinary classification for %s", async (_, text, status) => {
  const args = wifiArgs();
  args.question = text;
  args.lateral.question = identifyLateralQuestion(text.toLowerCase())!;
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("rejected");
  expect(args.lateral.trace).toMatchObject({ route_origin: "classifier", factual_status: status });
  expect(fixtures.classify).toHaveBeenCalledTimes(1);
  expect(fixtures.invoke).toHaveBeenCalledTimes(1);
});

it("F03-47 keeps amenities/null rejected on a classified non-deterministic turn", async () => {
  const args = wifiArgs({});
  fixtures.classify.mockResolvedValue({ category: "amenities", promptKey: null });
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("unsafe");
  expect(args.lateral.trace).toMatchObject({ route_origin: "classifier", classifier_invoked: true,
    requested_promptKey: null, rejection_reason: "missing_original_prompt_key" });
});

it("F03-18 refuses to invent a missing explicit key", async () => {
  const args = wifiArgs();
  await expect(answerWithKnowledge({ ...args, override: { category: "amenities" } }))
    .rejects.toThrow("incomplete_lateral_precedence");
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect(fixtures.search).not.toHaveBeenCalled();
});

it.each(["parking", "hora checkin", "hora checkout"])("F03-33/34 preserves generation for %s", async text => {
  fixtures.classify.mockResolvedValue({ category: "retrieval_based", promptKey: "kb_general" });
  const run = await produce(text, {}, "a", { hotelId: "a", amenities: { hasParking: true },
    schedules: { checkIn: "15:00", checkOut: "10:00" } });
  expect(run.verdict).toBe("accepted");
  expect(fixtures.classify).toHaveBeenCalledTimes(1);
  expect(fixtures.invoke).toHaveBeenCalledTimes(1);
});

it.each([
  ["F04-01", { enabled: false }, {}, "route_disabled"],
  ["F04-02", {}, { enabled: false }, "route_disabled"],
  ["F04-03", {}, { hotelId: "foreign" }, "tenant_mismatch"],
  ["F04-04", {}, { routerOverridePromptKey: "parking" }, "redirect_rejected"],
  ["F04-05", {}, { preferLang: "en" }, "language_mismatch"],
  ["F04-06", {}, { retrieverOverrideFilters: { targetLang: "en" } }, "retrieval_scope_mismatch"],
] as const)("%s blocks R2 drift before vector access", async (_, registry, override, reason) => {
  await useRealSearch("override", "hotel_a");
  const args = wifiArgs();
  let reads = 0;
  fixtures.find.mockImplementation((name, query) => {
    if (name === "hotel_version_index") return { ...query, currentVersion: "v4" };
    if (name === "category_registry") return { ...query, enabled: true, ...(++reads === 2 ? registry : {}) };
    if (name === "category_overrides") return { ...query, enabled: true, ...(reads === 2 ? override : {}) };
    return null;
  });
  const verdict = await answerWithKnowledge(args).then(
    kb => consumeLateral(kb, args.lateral, args.hotelId, "es"), () => "error");
  const trace = args.lateral.trace;
  expect({ reads, verdict, opens: fixtures.open.mock.calls.length, finds: fixtures.vectorFind.mock.calls.length,
    verified: trace.retrieval_scope_verified, reason: trace.rejection_reason, authorized: trace.route_enabled })
    .toEqual({ reads: 2, verdict: "error", opens: 0, finds: 0, verified: false, reason, authorized: true });
  expect(fixtures.invoke).not.toHaveBeenCalled();
  expect(fixtures.classify).not.toHaveBeenCalled();
});

it("F04-29 rejects a known language mismatch before non-deterministic retrieval", async () => {
  await useRealSearch("registry", "hotel_a");
  fixtures.find.mockImplementation((name, query) =>
    name === "category_overrides" ? { ...query, preferLang: "pt" } : null);
  const args = wifiArgs({});
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral(kb, args.lateral, args.hotelId, "es")).toBe("unsafe");
  expect(args.lateral.trace).toMatchObject({ retrieval_scope_verified: false, rejection_reason: "language_mismatch" });
  expect(fixtures.search).not.toHaveBeenCalled();
  expect(fixtures.open).not.toHaveBeenCalled();
});

it.each(["F04-32", "F04-33", "F04-34", "F04-35"])("%s never verifies failed retrieval", async id => {
  await useRealSearch("override", "hotel_a");
  const args = wifiArgs();
  const error = new Error("private failure");
  let reads = 0;
  if (id === "F04-32") fixtures.find.mockImplementation(name => {
    if (name === "category_registry" && ++reads === 2) throw error;
    return null;
  });
  if (id === "F04-33") fixtures.open.mockRejectedValueOnce(error);
  if (id === "F04-34") fixtures.vectorFind.mockImplementationOnce(() => { throw error; });
  if (id === "F04-35") fixtures.vectorFind.mockReturnValueOnce({ toArray: async () => { throw error; } });
  await expect(answerWithKnowledge(args)).rejects.toThrow(error);
  expect(args.lateral.trace).toMatchObject({ retrieval_scope_verified: false, rejection_reason: "retrieval_error" });
  expect(fixtures.open).toHaveBeenCalledTimes(id === "F04-32" ? 0 : 1);
  expect(fixtures.vectorFind).toHaveBeenCalledTimes(id === "F04-32" || id === "F04-33" ? 0 : 1);
  expect(fixtures.invoke).not.toHaveBeenCalled();
});

it.each([
  ["F04-36/38", "hotel_a", { tags: ["wifi"] }, "es", "El hotel dispone de Wi-Fi."],
  ["F04-37/39", "hotel_a", { tags: ["free_wifi"] }, "es", "El hotel dispone de Wi-Fi."],
  ["F04-40", "hotel_b", { notes: "No hay Wi-Fi." }, "es", "El hotel no dispone de Wi-Fi."],
  ["F04-45 EN", "hotel_a", { tags: ["wifi"] }, "en", "The hotel offers Wi-Fi."],
  ["F04-45 PT", "hotel_a", { tags: ["wifi"] }, "pt", "O hotel oferece Wi-Fi."],
  ["F04 notes", "hotel999", { notes: "Hay Wi-Fi en el hotel." }, "es", "El hotel dispone de Wi-Fi."],
] satisfies [string, string, Config["amenities"], string, string][])("%s real terminal retrieval", async (id, hotelId, amenities, lang, text) => {
  await useRealSearch("override", hotelId);
  const docs = id.startsWith("F04-37") ? ["Wi-Fi incluido"] : [];
  fixtures.vectorFind.mockImplementation(query => ({ toArray: async () => docs.map(text => ({ ...query, originalName: "amenities_list." + lang + ".txt", text })) }));
  const args = { ...wifiArgs(amenities, hotelId), desiredLang: lang };
  const kb = await answerWithKnowledge(args);
  expect(consumeLateral(kb, args.lateral, hotelId, lang)).toBe("accepted");
  expect(args.lateral.question.category).toBe("amenities_info");
  expect(kb.answer).toBe(text);
  expect(kb.retrieved).toEqual(docs);
  expect(args.lateral.trace).toMatchObject({ retrieval_scope_verified: true, rejection_reason: null,
    factual_source: "hotel_config", evidence_ref: "notes" in amenities ? "amenities.notes" : "amenities.tags" });
  expect(fixtures.classify).not.toHaveBeenCalled();
  expect(fixtures.invoke).not.toHaveBeenCalled();
  expect(fixtures.open).toHaveBeenCalledExactlyOnceWith(hotelId);
  expect(fixtures.vectorFind).toHaveBeenCalledExactlyOnceWith({
    hotelId, category: "amenities", promptKey: "amenities_list", targetLang: lang, version: "v4",
  }, expect.anything());
});

it.each([
  ["F04-41", stimulus, "conflicting"], ["F04-42", "¿El wifi está incluido?", "rate_dependent"],
  ["F04-43", "¿El wifi es gratis?", "insufficient"], ["F04-44", "¿El wifi funciona ahora?", "operationally_dependent"],
])("%s retrieval does not authorize extrapolation", async (id, question, status) => {
  await useRealSearch("override", "a");
  const run = await produce(question.toLowerCase(), { tags: ["wifi"], notes: id === "F04-41" ? "No hay Wi-Fi." : "" });
  expect(run).toMatchObject({ status, verdict: "rejected" });
  expect(run.reply).toBe(renderLateral(run.lateral.question, "es"));
  expect(fixtures.vectorFind).toHaveBeenCalledTimes(1);
});

it.each([false, true])("F04-46/12 parking redirect, terminal changed=%s", async changed => {
  await useRealSearch("registry", "a");
  const ids: string[] = [];
  fixtures.find.mockImplementation((name, query) => {
    if (name === "hotel_version_index") return { ...query, currentVersion: "v4" };
    if (name !== "category_overrides") return null;
    ids.push(query.categoryId);
    return { ...query, routerOverridePromptKey: changed && ids.length === 3 ? "amenities_list" : "parking" };
  });
  const pending = produce("parking", { hasParking: true });
  if (changed) {
    await expect(pending).rejects.toThrow("create_lateral_redirect_rejected");
    expect(fixtures.open).not.toHaveBeenCalled();
    expect(fixtures.vectorFind).not.toHaveBeenCalled();
  } else {
    expect((await pending).verdict).toBe("accepted");
    expect(fixtures.vectorFind).toHaveBeenCalledExactlyOnceWith({
      hotelId: "a", category: "amenities", promptKey: "parking", targetLang: "es", version: "v4",
    }, expect.anything());
  }
  expect(ids).toEqual(["amenities/amenities_list", "amenities/parking", "amenities/parking"]);
});

it("F04-47 concurrent hotels retain independent facts and filters", async () => {
  await useRealSearch("registry", "a");
  fixtures.find.mockImplementation((name,query) => name === "hotel_version_index" ? {...query,currentVersion:"v4"} : null);
  const args = [wifiArgs(), wifiArgs({ notes: "No hay Wi-Fi." }, "hotel_b")];
  const results = await Promise.all(args.map(async a => {
    const kb = await answerWithKnowledge(a);
    expect(consumeLateral(kb, a.lateral, a.hotelId, "es")).toBe("accepted");
    return kb.answer;
  }));
  expect(results).toEqual(["El hotel dispone de Wi-Fi.", "El hotel no dispone de Wi-Fi."]);
  expect(fixtures.vectorFind.mock.calls.map(([filter]) => filter.hotelId).sort()).toEqual(["hotel_a", "hotel_b"]);
});
