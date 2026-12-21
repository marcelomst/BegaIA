import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { debugLog } from "@/lib/utils/debugLog";
import { askAvailability } from "@/lib/agents/reservations";
import { updateConversationState } from "@/lib/agents/stateUpdaterAgent";
import { saveChannelMessageToAstra } from "@/lib/db/messages";
import { hash, sinInstrumentSha256, startObservation } from "@/lib/experimental/sinRda/capture";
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
vi.mock("@/lib/db/convState", () => ({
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
import { confirmAndCreate } from "@/lib/agents/reservations";
import { getMessagesByConversation } from "@/lib/db/messages";
import { getGuest } from "@/lib/db/guests";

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
      vi.mocked(updateConversationState).mockImplementation(async (_hotel, _conversation, patch) => {
        currentState = { ...currentState, ...patch };
        return { matchedCount: 1, modifiedCount: 1 } as never;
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
      return { writes, saved, reply: sends.mock.calls, actions: vi.mocked(askAvailability).mock.calls,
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
