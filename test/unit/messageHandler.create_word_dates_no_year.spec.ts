import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDateDDMMYYYY, formatDateISO, futureMonthDayReservationRange } from "../utils/reservationDates";

let currentState: any = null;
let guestRecord: any = null;
let lastAvailabilityGuestSnapshot: { name?: string; firstName?: string } | null = null;
let lastAvailabilitySlotsSnapshot: Record<string, unknown> | null = null;
let persistedMessages: any[] = [];
let usePersistedHistory = false;
let reproStateScope: { hotelId: string; conversationId: string } | null = null;

const commonBinding = vi.hoisted(() => vi.fn());
const twilioBinding = vi.fn();
const sendTwilioReply = vi.fn(async (_input: { body: string }) => ({ sid: "SM_SYNTHETIC_OUT" }));
const modifyReservationMock = vi.hoisted(() => vi.fn(async () => ({ ok: true, message: "ok" })));
const cancelReservationMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/pipeline/handleChannelMessage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pipeline/handleChannelMessage")>();
  return { ...actual, handleChannelMessage: vi.fn(actual.handleChannelMessage) };
});
vi.mock("@/lib/adapters/registry", () => ({ getAdapter: () => null }));
vi.mock("@/lib/pipeline/resolveGuestIdentity", () => ({
  resolveGuestIdentity: async ({ rawGuestId }: { rawGuestId: string }) => ({ guestId: rawGuestId }),
}));
vi.mock("@/lib/services/messages", () => ({
  getMessagesByConversationService: async (hotelId: string, channel: string, conversationId: string) =>
    persistedMessages.filter((message) =>
      message.hotelId === hotelId && message.channel === channel && message.conversationId === conversationId
    ),
}));
vi.mock("@/lib/db/conversationBinding", () => ({ getConversationIdByGuestPhone: twilioBinding }));
vi.mock("@/lib/db/whatsappTwilioRouting", () => ({
  resolveHotelIdByTwilioTo: async ({ to }: { to: string }) =>
    to === "whatsapp:+15550100001" ? "hotel999" : null,
}));
vi.mock("@/lib/channels/whatsapp/twilioValidateSignature", () => ({
  validateTwilioSignature: () => true,
}));
vi.mock("@/lib/channels/whatsapp/twilioSendMessage", () => ({
  twilioSendWhatsAppMessage: sendTwilioReply,
}));
vi.mock("@/lib/db/messagesDedupe", () => ({
  hasInboundMessageBySourceMsgId: async (key: { hotelId: string; channel: string; sourceMsgId: string }) =>
    persistedMessages.some((message) =>
      message.hotelId === key.hotelId && message.channel === key.channel && message.sourceMsgId === key.sourceMsgId
    ),
}));

function fixtureQuote(roomLabel: string, guestName: string) {
  return `Tengo ${roomLabel} disponible para ${guestName}. Tarifa por noche: 100 USD. Total 2 noches: 200 USD.\n\n¿Confirmás la reserva? Respondé “CONFIRMAR”.`;
}

const runAvailabilityCheckMock = vi.hoisted(() =>
  vi.fn(async (pre: any, slots: any, ciISO: string, coISO: string) => {
    const roomLabel =
      String(slots.roomType || "double") === "double"
        ? pre?.lang === "pt"
          ? "duplo"
          : pre?.lang === "en"
            ? "double"
            : "doble"
        : String(slots.roomType || "double");
    lastAvailabilityGuestSnapshot = {
      name: String(pre?.guest?.name || ""),
      firstName: String(pre?.guest?.firstName || ""),
    };
    lastAvailabilitySlotsSnapshot = {
      ...slots,
      checkIn: ciISO,
      checkOut: coISO,
    };
    const finalText = fixtureQuote(roomLabel, String(slots.guestName || "el huésped"));
    const snapshot = { ...slots, checkIn: ciISO, checkOut: coISO };
    const toolCallAt = new Date().toISOString();
    const richProposal = {
      text: finalText,
      available: true,
      availabilityStatus: "available",
      snapshot,
      options: [{ roomType: slots.roomType, pricePerNight: 100, currency: "USD" }],
      toolCall: {
        name: "checkAvailability",
        input: { hotelId: "hotel999", roomType: slots.roomType, numGuests: Number(slots.numGuests), checkIn: ciISO, checkOut: coISO },
        outputSummary: "available:true",
        at: toolCallAt,
      },
    };
    currentState = { ...(currentState || {}), reservationSlots: snapshot, lastProposal: richProposal, salesStage: "quote" };
    return {
      finalText,
      nextSlots: snapshot,
      needsHandoff: false,
      status: "available" as const,
      snapshot,
      richProposal,
      proposalIdentity: {
        sourceText: finalText,
        available: true,
        availabilityStatus: "available" as const,
        toolCallAt,
        outputSummary: "available:true" as const,
        input: richProposal.toolCall.input,
        snapshot,
      },
      proposalPersistence: { matched: true, modified: true, matchedCount: 1, modifiedCount: 1 },
      providerResult: { ok: true, available: true },
    };
  })
);

const agentGraphInvokeMock = vi.hoisted(() =>
  vi.fn(async () => ({
    messages: [{ role: "assistant", content: "Respuesta base" }],
    category: "reservation",
    meta: {},
  }))
);

const confirmAndCreateMock = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true, reservationId: "R-WORD-DATES-01", message: "ok" }))
);

vi.mock("@/lib/db/messages", () => ({
  saveChannelMessageToAstra: vi.fn(async (message: any) => {
    persistedMessages.push({ ...message });
  }),
  getMessagesByConversation: vi.fn(async ({ hotelId, conversationId, limit }: any) => {
    if (!usePersistedHistory) return [];
    return persistedMessages
      .filter((message) => message.hotelId === hotelId && message.conversationId === conversationId)
      .slice(-limit);
  }),
}));
vi.mock("@/lib/db/conversations", () => ({
  getOrCreateConversation: vi.fn(async () => {}),
  appendConversationReplyTrace: vi.fn(async () => {}),
  findActiveConversationByGuestId: commonBinding,
}));
vi.mock("@/lib/db/guests", () => ({
  getGuest: vi.fn(async () => guestRecord),
  createGuest: vi.fn(async (guest: any) => {
    guestRecord = { ...guest };
    return guestRecord;
  }),
  updateGuest: vi.fn(async (_hotelId: string, _guestId: string, patch: any) => {
    guestRecord = {
      ...(guestRecord || { guestId: "g1", hotelId: "hotel999" }),
      ...patch,
    };
  }),
}));
vi.mock("@/lib/db/convState", () => ({
  getConvState: vi.fn(async (hotelId: string, conversationId: string) => {
    if (reproStateScope && (hotelId !== reproStateScope.hotelId || conversationId !== reproStateScope.conversationId)) {
      return null;
    }
    return reproStateScope ? structuredClone(currentState) : currentState;
  }),
  createConversationWriterGuard: vi.fn((input) => ({ ...input, contractVersion: "test", token: "synthetic-token" })),
  acquireConversationOwnership: vi.fn(async (_hotelId, _conversationId, guard) => ({ status: "acquired", guard })),
  assertConversationOwnership: vi.fn(async () => ({ status: "owned" })),
  releaseConversationOwnership: vi.fn(async () => ({ status: "released" })),
  initializeCreateDraftIfLatest: vi.fn(async (
    hotelId: string,
    conversationId: string,
    revision: any,
    patch: any
  ) => {
    if (
      !revision?.startedAt ||
      new Date(revision.startedAt).toISOString() !== revision.startedAt ||
      !revision?.messageId ||
      revision.messageId.trim() !== revision.messageId
    ) {
      throw new Error("invalid createDraftRevision");
    }
    const currentRevision = currentState?.createDraftRevision;
    if (currentRevision) {
      const comparison = revision.startedAt === currentRevision.startedAt
        ? revision.messageId === currentRevision.messageId
          ? 0
          : revision.messageId < currentRevision.messageId ? -1 : 1
        : revision.startedAt < currentRevision.startedAt ? -1 : 1;
      if (comparison < 0) {
        return { accepted: false, idempotent: false, inserted: false, matchedCount: 0, modifiedCount: 0 };
      }
      if (comparison === 0) {
        return { accepted: true, idempotent: true, inserted: false, matchedCount: 1, modifiedCount: 0 };
      }
    } else if (currentState?.lastProposal) {
      return { accepted: false, idempotent: false, inserted: false, matchedCount: 0, modifiedCount: 0 };
    }
    const inserted = currentState === null;
    currentState = {
      ...(currentState || {}),
      ...patch,
      hotelId,
      conversationId,
      createDraftRevision: { ...revision },
      lastProposal: undefined,
      updatedAt: new Date().toISOString(),
    };
    return { accepted: true, idempotent: false, inserted, matchedCount: 1, modifiedCount: 1 };
  }),

  upsertConvState: vi.fn(async (_hotelId: string, _conversationId: string, patch: any) => {
    currentState = { ...(currentState || {}), ...patch };
  }),
  finalizeDeterministicCreateProposalIfCurrent: vi.fn(async (
    _hotelId: string,
    _conversationId: string,
    identity: any,
    text: string
  ) => {
    const matched = currentState?.lastProposal?.toolCall?.at === identity.toolCallAt &&
      (!identity.createDraftRevision ||
        JSON.stringify(currentState?.createDraftRevision) === JSON.stringify(identity.createDraftRevision));
    if (matched) {
      currentState = {
        ...currentState,
        reservationSlots: identity.snapshot,
        lastProposal: { ...currentState.lastProposal, text },
        conversationFocus: { domain: "reservation", subFlow: "create", active: true, updatedAt: identity.toolCallAt },
        activeReservationContext: { kind: "draft", phase: "quoted", updatedAt: identity.toolCallAt },
        activeFlow: "reservation",
        desiredAction: "create",
        salesStage: "quote",
        conversationStage: "reservation_quoted",
        lastCategory: "reservation",
      };
    }
    return { matched, modified: matched, matchedCount: matched ? 1 : 0, modifiedCount: matched ? 1 : 0 };
  }),
  CONVSTATE_VERSION: "test",
  resolveGuestState: vi.fn((st: any) => {
    if (!st) return undefined;
    if (st.salesStage === "close" || st.conversationStage === "reservation_confirmed") return "booked";
    if (st.reservationSlots || st.salesStage || st.conversationStage) return "prospect";
    return undefined;
  }),
}));
vi.mock("@/lib/agents", () => ({
  agentGraph: {
    invoke: agentGraphInvokeMock,
  },
}));
vi.mock("@/lib/agents/stateUpdaterAgent", () => ({
  updateConversationState: vi.fn(async (_hotelId: string, _conversationId: string, patch: any) => {
    currentState = { ...(currentState || {}), ...patch };
  }),
}));
vi.mock("@/lib/agents/reservations", () => ({
  confirmAndCreate: confirmAndCreateMock,
  modifyReservation: modifyReservationMock,
  cancelReservation: cancelReservationMock,
}));
vi.mock("@/lib/handlers/pipeline/availability", async () => {
  const actual = await vi.importActual<typeof import("@/lib/handlers/pipeline/availability")>("@/lib/handlers/pipeline/availability");
  return {
    ...actual,
    runAvailabilityCheck: runAvailabilityCheckMock,
  };
});
vi.mock("@/lib/config/hotelConfig.server", () => ({
  getHotelConfig: vi.fn(async () => ({
    hotelId: "hotel999",
    hotelName: "Hotel Demo",
    defaultLanguage: "es",
    timezone: "America/Montevideo",
    channelConfigs: {},
    users: [],
    reservations: {},
  })),
}));
vi.mock("@/lib/prompts", () => ({
  defaultPrompt: "{{retrieved}}",
  curatedPrompts: {},
}));
vi.mock("@/lib/web/eventBus", () => ({ emitToConversation: vi.fn(() => {}) }));
vi.mock("@/lib/utils/debugLog", () => ({ debugLog: vi.fn() }));
vi.mock("@/lib/agents/knowledgeBaseAgent", () => ({
  answerWithKnowledge: vi.fn(async () => ({
    ok: true,
    category: "retrieval_based",
    answer: "contenido generico",
    retrieved: [],
  })),
}));
vi.mock("@langchain/openai", () => ({
  ChatOpenAI: class { constructor(_c: any) {} async invoke() { return { content: "Respuesta base" }; } },
}));

import { debugLog } from "@/lib/utils/debugLog";
import { getConvState } from "@/lib/db/convState";
import { getMessagesByConversation } from "@/lib/db/messages";
import { extractSlotsFromText } from "@/lib/agents/helpers";
import { parseEmailToChannelMessage } from "@/lib/parsers/emailParser";
import { standardCleanup } from "@/lib/utils/emailCleanup";
import { simpleParser } from "mailparser";
import { handleIncomingMessage } from "@/lib/handlers/messageHandler";

function resetAvailabilitySnapshots() {
  lastAvailabilityGuestSnapshot = null;
  lastAvailabilitySlotsSnapshot = null;
}

function restoreEnv(name: string, value: string | undefined) {
  if (typeof value === "undefined") {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

function testCalendarDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function testSystemTime(year = 2026, monthIndex = 8, day = 24): Date {
  return new Date(Date.UTC(year, monthIndex, day, 15));
}

function msg(content: string, channel: "web" | "email" | "whatsapp" = "web", detectedLanguage: "es" | "pt" | "en" = "es") {
  return {
    messageId: `m-${Math.random().toString(36).slice(2, 8)}`,
    hotelId: "hotel999",
    channel,
    sender: channel === "whatsapp" ? "whatsapp:+59891359375" : "guest",
    content,
    timestamp: new Date().toISOString(),
    conversationId: `conv-word-dates-${channel}`,
    guestId: channel === "whatsapp" ? "whatsapp:+59891359375" : "g1",
    detectedLanguage,
  } as any;
}

function lastReply(sendReply: any): string {
  return String(sendReply.mock.calls.at(-1)?.[0] || "");
}

function replyTexts(sendReply: any): string[] {
  return sendReply.mock.calls.map((call: unknown) => {
    const args = call as unknown[] | undefined;
    return String(args?.[0] ?? "");
  });
}

describe("messageHandler create word dates without explicit year", () => {
  beforeEach(() => {
    currentState = null;
    guestRecord = null;
    resetAvailabilitySnapshots();
    persistedMessages = [];
    usePersistedHistory = false;
    vi.clearAllMocks();
  });

  it.each(["web", "email", "whatsapp"] as const)(
    "resuelve rango en palabras sin año y cotiza en create para canal %s",
    async (channel) => {
      const dates = futureMonthDayReservationRange(7, 25, 27);
      const sendReply = vi.fn(async () => {});

      await handleIncomingMessage(
        msg(
          `Hola, soy Martín P. Quisiera reservar una triple del ${dates.wordRangeText} para tres personas, a nombre de Ana Rodríguez.`,
          channel
        ),
        { mode: "automatic", sendReply }
      );

      const replyText = lastReply(sendReply);
      expect(replyText).toMatch(/tengo triple disponible para Ana Rodríguez/i);
      expect(replyText).toMatch(/confirm[aá]s la reserva/i);
      expect(replyText).not.toMatch(/confirmarme.*check-?out|fecha de check-?out/i);
      expect(replyText).not.toMatch(/Anot[eé] nuevas fechas|posibles diferencias|cambio de fechas/i);
      expect(currentState?.reservationSlots).toMatchObject({
        roomType: "triple",
        numGuests: "3",
        guestName: "Ana Rodríguez",
        checkIn: dates.checkInISO,
        checkOut: dates.checkOutISO,
      });
      expect(runAvailabilityCheckMock).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          roomType: "triple",
          numGuests: "3",
          guestName: "Ana Rodríguez",
        }),
        dates.checkInISO,
        dates.checkOutISO,
        expect.objectContaining({ deterministicCreate: true })
      );
    }
  );

  it("sin saludo no contamina create con copy de modify", async () => {
    const dates = futureMonthDayReservationRange(7, 25, 27);
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg(`Quiero reservar una triple del ${dates.wordRangeText} para tres personas, a nombre de Ana Rodríguez.`),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/tengo triple disponible para Ana Rodríguez/i);
    expect(replyText).not.toMatch(/Anot[eé] nuevas fechas|posibles diferencias|cambio de fechas/i);
    expect(currentState?.activeFlow).toBe("reservation");
    expect(currentState?.desiredAction).toBe("create");
  });

  it("con typo en reservar sigue cotizando como create y no cae en copy de modify", async () => {
    const dates = futureMonthDayReservationRange(7, 25, 27);
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg(`Quiero eservar una triple del ${dates.wordRangeText} para tres personas, a nombre de Ana Rodríguez.`),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/tengo triple disponible para Ana Rodríguez/i);
    expect(replyText).toMatch(/confirm[aá]s la reserva/i);
    expect(replyText).not.toMatch(/Anot[eé] nuevas fechas|posibles diferencias|cambio de fechas/i);
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "triple",
      numGuests: "3",
      guestName: "Ana Rodríguez",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
  });

  it("atribuye follow-up de fecha única en palabras al checkOut pendiente y preserva slots", async () => {
    const dates = futureMonthDayReservationRange(7, 25, 27);
    currentState = {
      activeFlow: "reservation",
      desiredAction: "create",
      lastCategory: "reservation",
      salesStage: "qualify",
      conversationStage: "reservation_collecting",
      reservationSlots: {
        roomType: "triple",
        numGuests: "3",
        guestName: "Ana Rodríguez",
        checkIn: dates.checkInISO,
        locale: "es",
      },
    };
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg(dates.singleCheckoutText),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/tengo triple disponible para Ana Rodríguez/i);
    expect(replyText).not.toMatch(/tipo de habitaci[oó]n|check-?in|fecha de check-?in/i);
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "triple",
      numGuests: "3",
      guestName: "Ana Rodríguez",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
  });

  it("resuelve actor inline distinto del guestName y cotiza sin pedir check-out", async () => {
    const dates = futureMonthDayReservationRange(8, 25, 27);
    const sendReply = vi.fn(async () => {});
    currentState = {
      activeFlow: "reservation",
      desiredAction: "create",
      conversationFocus: {
        domain: "reservation",
        subFlow: "create",
        active: true,
        updatedAt: new Date().toISOString(),
      },
      activeReservationContext: {
        kind: "draft",
        phase: "collecting",
        updatedAt: new Date().toISOString(),
      },
      reservationSlots: {
        guestName: "Martín Perez",
        roomType: "triple",
        checkIn: dates.checkInISO,
        numGuests: "3",
        locale: "es",
      },
      salesStage: "qualify",
      conversationStage: "reservation_collecting",
    };

    await handleIncomingMessage(
      msg(
        `Hola, soy Martín Perez. Quisiera reservar una triple del ${dates.wordRangeText} para tres personas, a nombre de Sergio Botana.`,
        "web"
      ),
      { mode: "automatic", sendReply }
    );

    const replies = replyTexts(sendReply);
    const replyText = replies.at(-1) || "";
    expect(guestRecord?.name).toBe("Martín Perez");
    expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
    expect(lastAvailabilityGuestSnapshot?.name).toBe("Martín Perez");
    expect(lastAvailabilitySlotsSnapshot).toMatchObject({
      guestName: "Sergio Botana",
      roomType: "triple",
      numGuests: "3",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
    expect(replies[0] || "").toMatch(/Martín/i);
    expect(replies[0] || "").toMatch(/triple disponible/i);
    expect(replies[0] || "").toMatch(/Sergio Botana/i);
    expect(replies.some((text) => /confirmarme también la fecha de check-?out|fecha de check-?out|Anot[eé] nuevas fechas|posibles diferencias/i.test(text))).toBe(false);
    expect(replyText).toMatch(/^Martín,\s+tengo triple disponible para Sergio Botana\./i);
    expect(replyText).toMatch(/Tarifa por noche: 100 USD\./i);
    expect(replyText).toMatch(/Total 2 noches: 200 USD\./i);
    expect(replyText).not.toMatch(/fecha de check-?out/i);
    expect(replyText).not.toMatch(/Anot[eé] nuevas fechas|posibles diferencias|cambio de fechas/i);
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "triple",
      numGuests: "3",
      guestName: "Sergio Botana",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
    expect(guestRecord?.name).toBe("Martín Perez");
  });

  it("resuelve variante ES 'para el 27 hasta el 30 de Julio' y cotiza sin pedir check-out", async () => {
    const dates = futureMonthDayReservationRange(7, 27, 30);
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg(
        `Hola, soy Raul. Quiero hacer una reserva para el ${dates.wordRangeTextUntilEs}, una doble para 2 personas a nombre de Pep Guardiola.`,
        "web",
        "es"
      ),
      { mode: "automatic", sendReply }
    );

    const replies = replyTexts(sendReply);
    expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
    expect(lastAvailabilityGuestSnapshot?.name).toBe("Raul");
    expect(lastAvailabilitySlotsSnapshot).toMatchObject({
      guestName: "Pep Guardiola",
      roomType: "double",
      numGuests: "2",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
    expect(replies[0] || "").toMatch(/Raul/i);
    expect(replies[0] || "").toMatch(/doble disponible/i);
    expect(replies[0] || "").toMatch(/Pep Guardiola/i);
    expect(replies.some((text) => /confirmarme también la fecha de check-?out|fecha de check-?out|Anot[eé] nuevas fechas|posibles diferencias/i.test(text))).toBe(false);
  });

  it("cotiza y persiste create completo aunque el rango válido no coincida con el guard de trazas", async () => {
    const prevUseGraph = process.env.USE_MH_FLOW_GRAPH;
    const prevUsePrePos = process.env.USE_PRE_POS_PIPELINE;
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime(2026, 8, 22));
    const dates = futureMonthDayReservationRange(11, 10, 15);
    process.env.USE_MH_FLOW_GRAPH = "true";
    process.env.USE_PRE_POS_PIPELINE = "0";

    try {
      await handleIncomingMessage(
        msg(
          "Quiero hacer una reserva para el 10 de noviembre hasta el 15, a nombre de Jorge Lopez, una doble para dos personas",
          "web",
          "es"
        ),
        { mode: "automatic", sendReply }
      );

      const firstReply = lastReply(sendReply);
      expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
      expect(agentGraphInvokeMock).not.toHaveBeenCalled();
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(firstReply).toMatch(/tengo doble disponible para Jorge Lopez/i);
      expect(firstReply).not.toMatch(/fecha de check-?out|fecha de check-?in|tipo de habitaci[oó]n|cantidad de hu[eé]spedes/i);
      expect(currentState).toMatchObject({
        activeFlow: "reservation",
        desiredAction: "create",
        salesStage: "quote",
        conversationStage: "reservation_quoted",
        reservationSlots: {
          checkIn: dates.checkInISO,
          checkOut: dates.checkOutISO,
          numGuests: "2",
          roomType: "double",
          guestName: "Jorge Lopez",
        },
      });

      await handleIncomingMessage(msg("15 de noviembre", "web", "es"), {
        mode: "automatic",
        sendReply,
      });

      expect(currentState?.reservationSlots).toMatchObject({
        checkIn: dates.checkInISO,
        checkOut: dates.checkOutISO,
        numGuests: "2",
        roomType: "double",
        guestName: "Jorge Lopez",
      });
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      restoreEnv("USE_MH_FLOW_GRAPH", prevUseGraph);
      restoreEnv("USE_PRE_POS_PIPELINE", prevUsePrePos);
    }
  });

  it("rechaza el caso Guardian 31 de noviembre sin consultar disponibilidad ni generar propuesta", async () => {
    const guardianYear = 2026;
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime(guardianYear));

    try {
      await handleIncomingMessage(
        msg(
          `Quiero reservar una doble para dos personas del 31 de noviembre al 3 de diciembre de ${guardianYear}, a nombre de Laura Perez.`,
          "web",
          "es"
        ),
        { mode: "automatic", sendReply }
      );

      const replyText = lastReply(sendReply);
      expect(replyText).toMatch(/fecha de check-?in no es v[aá]lida/i);
      expect(replyText).not.toMatch(/disponible|confirm[aá]s la reserva/i);
      expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(currentState).toMatchObject({
        salesStage: "qualify",
        reservationSlots: {
          checkOut: testCalendarDate(guardianYear, 12, 3),
          numGuests: "2",
          roomType: "double",
          guestName: "Laura Perez",
        },
        lastProposal: null,
      });
      expect(currentState?.reservationSlots?.checkIn).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    {
      name: "check-in imposible",
      text: `Quiero reservar una doble para dos personas del 31 de abril de ${2027} al 3 de mayo de ${2027}, a nombre de Laura Perez.`,
      invalidField: "checkIn",
      preservedField: "checkOut",
      preservedValue: testCalendarDate(2027, 5, 3),
    },
    {
      name: "check-out imposible",
      text: `Quiero reservar una doble para dos personas del 28 de noviembre de ${2026} al 31 de noviembre de ${2026}, a nombre de Laura Perez.`,
      invalidField: "checkOut",
      preservedField: "checkIn",
      preservedValue: testCalendarDate(2026, 11, 28),
    },
    {
      name: "29 de febrero en año no bisiesto",
      text: `Quiero reservar una doble para dos personas del 28 de febrero de ${2027} al 29 de febrero de ${2027}, a nombre de Laura Perez.`,
      invalidField: "checkOut",
      preservedField: "checkIn",
      preservedValue: testCalendarDate(2027, 2, 28),
    },
  ] as const)("rechaza $name y preserva los slots válidos", async ({ text, invalidField, preservedField, preservedValue }) => {
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime());

    try {
      await handleIncomingMessage(msg(text, "web", "es"), { mode: "automatic", sendReply });

      expect(lastReply(sendReply)).toMatch(new RegExp(`fecha de ${invalidField === "checkIn" ? "check-?in" : "check-?out"} no es v[aá]lida`, "i"));
      expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(currentState?.reservationSlots?.[invalidField]).toBeUndefined();
      expect(currentState?.reservationSlots?.[preservedField]).toBe(preservedValue);
      expect(currentState?.reservationSlots).toMatchObject({
        numGuests: "2",
        roomType: "double",
        guestName: "Laura Perez",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("acepta 29 de febrero en año bisiesto", async () => {
    const leapYear = 2028;
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime());

    try {
      await handleIncomingMessage(
        msg(
          `Quiero reservar una doble para dos personas del 28 de febrero de ${leapYear} al 29 de febrero de ${leapYear}, a nombre de Laura Perez.`,
          "web",
          "es"
        ),
        { mode: "automatic", sendReply }
      );

      expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(lastReply(sendReply)).toMatch(/doble disponible para Laura Perez/i);
      expect(currentState?.reservationSlots).toMatchObject({
        checkIn: testCalendarDate(leapYear, 2, 28),
        checkOut: testCalendarDate(leapYear, 2, 29),
        numGuests: "2",
        roomType: "double",
        guestName: "Laura Perez",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("acepta la corrección del check-in inválido y cotiza preservando los demás slots", async () => {
    const guardianYear = 2026;
    const prevUseChrono = process.env.USE_CHRONO_LAYER;
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime(guardianYear));
    usePersistedHistory = true;
    process.env.USE_CHRONO_LAYER = "1";

    try {
      await handleIncomingMessage(
        msg(
          `Quiero reservar una doble para dos personas del 31 de noviembre al 3 de diciembre de ${guardianYear}, a nombre de Laura Perez.`,
          "web",
          "es"
        ),
        { mode: "automatic", sendReply }
      );

      expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
      expect(currentState?.reservationSlots).toMatchObject({
        checkOut: testCalendarDate(guardianYear, 12, 3),
        numGuests: "2",
        roomType: "double",
        guestName: "Laura Perez",
      });

      await handleIncomingMessage(msg(`30 de noviembre de ${guardianYear}`, "web", "es"), {
        mode: "automatic",
        sendReply,
      });

      expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(lastReply(sendReply)).toMatch(/doble disponible para Laura Perez/i);
      expect(currentState?.reservationSlots).toMatchObject({
        checkIn: testCalendarDate(guardianYear, 11, 30),
        checkOut: testCalendarDate(guardianYear, 12, 3),
        numGuests: "2",
        roomType: "double",
        guestName: "Laura Perez",
      });
    } finally {
      vi.useRealTimers();
      restoreEnv("USE_CHRONO_LAYER", prevUseChrono);
    }
  });

  it("preserva el check-out al corregir un 29 de febrero inválido en año no bisiesto", async () => {
    const nonLeapYear = 2027;
    const prevUseChrono = process.env.USE_CHRONO_LAYER;
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime());
    usePersistedHistory = true;
    process.env.USE_CHRONO_LAYER = "1";

    try {
      await handleIncomingMessage(
        msg(
          `Quiero reservar una doble para dos personas del 29 de febrero al 3 de marzo de ${nonLeapYear}, a nombre de Laura Perez.`,
          "web",
          "es"
        ),
        { mode: "automatic", sendReply }
      );

      expect(lastReply(sendReply)).toMatch(/fecha de check-?in no es v[aá]lida/i);
      expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
      expect(currentState?.reservationSlots).toMatchObject({
        checkOut: testCalendarDate(nonLeapYear, 3, 3),
        numGuests: "2",
        roomType: "double",
        guestName: "Laura Perez",
      });
      expect(currentState?.reservationSlots?.checkIn).toBeUndefined();

      await handleIncomingMessage(msg("27 de febrero", "web", "es"), {
        mode: "automatic",
        sendReply,
      });

      expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(lastReply(sendReply)).toMatch(/doble disponible para Laura Perez/i);
      expect(currentState?.reservationSlots).toMatchObject({
        checkIn: testCalendarDate(nonLeapYear, 2, 27),
        checkOut: testCalendarDate(nonLeapYear, 3, 3),
        numGuests: "2",
        roomType: "double",
        guestName: "Laura Perez",
      });
    } finally {
      vi.useRealTimers();
      restoreEnv("USE_CHRONO_LAYER", prevUseChrono);
    }
  });

  it("no usa el fast-path create persistente sobre contexto de reserva confirmada", async () => {
    const contextYear = 2026;
    const sendReply = vi.fn(async () => {});
    vi.useFakeTimers();
    vi.setSystemTime(testSystemTime(contextYear));
    currentState = {
      salesStage: "close",
      conversationStage: "reservation_confirmed",
      lastCategory: "reservation",
      lastReservation: {
        reservationId: "R-CONFIRMED-01",
        status: "created",
        checkIn: testCalendarDate(contextYear, 10, 10),
        checkOut: testCalendarDate(contextYear, 10, 12),
        roomType: "double",
        numGuests: "2",
        guestName: "Laura Perez",
      },
      activeReservationContext: {
        kind: "reservation",
        reservationId: "R-CONFIRMED-01",
        updatedAt: new Date().toISOString(),
      },
      reservationSlots: {
        checkIn: testCalendarDate(contextYear, 10, 10),
        checkOut: testCalendarDate(contextYear, 10, 12),
        roomType: "double",
        numGuests: "2",
        guestName: "Laura Perez",
        locale: "es",
      },
    };

    try {
      await handleIncomingMessage(
        msg(
          "Quiero hacer una reserva para el 10 de noviembre hasta el 15, a nombre de Jorge Lopez, una doble para dos personas",
          "web",
          "es"
        ),
        { mode: "automatic", sendReply }
      );

      expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
      expect(runAvailabilityCheckMock).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          checkIn: testCalendarDate(contextYear, 11, 10),
          checkOut: testCalendarDate(contextYear, 11, 15),
          guestName: "Jorge Lopez",
        }),
        testCalendarDate(contextYear, 11, 10),
        testCalendarDate(contextYear, 11, 15),
        expect.objectContaining({ deterministicCreate: true })
      );
      expect(confirmAndCreateMock).not.toHaveBeenCalled();
      expect(currentState?.lastReservation?.reservationId).toBe("R-CONFIRMED-01");
    } finally {
      vi.useRealTimers();
    }
  });

  it("resuelve variante PT con 'até' y cotiza sin pedir check-out", async () => {
    const dates = futureMonthDayReservationRange(8, 25, 27);
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg(
        `Quero reservar um quarto duplo de ${dates.wordRangeTextPtAte} para duas pessoas, em nome de Pep Guardiola.`,
        "web",
        "pt"
      ),
      { mode: "automatic", sendReply }
    );

    const replies = replyTexts(sendReply);
    expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
    expect(lastAvailabilitySlotsSnapshot).toMatchObject({
      guestName: "Pep Guardiola",
      roomType: "double",
      numGuests: "2",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
    expect(replies[0] || "").toMatch(/duplo disponible|duplo dispon/i);
    expect(replies[0] || "").toMatch(/Pep Guardiola/i);
    expect(replies.some((text) => /check-?out|Anot[eé] novas fechas|Anotei as novas datas|pos[ií]veis diferen/i.test(text))).toBe(false);
  });

  it("resuelve variante EN from/to y cotiza sin pedir check-out", async () => {
    const dates = futureMonthDayReservationRange(8, 25, 27);
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg(
        `Hi, I am Raul. I want to book a double room for two people from ${dates.wordRangeTextEnFromTo} under the name of Pep Guardiola.`,
        "web",
        "en"
      ),
      { mode: "automatic", sendReply }
    );

    const replies = replyTexts(sendReply);
    expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
    expect(lastAvailabilityGuestSnapshot?.name).toBe("Raul");
    expect(lastAvailabilitySlotsSnapshot).toMatchObject({
      guestName: "Pep Guardiola",
      roomType: "double",
      numGuests: "2",
      checkIn: dates.checkInISO,
      checkOut: dates.checkOutISO,
    });
    expect(replies[0] || "").toMatch(/Raul/i);
    expect(replies[0] || "").toMatch(/double disponible|double available/i);
    expect(replies[0] || "").toMatch(/Pep Guardiola/i);
    expect(replies.some((text) => /check-?out date|fecha de check-?out|Anot[eé] nuevas fechas|posibles diferencias/i.test(text))).toBe(false);
  });

  it("con grafo activo no pide check-out si nextSlots ya contiene checkOut", async () => {
    const prevUseGraph = process.env.USE_MH_FLOW_GRAPH;
    const prevUsePrePos = process.env.USE_PRE_POS_PIPELINE;
    const prevTrace = process.env.CREATE_WORD_DATES_TRACE;
    process.env.USE_MH_FLOW_GRAPH = "true";
    process.env.USE_PRE_POS_PIPELINE = "0";
    process.env.CREATE_WORD_DATES_TRACE = "1";
    try {
      const dates = futureMonthDayReservationRange(8, 25, 27);
      const sendReply = vi.fn(async () => {});
      currentState = {
        activeFlow: "reservation",
        desiredAction: "create",
        conversationFocus: {
          domain: "reservation",
          subFlow: "create",
          active: true,
          updatedAt: new Date().toISOString(),
        },
        activeReservationContext: {
          kind: "draft",
          phase: "collecting",
          updatedAt: new Date().toISOString(),
        },
        reservationSlots: {
          guestName: "Martín Perez",
          roomType: "triple",
          checkIn: dates.checkInISO,
          numGuests: "3",
          locale: "es",
        },
        salesStage: "qualify",
        conversationStage: "reservation_collecting",
      };

      await handleIncomingMessage(
        msg(
          `Hola, soy Martín Perez. Quisiera reservar una triple del ${dates.wordRangeText} para tres personas, a nombre de Sergio Botana.`,
          "web"
        ),
        { mode: "automatic", sendReply }
      );

      const replies = replyTexts(sendReply);
      expect(replies[0] || "").toMatch(/Martín/i);
      expect(replies[0] || "").toMatch(/triple disponible/i);
      expect(replies[0] || "").toMatch(/Sergio Botana/i);
      expect(replies.some((text) => /confirmarme también la fecha de check-?out|fecha de check-?out|Anot[eé] nuevas fechas|posibles diferencias/i.test(text))).toBe(false);
      expect(currentState?.reservationSlots).toMatchObject({
        roomType: "triple",
        numGuests: "3",
        guestName: "Sergio Botana",
        checkIn: dates.checkInISO,
        checkOut: dates.checkOutISO,
      });
    } finally {
      restoreEnv("USE_MH_FLOW_GRAPH", prevUseGraph);
      restoreEnv("USE_PRE_POS_PIPELINE", prevUsePrePos);
      restoreEnv("CREATE_WORD_DATES_TRACE", prevTrace);
    }
  });
});

describe("reproducción multicanal de reservas con fechas sin año explícito", () => {
  const hotelId = "hotel999";
  const date = "2026-11-25T15:00:00.000Z";
  const email = "martin@example.test";
  const phone = "whatsapp:+15550100002";
  const A1 = "Hola, soy Martín P. Quisiera reservar una triple del 25 al 27 de diciembre para tres personas, a nombre de Ana Perez.";
  const B = "Hola. Quisiera reservar una triple del 25 al 27 de diciembre para tres personas, a nombre de Ana Langueniz.";
  let dates: { checkIn: string; checkOut: string };
  let slots: { checkIn: string; checkOut: string; roomType: string; numGuests: string };
  let oldCheckIn: string;
  let checkInText: string;

  beforeEach(async () => {
    const previous = process.env.FORCE_GENERATION;
    // Only the common pipeline needs to skip its module-level test shortcut.
    process.env.FORCE_GENERATION = "1";
    try {
      await import("@/lib/pipeline/handleChannelMessage");
    } finally {
      restoreEnv("FORCE_GENERATION", previous);
    }
    currentState = null;
    guestRecord = null;
    persistedMessages = [];
    usePersistedHistory = true;
    resetAvailabilitySnapshots();
    vi.clearAllMocks();
    commonBinding.mockReset();
    twilioBinding.mockReset();
    vi.stubEnv("USE_CHRONO_LAYER", "1");
    vi.stubEnv("USE_MH_FLOW_GRAPH", "0");
    vi.stubEnv("USE_ORCHESTRATOR_AGENT", "0");
    vi.stubEnv("USE_PRE_POS_PIPELINE", "0");
    vi.stubEnv("TWILIO_SIGNATURE_ENFORCE", "0");
    vi.stubEnv("WA_PENDING_ACK_ENABLED", "0");
    vi.spyOn(console, "log");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(date));
    const range = futureMonthDayReservationRange(12, 25, 27);
    dates = { checkIn: range.checkInISO, checkOut: range.checkOutISO };
    checkInText = formatDateDDMMYYYY(range.checkIn);
    slots = { ...dates, roomType: "triple", numGuests: "3" };
    oldCheckIn = formatDateISO(new Date(Date.UTC(range.checkIn.getUTCFullYear(), 11, 10)));
  });

  afterEach(() => {
    reproStateScope = null;
    vi.mocked(console.log).mockRestore();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  async function submitEmail(content: string, conversationId: string, id: string, quoted?: string) {
    const originalMessageId = `<${id}@example.test>`;
    const raw = [
      `From: Martín P. <${email}>`,
      "To: reservas@example.test",
      "Subject: Reserva",
      `Message-ID: ${originalMessageId}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      content,
      ...(quoted ? ["", "El mié, 25 nov 2026, Reservas escribió:", `> ${quoted}`] : []),
    ].join("\r\n");
    const message = await parseEmailToChannelMessage({ parsed: await simpleParser(raw), hotelId, raw });
    expect(message).toMatchObject({ sender: email, originalMessageId, channel: "email", hotelId });
    const query = standardCleanup(message.content);
    expect(query).toBe(content);
    reproStateScope = { hotelId, conversationId };
    commonBinding.mockResolvedValue({ conversationId });
    const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
    return handleChannelMessage({
      query, hotelId, channel: "email", sourceMsgId: id, sender: email, guestId: email,
      mode: "automatic", lang: "es", subject: message.subject, originalMessageId,
    });
  }

  async function submitWhatsApp(id: string, content = B) {
    const { POST } = await import("@/app/api/webhooks/whatsapp/twilio/route");
    const result = await POST(new Request("http://localhost/api/webhooks/whatsapp/twilio", {
      method: "POST",
      body: new URLSearchParams({
        From: phone, To: "whatsapp:+15550100001", Body: content, MessageSid: id,
      }),
    }));
    expect(result.status).toBe(200);
    return result.json();
  }

  function expectTurn(channel: string, conversationId: string, content: string, sender: string) {
    expect(persistedMessages.find((message) => message.content === content)).toMatchObject({
      hotelId, channel, conversationId, content, sender, detectedLanguage: "es",
    });
    expect(getConvState).toHaveBeenCalledWith(hotelId, conversationId);
    expect(debugLog).toHaveBeenCalledWith(
      "[FlujoCHKI][handleIncomingMessage] IN",
      expect.objectContaining({ msg: expect.objectContaining({ hotelId, channel, conversationId, content, sender }) }),
    );
    expect(getMessagesByConversation).toHaveBeenCalledWith(expect.objectContaining({ hotelId, conversationId }));
  }

  function expectCreateQuote(guestName: string, reply: string, actor?: "Martín") {
    const expectedSlots = { ...slots, guestName };
    const quote = fixtureQuote(slots.roomType, guestName);
    const expectedText = actor ? `${actor}, ${quote.charAt(0).toLowerCase()}${quote.slice(1)}` : quote;

    expect(confirmAndCreateMock).not.toHaveBeenCalled();
    expect(modifyReservationMock).not.toHaveBeenCalled();
    const mergedSlots = vi.mocked(console.log).mock.calls
      .findLast(([label]) => label === "[DEBUG-numGuests] currSlots:")?.[1];
    expect(mergedSlots ? JSON.parse(String(mergedSlots)) : undefined, "merge inicial")
      .toMatchObject(expectedSlots);

    const body = vi.mocked(debugLog).mock.calls
      .findLast(([label]) => label === "[handleIncomingMessage] bodyLLM/body")?.[1];
    expect.soft(body?.nextCategory, "categoría de bodyLLM").toBe("reservation");
    expect.soft(body?.nextSlots, "rango y titular en bodyLLM").toMatchObject(expectedSlots);
    expect.soft(currentState?.reservationSlots, "borrador persistido").toMatchObject(expectedSlots);
    expect.soft(runAvailabilityCheckMock, "consultas de disponibilidad").toHaveBeenCalledTimes(1);
    expect.soft(runAvailabilityCheckMock.mock.calls[0]?.slice(0, 4), "datos de disponibilidad").toEqual([
      expect.objectContaining({ msg: expect.objectContaining({ hotelId }) }),
      expect.objectContaining(expectedSlots),
      dates.checkIn,
      dates.checkOut,
    ]);
    const availability = runAvailabilityCheckMock.mock.settledResults[0];
    expect.soft(availability, "resultado del mock de disponibilidad").toMatchObject({
      type: "fulfilled",
      value: { status: "available", finalText: quote },
    });
    expect.soft(currentState, "propuesta persistida").toMatchObject({
      activeFlow: "reservation",
      desiredAction: "create",
      salesStage: "quote",
      conversationStage: "reservation_quoted",
      activeReservationContext: { kind: "draft", phase: "quoted" },
      lastProposal: {
        text: expectedText,
        available: true,
        availabilityStatus: "available",
        snapshot: expectedSlots,
        options: [{ roomType: slots.roomType, pricePerNight: 100, currency: "USD" }],
        toolCall: {
          name: "checkAvailability",
          input: { hotelId, ...dates, roomType: slots.roomType, numGuests: Number(slots.numGuests) },
          outputSummary: "available:true",
        },
      },
    });
    expect.soft(body?.finalText, "cotización de bodyLLM").toBe(expectedText);
    expect.soft(reply, "cotización entregada").toBe(expectedText);
  }

  it("Email limpio conserva al actor y cotiza para el titular", async () => {
    const conversationId = "repro-email";
    const result = await submitEmail(A1, conversationId, "f0-email");
    expectTurn("email", conversationId, A1, email);
    expect(guestRecord).toMatchObject({
      hotelId, name: expect.stringMatching(/^Martín P\.?$/), firstName: "Martín",
    });
    expectCreateQuote("Ana Perez", result.response, "Martín");
  });

  it.each(["1", "0"])("F3 Email atribuye el checkout y cotiza el mismo borrador (Chrono=%s)", async (chrono) => {
    vi.stubEnv("USE_CHRONO_LAYER", chrono);
    const conversationId = "repro-a2";
    const content = "27 de diciembre";
    const guestName = "Ana Perez";
    const initialState = {
      activeFlow: "reservation",
      desiredAction: "create",
      lastCategory: "reservation",
      salesStage: "qualify",
      conversationStage: "reservation_collecting",
      reservationSlots: {
        checkIn: dates.checkIn, roomType: slots.roomType, numGuests: slots.numGuests, guestName, locale: "es",
      },
    };
    currentState = structuredClone(initialState);
    guestRecord = { hotelId, guestId: email, name: "Martín P.", firstName: "Martín" };

    const result = await submitEmail(content, conversationId, "f3-a2", "¿Podés confirmarme la fecha de check-out?");
    const initialRead = await vi.mocked(getConvState).mock.results[0]?.value;
    const mergedSlots = vi.mocked(console.log).mock.calls
      .findLast(([label]) => label === "[DEBUG-numGuests] currSlots:")?.[1];
    const currSlots = mergedSlots ? JSON.parse(String(mergedSlots)) : undefined;
    const body = vi.mocked(debugLog).mock.calls
      .findLast(([label]) => label === "[handleIncomingMessage] bodyLLM/body")?.[1];
    const executions = {
      create: confirmAndCreateMock.mock.calls.length,
      modify: modifyReservationMock.mock.calls.length,
      cancel: cancelReservationMock.mock.calls.length,
    };
    const handlerInput = vi.mocked(debugLog).mock.calls
      .find(([label]) => label === "[FlujoCHKI][handleIncomingMessage] IN")?.[1]?.msg;

    console.info("[F3 Email]", {
      chrono,
      query: handlerInput?.content,
      initialState: initialRead,
      currSlots,
      nextSlots: body?.nextSlots,
      category: body?.nextCategory,
      bodyReply: body?.finalText,
      reply: result.response,
      availabilityCalls: runAvailabilityCheckMock.mock.calls.length,
      persistedSlots: currentState?.reservationSlots,
      proposal: currentState?.lastProposal ?? null,
      salesStage: currentState?.salesStage,
      phase: currentState?.activeReservationContext?.phase ?? null,
      executions,
    });

    expectTurn("email", conversationId, content, email);
    expect(initialRead).toEqual(initialState);
    expect(guestRecord).toMatchObject({ guestId: email, name: "Martín P." });
    expect(executions).toEqual({ create: 0, modify: 0, cancel: 0 });
    expect.soft(currentState?.reservationSlots, "checkout y locale persistidos")
      .toMatchObject({ ...slots, guestName, locale: "es" });
    expect.soft(result.response, "continuación sin repreguntar por checkout")
      .not.toMatch(/confirmarme (?:también )?la fecha de check-out/i);
    const actor = result.response.startsWith("Martín, ") ? "Martín" : undefined;
    expectCreateQuote(guestName, result.response, actor);
  });

  it.each([
    { channel: "web", roomType: "triple" },
    { channel: "whatsapp", roomType: "triple" },
    { channel: "web", roomType: undefined },
  ] as const)("F3 $channel consume el checkout de un borrador explícito (habitación=$roomType)", async ({ channel, roomType }) => {
    const conversationId = `f3-${channel}`;
    const sender = channel === "whatsapp" ? phone : "guest";
    const content = "27 de diciembre";
    const guestName = "Ana Perez";
    currentState = {
      activeFlow: "reservation", desiredAction: "create", lastCategory: "reservation",
      salesStage: "qualify", conversationStage: "reservation_collecting",
      activeReservationContext: { kind: "draft", phase: "collecting", updatedAt: date },
      conversationFocus: { domain: "reservation", subFlow: "create", active: true },
      reservationSlots: { checkIn: dates.checkIn, roomType, numGuests: slots.numGuests, guestName, locale: "es" },
    };
    reproStateScope = { hotelId, conversationId };
    let reply: string;
    if (channel === "whatsapp") {
      twilioBinding.mockResolvedValue(conversationId);
      expect(await submitWhatsApp(conversationId, content)).toMatchObject({ ok: true });
      expect(sendTwilioReply).toHaveBeenCalledTimes(1);
      reply = sendTwilioReply.mock.calls[0]![0].body;
    } else {
      const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
      reply = (await handleChannelMessage({
        query: content, hotelId, channel, conversationId, sourceMsgId: conversationId,
        sender, guestId: sender, mode: "automatic", lang: "es",
      })).response;
    }

    expectTurn(channel, conversationId, content, sender);
    expect(confirmAndCreateMock).not.toHaveBeenCalled();
    expect(modifyReservationMock).not.toHaveBeenCalled();
    expect(cancelReservationMock).not.toHaveBeenCalled();
    expect(reply).not.toMatch(/confirmarme (?:también )?la fecha de check-out/i);
    expect(currentState?.reservationSlots).toMatchObject({ ...dates, guestName, numGuests: slots.numGuests, locale: "es" });
    if (roomType) {
      expectCreateQuote(guestName, reply);
    } else {
      expect(reply).toMatch(/tipo de habitaci[oó]n/i);
      expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
      expect(currentState?.lastProposal).toBeFalsy();
      expect(currentState?.activeReservationContext).toMatchObject({ kind: "draft", phase: "collecting" });
    }
  });

  it.each([
    { scenario: "fecha aislada sin borrador", content: "27 de diciembre", draft: false, priorCheckout: false },
    { scenario: "checkout anterior al check-in", content: "24 de diciembre", draft: true, priorCheckout: false },
    { scenario: "checkout ya registrado", content: "28 de diciembre", draft: true, priorCheckout: true },
  ])("F3 conserva la frontera de elegibilidad · $scenario", async ({ content, draft, priorCheckout }) => {
    const conversationId = "f3-boundary";
    if (draft) {
      currentState = {
        activeFlow: "reservation", desiredAction: "create", lastCategory: "reservation",
        salesStage: "qualify", conversationStage: "reservation_collecting",
        activeReservationContext: { kind: "draft", phase: "collecting", updatedAt: date },
        reservationSlots: {
          ...slots, checkOut: priorCheckout ? dates.checkOut : undefined, guestName: "Ana Perez", locale: "es",
        },
      };
    }
    reproStateScope = { hotelId, conversationId };
    const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
    await handleChannelMessage({
      query: content, hotelId, channel: "web", conversationId, sourceMsgId: conversationId,
      sender: "guest", guestId: "guest", mode: "automatic", lang: "es",
    });

    expectTurn("web", conversationId, content, "guest");
    expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
    expect(confirmAndCreateMock).not.toHaveBeenCalled();
    expect(modifyReservationMock).not.toHaveBeenCalled();
    expect(cancelReservationMock).not.toHaveBeenCalled();
    expect(currentState?.lastProposal).toBeFalsy();
    expect(currentState?.reservationSlots?.checkOut).toBe(priorCheckout ? dates.checkOut : undefined);
  });

  it.each([
    { scenario: "limpia", channel: "web", material: false },
    { scenario: "reserva material sin fechas", channel: "web", material: true, undated: true },
    { scenario: "slots antiguos", channel: "web", material: true, stale: true },
    { scenario: "historial distinto", channel: "web", material: true, stale: true, history: "10 de diciembre" },
    { scenario: "historial igual", channel: "web", material: true, stale: true, history: "25 de diciembre" },
    { scenario: "historial igual", channel: "email", material: true, stale: true, history: "25 de diciembre" },
    { scenario: "historial igual", channel: "whatsapp", material: true, stale: true, history: "25 de diciembre" },
    { scenario: "propuesta anterior", channel: "web", material: false, quotedDraft: true },
  ] as const)("A1 $channel · $scenario conserva solo el check-in del nuevo Create", async (fixture) => {
    const { channel, material } = fixture;
    const conversationId = `repro-a1-${channel}`;
    const sender = channel === "email" ? email : channel === "whatsapp" ? phone : "guest";
    const id = `a1-${channel}`;
    const guestName = "Ana Perez";
    const content = `Quisiera reservar una triple para tres personas a nombre de ${guestName}, con check-in el ${checkInText}.`;
    const reservationId = "R-SYNTHETIC";
    const previousSlots = { ...slots, checkIn: oldCheckIn, guestName: "Huésped anterior" };
    const lastReservation = material ? {
      reservationId, status: "created",
      ...("undated" in fixture ? {} : previousSlots),
    } : undefined;
    currentState = material ? {
      salesStage: "close", conversationStage: "reservation_confirmed", lastCategory: "reservation",
      lastReservation,
      activeReservationContext: { kind: "reservation", reservationId, updatedAt: date },
      ...("stale" in fixture ? { reservationSlots: previousSlots } : {}),
    } : null;
    if ("quotedDraft" in fixture) {
      currentState = {
        salesStage: "quote", conversationStage: "reservation_quoted", lastCategory: "reservation",
        activeFlow: "reservation", desiredAction: "create",
        reservationSlots: previousSlots,
        activeReservationContext: { kind: "draft", phase: "quoted", updatedAt: date },
        lastProposal: { available: true, snapshot: previousSlots },
      };
    }
    reproStateScope = { hotelId, conversationId };
    if ("history" in fixture) {
      persistedMessages.push({
        hotelId, channel, conversationId, sender, role: "user",
        content: `Quisiera llegar el ${fixture.history}.`,
        timestamp: "2026-11-25T13:00:00.000Z",
      });
    }

    let reply: string;
    if (channel === "email") {
      reply = (await submitEmail(content, conversationId, id)).response;
    } else if (channel === "whatsapp") {
      twilioBinding.mockResolvedValue(conversationId);
      expect(await submitWhatsApp(id, content)).toMatchObject({ ok: true });
      expect(sendTwilioReply).toHaveBeenCalledTimes(1);
      reply = sendTwilioReply.mock.calls[0]![0].body;
    } else {
      const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
      reply = (await handleChannelMessage({
        query: content, hotelId, channel, conversationId, sourceMsgId: id, sender, guestId: sender,
        mode: "automatic", lang: "es",
      })).response;
    }

    expectTurn(channel, conversationId, content, sender);
    expect(confirmAndCreateMock).not.toHaveBeenCalled();
    expect(modifyReservationMock).not.toHaveBeenCalled();
    expect(currentState?.lastReservation).toEqual(lastReservation);
    expect.soft(runAvailabilityCheckMock).not.toHaveBeenCalled();
    expect.soft(currentState?.lastProposal).toBeFalsy();
    expect.soft(currentState).toMatchObject({
      activeFlow: "reservation", desiredAction: "create",
      activeReservationContext: { kind: "draft", phase: "collecting" },
      reservationSlots: { checkIn: dates.checkIn, guestName, roomType: slots.roomType, numGuests: slots.numGuests },
    });
    expect.soft(currentState?.reservationSlots?.checkOut).toBeUndefined();
    expect.soft(reply).toMatch(/confirmarme también la fecha de check-out/i);
    expect.soft(reply).not.toMatch(/inconsisten|disponible|tarifa|fecha de check-in/i);
  });

  it.each([
    { scenario: "mismo borrador aislado", reference: "Para la misma reserva, ", sameDraft: true, material: false },
    { scenario: "sin referencia al borrador", reference: "", sameDraft: false, material: false },
    { scenario: "con reserva material previa", reference: "Para la misma reserva, ", sameDraft: true, material: true },
    { scenario: "con saludo previo", reference: "Hola, para la misma reserva, ", sameDraft: true, material: false },
  ])("protege la identidad del borrador al reiterar check-in · $scenario", async ({ reference, sameDraft, material }) => {
    const conversationId = "repro-a1-repeated-checkin";
    const guestName = "Ana Perez";
    const draft = { checkIn: dates.checkIn, guestName, roomType: slots.roomType, numGuests: slots.numGuests };
    const content = `${reference}quisiera reservar con check-in el ${checkInText}`;
    const lastReservation = material ? {
      reservationId: "R-SYNTHETIC", status: "created",
      checkIn: oldCheckIn, checkOut: futureMonthDayReservationRange(12, 10, 12).checkOutISO,
      guestName: "Huésped anterior", roomType: "doble", numGuests: "2",
    } : undefined;
    currentState = {
      salesStage: "qualify", conversationStage: "reservation_collecting", lastCategory: "reservation",
      activeFlow: "reservation", desiredAction: "create",
      activeReservationContext: { kind: "draft", phase: "collecting", updatedAt: date },
      reservationSlots: draft,
      lastReservation,
    };
    reproStateScope = { hotelId, conversationId };
    const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
    const result = await handleChannelMessage({
      query: content, hotelId, channel: "web", conversationId, sourceMsgId: "a1-repeated-checkin",
      sender: "guest", guestId: "guest", mode: "automatic", lang: "es",
    });

    expectTurn("web", conversationId, content, "guest");
    expect(result.response).toMatch(/confirmarme también la fecha de check-out/i);
    expect(runAvailabilityCheckMock).not.toHaveBeenCalled();
    expect(confirmAndCreateMock).not.toHaveBeenCalled();
    expect(modifyReservationMock).not.toHaveBeenCalled();
    expect(cancelReservationMock).not.toHaveBeenCalled();
    expect(currentState?.lastReservation).toEqual(lastReservation);
    expect(currentState).toMatchObject({
      activeFlow: "reservation", desiredAction: "create",
      activeReservationContext: { kind: "draft", phase: "collecting" },
    });
    expect(currentState?.reservationSlots).toEqual({
      ...(sameDraft ? draft : { checkIn: dates.checkIn }), locale: "es",
    });
  });

  it("conserva el check-in cuando un Create activo recibe su checkout numérico", async () => {
    const conversationId = "repro-a1-active";
    const guestName = "Ana Perez";
    const content = dates.checkOut.split("-").reverse().join("/");
    currentState = {
      salesStage: "qualify", conversationStage: "reservation_collecting", lastCategory: "reservation",
      activeFlow: "reservation", desiredAction: "create",
      activeReservationContext: { kind: "draft", phase: "collecting", updatedAt: date },
      reservationSlots: { checkIn: dates.checkIn, guestName, roomType: slots.roomType, numGuests: slots.numGuests },
    };
    reproStateScope = { hotelId, conversationId };
    const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
    const result = await handleChannelMessage({
      query: content, hotelId, channel: "web", conversationId, sourceMsgId: "a1-active", sender: "guest",
      guestId: "guest", mode: "automatic", lang: "es",
    });
    expectTurn("web", conversationId, content, "guest");
    expect(currentState?.reservationSlots).toMatchObject({ ...slots, guestName });
    expect(result.response).toBe(fixtureQuote(slots.roomType, guestName));
    expect(runAvailabilityCheckMock).toHaveBeenCalledTimes(1);
    expect(confirmAndCreateMock).not.toHaveBeenCalled();
    expect(modifyReservationMock).not.toHaveBeenCalled();
  });

  it.each([
    { id: "f1-common", explicit: false, material: false },
    { id: "f1-explicit", explicit: true, material: false },
    { id: "f2-material", explicit: true, material: true },
  ])("$id conserva el rango completo de una nueva solicitud Create", async ({ id, explicit, material }) => {
    const conversationId = explicit ? "repro-wa-explicit" : "repro-wa-common";
    const guestName = "Ana Langueniz";
    const previousSlots = { ...slots, checkIn: oldCheckIn, guestName };
    if (material) {
      currentState = {
        salesStage: "close", conversationStage: "reservation_confirmed", lastCategory: "reservation",
        lastReservation: { ...previousSlots, reservationId: "R-SYNTHETIC", status: "created" },
        activeReservationContext: { kind: "reservation", reservationId: "R-SYNTHETIC", updatedAt: date },
      };
    }

    reproStateScope = { hotelId, conversationId };
    const before = structuredClone(currentState);
    const lookupId = "repro-wa-common";
    const previousMessage = "Quisiera consultar por una habitación.";
    for (const candidate of [lookupId, "repro-wa-explicit"]) {
      persistedMessages.push({
        hotelId, channel: "whatsapp", conversationId: candidate, sender: phone, role: "user",
        content: previousMessage, timestamp: "2026-11-25T13:00:00.000Z",
        guestPhone: explicit && candidate === "repro-wa-explicit" ? phone : undefined,
      });
    }
    commonBinding.mockImplementation(async (key) =>
      key.hotelId === hotelId && key.channel === "whatsapp" && key.guestId === phone
        ? { conversationId: lookupId }
        : null
    );
    twilioBinding.mockImplementation(async (key) =>
      persistedMessages.find((message) =>
        message.hotelId === key.hotelId && message.channel === key.channel && message.guestPhone === key.guestPhone
      )?.conversationId ?? null
    );
    // A matching source ID in a different hotel must not suppress this request.
    persistedMessages.push({ hotelId: "other-hotel", channel: "whatsapp", sourceMsgId: id });

    expect(extractSlotsFromText(B, "es")).toMatchObject(dates);
    expect(await submitWhatsApp(id)).toMatchObject({ ok: true });
    const { handleChannelMessage } = await import("@/lib/pipeline/handleChannelMessage");
    expect(twilioBinding).toHaveBeenCalledWith({ hotelId, channel: "whatsapp", guestPhone: phone });
    expect(handleChannelMessage).toHaveBeenCalledTimes(1);
    const [pipelineInput] = vi.mocked(handleChannelMessage).mock.calls[0]!;
    expect(pipelineInput).toMatchObject({ hotelId, channel: "whatsapp", query: B, guestId: phone, sourceMsgId: id });
    expect(pipelineInput.conversationId).toBe(explicit ? conversationId : undefined);
    if (explicit) {
      expect(commonBinding).not.toHaveBeenCalled();
    } else {
      expect(commonBinding).toHaveBeenCalledWith({ hotelId, channel: "whatsapp", guestId: phone });
    }
    expectTurn("whatsapp", conversationId, B, phone);
    expect(await vi.mocked(getConvState).mock.results[0]?.value).toEqual(before);
    const historyRead = vi.mocked(getMessagesByConversation).mock.calls.findLastIndex(([key]) =>
      key.hotelId === hotelId && key.conversationId === conversationId
    );
    const history = await vi.mocked(getMessagesByConversation).mock.results[historyRead]?.value;
    expect(history?.every((message: { conversationId?: string }) => message.conversationId === conversationId)).toBe(true);
    expect(history).toContainEqual(expect.objectContaining({ content: B, conversationId }));
    expect(history).toContainEqual(expect.objectContaining({ content: previousMessage, conversationId }));
    expect(await submitWhatsApp(id)).toMatchObject({ ok: true, deduped: true });
    expect(handleChannelMessage).toHaveBeenCalledTimes(1);
    expect(sendTwilioReply).toHaveBeenCalledTimes(1);
    expect(persistedMessages.filter((message) => message.hotelId === hotelId && message.sourceMsgId === id)).toHaveLength(1);

    const reply = sendTwilioReply.mock.calls.at(-1)?.[0].body ?? "";
    if (material) {
      expect(currentState?.lastReservation).toEqual(before.lastReservation);
    }
    expectCreateQuote(guestName, reply);
  });
});
