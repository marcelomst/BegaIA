import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LastProposal, PendingAvailabilityVerification } from "@/lib/db/convState";

let currentState: any = null;
let categoryApplications = 0;
let useRealWriter = false;

function applyWriterPatch(patch: Record<string, unknown>) {
  currentState = { ...(currentState || {}), ...patch };
  if ("lastCategory" in patch) categoryApplications += 1;
}

vi.mock("@/lib/handlers/pipeline/createLateralDecision", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/handlers/pipeline/createLateralDecision")>();
  return { ...actual, decideCreateLateral: vi.fn(actual.decideCreateLateral) };
});
vi.mock("@/lib/agents/auditAgent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agents/auditAgent")>();
  return { ...actual, runAuditAdvisory: vi.fn(actual.runAuditAdvisory) };
});
vi.mock("@/lib/config/hotelConfig.server", () => ({ getHotelConfig: vi.fn(async () => null) }));
vi.mock("@/lib/categories/resolveCategory", () => ({ resolveCategoryForHotel: vi.fn(async () => null) }));

vi.mock("@/lib/db/messages", () => ({
  saveChannelMessageToAstra: vi.fn(async () => {}),
  getMessagesByConversation: vi.fn(async () => []),
}));
vi.mock("@/lib/db/conversations", () => ({
  getOrCreateConversation: vi.fn(async () => {}),
  appendConversationReplyTrace: vi.fn(async () => {}),
}));
vi.mock("@/lib/db/guests", () => ({
  getGuest: vi.fn(async () => null),
  createGuest: vi.fn(async () => {}),
  updateGuest: vi.fn(async () => {}),
}));
const astra = vi.hoisted(() => ({ updateOne: vi.fn(), findOne: vi.fn() }));
vi.mock("@/lib/astra/connection", () => ({ getAstraDB: () => ({ collection: () => astra }) }));
vi.mock("@/lib/db/convState", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/db/convState")>();
  return {
    ...actual,
    getConvState: vi.fn(async () => currentState),
    upsertConvState: vi.fn(async (...args: Parameters<typeof actual.upsertConvState>) => {
      if (useRealWriter) return actual.upsertConvState(...args);
      currentState = { ...(currentState || {}), ...args[2] };
    }),
    CONVSTATE_VERSION: "test",
    resolveGuestState: vi.fn(() => undefined),
  };
});
vi.mock("@/lib/agents", () => ({
  agentGraph: {
    invoke: vi.fn(async (input: any) => {
      const text = String(input?.normalizedMessage || "").toLowerCase();
      if (/desayuno/.test(text)) {
        return {
          messages: [{ role: "assistant", content: "Recepción puede confirmar las opciones de desayuno." }],
          category: "amenities_info",
          meta: {},
        };
      }
      if (/wifi|wi[- ]?fi/.test(text)) {
        return {
          messages: [{ role: "assistant", content: "Sí, hay wifi incluido." }],
          category: "amenities_info",
          meta: {},
        };
      }
      return {
        messages: [{ role: "assistant", content: "Respuesta base" }],
        category: "reservation",
        meta: {},
      };
    }),
  },
}));
vi.mock("@/lib/agents/stateUpdaterAgent", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/agents/stateUpdaterAgent")>();
  return {
    updateConversationState: vi.fn(async (...args: Parameters<typeof actual.updateConversationState>) => {
      if (useRealWriter) return actual.updateConversationState(...args);
      applyWriterPatch(args[2]);
    }),
  };
});
vi.mock("@/lib/prompts", () => ({
  defaultPrompt: "{{retrieved}}",
  curatedPrompts: {},
}));
vi.mock("@/lib/web/eventBus", () => ({ emitToConversation: vi.fn(() => {}) }));
vi.mock("@/lib/utils/debugLog", async (importOriginal) => {
  const { sanitizeForLogging } = await importOriginal<typeof import("@/lib/utils/debugLog")>();
  return { debugLog: vi.fn(), sanitizeForLogging };
});
vi.mock("@/lib/agents/knowledgeBaseAgent", () => ({
  answerWithKnowledge: vi.fn(async ({ question }: any) => {
    const text = String(question || "").toLowerCase();
    if (/desayuno/.test(text)) {
      return { ok: true, category: "amenities_info", answer: "Hay opciones sin gluten en el desayuno.", retrieved: [] };
    }
    if (/wifi|wi[- ]?fi/.test(text)) {
      return {
        ok: true,
        category: "amenities_info",
        answer: "Sí, hay wifi incluido.",
        promptKey: "wifi",
        retrieved: [],
      };
    }
    return {
      ok: true,
      category: "retrieval_based",
      answer: "Respuesta base",
      retrieved: [],
    };
  }),
}));
vi.mock("@langchain/openai", () => ({
  ChatOpenAI: class { constructor(_c: any) {} async invoke() { return { content: "Respuesta base" }; } },
}));

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEvidence as readPrivateEvidence } from "@/lib/experimental/sinRda/spool";
import { parseCapture } from "../../scripts/semantic-normalization-spike/sin-rda/process";
import { runAuditAdvisory } from "@/lib/agents/auditAgent";
import { debugLog } from "@/lib/utils/debugLog";
import { agentGraph } from "@/lib/agents";
import { answerWithKnowledge } from "@/lib/agents/knowledgeBaseAgent";
import { runMhFlowGraphCreateLateralPlan } from "@/lib/agents/mhFlowGraph";
import { updateConversationState } from "@/lib/agents/stateUpdaterAgent";
import { upsertConvState } from "@/lib/db/convState";
import { saveChannelMessageToAstra } from "@/lib/db/messages";
import { decideCreateLateral, type CreateLateralSignals } from "@/lib/handlers/pipeline/createLateralDecision";
import { composeCreateLateralComparison, handleIncomingMessage } from "@/lib/handlers/messageHandler";

let messageSequence = 0;

function msg(content: string, conversationId: string) {
  return {
    messageId: `${conversationId}-${++messageSequence}`,
    hotelId: "hotel999",
    channel: "web" as const,
    content,
    conversationId,
    sender: "guest",
    guestId: "guest-1",
    timestamp: new Date().toISOString(),
  };
}

function lastReply(sendReply: any, idx = -1): string {
  return String(sendReply.mock.calls.at(idx)?.[0] || "");
}

function summarizeResult(label: string, result: any) {
  console.log(
    `[EXP-CREATE-LATERAL] ${label} | domain=${result.domain} | fallback=${result.fallback} | pure=${result.pure} | create_continuity=${result.createContinuity}`
  );
}

function evaluateParity(handler: any, graph: any): "PARIDAD_OK" | "PARIDAD_PARCIAL" | "PARIDAD_NO" {
  if (handler.domain !== graph.domain) return "PARIDAD_NO";
  if (handler.fallback || graph.fallback) return "PARIDAD_NO";
  if (!handler.pure || !graph.pure) return "PARIDAD_PARCIAL";
  if (!handler.createContinuity || !graph.createContinuity) return "PARIDAD_PARCIAL";
  return "PARIDAD_OK";
}

async function runScenario(useGraph: boolean) {
  const sendReply = vi.fn(async () => {});
  vi.stubEnv("USE_MH_FLOW_GRAPH", useGraph ? "1" : "0");
  vi.stubEnv("USE_ORCHESTRATOR_AGENT", "0");

  currentState = null;
  const convId = `conv-exp-create-${useGraph ? "graph" : "handler"}`;

  await handleIncomingMessage(
    msg("quiero reservar del 1 al 5 de mayo para 2 personas", convId),
    { mode: "automatic", sendReply }
  );
  await handleIncomingMessage(
    msg("¿el wifi está incluido?", convId),
    { mode: "automatic", sendReply }
  );
  const lateralReply = lastReply(sendReply);
  const lateralDomain = currentState?.lastCategory || vi.mocked(saveChannelMessageToAstra).mock.calls.at(-1)?.[0]?.meta?.responseTrace?.category;
  const lateralFallback =
    lateralDomain === "retrieval_based" || lateralDomain === "out_of_scope" || lateralDomain === "fallback";
  const lateralPure =
    !/reserva|habitaci[oó]n|hu[eé]sped|fecha|disponibilidad|tarifa|precio|cotiz/i.test(lateralReply) &&
    !/^reservation/.test(lateralDomain || "") &&
    !/^modify/.test(lateralDomain || "") &&
    lateralDomain !== "cancel_reservation";
  const lateralHasCreatePrompt = /tipo de habitaci[oó]n|cu[aá]ntos hu[eé]spedes|a nombre de/i.test(lateralReply);

  await handleIncomingMessage(
    msg("sí, continuar", convId),
    { mode: "automatic", sendReply }
  );
  const followupReply = lastReply(sendReply);
  const createContinuity = /tipo de habitaci[oó]n/i.test(followupReply);


  return {
    domain: lateralDomain,
    fallback: lateralFallback,
    pure: lateralPure && !lateralHasCreatePrompt,
    createContinuity,
    lateralReply,
    followupReply,
  };
}

describe("EXP-PIPELINE-CREATE-LATERAL-PARITY-02", () => {
  beforeEach(() => {
    currentState = null;
    vi.clearAllMocks();
  });

  it("compares create-lateral behavior between handler and graph", async () => {
    const handlerResult = await runScenario(false);
    const graphResult = await runScenario(true);
    const parity = evaluateParity(handlerResult, graphResult);
    const expectedParity: "PARIDAD_OK" | "PARIDAD_PARCIAL" | "PARIDAD_NO" = "PARIDAD_OK";

    console.log("[EXP-CREATE-LATERAL] HANDLER");
    summarizeResult("handler", handlerResult);
    console.log("[EXP-CREATE-LATERAL] GRAPH");
    summarizeResult("graph", graphResult);
    console.log(`[EXP-CREATE-LATERAL] RESULT | ${parity}`);

    expect(handlerResult.lateralReply.length).toBeGreaterThan(0);
    expect(graphResult.lateralReply.length).toBeGreaterThan(0);
    expect(["PARIDAD_OK", "PARIDAD_PARCIAL", "PARIDAD_NO"]).toContain(parity);
    expect(parity).toBe(expectedParity);
    expect(handlerResult.createContinuity).toBe(true);
    expect(graphResult.createContinuity).toBe(true);
    expect(handlerResult.pure).toBe(true);
    expect(graphResult.pure).toBe(true);
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  vi.stubEnv("USE_ORCHESTRATOR_AGENT", "0");
  vi.stubEnv("USE_MH_FLOW_GRAPH", "0");
  vi.stubEnv("USE_PRE_POS_PIPELINE", "0");
  vi.stubEnv("FORCE_GENERATION", "0");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const revisionHash = createHash("sha256");
for (const path of [
  "lib/handlers/messageHandler.ts",
  "lib/agents/mhFlowGraph.ts",
  "lib/handlers/pipeline/createLateralDecision.ts",
  "test/unit/messageHandler.graph_parity_create_lateral.spec.ts",
]) {
  revisionHash.update(readFileSync(path));
}
const revision = `87e88b3837b5275363e5bf7d96656cbd97aad9a0+sha256:${revisionHash.digest("hex")}`;

type Comparison = Parameters<typeof composeCreateLateralComparison>[0];
type Observation = Parameters<Comparison["record"]>[0];
type Scenario = "wifi" | "throws" | "rejected" | "empty" | "unsafe" | "create" | "idle" | "complete" | "stable" | "breakfast" | "breakfastMiss" | "quoted" | "verification" | "categoryWriteError" | "categoryWriteErrorAfterApply" | "categoryWriteUncertain";

function applyKnowledgeFixture(scenario: Scenario) {
  const kb = vi.mocked(answerWithKnowledge);
  if (scenario === "throws") kb.mockRejectedValueOnce(new Error("offline KB rejection"));
  if (scenario === "rejected" || scenario === "breakfastMiss") kb.mockResolvedValueOnce({ ok: false, category: "amenities_info", answer: "" } as Awaited<ReturnType<typeof answerWithKnowledge>>);
  if (scenario === "empty") kb.mockResolvedValueOnce({ ok: true, category: "amenities_info", answer: " " } as Awaited<ReturnType<typeof answerWithKnowledge>>);
  if (scenario === "unsafe") kb.mockResolvedValueOnce({ ok: true, category: "reservation", answer: "Datos de reserva." } as Awaited<ReturnType<typeof answerWithKnowledge>>);
}

async function compareTurn(
  scenario: Scenario,
  point: "handler.inlineKb" | "mhFlowGraph.plan" | "canonical",
  varySignals?: (signals: CreateLateralSignals) => CreateLateralSignals,
) {
  currentState = null;
  messageSequence = 0;
  const conversation = "offline-conversation";
  const sendReply = vi.fn(async () => {});
  const options = { mode: "automatic" as const, sendReply };
  if (scenario !== "idle") {
    await handleIncomingMessage(msg("quiero reservar del 1 al 5 de mayo de 2027 para 2 personas", conversation), options);
    expect(currentState).toMatchObject({ activeFlow: "reservation", desiredAction: "create" });
    currentState.createDraftRevision = { startedAt: "2026-12-22T11:59:00.000Z", messageId: "offline-draft" };
  }
  if (["complete", "quoted", "verification"].includes(scenario)) {
    currentState.reservationSlots.roomType = "double";
    currentState.reservationSlots.guestName = "Nombre Ejemplo";
  }
  if (scenario === "quoted") {
    const { reservationSlots } = currentState;
    const proposal: LastProposal = {
      text: "Habitación doble por USD 140 por noche. ¿Confirmás la reserva?",
      available: true,
      availabilityStatus: "available",
      snapshot: { ...reservationSlots },
      options: [{ roomType: "double", pricePerNight: 140, currency: "USD", availability: 2 }],
      suggestedRoomType: "double",
      suggestedPricePerNight: 140,
      toolCall: {
        name: "checkAvailability",
        input: { hotelId: "hotel999", roomType: "double", numGuests: 2, checkIn: "2027-05-01", checkOut: "2027-05-05" },
        at: "2026-12-22T11:59:30.000Z",
        outputSummary: "available:true",
      },
    };
    Object.assign(currentState, {
      lastProposal: proposal,
      salesStage: "quote",
      conversationStage: "reservation_quoted",
      activeReservationContext: { ...currentState.activeReservationContext, phase: "quoted" },
    });
  }
  if (scenario === "verification") {
    const { checkIn, checkOut } = currentState.reservationSlots;
    const snapshot: PendingAvailabilityVerification = { checkIn, checkOut };
    currentState.pendingAvailabilityVerification = snapshot;
  }
  const incoming = msg(
    scenario === "create" ? "una habitación doble" :
      scenario === "stable" ? "¿A qué hora es el check-out?" :
        scenario === "breakfast" || scenario === "breakfastMiss" ? "¿Tienen opciones sin gluten en el desayuno?" : "¿El wifi está incluido?",
    conversation,
  );
  const before = structuredClone(currentState);
  vi.clearAllMocks();
  categoryApplications = 0;
  applyKnowledgeFixture(scenario);
  if (scenario === "categoryWriteError") {
    vi.mocked(updateConversationState).mockRejectedValueOnce(new Error("offline category writer rejection"));
  }
  if (scenario === "categoryWriteErrorAfterApply") {
    vi.mocked(updateConversationState).mockImplementationOnce(async (_hotel, _conversation, patch) => {
      applyWriterPatch(patch);
      throw new Error("offline writer response lost after application");
    });
  }
  if (scenario === "categoryWriteUncertain") {
    vi.mocked(updateConversationState).mockRejectedValueOnce(new Error("conversation state mutation result is uncertain"));
  }
  const plan = vi.fn<Comparison["plan"]>(
    (signals, correlation) => {
      const inputs = varySignals?.(signals) ?? signals;
      return point === "mhFlowGraph.plan" ? runMhFlowGraphCreateLateralPlan(inputs, correlation) :
        decideCreateLateral(inputs, "handler.inlineKb", correlation);
    },
  );
  const record = vi.fn<Comparison["record"]>();
  const compare = (message: ReturnType<typeof msg>) => point === "canonical"
    ? handleIncomingMessage(message, options)
    : composeCreateLateralComparison({
    correlation: { revision, turn: message.messageId, object: conversation },
    plan,
    record,
  })(message, options);
  await compare(incoming);
  const evidence = record.mock.calls.map(([observation]) => observation);
  if (point !== "canonical") expect(decideCreateLateral).toHaveBeenCalledTimes(plan.mock.calls.length);
  expect(runAuditAdvisory).not.toHaveBeenCalled();
  if (plan.mock.calls.length) {
    expect(plan).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(evidence[0].decision).toBe(plan.mock.results[0].value);
    const kbOrder = vi.mocked(answerWithKnowledge).mock.invocationCallOrder[0];
    if (kbOrder) expect(plan.mock.invocationCallOrder[0]).toBeLessThan(kbOrder);
  }
  const [userWrite, replyWrite] = vi.mocked(saveChannelMessageToAstra).mock.calls;
  expect(saveChannelMessageToAstra).toHaveBeenCalledTimes(2);
  expect(userWrite[0]).toMatchObject({ content: incoming.content, messageId: incoming.messageId });
  expect(replyWrite[0]).toMatchObject({ role: "ai" });
  const { messageId: _replyId, ...persistedReply } = replyWrite[0];
  const reply = {
    text: replyWrite[0].content,
    status: replyWrite[0].status,
    category: replyWrite[0].meta?.responseTrace?.category,
    source: replyWrite[0].meta?.responseTrace?.source,
    emitted: sendReply.mock.calls,
  };
  const result = {
    before,
    after: structuredClone(currentState),
    reply,
    messageWrites: [userWrite[0], persistedReply],
    categoryApplications,
    stateWrites: structuredClone(vi.mocked(updateConversationState).mock.calls),
    directWrites: structuredClone(vi.mocked(upsertConvState).mock.calls),
    kbCalls: structuredClone(vi.mocked(answerWithKnowledge).mock.calls),
    graphCalls: vi.mocked(agentGraph.invoke).mock.calls.length,
    routes: vi.mocked(debugLog).mock.calls
      .filter(([tag]) => tag === "[routing][decision]")
      .map(([, decision]) => decision),
    evidence,
    reengagement: undefined as unknown,
  };
  if (["wifi", "throws", "rejected", "empty", "unsafe", "breakfast", "breakfastMiss"].includes(scenario)) {
    vi.clearAllMocks();
    await compare(msg("Sí, continuar", conversation));
    expect(plan).not.toHaveBeenCalled();
    expect(answerWithKnowledge).not.toHaveBeenCalled();
    expect(agentGraph.invoke).not.toHaveBeenCalled();
    expect(lastReply(sendReply)).toMatch(/tipo de habitaci[oó]n/i);
    const messages = vi.mocked(saveChannelMessageToAstra).mock.calls;
    expect(messages).toHaveLength(2);
    expect(messages[1][0].meta?.responseTrace?.category).toBe("reservation");
    expect(updateConversationState).toHaveBeenCalledTimes(1);
    expect(upsertConvState).not.toHaveBeenCalled();
    result.reengagement = {
      response: lastReply(sendReply),
      category: messages[1][0].meta?.responseTrace?.category,
      status: messages[1][0].status,
      state: structuredClone(currentState),
      writes: structuredClone(vi.mocked(updateConversationState).mock.calls),
    };
  }
  return result;
}

function withoutExecutionPoint({ decision, ...effect }: Observation) {
  const { executionPoint: _, ...evidence } = decision.evidence!;
  return { ...effect, decision: { ...decision, evidence } };
}

describe("create lateral plan parity offline", () => {
  it.each([
    ["wifi", "kb", "accepted"],
    ["throws", "failsafe", "error"],
    ["rejected", "failsafe", "rejected"],
    ["empty", "failsafe", "empty"],
    ["unsafe", "failsafe", "unsafe"],
    ["create", null, null],
    ["idle", "kb", "accepted"],
    ["complete", "kb", "accepted"],
    ["stable", null, null],
  ] as const)("%s", async (scenario, outcome, kb) => {
    const { evidence: handlerEvidence, ...handler } = await compareTurn(scenario, "handler.inlineKb");
    const { evidence: graphEvidence, ...graph } = await compareTurn(scenario, "mhFlowGraph.plan");
    expect(graph).toEqual(handler);
    expect(graphEvidence.map(withoutExecutionPoint)).toEqual(handlerEvidence.map(withoutExecutionPoint));
    if (outcome === null) {
      expect(graphEvidence).toHaveLength(0);
      expect(graph.kbCalls).toHaveLength(0);
      expect(graph.graphCalls).toBe(0);
      expect(graph.reply.category).toBe(scenario === "create" ? "reservation" : "checkout_info");
      if (scenario === "create") {
        expect(graph.reply.text).toMatch(/nombre/i);
        expect(graph.stateWrites).toHaveLength(1);
      } else {
        expect(graph.routes).toContainEqual(expect.objectContaining({
          route_source: "stable_intents_guard", route_match: "faq_check_out_time",
        }));
      }
      return;
    }
    expect(graphEvidence).toHaveLength(1);
    expect(graphEvidence[0]).toMatchObject({
      outcome, kb,
      decision: { evidence: { executionPoint: "mhFlowGraph.plan", revision } },
    });
    expect(graph.kbCalls).toHaveLength(1);
    expect(graph.graphCalls).toBe(0);
    expect(graph.reply.category).toBe("amenities_info");
    expect(graph.reply.status).toBe("sent");
    expect(graph.reply.emitted).toHaveLength(1);
    expect(graph.reply.source).toBe(outcome === "kb" ? "knowledgeBaseAgent" : "create_lateral_failsafe");
    expect(graph.reply.text).toMatch(/wi-fi|wifi/i);
    expect(graph.reply.text).not.toMatch(/tipo de habitaci[oó]n/i);
    if (scenario === "idle" || scenario === "complete") {
      expect(graphEvidence[0].decision.kind).toBe("delegate");
      expect(graph.directWrites).toEqual([]);
      if (scenario === "idle") {
        expect(graph.stateWrites).toEqual([]);
        expect(graph.after).toEqual(graph.before);
      } else {
        expect(graph.stateWrites).toEqual([["hotel999", "offline-conversation", { lastCategory: "amenities_info", updatedBy: "ai" }]]);
        expect(graph.after).toEqual({ ...graph.before, lastCategory: "amenities_info", updatedBy: "ai" });
      }
      return;
    }
    expect(graphEvidence[0].decision).toMatchObject({
      kind: "informational_lateral",
      evidence: { preserveDraft: true, derivedInputs: { missingField: "roomType", focus: "create" } },
    });
    expect(graph.stateWrites).toEqual([["hotel999", "offline-conversation", { lastCategory: "amenities_info", updatedBy: "ai" }]]);
    expect(graph.directWrites).toEqual([]);
    expect(graph.after).toEqual({ ...graph.before, lastCategory: "amenities_info", updatedBy: "ai" });
    // The mocked hotel policy supplies this fact independently of the routing rule.
    expect(graph.reply.text).toBe(outcome === "kb"
      ? "Sí, hay wifi incluido."
      : "Sí, contamos con Wi-Fi en el hotel. Si querés, confirmo la red y los datos de acceso con recepción.");
    if (scenario === "wifi") console.info("[offline create lateral]", JSON.stringify(graphEvidence[0]));
  });
});

describe("mhFlowGraph lateral plan node", () => {
  const signals: CreateLateralSignals = {
    createContext: true, activeCreateFlow: true, focus: "create", missingField: "roomType", dominantDomain: "faq",
    reservationData: { slot: false, extractedGuestName: false, nameLike: false, orderedDates: false },
    lockCompatible: false, failsafeCategory: "amenities_info",
    exclusions: { modify: false, nearby: false, event: false, pricing: false, eventFollowup: false, visual: false },
  };
  const correlation = { revision, turn: "offline-turn", object: "offline-conversation" };

  it("records later predicates even when earlier ones fail", () => {
    const result = runMhFlowGraphCreateLateralPlan({
      ...signals, createContext: false, missingField: null, failsafeCategory: null,
    }, correlation);
    expect(result.evidence).toMatchObject({
      conditions: { createContext: false, informativeDomain: true, hasMissingField: false, hasFailsafe: false },
      notEvaluated: [],
      outsideTrace: expect.arrayContaining(["stable intents", "transactional and continuation returns"]),
    });
  });

  it.each([
    [{ reservationData: { ...signals.reservationData, slot: true } }, "noSlot"],
    [{ reservationData: { ...signals.reservationData, extractedGuestName: true } }, "noExtractedGuestName"],
    [{ lockCompatible: true }, "noCompatibleLock"],
    [{ focus: "modify" }, "coherentFocus"],
    [{ missingField: null }, "hasMissingField"],
    [{ failsafeCategory: null }, "hasFailsafe"],
    [{ exclusions: { ...signals.exclusions, visual: true } }, "notVisual"],
  ] as const)("changes the decision when %j changes", (change, rejectedCondition) => {
    expect(runMhFlowGraphCreateLateralPlan(signals, correlation).kind).toBe("informational_lateral");
    expect(runMhFlowGraphCreateLateralPlan({ ...signals, ...change }, correlation)).toMatchObject({
      kind: "delegate", evidence: { conditions: { [rejectedCondition]: false }, executionPoint: "mhFlowGraph.plan" },
    });
    expect(answerWithKnowledge).not.toHaveBeenCalled();
    expect(updateConversationState).not.toHaveBeenCalled();
  });
});

function differentialDigest({ evidence: _, categoryApplications: _applications, ...observed }: Awaited<ReturnType<typeof compareTurn>>) {
  return createHash("sha256").update(JSON.stringify(observed)).digest("hex");
}

// Recorded by running this suite's baseline differential tests against the
// unmodified messageHandler.ts from 87e88b3 with the same clock and mocks.
const baselineObservations = {
  breakfast: "e5aab065a94d00114977a2ef22932b66af39da6615291769a5cfd137e952aa76",
  breakfastMiss: "f42f5ebbd2a6b22fd3e7aa8fa7c9f6739015a196bf1a3fe1059729d3a9da7e50",
  quoted: "ca54370286cdd87267002d9eb82a0615104598671fcef8d4e158975ec4924f1c",
  verification: "a3bdf4a8aeb16bb5409d0327bed4d3405b65214f882b3391562c171f8838bf05",
} as const;
const differentialCases = Object.keys(baselineObservations) as Array<keyof typeof baselineObservations>;

describe("FIX01 baseline differential", () => {
  it.each(differentialCases)("%s", async (scenario) => {
    const result = await compareTurn(scenario, "canonical");
    expect(differentialDigest(result)).toBe(baselineObservations[scenario]);
    const missed = scenario === "breakfastMiss";
    const expectedPatch = ["hotel999", "offline-conversation", { lastCategory: "amenities_info", updatedBy: "ai" }];
    expect(result.kbCalls).toHaveLength(1);
    expect(result.graphCalls).toBe(missed ? 1 : 0);
    expect(result.stateWrites).toEqual(missed
      ? [expectedPatch, ["hotel999", "offline-conversation", { selectedReservationTarget: null, updatedBy: "ai" }]]
      : [expectedPatch]);
    expect(result.directWrites).toEqual([]);
    expect(result.after).toEqual({
      ...result.before, lastCategory: "amenities_info", updatedBy: "ai",
      ...(missed ? { selectedReservationTarget: null } : {}),
    });
    expect(result.reply).toMatchObject({
      category: "amenities_info",
      status: "sent",
      source: missed ? null : "knowledgeBaseAgent",
    });
    if (scenario === "breakfast" || missed) {
      expect(result.reply.text).toBe(missed
        ? "Recepción puede confirmar las opciones de desayuno."
        : "Hay opciones sin gluten en el desayuno.");
      expect(result.reengagement).toMatchObject({ category: "reservation" });
    }
  });
});

describe("FIX01 experimental boundary", () => {
  it.each(differentialCases)("matches the baseline observation for %s", async (scenario) => {
    const handler = await compareTurn(scenario, "handler.inlineKb");
    const graph = await compareTurn(scenario, "mhFlowGraph.plan");
    expect(differentialDigest(handler)).toBe(baselineObservations[scenario]);
    expect(differentialDigest(graph)).toBe(baselineObservations[scenario]);
    expect(graph.evidence.map(withoutExecutionPoint)).toEqual(handler.evidence.map(withoutExecutionPoint));
    expect(graph.evidence).toHaveLength(1);
    expect(graph.evidence[0].decision.kind).toBe("delegate");
    const misses = scenario === "breakfastMiss";
    expect(graph.evidence[0]).toMatchObject({
      outcome: misses ? "delegated" : "kb",
      effectsRequested: { kb: true, categoryPatch: !misses },
      decision: { evidence: {
        conditions: scenario === "breakfast" || misses ? { hasFailsafe: false } : { hasMissingField: false },
        notEvaluated: [],
      } },
    });
    if (scenario === "quoted") expect(graph.after.lastProposal).toEqual(graph.before.lastProposal);
    if (scenario === "verification") {
      expect(graph.after.pendingAvailabilityVerification).toEqual(graph.before.pendingAvailabilityVerification);
    }
  });

  it("does not relabel an accepted KB response as a miss after a category writer failure", async () => {
    const graph = await compareTurn("categoryWriteError", "mhFlowGraph.plan");
    expect(graph.evidence[0]).toMatchObject({
      decision: { kind: "informational_lateral" },
      kb: "accepted",
      outcome: "delegated",
      effectsRequested: { kb: true, categoryPatch: true },
    });
    expect(graph.kbCalls).toHaveLength(1);
    expect(graph.graphCalls).toBe(1);
    expect(graph.stateWrites.filter(([, , patch]) => "lastCategory" in patch)).toHaveLength(1);
    expect(graph.routes).not.toContainEqual(expect.objectContaining({ route_source: "create_lateral_failsafe" }));
  });

  it("changes the executed miss policy when the graph receives no failsafe coverage", async () => {
    const admitted = await compareTurn("rejected", "mhFlowGraph.plan");
    const delegated = await compareTurn("rejected", "mhFlowGraph.plan", (signals) => ({
      ...signals, failsafeCategory: null,
    }));
    expect(admitted.evidence[0]).toMatchObject({
      decision: { kind: "informational_lateral", onKbMiss: "failsafe" },
      outcome: "failsafe",
      effectsRequested: { kb: true, categoryPatch: true },
    });
    expect(delegated.evidence[0]).toMatchObject({
      decision: { kind: "delegate", onKbMiss: "continue" },
      outcome: "delegated",
      effectsRequested: { kb: true, categoryPatch: false },
    });
    expect(delegated.kbCalls).toEqual(admitted.kbCalls);
    expect(delegated.graphCalls).toBe(1);
    expect(admitted.graphCalls).toBe(0);
    expect(delegated.reply.source).not.toBe("create_lateral_failsafe");
  });
});

describe("FIX02 category writer cardinality", () => {
  const categoryPatch = ["hotel999", "offline-conversation", { lastCategory: "amenities_info", updatedBy: "ai" }];
  const referencePatch = ["hotel999", "offline-conversation", { selectedReservationTarget: null, updatedBy: "ai" }];

  it.each([
    ["wifi", "acknowledged", 1],
    ["categoryWriteError", "unconfirmed", 0],
    ["categoryWriteErrorAfterApply", "unconfirmed", 1],
    ["categoryWriteUncertain", "unconfirmed", null],
  ] as const)("%s", async (scenario, categoryPatchResult, applications) => {
    const run = await compareTurn(scenario, "mhFlowGraph.plan");
    const resolvedByKb = scenario === "wifi";
    expect(run.evidence).toHaveLength(1);
    expect(run.evidence[0]).toMatchObject({
      decision: { kind: "informational_lateral" },
      kb: "accepted",
      outcome: resolvedByKb ? "kb" : "delegated",
      categoryPatchResult,
      effectsRequested: { kb: true, categoryPatch: true },
    });
    expect(run.kbCalls).toHaveLength(1);
    expect(run.graphCalls).toBe(resolvedByKb ? 0 : 1);
    expect(run.stateWrites).toEqual(resolvedByKb ? [categoryPatch] : [categoryPatch, referencePatch]);
    expect(run.directWrites).toEqual([]);
    expect(run.routes).not.toContainEqual(expect.objectContaining({ route_source: "create_lateral_failsafe" }));
    expect(run.messageWrites).toHaveLength(2);
    expect(run.reply).toMatchObject({
      text: "Sí, hay wifi incluido.",
      category: "amenities_info",
      status: "sent",
      source: resolvedByKb ? "knowledgeBaseAgent" : null,
      emitted: [["Sí, hay wifi incluido."]],
    });
    const { lastCategory, updatedBy: _metadata, ...protectedAfter } = run.after;
    const { lastCategory: originalCategory, updatedBy: _originalMetadata, ...protectedBefore } = run.before;
    expect(protectedAfter).toEqual(protectedBefore);
    if (applications !== null) {
      expect(run.categoryApplications).toBe(applications);
      expect(lastCategory).toBe(applications === 1 ? "amenities_info" : originalCategory);
    }
  });

  it("preserves canonical category writes when the decision delegates", async () => {
    const run = await compareTurn("categoryWriteError", "mhFlowGraph.plan", (signals) => ({
      ...signals, failsafeCategory: null,
    }));
    expect(run.evidence[0]).toMatchObject({
      decision: { kind: "delegate" },
      kb: "accepted",
      categoryPatchResult: "unconfirmed",
    });
    expect(run.stateWrites).toEqual([categoryPatch, categoryPatch, referencePatch]);
    expect(run.categoryApplications).toBe(1);
    expect(run.graphCalls).toBe(1);
  });
});

describe("server-selected Web turn", () => {
  let selectedSequence = 0;
  const evidencePrefix = "[lab-create-lateral] ";

  function evidenceLines(logCalls: unknown[][]) {
    return logCalls.flatMap(([line]) => typeof line === "string" && line.startsWith(evidencePrefix) ? [line] : []);
  }

  function readEvidence(logCalls: unknown[][]) {
    const lines = evidenceLines(logCalls);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/[\r\n]/);
    return JSON.parse(lines[0].slice(evidencePrefix.length)) as Observation & { hotelId: string };
  }

  function authorizeTurn(content: string) {
    const turn = msg(content, "offline-selected");
    const id = "guest:" + createHash("sha256").update(String(++selectedSequence)).digest("hex");
    vi.stubEnv("LAB_CREATE_LATERAL_ENABLED", "1");
    vi.stubEnv("LAB_CREATE_LATERAL_HOTEL_ID", turn.hotelId);
    vi.stubEnv("LAB_CREATE_LATERAL_CONVERSATION_ID", turn.conversationId);
    vi.stubEnv("LAB_CREATE_LATERAL_MESSAGE_ID", id);
    return { ...turn, messageId: id, sourceMsgId: id, sourceProvider: "web", direction: "in" as const, role: "user" as const };
  }

  function selectObserver(incoming: ReturnType<typeof authorizeTurn>, directory: string, enabled = true) {
    vi.stubEnv("SIN_RDA_CAPTURE", enabled ? "1" : "0");
    vi.stubEnv("SIN_RDA_HOTEL_ID", incoming.hotelId);
    vi.stubEnv("SIN_RDA_CONVERSATION_ID", incoming.conversationId);
    vi.stubEnv("SIN_RDA_DIRECTORY", directory);
  }

  const graphEvaluations = () => vi.mocked(decideCreateLateral).mock.calls
    .filter(([, point]) => point === "mhFlowGraph.plan");

  beforeEach(() => {
    currentState = null;
  });

  it.each(["off", "channel", "hotel", "conversation", "message", "source", "provider", "direction"] as const)(
    "isolates the selected turn from %s", async (dimension) => {
      const incoming = authorizeTurn("¿El wifi está incluido?");
      if (dimension === "off") vi.stubEnv("LAB_CREATE_LATERAL_ENABLED", "");
      const mismatch = {
        channel: { channel: "email" as const },
        hotel: { hotelId: "other-hotel" },
        conversation: { conversationId: "other-conversation" },
        message: { messageId: "another-message" },
        source: { sourceMsgId: undefined },
        provider: { sourceProvider: undefined },
        direction: { direction: "out" as const },
        off: {},
      }[dimension];
      await handleIncomingMessage({ ...incoming, ...mismatch }, { mode: "automatic", sendReply: async () => {} });
      expect(graphEvaluations()).toHaveLength(0);
    },
  );

  it.each(["wifi", "throws", "breakfastMiss", "categoryWriteError", "categoryWriteErrorAfterApply"] as const)(
    "observes the real writer without changing Web effects for %s", async scenario => {
      const draftTurn = authorizeTurn("¿El wifi está incluido?");
      const options = { mode: "automatic" as const, sendReply: vi.fn(async () => {}) };
      await handleIncomingMessage(msg("quiero reservar del 1 al 5 de mayo de 2027 para 2 personas", draftTurn.conversationId), options);
      const draft = { ...structuredClone(currentState), updatedAt: "2026-12-22T11:59:59.000Z",
        _id: `${draftTurn.hotelId}:${draftTurn.conversationId}`,
        hotelId: draftTurn.hotelId, conversationId: draftTurn.conversationId,
      };
      const directory = await mkdtemp(join(tmpdir(), "sin-rda-lateral-"));
      const beforeWrite = scenario === "categoryWriteError";
      const afterWrite = scenario === "categoryWriteErrorAfterApply";
      const delegated = scenario === "breakfastMiss" || beforeWrite || afterWrite;

      async function run(enabled: boolean) {
        currentState = structuredClone(draft);
        vi.clearAllMocks();
        const incoming = authorizeTurn(scenario === "breakfastMiss"
          ? "¿Tienen opciones sin gluten en el desayuno?" : "¿El wifi está incluido?");
        selectObserver(incoming, directory, enabled);
        applyKnowledgeFixture(beforeWrite || afterWrite ? "wifi" : scenario);
        useRealWriter = true;
        astra.findOne.mockImplementation(async () => currentState);
        astra.updateOne.mockImplementation(async (_filter, update) => {
          currentState = { ...currentState, ...update.$set };
          if (afterWrite && update.$set.lastCategory === "amenities_info") throw new Error("fixture lost transport receipt");
          return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        });
        if (beforeWrite) {
          vi.mocked(updateConversationState).mockImplementationOnce(async () => {
            throw new Error("fixture rejected before updateOne");
          });
        }
        await handleIncomingMessage(incoming, options);
        const outbound = vi.mocked(saveChannelMessageToAstra).mock.calls.filter(([entry]) => entry.role === "ai");
        return {
          kb: structuredClone(vi.mocked(answerWithKnowledge).mock.calls),
          writes: structuredClone(astra.updateOne.mock.calls),
          logicalWrites: structuredClone(vi.mocked(updateConversationState).mock.calls.map(call => call.slice(0, 3))),
          state: structuredClone(currentState),
          replies: outbound.map(([entry]) => [entry.content, entry.status]),
          emissions: structuredClone(options.sendReply.mock.calls),
        };
      }

      try {
        const baseline = await run(false);
        expect(await run(true)).toEqual(baseline);
        await vi.waitFor(async () => expect(await readdir(directory)).toEqual([expect.stringMatching(/\.capture\.json$/)]));
        const [name] = await readdir(directory);
        const capture = parseCapture(await readPrivateEvidence(join(directory, name)));
        expect(capture.lateral?.anchor).toMatchObject({ document: "present", updatedAt: draft.updatedAt });
        const plan = capture.events.find(event => event.event === "decision" && event.point === "createLateralPlan")!;
        const outcome = capture.events.find(event => event.event === "decision-outcome")!;
        expect(plan.fields).toMatchObject({ author: "mhFlowGraph.plan" });
        expect(outcome.fields).toMatchObject({
          decisionId: plan.id,
          outcome: delegated ? "delegated" : scenario === "throws" ? "failsafe" : "kb",
        });
        const requests = capture.events.filter(event => event.event === "state-request" && event.point === "upsertConvState" &&
          "lateral" in event.fields && (event.fields.lateral as { decisionId?: string }).decisionId === plan.id);
        if (beforeWrite || scenario === "breakfastMiss") expect(requests).toHaveLength(0);
        else {
          expect(requests).toHaveLength(1);
          const [request] = requests;
          expect(request).toMatchObject({ operationId: request.id, fields: { lateral: {
            decisionId: plan.id, protectedSet: [], protectedUnset: [], category: "amenities_info",
          } } });
          const receipt = capture.events.find(event => event.event === "state-result" && event.operationId === request.id)!;
          expect(receipt.fields).toMatchObject({ outcome: afterWrite ? "uncertain" : "modified" });
          const ordered = [plan, request, receipt, outcome].map(event => capture.events.indexOf(event));
          expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
        }
      } finally {
        useRealWriter = false;
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it("runs the canonical turn once when the experimental module import rejects", async () => {
    const incoming = authorizeTurn("¿El wifi está incluido?");
    const sendReply = vi.fn(async () => {});
    const options = { mode: "automatic" as const, sendReply };
    vi.stubEnv("LAB_CREATE_LATERAL_ENABLED", "0");
    await handleIncomingMessage(msg("quiero reservar del 1 al 5 de mayo de 2027 para 2 personas", incoming.conversationId), options);
    const draft = structuredClone(currentState);

    async function runTurn() {
      currentState = structuredClone(draft);
      vi.clearAllMocks();
      await handleIncomingMessage({ ...incoming }, options);
      expect(decideCreateLateral).toHaveBeenCalledTimes(1);
      expect(decideCreateLateral).toHaveBeenCalledWith(expect.anything(), "handler.inlineKb");
      expect(answerWithKnowledge).toHaveBeenCalledTimes(1);
      expect(updateConversationState).toHaveBeenCalledTimes(1);
      expect(upsertConvState).not.toHaveBeenCalled();
      expect(agentGraph.invoke).not.toHaveBeenCalled();
      expect(saveChannelMessageToAstra).toHaveBeenCalledTimes(2);
      const [[inbound], [outbound]] = vi.mocked(saveChannelMessageToAstra).mock.calls;
      expect(inbound.messageId).toBe(incoming.messageId);
      expect(outbound).toMatchObject({ role: "ai", content: "Sí, hay wifi incluido.", status: "sent" });
      expect(sendReply).toHaveBeenCalledExactlyOnceWith(outbound.content);
      const { messageId: _outboundId, ...persistedReply } = outbound;
      return {
        inbound,
        persistedReply,
        state: structuredClone(currentState),
        stateWrites: structuredClone(vi.mocked(updateConversationState).mock.calls),
        emissions: [...sendReply.mock.calls],
      };
    }

    const canonical = await runTurn();
    const directory = await mkdtemp(join(tmpdir(), "sin-rda-lateral-import-"));
    selectObserver(incoming, directory);
    vi.stubEnv("LAB_CREATE_LATERAL_ENABLED", "1");
    const rejectImport = vi.fn(async () => { throw new Error("offline experimental module load failure"); });
    vi.doMock("@/lib/agents/mhFlowGraph", rejectImport);
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      expect(await runTurn()).toEqual(canonical);
      expect(rejectImport).toHaveBeenCalledTimes(1);
      expect(graphEvaluations()).toHaveLength(0);
      expect(evidenceLines(log.mock.calls)).toHaveLength(0);
    } finally {
      log.mockRestore();
      vi.doUnmock("@/lib/agents/mhFlowGraph");
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("preserves canonical delegation when the selected plan does not cover a KB miss", async () => {
    const incoming = authorizeTurn("¿Tienen opciones sin gluten en el desayuno?");
    const options = { mode: "automatic" as const, sendReply: vi.fn(async () => {}) };
    await handleIncomingMessage(msg("quiero reservar del 1 al 5 de mayo de 2027 para 2 personas", incoming.conversationId), options);
    const slots = structuredClone(currentState.reservationSlots);
    vi.clearAllMocks();
    applyKnowledgeFixture("breakfastMiss");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await handleIncomingMessage(incoming, options);
      expect(graphEvaluations()).toHaveLength(1);
      expect(readEvidence(log.mock.calls)).toMatchObject({
        outcome: "delegated",
        decision: expect.objectContaining({ kind: "delegate" }),
        kb: "rejected",
      });
      expect(agentGraph.invoke).toHaveBeenCalledTimes(1);
      expect(lastReply(options.sendReply)).toBe("Recepción puede confirmar las opciones de desayuno.");
      expect(currentState.reservationSlots).toEqual(slots);
    } finally {
      log.mockRestore();
    }
  });

  it("claims the identity at the decision boundary and deduplicates concurrent replays", async () => {
    const incoming = authorizeTurn("¿El wifi está incluido?");
    const options = { mode: "automatic" as const, sendReply: vi.fn(async () => {}) };
    const directory = await mkdtemp(join(tmpdir(), "sin-rda-lateral-replay-"));
    selectObserver(incoming, directory);
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await handleIncomingMessage({ ...incoming, content: "¿A qué hora es el check-out?" }, options);
      expect(graphEvaluations()).toHaveLength(0);
      await Promise.all([handleIncomingMessage(incoming, options), handleIncomingMessage(incoming, options)]);
      expect(graphEvaluations()).toHaveLength(1);
      expect(log).toHaveBeenCalledTimes(1);
      const evidence = readEvidence(log.mock.calls);
      expect(evidence).toMatchObject({
        hotelId: incoming.hotelId,
        decision: expect.objectContaining({ evidence: expect.objectContaining({
          turn: incoming.messageId, object: incoming.conversationId, executionPoint: "mhFlowGraph.plan",
        }) }),
      });
      const planIndex = vi.mocked(decideCreateLateral).mock.calls.findIndex(([, point]) => point === "mhFlowGraph.plan");
      expect(evidence.decision).toStrictEqual(vi.mocked(decideCreateLateral).mock.results[planIndex].value);
      await vi.waitFor(async () => expect(await readdir(directory)).toEqual([expect.stringMatching(/\.capture\.json$/)]));
      const [name] = await readdir(directory);
      const capture = parseCapture(await readPrivateEvidence(join(directory, name)));
      expect(capture.lateral).toBeDefined();
      expect(capture.events.filter(event => event.point === "createLateralPlan" && event.event === "decision")).toHaveLength(1);
    } finally {
      log.mockRestore();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("recovers the complete nested decision from a single JSON log line", async () => {
    const incoming = authorizeTurn("¿El wifi está incluido?");
    const options = { mode: "automatic" as const, sendReply: vi.fn(async () => {}) };
    await handleIncomingMessage(msg("quiero reservar del 1 al 5 de mayo de 2027 para 2 personas", incoming.conversationId), options);
    vi.clearAllMocks();
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await handleIncomingMessage({ ...incoming, meta: { authorization: "Bearer offline-private-fixture" } }, options);
      expect(decideCreateLateral).toHaveBeenCalledTimes(1);
      expect(graphEvaluations()).toHaveLength(1);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]).toHaveLength(1);
      expect(evidenceLines(log.mock.calls)[0]).not.toContain("offline-private-fixture");
      expect(evidenceLines(log.mock.calls)[0]).not.toContain(incoming.content);
      const observedDecision = vi.mocked(decideCreateLateral).mock.results[0].value;
      const recovered = readEvidence(log.mock.calls);
      expect(recovered).toStrictEqual({
        hotelId: incoming.hotelId,
        decision: observedDecision,
        outcome: "kb",
        kb: "accepted",
        category: "amenities_info",
        effectsRequested: { kb: true, categoryPatch: true },
        categoryPatchResult: "acknowledged",
      });
      expect(recovered.decision.evidence).toMatchObject({
        turn: incoming.messageId,
        object: incoming.conversationId,
        executionPoint: "mhFlowGraph.plan",
        derivedInputs: { reservationData: { slot: false }, exclusions: { visual: false } },
        signalSources: { createContext: "isCreateContextActive" },
        conditions: { activeCreate: true, hasMissingField: true },
        notEvaluated: [],
        outsideTrace: expect.arrayContaining(["stable intents", "transactional and continuation returns"]),
      });
    } finally {
      log.mockRestore();
    }
  });

  it.each(["wifi", "throws", "categoryWriteError", "categoryWriteErrorAfterApply"] as const)(
    "preserves the selected Create turn and reports observed effects for %s", async (scenario) => {
      const options = { mode: "automatic" as const, sendReply: vi.fn(async () => {}) };
      const incoming = authorizeTurn("¿El wifi está incluido?");
      await handleIncomingMessage(msg("quiero reservar del 1 al 5 de mayo de 2027 para 2 personas", incoming.conversationId), options);
      const slots = structuredClone(currentState.reservationSlots);
      vi.clearAllMocks();
      applyKnowledgeFixture(scenario);
      const failed = scenario === "categoryWriteError" || scenario === "categoryWriteErrorAfterApply";
      categoryApplications = 0;
      if (failed) {
        vi.mocked(updateConversationState).mockImplementationOnce(async (_hotel, _conversation, patch) => {
          if (scenario === "categoryWriteErrorAfterApply") applyWriterPatch(patch);
          throw new Error("offline writer response failed");
        });
      }
      const log = vi.spyOn(console, "info").mockImplementation(() => {
        if (scenario === "wifi") throw new Error("offline evidence sink failure");
      });
      try {
        await handleIncomingMessage(incoming, options);
        expect(graphEvaluations()).toHaveLength(1);
        expect(decideCreateLateral).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledTimes(1);
        expect(readEvidence(log.mock.calls)).toMatchObject({
          outcome: failed ? "delegated" : scenario === "throws" ? "failsafe" : "kb",
          effectsRequested: { kb: true, categoryPatch: true },
          categoryPatchResult: failed ? "unconfirmed" : "acknowledged",
        });
        expect(updateConversationState).toHaveBeenCalled();
        expect(vi.mocked(updateConversationState).mock.calls.filter(([, , patch]) => "lastCategory" in patch)).toHaveLength(1);
        expect(categoryApplications).toBe(scenario === "categoryWriteError" ? 0 : 1);
        expect(currentState.reservationSlots).toEqual(slots);
        expect(currentState.desiredAction).toBe("create");
        if (!failed) expect(lastReply(options.sendReply)).toMatch(/wi-fi|wifi/i);
        await handleIncomingMessage(msg("Sí, continuar", incoming.conversationId), options);
        expect(lastReply(options.sendReply)).toMatch(/tipo de habitaci[oó]n/i);
        expect(graphEvaluations()).toHaveLength(1);
      } finally {
        log.mockRestore();
      }
    },
  );
});
