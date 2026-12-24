// Path: test/integration/guest_web_real_pipeline_continuity.spec.ts

import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Capture } from "@/lib/experimental/sinRda/capture";
import { readEvidence } from "@/lib/experimental/sinRda/spool";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { getCollection } from "../mocks/astra";

const runtimeMocks = vi.hoisted(() => ({
  agentInvoke: vi.fn(),
  resolveGuestIdentity: vi.fn(),
}));

vi.unmock("@/lib/pipeline/handleChannelMessage");
vi.unmock("@/lib/handlers/messageHandler");
vi.unmock("@/lib/services/messages");

vi.mock("@/lib/agents", () => ({
  agentGraph: { invoke: runtimeMocks.agentInvoke },
}));

vi.mock("@/lib/agents/knowledgeBaseAgent", () => ({
  answerWithKnowledge: vi.fn(async () => ({ ok: false, answer: "", category: null, promptKey: null })),
}));

vi.mock("@/lib/agents/retrieval_based", () => ({
  retrievalBased: vi.fn(async () => ({ messages: [], meta: {} })),
}));

vi.mock("@/lib/pipeline/resolveGuestIdentity", () => ({
  resolveGuestIdentity: runtimeMocks.resolveGuestIdentity,
}));

vi.mock("@/lib/config/hotelConfig.server", () => ({
  getHotelConfig: vi.fn(async (hotelId: string) => ({
    hotelId,
    defaultLanguage: "es",
    channelConfigs: { web: { enabled: true, mode: "automatic" } },
  })),
}));

vi.mock("@/lib/adapters/registry", () => ({ getAdapter: vi.fn(() => null) }));
vi.mock("@/lib/utils/language", () => ({ detectLanguage: vi.fn(async () => "es") }));
vi.mock("@/lib/web/eventBus", () => ({ emitToConversation: vi.fn() }));
vi.mock("@/lib/utils/debugLog", () => ({ debugLog: vi.fn(), logToFile: vi.fn() }));
vi.mock("@langchain/openai", () => ({
  ChatOpenAI: class {
    async invoke() { return new AIMessage("isolated provider response"); }
  },
}));

describe("Guest Web continuity through the real conversational pipeline", () => {
  beforeEach(() => {
    vi.stubEnv("FORCE_GENERATION", "1");
    vi.stubEnv("ENABLE_TEST_FASTPATH", "0");
    vi.stubEnv("DEBUG_FASTPATH", "0");
    vi.stubEnv("GUEST_WEB_CONVERSATION_SECRET", "real-pipeline-guest-secret-with-at-least-32-bytes");
    runtimeMocks.resolveGuestIdentity.mockReset();
    runtimeMocks.resolveGuestIdentity.mockResolvedValue({
      guestId: "guest-real-pipeline",
      guestAlias: "web:ws_real_pipeline",
    });
    runtimeMocks.agentInvoke.mockReset();
    runtimeMocks.agentInvoke.mockImplementation(async (state: { messages?: Array<{ content?: unknown }> }) => {
      const texts = (state.messages ?? []).map((message) => String(message.content ?? ""));
      const loadedFirstTurn = texts.some((text) => text.includes("ALFA-947"));
      return {
        ...state,
        category: "retrieval_based",
        messages: [new AIMessage(loadedFirstTurn ? "runtime-context-loaded:ALFA-947" : "runtime-turn-accepted")],
        meta: { debug: { route_source: "controlled_test_provider" } },
      };
    });
  });

  it("loads the first persisted turn into the fourth real messageHandler invocation", async () => {
    const [{ POST }, conversations, capability] = await Promise.all([
      import("@/app/api/chat/route"),
      import("@/lib/db/conversations"),
      import("@/lib/auth/guestConversationCapability"),
    ]);
    const hotelId = `hotel-real-${crypto.randomUUID()}`;
    const conversationId = `conv-real-${crypto.randomUUID()}`;
    const webSubject = `ws_${crypto.randomUUID()}`;
    const jti = crypto.randomUUID();
    const grant = capability.createGuestWebGrant({ webSubject, jti });
    await conversations.createConversation({
      hotelId,
      conversationId,
      channel: "web",
      lang: "es",
      guestId: "guest-real-pipeline",
      metadata: { guestWebGrant: grant },
    });
    const token = await capability.issueGuestConversationCapability({ hotelId, conversationId, jti, grant });

    const queries = [
      "Dato inicial de continuidad: ALFA-947",
      "Segundo turno de continuidad general",
      "Tercer turno de continuidad general",
      "Recuperá el dato indicado al inicio",
    ];
    const payloads: any[] = [];
    for (const query of queries) {
      const response = await POST(new Request("http://localhost/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          query,
          messageId: crypto.randomUUID(),
          hotelId,
          conversationId,
          channel: "web",
        }),
      }));
      expect(response.status).toBe(200);
      payloads.push(await response.json());
    }

    expect(payloads.map((payload) => payload.conversationId)).toEqual([
      conversationId,
      conversationId,
      conversationId,
      conversationId,
    ]);
    expect(payloads[3].response).toContain("runtime-context-loaded:ALFA-947");
    expect(runtimeMocks.agentInvoke).toHaveBeenCalledTimes(4);
    const fourthInput = runtimeMocks.agentInvoke.mock.calls[3][0] as { messages: Array<{ content?: unknown }> };
    expect(fourthInput.messages.map((message) => String(message.content ?? "")))
      .toContain("Dato inicial de continuidad: ALFA-947");

    const persistedMessages = await getCollection("messages").findMany({ hotelId, conversationId });
    expect(persistedMessages).toHaveLength(8);
    expect(new Set(persistedMessages.map((message) => message.conversationId))).toEqual(new Set([conversationId]));
    expect(new Set(persistedMessages.map((message) => message.guestId).filter(Boolean)))
      .toEqual(new Set(["guest-real-pipeline"]));
  }, 30_000);
  it("publishes one lifecycle per Web attempt through release, including replay and rejection", async () => {
    const [{ POST }, conversations, capability] = await Promise.all([
      import("@/app/api/chat/route"),
      import("@/lib/db/conversations"),
      import("@/lib/auth/guestConversationCapability"),
    ]);
    const hotelId = `hotel-real-${crypto.randomUUID()}`;
    const conversationId = `conv-real-${crypto.randomUUID()}`;
    const webSubject = `ws_${crypto.randomUUID()}`;
    const messageId = crypto.randomUUID();
    const seed = async (id: string) => {
      const jti = crypto.randomUUID();
      const grant = capability.createGuestWebGrant({ webSubject, jti });
      await conversations.createConversation({ hotelId, conversationId: id, channel: "web", lang: "es",
        guestId: "guest-real-pipeline", metadata: { guestWebGrant: grant } });
      const updatedAt = new Date().toISOString();
      await getCollection("conv_state").insertOne({
        _id: `${hotelId}:${id}`, hotelId, conversationId: id, updatedAt, lastCategory: "reservation",
        activeFlow: "reservation", desiredAction: "create",
        activeReservationContext: { kind: "draft", phase: "collecting", updatedAt },
        conversationFocus: { domain: "reservation", subFlow: "create", active: true, updatedAt },
        reservationSlots: { checkIn: "2028-05-01", checkOut: "2028-05-05", numGuests: "2", locale: "es" },
      });
      return capability.issueGuestConversationCapability({ hotelId, conversationId: id, jti, grant });
    };
    const capabilityToken = await seed(conversationId);
    const controlConversation = `conv-real-${crypto.randomUUID()}`;
    const controlToken = await seed(controlConversation);
    const sourceId = `guest:${createHash("sha256").update(`${hotelId}\0${conversationId}\0${messageId}`).digest("hex")}`;
    const directory = await mkdtemp(join(tmpdir(), "sin-rda-real-lifecycle-"));
    const env = {
      SIN_RDA_CAPTURE: "1", SIN_RDA_TURN_LIFECYCLE: "1", SIN_RDA_DIRECTORY: directory,
      SIN_RDA_HOTEL_ID: hotelId, SIN_RDA_CONVERSATION_ID: conversationId,
      LAB_CREATE_LATERAL_ENABLED: "1", LAB_CREATE_LATERAL_HOTEL_ID: hotelId,
      LAB_CREATE_LATERAL_CONVERSATION_ID: conversationId, LAB_CREATE_LATERAL_MESSAGE_ID: sourceId,
    };
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const request = (query: string, id = conversationId, authorization = capabilityToken) => POST(new Request("http://localhost/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${authorization}` },
      body: JSON.stringify({ query, messageId, hotelId, conversationId: id, channel: "web" }),
    }));
    const stable = ({ response, status, channel, lang, continuationAvailable }: Record<string, unknown>) =>
      ({ response, status, channel, lang, continuationAvailable });

    try {
      vi.stubEnv("SIN_RDA_TURN_LIFECYCLE", "0");
      vi.stubEnv("SIN_RDA_CAPTURE", "0");
      vi.stubEnv("LAB_CREATE_LATERAL_CONVERSATION_ID", controlConversation);
      vi.stubEnv("LAB_CREATE_LATERAL_MESSAGE_ID", `guest:${createHash("sha256")
        .update(`${hotelId}\0${controlConversation}\0${messageId}`).digest("hex")}`);
      const control = await request("¿El wifi está incluido?", controlConversation, controlToken);
      vi.stubEnv("SIN_RDA_TURN_LIFECYCLE", "1");
      vi.stubEnv("SIN_RDA_CAPTURE", "1");
      vi.stubEnv("LAB_CREATE_LATERAL_CONVERSATION_ID", conversationId);
      vi.stubEnv("LAB_CREATE_LATERAL_MESSAGE_ID", sourceId);
      expect((await request("")).status).toBe(400);
      const experiment = await request("¿El wifi está incluido?");
      expect(experiment.status).toBe(control.status);
      expect(experiment.status).toBe(200);
      expect(stable(await experiment.json())).toEqual(stable(await control.json()));
      expect((await request("¿El wifi está incluido?")).status).toBe(409);
      await vi.waitFor(async () => expect((await readdir(directory)).filter(name => name.endsWith(".capture.json"))).toHaveLength(3));
      const captures = await Promise.all((await readdir(directory)).filter(name => name.endsWith(".capture.json"))
        .map(async name => await readEvidence(join(directory, name)) as Capture));
      expect(new Set(captures.map(capture => capture.key)).size).toBe(1);
      expect(new Set(captures.map(capture => capture.lifecycle?.attemptRef)).size).toBe(3);
      for (const capture of captures) {
        expect(capture.lifecycle?.operationalAuthorization).toBe(false);
        expect(capture.lifecycle?.administrative.at(-1)).toMatchObject({ kind: "ownership-result", phase: "release", status: "released" });
        expect(JSON.stringify(capture)).not.toContain(capabilityToken);
      }
      const executed = captures.find(capture => capture.lifecycle?.outcome === "executed")!;
      expect(executed.input?.caseId).toBe(executed.key);
      const plan = executed.events.find(event => event.event === "decision" && event.point === "createLateralPlan")!;
      const requestEvent = executed.events.find(event => event.event === "state-request" &&
        "lateral" in event.fields && event.fields.lateral?.decisionId === plan?.id)!;
      expect(plan?.fields).toMatchObject({ author: "mhFlowGraph.plan" });
      expect(requestEvent.operationId).toBe(requestEvent.id);
      expect(executed.events).toContainEqual(expect.objectContaining({
        event: "state-result", operationId: requestEvent.id, fields: expect.objectContaining({ outcome: "modified" }),
      }));
      const administrative = executed.lifecycle!.administrative;
      const assertIndex = administrative.findIndex(event => event.kind === "inspection" && event.stage === "assert");
      const enter = administrative.findIndex(event => event.kind === "handler-enter");
      const exit = administrative.findIndex(event => event.kind === "handler-exit");
      const release = administrative.findIndex(event => event.kind === "request" && event.phase === "release");
      expect(assertIndex).toBeGreaterThan(-1);
      expect(enter).toBeGreaterThan(assertIndex);
      expect(exit).toBeGreaterThan(enter);
      expect(release).toBeGreaterThan(exit);
      expect(administrative[assertIndex]).toMatchObject({
        guard: "expected", document: { updatedAt: executed.lateral?.anchor.updatedAt, category: "reservation" },
      });
      const releaseRequest = administrative[release];
      if (releaseRequest.kind !== "request") throw new Error("Missing release request");
      expect(administrative.slice(release + 1)).toEqual([
        expect.objectContaining({ kind: "receipt", adminOperationId: releaseRequest.adminOperationId,
          result: expect.objectContaining({ outcome: "modified" }) }),
        expect.objectContaining({ kind: "inspection", stage: "after-release", guard: "absent",
          adminOperationId: releaseRequest.adminOperationId,
          document: expect.objectContaining({ updatedAt: releaseRequest.requestedUpdatedAt, category: "amenities_info" }) }),
        expect.objectContaining({ kind: "ownership-result", phase: "release", status: "released",
          adminOperationId: releaseRequest.adminOperationId }),
      ]);
      expect(captures.filter(capture => capture !== executed).map(capture => capture.lifecycle?.outcome).sort())
        .toEqual(["deduplicated", "rejected"]);
      expect(captures.filter(capture => capture !== executed).every(capture => capture.input === null)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);

});
