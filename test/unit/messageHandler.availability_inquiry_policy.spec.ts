import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debugLog } from "@/lib/utils/debugLog";
import { askAvailability } from "@/lib/agents/reservations";
import { updateConversationState } from "@/lib/agents/stateUpdaterAgent";
import { saveChannelMessageToAstra } from "@/lib/db/messages";
import { classifyUpdateOneCounts, hash, instrument, sinInstrumentSha256, startObservation, TurnObservation, withTurnObservation, withoutTurnObservation } from "@/lib/experimental/sinRda/capture";
import { runWithConversationOwnership } from "@/lib/ownership/conversationOwnershipContext";
import { readEvidence } from "@/lib/experimental/sinRda/spool";
import { runPilotCommand } from "../../scripts/semantic-normalization-spike/sin-rda/cli";
import { evaluateCapture, parseCapture } from "../../scripts/semantic-normalization-spike/sin-rda/process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let currentState: any = null;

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
vi.mock("@/lib/astra/connection", () => ({
  getAstraDB: () => ({ collection: () => astra }),
}));
vi.mock("@/lib/db/convState", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/db/convState")>()),

  getConvState: vi.fn(async () => currentState),
  upsertConvState: vi.fn(async (_hotelId: string, _conversationId: string, patch: any) => {
    currentState = { ...(currentState || {}), ...patch };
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
    invoke: vi.fn(async (input: any) => {
      const text = String(input?.normalizedMessage || "");
      if (/disponibilidad/i.test(text)) {
        return {
          messages: [{ role: "assistant", content: "¿Cuál es el tipo de habitación?" }],
          category: "reservation",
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
vi.mock("@/lib/agents/reservations", () => ({
  askAvailability: vi.fn(async () => ({
    ok: true,
    available: true,
    options: [{ roomType: "double", pricePerNight: 100, currency: "USD", availability: 2 }],
  })),
  confirmAndCreate: vi.fn(async () => ({ ok: true, reservationId: "R-NEW-01", message: "ok" })),
  modifyReservation: vi.fn(async () => ({ ok: true, message: "ok" })),
  quoteReservationModification: vi.fn(async (_hotelId: string, reservationId: string, snapshot: any) => ({
    available: true, reservationId, patch: {}, currency: "USD", priceTotal: 200, pricePerNight: 100,
    quoteId: `quote-${reservationId}`, quoteVersion: "test-v1",
  })),
}));
vi.mock("@/lib/agents/stateUpdaterAgent", () => ({
  updateConversationState: vi.fn(async (_hotelId: string, _conversationId: string, patch: any) => {
    currentState = { ...(currentState || {}), ...patch };
  }),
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

import { handleIncomingMessage } from "@/lib/handlers/messageHandler";
import { agentGraph } from "@/lib/agents";
import { confirmAndCreate } from "@/lib/agents/reservations";
import { getMessagesByConversation } from "@/lib/db/messages";
import { getGuest } from "@/lib/db/guests";

const db = await vi.importActual<typeof import("@/lib/db/convState")>("@/lib/db/convState");

function msg(content: string) {
  return {
    messageId: `m-${Math.random().toString(36).slice(2, 8)}`,
    hotelId: "hotel999",
    channel: "web",
    sender: "guest",
    content,
    timestamp: new Date().toISOString(),
    conversationId: "conv-availability-inquiry-policy-1",
    guestId: "g1",
    detectedLanguage: "es",
  } as any;
}

function lastReply(sendReply: any): string {
  return String(sendReply.mock.calls.at(-1)?.[0] || "");
}

describe("messageHandler availability inquiry policy", () => {
  beforeEach(() => {
    currentState = null;
    vi.clearAllMocks();
    vi.mocked(getMessagesByConversation).mockResolvedValue([]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-24T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("recolecta mínimos de availability, responde disponibilidad y no abre create prematuro", async () => {
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(msg("hola, queria ver si hay disponibilidad"), { mode: "automatic", sendReply });
    expect(lastReply(sendReply)).toMatch(/tipo de habitaci[oó]n/i);

    await handleIncomingMessage(msg("doble"), { mode: "automatic", sendReply });
    expect(lastReply(sendReply)).toMatch(/check-?in|fecha/i);
    expect(lastReply(sendReply)).not.toMatch(/nueva fecha/i);

    await handleIncomingMessage(msg("el sábado"), { mode: "automatic", sendReply });
    expect(lastReply(sendReply)).toMatch(/check-?out|salida/i);

    await handleIncomingMessage(msg("el domingo"), { mode: "automatic", sendReply });

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(replyText).not.toMatch(/a nombre de qui[eé]n|nombre y apellido/i);
    expect(replyText).not.toMatch(/confirm[aá]s la reserva|respond[eé]\s+[“"]?confirmar/i);
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "double",
      checkIn: "2026-04-25",
      checkOut: "2026-04-26",
    });
    expect(currentState?.lastProposal ?? null).toBeNull();
    expect(currentState?.pendingAvailabilityVerification ?? null).toBeNull();
    expect(currentState?.lastCategory).toBe("availability_inquiry");
    expect(currentState?.desiredAction).toBeUndefined();
  });

  it("availability inquiry puro con habitación + fechas no pide guestName ni abre create", async () => {
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg("tenes doble disponible del 03/05/2026 al 05/05/2026?"),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(replyText).not.toMatch(/a nombre de qui[eé]n|nombre y apellido/i);
    expect(replyText).not.toMatch(/confirm[aá]s la reserva|respond[eé]\s+[“"]?confirmar/i);
    expect(replyText).not.toMatch(/cu[aá]ntos hu[eé]spedes/i);
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "double",
      checkIn: "2026-05-03",
      checkOut: "2026-05-05",
    });
    expect(currentState?.lastProposal ?? null).toBeNull();
    expect(currentState?.pendingAvailabilityVerification ?? null).toBeNull();
    expect(currentState?.lastCategory).toBe("availability_inquiry");
    expect(currentState?.desiredAction).toBeUndefined();
  });

  it("availability inquiry con typo en disponible y fecha absoluta sigue sin pedir titular ni confirmación", async () => {
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg("tiene diponible una doble del 08/05/2026 al 10/05/2026"),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(replyText).not.toMatch(/a nombre de qui[eé]n|nombre y apellido/i);
    expect(replyText).not.toMatch(/confirm[aá]s la reserva|respond[eé]\s+[“"]?confirmar/i);
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "double",
      checkIn: "2026-05-08",
      checkOut: "2026-05-10",
    });
    expect(currentState?.lastCategory).toBe("availability_inquiry");
  });

  it("availability inquiry después de reserva activa domina sobre modify y no dice 'Anoté nuevas fechas'", async () => {
    const sendReply = vi.fn(async () => {});
    currentState = {
      reservationSlots: {
        guestName: "Raul Olivera",
        roomType: "double",
        checkIn: "2026-05-10",
        checkOut: "2026-05-12",
        numGuests: "2",
      },
      lastReservation: {
        reservationId: "RES-BASE-01",
        status: "created",
        createdAt: "2026-05-01T10:00:00.000Z",
        channel: "web",
        guestName: "Raul Olivera",
        roomType: "double",
        checkIn: "2026-05-10",
        checkOut: "2026-05-12",
        numGuests: "2",
      },
      salesStage: "close",
      conversationStage: "reservation_confirmed",
      lastCategory: "reservation",
      activeReservationContext: {
        kind: "reservation",
        reservationId: "RES-BASE-01",
        phase: "confirmed",
        updatedAt: new Date().toISOString(),
      },
    };

    await handleIncomingMessage(
      msg("tenes doble disponible del 14/05/2026 al 15/05/2026?"),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(replyText).not.toMatch(/anot[eé] nuevas fechas|verifique disponibilidad/i);
    expect(replyText).not.toMatch(/confirm[aá]s la reserva|respond[eé]\s+[“"]?confirmar/i);
    expect(replyText).not.toMatch(/a nombre de qui[eé]n|nombre y apellido/i);
    expect(currentState?.lastCategory).toBe("availability_inquiry");
    expect(currentState?.desiredAction).toBeUndefined();
  });

  it("availability inquiry después de reserva activa puede usar vocativo canónico sin modificar la reserva previa", async () => {
    (getGuest as any).mockResolvedValue({
      guestId: "g1",
      hotelId: "hotel999",
      name: "Geronimo",
      firstName: "Geronimo",
      mode: "automatic",
    });
    const sendReply = vi.fn(async () => {});
    currentState = {
      reservationSlots: {
        guestName: "Raul Olivera",
        roomType: "double",
        checkIn: "2026-05-10",
        checkOut: "2026-05-12",
        numGuests: "2",
      },
      lastReservation: {
        reservationId: "RES-BASE-02",
        status: "created",
        createdAt: "2026-05-01T10:00:00.000Z",
        channel: "web",
      },
      salesStage: "close",
      conversationStage: "reservation_confirmed",
      lastCategory: "reservation",
    };

    await handleIncomingMessage(
      msg("tenes doble disponible del 14/05/2026 al 15/05/2026?"),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/^Geronimo,\s+tengo doble disponible/i);
    expect(replyText).not.toMatch(/anot[eé] nuevas fechas/i);
    expect(currentState?.lastCategory).toBe("availability_inquiry");
  });

  it("modify explícito sigue entrando al flujo de modificación con reserva activa", async () => {
    const sendReply = vi.fn(async () => {});
    currentState = {
      reservationSlots: {
        guestName: "Raul Olivera",
        roomType: "double",
        checkIn: "2026-05-10",
        checkOut: "2026-05-12",
        numGuests: "2",
      },
      lastReservation: {
        hotelId: "hotel999",
        reservationId: "RES-BASE-03",
        status: "created",
        createdAt: "2026-05-01T10:00:00.000Z",
        channel: "web",
        guestName: "Raul Olivera",
        roomType: "double",
        checkIn: "2026-05-10",
        checkOut: "2026-05-12",
        numGuests: "2",
      },
      salesStage: "close",
      conversationStage: "reservation_confirmed",
      lastCategory: "reservation",
      activeReservationContext: {
        kind: "reservation",
        reservationId: "RES-BASE-03",
        phase: "confirmed",
        updatedAt: new Date().toISOString(),
      },
    };

    await handleIncomingMessage(
      msg("quiero cambiar mi reserva al 14/05/2026 al 15/05/2026"),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/antes de aplicar el cambio/i);
    expect(replyText).toMatch(/reserva res-base-03/i);
    expect(replyText).toMatch(/14\/05\/2026.*15\/05\/2026/i);
    expect(replyText).toMatch(/confirm[aá]s estos cambios/i);
    expect(replyText).not.toMatch(/anot[eé] nuevas fechas|confirm[aá]s la reserva/i);
    expect(replyText).not.toMatch(/si quer[eé]s reservar, despu[eé]s puedo ayudarte/i);
  });

  it("después de responder disponibilidad solo entra en create si el usuario expresa intención de reservar", async () => {
    const sendReply = vi.fn(async () => {});

    currentState = {
      reservationSlots: {
        roomType: "double",
        checkIn: "2026-04-25",
        checkOut: "2026-04-26",
      },
      lastCategory: "availability_inquiry",
      salesStage: "qualify",
    };

    await handleIncomingMessage(msg("sí, quiero reservar"), { mode: "automatic", sendReply });

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/cu[aá]ntos hu[eé]spedes/i);
    expect(replyText).not.toMatch(/a nombre de qui[eé]n|confirm[aá]s la reserva/i);
    expect(currentState?.conversationFocus?.subFlow).toBe("create");
    expect(currentState?.desiredAction).toBe("create");
    expect(currentState?.lastCategory).toBe("reservation");
    expect(currentState?.reservationSlots).toMatchObject({
      roomType: "double",
      checkIn: "2026-04-25",
      checkOut: "2026-04-26",
    });
  });

  it("handoff: tras inquiry positiva, 'reservemos' entra en create y pide el siguiente faltante real", async () => {
    const sendReply = vi.fn(async () => {});

    currentState = {
      reservationSlots: {
        roomType: "double",
        checkIn: "2026-04-25",
        checkOut: "2026-04-26",
      },
      lastCategory: "availability_inquiry",
      salesStage: "qualify",
    };

    vi.mocked(getMessagesByConversation).mockResolvedValue([
      {
        messageId: "a1",
        hotelId: "hotel999",
        channel: "web",
        sender: "assistant",
        role: "ai",
        content: "Tengo doble disponible. Tarifa por noche: 100 USD.\n\nSi querés reservar, después puedo ayudarte a completar la reserva.",
        timestamp: new Date().toISOString(),
        conversationId: "conv-availability-inquiry-policy-1",
      },
    ]);

    await handleIncomingMessage(msg("reservemos"), { mode: "automatic", sendReply });

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/cu[aá]ntos hu[eé]spedes/i);
    expect(replyText).not.toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(currentState?.conversationFocus?.subFlow).toBe("create");
    expect(currentState?.desiredAction).toBe("create");
    expect(currentState?.lastCategory).toBe("reservation");
  });

  it("handoff: tras inquiry positiva, 'hagamos la reserva' entra en create", async () => {
    const sendReply = vi.fn(async () => {});

    currentState = {
      reservationSlots: {
        roomType: "double",
        checkIn: "2026-04-25",
        checkOut: "2026-04-26",
      },
      lastCategory: "availability_inquiry",
      salesStage: "qualify",
    };

    vi.mocked(getMessagesByConversation).mockResolvedValue([
      {
        messageId: "a2",
        hotelId: "hotel999",
        channel: "web",
        sender: "assistant",
        role: "ai",
        content: "Tengo doble disponible. Tarifa por noche: 100 USD.\n\nSi querés reservar, después puedo ayudarte a completar la reserva.",
        timestamp: new Date().toISOString(),
        conversationId: "conv-availability-inquiry-policy-1",
      },
    ]);

    await handleIncomingMessage(msg("hagamos la reserva"), { mode: "automatic", sendReply });

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/cu[aá]ntos hu[eé]spedes/i);
    expect(replyText).not.toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(currentState?.conversationFocus?.subFlow).toBe("create");
    expect(currentState?.desiredAction).toBe("create");
    expect(currentState?.lastCategory).toBe("reservation");
  });

  it("handoff: tras inquiry positiva, 'quiero reservar' entra en create", async () => {
    const sendReply = vi.fn(async () => {});

    currentState = {
      reservationSlots: {
        roomType: "double",
        checkIn: "2026-04-25",
        checkOut: "2026-04-26",
      },
      lastCategory: "availability_inquiry",
      salesStage: "qualify",
    };

    vi.mocked(getMessagesByConversation).mockResolvedValue([
      {
        messageId: "a3",
        hotelId: "hotel999",
        channel: "web",
        sender: "assistant",
        role: "ai",
        content: "Tengo doble disponible. Tarifa por noche: 100 USD.\n\nSi querés reservar, después puedo ayudarte a completar la reserva.",
        timestamp: new Date().toISOString(),
        conversationId: "conv-availability-inquiry-policy-1",
      },
    ]);

    await handleIncomingMessage(msg("quiero reservar"), { mode: "automatic", sendReply });

    const replyText = lastReply(sendReply);
    expect(replyText).toMatch(/cu[aá]ntos hu[eé]spedes/i);
    expect(replyText).not.toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(currentState?.conversationFocus?.subFlow).toBe("create");
    expect(currentState?.desiredAction).toBe("create");
    expect(currentState?.lastCategory).toBe("reservation");
  });

  it.each(["ok", "sí", "dale", "confirmar"])(
    "handoff: tras inquiry positiva, '%s' no entra en create",
    async (userReply) => {
      const sendReply = vi.fn(async () => {});

      currentState = {
        reservationSlots: {
          roomType: "double",
          checkIn: "2026-04-25",
          checkOut: "2026-04-26",
        },
        lastCategory: "availability_inquiry",
        salesStage: "qualify",
      };

      vi.mocked(getMessagesByConversation).mockResolvedValue([
        {
          messageId: "a4",
          hotelId: "hotel999",
          channel: "web",
          sender: "assistant",
          role: "ai",
          content: "Tengo doble disponible. Tarifa por noche: 100 USD.\n\nSi querés reservar, después puedo ayudarte a completar la reserva.",
          timestamp: new Date().toISOString(),
          conversationId: "conv-availability-inquiry-policy-1",
        },
      ]);

      await handleIncomingMessage(msg(userReply), { mode: "automatic", sendReply });

      const replyText = lastReply(sendReply);
      expect(replyText).toMatch(/quiero reservar|quero reservar|i want to book/i);
      expect(replyText).not.toMatch(/cu[aá]ntos hu[eé]spedes|a nombre de qui[eé]n|nombre y apellido/i);
      expect(replyText).not.toMatch(/disponible|disponibilidad|tarifa por noche/i);
      expect(currentState?.conversationFocus?.subFlow).not.toBe("create");
      expect(currentState?.desiredAction).not.toBe("create");
      expect(currentState?.lastCategory).toBe("availability_inquiry");
      expect(currentState?.reservationSlots).toMatchObject({
        roomType: "double",
        checkIn: "2026-04-25",
        checkOut: "2026-04-26",
      });
    }
  );

  it("regresión: create explícito sigue pidiendo guestName cuando falta", async () => {
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg("quiero reservar una doble del 25/04/2026 al 26/04/2026 para 2 personas"),
      { mode: "automatic", sendReply }
    );

    expect(lastReply(sendReply)).toMatch(/a nombre de qui[eé]n|nombre y apellido/i);
    expect(currentState?.lastCategory).toBe("reservation");
  });

  it("no crea falso positivo de availability inquiry solo por roomType", async () => {
    const sendReply = vi.fn(async () => {});

    await handleIncomingMessage(
      msg("quiero una doble"),
      { mode: "automatic", sendReply }
    );

    const replyText = lastReply(sendReply);
    expect(replyText).not.toMatch(/disponible|disponibilidad|tarifa por noche/i);
    expect(currentState?.lastCategory).not.toBe("availability_inquiry");
  });

  it("regresión: confirmación explícita sigue funcionando en create quoted", async () => {
    const sendReply = vi.fn(async () => {});
    currentState = {
      reservationSlots: {
        guestName: "Ana Gomez",
        roomType: "double",
        checkIn: "2026-04-25",
        checkOut: "2026-04-26",
        numGuests: "2",
      },
      lastProposal: {
        text: "Tengo doble disponible. Tarifa por noche: 100 USD.\n\n¿Confirmás la reserva? Respondé “CONFIRMAR”.",
        available: true,
      },
      conversationFocus: {
        domain: "reservation",
        subFlow: "create",
        active: true,
        updatedAt: new Date().toISOString(),
      },
      activeFlow: "reservation",
      desiredAction: "create",
      salesStage: "quote",
      lastCategory: "reservation",
    };

    await handleIncomingMessage(msg("confirmar"), { mode: "automatic", sendReply });

    expect(confirmAndCreate).toHaveBeenCalledTimes(1);
  });
});


describe("SIN–RDA en el runtime Web", () => {
  const inquiry = "tenes doble disponible del 03/05/2026 al 05/05/2026?";
  const create = "quiero reservar una doble del 25/04/2026 al 26/04/2026 para 2 personas";

  it("construye evidencia exclusivamente para el canal, tenant y corredores seleccionados", () => {
    const message = msg(inquiry);
    const state = vi.fn();
    try {
      vi.stubEnv("SIN_RDA_CAPTURE", "0");
      vi.stubEnv("SIN_RDA_HOTEL_ID", message.hotelId);
      vi.stubEnv("SIN_RDA_CONVERSATION_ID", message.conversationId);
      vi.stubEnv("SIN_RDA_DIRECTORY", tmpdir());
      expect(startObservation(message, [], message.timestamp, state)).toBeUndefined();
      vi.stubEnv("SIN_RDA_CAPTURE", "1");
      for (const excluded of [
        { ...message, channel: "email" },
        { ...message, hotelId: "other" },
        { ...message, conversationId: "other" },
      ]) expect(startObservation(excluded, [], message.timestamp, state)).toBeUndefined();
      expect(state).not.toHaveBeenCalled();
      const selected = startObservation(message, [], message.timestamp, state)!;
      expect(selected.accepts("decision", "general_inquiry")).toBe(true);
      expect(selected.accepts("decision", "general_create")).toBe(true);
      for (const point of [
        "general_modify_reference_guard", "snapshot_reference_guard", "availability_status_snapshot",
        "active_snapshot_followup", "resolved_snapshot", "fast_reference_guard",
      ]) expect(selected.accepts("decision", point)).toBe(false);
      expect(selected.accepts("reply", "emit_web")).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([inquiry, create])("mantiene paridad y destinos independientes para %s", async (content) => {
    const directory = await mkdtemp(join(tmpdir(), "begaia-capture-"));
    const incoming = { ...msg(content), messageId: "turn", timestamp: "2026-04-24T12:00:00.000Z" };
    const history = (messageId: string, value: string, time: string) => ({
      ...incoming, messageId, content: value, role: "user", createdAt: time, timestamp: time,
    });
    const previous = history("prior", "Mensaje previo: doble", "2026-04-24T11:00:00.000Z");
    const delivered = { ...history("prior-reply", "Respuesta entregada", "2026-04-24T11:10:00.000Z"),
      role: "ai", status: "sent", deliveredAt: "2026-04-24T11:12:00.000Z" };
    const noise = [
      { ...delivered, messageId: "late-delivery", content: "entrega tardía", deliveredAt: "2026-04-24T13:00:00.000Z" },
      history("turn", content, previous.timestamp),
      history("future", "Mensaje posterior", "2026-04-24T13:00:00.000Z"),
      { ...previous, messageId: "another-hotel", hotelId: "another", content: "otro hotel" },
      { ...previous, messageId: "another-conversation", conversationId: "another", content: "otra conversación" },
      { ...previous, messageId: "no-created-at", createdAt: undefined, content: "sin precedencia" },
    ];
    const sends = vi.fn(async () => {});
    const labEvents = () => vi.mocked(debugLog).mock.calls.filter(([label]) => String(label).startsWith("[lab-c05]"));
    const stableLabEvents = () => labEvents().map(([label, fields]) => ({
      label,
      fields: { ...(fields as object), outgoingMessageId: undefined, toolCallAt: undefined },
    }));
    const run = async (lab: boolean, sin: boolean, failure?: "lab" | "sin", suffix = "",
      historyMode: "available" | "empty" | "unavailable" = "available") => {
      vi.useFakeTimers({ toFake: ["Date", "setImmediate", "clearImmediate"] });
      vi.setSystemTime(new Date(incoming.timestamp));
      vi.clearAllMocks();
      currentState = null;
      const historyReader = vi.mocked(getMessagesByConversation);
      historyReader.mockResolvedValue((historyMode === "available" ? [previous, delivered, ...noise] : []) as never);
      if (historyMode === "unavailable") historyReader.mockRejectedValueOnce(new Error("fixture history read failure"));
      astra.updateOne.mockReset().mockResolvedValue({ matchedCount: 1, modifiedCount: 1, upsertedCount: 0 });
      vi.mocked(updateConversationState).mockImplementation(async (hotel, conversation, patch, label) => {
        currentState = { ...currentState, ...patch };
        return db.upsertConvState(hotel, conversation, patch, label);
      });
      vi.mocked(debugLog).mockImplementation((label: unknown) => {
        if (failure === "lab" && String(label).startsWith("[lab-c05]")) throw new Error("fixture logger");
      });
      vi.stubEnv("LAB_C05_CAPTURE", lab ? "1" : "0");
      vi.stubEnv("LAB_C05_HOTEL_ID", incoming.hotelId);
      vi.stubEnv("LAB_C05_CONVERSATION_ID", incoming.conversationId);
      vi.stubEnv("SIN_RDA_CAPTURE", sin ? "1" : "0");
      vi.stubEnv("SIN_RDA_HOTEL_ID", incoming.hotelId);
      vi.stubEnv("SIN_RDA_CONVERSATION_ID", incoming.conversationId);
      vi.stubEnv("SIN_RDA_DIRECTORY", failure === "sin" ? join(directory, "missing") : directory);
      await handleIncomingMessage({ ...incoming, messageId: `turn${suffix}` }, { mode: "automatic", sendReply: sends });
      await vi.advanceTimersByTimeAsync(1);
      vi.useRealTimers();
      const writes = vi.mocked(updateConversationState).mock.calls.map(([, , patch]) => patch);
      const saved = vi.mocked(saveChannelMessageToAstra).mock.calls.map(([entry]) => ({
        content: entry.content, suggestion: entry.suggestion, status: entry.status, role: entry.role,
      }));
      return { writes, astraWrites: astra.updateOne.mock.calls, saved, reply: sends.mock.calls, actions: vi.mocked(askAvailability).mock.calls,
        finalState: currentState };
    };
    try {
      const baseline = await run(false, false);
      expect(labEvents()).toHaveLength(0);
      expect(await readdir(directory)).toEqual([]);
      expect(await run(true, false)).toEqual(baseline);
      const historical = stableLabEvents();
      expect(historical.some(({ label }) => label === "[lab-c05][decision]")).toBe(true);
      expect(await readdir(directory)).toEqual([]);
      expect(await run(false, true)).toEqual(baseline);
      expect(labEvents()).toHaveLength(0);
      const files = () => readdir(directory).then(names => names.filter(name => name.endsWith(".capture.json")));
      await vi.waitFor(async () => expect(await files()).toHaveLength(1));
      const [file] = await files();
      const fullPath = join(directory, file);
      expect((await stat(fullPath)).mode & 0o777).toBe(0o600);
      const capture = parseCapture(await readEvidence(fullPath));
      expect(capture.turn.turnId).toBe(hash("turn"));
      expect(capture.historyStatus).toBe("available");
      const input = capture.input!;
      expect(JSON.parse(input.allowedContext)).toEqual([
        { role: "user", text: previous.content }, { role: "assistant", text: delivered.content },
      ]);
      expect(capture.events.some(event => event.event === "decision")).toBe(true);
      expect(capture.events.some(event => event.event === "reply")).toBe(true);
      const report = evaluateCapture(capture);
      expect(report.originalStatus).toBe("unavailable");
      expect(report.operationalAuthorization).toBe(false);
      expect(report.decisionIds.length).toBeGreaterThan(0);
      expect(report.evaluations.length).toBeGreaterThan(0);
      expect(report.evaluations.some(entry => entry.candidate.application === "applied")).toBe(true);
      const label = content === inquiry ? "persistAvailabilityInquiry" : "persistCreateDraft";
      const tagged = capture.events.filter(event => event.event === "state-request" && event.fields.label === label);
      const focalWrites = vi.mocked(updateConversationState).mock.calls.filter(call => call[3] === label);
      expect(focalWrites.length).toBeGreaterThan(0);
      expect(tagged).toHaveLength(focalWrites.length);
      for (const request of tagged) {
        expect(request.point).toBe("upsertConvState");
        expect(capture.events.filter(event => event.event === "state-result" && event.operationId === request.id))
          .toHaveLength(1);
      }
      for (const entry of report.evaluations) {
        expect(entry.candidate.after.conversationFocus.status).toBe("unknown");
        expect(entry.candidate.grounds).toEqual([]);
        expect(entry.audit.verdict).toBe("indeterminate");
      }
      const output = { schema: "sin-v2-experimental", status: "abstained", message: input.message, units: [] };
      const original = { format: "sin-interactive-generation-result-v1", status: "valid", caseId: capture.key,
        inputSha256: hash(JSON.stringify([input.message, input.allowedContext])),
        instrumentSha256: sinInstrumentSha256, output };
      expect(evaluateCapture(capture, original).originalStatus).toBe("available");
      expect(evaluateCapture({ ...capture, inputTruncated: true }, original).originalStatus).toBe("unavailable");
      expect(evaluateCapture(capture, { ...original, caseId: hash("other") }).originalStatus).toBe("unavailable");
      if (content === inquiry) {
        const cli = (command: string) => runPilotCommand([command, directory, capture.key]);
        await cli("export-input");
        expect(await readEvidence(join(directory, `${capture.key}.input.json`))).toEqual(capture.input);
        await writeFile(join(directory, `${capture.key}.original.json`), JSON.stringify(original), { mode: 0o600, flag: "wx" });
        await cli("evaluate");
        expect(await readEvidence(join(directory, `${capture.key}.report.json`))).toMatchObject({
          key: capture.key, originalStatus: "available", operationalAuthorization: false,
        });
        await expect(cli("evaluate")).rejects.toMatchObject({ code: "EEXIST" });
      }
      const noDecision = { ...capture, events: capture.events.filter(event => event.event !== "decision") };
      expect(evaluateCapture(noDecision).coverage).toBe("partial");
      const noResults = { ...capture, events: capture.events.filter(event => event.event !== "state-result") };
      expect(evaluateCapture(noResults).evaluations.every(entry => entry.candidate.application === "unknown")).toBe(true);
      expect(evaluateCapture({ ...capture, events: capture.events.filter(event => event.event === "decision") }).evaluations).toEqual([]);
      expect(await run(true, true)).toEqual(baseline);
      expect(stableLabEvents()).toEqual(historical);
      expect(await run(true, true, "sin")).toEqual(baseline);
      expect(stableLabEvents()).toEqual(historical);
      await run(true, true, "lab", "-logger-fails");
      await vi.waitFor(async () => expect(await files()).toHaveLength(2));
      expect(parseCapture(await readEvidence(fullPath))).toEqual(capture);
      const alternate = (await files()).find(name => name !== file)!;
      const afterLoggerFailure = parseCapture(await readEvidence(join(directory, alternate)));
      expect(afterLoggerFailure.events.some(event => event.event === "decision")).toBe(true);
      expect(afterLoggerFailure.events.some(event => event.event === "reply")).toBe(true);

      if (content === inquiry) {
        const findCapture = async (suffix: string) => {
          const turnId = hash(`turn${suffix}`);
          const key = hash(JSON.stringify([capture.turn.hotelId, capture.turn.conversationId, turnId, capture.instrument]));
          const path = join(directory, `${key}.capture.json`);
          await vi.waitFor(async () => expect(await stat(path)).toBeDefined());
          return parseCapture(await readEvidence(path));
        };
        const emptyRuntime = await run(true, true, undefined, "-empty", "empty");
        const empty = await findCapture("-empty");
        expect(empty).toMatchObject({ historyStatus: "available", input: { allowedContext: "[]" } });
        await runPilotCommand(["export-input", directory, empty.key]);
        expect(await readEvidence(join(directory, `${empty.key}.input.json`))).toEqual(empty.input);
        const generationFor = (key: string) => ({
          ...original, caseId: key, inputSha256: hash(JSON.stringify([input.message, "[]"])),
        });
        expect(evaluateCapture(empty, generationFor(empty.key)).originalStatus).toBe("available");

        const withoutObserver = await run(true, false, undefined, "-unavailable", "unavailable");
        const decisionsWithoutObserver = stableLabEvents();
        expect(withoutObserver).toEqual(emptyRuntime);
        expect(await run(true, true, undefined, "-unavailable", "unavailable")).toEqual(withoutObserver);
        expect(stableLabEvents()).toEqual(decisionsWithoutObserver);
        const unavailable = await findCapture("-unavailable");
        expect(unavailable).toMatchObject({ historyStatus: "unavailable", coverage: "partial", input: null });
        expect(unavailable.events.some(event => event.event === "decision")).toBe(true);
        await expect(runPilotCommand(["export-input", directory, unavailable.key])).rejects.toThrow("Inadmissible SIN input");
        await expect(stat(join(directory, `${unavailable.key}.input.json`))).rejects.toMatchObject({ code: "ENOENT" });

        const alternateInput = { ...input, caseId: unavailable.key, allowedContext: "[]" };
        expect(() => parseCapture({ ...unavailable, input: alternateInput })).toThrow("Capture history status mismatch");
        const { historyStatus: _historyStatus, ...legacy } = empty;
        expect(() => parseCapture(legacy)).toThrow();
        const originalForUnavailable = generationFor(unavailable.key);
        expect(evaluateCapture({ ...unavailable, input: alternateInput }, originalForUnavailable).originalStatus)
          .toBe("unavailable");
        await writeFile(join(directory, `${unavailable.key}.original.json`), JSON.stringify(originalForUnavailable),
          { mode: 0o600, flag: "wx" });
        await runPilotCommand(["evaluate", directory, unavailable.key]);
        const unavailableReport = evaluateCapture(unavailable, originalForUnavailable);
        expect(unavailableReport.decisionIds.length).toBeGreaterThan(0);
        expect(unavailableReport.evaluations.length).toBeGreaterThan(0);
        expect(unavailableReport.evaluations.every(entry => entry.candidate.originalDigest === null)).toBe(true);
        expect(await readEvidence(join(directory, `${unavailable.key}.report.json`))).toMatchObject({
          historyStatus: "unavailable", coverage: "partial", originalStatus: "unavailable",
          decisionIds: unavailableReport.decisionIds,
        });
      }
    } finally {
      vi.unstubAllEnvs();
      vi.useRealTimers();
      vi.mocked(debugLog).mockReset();
      vi.mocked(updateConversationState).mockImplementation(async (_hotel, _conversation, patch) => {
        currentState = { ...currentState, ...patch };
        return undefined as never;
      });
      await rm(directory, { recursive: true, force: true });
    }
  });
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

describe("Frontera transversal SIN–RDA", () => {
  const matched = { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
  const notModified = { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 };
  const inserted = { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
  const unmatched = { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
  const writeError = new Error("fixture transport error");
  const base = { ...msg("¿Podría quedarme una noche más?"), messageId: "fixture", timestamp: "2026-12-21T13:00:00.000Z" };
  let directory: string;

  function select(message = base) {
    vi.stubEnv("SIN_RDA_CAPTURE", "1");
    vi.stubEnv("SIN_RDA_HOTEL_ID", message.hotelId);
    vi.stubEnv("SIN_RDA_CONVERSATION_ID", message.conversationId);
    return startObservation(message, [], message.timestamp, () => ({
      activeReservationContext: { kind: "reservation", phase: "confirmed", reservationId: "RES-SYNTHETIC" },
    }))!;
  }

  async function readTurn(message = base) {
    const key = hash(JSON.stringify([hash(message.hotelId), hash(message.conversationId), hash(message.messageId), instrument]));
    const file = join(directory, `${key}.capture.json`);
    await vi.waitFor(async () => expect(await stat(file)).toBeDefined());
    return parseCapture(await readEvidence(file));
  }

  function write(patch: Parameters<typeof db.upsertConvState>[2], message = base) {
    return db.upsertConvState(message.hotelId, message.conversationId, patch);
  }

  function writeMarker(reservationId: string, message = base) {
    return write({ activeReservationContext: {
      kind: "reservation", phase: "confirmed", reservationId, updatedAt: message.timestamp,
    } }, message);
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "begaia-write-observation-"));
    vi.stubEnv("SIN_RDA_DIRECTORY", directory);
    vi.stubEnv("LAB_C05_CAPTURE", "0");
    astra.updateOne.mockReset().mockResolvedValue(matched);
    astra.findOne.mockReset().mockResolvedValue(null);
    vi.mocked(getMessagesByConversation).mockReset().mockResolvedValue([]);
    vi.mocked(updateConversationState).mockImplementation(db.upsertConvState);
    vi.clearAllMocks();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });

  it("correlaciona retornos invertidos y separa turnos simultáneos, anidados y ajenos", async () => {
    const turn = select();
    const second = { ...base, messageId: "concurrent" };
    const concurrent = select(second);
    const nested = { ...base, messageId: "nested", conversationId: "nested-conversation" };
    const nestedObserver = select(nested);
    const firstReturn = deferred<typeof matched>();
    const secondReturn = deferred<typeof matched>();
    const started = deferred();
    const afterClose = deferred();
    let late!: Promise<unknown>;
    astra.updateOne.mockReturnValueOnce(firstReturn.promise).mockReturnValueOnce(secondReturn.promise);
    const observed = withTurnObservation(turn, async () => {
      const one = write({ activeReservationContext: { kind: "draft", phase: "collecting", updatedAt: base.timestamp } });
      const two = write({ desiredAction: "create" });
      started.resolve();
      await two;
      await withTurnObservation(nestedObserver, async () => {
        await writeMarker("wrong-object");
        await writeMarker("nested", nested);
      });
      await withoutTurnObservation(() => writeMarker("nested-unobserved"));
      await write({ updatedBy: "admin", lastEventCity: "fixture" });
      late = afterClose.promise.then(() => writeMarker("late"));
      await one;
    });
    await started.promise;
    await writeMarker("external");
    await withTurnObservation(concurrent, () => writeMarker("second-turn"));
    secondReturn.resolve(notModified);
    firstReturn.resolve(matched);
    await observed;
    afterClose.resolve();
    await late;

    const capture = await readTurn();
    const report = evaluateCapture(capture);
    expect(capture.coverage).toBe("partial");
    expect(capture.events.map(event => [event.event, event.operationId])).toEqual([
      ["state-request", capture.events[0].id], ["state-request", capture.events[1].id],
      ["state-result", capture.events[1].id], ["state-result", capture.events[0].id],
    ]);
    expect(report.evaluations.map(entry => entry.writeOutcome)).toEqual(["modified", "matched_without_modification"]);
    expect(report.evaluations[0].candidate).toMatchObject({
      phase: "unknown", application: "applied", operationalTarget: { status: "unknown" },
      before: { activeReservationRef: { status: "unknown" } }, after: { activeReservationRef: { status: "unknown" } },
      requested: { activeReservationRef: { status: "absent" }, activeReservationContext: { status: "known" } },
      grounds: [], conserved: [],
    });
    expect(report.evaluations[1].candidate.requested).not.toHaveProperty("activeReservationRef");
    expect(report.evaluations[1].candidate.requested.conversationFocus).toMatchObject({
      status: "known", value: { action: "create" },
    });
    expect(report.initialTurnState?.activeReservationRef).toBe(hash("RES-SYNTHETIC"));
    expect((await readTurn(second)).events[0].fields.facets).toMatchObject({ activeReservationRef: hash("second-turn") });
    expect((await readTurn(nested)).events[0].fields.facets).toMatchObject({ activeReservationRef: hash("nested") });
    expect(astra.findOne).not.toHaveBeenCalled();
  });

  it("conserva el resultado funcional, el CAS y la incertidumbre tras error o límite de eventos", async () => {
    const observer = select();
    const guard = db.createConversationWriterGuard({
      operationId: "fixture-owner", writerKind: "test", instanceId: "fixture", buildId: "fixture",
      messageId: base.messageId,
    });
    const owner = { hotelId: base.hotelId, conversationId: base.conversationId, guard };
    astra.updateOne.mockResolvedValueOnce(inserted).mockResolvedValueOnce(unmatched).mockRejectedValueOnce(writeError);
    const afterClose = deferred();
    let late!: Promise<unknown>;
    const failure = new Error("handler exception");
    await expect(withTurnObservation(observer, async () => {
      expect(await write({ desiredAction: undefined })).toBe(inserted);
      await expect(runWithConversationOwnership(owner, () => write({ activeFlow: null })))
        .rejects.toThrow("owned conversation state mutation lost ownership CAS");
      await expect(write({ desiredAction: "modify" })).rejects.toBe(writeError);
      for (let i = 0; i < 20; i++) await write({ activeFlow: "reservation" });
      observer.record("decision", "general_create", { purpose: "fixture" });
      await writeMarker("limit");
      await writeMarker("beyond-limit");
      late = afterClose.promise.then(() => writeMarker("after-exception"));
      throw failure;
    })).rejects.toBe(failure);
    afterClose.resolve();
    await late;
    expect(astra.updateOne.mock.calls[1][0]).toMatchObject({ "conversationWriterGuard.token": guard.token });
    expect(astra.updateOne.mock.calls[1][2]).toBeUndefined();
    expect(astra.findOne).toHaveBeenCalledTimes(1);

    const capture = await readTurn();
    const { evaluations } = evaluateCapture(capture);
    expect(capture).toMatchObject({ truncated: true, coverage: "partial" });
    expect(capture.events).toHaveLength(48);
    expect(evaluations.slice(0, 3).map(entry => [entry.writeOutcome, entry.candidate.application])).toEqual([
      ["inserted", "applied"], ["rejected", "unknown"], ["uncertain", "unknown"],
    ]);
    expect(evaluations[0].candidate.requested.desiredAction).toEqual({ status: "absent" });
    expect(evaluations.at(-1)).toMatchObject({ writeOutcome: "unknown", candidate: { application: "unknown" } });

    const [request, result] = capture.events;
    const duplicate = { ...result, id: `${capture.key}.3` };
    const candidateFor = (events: typeof capture.events) => evaluateCapture(parseCapture({ ...capture, events })).evaluations[0];
    expect(candidateFor([request, result, duplicate]).candidate.application).toBe("unknown");
    expect(candidateFor([request]).candidate.application).toBe("unknown");
    expect(candidateFor([request, { ...result, operationId: `${hash("other")}.1` }]).candidate.application).toBe("unknown");
    expect(candidateFor([request, { ...result, fields: { outcome: "inserted", unexpected: true } }]).candidate.application)
      .toBe("unknown");
    expect(candidateFor([request, { ...result, fields: { outcome: "inserted" } }]).candidate.application)
      .toBe("unknown");
    expect(candidateFor([{ ...request, fields: { facets: { conversationFocus: { active: false, subFlow: "create" } } } }])
      .candidate.requested).not.toHaveProperty("conversationFocus");
    expect(evaluateCapture({ ...capture, inputTruncated: true }).originalStatus).toBe("unavailable");
    expect(candidateFor([{ ...request, fields: { facets: {} } }])).toBeUndefined();
    expect(candidateFor([{ ...request, operationId: result.id }])).toBeUndefined();

    const legacy = parseCapture({ ...capture, truncated: false, events: [
      { ...request, point: "persistCreateDraft", fields: { patch: { desiredAction: "create" } } },
      { ...result, point: "persistCreateDraft", fields: { outcome: "modified", modifiedCount: 1 } },
    ] });
    expect(evaluateCapture(legacy).evaluations[0].candidate).toMatchObject({
      phase: "preparation", application: "applied", before: { activeReservationRef: { status: "known" } },
    });
  });

  it("degrada retornos contradictorios de updateOne en runtime y en el CLI", async () => {
    const observer = select();
    const guardianReceipt = { matchedCount: 2, modifiedCount: 2, upsertedCount: 1 };
    astra.updateOne.mockResolvedValueOnce(guardianReceipt);
    await expect(withTurnObservation(observer, () => write({ desiredAction: "create" }))).resolves.toBe(guardianReceipt);
    expect(astra.updateOne).toHaveBeenCalledTimes(1);
    const capture = await readTurn();
    const [request, result] = capture.events;
    expect(result.fields).toEqual({ outcome: "uncertain", ...guardianReceipt });

    const cases = [
      { counts: matched, classification: "modified", declared: "modified", admitted: "modified" },
      { counts: inserted, classification: "inserted", declared: "inserted", admitted: "inserted" },
      { counts: notModified, classification: "matched_without_modification", declared: "matched_without_modification",
        admitted: "matched_without_modification" },
      { counts: unmatched, classification: "rejected", declared: "rejected", admitted: "rejected" },
      { counts: guardianReceipt, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { ...matched, matchedCount: 2 }, classification: "uncertain", declared: "modified", admitted: "uncertain" },
      { counts: { ...matched, modifiedCount: 2 }, classification: "uncertain", declared: "modified", admitted: "uncertain" },
      { counts: { ...inserted, upsertedCount: 2 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { ...matched, matchedCount: 0 }, classification: "uncertain", declared: "rejected", admitted: "uncertain" },
      { counts: { ...inserted, modifiedCount: 1 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { ...inserted, matchedCount: 1 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { ...inserted, modifiedCount: -1 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { ...inserted, matchedCount: 0.5 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { matchedCount: 1, modifiedCount: 1 }, classification: "uncertain", declared: "modified", admitted: "uncertain" },
      { counts: { matchedCount: 0, upsertedCount: 1 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { modifiedCount: 0, upsertedCount: 1 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { upsertedCount: 1 }, classification: "uncertain", declared: "inserted", admitted: "uncertain" },
      { counts: { matchedCount: 0, upsertedCount: 0 }, classification: "uncertain", declared: "rejected", admitted: "uncertain" },
      { counts: matched, classification: "modified", declared: "inserted", admitted: "uncertain" },
      { counts: matched, classification: "modified", declared: "uncertain", admitted: "uncertain" },
    ];
    const evaluateEvents = (events: typeof capture.events) =>
      evaluateCapture(parseCapture({ ...capture, events })).evaluations[0];
    for (const { counts, classification, declared, admitted } of cases) {
      const fields = { ...counts, outcome: declared };
      expect(classifyUpdateOneCounts(counts), JSON.stringify(fields)).toBe(classification);
      const evaluation = evaluateEvents([request, { ...result, fields }]);
      const applied = admitted === "inserted" || admitted === "modified";
      expect(evaluation, JSON.stringify(fields)).toMatchObject({
        resultId: result.id, writeOutcome: admitted, candidate: { application: applied ? "applied" : "unknown" },
      });
      expect(evaluation.evidence.some(entry => entry.kind === "transition" && entry.stage === "application")).toBe(applied);
    }

    const validResult = { ...result, fields: { ...inserted, outcome: "inserted" } };
    for (const events of [[request], [request, validResult, { ...validResult, id: `${capture.key}.3` }]]) {
      expect(evaluateEvents(events)).toMatchObject({ writeOutcome: "unknown", candidate: { application: "unknown" } });
    }
  });

  it("conserva los argumentos y resultados bajo ownership en los cuatro modos del observador", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(base.timestamp));
    const guard = db.createConversationWriterGuard({
      operationId: "parity-owner", writerKind: "test", instanceId: "fixture", buildId: "fixture",
    });
    const owner = { hotelId: base.hotelId, conversationId: base.conversationId, guard };
    const run = async (mode: "off" | "on" | "capture-error" | "publication-error") => {
      vi.setSystemTime(new Date(base.timestamp));
      const message = { ...base, messageId: mode };
      vi.stubEnv("SIN_RDA_DIRECTORY", mode === "publication-error" ? join(directory, "missing") : directory);
      const observer = mode === "off" ? undefined : select(message);
      if (observer && mode === "capture-error") {
        vi.spyOn(observer, "recordWriteRequest").mockImplementation(() => { throw new Error("fixture capture failure"); });
      }
      astra.updateOne.mockReset().mockResolvedValueOnce(matched).mockResolvedValueOnce(unmatched)
        .mockRejectedValueOnce(writeError);
      astra.findOne.mockClear();
      const result = await runWithConversationOwnership(owner, () => withTurnObservation(observer, async () => {
        const accepted = await write({ desiredAction: "create" }, message);
        const errors = [];
        for (const action of ["modify", "cancel"] as const) {
          try { await write({ desiredAction: action }, message); }
          catch (error) { errors.push(error); }
        }
        return { accepted, errors };
      }));
      const outcome = {
        writes: astra.updateOne.mock.calls,
        reads: astra.findOne.mock.calls,
        result: { accepted: result.accepted, errors: result.errors.map(error => (error as Error).message) },
      };
      expect(result.accepted).toBe(matched);
      expect(result.errors[1]).toBe(writeError);
      if (mode === "on" || mode === "capture-error") await readTurn(message);
      return outcome;
    };
    const baseline = await run("off");
    expect(baseline.writes).toHaveLength(3);
    expect(baseline.writes.every(([filter, , options]) => options === undefined &&
      filter["conversationWriterGuard.token"] === guard.token)).toBe(true);
    expect(baseline.reads).toHaveLength(1);
    expect(await run("on")).toEqual(baseline);
    expect(await run("capture-error")).toEqual(baseline);
    expect(await run("publication-error")).toEqual(baseline);
  });

  it("una escritura administrativa no publica captura", async () => {
    const observer = select();
    const publish = vi.spyOn(globalThis, "setImmediate");
    expect(await withTurnObservation(observer, () => write({ updatedBy: "system", lastEventCity: "fixture" }))).toBe(matched);
    expect(publish).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([]);
  });

  it("conserva la inicialización CAS y registra una sola pareja por snapshot genérico", async () => {
    const run = async (messageId: string, content: string) => {
      currentState = null;
      const message = { ...base, messageId, content };
      select(message);
      await handleIncomingMessage(message, { mode: "automatic", sendReply: async () => {} });
      return readTurn(message);
    };
    const create = await run("specialized-cas",
      "Hola, quiero hacer una reserva para el 19 de noviembre de 2027 hasta el 22 de noviembre de 2027, una doble para dos personas a nombre de María López");
    const specialized = create.events.filter(event => event.point === "initializeCreateDraftIfLatest");
    expect(specialized.map(event => event.event)).toEqual(["state-request", "state-result"]);
    expect(specialized[1]).toMatchObject({ operationId: specialized[0].id, fields: { outcome: "modified" } });
    expect(evaluateCapture(create).evaluations.find(entry => entry.requestId === specialized[0].id)?.candidate.phase)
      .toBe("preparation");

    vi.clearAllMocks();
    const snapshot = await run("snapshot", "Quiero reservar una doble con entrada el 26 de diciembre de 2026");
    const writes = vi.mocked(updateConversationState).mock.calls.filter(call => call[3] === "persistCreateDraftSnapshot");
    const requests = snapshot.events.filter(event => event.fields.label === "persistCreateDraftSnapshot");
    expect(writes).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].point).toBe("upsertConvState");
    expect(snapshot.events.filter(event => event.event === "state-result" && event.operationId === requests[0].id))
      .toHaveLength(1);
  });

  it.each(["normal", "reject", "timeout"] as const)("delimita Graph ante %s con paridad funcional", async outcome => {
    const seed = () => {
      const reservationSlots = { guestName: "Huésped Sintético", roomType: "double", checkIn: "2026-12-26",
        checkOut: "2026-12-28", numGuests: "2" };
      return {
        reservationSlots, activeFlow: null, salesStage: "close", conversationStage: "reservation_confirmed",
        lastCategory: outcome === "normal" ? "reservation" : "retrieval_based", activeReservationContext: { kind: "reservation", phase: "confirmed",
          reservationId: "RES-SYNTHETIC", updatedAt: base.timestamp },
        lastReservation: { ...reservationSlots, reservationId: "RES-SYNTHETIC", status: "created",
          createdAt: base.timestamp, channel: "web" },
      };
    };

    const run = async (enabled: boolean, suffix: string, failure?: "record" | "scope") => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(new Date(base.timestamp));
      vi.clearAllMocks();
      const timer = vi.spyOn(globalThis, "setTimeout");
      const clearTimer = vi.spyOn(globalThis, "clearTimeout");
      const message = { ...base, messageId: `graph-${outcome}-${suffix}` };
      select(message);
      vi.stubEnv("SIN_RDA_CAPTURE", enabled ? "1" : "0");
      currentState = seed();
      const entered = deferred();
      const invok = deferred();
      const late = deferred();
      const lateStarted = deferred();
      const afterHandler = deferred();
      const fallbackStarted = deferred();
      const finishFallback = deferred<typeof matched>();
      astra.updateOne.mockImplementation(async (_filter, update) => {
        if (update.$set.activeFlow === "reservation") {
          fallbackStarted.resolve();
          return finishFallback.promise;
        }
        return matched;
      });
      const finishBeforeTimeoutWrite = deferred<typeof matched>();
      let priorReturn: Promise<unknown> | undefined;
      let detached: Promise<unknown> | undefined;
      const restore = vi.spyOn(TurnObservation.prototype, "recordWriteRequest");
      if (failure === "record") restore.mockImplementation(() => { throw new Error("fixture observer"); });
      const originalRun = AsyncLocalStorage.prototype.run;
      const runScope = vi.spyOn(AsyncLocalStorage.prototype, "run");
      if (failure === "scope") {
        let experimentalScopes = 0;
        runScope.mockImplementation(function (this: AsyncLocalStorage<unknown>, store, callback, ...args) {
          if (store && typeof store === "object" && "observer" in store && ++experimentalScopes === 2) {
            throw new Error("fixture child context");
          }
          return originalRun.call(this, store, callback, ...args);
        });
      }
      const graph = vi.mocked(agentGraph.invoke);
      const graphFailure = new Error("fixture graph rejection");
      graph.mockImplementationOnce(async () => {
        if (outcome === "timeout") {
          astra.updateOne.mockReturnValueOnce(finishBeforeTimeoutWrite.promise);
          priorReturn = writeMarker("graph-before-timeout", message);
        }
        detached = late.promise.then(async () => {
          const result = await writeMarker("graph-after-wait", message);
          lateStarted.resolve();
          await afterHandler.promise;
          return { result, afterClose: await writeMarker("graph-after-handler", message) };
        });
        entered.resolve();
        await invok.promise;
        if (outcome === "reject") throw graphFailure;
        await writeMarker("graph-normal", message);
        return { messages: [{ role: "assistant", content: "Contenido genérico del grafo." }] as never,
          category: "retrieval_based" };
      });
      const sends = vi.fn(async () => {});
      const handler = handleIncomingMessage(message, { mode: "automatic", sendReply: sends });
      await vi.advanceTimersByTimeAsync(0);
      expect(graph).toHaveBeenCalledTimes(1);
      await entered.promise;
      if (outcome === "timeout") await vi.advanceTimersByTimeAsync(400000);
      else {
        invok.resolve();
        await vi.advanceTimersByTimeAsync(0);
      }
      await fallbackStarted.promise;
      const external = await writeMarker("external", message);
      late.resolve();
      await lateStarted.promise;
      finishBeforeTimeoutWrite.resolve(matched);
      const prior = await priorReturn;
      finishFallback.resolve(matched);
      await handler;
      afterHandler.resolve();
      const detachedResult = await detached;
      // Let the detached Graph itself settle after exercising both late writes.
      if (outcome === "timeout") {
        invok.resolve();
        await graph.mock.results[0].value;
      }
      const observed = {
        graph: graph.mock.calls, writes: astra.updateOne.mock.calls,
        reply: sends.mock.calls, timer: timer.mock.calls.map(([, delay]) => delay),
        graphTimerCleared: clearTimer.mock.calls.some(([handle]) =>
          timer.mock.results[timer.mock.calls.findIndex(([, delay]) => delay === 400000)]?.value === handle),
        errors: vi.mocked(debugLog).mock.calls.filter(([label]) => label === "[bodyLLM] agentGraph error")
          .map(([, error]) => (error as Error).message),
        external, prior, detachedResult,
      };
      timer.mockRestore();
      clearTimer.mockRestore();
      restore.mockRestore();
      runScope.mockRestore();
      vi.useRealTimers();
      return { message, observed };
    };

    const baseline = await run(false, "off");
    const enabled = await run(true, "on");
    expect(enabled.observed).toEqual(baseline.observed);
    expect(enabled.observed.timer.filter(delay => delay === 400000)).toHaveLength(1);
    expect(enabled.observed.graphTimerCleared).toBe(true);
    const capture = await readTurn(enabled.message);
    const report = evaluateCapture(capture);
    expect(capture.coverage).toBe("partial");
    expect(capture.events.filter(event => event.event === "decision")).toEqual([]);
    expect(report.evaluations.map(entry => entry.candidate.requested.activeReservationRef)).not.toContainEqual({
      status: "known", value: hash("graph-after-wait"),
    });
    const requestMarkers = capture.events.filter(event => event.event === "state-request").map(event => {
      const facets = event.fields.facets as { activeFlow?: string; activeReservationRef?: string | null };
      return facets.activeReservationRef ?? facets.activeFlow;
    });
    expect(requestMarkers).not.toContain(hash("external"));
    expect(requestMarkers).not.toContain(hash("graph-after-handler"));
    if (outcome === "normal") {
      expect(requestMarkers).toEqual([hash("graph-normal"), "reservation"]);
      expect(report.evaluations[1].candidate.requested.activeReservationRef).toEqual({ status: "absent" });
      expect(enabled.observed.reply.flat().join(" ")).toMatch(/sigo con tu reserva/i);
      const failed = await run(true, "failed", "record");
      expect(failed.observed).toEqual(baseline.observed);
      expect(await readTurn(failed.message)).toMatchObject({ coverage: "partial", truncated: true });
      const failedScope = await run(true, "failed-scope", "scope");
      expect(failedScope.observed).toEqual(baseline.observed);
      expect(evaluateCapture(await readTurn(failedScope.message)).evaluations.map(entry => entry.candidate.requested.activeFlow))
        .toEqual([{ status: "known", value: "reservation" }]);
    }
    expect(requestMarkers).toContain("reservation");
    if (outcome === "reject") {
      expect(requestMarkers).toEqual(["reservation"]);
      expect(enabled.observed.errors).toContain("fixture graph rejection");
    }
    if (outcome === "timeout") {
      expect(enabled.observed.errors).toContain("[agentGraph.invoke] timeout 400000ms");
      expect(requestMarkers).toContain(hash("graph-before-timeout"));
      expect(requestMarkers).not.toContain(hash("graph-normal"));
      expect(report.evaluations.find(entry => entry.candidate.requested.activeReservationRef?.status === "known" &&
        entry.candidate.requested.activeReservationRef.value === hash("graph-before-timeout"))?.candidate.application).toBe("unknown");
    }
  });
});
