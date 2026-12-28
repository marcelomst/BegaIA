
// Path: /root/begasist/lib/handlers/messageHandler.ts
import {
  identifyLateralQuestion,
  type LateralQuestion,
  decideCreateLateral,
  isPureCreateLateral,
  type CreateLateralCorrelation,
  type CreateLateralDecision,
  type CreateLateralSignals,
} from "@/lib/handlers/pipeline/createLateralDecision";
import { consumeLateral, renderLateral, type LateralContext, type LateralTrace } from "@/lib/kb/createLateralFactualAssessment";
import type { ChannelMessage, ChannelMode } from "@/types/channel";
import type { Reservation } from "@/lib/mcp/types";
import { incAutosend } from "@/lib/telemetry/metrics";
import {
  getMessageById,
  getMessagesByConversation,
  type MessageDoc,
  saveChannelMessageToAstra,
  updateMessageInAstra,
} from "@/lib/db/messages";
import { agentGraph } from "@/lib/agents";
import { decideSupervisorStatus } from "@/lib/agents/supervisorAgent";
import { decideRiskLevel, applyRiskPolicyToSupervisorDecision } from "@/lib/pipeline/riskPolicy";
import { buildPendingNotice } from "@/lib/agents/outputFormatterAgent";
import { updateConversationState } from "@/lib/agents/stateUpdaterAgent";
import { HumanMessage, SystemMessage, AIMessage } from "@langchain/core/messages";
import { channelMemory } from "@/lib/services/channelMemory";
import { getOrCreateConversation, appendConversationReplyTrace } from "@/lib/db/conversations";
import { getGuest, createGuest, updateGuest } from "@/lib/db/guests";
import {
  activatePendingCancellationAuthorization,
  consumePendingCancellationAuthorization,
  getConvState,
  initializeCreateDraftIfLatest,
  isCancellationProviderExecutionEnabled,
  preparePendingCancellationAuthorization,
  revokePendingCancellationAuthorizationIfCurrent,
  suspendPendingCancellationAuthorization,
  updateLastProposalTextIfCurrent,
  finalizeDeterministicCreateProposalIfCurrent,
  CONVSTATE_VERSION,
  resolveGuestState,
} from "@/lib/db/convState";
import type {
  ReservationSlots as DbReservationSlots,
  LastReservation,
  LastPresentedReservations,
  ConversationFlowState,
  ActiveReservationContext,
  SelectedReservationTarget,
  ModifyState,
  ConversationFocus,
  PendingCancellation,
  PendingCancellationAuthorization,
  CreateDraftRevision,
  DeterministicCreateProposalIdentity,
} from "@/lib/db/convState";
import crypto from "crypto";
import { canonicalizeRoomType } from "@/lib/schemas/reservation";

// === NEW: Structured Prompt (enriquecedor + fallback) ===
import { ChatOpenAI } from "@langchain/openai";
import { applyLlmRetryPolicy } from "@/lib/llm/retryPolicy";
import { getHotelConfig } from "@/lib/config/hotelConfig.server";
import {
  buildAssistantAcknowledgementReply,
  buildAssistantGreetingNamePrompt,
} from "@/lib/config/assistantBranding";

// Playbooks de sistema
import {
  buildSystemInstruction,
  choosePlaybookKey,
  type ConversationState,
} from "@/lib/agents/systemInstructions";

// Auditoría (preLLM / postLLM)
import { preLLMInterpret } from "@/lib/audit/preLLM";
import { verdict as auditVerdict } from "@/lib/audit/compare";
import { intentConfidenceByRules, slotsConfidenceByRules } from "@/lib/audit/confidence";
import type { Interpretation, SlotMap } from "@/types/audit";
import { extractSlotsFromText, extractGuests, isSafeGuestName, isMetalinguisticHolderCandidate, extractDateRangeFromText, localizeRoomType, pickNearbyPromptKey, looksNearbyPoints, wantsNearbyImages, looksLikeName, normalizeNameCase, maxGuestsFor, ddmmyyyyToISO, chronoExtractDateRange, buildReservationMissingQuestion, formatGuestCountLabel } from "@/lib/agents/helpers";
import { debugLog, sanitizeForLogging } from "@/lib/utils/debugLog";
import {
  claimGuestTurnLifecycle, observeGraphInvocation, startObservation, withoutTurnObservation, withTurnObservation, type TurnObservation,
} from "@/lib/experimental/sinRda/capture";
import type { RichPayload } from "@/types/richPayload";
import { retrievalBased } from "@/lib/agents/retrieval_based";
import { getConversationalDisplayName } from "@/lib/utils/conversationalDisplayName";
// askAvailability moved to pipeline/availability via runAvailabilityCheck
import {
  runAvailabilityCheck,
  isoToDDMMYYYY,
  getProposedAvailabilityRange,
  detectDateSideFromText,
  getLastUserDatesFromHistory,
  buildAskMissingDate,
  buildAskNewDates,
  buildAskGuests,
  buildAskGuestName,
  chooseRoomTypeForGuests,
  isAskAvailabilityStatusQuery,
  askedToVerifyAvailability,
  isPureConfirm,
  extractDateRangeFromTextLight,
  normalizeReservationIntent,
  detectLateCheckoutQuestion,
  detectEarlyCheckinQuestion,
  detectCheckinOrCheckoutTimeQuestion,
  buildLateCheckoutResponse,
  buildEarlyCheckinResponse,
  isPureAffirmative,
  askedToConfirmCheckTime,
  type AvailabilityCheckResult,
} from "./pipeline/availability";
import { runStableIntentsGuard } from "./pipeline/stableIntentsGuard";
import { isConfirmableReservationState } from "./pipeline/reservationState";
import { answerWithKnowledge } from "@/lib/agents/knowledgeBaseAgent";
import {
  hasCreateQuoteConfirmationContext as hasCreateQuoteConfirmationContextSignal,
  isBareAffirmativeForQuotedCreate,
} from "@/lib/agents/confirmationGovernance";
import { RE_BILLING } from "@/lib/agents/classify/keywords";
import { resolveKbFastpathPrecedence } from "@/lib/kb/kbPrecedencePolicy";
import { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";

// ================================
// --- Mini mejoras: normalización y métricas de teléfonos WhatsApp ---
const waPhoneMetrics = { invalidAttempts: 0, accepted: 0 };
export function getWaPhoneMetrics() { return { ...waPhoneMetrics }; }
export function resetWaPhoneMetrics() { waPhoneMetrics.invalidAttempts = 0; waPhoneMetrics.accepted = 0; }
const STRICT_WA_NUMERIC = process.env.WHATSAPP_STRICT_NUMERIC === '1';
function normalizeWA(raw: string): { normalized?: string; reason?: string } {
  if (!raw) return { reason: 'empty' };
  const plus = raw.trim().startsWith('+');
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (/[A-Za-z]/.test(cleaned)) {
    if (STRICT_WA_NUMERIC) { waPhoneMetrics.invalidAttempts++; return { reason: 'alpha_present' }; }
  }
  const digits = cleaned.replace(/[^0-9]/g, '');
  if (digits.length < 7) { waPhoneMetrics.invalidAttempts++; return { reason: 'too_short' }; }
  waPhoneMetrics.accepted++;
  return { normalized: (plus ? '+' : '') + digits };
}

function isPastReservationCheckInISO(iso?: string) {
  if (!iso) return false;
  const inDate = new Date(iso);
  if (Number.isNaN(inDate.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return inDate.getTime() < today.getTime();
}

function isPastReservationDateISO(iso?: string) {
  if (!iso) return false;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date.getTime() < today.getTime();
}

function askedToConfirmReservation(lcHistory: (HumanMessage | AIMessage)[]): boolean {
  const lastAi = [...lcHistory].reverse().find((m) => m instanceof AIMessage) as AIMessage | undefined;
  const lastText = String(lastAi?.content || "").toLowerCase();
  return /confirm[aá]s la reserva|respond[eé]\s+[“"]?confirmar[”"]?|do you confirm the booking|confirma a reserva/.test(lastText);
}

function isVerifyAvailabilityPrompt(text: string): boolean {
  return /anot[eé] nuevas fechas: .*¿dese[aá]s que verifique disponibilidad|anotei as novas datas: .*deseja que eu verifique a disponibilidade|noted the new dates: .*do you want me to check availability/i.test(
    String(text || "")
  );
}

function buildPastReservationCheckInPrompt(lang: string, iso?: string) {
  const ciTxt = iso ? (isoToDDMMYYYY(iso) || iso) : "";
  if (lang === "pt") return `A data de check-in ${ciTxt} já passou. Qual seria a nova data de check-in? (dd/mm/aaaa)`;
  if (lang !== "es") return `The check-in date ${ciTxt} is in the past. What would be the new check-in date? (dd/mm/yyyy)`;
  return `La fecha de check-in ${ciTxt} ya pasó. ¿Cuál sería la nueva fecha de check-in? (dd/mm/aaaa)`;
}

const SAFE_CREATE_TEMPORAL_LEAD_NAME_CONNECTORS = new Set([
  "da",
  "das",
  "de",
  "del",
  "di",
  "do",
  "dos",
  "la",
  "las",
  "los",
  "van",
  "von",
]);

const SAFE_CREATE_TEMPORAL_LEAD_NAME_BLOCK_RE =
  /\b(piscina|climatizad[oa]s?|desayun[oa]s?|spa|jacuzzi|hidromasaje|wifi|wi[-\s]?fi|parking|garage|garaje|cochera|estacionamiento|mascotas?|pet(?:s)?|aire|acondicionado|balc[oó]n|terraza|patio|vista|mar|jard[ií]n|parrilla|asador)\b/iu;

function isSafeCreateTemporalLeadGuestNameCandidate(candidate: string): boolean {
  const trimmed = String(candidate || "").trim().replace(/\s{2,}/g, " ");
  if (!trimmed || !looksLikeName(trimmed) || !isSafeGuestName(trimmed)) return false;
  if (/[0-9]/.test(trimmed)) return false;
  const normalized = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  if (/^para\s+\d{1,2}\b/.test(normalized)) return false;
  if (/\b\d{1,2}\s*(personas|huespedes|hospedes|guests|pessoas)\b/.test(normalized)) return false;
  if (SAFE_CREATE_TEMPORAL_LEAD_NAME_BLOCK_RE.test(trimmed)) return false;

  const tokens = trimmed.split(/\s+/);
  let significantTokens = 0;
  for (const token of tokens) {
    const clean = token.replace(/^[.'’-]+|[.'’-]+$/g, "");
    if (!clean) return false;
    const lower = clean.toLowerCase();
    if (SAFE_CREATE_TEMPORAL_LEAD_NAME_CONNECTORS.has(lower)) continue;
    significantTokens += 1;
    if (!/^\p{Lu}/u.test(clean)) return false;
  }
  return significantTokens >= 2;
}

function extractSafeCreateTemporalLeadGuestName(text: string): string | undefined {
  const match = String(text || "").match(
    /^\s*([\p{L}][\p{L}'’. -]{1,58}?)\s*,\s*(?:check\s*-?in|check\s*-?out|ingreso|entrada|arribo|arrival|salida|egreso|retirada|departure)\b/iu
  );
  const candidate = match?.[1]
    ?.trim()
    .replace(/\s{2,}/g, " ");
  if (!candidate || !isSafeCreateTemporalLeadGuestNameCandidate(candidate)) return undefined;
  return normalizeNameCase(candidate);
}

const INLINE_CONVERSATIONAL_ACTOR_RESERVATION_CUE_RE =
  /\b(a\s+nombre\s+de|em\s+nome\s+de|under\s+the\s+name\s+of|quiero|quisiera|quero|gostaria|reservar|reserva|book|booking|reserve|check\s*-?in|check\s*-?out|checkin|checkout)\b/iu;

function isSafeConversationalActorName(candidate: string): boolean {
  const trimmed = String(candidate || "").trim();
  if (!trimmed || !looksLikeName(trimmed)) return false;
  if (/[0-9?!,:;@/\\]/.test(trimmed)) return false;
  if (INLINE_CONVERSATIONAL_ACTOR_RESERVATION_CUE_RE.test(trimmed)) return false;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length < 1 || tokens.length > 3) return false;
  return tokens.every((token) => /^[\p{L}][\p{L}'’. -]*\.?$/u.test(token));
}

function sanitizeInlineConversationalActorCandidate(candidate: string): string | undefined {
  let trimmed = String(candidate || "")
    .trim()
    .replace(/[,;:!?]+$/g, "")
    .replace(/\s{2,}/g, " ");
  if (!/(^|\s)\p{L}\.$/u.test(trimmed)) trimmed = trimmed.replace(/\.+$/g, "");
  if (!isSafeConversationalActorName(trimmed)) return undefined;
  return normalizeNameCase(trimmed);
}

function extractInlineConversationalActorFromTail(tail: string): string | undefined {
  let candidate = String(tail || "").trim();
  if (!candidate) return undefined;

  candidate = candidate.replace(
    /\s*,\s*(?=(?:quiero|quisiera|quero|gostaria|i\s+would\s+like|i'd\s+like|i\s+want|book|booking|reserve|reservar|reserva|check\s*-?in|check\s*-?out|a\s+nombre\s+de|em\s+nome\s+de|under\s+the\s+name\s+of)\b).*$/iu,
    "",
  ).trim();
  candidate = candidate.replace(
    /\s+(?=(?:quiero|quisiera|quero|gostaria|i\s+would\s+like|i'd\s+like|i\s+want|book|booking|reserve|reservar|reserva|check\s*-?in|check\s*-?out|a\s+nombre\s+de|em\s+nome\s+de|under\s+the\s+name\s+of)\b).*$/iu,
    "",
  ).trim();

  return sanitizeInlineConversationalActorCandidate(candidate);
}

export function extractExplicitConversationalActorName(text: string): string | undefined {
  const rawText = String(text || "").trim();
  if (!rawText) return undefined;
  const normalizedText = rawText.replace(/\s+/g, " ").trim();

  const patterns = [
    /^(?:\s*(?:hola|buenas|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches)[,!\s-]*)?(?:soy|me\s+llamo|mi\s+nombre\s+es|ac[aá]|te\s+escribe)\s+(.+)$/iu,
    /^(?:\s*(?:ol[aá]|oi)[,!\s-]*)?(?:sou|me\s+chamo|meu\s+nome\s+[ée]|aqui\s+[ée]|quem\s+fala\s+[ée])\s+(.+)$/iu,
    /^(?:\s*(?:hi|hello|hey)[,!\s-]*)?(?:i\s+am|i['’]m|my\s+name\s+is|this\s+is)\s+(.+)$/iu,
  ];

  const tryExtractFromStart = (candidateText: string): string | undefined => {
    for (const pattern of patterns) {
      const match = candidateText.match(pattern);
      const candidate = extractInlineConversationalActorFromTail(match?.[1] || "");
      if (candidate) return candidate;
    }
    return undefined;
  };

  const directCandidate = tryExtractFromStart(normalizedText);
  if (directCandidate) return directCandidate;

  const introMatcher =
    /\b(?:hola|buenas|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches|soy|me\s+llamo|mi\s+nombre\s+es|ac[aá]|te\s+escribe|ol[aá]|oi|sou|me\s+chamo|meu\s+nome\s+[ée]|aqui\s+[ée]|quem\s+fala\s+[ée]|hi|hello|hey|i\s+am|i['’]m|my\s+name\s+is|this\s+is)\b/giu;
  const seenOffsets = new Set<number>();
  for (const match of normalizedText.matchAll(introMatcher)) {
    const offset = match.index ?? -1;
    if (offset < 0 || seenOffsets.has(offset)) continue;
    seenOffsets.add(offset);
    const candidate = tryExtractFromStart(normalizedText.slice(offset));
    if (candidate) return candidate;
  }

  const hereMatch = normalizedText.match(/^(?:\s*(?:hi|hello|hey)[,!\s-]*)?([\p{L}][\p{L}'’. -]{1,58}?)\s+here\b/iu);
  const hereCandidate = sanitizeInlineConversationalActorCandidate(hereMatch?.[1] || "");
  if (hereCandidate) return hereCandidate;

  return undefined;
}

export function extractExplicitGuestIdentityCorrection(text: string): string | undefined {
  const normalizedText = String(text || "").replace(/\s+/g, " ").trim();
  if (!normalizedText) return undefined;

  // A correction must explicitly refer to the speaker's identity, never a booking holder.
  if (/\b(?:reservar|reserva|disponibilidad|habitaci[oó]n|titular)\b/iu.test(normalizedText)) return undefined;

  const patterns = [
    /\bmi\s+nombre\s+no\s+es\s+[^,.;!?]{1,60}\s*,\s*(?:es|soy|me\s+llamo)\s+(.+)$/iu,
    /^(?:me\s+equivoqu[eé](?:\s+en(?:\s+(?:el|mi))?\s+nombre)?|quiero\s+corregir\s+mi\s+nombre|el\s+nombre\s+est[aá]\s+mal)\s*[,;:.-]*\s*(?:mi\s+nombre\s+es|soy|me\s+llamo|es)\s+(.+)$/iu,
    /^perd[oó]n\s*,?\s*(?:mi\s+nombre\s+es|soy|me\s+llamo)\s+(.+)$/iu,
    /^me\s+llamo\s+(.+?)\s*,\s*no\s+[^,]+$/iu,
  ];

  for (const pattern of patterns) {
    const candidate = sanitizeInlineConversationalActorCandidate(normalizedText.match(pattern)?.[1] || "");
    if (candidate) return candidate;
  }
  return undefined;
}

async function applyExplicitConversationalActorToGuest(
  msg: Pick<ChannelMessage, "hotelId" | "guestId" | "channel" | "content">,
  guest: any,
  guestId: string,
  now: string,
): Promise<any> {
  const explicitConversationalActor =
    extractExplicitGuestIdentityCorrection(String(msg.content || "")) ||
    extractExplicitConversationalActorName(String(msg.content || ""));
  const debugEmailActorCapture = process.env.DEBUG_EMAIL_ACTOR_CAPTURE === "1" && msg.channel === "email";
  if (!explicitConversationalActor) {
    if (debugEmailActorCapture) {
      console.info("[EMAIL_ACTOR_CAPTURE]", {
        stage: "messageHandler_actor_capture",
        phase: "actor_not_found",
        hotelId: msg.hotelId,
        guestId: msg.guestId || guestId,
        channel: msg.channel,
        textPreview: String(msg.content || "").slice(0, 240),
        extractedActorName: null,
        updateGuestCalled: false,
        updateGuestResult_or_error: null,
      });
    }
    return guest;
  }

  const currentGuestName = String(guest?.name || "").trim();
  const currentGuestFirstName = String(guest?.firstName || "").trim();
  const nextGuestFirstName = explicitConversationalActor.split(/\s+/)[0] || explicitConversationalActor;
  const targetGuestId = String(guest?.guestId || guestId || "").trim();
  if (currentGuestName === explicitConversationalActor && currentGuestFirstName === nextGuestFirstName) {
    if (debugEmailActorCapture) {
      console.info("[EMAIL_ACTOR_CAPTURE]", {
        stage: "messageHandler_actor_capture",
        phase: "already_persisted",
        hotelId: msg.hotelId,
        guestId: targetGuestId || msg.guestId || guestId,
        channel: msg.channel,
        textPreview: String(msg.content || "").slice(0, 240),
        extractedActorName: explicitConversationalActor,
        updateGuestCalled: false,
        updateGuestResult_or_error: "already_persisted",
      });
    }
    return guest;
  }

  const updateGuestPatch = {
    name: explicitConversationalActor,
    firstName: nextGuestFirstName,
    updatedAt: now,
  };
  if (debugEmailActorCapture) {
    console.info("[EMAIL_ACTOR_CAPTURE]", {
      stage: "messageHandler_actor_capture",
      phase: "before_update",
      hotelId: msg.hotelId,
      guestId: targetGuestId || msg.guestId || guestId,
      channel: msg.channel,
      textPreview: String(msg.content || "").slice(0, 240),
      extractedActorName: explicitConversationalActor,
      updateGuestCalled: true,
      updateGuestPatch,
      updateGuestResult_or_error: null,
    });
  }
  try {
    await updateGuest(msg.hotelId, targetGuestId || guestId, updateGuestPatch);
  } catch (error) {
    if (debugEmailActorCapture) {
      console.error("[EMAIL_ACTOR_CAPTURE]", {
        stage: "messageHandler_actor_capture",
        phase: "update_error",
        hotelId: msg.hotelId,
        guestId: targetGuestId || msg.guestId || guestId,
        channel: msg.channel,
        textPreview: String(msg.content || "").slice(0, 240),
        extractedActorName: explicitConversationalActor,
        updateGuestCalled: true,
        updateGuestPatch,
        updateGuestResult_or_error: error instanceof Error ? error.message : String(error),
      });
    }
    throw error;
  }
  if (debugEmailActorCapture) {
    console.info("[EMAIL_ACTOR_CAPTURE]", {
      stage: "messageHandler_actor_capture",
      phase: "after_update",
      hotelId: msg.hotelId,
      guestId: targetGuestId || msg.guestId || guestId,
      channel: msg.channel,
      textPreview: String(msg.content || "").slice(0, 240),
      extractedActorName: explicitConversationalActor,
      updateGuestCalled: true,
      updateGuestPatch,
      updateGuestResult_or_error: "success",
    });
  }
  return {
    ...(guest || {}),
    name: explicitConversationalActor,
    firstName: nextGuestFirstName,
    updatedAt: now,
  };
}

function buildAvailabilityGuestContext(pre: PreLLMResult, rawTurnText: string) {
  const explicitConversationalActor = extractExplicitConversationalActorName(rawTurnText);
  const guest = pre.guest || {};
  if (!explicitConversationalActor) return guest;

  const nextGuestFirstName = explicitConversationalActor.split(/\s+/)[0] || explicitConversationalActor;
  const currentGuestName = String(guest.name || "").trim();
  const currentGuestFirstName = String(guest.firstName || "").trim();
  if (currentGuestName === explicitConversationalActor && currentGuestFirstName === nextGuestFirstName) {
    return guest;
  }

  return {
    ...guest,
    name: explicitConversationalActor,
    firstName: nextGuestFirstName,
  };
}

function isCreateWordDatesTraceCandidate(text: string): boolean {
  const raw = String(text || "");
  return (
    /\b(reserv|reserva|reservar|book)\b/i.test(raw) &&
    (
      /\b\d{1,2}\s+(?:al|hasta(?:\s+el)?|a|até|ate)\s+(?:el\s+|o\s+)?\d{1,2}\s+de\s+[a-záéíóúñ]+/i.test(raw) ||
      /\bfrom\s+[a-z]+\s+\d{1,2}(?:st|nd|rd|th)?\s+(?:to|until)\s+[a-z]+\s+\d{1,2}(?:st|nd|rd|th)?/i.test(raw) ||
      /\bfrom\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+(?:to|until)\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+of\s+[a-z]+/i.test(raw)
    )
  );
}

function traceCreateWordDates(step: string, payload: Record<string, unknown>) {
  if (process.env.CREATE_WORD_DATES_TRACE !== "1" && payload.force !== true) return;
  try {
    console.log("CREATE_WORD_DATES_TRACE", JSON.stringify({ step, ...payload }, null, 2));
  } catch {
    console.log("CREATE_WORD_DATES_TRACE", step, payload);
  }
}

function getConfiguredCheckTimes(hotel: any): { checkIn?: string; checkOut?: string } {
  return {
    checkIn:
      hotel?.schedules?.checkIn ||
      hotel?.policies?.checkInTime ||
      hotel?.checkInTime ||
      undefined,
    checkOut:
      hotel?.schedules?.checkOut ||
      hotel?.policies?.checkOutTime ||
      hotel?.checkOutTime ||
      undefined,
  };
}

type ReservationSnapshotQueryKind = "full" | "dates" | "guests" | "list";

function detectReservationSnapshotQuery(
  text: string,
  _lang: "es" | "en" | "pt"
): ReservationSnapshotQueryKind | null {
  const normalized = String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[“”"'`]/g, "")
    .replace(/[¡!¿?.,;:()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;

  if (
    /\b(mis reservas|mis bookings|my bookings|my reservations|quiero ver mis reservas|quiero ver mis bookings|mostrar mis reservas|mostrar mis bookings|lista de reservas|list my bookings|list my reservations)\b/i.test(normalized)
  ) {
    return "list";
  }
  if (
    /\b(cual es mi reserva|me recordas la reserva|recordame la reserva|recorda mi reserva|recordame mi reserva|mi reserva|my booking|my reservation|booking details|reservation details)\b/i.test(normalized) ||
    /\b(mostrame|muestrame|mostrarme|mostrar|muestre|muestres|quiero\s+ver|quiero\s+que\s+me\s+muestres|ver|resumen|detalle|detalles|snapshot|captura)\b.*\b(reserva|booking|reservation|primer|primera|segunda|tercera|ultima|last)\b/i.test(normalized)
  ) {
    return "full";
  }
  if (
    /\b(que fechas reserve|que fechas tengo reservadas|que fechas reserve yo|what dates did i book|booked dates|reservation dates)\b/i.test(normalized)
  ) {
    return "dates";
  }
  if (
    /\b(cuantos huespedes puse|cuantos huespedes reserve|cuantos huespedes quedaron|how many guests did i book|how many guests are on my booking|quantos hospedes reservei)\b/i.test(normalized)
  ) {
    return "guests";
  }
  return null;
}

function buildReservationSnapshotAnswer(
  kind: ReservationSnapshotQueryKind,
  lang: "es" | "en" | "pt",
  slots: ReservationSlotsStrict,
  reservationId?: string,
  reservationStatus?: LastReservation["status"]
): string {
  const roomType = slots.roomType ? localizeRoomType(slots.roomType, lang) : undefined;
  const checkIn = isoToDDMMYYYY(slots.checkIn) || slots.checkIn;
  const checkOut = isoToDDMMYYYY(slots.checkOut) || slots.checkOut;
  const statusLabel =
    reservationStatus === "cancelled"
      ? (lang === "pt" ? "Cancelada" : lang === "en" ? "Cancelled" : "Cancelada")
      : reservationStatus === "error"
        ? (lang === "pt" ? "Com erro" : lang === "en" ? "Error" : "Con error")
        : (lang === "pt" ? "Ativa" : lang === "en" ? "Active" : "Activa");
  if (kind === "dates") {
    if (lang === "pt") return `Sua reserva está para ${checkIn ?? "(sem data)"} → ${checkOut ?? "(sem data)"}.`;
    if (lang === "en") return `Your booking is for ${checkIn ?? "(no date)"} → ${checkOut ?? "(no date)"}.`;
    return `Tu reserva es para ${checkIn ?? "(sin fecha)"} → ${checkOut ?? "(sin fecha)"}.`;
  }
  if (kind === "guests") {
    if (!slots.numGuests) {
      if (lang === "pt") return "Sua reserva está para (sem dado).";
      if (lang === "en") return "Your booking is for (unknown).";
      return "Tu reserva es para (sin dato).";
    }
    if (lang === "pt") return `Sua reserva está para ${formatGuestCountLabel(slots.numGuests, lang)}.`;
    if (lang === "en") return `Your booking is for ${formatGuestCountLabel(slots.numGuests, lang)}.`;
    return `Tu reserva es para ${formatGuestCountLabel(slots.numGuests, lang)}.`;
  }
  if (lang === "pt") {
    return [
      "Este é o resumo da sua reserva:",
      reservationId ? `- Código: ${reservationId}` : "",
      `- Estado: ${statusLabel}`,
      slots.guestName ? `- Nome: ${slots.guestName}` : "",
      roomType ? `- Quarto: ${roomType}` : "",
      checkIn && checkOut ? `- Datas: ${checkIn} → ${checkOut}` : "",
      slots.numGuests ? `- Hóspedes: ${slots.numGuests}` : "",
    ].filter(Boolean).join("\n");
  }
  if (lang === "en") {
    return [
      "This is your booking summary:",
      reservationId ? `- Code: ${reservationId}` : "",
      `- Status: ${statusLabel}`,
      slots.guestName ? `- Name: ${slots.guestName}` : "",
      roomType ? `- Room: ${roomType}` : "",
      checkIn && checkOut ? `- Dates: ${checkIn} → ${checkOut}` : "",
      slots.numGuests ? `- Guests: ${slots.numGuests}` : "",
    ].filter(Boolean).join("\n");
  }
  return [
    "Este es el resumen de tu reserva:",
    reservationId ? `- Código: ${reservationId}` : "",
    `- Estado: ${statusLabel}`,
    slots.guestName ? `- Nombre: ${slots.guestName}` : "",
    roomType ? `- Habitación: ${roomType}` : "",
    checkIn && checkOut ? `- Fechas: ${checkIn} → ${checkOut}` : "",
    slots.numGuests ? `- Huéspedes: ${slots.numGuests}` : "",
  ].filter(Boolean).join("\n");
}

function normalizeRuntimeLanguage(value: unknown): "es" | "en" | "pt" | null {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return null;
  if (raw === "es" || raw === "spa") return "es";
  if (raw === "en" || raw === "eng") return "en";
  if (raw === "pt" || raw === "por") return "pt";
  return null;
}

function inferRuntimeLanguageFromText(text: string): "es" | "en" | "pt" | null {
  const normalized = String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;

  const scores: Record<"es" | "en" | "pt", number> = { es: 0, en: 0, pt: 0 };
  const bump = (lang: "es" | "en" | "pt", patterns: RegExp[]) => {
    for (const pattern of patterns) {
      if (pattern.test(normalized)) scores[lang] += 1;
    }
  };

  bump("en", [
    /\b(hello|hi|my name is|i would like|make a reservation|booking|room|guests?|please|thank you)\b/,
  ]);
  bump("pt", [
    /\b(ola|oi|me chamo|gostaria|fazer uma reserva|quarto|hospedes?|por favor|obrigad[oa])\b/,
  ]);
  bump("es", [
    /\b(hola|soy|me llamo|quisiera|quiero|hacer una reserva|habitacion|habitaci[oó]n|huespedes|hu[eé]spedes|por favor|gracias)\b/,
  ]);

  const ranked = (Object.keys(scores) as Array<"es" | "en" | "pt">)
    .sort((a, b) => scores[b] - scores[a]);
  return scores[ranked[0]] > 0 && scores[ranked[0]] > scores[ranked[1]] ? ranked[0] : null;
}

function isLowSignalLanguageMessage(text: string): boolean {
  const normalized = String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(confirmar|confirm|confirmo|si|yes|ok|okay|dale|perfecto|gracias|thanks|obrigad[oa])$/.test(normalized);
}

function resolveFarewellResponseLanguage(pre: {
  lang: "es" | "en" | "pt";
  st?: any;
  prevSlotsStrict?: ReservationSlotsStrict;
  recentHistory?: ChannelMessage[];
  lcHistory: (HumanMessage | AIMessage)[];
  msg: ChannelMessage;
  hotelConfig?: { defaultLanguage?: string | null } | null;
}): "es" | "en" | "pt" {
  const historyScores: Record<"es" | "en" | "pt", number> = { es: 0, en: 0, pt: 0 };
  const currentText = String(pre.msg.content || "").trim();
  const userMessages = Array.isArray(pre.recentHistory)
    ? pre.recentHistory.filter((item) => {
      const role = String((item as any)?.role || "").toLowerCase();
      const sender = String((item as any)?.sender || "").toLowerCase();
      return role !== "ai" && sender !== "assistant";
    })
    : [];

  for (const item of userMessages) {
    const text = String((item as any)?.content || (item as any)?.suggestion || "").trim();
    if (!text || text === currentText) continue;
    if (isLowSignalLanguageMessage(text)) continue;
    const detected = normalizeRuntimeLanguage((item as any)?.detectedLanguage);
    if (detected) {
      historyScores[detected] += 3;
      continue;
    }
    const inferred = inferRuntimeLanguageFromText(text);
    if (inferred) historyScores[inferred] += 2;
  }

  if (!userMessages.length) {
    for (const item of pre.lcHistory) {
      if (!(item instanceof HumanMessage)) continue;
      const text = String(item.content || "").trim();
      if (!text || text === currentText) continue;
      if (isLowSignalLanguageMessage(text)) continue;
      const inferred = inferRuntimeLanguageFromText(text);
      if (inferred) historyScores[inferred] += 2;
    }
  }

  const ranked = (Object.keys(historyScores) as Array<"es" | "en" | "pt">)
    .sort((a, b) => historyScores[b] - historyScores[a]);
  if (historyScores[ranked[0]] > 0 && historyScores[ranked[0]] > historyScores[ranked[1]]) {
    return ranked[0];
  }

  return normalizeRuntimeLanguage(pre.hotelConfig?.defaultLanguage) || pre.lang;
}

function resolveReservationSnapshotLanguage(pre: {
  lang: "es" | "en" | "pt";
  st?: any;
  hotelConfig?: { defaultLanguage?: string | null; hotelName?: string; assistantBranding?: unknown } | null;
}): "es" | "en" | "pt" {
  return (
    normalizeRuntimeLanguage(pre.st?.reservationSlots?.locale) ||
    normalizeRuntimeLanguage(pre.hotelConfig?.defaultLanguage) ||
    pre.lang
  );
}

function resolveReservationConversationLanguage(pre: {
  lang: "es" | "en" | "pt";
  st?: any;
  hotelConfig?: { defaultLanguage?: string | null; hotelName?: string; assistantBranding?: unknown } | null;
}): "es" | "en" | "pt" {
  return resolveReservationSnapshotLanguage(pre);
}

export type ReservationSlotsStrict = Omit<SlotMap, "numGuests"> & {
  numGuests?: string | number;
  locale?: string;
};

// ----------------------
const CONFIG = {
  GRAPH_TIMEOUT_MS: 400000,
  HISTORY_LIMIT: 8,
  SUPERVISE_LOW_CONF_INTENT: 0.35,
  SENSITIVE_CATEGORIES: new Set([
    "cancel_reservation",
    "modify_reservation",
    "payment_required",
    "collect_sensitive_data",
  ]),
  // Categorías consideradas "seguras" para no forzar supervisión por handoff estructurado
  SAFE_AUTOSEND_CATEGORIES: new Set([
    "reservation_snapshot",
    "reservation_verify",
    "retrieval_based",
    "checkin_info",
    "checkout_info",
    "amenities_info",
    "directions_info",
    "farewell",
  ]),
  // NEW: modelo liviano para structured fallback
  STRUCTURED_MODEL: process.env.STRUCTURED_MODEL || "gpt-4o-mini",
  STRUCTURED_ENABLED: process.env.STRUCTURED_ENABLED !== "false",

};
// ----------------------

const FORCE_GENERATION = process.env.FORCE_GENERATION === '1';
const USE_ORCHESTRATOR_AGENT = process.env.USE_ORCHESTRATOR_AGENT === '1' || process.env.USE_ORCHESTRATOR_AGENT === 'true';
const USE_MH_FLOW_GRAPH = process.env.USE_MH_FLOW_GRAPH === '1' || process.env.USE_MH_FLOW_GRAPH === 'true';
const ENABLE_TEST_FASTPATH = process.env.ENABLE_TEST_FASTPATH === '1' || process.env.DEBUG_FASTPATH === '1' || process.env.NODE_ENV === 'test' || Boolean((globalThis as any).vitest) || Boolean(process.env.VITEST);
const IS_TEST = ENABLE_TEST_FASTPATH;
export const MH_VERSION = "mh-2025-09-23-structured-01";
console.log("[messageHandler] loaded:", MH_VERSION);
console.log("[messageHandler] using convState:", CONVSTATE_VERSION);
try {
  const reasons: string[] = [];
  if (FORCE_GENERATION) reasons.push('FORCE_GENERATION=1');
  if (ENABLE_TEST_FASTPATH) reasons.push('ENABLE_TEST_FASTPATH');
  if (!process.env.OPENAI_API_KEY) reasons.push('NO_OPENAI_API_KEY');
  const hasKey = Boolean(process.env.OPENAI_API_KEY);
  console.warn(`[messageHandler] fastpath → forceGen=${FORCE_GENERATION} | testFast=${ENABLE_TEST_FASTPATH} | key=${hasKey ? 'present' : 'missing'} | reasons=${reasons.join(',') || 'none'}`);
} catch { }

// ===== Logical Agents Index =====
// Agent: InputNormalizer (preLLM) — asegura guest/conversación, idempotencia, persistencia de entrante, historial y conv_state.
// Agent: Orchestrator/Planner (bodyLLM + agentGraph) — atajos de negocio, llamada al grafo, ensamble de respuesta/categoría/slots.
// Agent: SupervisorDecision — combina modos (canal+huésped) y needsSupervision para decidir sent/pending.
// Agent: StateUpdater — actualiza conv_state con slots/categoría/flags de supervisión, etc.
// Agent: OutputFormatter — construye el mensaje AI, define avisos de revisión y emite por canal/SSE.

// Combina modos de canal y guest: si alguno es supervised → supervised
function combineModes(a?: ChannelMode, b?: ChannelMode): ChannelMode {
  return (a === "supervised" || b === "supervised") ? "supervised" : "automatic";
}

function isSafeAutosendCategory(cat?: string | null): boolean {
  if (!cat) return false;
  return CONFIG.SAFE_AUTOSEND_CATEGORIES.has(cat as any);
}

function applyConversationalProposalVocative(
  text: string,
  lang: "es" | "en" | "pt",
  guest?: { name?: string; firstName?: string; lastName?: string } | null
): string {
  const base = String(text || "").trim();
  const conversationalDisplayName = String(getConversationalDisplayName(guest) || "").trim();
  if (!base || !conversationalDisplayName) return base;

  const escapedName = conversationalDisplayName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`^${escapedName},\\s+`, "i").test(base)) return base;

  const needsLowercaseLead = lang !== "en" && /^[A-ZÁÉÍÓÚÑ]/.test(base);
  const normalizedBase = needsLowercaseLead ? `${base.charAt(0).toLowerCase()}${base.slice(1)}` : base;
  return `${conversationalDisplayName}, ${normalizedBase}`;
}

const CONVERSATIONAL_NAME_DECLINE_RE =
  /^(?:prefiero no decirlo|prefiero no decir(?: mi nombre|te)?|no quiero decirlo|no quiero decir(?: mi nombre|te)?|sin nombre|paso|mejor no|no gracias|ninguno|ningun nombre|ningún nombre)$/i;
const CONVERSATIONAL_NAME_PROMPT_RE =
  /(?:como|cómo)\s+(?:preferis|preferís|prefieres|queres|querés|quieres)\s+que\s+te\s+llame|how would you like me to call you|como voce prefere que eu te chame|como você prefere que eu te chame/i;

function buildConversationalGreetingNamePrompt(
  lang: "es" | "en" | "pt",
  hotelConfig?: {
    hotelName?: string | null;
    assistantBranding?: {
      displayName?: string | null;
      roleLabel?: string | null;
      acknowledgementLabel?: "Encantado" | "Encantada" | "Un gusto" | null;
    } | null;
  } | null,
): string {
  return buildAssistantGreetingNamePrompt({
    lang,
    hotelName: hotelConfig?.hotelName,
    assistantBranding: hotelConfig?.assistantBranding,
  });
}

function buildConversationalGreetingKnownGuest(lang: "es" | "en" | "pt", displayName: string): string {
  if (lang === "pt") return `Olá, ${displayName}. Como posso te ajudar hoje?`;
  if (lang === "en") return `Hello, ${displayName}. How can I help you today?`;
  return `Hola, ${displayName}. ¿En qué puedo ayudarte hoy?`;
}

function buildConversationalNameCapturedReply(
  lang: "es" | "en" | "pt",
  displayName: string,
  assistantBranding?: {
    displayName?: string | null;
    roleLabel?: string | null;
    acknowledgementLabel?: "Encantado" | "Encantada" | "Un gusto" | null;
  } | null,
): string {
  return buildAssistantAcknowledgementReply({
    lang,
    guestDisplayName: displayName,
    assistantBranding,
  });
}

function buildConversationalNameCorrectedReply(lang: "es" | "en" | "pt", displayName: string): string {
  if (lang === "pt") return `Perfeito, ${displayName}. Corrigi seu nome. Como posso ajudar?`;
  if (lang === "en") return `Perfect, ${displayName}. I corrected your name. How can I help?`;
  return `Perfecto, ${displayName}. Corregí tu nombre. ¿En qué puedo ayudarte?`;
}

function buildConversationalNameDeclinedReply(lang: "es" | "en" | "pt"): string {
  if (lang === "pt") return "Sem problema. Como posso te ajudar hoje?";
  if (lang === "en") return "No problem. How can I help you today?";
  return "No hay problema. ¿En qué puedo ayudarte hoy?";
}

function wasConversationalNameRequested(
  lcHistory: (HumanMessage | AIMessage)[],
): boolean {
  const lastAi = [...lcHistory].reverse().find((message) => message instanceof AIMessage) as AIMessage | undefined;
  const lastAiText = String(lastAi?.content || "").trim();
  return CONVERSATIONAL_NAME_PROMPT_RE.test(lastAiText);
}

function hasRecentConversationalNameHandshake(
  lcHistory: (HumanMessage | AIMessage)[],
): boolean {
  const recentAiTexts = [...lcHistory]
    .reverse()
    .filter((message) => message instanceof AIMessage)
    .slice(0, 3)
    .map((message) => String(message.content || "").trim());
  return recentAiTexts.some((text) =>
    CONVERSATIONAL_NAME_PROMPT_RE.test(text) ||
    /^(Encantado|Encantada|Un gusto|Prazer|Nice to meet you),\s+/i.test(text)
  );
}

function isConversationalNameDecline(text: string): boolean {
  return CONVERSATIONAL_NAME_DECLINE_RE.test(String(text || "").trim());
}

function isPureConversationalGreeting(text: string): boolean {
  return /^(hola|buenas|buenos dias|buenos días|buen día|buen dia|hello|hi|hey|ola|olá|oi)$/i.test(
    String(text || "").trim()
  );
}

function hasPriorConversationTurns(lcHistory: (HumanMessage | AIMessage)[], currentUserText: string): boolean {
  const currentTrimmed = String(currentUserText || "").trim();
  return lcHistory.some((message) => {
    const content = String(message.content || "").trim();
    if (message instanceof AIMessage) return Boolean(content);
    return Boolean(content) && content !== currentTrimmed;
  });
}

type RoutingDecisionLog = {
  decision_layer: string;
  route_source: string;
  route_match: string | null;
  early_return: boolean;
  used_llm_classifier: boolean;
  classifier_source: "heuristic" | "llm" | "forced_llm" | "fallback";
  final_category?: string | null;
  final_prompt_key?: string | null;
};

type StableIntentRoutingLog = {
  routing_stage: "stable_intents_guard";
  routing_decision: "served" | "blocked_by_policy" | "no_match";
  matched: boolean;
  matched_intent: string | null;
  hotel_policy_applied: boolean;
  policy_enabled: boolean | null;
  policy_source: string | null;
  response_source: string | null;
};

function deriveClassifierSource(graphResult: any): RoutingDecisionLog["classifier_source"] {
  const routeSource = String(graphResult?.meta?.debug?.route_source || "");
  if (routeSource.startsWith("forced_llm_classifier")) return "forced_llm";
  if (routeSource === "llm_classifier" || graphResult?.intentSource === "llm") return "llm";
  if (routeSource.includes("fallback")) return "fallback";
  return "heuristic";
}

function emitRoutingDecision(
  msg: Pick<ChannelMessage, "conversationId" | "hotelId" | "channel">,
  decision: RoutingDecisionLog
) {
  debugLog("[routing][decision]", {
    conversationId: msg.conversationId,
    hotelId: msg.hotelId,
    channel: msg.channel,
    ...decision,
  });
}

function emitStableIntentRouting(
  msg: Pick<ChannelMessage, "conversationId" | "hotelId" | "channel">,
  detail: StableIntentRoutingLog
) {
  debugLog("[routing][stable_intents_guard]", {
    conversationId: msg.conversationId,
    hotelId: msg.hotelId,
    channel: msg.channel,
    ...detail,
  });
}


// ---------- helpers locales ----------

function attributeSingleWordDateToPendingCreateCheckout(
  turnSlots: Partial<ReservationSlotsStrict>,
  turnText: string,
  prevSlots: ReservationSlotsStrict,
  st: any,
  prevCategory: string | null
): Partial<ReservationSlotsStrict> {
  const normalized = String(turnText || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[“”"'`]/g, "")
    .replace(/[¡!¿?.,;:()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const isSingleWordDate = /^\d{1,2}\s+de\s+[a-z]+(?:\s+de\s+\d{4})?$/.test(normalized);
  const createContext =
    st?.activeFlow === "reservation" ||
    st?.desiredAction === "create" ||
    prevCategory === "reservation" ||
    st?.conversationFocus?.subFlow === "create" ||
    st?.activeReservationContext?.kind === "draft";

  if (
    createContext &&
    isSingleWordDate &&
    prevSlots.checkIn &&
    !prevSlots.checkOut &&
    turnSlots.checkIn &&
    !turnSlots.checkOut
  ) {
    const { checkIn: _singleDate, ...rest } = turnSlots;
    return { ...rest, checkOut: turnSlots.checkIn };
  }

  return turnSlots;
}

// Toggle global para controlar si se usan preLLM/posLLM o solo bodyLLM
export let USE_PRELLM_POSLLM = true;
export function setUsePrePosLLM(val: boolean) { USE_PRELLM_POSLLM = val; }
// Inicializa contexto objetivo para bodyLLM directo (sin heurística)
async function getObjectiveContext(msg: ChannelMessage, options?: { sendReply?: (reply: string) => Promise<void>; mode?: ChannelMode; skipPersistIncoming?: boolean; }, observe?: (history: MessageDoc[] | null, state: unknown) => void) {
  const now = safeNowISO();
  msg.messageId ||= crypto.randomUUID();
  msg.role ||= "user";
  msg.timestamp ||= now;
  msg.direction ||= "in";

  // --- Guest
  const guestId = msg.guestId ?? msg.sender ?? "guest";
  let guest = await getGuest(msg.hotelId, guestId);
  if (!guest) {
    guest = { guestId, hotelId: msg.hotelId, name: "", mode: options?.mode ?? "automatic", createdAt: now, updatedAt: now };
    await createGuest(guest);
  } else {
    await updateGuest(msg.hotelId, guestId, { updatedAt: now });
  }
  msg.guestId = guestId;

  // --- Conversation
  const conversationId = msg.conversationId || `${msg.hotelId}-${msg.channel}-${guestId}`;
  await getOrCreateConversation({ conversationId, hotelId: msg.hotelId, guestId, channel: msg.channel, startedAt: now, lastUpdatedAt: now, status: "active", subject: "" });
  msg.conversationId = conversationId;

  // Idempotencia entrante por sourceMsgId
  if (msg.direction === "in" && msg.sourceMsgId) {
    const existing = await getMessagesByConversation({ hotelId: msg.hotelId, conversationId, limit: 50 })
      .then(arr => arr.find(d => (d as any).direction === "in" && (d as any).sourceMsgId === msg.sourceMsgId));
    if (existing) { console.log("🔁 [idempotency] ya existe ese sourceMsgId → corto"); throw new Error("idempotent"); }
  }

  // Persist incoming
  if (!options?.skipPersistIncoming) await saveChannelMessageToAstra(msg);
  channelMemory.addMessage(msg);

  // === Estado previo de la conversación
  let st: any = await getConvState(msg.hotelId, conversationId);
  const prevCategory = st?.lastCategory ?? null;
  const prevSlotsStrict = toStrictSlots(st?.reservationSlots);
  console.log("🧷 [conv-state] loaded:", { conv: conversationId, prevCategory, prevSlots: prevSlotsStrict });
  const hotelConfig = await getHotelConfigSafe(msg.hotelId);
  guest = await applyExplicitConversationalActorToGuest(msg, guest, guestId, now);
  const presentedGuestId = String(st?.lastPresentedReservations?.guestId || "").trim();
  const canonicalGuestId = String(getMergedIntoGuestId(guest) || guest?.guestId || guestId).trim();
  if (
    presentedGuestId &&
    presentedGuestId !== canonicalGuestId &&
    !await presentedReservationScopeMatchesCanonicalGuest(msg.hotelId, presentedGuestId, canonicalGuestId)
  ) {
    // Presentation references are scoped to the canonical guest that received the list.
    st = { ...st, lastPresentedReservations: null };
  }

  // === Contexto para el LLM (historial reciente)
  const lang = (
    normalizeRuntimeLanguage(prevSlotsStrict?.locale) ||
    normalizeRuntimeLanguage(msg.detectedLanguage) ||
    normalizeRuntimeLanguage(hotelConfig?.defaultLanguage) ||
    "es"
  ) as "es" | "en" | "pt";
  const recent = await getRecentHistorySafe(msg.hotelId, msg.channel, conversationId, CONFIG.HISTORY_LIMIT,
    observe && (history => observe(history, st)));
  const lcHistory = recent.map(toLC).filter(Boolean) as (HumanMessage | AIMessage)[];
  // --- Novedad: slots del turno actual (pre-LLM) → evitar re-preguntas
  const turnText = String(msg.content || "");
  const turnSlots = attributeSingleWordDateToPendingCreateCheckout(
    extractSlotsFromText(turnText, lang),
    turnText,
    prevSlotsStrict,
    st,
    prevCategory
  );
  const shortGuestCount = turnText.match(/^\s*(\d{1,2})\s*$/);
  if (
    !turnSlots.numGuests &&
    shortGuestCount?.[1] &&
    (st?.activeFlow === "reservation" || st?.desiredAction === "create" || prevCategory === "reservation") &&
    prevSlotsStrict?.roomType &&
    prevSlotsStrict?.checkIn &&
    prevSlotsStrict?.checkOut &&
    !prevSlotsStrict?.numGuests
  ) {
    turnSlots.numGuests = String(parseInt(shortGuestCount[1], 10));
  }
  const currSlots = mergeReservationSlots(prevSlotsStrict, turnSlots);
  console.log('[DEBUG-numGuests] currSlots:', JSON.stringify(currSlots));
  return { guest, conversationId, st, prevCategory, prevSlotsStrict, lang, lcHistory, recentHistory: recent, currSlots, hotelConfig };
}
function safeNowISO() { return new Date().toISOString(); }

async function getHotelConfigSafe(hotelId: string) {
  try {
    return await Promise.resolve(getHotelConfig(hotelId));
  } catch {
    return null;
  }
}

function computeInModifyMode(
  st: any,
  currSlots: ReservationSlotsStrict,
  userText: string
): boolean {
  const normalizedIntent = normalizeReservationIntent(userText || "");
  const prevWasModify = st?.lastCategory === "modify_reservation" || st?.lastCategory === "modify";
  const mentionsModify = normalizedIntent.kind === "modify";
  const hasDraft = Boolean(currSlots?.guestName || currSlots?.roomType || currSlots?.checkIn || currSlots?.checkOut || currSlots?.numGuests);
  const hasConfirmed = hasCanonicalConfirmedReservationContext(st);
  const hasDraftOrConfirmed = hasDraft || hasConfirmed;
  return Boolean(prevWasModify || (hasDraftOrConfirmed && mentionsModify));
}

function wantsAdditionalReservation(
  userText: string,
  state?: {
    lastReservation?: { reservationId?: string; status?: string | null } | null;
    salesStage?: string | null;
  } | null
): boolean {
  if (detectReservationSnapshotQuery(userText || "", "es")) return false;
  const normalizedIntent = normalizeReservationIntent(userText || "");
  if (normalizedIntent.kind === "modify" || normalizedIntent.kind === "cancel") return false;
  const hasConfirmedContext = Boolean(state?.lastReservation?.reservationId || state?.salesStage === "close");
  if (!hasConfirmedContext) return false;
  const t = String(userText || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  if (/\b(nueva reserva|otra reserva|otra habitacion|another booking|new booking|another room)\b/.test(t)) {
    return true;
  }
  const looksReserveCommand = /\b(reserva(r|la|lo)?|book(?:ing)?(?:\s+it)?)\b/i.test(
    normalizedIntent.normalizedText
  );
  return normalizedIntent.kind === "confirm" && looksReserveCommand;
}

function mergeReservationHistory(
  history: LastReservation[] | null | undefined,
  reservation: LastReservation | null | undefined
): LastReservation[] {
  const base = Array.isArray(history) ? history.filter((item) => item?.reservationId !== reservation?.reservationId) : [];
  if (!reservation || !reservation.reservationId) return base;
  return [...base, reservation];
}

function buildPersistedReservationRecord(
  state: any,
  hotelId: string,
  reservationId: string,
  status: LastReservation["status"],
  channel: LastReservation["channel"],
  providerReservation?: Reservation,
): LastReservation {
  if (
    status === "cancelled" &&
    providerReservation?.hotelId === hotelId &&
    providerReservation.reservationId === reservationId &&
    providerReservation.status === "cancelled"
  ) {
    return {
      reservationId,
      status,
      createdAt: providerReservation.updatedAt,
      channel,
      guestName: providerReservation.guestName,
      roomType: providerReservation.roomType,
      checkIn: normalizeReservationCalendarDate(providerReservation.checkInDate) || providerReservation.checkInDate,
      checkOut: normalizeReservationCalendarDate(providerReservation.checkOutDate) || providerReservation.checkOutDate,
      numGuests: providerReservation.numGuests,
    };
  }
  const canonicalRecord = getCanonicalReservationRecordById(state, reservationId);
  return {
    reservationId,
    status,
    createdAt: safeNowISO(),
    channel,
    guestName: canonicalRecord?.guestName,
    roomType: canonicalRecord?.roomType,
    checkIn: canonicalRecord?.checkIn,
    checkOut: canonicalRecord?.checkOut,
    numGuests: canonicalRecord?.numGuests,
  };
}

function buildDraftReservationContext(
  phase: "collecting" | "quoted" = "collecting"
): ActiveReservationContext {
  return {
    kind: "draft",
    phase,
    updatedAt: safeNowISO(),
  };
}

function buildFocusedReservationContext(
  reservationId: string | undefined,
  phase: "confirmed" | "cancelled" = "confirmed"
): ActiveReservationContext {
  return {
    kind: "reservation",
    reservationId: reservationId || undefined,
    phase,
    updatedAt: safeNowISO(),
  };
}

function reservationPhaseFromStatus(
  status: LastReservation["status"] | undefined,
): "confirmed" | "cancelled" {
  return status === "cancelled" ? "cancelled" : "confirmed";
}

function buildSelectedReservationTarget(
  reservationId: string | undefined,
  kind: SelectedReservationTarget["kind"],
  source: SelectedReservationTarget["source"],
  resolutionMode: SelectedReservationTarget["resolutionMode"]
): SelectedReservationTarget | null {
  if (!reservationId && kind !== "draft" && kind !== "unknown") return null;
  return {
    reservationId: reservationId || undefined,
    kind,
    source,
    resolutionMode,
    resolvedAt: safeNowISO(),
  };
}

function buildSelectedReservationTargetFromReference(
  reservationId: string | undefined,
  source: SelectedReservationTarget["source"],
  resolutionMode: SelectedReservationTarget["resolutionMode"] = "strong",
  kind: SelectedReservationTarget["kind"] = "confirmed"
): SelectedReservationTarget | null {
  return buildSelectedReservationTarget(reservationId, kind, source, resolutionMode);
}

type ModifyField = NonNullable<ModifyState["activeField"]>;

function normalizeModifyFieldQueue(fields: Array<ModifyField | null | undefined | false>): ModifyField[] {
  const queue: ModifyField[] = [];
  for (const field of fields) {
    if (!field || queue.includes(field)) continue;
    queue.push(field);
  }
  return queue;
}

function getNextQueuedModifyState(modifyState?: ModifyState | null): ModifyState | null {
  const pendingFields = normalizeModifyFieldQueue(modifyState?.pendingFields || []);
  const [activeField, ...rest] = pendingFields;
  return activeField ? buildModifyState(activeField, rest) : null;
}

function resolveRequestedModifyFieldsInOrder(
  text: string,
  requested: { dates?: boolean; guests?: boolean; roomType?: boolean }
): ModifyField[] {
  const normalized = normalizeReferenceText(text || "");
  const entries: Array<{ field: ModifyField; index: number }> = [];
  const pushEarliestPhrase = (field: ModifyField, phrases: string[]) => {
    let earliest = Number.POSITIVE_INFINITY;
    for (const phrase of phrases) {
      const idx = normalized.indexOf(phrase);
      if (idx >= 0) earliest = Math.min(earliest, idx);
    }
    if (Number.isFinite(earliest)) entries.push({ field, index: earliest });
  };
  if (requested.roomType) {
    pushEarliestPhrase("roomType", [
      "tipo de habitacion",
      "tipo de habitación",
      "habitacion",
      "habitación",
      "room type",
      "room",
      "tipo de quarto",
      "quarto",
      "tipo",
    ]);
  }
  if (requested.guests) {
    pushEarliestPhrase("guests", [
      "cantidad de huespedes",
      "cantidad de huéspedes",
      "huespedes",
      "huéspedes",
      "personas",
      "guests",
      "pessoas",
    ]);
  }
  if (requested.dates) {
    pushEarliestPhrase("dates", [
      "check-out",
      "check out",
      "check-in",
      "fechas",
      "fecha",
      "dates",
      "date",
      "datas",
      "data",
      "ingreso",
      "entrada",
      "salida",
    ]);
  }
  entries.sort((a, b) => a.index - b.index);
  return normalizeModifyFieldQueue(entries.map((entry) => entry.field));
}

function buildModifyState(activeField: ModifyState["activeField"], pendingFields: ModifyField[] = []): ModifyState | null {
  if (!activeField) return null;
  return {
    activeField,
    pendingFields: normalizeModifyFieldQueue(pendingFields),
    updatedAt: safeNowISO(),
  };
}

function buildModifyPreviewState(
  pendingPatch: NonNullable<ModifyState["pendingPatch"]>
): ModifyState {
  return {
    pendingPatch,
    awaitingConfirmation: true,
    updatedAt: safeNowISO(),
  };
}

function buildModifyPreviewPatch(
  target: ReservationReferenceTarget,
  snapshot: ReservationSlotsStrict
): NonNullable<ModifyState["pendingPatch"]> | null {
  if (!target.reservationId) return null;
  const patch: NonNullable<ModifyState["pendingPatch"]> = {
    reservationId: target.reservationId,
  };
  if (snapshot.guestName && snapshot.guestName !== target.guestName) patch.guestName = snapshot.guestName;
  if (snapshot.roomType && snapshot.roomType !== target.roomType) patch.roomType = snapshot.roomType;
  if (snapshot.numGuests && String(snapshot.numGuests) !== String(target.numGuests || "")) patch.numGuests = snapshot.numGuests;
  if (snapshot.checkIn && snapshot.checkIn !== target.checkIn) patch.checkIn = snapshot.checkIn;
  if (snapshot.checkOut && snapshot.checkOut !== target.checkOut) patch.checkOut = snapshot.checkOut;
  return Object.keys(patch).length > 1 ? patch : null;
}

function applyModifyPreviewPatch(
  target: ReservationReferenceTarget,
  patch: NonNullable<ModifyState["pendingPatch"]>,
  lang: "es" | "en" | "pt"
): ReservationSlotsStrict {
  return {
    guestName: patch.guestName ?? target.guestName,
    roomType: patch.roomType ?? target.roomType,
    numGuests: patch.numGuests ?? target.numGuests,
    checkIn: patch.checkIn ?? target.checkIn,
    checkOut: patch.checkOut ?? target.checkOut,
    locale: lang,
  } as ReservationSlotsStrict;
}

function hydrateModifyPreviewTarget(
  pre: PreLLMResult,
  target: ReservationReferenceTarget
): ReservationReferenceTarget {
  const focusedReservationId =
    pre.st?.selectedReservationTarget?.reservationId ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st.activeReservationContext.reservationId
      : undefined);
  if (!target.reservationId || target.reservationId !== focusedReservationId) return target;

  const slots = pre.st?.reservationSlots || {};
  return {
    ...target,
    guestName: target.guestName || slots.guestName,
    roomType: target.roomType || slots.roomType,
    numGuests: Object.prototype.hasOwnProperty.call(target, "numGuests") ? target.numGuests : slots.numGuests,
    checkIn: target.checkIn || slots.checkIn,
    checkOut: target.checkOut || slots.checkOut,
  };
}

function buildModifyPreviewReply(
  lang: "es" | "en" | "pt",
  target: ReservationReferenceTarget,
  snapshot: ReservationSlotsStrict,
  supplementalLines: string[] = []
): string {
  const lines: string[] = [];
  const currentRoomType = target.roomType ? localizeRoomType(target.roomType, lang) : undefined;
  const nextRoomType = snapshot.roomType ? localizeRoomType(snapshot.roomType, lang) : undefined;
  if (currentRoomType && nextRoomType && currentRoomType !== nextRoomType) {
    lines.push(
      lang === "pt"
        ? `- Quarto: ${currentRoomType} -> ${nextRoomType}`
        : lang === "en"
          ? `- Room: ${currentRoomType} -> ${nextRoomType}`
          : `- Habitación: ${currentRoomType} -> ${nextRoomType}`
    );
  }
  if (
    snapshot.numGuests != null &&
    String(snapshot.numGuests) !== String(target.numGuests || "")
  ) {
    lines.push(
      lang === "pt"
        ? `- Hóspedes: ${target.numGuests || "-"} -> ${snapshot.numGuests}`
        : lang === "en"
          ? `- Guests: ${target.numGuests || "-"} -> ${snapshot.numGuests}`
          : `- Huéspedes: ${target.numGuests || "-"} -> ${snapshot.numGuests}`
    );
  }
  if (snapshot.guestName && snapshot.guestName !== target.guestName) {
    lines.push(
      lang === "pt"
        ? `- Titular: ${target.guestName || "-"} -> ${snapshot.guestName}`
        : lang === "en"
          ? `- Guest name: ${target.guestName || "-"} -> ${snapshot.guestName}`
          : `- Titular: ${target.guestName || "-"} -> ${snapshot.guestName}`
    );
  }
  const currentCheckIn = isoToDDMMYYYY(target.checkIn) || target.checkIn || "-";
  const currentCheckOut = isoToDDMMYYYY(target.checkOut) || target.checkOut || "-";
  const nextCheckIn = isoToDDMMYYYY(snapshot.checkIn) || snapshot.checkIn || "-";
  const nextCheckOut = isoToDDMMYYYY(snapshot.checkOut) || snapshot.checkOut || "-";
  if (nextCheckIn !== currentCheckIn || nextCheckOut !== currentCheckOut) {
    lines.push(
      lang === "pt"
        ? `- Datas: ${currentCheckIn} → ${currentCheckOut} => ${nextCheckIn} → ${nextCheckOut}`
        : lang === "en"
          ? `- Dates: ${currentCheckIn} → ${currentCheckOut} => ${nextCheckIn} → ${nextCheckOut}`
          : `- Fechas: ${currentCheckIn} → ${currentCheckOut} => ${nextCheckIn} → ${nextCheckOut}`
    );
  }
  const header =
    lang === "pt"
      ? "Antes de aplicar a alteração, revise como a reserva ficaria:"
      : lang === "en"
        ? "Before applying the change, review how the booking would look:"
        : "Antes de aplicar el cambio, revisá cómo quedaría la reserva:";
  const confirm =
    lang === "pt"
      ? '¿Confirma estas alterações? Responda "CONFIRMAR".'
      : lang === "en"
        ? 'Do you confirm these changes? Reply "CONFIRMAR".'
        : '¿Confirmás estos cambios? Respondé "CONFIRMAR".';
  return [
    header,
    "",
    `Reserva ${target.reservationId}`,
    ...lines,
    ...supplementalLines,
    "",
    confirm,
  ].filter(Boolean).join("\n");
}

function buildModifyPreviewReminder(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? 'Se quiser aplicar esta alteração, responda "CONFIRMAR". Se quiser corrigir algo, me diga o novo dado.'
    : lang === "en"
      ? 'If you want to apply this change, reply "CONFIRMAR". If you want to correct something, tell me the new value.'
      : 'Si querés aplicar este cambio, respondé "CONFIRMAR". Si querés corregir algo, decime el nuevo dato.';
}

function buildModifyPreviewRejectedReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Perfeito, não apliquei alterações. A reserva continua igual."
    : lang === "en"
      ? "Understood, I did not apply any changes. The booking stays the same."
      : "Perfecto, no apliqué cambios. La reserva sigue igual.";
}

function buildModifyPreviewCancellationClarificationReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Você quer cancelar a alteração pendente ou a reserva?"
    : lang === "en"
      ? "Do you want to cancel the pending change or the booking?"
      : "¿Querés cancelar el cambio pendiente o la reserva?";
}

function mentionsPendingReservationChanges(
  text: string,
  options: { pendingModifyPreviewActive?: boolean } = {}
): boolean {
  const normalized = normalizeReferenceText(text);
  return /\b(?:cambio|cambios|modificacion|modificaciones|alteracion|alteraciones|propuesta pendiente|change|changes|modification|modifications|pending change|pending changes|alteracao|alteracoes|mudanca|mudancas)\b/i
    .test(normalized) ||
    (options.pendingModifyPreviewActive === true && /\bpropuesta\b/i.test(normalized));
}

function isObjectlessCancelRequest(text: string): boolean {
  return /^(?:(?:quiero|deseo|necesito|quero|i want to)\s+)?(?:(?:cancela|anula)(?:lo|la)?|cancelar|anular|cancel|cancele)(?:\s+(?:eso|esto))?$/i
    .test(normalizeReferenceText(text).trim());
}

function buildNoPendingChangesToCancelReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Não há alterações pendentes para cancelar. Se quiser cancelar a reserva, diga isso explicitamente."
    : lang === "en"
      ? "There are no pending changes to cancel. If you want to cancel the booking, say so explicitly."
      : "No quedan cambios pendientes para cancelar. Si querés cancelar la reserva, decímelo explícitamente.";
}

function buildCancelObjectClarificationReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "O que você quer cancelar: uma reserva ou alterações pendentes?"
    : lang === "en"
      ? "What do you want to cancel: a booking or pending changes?"
      : "¿Qué querés cancelar: una reserva o cambios pendientes?";
}

function buildCompetingReservationConfirmationsReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Encontrei confirmações incompatíveis e suspendi ambas. Diga se quer alterar ou cancelar a reserva."
    : lang === "en"
      ? "I found incompatible confirmations and suspended both. Tell me whether you want to modify or cancel the booking."
      : "Encontré confirmaciones incompatibles y suspendí ambas. Decime si querés modificar o cancelar la reserva.";
}

type ModifyPreviewDisposition = "discard_changes" | "cancel_reservation" | "ambiguous" | null;

function resolveModifyPreviewDisposition(
  text: string,
  options: { pendingModifyPreviewActive?: boolean } = {}
): ModifyPreviewDisposition {
  const normalized = normalizeReferenceText(text).trim();
  const mentionsPendingChange = mentionsPendingReservationChanges(normalized, options);
  const mentionsReservation = /\b(?:reserva|reservas|booking|bookings)\b/i.test(normalized);
  const asksToKeepCanonicalReservation = /\b(?:deja|mantene|conserva)\s+(?:la|mi)\s+reserva\s+(?:tal\s+)?como\s+(?:estaba|esta)\b/i.test(normalized);
  const hasDiscardOrCancelVerb = /\b(?:descarta|descartar|cancela|cancelar|anula|anular|discard|cancel|cancele)\b/i.test(normalized);
  const discardsPendingChange = asksToKeepCanonicalReservation || (mentionsPendingChange && hasDiscardOrCancelVerb);
  const directlyCancelsReservation = /\b(?:cancela|cancelar|anula|anular|cancel|cancele)\s+(?:(?:mi|la|esa|esta|the|my|a|sua)\s+)?(?:reserva|booking)\b/i.test(normalized);
  const coordinatesReservationCancellation =
    mentionsPendingChange && /\b(?:y|ademas|tambien|and)\s+(?:(?:mi|la|esa|esta|the|my|a|sua)\s+)?(?:reserva|booking)\b/i.test(normalized);
  const cancelsReservation = mentionsReservation && (directlyCancelsReservation || coordinatesReservationCancellation);

  if (discardsPendingChange && cancelsReservation) return "ambiguous";
  if (discardsPendingChange) return "discard_changes";
  if (cancelsReservation) return "cancel_reservation";
  if (/^(?:(?:quiero|deseo|necesito)\s+)?(?:cancela|cancelar|anula|anular|cancel)$/i.test(normalized)) {
    return "ambiguous";
  }
  return null;
}

function buildModifyInactiveTargetReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "A reserva está inativa e não pode receber essa alteração."
    : lang === "en"
      ? "The booking is inactive and cannot be modified."
      : "No encuentro una reserva activa para aplicar esa modificación; la reserva está inactiva y no se puede modificar.";
}

function buildModifyUnverifiedTargetReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Não foi possível verificar o estado atual da reserva; por segurança, ela não pode ser modificada agora."
    : lang === "en"
      ? "I could not verify the booking's current status; for safety, it cannot be modified right now."
      : "No pude verificar el estado actual de la reserva; por seguridad, no se puede modificar en este momento.";
}

function buildModifyActionabilityFailureReply(
  lang: "es" | "en" | "pt",
  resolution: Extract<ActionableModifyTargetResolution, { ok: false }>,
): string {
  return resolution.reason === "inactive"
    ? buildModifyInactiveTargetReply(lang)
    : buildModifyUnverifiedTargetReply(lang);
}

function buildCancelInactiveTargetReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Não encontro uma reserva ativa para cancelar."
    : lang === "en"
      ? "I cannot find an active booking to cancel."
      : "No encuentro una reserva activa para cancelar.";
}

type CancellationPreviewMaterial = {
  hotelId: string;
  reservationId: string;
  operation: "cancel";
  status: "confirmed";
  updatedAt: string;
  guestName: string;
  roomType: string;
  checkInDate: string;
  checkOutDate: string;
  numGuests: number;
  presentedFingerprint: string;
};

type CancellationMaterialRead =
  | { ok: true; material: CancellationPreviewMaterial }
  | { ok: false; reason: "not_found" | "inactive" | "insufficient" | "identity_mismatch" | "read_error" };

function normalizeCancellationDate(value: unknown): string | null {
  const raw = String(value || "").trim();
  const datePrefix = raw.match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/)?.[1];
  if (datePrefix && isCanonicalIsoDateValue(datePrefix)) return datePrefix;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : null;
}

function buildCancellationFingerprint(material: Omit<CancellationPreviewMaterial, "presentedFingerprint">): string {
  // Tuple positions are the schema: text formatting, response language and object-key order are deliberately excluded.
  const normalizedBinding = [
    "cancel-preview-v1",
    material.hotelId,
    material.reservationId,
    material.operation,
    material.status,
    material.updatedAt,
    material.guestName,
    material.roomType,
    material.checkInDate,
    material.checkOutDate,
    material.numGuests,
  ];
  return crypto.createHash("sha256").update(JSON.stringify(normalizedBinding), "utf8").digest("hex");
}

function validateCancellationMaterial(
  reservation: Reservation | null | undefined,
  expectedHotelId: string,
  expectedReservationId: string,
): CancellationMaterialRead {
  if (!reservation) return { ok: false, reason: "not_found" };
  if (reservation.hotelId !== expectedHotelId || reservation.reservationId !== expectedReservationId) {
    return { ok: false, reason: "identity_mismatch" };
  }
  if (reservation.status !== "confirmed") return { ok: false, reason: "inactive" };

  const guestName = String(reservation.guestName || "").normalize("NFC").replace(/\s+/g, " ").trim();
  const roomType = canonicalizeRoomType(String(reservation.roomType || ""));
  const checkInDate = normalizeCancellationDate(reservation.checkInDate);
  const checkOutDate = normalizeCancellationDate(reservation.checkOutDate);
  const updatedAtMillis = Date.parse(String(reservation.updatedAt || ""));
  const numGuests = reservation.numGuests;
  if (
    !guestName ||
    !roomType ||
    !checkInDate ||
    !checkOutDate ||
    checkOutDate <= checkInDate ||
    !Number.isFinite(updatedAtMillis) ||
    !Number.isSafeInteger(numGuests) ||
    (numGuests as number) <= 0
  ) {
    return { ok: false, reason: "insufficient" };
  }

  const normalized: Omit<CancellationPreviewMaterial, "presentedFingerprint"> = {
    hotelId: reservation.hotelId,
    reservationId: reservation.reservationId,
    operation: "cancel",
    status: "confirmed",
    updatedAt: new Date(updatedAtMillis).toISOString(),
    guestName,
    roomType,
    checkInDate,
    checkOutDate,
    numGuests: numGuests as number,
  };
  return {
    ok: true,
    material: {
      ...normalized,
      presentedFingerprint: buildCancellationFingerprint(normalized),
    },
  };
}

async function readCancellationMaterial(
  hotelId: string,
  reservationId: string,
): Promise<CancellationMaterialRead> {
  try {
    const { getReservation } = await import("@/lib/agents/reservations");
    const result = await getReservation(hotelId, reservationId);
    if (!result?.ok || !result.reservation) {
      return {
        ok: false,
        reason: result?.error === "PROVIDER_RESERVATION_NOT_FOUND" ? "not_found" : "read_error",
      };
    }
    return validateCancellationMaterial(result.reservation as Reservation, hotelId, reservationId);
  } catch {
    return { ok: false, reason: "read_error" };
  }
}

function buildCancellationMaterialFailureReply(
  lang: "es" | "en" | "pt",
  reason: Extract<CancellationMaterialRead, { ok: false }>["reason"],
): string {
  if (reason === "inactive") return buildCancelInactiveTargetReply(lang);
  if (lang === "pt") {
    return reason === "insufficient"
      ? "Não foi possível concluir a confirmação com os dados disponíveis da reserva. A autorização foi descartada."
      : "Não foi possível verificar a reserva no provedor. A autorização de cancelamento foi descartada.";
  }
  if (lang === "en") {
    return reason === "insufficient"
      ? "I cannot complete the confirmation with the available booking data. The authorization was discarded."
      : "I could not verify the booking with the provider. The cancellation authorization was discarded.";
  }
  return reason === "insufficient"
    ? "No puedo completar la confirmación con los datos disponibles de la reserva. Descarté la autorización."
    : "No pude verificar la reserva con el proveedor. Descarté la autorización de cancelación.";
}

function buildCancellationAuthorizationPreparationFailureReply(
  lang: "es" | "en" | "pt",
  failure: Extract<CancellationAuthorizationPreparation, { ok: false }>,
): string {
  if (failure.reason === "material" && failure.materialReason) {
    return buildCancellationMaterialFailureReply(lang, failure.materialReason);
  }
  if (failure.reason === "persistence") {
    if (lang === "pt") return "Não consegui registrar uma autorização segura para esse cancelamento. Nenhum cancelamento foi habilitado.";
    if (lang === "en") return "I couldn't record a safe authorization for that cancellation. No cancellation was enabled.";
    return "No pude registrar una autorización segura para esa cancelación. No quedó ninguna cancelación habilitada.";
  }
  if (failure.reason === "unauthorized") return buildCancelInactiveTargetReply(lang);
  return buildCancellationMaterialFailureReply(lang, "not_found");
}

function buildCancellationPreviewReply(
  lang: "es" | "en" | "pt",
  material: CancellationPreviewMaterial,
  prefix?: string,
): string {
  const roomType = localizeRoomType(material.roomType, lang);
  const checkIn = isoToDDMMYYYY(material.checkInDate) || material.checkInDate;
  const checkOut = isoToDDMMYYYY(material.checkOutDate) || material.checkOutDate;
  const lines = lang === "pt"
    ? [
        "Você está prestes a cancelar esta reserva:",
        "",
        `Código: ${material.reservationId}`,
        `Titular: ${material.guestName}`,
        `Quarto: ${roomType}`,
        `Entrada: ${checkIn}`,
        `Saída: ${checkOut}`,
        `Hóspedes: ${material.numGuests}`,
        "Status: Ativa",
        "",
        "Operação: cancelar esta reserva.",
        "",
        "Confirma o cancelamento?",
        "Responda CONFIRMAR.",
      ]
    : lang === "en"
      ? [
          "You are about to cancel this booking:",
          "",
          `Code: ${material.reservationId}`,
          `Guest: ${material.guestName}`,
          `Room: ${roomType}`,
          `Check-in: ${checkIn}`,
          `Check-out: ${checkOut}`,
          `Guests: ${material.numGuests}`,
          "Status: Active",
          "",
          "Operation: cancel this booking.",
          "",
          "Do you confirm the cancellation?",
          "Reply CONFIRMAR.",
        ]
      : [
          "Estás por cancelar esta reserva:",
          "",
          `Código: ${material.reservationId}`,
          `Titular: ${material.guestName}`,
          `Habitación: ${roomType}`,
          `Entrada: ${checkIn}`,
          `Salida: ${checkOut}`,
          `Huéspedes: ${material.numGuests}`,
          "Estado: Activa",
          "",
          "Operación: cancelar esta reserva.",
          "",
          "¿Confirmás la cancelación?",
          "Respondé CONFIRMAR.",
        ];
  return prefix ? [prefix, "", ...lines].join("\n") : lines.join("\n");
}

function buildModifyReservationCodeNotFoundReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "Não encontrei uma reserva ativa com esse código. Pode me passar outro código ou dizer a primeira, segunda ou terceira?"
    : lang === "en"
      ? "I could not find an active booking with that code. Could you share another code or say first, second, or third?"
      : "No encontré una reserva activa con ese código. ¿Podés pasarme otro código o decir primera, segunda o tercera?";
}

function buildModifyMissingPatchReply(lang: "es" | "en" | "pt"): string {
  return lang === "pt"
    ? "No detectei uma alteração concreta para aplicar. Me diga o que você quer mudar."
    : lang === "en"
      ? "I did not detect a concrete change to apply. Tell me what you want to modify."
      : "No detecté un cambio concreto para aplicar. Decime qué querés modificar.";
}

function validateModifySnapshot(
  lang: "es" | "en" | "pt",
  snapshot: ReservationSlotsStrict
): { ok: true } | { ok: false; message: string; nextField?: ModifyState["activeField"] } {
  if (snapshot.checkIn && snapshot.checkOut) {
    const dateCoherence = assessReservationDateCoherence(snapshot.checkIn, snapshot.checkOut);
    if (dateCoherence && !dateCoherence.ok) {
      return { ok: false, message: buildInvalidReservationDatesReply(lang, dateCoherence.reason) };
    }
  }
  const nextGuestCountNumber = Number.parseInt(String(snapshot.numGuests || ""), 10);
  const hasValidGuestCount = Number.isFinite(nextGuestCountNumber) && nextGuestCountNumber > 0;
  if (snapshot.roomType && hasValidGuestCount) {
    const capacity = maxGuestsFor(snapshot.roomType);
    if (capacity > 0 && nextGuestCountNumber > capacity) {
      return {
        ok: false,
        message: buildCreateDraftCapacityReply(lang, String(snapshot.roomType), nextGuestCountNumber),
        nextField: "roomType",
      };
    }
  }
  return { ok: true };
}

function buildModifyCandidateSnapshot(
  pre: PreLLMResult,
  target: ReservationReferenceTarget,
  explicitTurnSlots: Partial<ReservationSlotsStrict> = {},
  explicitDateRange?: Partial<Pick<ReservationSlotsStrict, "checkIn" | "checkOut">> | null,
): ReservationSlotsStrict {
  const boundReservationId =
    pre.st?.selectedReservationTarget?.reservationId ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st.activeReservationContext.reservationId
      : undefined);
  const accumulatedSlots =
    target.reservationId && target.reservationId === boundReservationId
      ? pre.st?.reservationSlots || {}
      : {};
  const hasExplicitGuests = explicitTurnSlots.numGuests != null;
  const hasAccumulatedGuests = Object.prototype.hasOwnProperty.call(accumulatedSlots, "numGuests");
  const numGuests = hasExplicitGuests
    ? explicitTurnSlots.numGuests
    : target.numGuests === null
      ? null
      : hasAccumulatedGuests
        ? accumulatedSlots.numGuests
        : target.numGuests;

  return {
    guestName: target.guestName ?? accumulatedSlots.guestName ?? explicitTurnSlots.guestName,
    roomType: explicitTurnSlots.roomType ?? accumulatedSlots.roomType ?? target.roomType,
    numGuests,
    checkIn: explicitDateRange?.checkIn ?? explicitTurnSlots.checkIn ?? accumulatedSlots.checkIn ?? target.checkIn,
    checkOut: explicitDateRange?.checkOut ?? explicitTurnSlots.checkOut ?? accumulatedSlots.checkOut ?? target.checkOut,
    locale: pre.lang,
  } as ReservationSlotsStrict;
}

async function persistModifyPreviewContext(
  pre: PreLLMResult,
  target: ReservationReferenceTarget,
  snapshot: ReservationSlotsStrict,
  supplementalLines: string[] = []
): Promise<string> {
  const actionableTarget = await resolveActionableModifyTarget(pre, target);
  if (!actionableTarget.ok) {
    await clearInvalidModifyExecutionContext(pre, target.reservationId);
    return buildModifyActionabilityFailureReply(pre.lang, actionableTarget);
  }
  const previewTarget = hydrateModifyPreviewTarget(pre, actionableTarget.target);
  const pendingPatch = buildModifyPreviewPatch(previewTarget, snapshot);
  if (!pendingPatch) return buildModifyMissingPatchReply(pre.lang);
  const { quoteReservationModification } = await import("@/lib/agents/reservations");
  const quote = await quoteReservationModification(pre.msg.hotelId, previewTarget.reservationId!, {
    roomType: pendingPatch.roomType,
    numGuests: pendingPatch.numGuests,
    checkIn: pendingPatch.checkIn,
    checkOut: pendingPatch.checkOut,
  });
  if (!quote.available) {
    return pre.lang === "es"
      ? "No puedo cotizar este cambio con disponibilidad actual. La reserva no fue modificada."
      : "I cannot quote this change with current availability. The booking was not modified.";
  }
  const previewPersistenceAuthority = await resolveActionableModifyTarget(pre, target);
  if (!previewPersistenceAuthority.ok) {
    await clearInvalidModifyExecutionContext(pre, target.reservationId);
    return buildModifyActionabilityFailureReply(pre.lang, previewPersistenceAuthority);
  }
  Object.assign(pendingPatch, {
    quoteId: quote.quoteId,
    quoteVersion: quote.quoteVersion,
    priceTotal: quote.priceTotal,
    pricePerNight: quote.pricePerNight,
    currency: quote.currency,
  });
  await persistModifyExecutionContext(pre, previewTarget.reservationId, {
    reservationSlots: snapshot,
    modifyState: buildModifyPreviewState(pendingPatch),
    lastProposal: null,
    pendingAvailabilityVerification: null,
    salesStage: "close",
    conversationStage: "reservation_confirmed",
    updatedBy: "ai",
  } as any);
  const previousPrice = Number((previewTarget as any).priceTotal);
  const hasPreviousPrice = Number.isFinite(previousPrice) && previousPrice >= 0;
  const hasNightlyRate = supplementalLines.some((line) => /tarifa por noche|price per night|tarifa por noite/i.test(line));
  const priceLines = pre.lang === "es"
    ? [
        hasPreviousPrice ? `- Precio anterior: ${previousPrice} ${quote.currency}` : null,
        `- Nuevo precio total: ${quote.priceTotal} ${quote.currency}`,
        quote.pricePerNight != null && !hasNightlyRate ? `- Tarifa por noche: ${quote.pricePerNight} ${quote.currency}` : null,
      ].filter((line): line is string => Boolean(line))
    : [`- New total: ${quote.priceTotal} ${quote.currency}`];
  return buildModifyPreviewReply(pre.lang, previewTarget, snapshot, [...supplementalLines, ...priceLines]);
}

function extractModifyAvailabilitySupplementalLines(
  text: string,
  lang: "es" | "en" | "pt"
): string[] {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/confirm[aá]s la reserva|respond[eé].*confirmar|do you confirm the booking|responda .*confirmar/i.test(line));
  const supplemental: string[] = [];
  for (const line of lines) {
    if (/tarifa por noche|price per night|tarifa por noite/i.test(line)) {
      const availabilityMatch = line.match(
        /(tengo|i have|tenho)\s+(.+?)\s+disponible|available|disponivel/i
      );
      if (availabilityMatch?.[2]) {
        const availableRoomType = availabilityMatch[2].trim();
        supplemental.push(
          lang === "pt"
            ? `- Disponibilidade: ${availableRoomType} disponível`
            : lang === "en"
              ? `- Availability: ${availableRoomType} available`
              : `- Disponibilidad: ${availableRoomType} disponible`
        );
      }
      const rateMatch = line.match(/(tarifa por noche|price per night|tarifa por noite):\s*(.+?)(?:\.\s*total|$)/i);
      if (rateMatch?.[2]) {
        supplemental.push(
          lang === "pt"
            ? `- Tarifa por noite: ${rateMatch[2].trim()}`
            : lang === "en"
              ? `- Rate per night: ${rateMatch[2].trim()}`
              : `- Tarifa por noche: ${rateMatch[2].trim()}`
        );
      }
    } else if (/total\s+\d+\s+noche|total\s+\d+\s+noches|total\s+\d+\s+night|total\s+\d+\s+nights/i.test(line)) {
      supplemental.push(`- ${line}`);
    }
  }
  return supplemental;
}

async function buildModifyDatesPreviewWithAvailability(
  pre: PreLLMResult,
  target: ReservationReferenceTarget,
  snapshot: ReservationSlotsStrict
): Promise<{ finalText: string; nextSlots: ReservationSlotsStrict; needsHandoff: boolean }> {
  const res = await runAvailabilityCheck(pre, snapshot, snapshot.checkIn!, snapshot.checkOut!);
  const mergedSnapshot = {
    ...snapshot,
    ...(res.nextSlots || {}),
    locale: pre.lang,
  } as ReservationSlotsStrict;
  const supplementalLines = extractModifyAvailabilitySupplementalLines(res.finalText, pre.lang);
  const finalText = await persistModifyPreviewContext(pre, target, mergedSnapshot, supplementalLines);
  return { finalText, nextSlots: mergedSnapshot, needsHandoff: Boolean(res.needsHandoff) };
}

function resolveCurrentModifyPreviewTarget(pre: PreLLMResult): ReservationReferenceTarget | null {
  if (pre.st?.activeReservationContext?.kind === "reservation") {
    const activeTarget = getReservationReferenceTargetById(pre.st, pre.st.activeReservationContext.reservationId);
    if (activeTarget) return activeTarget;
  }
  if (pre.st?.selectedReservationTarget?.reservationId) {
    const selectedTarget = getReservationReferenceTargetById(pre.st, pre.st.selectedReservationTarget.reservationId);
    if (selectedTarget) return selectedTarget;
  }
  return resolveSingleActionableReservationTarget(pre.st);
}

function buildConversationFocus(subFlow: ConversationFocus["subFlow"]): ConversationFocus {
  return {
    domain: "reservation",
    subFlow,
    active: true,
    updatedAt: safeNowISO(),
  };
}

function getConversationFocus(state?: Partial<{
  conversationFocus?: ConversationFocus | null;
  activeFlow?: string | null;
  desiredAction?: string | null;
}> | null): ConversationFocus | null {
  const explicit = state?.conversationFocus;
  if (explicit?.domain === "reservation" && explicit.active && explicit.subFlow) {
    return explicit;
  }
  if (state?.desiredAction === "cancel" || state?.activeFlow === "cancel_reservation") {
    return buildConversationFocus("cancel");
  }
  if (state?.desiredAction === "modify" || state?.activeFlow === "modify_reservation") {
    return buildConversationFocus("modify");
  }
  if (state?.desiredAction === "create" || state?.activeFlow === "reservation") {
    return buildConversationFocus("create");
  }
  return null;
}

function shouldSwitchFlow(
  currentFocus: ConversationFocus | null,
  nextFlow: ConversationFocus["subFlow"] | null
): boolean {
  return Boolean(currentFocus?.active && nextFlow && currentFocus.subFlow !== nextFlow);
}

function buildModifyFieldPrompt(lang: "es" | "en" | "pt", activeField: ModifyState["activeField"]): string {
  if (activeField === "dates") return buildAskNewDates(lang);
  if (activeField === "guests") {
    return lang === "es"
      ? "¿Cuál sería la nueva cantidad de huéspedes?"
      : lang === "pt"
        ? "Qual seria a nova quantidade de hóspedes?"
        : "What would be the new number of guests?";
  }
  return lang === "es"
    ? "¿Qué tipo de habitación querés ahora?"
    : lang === "pt"
      ? "Qual tipo de quarto você quer agora?"
      : "Which room type would you like now?";
}

type CreateFlowMissingField = "checkIn" | "checkOut" | "numGuests" | "roomType" | "guestName" | null;
type CreateDraftConsistencyResult =
  | { valid: true; sanitizedSlots: ReservationSlotsStrict }
  | {
      valid: false;
      reason: "room_capacity" | "date_coherence" | "invalid_calendar_date" | "past_checkin";
      sanitizedSlots: ReservationSlotsStrict;
      message: string;
    };

function getNextCreateFlowMissingField(slots: ReservationSlotsStrict): CreateFlowMissingField {
  if (!slots.checkIn) return "checkIn";
  if (!slots.checkOut) return "checkOut";
  if (!slots.numGuests) return "numGuests";
  if (!slots.roomType) return "roomType";
  if (!isSafeGuestName(slots.guestName || "")) return "guestName";
  return null;
}

function getCreateFlowMissingFields(slots: ReservationSlotsStrict): CreateFlowMissingField[] {
  const missing: CreateFlowMissingField[] = [];
  if (!slots.checkIn) missing.push("checkIn");
  if (!slots.checkOut) missing.push("checkOut");
  if (!slots.numGuests) missing.push("numGuests");
  if (!slots.roomType) missing.push("roomType");
  if (!isSafeGuestName(slots.guestName || "")) missing.push("guestName");
  return missing;
}

function buildCreateFlowPrompt(
  lang: "es" | "en" | "pt",
  missingField: CreateFlowMissingField,
  channel: ChannelMessage["channel"] = "web",
  slots?: ReservationSlotsStrict
): string {
  if (channel === "email" && slots) {
    const missing = getCreateFlowMissingFields(slots).filter((slot): slot is Exclude<CreateFlowMissingField, null> => Boolean(slot));
    if (missing.length >= 2) {
      return buildReservationMissingQuestion(missing, lang, "email", false);
    }
  }
  if (missingField === "checkIn" || missingField === "checkOut") return buildAskMissingDate(lang, missingField, "create");
  if (missingField === "numGuests") return buildAskGuests(lang);
  if (missingField === "guestName") return buildAskGuestName(lang);
  return lang === "es"
    ? "Seguimos con tu reserva. ¿Qué tipo de habitación querés?"
    : lang === "pt"
      ? "Seguimos com a sua reserva. Que tipo de quarto você quer?"
      : "We are still working on your booking. Which room type would you like?";
}

function buildCreateDraftCapacityReply(
  lang: "es" | "en" | "pt",
  roomType: string,
  guests: number
): string {
  const localizedRoom = localizeRoomType(roomType, lang);
  const suggestions = [
    { roomType: "double", capacity: 2 },
    { roomType: "triple", capacity: 3 },
    { roomType: "quadruple", capacity: 4 },
  ]
    .filter((item) => guests <= item.capacity)
    .map((item) => localizeRoomType(item.roomType, lang))
    .slice(0, 2);

  const suggestionText =
    suggestions.length === 0
      ? lang === "pt"
        ? "mais de um quarto"
        : lang === "en"
          ? "more than one room"
          : "más de una habitación"
      : suggestions.length === 1
        ? `${suggestions[0]} ${lang === "pt" ? "ou" : lang === "en" ? "or" : "o"} ${lang === "pt" ? "mais de um quarto" : lang === "en" ? "more than one room" : "más de una habitación"
        }`
        : `${suggestions[0]}, ${suggestions[1]} ${lang === "pt" ? "ou" : lang === "en" ? "or" : "o"
        } ${lang === "pt" ? "mais de um quarto" : lang === "en" ? "more than one room" : "más de una habitación"}`;

  return lang === "pt"
    ? `Um quarto ${localizedRoom} não comporta ${formatGuestCountLabel(guests, lang)}. Quer mudar para ${suggestionText}?`
    : lang === "en"
      ? `A ${localizedRoom} room does not fit ${formatGuestCountLabel(guests, lang)}. Do you want to switch to ${suggestionText}?`
      : `Una habitación ${localizedRoom} no admite ${formatGuestCountLabel(guests, lang)}. ¿Querés cambiar a ${suggestionText}?`;
}

function validateCreateDraftConsistency(
  lang: "es" | "en" | "pt",
  slots: ReservationSlotsStrict
): CreateDraftConsistencyResult {
  const sanitizedSlots = { ...slots };
  const invalidCheckIn = Boolean(slots.checkIn && !normalizeReservationCalendarDate(slots.checkIn));
  const invalidCheckOut = Boolean(slots.checkOut && !normalizeReservationCalendarDate(slots.checkOut));
  if (invalidCheckIn || invalidCheckOut) {
    if (invalidCheckIn) delete sanitizedSlots.checkIn;
    if (invalidCheckOut) delete sanitizedSlots.checkOut;
    const invalidField = invalidCheckIn ? "checkIn" : "checkOut";
    return {
      valid: false,
      reason: "invalid_calendar_date",
      sanitizedSlots,
      message: buildInvalidCreateCalendarDateReply(lang, invalidField),
    };
  }
  if (slots.checkIn && isPastReservationCheckInISO(slots.checkIn)) {
    const rejectedCheckIn = slots.checkIn;
    delete sanitizedSlots.checkIn;
    delete sanitizedSlots.checkOut;
    return {
      valid: false,
      reason: "past_checkin",
      sanitizedSlots,
      message: buildPastReservationCheckInPrompt(lang, rejectedCheckIn),
    };
  }
  const dateCoherence = assessReservationDateCoherence(slots.checkIn, slots.checkOut);
  if (dateCoherence && !dateCoherence.ok) {
    delete sanitizedSlots.checkIn;
    delete sanitizedSlots.checkOut;
    return {
      valid: false,
      reason: "date_coherence",
      sanitizedSlots,
      message: buildInvalidReservationDatesReply(lang, dateCoherence.reason),
    };
  }

  const guests = Number.parseInt(String(slots.numGuests || ""), 10);
  const hasValidGuests = Number.isFinite(guests) && guests > 0;
  if (slots.roomType && hasValidGuests) {
    const capacity = maxGuestsFor(slots.roomType);
    if (capacity > 0 && guests > capacity) {
      delete sanitizedSlots.roomType;
      return {
        valid: false,
        reason: "room_capacity",
        sanitizedSlots,
        message: buildCreateDraftCapacityReply(lang, slots.roomType, guests),
      };
    }
  }

  return { valid: true, sanitizedSlots };
}

type AvailabilityInquiryMissingField = "roomType" | "checkIn" | "checkOut" | null;

function getNextAvailabilityInquiryMissingField(slots: ReservationSlotsStrict): AvailabilityInquiryMissingField {
  if (!slots.roomType) return "roomType";
  if (!slots.checkIn) return "checkIn";
  if (!slots.checkOut) return "checkOut";
  return null;
}

function buildAvailabilityInquiryPrompt(
  lang: "es" | "en" | "pt",
  missingField: AvailabilityInquiryMissingField
): string {
  if (missingField === "checkIn" || missingField === "checkOut") {
    return buildAskMissingDate(lang, missingField, "create");
  }
  return lang === "es"
    ? "¿Cuál es el tipo de habitación?"
    : lang === "pt"
      ? "Qual é o tipo de quarto?"
      : "What is the room type?";
}

function isExplicitCreateReservationIntent(text: string): boolean {
  const normalizedReservationIntent = normalizeReservationIntent(text || "");
  const normalizedText = normalizedReservationIntent.normalizedText;
  return (
    /\b(reserv(?:ar|a|o|emos)?|reserva(?:la|lo)?|book(?:ing)?|book\s+it)\b/i.test(normalizedText) &&
    normalizedReservationIntent.kind !== "modify" &&
    normalizedReservationIntent.kind !== "cancel"
  );
}

function normalizeAvailabilityInquiryText(text: string): string {
  return normalizeReferenceText(text || "")
    .replace(/\bdiponible\b/g, "disponible")
    .replace(/\bdisponiblidad\b/g, "disponibilidad")
    .replace(/\bdisponivilidad\b/g, "disponibilidad");
}

function isAvailabilityInquiryIntent(text: string): boolean {
  const normalizedText = normalizeAvailabilityInquiryText(text || "");
  if (!normalizedText) return false;
  if (isExplicitCreateReservationIntent(text)) return false;
  const mentionsAvailability = /\b(disponibil\w*|disponible|availability|available)\b/.test(normalizedText);
  const mentionsReservationInventory =
    /\b(habitacion|room|quarto|single|doble|double|triple|suite|cuadruple|quadruple|check-?in|check-?out|sabado|domingo|lunes|martes|miercoles|jueves|viernes)\b/.test(normalizedText) ||
    /\b\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b/.test(normalizedText);
  return (
    (mentionsAvailability && mentionsReservationInventory) ||
    /\b(disponibil\w*|availability)\b/.test(normalizedText) ||
    /\b(hay|tienen?|have|is there|do you have)\b.*\b(lugar|place|room|habitacion|habitacion)\b/.test(normalizedText)
  );
}

function isExplicitPureAvailabilityInquiryIntent(text: string): boolean {
  const normalizedIntent = normalizeReservationIntent(text || "");
  if (normalizedIntent.kind === "modify" || normalizedIntent.kind === "cancel") return false;
  if (isExplicitCreateReservationIntent(text)) return false;
  return isAvailabilityInquiryIntent(text);
}

function isAvailabilityInquiryActive(pre: Pick<PreLLMResult, "st" | "prevCategory">): boolean {
  if (pre.st?.salesStage === "quote" || pre.st?.salesStage === "close") return false;
  return pre.prevCategory === "availability_inquiry" || pre.st?.lastCategory === "availability_inquiry";
}

function buildAvailabilityInquiryFollowup(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "Si querés reservar, después puedo ayudarte a completar la reserva."
    : lang === "pt"
      ? "Se você quiser reservar, depois posso ajudar a completar a reserva."
      : "If you'd like to book it, I can help you complete the booking next.";
}

function buildAvailabilityInquiryCreateClarification(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "Si querés avanzar con la reserva, decime por favor “quiero reservar” y te ayudo a completarla."
    : lang === "pt"
      ? "Se quiser avançar com a reserva, diga por favor “quero reservar” e eu ajudo a completar."
      : 'If you want to move forward with the booking, please say “I want to book” and I will help you complete it.';
}

function offeredAvailabilityInquiryCreateFollowup(
  lcHistory: (HumanMessage | AIMessage)[]
): boolean {
  for (let i = lcHistory.length - 1; i >= 0 && i >= lcHistory.length - 4; i--) {
    const m = lcHistory[i];
    if (!(m instanceof AIMessage)) continue;
    const text = normalizeReferenceText(String((m as any).content || ""));
    if (
      /si queres reservar/.test(text) ||
      /puedo ayudarte a completar la reserva/.test(text) ||
      /se voce quiser reservar/.test(text) ||
      /posso ajudar a completar a reserva/.test(text) ||
      /if youd like to book it/.test(text) ||
      /i can help you complete the booking next/.test(text)
    ) {
      return true;
    }
  }
  return false;
}

function isAvailabilityInquiryCreateAdvanceIntent(
  text: string,
  _lang: "es" | "en" | "pt"
): boolean {
  const normalizedIntent = normalizeReservationIntent(text || "");
  if (
    normalizedIntent.kind === "modify" ||
    normalizedIntent.kind === "cancel" ||
    normalizedIntent.kind === "deny_confirm"
  ) {
    return false;
  }
  if (isExplicitCreateReservationIntent(text)) return true;
  return false;
}

function shouldStartCreateFromAvailabilityInquiry(
  pre: Pick<PreLLMResult, "st" | "prevCategory" | "lcHistory" | "lang">,
  text: string
): boolean {
  if (!isAvailabilityInquiryActive(pre)) return false;
  if (!offeredAvailabilityInquiryCreateFollowup(pre.lcHistory)) return false;
  return isAvailabilityInquiryCreateAdvanceIntent(text, pre.lang);
}

function isAvailabilityInquiryAmbiguousAdvanceReply(
  pre: Pick<PreLLMResult, "st" | "prevCategory" | "lcHistory" | "lang">,
  text: string
): boolean {
  if (!isAvailabilityInquiryActive(pre)) return false;
  if (!offeredAvailabilityInquiryCreateFollowup(pre.lcHistory)) return false;
  if (isExplicitCreateReservationIntent(text)) return false;
  const normalizedIntent = normalizeReservationIntent(text || "");
  if (normalizedIntent.kind === "modify" || normalizedIntent.kind === "cancel" || normalizedIntent.kind === "deny_confirm") {
    return false;
  }
  const normalized = normalizeReferenceText(text || "");
  return (
    normalizedIntent.kind === "confirm" ||
    normalizedIntent.kind === "affirmative" ||
    /\b(ok|okay|dale|vamos|listo|seguimos|continuemos|continuar|adelante|yes|sure|sim|bora|fechado)\b/.test(normalized)
  );
}

async function persistAvailabilityInquiry(
  pre: PreLLMResult,
  slots: ReservationSlotsStrict
): Promise<void> {
  const patch = {
    reservationSlots: {
      ...(pre.st?.reservationSlots || {}),
      ...slots,
      locale: pre.lang,
    },
    lastProposal: null,
    pendingAvailabilityVerification: null,
    activeReservationContext: null,
    conversationFocus: null,
    activeFlow: null,
    desiredAction: undefined,
    salesStage: "qualify",
    lastCategory: "availability_inquiry",
    updatedBy: "ai",
  };
  labC05Log(pre, "state-request", "persistAvailabilityInquiry", () => ({ patch: labC05State(patch) }));
  let result;
  try {
    result = await updateConversationState(pre.msg.hotelId, pre.conversationId, patch, "persistAvailabilityInquiry");
  } finally {
    labC05StateResult(pre, "persistAvailabilityInquiry", result);
  }
}

function isCreateStateReadyForQuote(slots: ReservationSlotsStrict): boolean {
  return Boolean(
    slots.checkIn &&
    slots.checkOut &&
    slots.numGuests &&
    slots.roomType &&
    isSafeGuestName(slots.guestName || "")
  );
}

function resolveReservationFastPathSubFlow(pre: PreLLMResult, userText?: string): "create" | "modify" {
  const currentFocus = getConversationFocus(pre.st);
  const normalizedIntent = normalizeReservationIntent(userText || "");
  const looksExplicitCreate =
    /\b(reserv(ar|a|o)?|book(?:ing)?)\b/i.test(String(userText || "")) &&
    normalizedIntent.kind !== "modify" &&
    normalizedIntent.kind !== "cancel";
  const createTurnSlots = extractSlotsFromText(String(userText || ""), pre.lang);
  const hasCreatePayload =
    Boolean(createTurnSlots.checkIn && createTurnSlots.checkOut) &&
    Boolean(
      createTurnSlots.roomType ||
      createTurnSlots.numGuests ||
      isSafeGuestName(createTurnSlots.guestName || "")
    );
  if (looksExplicitCreate && hasCreatePayload) return "create";
  if (currentFocus?.subFlow === "create") return "create";
  if (currentFocus?.subFlow === "modify") return "modify";
  if (userText && normalizedIntent.kind === "modify") return "modify";
  if (pre.st?.desiredAction === "create" || pre.st?.activeFlow === "reservation") return "create";
  if (pre.inModifyMode || pre.prevCategory === "modify_reservation") return "modify";
  return "create";
}

function shouldAppendFocusContinuation(
  pre: PreLLMResult,
  focus: ConversationFocus | null,
  options: {
    isLateralTurn: boolean;
    turnHasReservationData: boolean;
  }
): boolean {
  if (!options.isLateralTurn) return false;
  if (!focus?.active) return false;
  if (focus.subFlow !== "create" && focus.subFlow !== "modify") return false;
  if (focus.subFlow === "create") return false;
  if (options.turnHasReservationData) return false;
  return true;
}

function buildFocusContinuationPrompt(
  pre: PreLLMResult,
  focus: ConversationFocus | null,
  nextSlots: ReservationSlotsStrict
): string | null {
  if (!focus?.active) return null;
  if (focus.subFlow === "create") {
    const knownSlots = mergeReservationSlots(pre.st?.reservationSlots, pre.currSlots, nextSlots);
    const missingField = getNextCreateFlowMissingField(knownSlots);
    if (!missingField) return null;
    const prompt = buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, knownSlots as ReservationSlotsStrict);
    return pre.lang === "es"
      ? `Para seguir con la reserva, ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`
      : pre.lang === "pt"
        ? `Para seguir com a reserva, ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`
        : `To continue with the booking, ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`;
  }
  if (focus.subFlow === "modify") {
    const activeField = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
    const canonicalTargetId =
      pre.st?.selectedReservationTarget?.reservationId ||
      (pre.st?.activeReservationContext?.kind === "reservation"
        ? pre.st.activeReservationContext.reservationId
        : undefined);
    const canonicalRecord = canonicalTargetId
      ? buildReservationCanonicalState(pre.st).byId.get(canonicalTargetId)
      : undefined;
    const derivedSlots = {
      ...(pre.st?.reservationSlots || {}),
      ...(nextSlots || {}),
    } as ReservationSlotsStrict;
    const menuSlots = (canonicalRecord
      ? {
        guestName: canonicalRecord.guestName || derivedSlots.guestName,
        roomType: canonicalRecord.roomType || derivedSlots.roomType,
        checkIn: canonicalRecord.checkIn || derivedSlots.checkIn,
        checkOut: canonicalRecord.checkOut || derivedSlots.checkOut,
        numGuests: canonicalRecord.numGuests || derivedSlots.numGuests,
        locale: pre.lang,
      }
      : derivedSlots) as ReservationSlotsStrict;
    const prompt = activeField
      ? buildModifyFieldPrompt(pre.lang, activeField)
      : buildModifyOptionsMenu(pre.lang, {
        ...menuSlots,
      } as ReservationSlotsStrict, canonicalTargetId);
    return pre.lang === "es"
      ? `Para seguir con la modificación, ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`
      : pre.lang === "pt"
        ? `Para seguir com a alteração, ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`
        : `To continue with the change, ${prompt.charAt(0).toLowerCase()}${prompt.slice(1)}`;
  }
  return null;
}

async function persistCreateLateralCategoryIfNeeded(
  pre: PreLLMResult,
  rawTurnText: string,
  dominantTurnDomain: ReturnType<typeof detectDominantTurnDomain>,
  nextCategory: string | null | undefined,
  categoryPatchEligible?: boolean,
  onPatchRequested?: (category: string) => void,
  decisionId?: string,
): Promise<void> {
  if (!nextCategory) return;
  if (!(categoryPatchEligible ?? canPersistCanonicalLateralCategory(pre, rawTurnText, dominantTurnDomain))) return;
  const isLateralCategory =
    nextCategory === "amenities_info" ||
    nextCategory === "checkin_info" ||
    nextCategory === "checkout_info" ||
    nextCategory === "retrieval_based" ||
    nextCategory === "cancellation_policy";
  if (!isLateralCategory) return;
  onPatchRequested?.(nextCategory);
  const patch = { lastCategory: nextCategory, updatedBy: "ai" } as const;
  if (decisionId) await updateConversationState(pre.msg.hotelId, pre.conversationId, patch, { decisionId });
  else await updateConversationState(pre.msg.hotelId, pre.conversationId, patch);
}

function canPersistCanonicalLateralCategory(
  pre: PreLLMResult,
  rawTurnText: string,
  dominantTurnDomain: ReturnType<typeof detectDominantTurnDomain>,
): boolean {
  if (!isCreateContextActive(pre)) return false;
  const lateralTurnHasReservationData = Boolean(
    extractSlotsFromText(rawTurnText, pre.lang).checkIn ||
    extractSlotsFromText(rawTurnText, pre.lang).checkOut ||
    extractSlotsFromText(rawTurnText, pre.lang).roomType ||
    extractSlotsFromText(rawTurnText, pre.lang).numGuests ||
    looksLikeName(rawTurnText) ||
    extractRawOrderedDateRange(rawTurnText)?.checkIn
  );
  const isLateralDominant =
    dominantTurnDomain.dominant === "faq" || dominantTurnDomain.dominant === "policies";
  return isLateralDominant && !lateralTurnHasReservationData;
}

function isCreateContextActive(pre: PreLLMResult): boolean {
  const focus = getConversationFocus(pre.st);
  return Boolean(
    !pre.inModifyMode &&
      (pre.st?.activeFlow === "reservation" ||
        pre.st?.desiredAction === "create" ||
        pre.prevCategory === "reservation" ||
        focus?.subFlow === "create")
  );
}

function readCreateLateralReservationData(rawTurnText: string, lang: PreLLMResult["lang"]) {
  const extracted = extractSlotsFromText(rawTurnText, lang);
  return {
    slot: Boolean(extracted.checkIn || extracted.checkOut || extracted.roomType || extracted.numGuests),
    extractedGuestName: Boolean(extracted.guestName),
    nameLike: looksLikeName(rawTurnText),
    orderedDates: Boolean(extractRawOrderedDateRange(rawTurnText)?.checkIn),
  };
}

function isPureLateralTurnWhileCreateActive(
  pre: PreLLMResult,
  rawTurnText: string,
  dominantTurnDomain: ReturnType<typeof detectDominantTurnDomain>
): boolean {
  return isPureCreateLateral({
    createContext: isCreateContextActive(pre),
    dominantDomain: dominantTurnDomain.dominant,
    reservationData: readCreateLateralReservationData(rawTurnText, pre.lang),
  });
}

function buildDelegatedCreateFailsafeReply(
  lang: "es" | "en" | "pt",
  subject: LateralQuestion["subject"]
): { category: "amenities_info" | "checkin_info" | "checkout_info"; text: string } | null {
  if (subject === "wifi") {
    return {
      category: "amenities_info",
      text:
        lang === "pt"
          ? "Sim, contamos com Wi-Fi no hotel. Se quiser, confirmo a rede e os dados de acesso com a recepção."
          : lang === "en"
            ? "Yes, we have Wi-Fi at the hotel. If you want, I can confirm the network and access details with reception."
            : "Sí, contamos con Wi-Fi en el hotel. Si querés, confirmo la red y los datos de acceso con recepción.",
    };
  }
  if (subject === "parking") {
    return {
      category: "amenities_info",
      text:
        lang === "pt"
          ? "O estacionamento está sujeito à disponibilidade. Se quiser, confirmo o acesso e a operativa com a recepção."
          : lang === "en"
            ? "Parking is subject to availability. If you want, I can confirm access and current parking details with reception."
            : "El estacionamiento está sujeto a disponibilidad. Si querés, confirmo el acceso y la operativa con recepción.",
    };
  }
  if (subject === "checkin") {
    return {
      category: "checkin_info",
      text:
        lang === "pt"
          ? "Posso confirmar o horário de check-in com a recepção."
          : lang === "en"
            ? "I can confirm the check-in time with reception."
            : "Puedo confirmar el horario de check-in con recepción.",
    };
  }
  if (subject === "checkout") {
    return {
      category: "checkout_info",
      text:
        lang === "pt"
          ? "Posso confirmar o horário de check-out com a recepção."
          : lang === "en"
            ? "I can confirm the check-out time with reception."
            : "Puedo confirmar el horario de check-out con recepción.",
    };
  }
  return null;
}

async function persistCreateDraft(pre: PreLLMResult, slots: ReservationSlotsStrict): Promise<void> {
  const patch = {
    reservationSlots: {
      ...(pre.st?.reservationSlots || {}),
      ...slots,
      locale: pre.lang,
    },
    lastProposal: null,
    pendingAvailabilityVerification: null,
    selectedReservationTarget: null,
    modifyState: null,
    conversationFocus: buildConversationFocus("create"),
    activeReservationContext: buildDraftReservationContext("collecting"),
    activeFlow: "reservation",
    desiredAction: "create",
    salesStage: "qualify",
    lastCategory: "reservation",
    updatedBy: "ai",
  };
  labC05Log(pre, "state-request", "persistCreateDraft", () => ({ patch: labC05State(patch) }));
  let result;
  try {
    result = await updateConversationState(pre.msg.hotelId, pre.conversationId, patch, "persistCreateDraft");
  } finally {
    labC05StateResult(pre, "persistCreateDraft", result);
  }
}

async function persistCreateDraftSnapshot(pre: PreLLMResult, slots: ReservationSlotsStrict): Promise<void> {
  const patch = {
    reservationSlots: {
      ...slots,
      locale: pre.lang,
    },
    lastProposal: null,
    pendingAvailabilityVerification: null,
    selectedReservationTarget: null,
    modifyState: null,
    conversationFocus: buildConversationFocus("create"),
    activeReservationContext: buildDraftReservationContext("collecting"),
    activeFlow: "reservation",
    desiredAction: "create",
    salesStage: "qualify",
    lastCategory: "reservation",
    updatedBy: "ai",
  };
  labC05Log(pre, "state-request", "persistCreateDraftSnapshot", () => ({ patch: labC05State(patch) }));
  let result;
  try {
    result = await updateConversationState(pre.msg.hotelId, pre.conversationId, patch, "persistCreateDraftSnapshot");
  } finally {
    labC05StateResult(pre, "persistCreateDraftSnapshot", result);
  }
}

function isModifyExecutionActive(pre: PreLLMResult): boolean {
  const focus = getConversationFocus(pre.st);
  return Boolean(
    pre.inModifyMode ||
    focus?.subFlow === "modify" ||
    pre.st?.desiredAction === "modify" ||
    pre.st?.activeFlow === "modify_reservation" ||
    pre.prevCategory === "modify_reservation"
  );
}

function getModifyExecutionReservationId(
  pre: PreLLMResult,
  reservationReference?: ReservationReferenceResolution | null,
  resolvedModifyTarget?: ReservationReferenceTarget | null
): string | undefined {
  return (
    (resolvedModifyTarget?.kind === "reservation" ? resolvedModifyTarget.reservationId : undefined) ||
    (reservationReference?.status === "resolved" && reservationReference.target.kind === "reservation"
      ? reservationReference.target.reservationId
      : undefined) ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st?.activeReservationContext?.reservationId
      : undefined) ||
    pre.st?.selectedReservationTarget?.reservationId
  );
}

async function persistModifyExecutionContext(
  pre: PreLLMResult,
  reservationId: string | undefined,
  patch: Record<string, any> = {}
): Promise<void> {
  if (!reservationId) return;
  await updateConversationState(pre.msg.hotelId, pre.conversationId, {
    conversationFocus: buildConversationFocus("modify"),
    activeReservationContext: buildFocusedReservationContext(reservationId, "confirmed"),
    selectedReservationTarget: buildSelectedReservationTargetFromReference(reservationId, "active_focus", "weak"),
    activeFlow: "modify_reservation",
    desiredAction: "modify",
    lastCategory: "modify_reservation",
    updatedBy: "ai",
    ...patch,
  } as any);
}

function buildInvalidUpdatedReservationReply(lang: "es" | "en" | "pt"): string {
  if (lang === "pt") return "Não consegui validar a reserva atualizada. A alteração não foi confirmada.";
  if (lang === "en") return "I couldn't validate the updated booking. The change was not confirmed.";
  return "No pude validar la reserva actualizada. La modificación no se confirmó.";
}

function buildModifySuccessReply(lang: "es" | "en" | "pt", updated: Reservation): string {
  const roomType = localizeRoomType(updated.roomType, lang);
  const checkIn = isoToDDMMYYYY(updated.checkInDate) || updated.checkInDate;
  const checkOut = isoToDDMMYYYY(updated.checkOutDate) || updated.checkOutDate;
  const currency = String(updated.currency || "").trim().toUpperCase();
  const total = typeof updated.priceTotal === "number"
    ? `${updated.priceTotal}${currency ? ` ${currency}` : ""}`
    : undefined;
  const currencyOnly = !total && currency ? currency : undefined;

  if (lang === "pt") {
    return [
      `✅ Reserva ${updated.reservationId} atualizada com sucesso.`,
      `- Código: ${updated.reservationId}`,
      `- Nome: ${updated.guestName}`,
      `- Quarto: ${roomType}`,
      `- Check-in: ${checkIn}`,
      `- Check-out: ${checkOut}`,
      updated.numGuests != null ? `- Hóspedes: ${updated.numGuests}` : "",
      total ? `- Total: ${total}` : "",
      currencyOnly ? `- Moeda: ${currencyOnly}` : "",
    ].filter(Boolean).join("\n");
  }
  if (lang === "en") {
    return [
      `✅ Booking ${updated.reservationId} updated successfully.`,
      `- Code: ${updated.reservationId}`,
      `- Name: ${updated.guestName}`,
      `- Room: ${roomType}`,
      `- Check-in: ${checkIn}`,
      `- Check-out: ${checkOut}`,
      updated.numGuests != null ? `- Guests: ${updated.numGuests}` : "",
      total ? `- Total: ${total}` : "",
      currencyOnly ? `- Currency: ${currencyOnly}` : "",
    ].filter(Boolean).join("\n");
  }
  return [
    `✅ Modificada ${updated.reservationId}.`,
    `- Código: ${updated.reservationId}`,
    `- Nombre: ${updated.guestName}`,
    `- Habitación: ${roomType}`,
    `- Check-in: ${checkIn}`,
    `- Check-out: ${checkOut}`,
    updated.numGuests != null ? `- Huéspedes: ${updated.numGuests}` : "",
    total ? `- Total: ${total}` : "",
    currencyOnly ? `- Moneda: ${currencyOnly}` : "",
  ].filter(Boolean).join("\n");
}

async function executeModifyReservationWithSnapshot(
  pre: PreLLMResult,
  reservationId: string,
  snapshot: ReservationSlotsStrict
): Promise<string> {
  const actionableTarget = await resolveActionableModifyTarget(
    pre,
    getReservationReferenceTargetById(pre.st, reservationId)
  );
  if (!actionableTarget.ok) {
    await clearInvalidModifyExecutionContext(pre, reservationId);
    return buildModifyActionabilityFailureReply(pre.lang, actionableTarget);
  }
  const { modifyReservation } = await import("@/lib/agents/reservations");
  const quote = pre.st?.modifyState?.pendingPatch;
  let mod: any;
  try {
    mod = await modifyReservation(pre.msg.hotelId, reservationId, {
      roomType: quote?.roomType,
      numGuests: quote?.numGuests,
      checkIn: quote?.checkIn,
      checkOut: quote?.checkOut,
      quoteId: quote?.quoteId,
      quoteVersion: quote?.quoteVersion,
    } as any, pre.msg.channel);
  } catch (error) {
    if (/QUOTE_STALE|QUOTE_UNAVAILABLE/.test(String((error as Error)?.message || error))) {
      const target = getReservationReferenceTargetById(pre.st, reservationId);
      if (target) return persistModifyPreviewContext(pre, target, snapshot, [
        pre.lang === "es" ? "- La tarifa cambió; revisá la nueva cotización antes de confirmar." : "- The rate changed; review the new quote before confirming.",
      ]);
    }
    throw error;
  }
  if (!mod.ok) return mod.message;
  const updated = mod.reservation as Reservation | undefined;
  if (
    !updated ||
    updated.reservationId !== reservationId ||
    !String(updated.guestName || "").trim() ||
    !String(updated.roomType || "").trim() ||
    !String(updated.checkInDate || "").trim() ||
    !String(updated.checkOutDate || "").trim()
  ) {
    return buildInvalidUpdatedReservationReply(pre.lang);
  }
  const providerSlots = {
    guestName: updated.guestName,
    roomType: updated.roomType,
    checkIn: normalizeReservationCalendarDate(updated.checkInDate) || updated.checkInDate,
    checkOut: normalizeReservationCalendarDate(updated.checkOutDate) || updated.checkOutDate,
    numGuests: updated.numGuests,
    locale: pre.lang,
  } as ReservationSlotsStrict;
  await persistModifyExecutionContext(pre, reservationId, {
    reservationSlots: providerSlots,
    modifyState: null,
    lastProposal: null,
    pendingAvailabilityVerification: null,
    salesStage: "close",
    conversationStage: "reservation_confirmed",
    lastReservation: {
      reservationId,
      status: "updated",
      createdAt: updated.updatedAt,
      channel: (pre.msg.channel as any) || "web",
      guestName: updated.guestName,
      roomType: updated.roomType,
      checkIn: providerSlots.checkIn,
      checkOut: providerSlots.checkOut,
      numGuests: updated.numGuests,
    },
    updatedBy: "ai",
  } as any);
  return buildModifySuccessReply(pre.lang, updated);
}

function getRecentModifyRoomTypeCandidate(
  pre: Pick<PreLLMResult, "lcHistory" | "lang">
): string | undefined {
  for (let i = pre.lcHistory.length - 1; i >= 0 && i >= pre.lcHistory.length - 6; i -= 1) {
    const message = pre.lcHistory[i];
    if (!(message instanceof HumanMessage)) continue;
    const candidate = extractSlotsFromText(String(message.content || ""), pre.lang).roomType;
    if (candidate) return candidate;
  }
  return undefined;
}

function shouldPersistCreateAvailabilityVerification(
  pre: PreLLMResult,
  nextCategory: string | null | undefined,
  nextSlots: ReservationSlotsStrict | null | undefined,
  finalText: string | null | undefined
): boolean {
  if (!nextSlots?.checkIn || !nextSlots?.checkOut) return false;
  if (!isVerifyAvailabilityPrompt(String(finalText || ""))) return false;
  const focus = getConversationFocus(pre.st);
  const createFlowActive =
    focus?.subFlow === "create" ||
    pre.st?.desiredAction === "create";
  if (!createFlowActive) return true;
  const mergedSlots = mergeReservationSlots(pre.st?.reservationSlots, pre.currSlots, nextSlots);
  return isCreateStateReadyForQuote(mergedSlots);
}

type ReservationReferenceTarget = {
  kind: "draft" | "reservation";
  reservationId?: string;
  reservationStatus?: LastReservation["status"];
  guestName?: string;
  roomType?: string;
  numGuests?: number | string | null;
  checkIn?: string;
  checkOut?: string;
  source: "active" | "history" | "lastReservation" | "presented";
};

function resolveAuthoritativeNumGuests(
  target: Pick<ReservationReferenceTarget, "numGuests"> | null | undefined,
  fallback: string | number | null | undefined,
): string | number | null | undefined {
  return target && Object.prototype.hasOwnProperty.call(target, "numGuests")
    ? target.numGuests
    : fallback;
}

type ReservationReferenceResolution =
  | { status: "resolved"; target: ReservationReferenceTarget }
  | { status: "out_of_range"; requested: "first" | "second" | "third" | "fourth" | "last"; availableCount: number }
  | { status: "ambiguous" }
  | { status: "unresolved" };

type ReservationOrdinalReference =
  | { type: "ordinal"; value: "first" | "second" | "third" | "fourth" | "last" };

type CanonicalReservationRecord = LastReservation & {
  canonicalStatus: "active" | "cancelled" | "error";
};

function normalizeReferenceText(text: string): string {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

function toISODateOffset(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function getEffectiveActiveReservationContext(state: any): ActiveReservationContext | undefined {
  const explicit = state?.activeReservationContext;
  if (explicit?.kind === "draft" || explicit?.kind === "reservation") return explicit;
  if (state?.desiredAction === "create" || state?.activeFlow === "reservation") {
    return buildDraftReservationContext(
      state?.salesStage === "quote" || state?.conversationStage === "reservation_quoted" || state?.lastProposal
        ? "quoted"
        : "collecting"
    );
  }
  if (state?.salesStage === "quote" || state?.conversationStage === "reservation_quoted" || state?.lastProposal) {
    return buildDraftReservationContext("quoted");
  }
  if (state?.lastReservation?.reservationId || state?.salesStage === "close") {
    return buildFocusedReservationContext(
      state?.lastReservation?.reservationId,
      state?.lastReservation?.status === "cancelled" ? "cancelled" : "confirmed"
    );
  }
  if (state?.reservationSlots) return buildDraftReservationContext("collecting");
  return undefined;
}

function hasCanonicalConfirmedReservationContext(state: any): boolean {
  return Boolean(
    state?.lastReservation?.reservationId ||
    state?.salesStage === "close" ||
    state?.conversationStage === "reservation_confirmed"
  );
}

function hasDominantDraftProposalContext(state: any): boolean {
  return getEffectiveActiveReservationContext(state)?.kind === "draft";
}

function normalizeCanonicalReservationStatus(status: string | null | undefined): CanonicalReservationRecord["canonicalStatus"] {
  const normalized = String(status || "").trim().toLowerCase();
  if (normalized === "created" || normalized === "updated") return "active";
  if (normalized === "cancelled") return "cancelled";
  return "error";
}

function hasMaterializedReservationPayload(item: any): boolean {
  if (!item || typeof item !== "object") return false;
  return Boolean(
    String(item.guestName || "").trim() ||
    String(item.roomType || "").trim() ||
    String(item.checkIn || "").trim() ||
    String(item.checkOut || "").trim() ||
    String(item.numGuests || "").trim()
  );
}

function isCanonicalReservationRecordEligible(item: any): boolean {
  if (!item?.reservationId) return false;
  const status = normalizeCanonicalReservationStatus(item.status);
  if (status === "cancelled" || status === "error") return true;
  return hasMaterializedReservationPayload(item);
}

function historyContainsReservationId(
  history: LastReservation[] | null | undefined,
  reservationId: string | undefined
): boolean {
  if (!reservationId) return false;
  return (Array.isArray(history) ? history : []).some((item) => item?.reservationId === reservationId);
}

function shouldPreserveLastReservationRecord(
  history: LastReservation[] | null | undefined,
  record: LastReservation | null | undefined
): boolean {
  if (!record?.reservationId) return false;
  return isCanonicalReservationRecordEligible(record) || historyContainsReservationId(history, record.reservationId);
}

function buildReservationCanonicalState(state: any): {
  records: CanonicalReservationRecord[];
  actionableRecords: CanonicalReservationRecord[];
  byId: Map<string, CanonicalReservationRecord>;
  conflictedIds: Set<string>;
} {
  const history = Array.isArray(state?.reservationHistory) ? state.reservationHistory : [];
  const records = [...history].filter(
    (item) => !state?.hotelId || !(item as any)?.hotelId || (item as any).hotelId === state.hotelId
  );
  if (
    shouldPreserveLastReservationRecord(history, state?.lastReservation) &&
    (!state?.hotelId || !(state.lastReservation as any)?.hotelId || (state.lastReservation as any).hotelId === state.hotelId)
  ) {
    records.push(state.lastReservation);
  }
  const versionTimestamp = (item: any): number | null => {
    for (const value of [item?.updatedAt, item?.createdAt]) {
      if (!value) continue;
      const parsed = Date.parse(String(value));
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  };
  const stableVersionKey = (item: any): string => JSON.stringify([
    String(item?.status || ""),
    String(item?.guestName ?? ""),
    String(item?.roomType ?? ""),
    String(item?.checkIn ?? ""),
    String(item?.checkOut ?? ""),
    Object.prototype.hasOwnProperty.call(item || {}, "numGuests") ? item.numGuests : "__undefined__",
  ]);
  const mergeKnownFields = (
    base: CanonicalReservationRecord,
    preferred: CanonicalReservationRecord
  ): CanonicalReservationRecord => {
    const value = (key: "guestName" | "roomType" | "checkIn" | "checkOut" | "numGuests") =>
      Object.prototype.hasOwnProperty.call(preferred, key) && preferred[key] !== undefined
        ? preferred[key]
        : base[key];
    return {
      ...base,
      ...preferred,
      guestName: value("guestName") as string | undefined,
      roomType: value("roomType") as string | undefined,
      checkIn: value("checkIn") as string | undefined,
      checkOut: value("checkOut") as string | undefined,
      numGuests: value("numGuests") as number | string | null | undefined,
    };
  };

  const versionsById = new Map<string, CanonicalReservationRecord[]>();
  for (const item of records) {
    if (!item?.reservationId) continue;
    const version = {
      ...item,
      canonicalStatus: normalizeCanonicalReservationStatus(item.status),
    } as CanonicalReservationRecord;
    versionsById.set(item.reservationId, [...(versionsById.get(item.reservationId) || []), version]);
  }
  const byId = new Map<string, CanonicalReservationRecord>();
  const conflictedIds = new Set<string>();
  for (const [reservationId, unsortedVersions] of versionsById) {
    const versions = [...unsortedVersions].sort((a, b) => {
      const aTimestamp = versionTimestamp(a);
      const bTimestamp = versionTimestamp(b);
      if (aTimestamp !== bTimestamp) return (aTimestamp ?? Number.NEGATIVE_INFINITY) - (bTimestamp ?? Number.NEGATIVE_INFINITY);
      return stableVersionKey(b).localeCompare(stableVersionKey(a));
    });
    const statuses = new Set(versions.map((item) => item.canonicalStatus));
    const timestamps = versions.map(versionTimestamp);
    let hasUnresolvedStatusConflict = false;
    if (statuses.size > 1) {
      if (timestamps.some((timestamp) => timestamp == null)) {
        hasUnresolvedStatusConflict = true;
      } else {
        const newestTimestamp = Math.max(...(timestamps as number[]));
        const newestStatuses = new Set(
          versions
            .filter((item) => versionTimestamp(item) === newestTimestamp)
            .map((item) => item.canonicalStatus)
        );
        hasUnresolvedStatusConflict = newestStatuses.size > 1;
      }
    }
    let merged = versions.reduce((base, preferred) =>
      base ? mergeKnownFields(base, preferred) : preferred
    , null as CanonicalReservationRecord | null)!;
    if (hasUnresolvedStatusConflict) {
      conflictedIds.add(reservationId);
      merged = { ...merged, canonicalStatus: "error" };
    }
    byId.set(reservationId, merged);
  }

  const canonicalRecords = Array.from(byId.values()).sort((a, b) => {
    const byCreatedAt = String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
    return byCreatedAt || String(a.reservationId || "").localeCompare(String(b.reservationId || ""));
  });
  return {
    records: canonicalRecords,
    actionableRecords: canonicalRecords.filter((item) => item.canonicalStatus === "active"),
    byId,
    conflictedIds,
  };
}

function buildCanonicalReservationRecords(state: any): CanonicalReservationRecord[] {
  return buildReservationCanonicalState(state).records;
}

function buildPresentedReservationRecords(state: any): CanonicalReservationRecord[] {
  const presented = state?.lastPresentedReservations;
  if (!Array.isArray(presented?.reservations)) return [];
  const canonicalPresented = buildReservationCanonicalState({
    hotelId: state?.hotelId,
    reservationHistory: presented.reservations,
  });
  const seenReservationIds = new Set<string>();
  return presented.reservations.flatMap((item: LastReservation) => {
    const reservationId = String(item?.reservationId || "").trim();
    if (!reservationId || seenReservationIds.has(reservationId)) return [];
    seenReservationIds.add(reservationId);
    const record = canonicalPresented.byId.get(reservationId);
    return record ? [record] : [];
  });
}

const SAME_ID_READ_FIELDS = ["guestName", "roomType", "checkIn", "checkOut", "numGuests"] as const;
type SameIdReadField = typeof SAME_ID_READ_FIELDS[number];
type SameIdReadMaterialSource = "local" | "guest_wide";
type SameIdReadProjectionResult = {
  record: CanonicalReservationRecord;
  materialSource: SameIdReadMaterialSource;
  supplementedFields: SameIdReadField[];
};

function hasSameIdReadMaterialBaseline(record: CanonicalReservationRecord | null | undefined): boolean {
  return Boolean(
    record?.reservationId &&
    SAME_ID_READ_FIELDS.some((field) =>
      Object.prototype.hasOwnProperty.call(record, field) && record[field] !== undefined
    )
  );
}

function isValidPresentedReadValue(field: SameIdReadField, value: unknown): boolean {
  if (field === "numGuests") {
    const raw = typeof value === "string" ? value.trim() : value;
    const numeric = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
    return Number.isSafeInteger(numeric) && numeric > 0;
  }
  if (typeof value !== "string" || !value.trim()) return false;
  if (field === "checkIn" || field === "checkOut") return isCanonicalIsoDateValue(value.trim());
  return true;
}

function comparablePresentedReadValue(field: SameIdReadField, value: unknown): string {
  if (field === "numGuests") return String(Number(value));
  const normalized = String(value).trim();
  return field === "roomType" ? normalized.toLowerCase() : normalized;
}

function getMaterialReadTimestamp(record: CanonicalReservationRecord): number | null {
  const rawUpdatedAt = (record as any).updatedAt;
  const rawTimestamp = rawUpdatedAt !== undefined && rawUpdatedAt !== null && rawUpdatedAt !== ""
    ? rawUpdatedAt
    : record.createdAt;
  const timestamp = Date.parse(String(rawTimestamp || ""));
  return Number.isFinite(timestamp) ? timestamp : null;
}

async function resolveSameIdReadProjection(input: {
  expectedHotelId: string;
  material: {
    record: CanonicalReservationRecord;
    hotelId: string;
    canonicalGuestId?: string;
    source: SameIdReadMaterialSource;
    scopeVerified: boolean;
  };
  presented: {
    context?: LastPresentedReservations | null;
    hotelId: string;
  };
}): Promise<SameIdReadProjectionResult | null> {
  const { expectedHotelId, material, presented } = input;
  const materialRecord = material.record;
  const reservationId = String(materialRecord?.reservationId || "").trim();
  const materialRecordHotelId = String((materialRecord as any)?.hotelId || material.hotelId || "").trim();
  if (
    !material.scopeVerified ||
    !reservationId ||
    !hasSameIdReadMaterialBaseline(materialRecord) ||
    material.hotelId !== expectedHotelId ||
    materialRecordHotelId !== expectedHotelId
  ) {
    return null;
  }

  const baseline: SameIdReadProjectionResult = {
    record: { ...materialRecord },
    materialSource: material.source,
    supplementedFields: [],
  };
  const context = presented.context;
  const presentedGuestId = String(context?.guestId || "").trim();
  const canonicalGuestId = String(material.canonicalGuestId || "").trim();
  const presentedAt = Date.parse(String(context?.presentedAt || ""));
  const materialTimestamp = getMaterialReadTimestamp(materialRecord);
  if (
    !context ||
    presented.hotelId !== expectedHotelId ||
    !presentedGuestId ||
    !canonicalGuestId ||
    !Number.isFinite(presentedAt) ||
    materialTimestamp === null ||
    presentedAt < materialTimestamp
  ) {
    return baseline;
  }
  if (
    presentedGuestId !== canonicalGuestId &&
    !await presentedReservationScopeMatchesCanonicalGuest(expectedHotelId, presentedGuestId, canonicalGuestId)
  ) {
    return baseline;
  }

  const matchingPresentedRecords = (Array.isArray(context.reservations) ? context.reservations : []).filter((item) => {
    const itemRecord = item as LastReservation & { hotelId?: string; guestId?: string; canonicalGuestId?: string };
    const itemHotelId = String(itemRecord.hotelId || expectedHotelId).trim();
    const itemGuestId = String(itemRecord.canonicalGuestId || itemRecord.guestId || presentedGuestId).trim();
    return String(itemRecord.reservationId || "").trim() === reservationId &&
      itemHotelId === expectedHotelId &&
      (itemGuestId === presentedGuestId || itemGuestId === canonicalGuestId);
  });
  if (matchingPresentedRecords.length === 0) return baseline;

  const projectedRecord = { ...materialRecord } as CanonicalReservationRecord;
  const supplementedFields: SameIdReadField[] = [];
  for (const field of SAME_ID_READ_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(materialRecord, field) && materialRecord[field] !== undefined) continue;
    const candidates = matchingPresentedRecords
      .map((record) => record[field])
      .filter((value) => isValidPresentedReadValue(field, value));
    if (candidates.length === 0) continue;
    const uniqueValues = new Set(candidates.map((value) => comparablePresentedReadValue(field, value)));
    if (uniqueValues.size !== 1) continue;
    (projectedRecord as any)[field] = candidates[0];
    supplementedFields.push(field);
  }
  return {
    record: projectedRecord,
    materialSource: material.source,
    supplementedFields,
  };
}

async function resolveSameIdReadProjectionForPre(
  pre: PreLLMResult,
  materialRecord: CanonicalReservationRecord,
  materialSource: SameIdReadMaterialSource,
): Promise<SameIdReadProjectionResult | null> {
  const { canonicalGuestId } = await resolveCanonicalGuestScope(pre);
  const stateHotelId = String(pre.st?.hotelId || pre.msg.hotelId).trim();
  return resolveSameIdReadProjection({
    expectedHotelId: pre.msg.hotelId,
    material: {
      record: materialRecord,
      hotelId: pre.msg.hotelId,
      canonicalGuestId,
      source: materialSource,
      scopeVerified: materialSource === "guest_wide" || stateHotelId === pre.msg.hotelId,
    },
    presented: {
      context: pre.st?.lastPresentedReservations,
      hotelId: stateHotelId,
    },
  });
}

async function resolveLocalSameIdReadProjection(
  pre: PreLLMResult,
  reservationId?: string | null,
): Promise<CanonicalReservationRecord | null> {
  const materialRecord = getCanonicalReservationRecordById(pre.st, reservationId);
  if (!hasSameIdReadMaterialBaseline(materialRecord)) return null;
  const projection = await resolveSameIdReadProjectionForPre(pre, materialRecord!, "local");
  return projection?.record || null;
}

type ActionableModifyTargetResolution =
  | { ok: true; target: ReservationReferenceTarget; record: CanonicalReservationRecord }
  | { ok: false; reason: "missing_target" | "hotel_mismatch" | "missing_record" | "status_conflict" | "inactive" | "invalid_status" | "missing_payload" | "verification_failed" };

type GuestWideMaterialReadResolution =
  | { ok: true; record: CanonicalReservationRecord }
  | { ok: false; reason: "missing_record" | "status_conflict" | "verification_failed" };

function resolveLocalActionableModifyTarget(
  pre: Pick<PreLLMResult, "msg" | "st">,
  target: ReservationReferenceTarget | null | undefined
): ActionableModifyTargetResolution {
  const reservationId = String(target?.reservationId || "").trim();
  if (!reservationId) return { ok: false, reason: "missing_target" };
  if (
    (pre.st?.hotelId && pre.st.hotelId !== pre.msg.hotelId) ||
    ((target as any)?.hotelId && (target as any).hotelId !== pre.msg.hotelId)
  ) {
    return { ok: false, reason: "hotel_mismatch" };
  }

  const localProjection = buildReservationCanonicalState({
    ...(pre.st || {}),
    hotelId: pre.msg.hotelId,
  });
  const presentedProjection = buildReservationCanonicalState({
    hotelId: pre.msg.hotelId,
    reservationHistory: Array.isArray(pre.st?.lastPresentedReservations?.reservations)
      ? pre.st.lastPresentedReservations.reservations
      : [],
  });
  const localRecord = localProjection.byId.get(reservationId);
  const presentedRecord = presentedProjection.byId.get(reservationId);
  if (!localRecord) return { ok: false, reason: "missing_record" };
  if (localProjection.conflictedIds.has(reservationId)) {
    return { ok: false, reason: "status_conflict" };
  }
  if (localRecord.canonicalStatus === "cancelled") return { ok: false, reason: "inactive" };
  if (localRecord.canonicalStatus !== "active") return { ok: false, reason: "invalid_status" };
  if (!hasMaterializedReservationPayload(localRecord)) return { ok: false, reason: "missing_payload" };

  const completedFromCanonicalEvidence = presentedRecord
    ? ({
        ...presentedRecord,
        ...localRecord,
        guestName: localRecord.guestName !== undefined ? localRecord.guestName : presentedRecord.guestName,
        roomType: localRecord.roomType !== undefined ? localRecord.roomType : presentedRecord.roomType,
        checkIn: localRecord.checkIn !== undefined ? localRecord.checkIn : presentedRecord.checkIn,
        checkOut: localRecord.checkOut !== undefined ? localRecord.checkOut : presentedRecord.checkOut,
        numGuests: localRecord.numGuests !== undefined ? localRecord.numGuests : presentedRecord.numGuests,
        canonicalStatus: localRecord.canonicalStatus,
      } as CanonicalReservationRecord)
    : localRecord;
  const focusedReservationId =
    pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st.activeReservationContext.reservationId
      : pre.st?.selectedReservationTarget?.reservationId;
  const focusedSlots = localRecord && focusedReservationId === reservationId
    ? pre.st?.reservationSlots || {}
    : {};
  const completedRecord = {
    ...completedFromCanonicalEvidence,
    guestName: completedFromCanonicalEvidence.guestName !== undefined
      ? completedFromCanonicalEvidence.guestName
      : focusedSlots.guestName,
    roomType: completedFromCanonicalEvidence.roomType !== undefined
      ? completedFromCanonicalEvidence.roomType
      : focusedSlots.roomType,
    checkIn: completedFromCanonicalEvidence.checkIn !== undefined
      ? completedFromCanonicalEvidence.checkIn
      : focusedSlots.checkIn,
    checkOut: completedFromCanonicalEvidence.checkOut !== undefined
      ? completedFromCanonicalEvidence.checkOut
      : focusedSlots.checkOut,
    numGuests: completedFromCanonicalEvidence.numGuests !== undefined
      ? completedFromCanonicalEvidence.numGuests
      : focusedSlots.numGuests,
  } as CanonicalReservationRecord;
  if (!hasMaterializedReservationPayload(completedRecord)) return { ok: false, reason: "missing_payload" };

  return {
    ok: true,
    record: completedRecord,
    target: {
      kind: "reservation",
      reservationId,
      reservationStatus: "created",
      guestName: completedRecord.guestName,
      roomType: completedRecord.roomType,
      numGuests: completedRecord.numGuests,
      checkIn: completedRecord.checkIn,
      checkOut: completedRecord.checkOut,
      source: target?.source || "history",
    },
  };
}

async function resolveGuestWideMaterialReservation(
  pre: PreLLMResult,
  reservationIdInput: string,
): Promise<GuestWideMaterialReadResolution> {
  const reservationId = String(reservationIdInput || "").trim();
  const presented = pre.st?.lastPresentedReservations;
  const presentedGuestId = String(presented?.guestId || "").trim();
  const hasPresentedTarget = Array.isArray(presented?.reservations) &&
    presented.reservations.some((item: LastReservation) => item?.reservationId === reservationId);
  if (!reservationId || !presentedGuestId || !hasPresentedTarget) {
    return { ok: false, reason: "missing_record" };
  }

  const { canonicalGuestId } = await resolveCanonicalGuestScope(pre);
  if (!canonicalGuestId) return { ok: false, reason: "verification_failed" };
  if (
    presentedGuestId !== canonicalGuestId &&
    !await presentedReservationScopeMatchesCanonicalGuest(pre.msg.hotelId, presentedGuestId, canonicalGuestId)
  ) {
    return { ok: false, reason: "verification_failed" };
  }

  const conversationsRead = await readConversationsByGuestId({
    hotelId: pre.msg.hotelId,
    guestId: canonicalGuestId,
  });
  if (!conversationsRead.ok) return { ok: false, reason: "verification_failed" };

  const materialRecords: LastReservation[] = [];
  const seenConversationIds = new Set<string>([pre.conversationId]);
  for (const conversation of conversationsRead.conversations) {
    const conversationId = String((conversation as any)?.conversationId || "").trim();
    const conversationHotelId = String((conversation as any)?.hotelId || "").trim();
    const conversationGuestId = String((conversation as any)?.guestId || "").trim();
    if (!conversationId || seenConversationIds.has(conversationId)) continue;
    seenConversationIds.add(conversationId);
    if (conversationHotelId && conversationHotelId !== pre.msg.hotelId) continue;
    if (conversationGuestId && conversationGuestId !== canonicalGuestId) continue;

    let sourceState: any;
    try {
      sourceState = await getConvState(pre.msg.hotelId, conversationId);
    } catch {
      return { ok: false, reason: "verification_failed" };
    }
    if (sourceState?.hotelId && sourceState.hotelId !== pre.msg.hotelId) continue;
    materialRecords.push(...collectPersistedReservationRecords(sourceState));
  }

  const projection = buildReservationCanonicalState({
    hotelId: pre.msg.hotelId,
    reservationHistory: materialRecords,
  });
  const materialRecord = projection.byId.get(reservationId);
  if (!materialRecord) return { ok: false, reason: "missing_record" };
  if (projection.conflictedIds.has(reservationId)) return { ok: false, reason: "status_conflict" };

  return { ok: true, record: materialRecord };
}

async function resolveCanonicalSameIdReadProjection(
  pre: PreLLMResult,
  reservationId?: string | null,
): Promise<CanonicalReservationRecord | null> {
  const localCanonicalRecord = getCanonicalReservationRecordById(pre.st, reservationId);
  const localRecord = await resolveLocalSameIdReadProjection(pre, reservationId);
  if (localRecord) return localRecord;
  if (!reservationId) return null;

  const guestWideMaterial = await resolveGuestWideMaterialReservation(pre, reservationId);
  if (!guestWideMaterial.ok || !hasSameIdReadMaterialBaseline(guestWideMaterial.record)) {
    return localCanonicalRecord?.canonicalStatus === "cancelled" ? localCanonicalRecord : null;
  }
  if (localCanonicalRecord?.canonicalStatus === "cancelled") {
    const hydratedCancelledRecord = { ...localCanonicalRecord } as CanonicalReservationRecord;
    for (const field of SAME_ID_READ_FIELDS) {
      if (localCanonicalRecord[field] !== undefined) continue;
      const materialValue = guestWideMaterial.record[field];
      if (!isValidPresentedReadValue(field, materialValue)) continue;
      (hydratedCancelledRecord as any)[field] = materialValue;
    }
    return hydratedCancelledRecord;
  }
  const projection = await resolveSameIdReadProjectionForPre(pre, guestWideMaterial.record, "guest_wide");
  return projection?.record || null;
}

async function resolveGuestWideMaterialModifyTarget(
  pre: PreLLMResult,
  target: ReservationReferenceTarget,
): Promise<ActionableModifyTargetResolution> {
  const reservationId = String(target.reservationId || "").trim();
  if (!reservationId) return { ok: false, reason: "missing_record" };
  const materialRead = await resolveGuestWideMaterialReservation(pre, reservationId);
  if (!materialRead.ok) return materialRead;
  const materialRecord = materialRead.record;
  if (materialRecord.canonicalStatus === "cancelled") return { ok: false, reason: "inactive" };
  if (materialRecord.canonicalStatus !== "active") return { ok: false, reason: "invalid_status" };
  if (!hasMaterializedReservationPayload(materialRecord)) return { ok: false, reason: "missing_payload" };

  return {
    ok: true,
    record: materialRecord,
    target: {
      kind: "reservation",
      reservationId,
      reservationStatus: "created",
      guestName: materialRecord.guestName,
      roomType: materialRecord.roomType,
      numGuests: materialRecord.numGuests,
      checkIn: materialRecord.checkIn,
      checkOut: materialRecord.checkOut,
      source: target.source || "presented",
    },
  };
}

async function resolveActionableModifyTarget(
  pre: PreLLMResult,
  target: ReservationReferenceTarget | null | undefined,
): Promise<ActionableModifyTargetResolution> {
  const localResolution = resolveLocalActionableModifyTarget(pre, target);
  if (localResolution.ok) return localResolution;
  if (
    !target?.reservationId ||
    (localResolution.reason !== "missing_record" && localResolution.reason !== "missing_payload")
  ) {
    return localResolution;
  }
  return resolveGuestWideMaterialModifyTarget(pre, target);
}

async function clearInvalidModifyExecutionContext(pre: PreLLMResult, reservationId?: string): Promise<void> {
  await persistModifyExecutionContext(pre, reservationId, {
    modifyState: null,
    pendingAvailabilityVerification: null,
    updatedBy: "ai",
  } as any);
}

function collectPersistedReservationRecords(state: any): LastReservation[] {
  const history = Array.isArray(state?.reservationHistory) ? state.reservationHistory : [];
  const records = [...history];
  if (shouldPreserveLastReservationRecord(history, state?.lastReservation)) records.push(state.lastReservation);
  return records.filter((item) => item?.reservationId);
}

function getMergedIntoGuestId(guest: { tags?: unknown } | null | undefined): string | undefined {
  const tags = Array.isArray(guest?.tags) ? guest.tags : [];
  const mergedIntoTag = tags.find((tag) => typeof tag === "string" && tag.startsWith("merged-into:"));
  const candidate = typeof mergedIntoTag === "string" ? mergedIntoTag.slice("merged-into:".length).trim() : "";
  return candidate || undefined;
}

function getCanonicalReservationRecordById(
  state: any,
  reservationId?: string | null
): CanonicalReservationRecord | undefined {
  if (!reservationId) return undefined;
  return buildReservationCanonicalState(state).byId.get(reservationId);
}

function buildCanonicalReservationSlots(
  state: any,
  reservationId: string | undefined,
  lang: "es" | "en" | "pt"
): ReservationSlotsStrict | null {
  const record = getCanonicalReservationRecordById(state, reservationId);
  return record ? buildReservationSlotsFromCanonicalRecord(record, lang) : null;
}

function buildReservationSlotsFromCanonicalRecord(
  record: CanonicalReservationRecord,
  lang: "es" | "en" | "pt"
): ReservationSlotsStrict {
  return {
    guestName: record.guestName,
    roomType: record.roomType,
    numGuests: record.numGuests,
    checkIn: record.checkIn,
    checkOut: record.checkOut,
    locale: lang,
  } as ReservationSlotsStrict;
}

function buildCanonicalReservationTarget(
  state: any,
  reservationId?: string | null,
  source: ReservationReferenceTarget["source"] = "history"
): ReservationReferenceTarget | null {
  if (!reservationId) return null;
  const record = getCanonicalReservationRecordById(state, reservationId);
  if (!record) {
    return {
      kind: "reservation",
      reservationId,
      source,
    };
  }
  return {
    kind: "reservation",
    reservationId: record.reservationId,
    reservationStatus: record.canonicalStatus === "active" ? "created" : record.canonicalStatus,
    guestName: record.guestName,
    roomType: record.roomType,
    numGuests: record.numGuests,
    checkIn: record.checkIn,
    checkOut: record.checkOut,
    source,
  };
}

async function resolveConfirmedReservationFollowupSnapshot(
  pre: PreLLMResult,
  selectedOrActiveReservationTarget?: { reservationId?: string } | null
): Promise<{
  reservationId?: string;
  status?: LastReservation["status"];
  slots: ReservationSlotsStrict;
}> {
  const reservationId =
    selectedOrActiveReservationTarget?.reservationId ||
    pre.st?.lastReservation?.reservationId ||
    resolveSingleActionableReservationTarget(pre.st)?.reservationId;
  const materialRecord = reservationId
    ? getCanonicalReservationRecordById(pre.st, reservationId)
    : buildCanonicalReservationRecords(pre.st).find((item) => item.status !== "cancelled");
  const record = reservationId
    ? await resolveCanonicalSameIdReadProjection(pre, reservationId) || materialRecord
    : materialRecord;
  const slots = record
    ? buildReservationSlotsFromCanonicalRecord(record, pre.lang)
    : ({ ...(pre.st?.reservationSlots || {}), locale: pre.lang } as ReservationSlotsStrict);
  return {
    reservationId: reservationId || record?.reservationId,
    status: (record?.status || pre.st?.lastReservation?.status) as LastReservation["status"] | undefined,
    slots,
  };
}

type ReservationTemporalRelation = "historical" | "upcoming" | "date_overlapping" | "unknown";

function getHotelToday(timezone?: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  }
}

function normalizeReservationCalendarDate(value?: string): string | undefined {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? match[0]
    : undefined;
}

function getReservationTemporalRelation(
  reservation: Pick<CanonicalReservationRecord, "checkIn" | "checkOut">,
  hotelToday: string,
): ReservationTemporalRelation {
  const checkIn = normalizeReservationCalendarDate(reservation.checkIn);
  const checkOut = normalizeReservationCalendarDate(reservation.checkOut);
  if (!checkIn || !checkOut || checkIn > checkOut) return "unknown";
  if (checkOut < hotelToday) return "historical";
  if (checkIn > hotelToday) return "upcoming";
  return "date_overlapping";
}

function orderReservationsForTemporalPresentation(
  reservations: CanonicalReservationRecord[],
  hotelToday: string,
): CanonicalReservationRecord[] {
  const rank: Record<ReservationTemporalRelation, number> = {
    date_overlapping: 0,
    upcoming: 1,
    historical: 2,
    unknown: 3,
  };
  return reservations
    .map((reservation, index) => ({ reservation, index, relation: getReservationTemporalRelation(reservation, hotelToday) }))
    .sort((a, b) => {
      const relationOrder = rank[a.relation] - rank[b.relation];
      if (relationOrder) return relationOrder;
      if (a.relation === "upcoming") {
        return String(a.reservation.checkIn || "").localeCompare(String(b.reservation.checkIn || "")) || a.index - b.index;
      }
      if (a.relation === "historical") {
        return String(b.reservation.checkOut || "").localeCompare(String(a.reservation.checkOut || "")) || a.index - b.index;
      }
      return a.index - b.index;
    })
    .map(({ reservation }) => reservation);
}

function buildReservationListAnswer(
  lang: "es" | "en" | "pt",
  reservations: CanonicalReservationRecord[],
  scope: "conversation" | "guest" = "conversation",
  conversationalDisplayName?: string | null,
  hotelToday = getHotelToday(),
): string {
  const visibleReservations = orderReservationsForTemporalPresentation(
    reservations.filter((item) => isCanonicalReservationRecordEligible(item)),
    hotelToday,
  );
  const safeConversationalDisplayName = String(conversationalDisplayName || "").trim();
  if (!visibleReservations.length) {
    if (scope === "guest") {
      return safeConversationalDisplayName
        ? lang === "pt"
          ? `${safeConversationalDisplayName}, não encontrei reservas para te mostrar.`
          : lang === "en"
            ? `${safeConversationalDisplayName}, I couldn't find any bookings to show you.`
            : `${safeConversationalDisplayName}, no encontré reservas para mostrarte.`
        : lang === "pt"
          ? "Não encontrei reservas para te mostrar."
          : lang === "en"
            ? "I couldn't find any bookings to show you."
            : "No encontré reservas para mostrarte.";
    }
    return lang === "pt"
      ? "Não encontrei reservas para mostrar nesta conversa."
      : lang === "en"
        ? "I couldn't find any bookings to show in this conversation."
        : "No encontré reservas para mostrar en esta conversación.";
  }

  const lines = visibleReservations.map((item, index) => {
    const roomType = item.roomType ? localizeRoomType(item.roomType, lang) : undefined;
    const guestName = String(item.guestName || "").trim();
    const checkIn = isoToDDMMYYYY(item.checkIn) || item.checkIn || (lang === "pt" ? "sem data" : lang === "en" ? "no date" : "sin fecha");
    const checkOut = isoToDDMMYYYY(item.checkOut) || item.checkOut || (lang === "pt" ? "sem data" : lang === "en" ? "no date" : "sin fecha");
    const status =
      item.canonicalStatus === "cancelled"
        ? (lang === "pt" ? "cancelada" : lang === "en" ? "cancelled" : "cancelada")
        : item.canonicalStatus === "error"
          ? (lang === "pt" ? "com erro" : lang === "en" ? "error" : "con error")
          : (lang === "pt" ? "ativa" : lang === "en" ? "active" : "activa");
    const temporalRelation = getReservationTemporalRelation(item, hotelToday);
    const temporalLabel = temporalRelation === "historical"
      ? (lang === "pt" ? " · histórica" : lang === "en" ? " · historical" : " · histórica")
      : temporalRelation === "upcoming"
        ? (lang === "pt" ? " · futura" : lang === "en" ? " · upcoming" : " · futura")
        : temporalRelation === "date_overlapping"
          ? (lang === "pt" ? " · em andamento" : lang === "en" ? " · current dates" : " · en curso")
          : "";
    const owner = guestName
      ? ` · ${lang === "pt" ? "em nome de" : lang === "en" ? "under" : "a nombre de"} ${guestName}`
      : "";
    const guests = item.numGuests
      ? ` · ${formatGuestCountLabel(item.numGuests, lang, { includeCount: false })}: ${item.numGuests}`
      : "";
    const room = roomType ? ` · ${lang === "pt" ? "quarto" : lang === "en" ? "room" : "habitación"}: ${roomType}` : "";
    return `${index + 1}. ${item.reservationId} · ${status}${temporalLabel}${owner}${room} · ${checkIn} → ${checkOut}${guests}`;
  });

  const title =
    scope === "guest"
      ? safeConversationalDisplayName
        ? lang === "pt"
          ? `${safeConversationalDisplayName}, estas são suas reservas:`
          : lang === "en"
            ? `${safeConversationalDisplayName}, these are your bookings:`
            : `${safeConversationalDisplayName}, estas son tus reservas:`
        : lang === "pt"
          ? "Estas são suas reservas:"
          : lang === "en"
          ? "These are your bookings:"
            : "Estas son tus reservas:"
      : safeConversationalDisplayName
        ? lang === "pt"
          ? `${safeConversationalDisplayName}, estas são as reservas desta conversa:`
          : lang === "en"
            ? `${safeConversationalDisplayName}, these are the bookings on this conversation:`
            : `${safeConversationalDisplayName}, estas son las reservas de esta conversación:`
        : lang === "pt"
          ? "Estas são as reservas desta conversa:"
          : lang === "en"
            ? "These are the bookings on this conversation:"
            : "Estas son las reservas de esta conversación:";
  return [title, ...lines].join("\n");
}

async function safeFindGuestByAnyId(hotelId: string, rawId: string) {
  try {
    const guestsDb = await import("@/lib/db/guests");
    if (typeof (guestsDb as any).findGuestByAnyId !== "function") return null;
    return await (guestsDb as any).findGuestByAnyId(hotelId, rawId);
  } catch {
    return null;
  }
}

async function presentedReservationScopeMatchesCanonicalGuest(
  hotelId: string,
  presentedGuestId: string,
  currentCanonicalGuestId: string,
): Promise<boolean> {
  const presentedGuest = await safeFindGuestByAnyId(hotelId, presentedGuestId);
  const presentedCanonicalGuestId = String(
    getMergedIntoGuestId(presentedGuest) || presentedGuest?.guestId || "",
  ).trim();
  return Boolean(presentedCanonicalGuestId && presentedCanonicalGuestId === currentCanonicalGuestId);
}

async function safeGetConversationsByGuestId(input: {
  hotelId: string;
  guestId: string;
}) {
  const result = await readConversationsByGuestId(input);
  return result.ok ? result.conversations : [];
}

type GuestConversationsReadResult =
  | { ok: true; conversations: any[] }
  | { ok: false };

async function readConversationsByGuestId(input: {
  hotelId: string;
  guestId: string;
}): Promise<GuestConversationsReadResult> {
  try {
    const conversationsDb = await import("@/lib/db/conversations");
    if (typeof (conversationsDb as any).getConversationsByGuestId !== "function") return { ok: false };
    const conversations = await (conversationsDb as any).getConversationsByGuestId(input);
    return { ok: true, conversations: Array.isArray(conversations) ? conversations : [] };
  } catch {
    return { ok: false };
  }
}

async function resolveCanonicalGuestScope(pre: PreLLMResult): Promise<{
  canonicalGuestId?: string;
  conversationalDisplayName?: string;
  aliases: string[];
}> {
  const rawCurrentGuestId = String(pre.guest?.guestId || pre.msg.guestId || "").trim();
  const mergedIntoGuestId = getMergedIntoGuestId(pre.guest);
  const guestResolvedFromCurrentId = rawCurrentGuestId
    ? await safeFindGuestByAnyId(pre.msg.hotelId, rawCurrentGuestId)
    : null;
  const canonicalGuest =
    (mergedIntoGuestId ? await getGuest(pre.msg.hotelId, mergedIntoGuestId) : null) ||
    (mergedIntoGuestId ? await safeFindGuestByAnyId(pre.msg.hotelId, mergedIntoGuestId) : null) ||
    guestResolvedFromCurrentId ||
    pre.guest ||
    null;
  const canonicalGuestId = String(canonicalGuest?.guestId || mergedIntoGuestId || rawCurrentGuestId).trim();
  return {
    canonicalGuestId: canonicalGuestId || undefined,
    conversationalDisplayName: getConversationalDisplayName(canonicalGuest as any),
    aliases: Array.isArray(canonicalGuest?.aliases)
      ? canonicalGuest.aliases.map((value: unknown) => String(value || "").trim()).filter(Boolean)
      : [],
  };
}

type CancellationGuestScopeResolution =
  | { ok: true; canonicalGuestId: string; record: CanonicalReservationRecord }
  | { ok: false; reason: "unauthorized" | "verification_failed" };

async function resolveCancellationGuestScope(
  pre: PreLLMResult,
  reservationIdInput: string,
): Promise<CancellationGuestScopeResolution> {
  const reservationId = String(reservationIdInput || "").trim();
  const { canonicalGuestId, aliases } = await resolveCanonicalGuestScope(pre);
  if (!reservationId || !canonicalGuestId) return { ok: false, reason: "verification_failed" };
  if (pre.st?.hotelId && pre.st.hotelId !== pre.msg.hotelId) {
    return { ok: false, reason: "verification_failed" };
  }

  let conversations: any[];
  try {
    const conversationsDb = await import("@/lib/db/conversations");
    if (typeof (conversationsDb as any).getConversationsForGuestPerspective !== "function") {
      return { ok: false, reason: "verification_failed" };
    }
    conversations = await (conversationsDb as any).getConversationsForGuestPerspective({
      hotelId: pre.msg.hotelId,
      guestId: canonicalGuestId,
      aliases,
    });
  } catch {
    return { ok: false, reason: "verification_failed" };
  }
  if (!Array.isArray(conversations)) return { ok: false, reason: "verification_failed" };

  const guestScopedConversations = conversations.filter((conversation) =>
    String(conversation?.conversationId || "").trim() &&
    String(conversation?.hotelId || "").trim() === pre.msg.hotelId
  );
  const ownsLocalConversation = guestScopedConversations.some(
    (conversation) => String(conversation.conversationId).trim() === pre.conversationId,
  );
  const localProjection = buildReservationCanonicalState({
    ...(pre.st || {}),
    hotelId: pre.msg.hotelId,
  });
  const localRecord = localProjection.byId.get(reservationId);
  if (
    ownsLocalConversation &&
    localRecord &&
    !localProjection.conflictedIds.has(reservationId)
  ) {
    return localRecord.canonicalStatus === "active"
      ? { ok: true, canonicalGuestId, record: localRecord }
      : { ok: false, reason: "unauthorized" };
  }

  const materialRecords: LastReservation[] = [];
  const seenConversationIds = new Set<string>([pre.conversationId]);
  for (const conversation of guestScopedConversations) {
    const conversationId = String(conversation?.conversationId || "").trim();
    if (!conversationId || seenConversationIds.has(conversationId)) continue;
    seenConversationIds.add(conversationId);
    let sourceState: ConversationFlowState | null;
    try {
      sourceState = await getConvState(pre.msg.hotelId, conversationId);
    } catch {
      return { ok: false, reason: "verification_failed" };
    }
    if (sourceState?.hotelId && sourceState.hotelId !== pre.msg.hotelId) continue;
    materialRecords.push(...collectPersistedReservationRecords(sourceState));
  }

  const guestProjection = buildReservationCanonicalState({
    hotelId: pre.msg.hotelId,
    reservationHistory: materialRecords,
  });
  const record = guestProjection.byId.get(reservationId);
  if (!record || guestProjection.conflictedIds.has(reservationId) || record.canonicalStatus !== "active") {
    return { ok: false, reason: "unauthorized" };
  }
  return { ok: true, canonicalGuestId, record };
}

function asPendingCancellationAuthorization(
  pending: PendingCancellation | null | undefined,
): PendingCancellationAuthorization | null {
  if (
    !pending?.reservationId ||
    !pending.canonicalGuestId ||
    !pending.presentedFingerprint ||
    !pending.issuedForMessageId ||
    !pending.issuedAt ||
    typeof pending.awaitingConfirmation !== "boolean" ||
    (pending.previewMessageId !== null && typeof pending.previewMessageId !== "string")
  ) {
    return null;
  }
  const issuedAt = Date.parse(pending.issuedAt);
  if (!Number.isFinite(issuedAt) || new Date(issuedAt).toISOString() !== pending.issuedAt) return null;
  return pending as PendingCancellationAuthorization;
}

type CancellationAuthorizationPreparation =
  | {
      ok: true;
      material: CancellationPreviewMaterial;
      authorization: PendingCancellationAuthorization;
      canonicalRecord: CanonicalReservationRecord;
    }
  | { ok: false; reason: "unauthorized" | "verification_failed" | "material" | "persistence"; materialReason?: Extract<CancellationMaterialRead, { ok: false }>["reason"] };

async function prepareCancellationAuthorization(
  pre: PreLLMResult,
  reservationId: string,
): Promise<CancellationAuthorizationPreparation> {
  try {
    // Ensure the canonical conversation document exists; the following CAS is
    // still the authority for whether preparation succeeded.
    await updateConversationState(pre.msg.hotelId, pre.conversationId, { updatedBy: "ai" } as any);
  } catch {
    return { ok: false, reason: "persistence" };
  }
  const scope = await resolveCancellationGuestScope(pre, reservationId);
  if (!scope.ok) return scope;

  const materialRead = await readCancellationMaterial(pre.msg.hotelId, reservationId);
  if (!materialRead.ok) {
    return { ok: false, reason: "material", materialReason: materialRead.reason };
  }
  return persistPreparedCancellationAuthorization(pre, scope, materialRead.material);
}

async function persistPreparedCancellationAuthorization(
  pre: PreLLMResult,
  scope: Extract<CancellationGuestScopeResolution, { ok: true }>,
  material: CancellationPreviewMaterial,
): Promise<CancellationAuthorizationPreparation> {
  let issuedMessage: MessageDoc | null;
  try {
    issuedMessage = await getMessageById(pre.msg.hotelId, pre.msg.messageId);
  } catch {
    return { ok: false, reason: "persistence" };
  }
  const issuedAtRaw = String(issuedMessage?.createdAt || "");
  const issuedAtMillis = Date.parse(issuedAtRaw);
  if (
    !issuedMessage ||
    issuedMessage.messageId !== pre.msg.messageId ||
    issuedMessage.hotelId !== pre.msg.hotelId ||
    issuedMessage.conversationId !== pre.conversationId ||
    issuedMessage.direction !== "in" ||
    !Number.isFinite(issuedAtMillis) ||
    new Date(issuedAtMillis).toISOString() !== issuedAtRaw
  ) {
    return { ok: false, reason: "persistence" };
  }
  const authorization: PendingCancellationAuthorization = {
    reservationId: material.reservationId,
    canonicalGuestId: scope.canonicalGuestId,
    presentedFingerprint: material.presentedFingerprint,
    issuedForMessageId: pre.msg.messageId,
    previewMessageId: null,
    issuedAt: issuedAtRaw,
    awaitingConfirmation: false,
  };
  try {
    const prepared = await preparePendingCancellationAuthorization(
      pre.msg.hotelId,
      pre.conversationId,
      {
        reservationId: authorization.reservationId,
        canonicalGuestId: authorization.canonicalGuestId,
        presentedFingerprint: authorization.presentedFingerprint,
        issuedForMessageId: authorization.issuedForMessageId,
        issuedAt: authorization.issuedAt,
      },
    );
    if (!prepared.matched) return { ok: false, reason: "persistence" };
  } catch {
    return { ok: false, reason: "persistence" };
  }
  return {
    ok: true,
    material,
    authorization,
    canonicalRecord: scope.record,
  };
}

async function resolveReservationListSource(pre: PreLLMResult): Promise<{
  reservations: CanonicalReservationRecord[];
  scope: "conversation" | "guest";
  conversationalDisplayName?: string;
  canonicalGuestId?: string;
}> {
  const localReservations = buildCanonicalReservationRecords(pre.st);
  const hasLocalEligibleReservations = localReservations.some((item) => isCanonicalReservationRecordEligible(item));
  const { canonicalGuestId, conversationalDisplayName } = await resolveCanonicalGuestScope(pre);
  if (!canonicalGuestId) return { reservations: localReservations, scope: "conversation", conversationalDisplayName };

  const conversations = await safeGetConversationsByGuestId({
    hotelId: pre.msg.hotelId,
    guestId: canonicalGuestId,
  });
  if (!Array.isArray(conversations) || conversations.length === 0) {
    return {
      reservations: localReservations,
      scope: hasLocalEligibleReservations ? "conversation" : "guest",
      conversationalDisplayName,
      canonicalGuestId,
    };
  }

  const reservationRecords: LastReservation[] = [...collectPersistedReservationRecords(pre.st)];
  const seenConversationIds = new Set<string>([pre.conversationId]);
  for (const conversation of conversations) {
    const conversationId = String((conversation as any)?.conversationId || "").trim();
    if (!conversationId || seenConversationIds.has(conversationId)) continue;
    seenConversationIds.add(conversationId);
    const state = await getConvState(pre.msg.hotelId, conversationId);
    reservationRecords.push(...collectPersistedReservationRecords(state));
  }

  const reservations = buildReservationCanonicalState({
    hotelId: pre.msg.hotelId,
    reservationHistory: reservationRecords,
  }).records;
  if (seenConversationIds.size === 1 && hasLocalEligibleReservations) {
    return { reservations: localReservations, scope: "conversation", conversationalDisplayName, canonicalGuestId };
  }
  return {
    reservations,
    scope: "guest",
    conversationalDisplayName,
    canonicalGuestId,
  };
}

function buildLastPresentedReservations(source: {
  reservations: CanonicalReservationRecord[];
  canonicalGuestId?: string;
}, hotelToday = getHotelToday()) {
  if (!source.canonicalGuestId) return null;
  const visibleReservations = source.reservations.filter((item) => isCanonicalReservationRecordEligible(item));
  return {
    guestId: source.canonicalGuestId,
    presentedAt: new Date().toISOString(),
    reservations: orderReservationsForTemporalPresentation(visibleReservations, hotelToday).map((item) => ({
      reservationId: item.reservationId,
      status: item.status,
      createdAt: item.createdAt,
      channel: item.channel,
      guestName: item.guestName,
      roomType: item.roomType,
      checkIn: item.checkIn,
      checkOut: item.checkOut,
      numGuests: item.numGuests,
    })),
  };
}

function getConfirmedGuestReservationCandidates(reservations: CanonicalReservationRecord[]) {
  return reservations.filter(
    (item) => item.canonicalStatus === "active" && isCanonicalReservationRecordEligible(item),
  );
}

function buildGuestReservationAmbiguityReply(
  lang: "es" | "en" | "pt",
  reservations: CanonicalReservationRecord[],
  conversationalDisplayName?: string,
  hotelToday = getHotelToday(),
) {
  const list = buildReservationListAnswer(lang, reservations, "guest", conversationalDisplayName, hotelToday);
  const prompt =
    lang === "pt"
      ? "Você tem mais de uma reserva. Qual delas quer revisar?"
      : lang === "en"
        ? "You have more than one booking. Which one would you like to review?"
        : "Tenés más de una reserva. ¿Cuál querés revisar?";
  return `${list}\n${prompt}`;
}

function buildReservationReferenceCandidates(state: any): ReservationReferenceTarget[] {
  const candidates: ReservationReferenceTarget[] = [];
  const active = getEffectiveActiveReservationContext(state);
  if (active?.kind === "draft") {
    candidates.push({
      kind: "draft",
      guestName: state?.reservationSlots?.guestName,
      roomType: state?.reservationSlots?.roomType,
      numGuests: state?.reservationSlots?.numGuests,
      checkIn: state?.reservationSlots?.checkIn,
      checkOut: state?.reservationSlots?.checkOut,
      source: "active",
    });
  } else if (active?.kind === "reservation" && active.reservationId) {
    const activeTarget = buildCanonicalReservationTarget(state, active.reservationId, "active");
    if (activeTarget) candidates.push(activeTarget);
  }

  for (const item of buildCanonicalReservationRecords(state)) {
    if (!item?.reservationId) continue;
    if (candidates.some((candidate) => candidate.reservationId === item.reservationId && candidate.kind === "reservation")) {
      continue;
    }
    candidates.push({
      kind: "reservation",
      reservationId: item.reservationId,
      reservationStatus: item.canonicalStatus === "active" ? "created" : item.canonicalStatus,
      guestName: item.guestName,
      roomType: item.roomType,
      numGuests: item.numGuests,
      checkIn: item.checkIn,
      checkOut: item.checkOut,
      source: "history",
    });
  }

  for (const item of buildPresentedReservationRecords(state)) {
    if (!item?.reservationId || candidates.some((candidate) => candidate.reservationId === item.reservationId)) continue;
    candidates.push({
      kind: "reservation",
      reservationId: item.reservationId,
      reservationStatus: item.canonicalStatus === "active" ? "created" : item.canonicalStatus,
      guestName: item.guestName,
      roomType: item.roomType,
      numGuests: item.numGuests,
      checkIn: item.checkIn,
      checkOut: item.checkOut,
      source: "presented",
    });
  }

  return candidates;
}

function buildOrderedReservationHistoryCandidates(state: any): ReservationReferenceTarget[] {
  const presented = buildPresentedReservationRecords(state);
  const records = presented.length > 0 ? presented : buildReservationCanonicalState(state).records;
  return records
    .map((item) => ({
      kind: "reservation" as const,
      reservationId: item.reservationId,
      reservationStatus: item.canonicalStatus === "active" ? "created" : item.canonicalStatus,
      guestName: item.guestName,
      roomType: item.roomType,
      numGuests: item.numGuests,
      checkIn: item.checkIn,
      checkOut: item.checkOut,
      source: presented.length > 0 ? "presented" as const : "history" as const,
    }));
}

function buildActionableReservationCandidates(state: any): ReservationReferenceTarget[] {
  return buildReservationCanonicalState(state).actionableRecords.map((item) => ({
    kind: "reservation" as const,
    reservationId: item.reservationId,
    reservationStatus: "created",
    guestName: item.guestName,
    roomType: item.roomType,
    numGuests: item.numGuests,
    checkIn: item.checkIn,
    checkOut: item.checkOut,
    source: "history" as const,
  }));
}

function resolveSingleActionableReservationTarget(state: any): ReservationReferenceTarget | null {
  const actionable = buildActionableReservationCandidates(state);
  return actionable.length === 1 ? actionable[0] : null;
}

function resolveSingleKnownReservationTarget(state: any): ReservationReferenceTarget | null {
  const reservations = buildReservationReferenceCandidates(state).filter(
    (candidate) => candidate.kind === "reservation" && candidate.reservationId
  );
  const uniqueById = new Map(reservations.map((candidate) => [candidate.reservationId!, candidate]));
  return uniqueById.size === 1 ? Array.from(uniqueById.values())[0] : null;
}

function extractReservationOrdinalReferenceSpec(text: string): ReservationOrdinalReference | null {
  if (/\b(?:la|esa)\s+(?:primer|primera)\b|\b(?:primer|primera)\b/.test(text)) return { type: "ordinal", value: "first" };
  if (/\b(?:la|esa)\s+segunda\b|\bsegunda\b/.test(text)) return { type: "ordinal", value: "second" };
  if (/\b(?:la|esa)\s+tercera\b|\btercera\b/.test(text)) return { type: "ordinal", value: "third" };
  if (/\b(?:la|esa)\s+cuarta\b|\bcuarta\b/.test(text)) return { type: "ordinal", value: "fourth" };
  if (/\b(?:la|esa)\s+(?:ultima|última)\b|\b(?:ultima|última)\b/.test(text)) return { type: "ordinal", value: "last" };
  return null;
}

function extractReservationOrdinalReference(text: string): "first" | "second" | "third" | "fourth" | "last" | null {
  const ref = extractReservationOrdinalReferenceSpec(text);
  return ref?.value ?? null;
}

function validateOrdinalReservationReference(
  state: any,
  reference: ReservationOrdinalReference | null
): { ok: true; target: ReservationReferenceTarget } | { ok: false; requested: ReservationOrdinalReference["value"]; availableCount: number } | null {
  if (!reference) return null;
  const orderedReservationHistory = buildOrderedReservationHistoryCandidates(state);
  const availableCount = orderedReservationHistory.length;
  if (availableCount === 0) {
    return { ok: false, requested: reference.value, availableCount: 0 };
  }
  if (reference.value === "last") {
    const target = orderedReservationHistory.at(-1);
    return target?.reservationId
      ? { ok: true, target }
      : { ok: false, requested: reference.value, availableCount };
  }
  const ordinalIndexMap = { first: 0, second: 1, third: 2, fourth: 3 } as const;
  const target = orderedReservationHistory[ordinalIndexMap[reference.value]];
  return target?.reservationId
    ? { ok: true, target }
    : { ok: false, requested: reference.value, availableCount };
}

function resolveValidatedOrdinalReservationTarget(
  state: any,
  userText: string
): ReservationReferenceTarget | null {
  const validation = validateOrdinalReservationReference(state, extractReservationOrdinalReferenceSpec(normalizeReferenceText(userText)));
  return validation?.ok ? validation.target : null;
}

function buildOutOfRangeReservationReferenceReply(
  lang: "es" | "en" | "pt",
  requested: "first" | "second" | "third" | "fourth" | "last",
  availableCount: number
): string {
  const esOrdinalMap = { first: "primera", second: "segunda", third: "tercera", fourth: "cuarta", last: "última" } as const;
  const ptOrdinalMap = { first: "primeira", second: "segunda", third: "terceira", fourth: "quarta", last: "última" } as const;
  const enOrdinalMap = { first: "first", second: "second", third: "third", fourth: "fourth", last: "last" } as const;
  if (lang === "es") {
    if (availableCount <= 0) return "No encontré reservas para esa referencia. Si querés, mostrame tus reservas o pasame el código.";
    const options = availableCount === 1 ? "la primera" : availableCount === 2 ? "la primera o la segunda" : "la primera, la segunda o la tercera";
    return `No encontré una reserva ${esOrdinalMap[requested]}. Tenés ${availableCount} reserva${availableCount === 1 ? "" : "s"}. ¿Querés ver ${options}?`;
  }
  if (lang === "pt") {
    if (availableCount <= 0) return "Não encontrei reservas para essa referência. Se quiser, posso listar suas reservas ou você pode me passar o código.";
    const options = availableCount === 1 ? "a primeira" : availableCount === 2 ? "a primeira ou a segunda" : "a primeira, a segunda ou a terceira";
    return `Não encontrei uma reserva ${ptOrdinalMap[requested]}. Você tem ${availableCount} reserva${availableCount === 1 ? "" : "s"}. Quer ver ${options}?`;
  }
  if (availableCount <= 0) return "I could not find any bookings for that reference. I can list your bookings or you can share the code.";
  const options = availableCount === 1 ? "the first one" : availableCount === 2 ? "the first or second one" : "the first, second, or third one";
  return `I could not find a ${enOrdinalMap[requested]} booking. You have ${availableCount} booking${availableCount === 1 ? "" : "s"}. Do you want to view ${options}?`;
}

function buildReservationReferenceGuardReply(
  lang: "es" | "en" | "pt",
  resolution: ReservationReferenceResolution
): string {
  if (resolution.status === "out_of_range") {
    return buildOutOfRangeReservationReferenceReply(lang, resolution.requested, resolution.availableCount);
  }
  return buildReservationReferenceClarification(lang);
}

function buildAmbiguousReservationSelectionReply(
  lang: "es" | "en" | "pt",
  action: "modify" | "cancel" | "snapshot",
  availableCount: number
): string {
  const optionsEs = availableCount <= 1 ? "la primera" : availableCount === 2 ? "la primera o la segunda" : "la primera, la segunda o la tercera";
  const optionsPt = availableCount <= 1 ? "a primeira" : availableCount === 2 ? "a primeira ou a segunda" : "a primeira, a segunda ou a terceira";
  const optionsEn = availableCount <= 1 ? "the first one" : availableCount === 2 ? "the first or second one" : "the first, second, or third one";
  if (lang === "es") {
    const verb = action === "modify" ? "modificar" : action === "cancel" ? "cancelar" : "ver";
    return `Tenés varias reservas. ¿Cuál querés ${verb}? Podés decir ${optionsEs} o pasarme el código.`;
  }
  if (lang === "pt") {
    const verb = action === "modify" ? "alterar" : action === "cancel" ? "cancelar" : "ver";
    return `Você tem várias reservas. Qual quer ${verb}? Você pode dizer ${optionsPt} ou me passar o código.`;
  }
  const verb = action === "modify" ? "modify" : action === "cancel" ? "cancel" : "view";
  return `You have multiple bookings. Which one do you want to ${verb}? You can say ${optionsEn} or share the code.`;
}

function getAmbiguousReservationAction(
  pre: PreLLMResult,
  userText: string,
  options: {
    reservationReference: ReservationReferenceResolution;
    snapshotQueryKind: ReservationSnapshotQueryKind | null;
    normalizedReservationIntent: ReturnType<typeof normalizeReservationIntent>;
    hasModifyVerb: boolean;
    hasAnaphoraReference: boolean;
    explicitIdReservationTarget: ReservationReferenceTarget | null;
    explicitOrdinalReservationTarget: ReservationReferenceTarget | null;
    selectedReservationTarget: ReservationReferenceTarget | null;
  }
): "modify" | "cancel" | "snapshot" | null {
  const actionableCount = buildActionableReservationCandidates(pre.st).length;
  if (actionableCount <= 1) return null;
  // A current conversation's confirmed ID is the default read target. This does
  // not relax modify/cancel ambiguity or override explicit reservation references.
  if (options.snapshotQueryKind && pre.st?.lastReservation?.reservationId) return null;
  if (options.reservationReference.status === "resolved") return null;
  if (options.selectedReservationTarget?.reservationId) return null;
  if (options.hasAnaphoraReference) return null;
  if (options.explicitIdReservationTarget?.reservationId || options.explicitOrdinalReservationTarget?.reservationId) return null;
  if (options.snapshotQueryKind && options.snapshotQueryKind !== "list") return "snapshot";
  if (options.normalizedReservationIntent.kind === "cancel") return "cancel";
  if (isExecutableModifyIntent(userText, pre.lang, options.normalizedReservationIntent)) return "modify";
  return null;
}

function resolveExplicitOrdinalReservationTarget(state: any, userText: string): ReservationReferenceTarget | null {
  return resolveValidatedOrdinalReservationTarget(state, userText);
}

function getReservationReferenceTargetById(state: any, reservationId?: string | null): ReservationReferenceTarget | null {
  if (!reservationId) return null;
  return buildReservationReferenceCandidates(state).find(
    (candidate) => candidate.kind === "reservation" && candidate.reservationId === reservationId
  ) || null;
}

function resolveSelectedReservationTarget(state: any): ReservationReferenceTarget | null {
  const selected = state?.selectedReservationTarget as SelectedReservationTarget | undefined;
  if (!selected?.reservationId) return null;
  return getReservationReferenceTargetById(state, selected.reservationId);
}

function resolveReservationReference(state: any, userText: string): ReservationReferenceResolution {
  const text = normalizeReferenceText(userText);
  const active = getEffectiveActiveReservationContext(state);
  const candidates = buildReservationReferenceCandidates(state);
  const reservationCandidates = candidates.filter((candidate) => candidate.kind === "reservation" && candidate.reservationId);
  const singleActionableReservation = resolveSingleActionableReservationTarget(state);
  const singleReservationReference = reservationCandidates.length === 1 ? reservationCandidates[0] : null;
  const orderedReservationHistory = buildOrderedReservationHistoryCandidates(state);
  const activeReservationId = active?.kind === "reservation" ? active.reservationId : undefined;
  const alternateReservations = reservationCandidates.filter((candidate) => candidate.reservationId !== activeReservationId);

  const mentionsNew = /\bla nueva\b/.test(text);
  const mentionsOther = /\bla otra\b/.test(text);
  const mentionsPrevious = /\bla anterior\b/.test(text);
  const mentionsThat = /\besa\b|\b(?:modificar|cambiar|alterar|editar)la\b/.test(text);
  const mentionsUnique = /\bla unica que tengo\b|\bla unica\b|\bla única que tengo\b|\bla única\b/.test(text);
  const mentionsTomorrow = /\bla de manana\b|\bde manana\b/.test(text);
  const ordinalReference = extractReservationOrdinalReferenceSpec(text);
  const hasSelectedTarget = Boolean(state?.selectedReservationTarget?.reservationId);

  if (!mentionsNew && !mentionsOther && !mentionsPrevious && !mentionsThat && !mentionsUnique && !mentionsTomorrow && !ordinalReference) {
    return { status: "unresolved" };
  }

  if (mentionsNew) {
    if (active?.kind === "draft" && !ordinalReference) {
      return {
        status: "resolved",
        target: {
          kind: "draft",
          guestName: state?.reservationSlots?.guestName,
          roomType: state?.reservationSlots?.roomType,
          numGuests: state?.reservationSlots?.numGuests,
          checkIn: state?.reservationSlots?.checkIn,
          checkOut: state?.reservationSlots?.checkOut,
          source: "active",
        },
      };
    }
    const newestReservation = orderedReservationHistory.at(-1);
    if (newestReservation?.reservationId) return { status: "resolved", target: newestReservation };
  }

  if (ordinalReference) {
    const validation = validateOrdinalReservationReference(state, ordinalReference);
    if (validation?.ok) return { status: "resolved", target: validation.target };
    if (validation && !validation.ok) {
      return { status: "out_of_range", requested: validation.requested, availableCount: validation.availableCount };
    }
    return { status: "ambiguous" };
  }

  if (mentionsThat && !hasSelectedTarget && reservationCandidates.length > 1) {
    return { status: "ambiguous" };
  }

  if (mentionsThat && active) {
    const activeReservationTarget =
      active.kind === "reservation"
        ? buildCanonicalReservationTarget(state, active.reservationId, "active")
        : null;
    return {
      status: "resolved",
      target:
        active.kind === "draft"
          ? {
            kind: "draft",
            guestName: state?.reservationSlots?.guestName,
            roomType: state?.reservationSlots?.roomType,
            numGuests: state?.reservationSlots?.numGuests,
            checkIn: state?.reservationSlots?.checkIn,
            checkOut: state?.reservationSlots?.checkOut,
            source: "active",
          }
          : (activeReservationTarget || {
            kind: "reservation",
            reservationId: active.reservationId || undefined,
            source: "active",
          }),
    };
  }

  if ((mentionsThat || mentionsUnique) && (singleActionableReservation?.reservationId || singleReservationReference?.reservationId)) {
    return { status: "resolved", target: singleActionableReservation || singleReservationReference! };
  }

  if (mentionsUnique) {
    return reservationCandidates.length > 1 ? { status: "ambiguous" } : { status: "unresolved" };
  }

  if (mentionsTomorrow) {
    const tomorrow = toISODateOffset(1);
    const tomorrowMatches = candidates.filter((candidate) => candidate.checkIn === tomorrow);
    if (tomorrowMatches.length === 1) return { status: "resolved", target: tomorrowMatches[0] };
    if (tomorrowMatches.length > 1) return { status: "ambiguous" };
  }

  if (mentionsOther || mentionsPrevious) {
    if (alternateReservations.length === 1) {
      return { status: "resolved", target: alternateReservations[0] };
    }
    if (mentionsPrevious && active?.kind === "draft" && reservationCandidates.length === 1) {
      return { status: "resolved", target: reservationCandidates[0] };
    }
    if (alternateReservations.length > 1) return { status: "ambiguous" };
  }

  return { status: "unresolved" };
}

function buildReservationReferenceClarification(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "Necesito una precisión: ¿te referís a la reserva nueva, a la anterior o a la de una fecha específica? Si podés, pasame el código o la fecha."
    : lang === "pt"
      ? "Preciso de uma confirmação: você se refere à reserva nova, à anterior ou à de uma data específica? Se puder, me envie o código ou a data."
      : "I need one clarification: do you mean the new booking, the previous one, or the one for a specific date? If possible, share the booking code or date.";
}
// Historial seguro con fallback silencioso
async function getRecentHistorySafe(
  hotelId: string,
  channel: ChannelMessage["channel"],
  conversationId: string,
  limit = CONFIG.HISTORY_LIMIT,
  observe?: (history: MessageDoc[] | null) => void,
): Promise<ChannelMessage[]> {
  try { return await getRecentHistory(hotelId, channel, conversationId, limit, observe); }
  catch (err) { console.error("⚠️ getRecentHistory fallback [] por error:", err); observe?.(null); return []; }
}

function toStrictSlots(slots?: DbReservationSlots | null): ReservationSlotsStrict {
  return {
    guestName: slots?.guestName,
    roomType: slots?.roomType,
    checkIn: slots?.checkIn,
    checkOut: slots?.checkOut,
    numGuests: slots?.numGuests != null ? String(slots?.numGuests) : undefined,
    locale: typeof slots?.locale === "string" && slots.locale.trim() ? slots.locale.trim() : undefined,
  };
}

function mergeReservationSlots(
  ...sources: Array<Partial<ReservationSlotsStrict> | DbReservationSlots | null | undefined>
): ReservationSlotsStrict {
  const merged: ReservationSlotsStrict = {};
  for (const src of sources) {
    if (!src) continue;
    if (typeof src.guestName === "string" && src.guestName.trim()) merged.guestName = src.guestName.trim();
    if (typeof src.roomType === "string" && src.roomType.trim()) merged.roomType = src.roomType.trim();
    if (typeof src.checkIn === "string" && src.checkIn.trim()) merged.checkIn = src.checkIn.trim();
    if (typeof src.checkOut === "string" && src.checkOut.trim()) merged.checkOut = src.checkOut.trim();
    if (src.numGuests != null && String(src.numGuests).trim()) merged.numGuests = String(src.numGuests).trim();
    if (typeof src.locale === "string" && src.locale.trim()) merged.locale = src.locale.trim();
  }
  return merged;
}

function toLC(msg: ChannelMessage) {
  const txt = String(msg.content || msg.suggestion || "").trim();
  if (!txt) return null;
  if (msg.role === "ai" || msg.sender === "assistant") return new AIMessage(txt);
  return new HumanMessage(txt);
}

function sortAscByTimestamp<T extends { timestamp?: string; createdAt?: string }>(a: T, b: T) {
  const ta = new Date(a.timestamp || 0).getTime();
  const tb = new Date(b.timestamp || 0).getTime();
  if (ta !== tb) return ta - tb;
  const ca = new Date(a.createdAt || 0).getTime();
  const cb = new Date(b.createdAt || 0).getTime();
  return ca - cb;
}

async function getRecentHistory(
  hotelId: string,
  channel: ChannelMessage["channel"],
  conversationId: string,
  limit = CONFIG.HISTORY_LIMIT,
  observe?: (history: MessageDoc[]) => void,
): Promise<ChannelMessage[]> {
  const arr: MessageDoc[] = await getMessagesByConversation({
    hotelId, conversationId, limit: Math.max(limit * 3, 24),
  });

  observe?.(arr);

  const normalized: Array<ChannelMessage & { createdAt?: string }> = arr.map((d) => ({
    messageId: d.messageId,
    hotelId: d.hotelId,
    channel: d.channel as ChannelMessage["channel"],
    sender: (d as any).sender ?? "Usuario",
    content: d.content ?? "",
    suggestion: d.suggestion ?? "",
    approvedResponse: d.approvedResponse,
    respondedBy: d.respondedBy,
    status: d.status as ChannelMessage["status"],
    timestamp: d.timestamp ?? "",
    createdAt: d.createdAt,
    time: (d as any).time,
    role: (d as any).role,
    conversationId: d.conversationId ?? undefined,
    guestId: (d as any).guestId,
    detectedLanguage: (d as any).detectedLanguage,
  }));

  return normalized.filter((m) => m.channel === channel)
    .sort(sortAscByTimestamp).slice(-limit);
}

// Extrae texto plano desde contenido LC que puede ser string o array de partes
function extractTextFromLCContent(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map(part => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") return String(part.text || part.content || "");
      return "";
    }).join(" ").trim();
  }
  if (typeof content === "object") {
    if (content.text) return String(content.text);
    if (content.content) return String(content.content);
  }
  return "";
}

function extractLastAIText(messages: any[] | undefined): string {
  if (!Array.isArray(messages) || messages.length === 0) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const id = Array.isArray(m?.id) ? m.id : [];
    const isAI = id.includes("AIMessage") || m?.type === "ai" || m?.role === "ai";
    if (!isAI) continue;
    const text = extractTextFromLCContent(m?.content);
    if (text) return text;
  }
  return "";
}

/** Timeout defensivo para el grafo */
async function withTimeout<T>(p: Promise<T>, ms: number, label = "graph", closeObservation?: () => void): Promise<T> {
  let t: any;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new Error(`[${label}] timeout ${ms}ms`)), ms);
  });
  try { return await Promise.race([p, timeout]); }
  finally {
    clearTimeout(t);
    closeObservation?.();
  }
}

/** Emite por adapter si está; si no, por SSE directo */
// ===== Agent: OutputFormatter =====
// Emite la respuesta final al canal/SSE. Si existe payload enriquecido, lo adjunta.
async function emitReply(conversationId: string, text: string, sendReply?: (reply: string) => Promise<void>, rich?: RichPayload) {
  if (sendReply) { await sendReply(text); }
  else {
    const { emitToConversation } = await import("@/lib/web/eventBus");
    emitToConversation(conversationId, { type: "message", sender: "assistant", text, timestamp: safeNowISO(), ...(rich ? { rich } : {}) });
    console.log("📡 [reply] fallback SSE directo (sin adapter)");
  }
}

/** Fallback determinista muy simple si el grafo falla o no devuelve texto */
function ruleBasedFallback(lang: string, userText: string): string {
  const t = (userText || "").toLowerCase();
  const es = lang.startsWith("es"), pt = lang.startsWith("pt");
  const wantsReservation = /reserv|book|quero reservar|quiero reservar/.test(t);
  if (wantsReservation) {
    return es
      ? "Para avanzar con tu reserva necesito: nombre del huésped, tipo de habitación, fecha de check-in y fecha de check-out. ¿Me lo compartís?"
      : pt
        ? "Para prosseguir com a sua reserva preciso: nome do hóspede, tipo de quarto, data de check-in e check-out. Pode me enviar?"
        : "To proceed with your booking I need: guest name, room type, check-in date and check-out date. Could you share them?";
  }
  const modifyInquiryReply = buildModifyInquiryReply(
    lang.startsWith("pt") ? "pt" : lang.startsWith("es") ? "es" : "en",
    userText
  );
  if (modifyInquiryReply) return modifyInquiryReply;
  return es ? "¿En qué puedo ayudarte?"
    : pt ? "Em que posso ajudar?"
      : "How can I help you?";
}

/** NLU mínima para elegir playbook */
export function detectIntent(
  userText: string,
  state: Pick<ConversationState, "draft" | "confirmedBooking">
): "reservation" | "modify" | "ambiguous" {
  const t = (userText || "").toLowerCase();
  const normalizedReservationIntent = normalizeReservationIntent(userText || "");
  if (normalizedReservationIntent.kind === "modify") return "modify";
  const asksModify = /(modific|cambi|alter|mudar|change|update|editar|edit|corrig)/.test(t) || /(cancel|anul|dar de baja)/.test(t);
  const asksReserve = /(reserv|book|quero reservar|quiero reservar|hacer una reserva|fazer uma reserva)/.test(t);
  const asksAvailabilityReservation =
    /\b(disponibil\w*|availability)\b/.test(t) &&
    /\b(tienen?|hay|have|quiero saber si tienen|quiero consultar|consultar|for|para|este|this|weekend|fin de semana)\b/.test(t);
  if (asksModify) return "modify";
  if (asksReserve) return "reservation";
  if (asksAvailabilityReservation) return "reservation";
  if (state?.draft && /(esa|mi|minha)\s+reserva|that booking/.test(t)) return "modify";
  return "ambiguous";
}

// === NEW: mapping structured intent → category (coherencia interna)
export function mapStructuredIntentToCategory(
  intent:
    | "general_question"
    | "reservation_inquiry"
    | "checkin_info"
    | "checkout_info"
    | "amenities_info"
    | "pricing_request"
    | "cancellation_policy"
    | "location_directions"
    | "out_of_scope"
): string {
  switch (intent) {
    case "reservation_inquiry": return "reservation";
    case "cancellation_policy": return "cancel_reservation";
    case "pricing_request": return "reservation";
    case "checkin_info": return "checkin_info";
    case "checkout_info": return "checkout_info";
    case "amenities_info": return "amenities_info";
    case "location_directions": return "directions_info";
    case "general_question": return "retrieval_based";
    case "out_of_scope": return "out_of_scope";
    default: return "retrieval_based";
  }
}

function looksTransactionalPricingIntent(text: string): boolean {
  const t = String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const hasPriceSignal =
    /\b(precio|precios|tarifa|tarifas|rate|rates|price|prices|cotiz(?:acion|acion|ar)?|quote|quotes)\b/.test(t) ||
    /\b(cuanto|quanto|how much)\s+(sale|cuesta|cost|is)\b/.test(t);
  const hasReservationSignal = /\b(habitacion|room|rooms|single|individual|double|doble|matrimonial|twin|queen|king|triple|suite|familiar|reserva|reservar|booking)\b/.test(t);
  return hasPriceSignal && hasReservationSignal;
}

type DominantTurnDomain =
  | "reservation"
  | "pricing"
  | "policies"
  | "faq"
  | "fallback";

function detectDominantTurnDomain(
  text: string,
  lang: "es" | "en" | "pt"
): {
  dominant: DominantTurnDomain;
  hasMultiple: boolean;
  hasReservation: boolean;
  hasPricing: boolean;
  hasPolicies: boolean;
  hasFaq: boolean;
} {
  const rawText = String(text || "");
  const normalized = rawText
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const normalizedReservationIntent = normalizeReservationIntent(rawText);
  const extracted = extractSlotsFromText(rawText, lang);
  const hasExplicitBookingVerb =
    /\b(reserv(ar|a|o)?|book(?:ing)?|booking)\b/.test(normalized);
  const hasReservationObject =
    /\b(reserva|booking|reservation)\b/.test(normalized);
  const hasReservation =
    normalizedReservationIntent.kind === "modify" ||
    normalizedReservationIntent.kind === "cancel" ||
    hasExplicitBookingVerb ||
    (hasReservationObject && Boolean(extracted.checkIn || extracted.checkOut || extracted.roomType || extracted.numGuests || extracted.guestName));
  const hasPricing = looksTransactionalPricingIntent(rawText);
  const hasPolicies =
    /\b(mascotas?|pets?|pet[- ]?friendly|aceptan mascotas|permiten mascotas|allowed pets|politicas?|policies?|policy|condiciones)\b/.test(normalized);
  const hasFaq =
    /\b(desayuno|breakfast|wifi|wi[- ]?fi|internet|pileta|piscina|pool|spa|gym|gimnasio|parking|estacionamiento|amenities|check[- ]?in|check[- ]?out)\b/.test(normalized);

  const domains = [
    hasReservation ? "reservation" : null,
    hasPricing ? "pricing" : null,
    hasPolicies ? "policies" : null,
    hasFaq ? "faq" : null,
  ].filter(Boolean) as DominantTurnDomain[];

  const dominant =
    domains.includes("reservation")
      ? "reservation"
      : domains.includes("pricing")
        ? "pricing"
        : domains.includes("policies")
          ? "policies"
          : domains.includes("faq")
            ? "faq"
            : "fallback";

  return {
    dominant,
    hasMultiple: domains.length > 1,
    hasReservation,
    hasPricing,
    hasPolicies,
    hasFaq,
  };
}


function isExplicitModifyExitTurn(text: string): boolean {
  const normalized = normalizeReferenceText(text || "");
  return Boolean(
    /\b(no\s+quiero\s+modific(ar|arla|arl[oa]?)|ya\s+no\s+quiero\s+modific(ar|arla|arl[oa]?)|no\s+la\s+quiero\s+modific(ar|ar)|olvida\s+la\s+modificaci[oó]n|dejala\s+as[ii]|dejalo\s+as[ii])\b/.test(normalized)
  );
}

function buildPricingClarificationReply(
  lang: "es" | "en" | "pt",
  slots: ReservationSlotsStrict
): string {
  const roomLabel =
    slots.roomType
      ? localizeRoomType(String(slots.roomType), lang)
      : lang === "es"
        ? "una habitación"
        : lang === "pt"
          ? "um quarto"
          : "a room";
  if (lang === "es") {
    return `Puedo cotizar ${roomLabel}. Para darte un precio exacto necesito fechas y cantidad de huéspedes.`;
  }
  if (lang === "pt") {
    return `Posso cotar ${roomLabel}. Para passar um valor exato, preciso das datas e da quantidade de hóspedes.`;
  }
  return `I can quote ${roomLabel}. To give you an exact price, I need the dates and guest count.`;
}

function isRoomTypeFollowupInReservation(
  lcHistory: (HumanMessage | AIMessage)[],
  text: string,
  lang: "es" | "en" | "pt"
): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 24) return false;
  const slots = extractSlotsFromText(trimmed, lang);
  if (!slots.roomType || slots.checkIn || slots.checkOut || slots.numGuests || slots.guestName) return false;
  const lastAi = [...lcHistory].reverse().find((m) => m instanceof AIMessage) as AIMessage | undefined;
  const lastText = String(lastAi?.content || "").toLowerCase();
  return /\b(tipo de habitaci[oó]n|tipo de quarto|room type)\b/.test(lastText);
}

function isGuestsFollowupInReservation(
  lcHistory: (HumanMessage | AIMessage)[],
  text: string,
  lang: "es" | "en" | "pt"
): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 24) return false;
  const slots = extractSlotsFromText(trimmed, lang);
  const normalized = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const isPureGuestCount =
    /^\d{1,2}$/.test(trimmed) ||
    /^(un|uno|una|dos|tres|cuatro|cinco|seis|sete|siete|ocho|nueve|diez|one|two|three|four|five|six|seven|eight|nine|ten|um|uma)$/i.test(normalized);
  if ((!slots.numGuests && !isPureGuestCount) || slots.checkIn || slots.checkOut || slots.roomType || slots.guestName) return false;
  const lastAi = [...lcHistory].reverse().find((m) => m instanceof AIMessage) as AIMessage | undefined;
  const lastText = String(lastAi?.content || "").toLowerCase();
  return /\b(cu[aá]ntos hu[eé]spedes|n[uú]mero de hu[eé]spedes|numero de hu[eé]spedes|cantidad de hu[eé]spedes|quantos h[oó]spedes|n[uú]mero de h[oó]spedes|how many guests)\b/.test(
    lastText
  );
}

function isGuestNameFollowupInReservation(
  lcHistory: (HumanMessage | AIMessage)[],
  text: string
): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 60) return false;
  if (!looksLikeName(trimmed)) return false;
  const lastAi = [...lcHistory].reverse().find((m) => m instanceof AIMessage) as AIMessage | undefined;
  const lastText = String(lastAi?.content || "").toLowerCase();
  return /\b(a nombre de qui[eé]n ser[ií]a la reserva|a nombre de qui[eé]n quer[eé]s dejar la reserva|nombre y apellido|what name should i use for the reservation|under which name should i leave the booking|full name|nome e sobrenome|em nome de quem seria a reserva|em nome de quem voc[eê] quer deixar a reserva)\b/.test(lastText);
}

function hasHolderCorrectionIntent(text: string): boolean {
  const normalized = normalizeReferenceText(text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  return Boolean(
    /\b(cambiar|cambiemos|cambia|cambiaria|cambiaría|corregir|corregi|corregime|modificar|modifica|poner|dejar|actualizar)\b.*\b(nombre|titular)\b/.test(normalized) ||
    /\b(nombre|titular)\b.*\b(cambiar|corregir|modificar|poner|dejar|actualizar)\b/.test(normalized) ||
    /\ba nombre de quien\b/.test(normalized) ||
    /\bquien va la reserva\b/.test(normalized) ||
    /\bel nombre de la reserva\b/.test(normalized)
  );
}

function hasDraftHolderCorrectionIntent(text: string): boolean {
  return hasHolderCorrectionIntent(text);
}

function buildAskDraftHolderName(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "¿A nombre de quién querés dejar la reserva?"
    : lang === "pt"
      ? "Em nome de quem você quer deixar a reserva?"
      : "Under which name would you like to leave the booking?";
}

function buildConfirmedHolderChangeNotSupportedReply(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "Por ahora no puedo cambiar el titular de una reserva confirmada."
    : lang === "pt"
      ? "Por enquanto não posso alterar o titular de uma reserva confirmada."
      : "I can't change the holder of a confirmed booking right now.";
}

function resolveDraftHolderCandidate(
  text: string,
  lang: "es" | "en" | "pt",
  options: { allowBareName?: boolean } = {}
): string | undefined {
  const extracted = extractSlotsFromText(text, lang);
  const extractedCandidate = String(extracted.guestName || "").trim();
  if (extractedCandidate && isSafeGuestName(extractedCandidate) && !isMetalinguisticHolderCandidate(extractedCandidate)) {
    return normalizeNameCase(extractedCandidate);
  }
  const trimmed = String(text || "").trim();
  if (!options.allowBareName) return undefined;
  if (!isSafeGuestName(trimmed) || isMetalinguisticHolderCandidate(trimmed)) return undefined;
  return normalizeNameCase(trimmed);
}

function hasActiveReservationDomain(pre: PreLLMResult): boolean {
  const st = pre.st;
  const focus = getConversationFocus(st);
  const hasDraftSlots = Boolean(
    st?.reservationSlots?.roomType ||
    st?.reservationSlots?.checkIn ||
    st?.reservationSlots?.checkOut ||
    st?.reservationSlots?.numGuests ||
    st?.reservationSlots?.guestName
  );
  const hasTurnLevelSlots = Boolean(
    pre.currSlots?.roomType ||
    pre.currSlots?.checkIn ||
    pre.currSlots?.checkOut ||
    pre.currSlots?.numGuests ||
    pre.currSlots?.guestName
  );
  return Boolean(
    pre.inModifyMode ||
    st?.activeFlow === "reservation" ||
    st?.activeFlow === "modify_reservation" ||
    st?.desiredAction === "create" ||
    st?.desiredAction === "modify" ||
    pre.prevCategory === "reservation" ||
    pre.prevCategory === "modify_reservation" ||
    st?.conversationStage === "reservation_quoted" ||
    st?.salesStage === "quote" ||
    st?.activeReservationContext?.kind === "draft" ||
    st?.activeReservationContext?.kind === "reservation" ||
    hasDraftSlots ||
    hasTurnLevelSlots ||
    focus?.active
  );
}

function isReservationConfirmSignal(text: string): boolean {
  if (isPureConfirm(text)) return true;
  const compact = normalizeReferenceText(text || "").replace(/\s+/g, "");
  return /^(confirmar+|confirmo|comfirmar+|confimar+|cofirmar+|conmfirmar+|confirmame|confirma|confirmalo|confirmarla|confirmarr+)$/.test(compact);
}

function isStrictCreateProposalConfirmation(text: string): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;
  const normalized = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  return /^(confirmar|comfirmar|confimar|cofirmar)$/.test(normalized);
}

function isQuotedCreateNegativeReply(text: string): boolean {
  const normalized = normalizeReferenceText(text || "");
  return /^(no|no gracias|todavia no|todavia no gracias|aun no|aun no gracias)$/.test(normalized);
}

function buildQuotedCreateConfirmClarification(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "Si querés confirmar la reserva, respondé solo “CONFIRMAR”. Si querés cambiar algo de la propuesta, decímelo."
    : lang === "pt"
      ? "Se quiser confirmar a reserva, responda apenas “CONFIRMAR”. Se quiser alterar algo da proposta, me diga."
      : 'If you want to confirm the booking, reply only with "CONFIRMAR". If you want to change something in the proposal, tell me.';
}

function buildQuotedCreateProposalPausedReply(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "Perfecto, no confirmo esta propuesta. Si querés cambiar fechas, habitación o huéspedes, decímelo."
    : lang === "pt"
      ? "Perfeito, não confirmo esta proposta. Se quiser alterar datas, quarto ou hóspedes, me diga."
      : "Understood, I will not confirm this proposal. If you want to change dates, room type, or guests, tell me.";
}

function isPendingCreateProposalContext(
  pre: Pick<PreLLMResult, "inModifyMode" | "lang" | "lcHistory" | "st">,
  text: string
): boolean {
  const quotedProposalStatusQuery = isAskAvailabilityStatusQuery(text, pre.lang);
  const quotedProposalTimeConfirmSide = askedToConfirmCheckTime(pre.lcHistory, pre.lang);
  return Boolean(
    !pre.inModifyMode &&
    !quotedProposalStatusQuery &&
    !(quotedProposalTimeConfirmSide && isPureAffirmative(text, pre.lang)) &&
    (
      askedToConfirmReservation(pre.lcHistory) ||
      pre.st?.lastProposal ||
      pre.st?.salesStage === "quote" ||
      pre.st?.conversationStage === "reservation_quoted"
    )
  );
}

function hasStrongReservationDomainExitIntent(text: string): boolean {
  const normalized = normalizeReferenceText(text || "");
  const normalizedIntent = normalizeReservationIntent(text || "");
  return Boolean(
    normalizedIntent.kind === "cancel" ||
    /\b(wifi|wi-fi|internet|pileta|piscina|pool|spa|gym|gimnasio|parking|estacionamiento|factura|invoice|pago|payment|ayuda|help|soporte|support)\b/.test(normalized)
  );
}

function isReservationSnapshotFollowupSignal(pre: PreLLMResult, text: string): boolean {
  const normalized = normalizeReferenceText(text || "");
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 48) return false;
  const hasSnapshotContext =
    pre.prevCategory === "reservation_snapshot" ||
    Boolean(pre.st?.selectedReservationTarget?.reservationId) ||
    pre.st?.activeReservationContext?.kind === "reservation";
  if (!hasSnapshotContext) return false;
  return Boolean(
    /\b(esa|la misma|el mismo)\b/.test(normalized) ||
    extractReservationOrdinalReference(normalized) ||
    /\b(mostrame|muestrame|mostrarme|mostrar|ver|detalle|detalles|resumen|snapshot|captura)\b/.test(normalized) ||
    /\b(como quedo|como quedó|como queda|como quedaria|como quedaría)\b/.test(normalized)
  );
}

function isReservationModifySubstateSignal(pre: PreLLMResult, text: string): boolean {
  const activeField = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
  if (!activeField) return false;
  const normalized = normalizeReferenceText(text || "");
  const trimmed = String(text || "").trim();
  const extracted = extractSlotsFromText(text || "", pre.lang);
  if (!trimmed || trimmed.length > 48) return false;
  if (activeField === "guests") {
    return Boolean(
      extracted.numGuests ||
      /^\d{1,2}$/.test(trimmed) ||
      /\b(persona|personas|huesped|huespedes|guest|guests|hospede|hospedes)\b/.test(normalized)
    );
  }
  if (activeField === "roomType") {
    return Boolean(extracted.roomType);
  }
  if (activeField === "dates") {
    const range = extractDateRangeFromText(text || "");
    return Boolean(
      range.checkIn ||
      range.checkOut ||
      /\b\d{1,2}\s+noches?\b|\b\d{1,2}\s+nights?\b|\b\d{1,2}\s+noites?\b/.test(normalized)
    );
  }
  return false;
}

function getReservationDomainLockSignal(pre: PreLLMResult, text: string): {
  active: boolean;
  compatible: boolean;
  breaksLock: boolean;
  confirmSignal: boolean;
  snapshotFollowup: boolean;
  modifySubstate: boolean;
  roomTypeOnly: boolean;
  guestCount: boolean;
  nightCount: boolean;
  breakfastPreference: boolean;
} {
  const active = hasActiveReservationDomain(pre);
  const normalized = normalizeReferenceText(text || "");
  const trimmed = String(text || "").trim();
  const extracted = extractSlotsFromText(text || "", pre.lang);
  const roomTypeOnly = Boolean(extracted.roomType) && !extracted.checkIn && !extracted.checkOut && !extracted.numGuests;
  const guestCount = Boolean(extracted.numGuests) && !extracted.checkIn && !extracted.checkOut;
  const nightCount =
    /\b\d{1,2}\s+noches?\b|\b\d{1,2}\s+nights?\b|\b\d{1,2}\s+noites?\b/.test(normalized) ||
    /^(una|dos|tres|cuatro|cinco|one|two|three|four|five|uma|duas|tres|quatro|cinco)\s+(noche|noches|night|nights|noite|noites)\b/.test(normalized);
  const breakfastPreference =
    /^(con|sin)\s+desayuno\b/.test(normalized) ||
    /^(with|without)\s+breakfast\b/.test(normalized) ||
    /^(com|sem)\s+cafe\s+da\s+manha\b/.test(normalized);
  const confirmSignal = isReservationConfirmSignal(text || "");
  const snapshotFollowup = isReservationSnapshotFollowupSignal(pre, text || "");
  const modifySubstate = isReservationModifySubstateSignal(pre, text || "");
  const breaksLock = hasStrongReservationDomainExitIntent(text || "");
  const compatible =
    active &&
    !breaksLock &&
    trimmed.length <= 40 &&
    (roomTypeOnly || guestCount || nightCount || breakfastPreference || confirmSignal || snapshotFollowup || modifySubstate);
  return { active, compatible, breaksLock, confirmSignal, snapshotFollowup, modifySubstate, roomTypeOnly, guestCount, nightCount, breakfastPreference };
}

function buildReservationDomainLockReply(
  pre: PreLLMResult,
  signal: {
    confirmSignal: boolean;
    snapshotFollowup: boolean;
    modifySubstate: boolean;
    roomTypeOnly: boolean;
    guestCount: boolean;
    nightCount: boolean;
    breakfastPreference: boolean;
  },
  nextSlots: ReservationSlotsStrict
): string {
  const canonicalTargetId =
    pre.st?.selectedReservationTarget?.reservationId ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st.activeReservationContext.reservationId
      : undefined);
  const canonicalRecord = canonicalTargetId
    ? buildReservationCanonicalState(pre.st).byId.get(canonicalTargetId)
    : undefined;
  const derivedSlots = {
    ...(pre.st?.reservationSlots || {}),
    ...(pre.currSlots || {}),
    ...(nextSlots || {}),
  } as ReservationSlotsStrict;
  const knownSlots = (canonicalRecord
    ? {
      guestName: canonicalRecord.guestName || derivedSlots.guestName,
      roomType: canonicalRecord.roomType || derivedSlots.roomType,
      checkIn: canonicalRecord.checkIn || derivedSlots.checkIn,
      checkOut: canonicalRecord.checkOut || derivedSlots.checkOut,
      numGuests: canonicalRecord.numGuests || derivedSlots.numGuests,
      locale: pre.lang,
    }
    : derivedSlots) as ReservationSlotsStrict;
  const inModifyFlow =
    pre.inModifyMode ||
    pre.st?.desiredAction === "modify" ||
    pre.st?.activeFlow === "modify_reservation" ||
    pre.prevCategory === "modify_reservation";

  if (inModifyFlow) {
    if (signal.snapshotFollowup) {
      return pre.lang === "es"
        ? "Seguimos trabajando sobre esa reserva. Decime qué cambio querés hacer."
        : pre.lang === "pt"
          ? "Seguimos trabalhando nessa reserva. Me diga qual alteração você quer fazer."
          : "We are still working on that booking. Tell me what you want to change.";
    }
    if (signal.guestCount) {
      return pre.lang === "es"
        ? "Perfecto. Tomo esa nueva cantidad de huéspedes para la modificación. ¿Querés cambiar algo más?"
        : pre.lang === "pt"
          ? "Perfeito. Considero essa nova quantidade de hóspedes na alteração. Quer mudar mais alguma coisa?"
          : "Got it. I will use that new guest count for the change. Would you like to change anything else?";
    }
    if (signal.roomTypeOnly) {
      return pre.lang === "es"
        ? "Perfecto. Tomo ese tipo de habitación para la modificación. ¿Querés cambiar algo más?"
        : pre.lang === "pt"
          ? "Perfeito. Considero esse tipo de quarto na alteração. Quer mudar mais alguma coisa?"
          : "Got it. I will use that room type for the change. Would you like to change anything else?";
    }
    if (signal.nightCount) {
      return pre.lang === "es"
        ? "Perfecto. Para cambiar la estadía necesito las fechas exactas de check-in y check-out."
        : pre.lang === "pt"
          ? "Perfeito. Para alterar a estadia, preciso das datas exatas de check-in e check-out."
          : "Got it. To change the stay length, I need the exact check-in and check-out dates.";
    }
    if (signal.breakfastPreference) {
      return pre.lang === "es"
        ? "Lo tomo en cuenta, pero para modificar la reserva necesito definir fechas, habitación o huéspedes."
        : pre.lang === "pt"
          ? "Levo isso em conta, mas para alterar a reserva preciso definir datas, quarto ou hóspedes."
          : "I will keep that in mind, but to modify the booking I need dates, room type, or guest count.";
    }
  }

  if (signal.confirmSignal) {
    return pre.lang === "es"
      ? "Perfecto, tomo eso como confirmación y sigo con la reserva."
      : pre.lang === "pt"
        ? "Perfeito, tomo isso como confirmação e sigo com a reserva."
        : "Got it, I will treat that as confirmation and continue with the booking.";
  }
  if (signal.snapshotFollowup) {
    return pre.lang === "es"
      ? "Seguimos sobre esa reserva. Decime si querés verla, modificarla o cancelarla."
      : pre.lang === "pt"
        ? "Seguimos nessa reserva. Me diga se você quer vê-la, alterá-la ou cancelá-la."
        : "We are still on that booking. Tell me if you want to view, modify, or cancel it.";
  }
  const createMissingField = getNextCreateFlowMissingField(knownSlots);
  if (createMissingField && pre.msg.channel === "email") {
    return buildCreateFlowPrompt(pre.lang, createMissingField, pre.msg.channel, knownSlots as ReservationSlotsStrict);
  }
  if (!knownSlots.checkIn) return buildAskMissingDate(pre.lang, "checkIn");
  if (!knownSlots.checkOut) return buildAskMissingDate(pre.lang, "checkOut");
  if (!knownSlots.numGuests) return buildAskGuests(pre.lang);
  if (!knownSlots.roomType) {
    return pre.lang === "es"
      ? "¿Qué tipo de habitación querés reservar?"
      : pre.lang === "pt"
        ? "Que tipo de quarto você quer reservar?"
        : "Which room type would you like to book?";
  }
  if (!isSafeGuestName(knownSlots.guestName || "")) return buildAskGuestName(pre.lang);
  if (signal.breakfastPreference) {
    return pre.lang === "es"
      ? "Perfecto, lo tengo en cuenta para la reserva. ¿Confirmás que seguimos con esos datos?"
      : pre.lang === "pt"
        ? "Perfeito, vou considerar isso na reserva. Você confirma que seguimos com esses dados?"
        : "Got it, I will keep that in mind for the booking. Do you want to continue with those details?";
  }
  return pre.lang === "es"
    ? "Perfecto, sigo con tu reserva."
    : pre.lang === "pt"
      ? "Perfeito, continuo com sua reserva."
      : "Perfect, I will continue with your booking.";
}

function isReservationFlowStillActive(pre: PreLLMResult): boolean {
  const focus = getConversationFocus(pre.st);
  return Boolean(
    hasActiveReservationDomain(pre) ||
    pre.prevCategory === "reservation_snapshot" ||
    pre.st?.selectedReservationTarget?.reservationId ||
    pre.st?.modifyState?.activeField ||
    askedToConfirmReservation(pre.lcHistory) ||
    focus?.active
  );
}

function shouldUseReservationLocalFallback(
  pre: PreLLMResult,
  nextCategory: string | null | undefined,
  finalText: string,
  signal: ReturnType<typeof getReservationDomainLockSignal>
): boolean {
  const rawTurnText = String(pre.msg.content || "");
  const dominantTurnDomain = detectDominantTurnDomain(rawTurnText, pre.lang);
  const extracted = extractSlotsFromText(rawTurnText, pre.lang);
  const hasExtractedReservationSlots = Boolean(
    extracted.checkIn ||
    extracted.checkOut ||
    extracted.roomType ||
    extracted.numGuests ||
    extracted.guestName
  );
  const modifyContextActive =
    pre.inModifyMode ||
    pre.st?.activeFlow === "modify_reservation" ||
    pre.st?.desiredAction === "modify" ||
    pre.prevCategory === "modify_reservation" ||
    getConversationFocus(pre.st)?.subFlow === "modify";
  const createContextActive = isCreateContextActive(pre);
  const cancelContextActive =
    Boolean(pre.st?.pendingCancellation?.reservationId) ||
    pre.st?.activeFlow === "cancel_reservation" ||
    pre.st?.desiredAction === "cancel" ||
    pre.prevCategory === "cancel_reservation" ||
    getConversationFocus(pre.st)?.subFlow === "cancel";
  const shouldAllowCrossDomainOverride =
    (modifyContextActive || cancelContextActive || createContextActive) &&
    !hasExtractedReservationSlots &&
    (dominantTurnDomain.hasFaq || dominantTurnDomain.hasPolicies);
  if (shouldAllowCrossDomainOverride) return false;
  if (signal.breaksLock) return false;
  if (!isReservationFlowStillActive(pre)) return false;
  if (
    ((pre.st as any)?.pendingAvailabilityVerification && isPureAffirmative(String(pre.msg.content || ""), pre.lang)) ||
    isAskAvailabilityStatusQuery(String(pre.msg.content || ""), pre.lang)
  ) {
    return false;
  }
  return Boolean(
    nextCategory === "retrieval_based" ||
    nextCategory === "out_of_scope" ||
    nextCategory === "amenities" ||
    nextCategory === "amenities_info" ||
    nextCategory === "billing" ||
    nextCategory === "support" ||
    isContactHotelText(finalText, pre.lang)
  );
}

function buildReservationLocalFallbackReply(
  pre: PreLLMResult,
  signal: ReturnType<typeof getReservationDomainLockSignal>,
  nextSlots: ReservationSlotsStrict
): { nextCategory: "reservation" | "modify_reservation" | "reservation_snapshot"; finalText: string } {
  const canonicalTargetId =
    pre.st?.selectedReservationTarget?.reservationId ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st.activeReservationContext.reservationId
      : undefined);
  const canonicalRecord = canonicalTargetId
    ? buildReservationCanonicalState(pre.st).byId.get(canonicalTargetId)
    : undefined;
  const derivedSlots = {
    ...(pre.st?.reservationSlots || {}),
    ...(pre.currSlots || {}),
    ...(nextSlots || {}),
  } as ReservationSlotsStrict;
  const knownSlots = (canonicalRecord
    ? {
      guestName: canonicalRecord.guestName || derivedSlots.guestName,
      roomType: canonicalRecord.roomType || derivedSlots.roomType,
      checkIn: canonicalRecord.checkIn || derivedSlots.checkIn,
      checkOut: canonicalRecord.checkOut || derivedSlots.checkOut,
      numGuests: canonicalRecord.numGuests || derivedSlots.numGuests,
      locale: pre.lang,
    }
    : derivedSlots) as ReservationSlotsStrict;
  const activeModifyField = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
  const inModifyFlow =
    pre.inModifyMode ||
    pre.st?.desiredAction === "modify" ||
    pre.st?.activeFlow === "modify_reservation" ||
    pre.prevCategory === "modify_reservation";
  const inSnapshotFlow =
    pre.prevCategory === "reservation_snapshot" ||
    Boolean(pre.st?.selectedReservationTarget?.reservationId);
  const inConfirmFlow =
    (!inModifyFlow && askedToConfirmReservation(pre.lcHistory)) ||
    pre.st?.salesStage === "quote" ||
    pre.st?.conversationStage === "reservation_quoted";

  if (inModifyFlow) {
    if (activeModifyField === "guests") {
      return {
        nextCategory: "modify_reservation",
        finalText:
          pre.lang === "es"
            ? "Seguimos modificando huéspedes. Decime la nueva cantidad de huéspedes."
            : pre.lang === "pt"
              ? "Seguimos alterando os hóspedes. Me diga a nova quantidade de hóspedes."
              : "We are still changing guests. Tell me the new guest count.",
      };
    }
    if (activeModifyField === "dates") {
      const missingModifySide = resolveModifyDatesContextualMissingSide(pre, nextSlots);
      return {
        nextCategory: "modify_reservation",
        finalText:
          missingModifySide
            ? buildAskMissingDate(pre.lang, missingModifySide)
            : pre.lang === "es"
              ? "Seguimos modificando fechas. Decime el nuevo check-in y check-out."
              : pre.lang === "pt"
                ? "Seguimos alterando as datas. Me diga o novo check-in e check-out."
                : "We are still changing dates. Tell me the new check-in and check-out.",
      };
    }
    if (activeModifyField === "roomType") {
      return {
        nextCategory: "modify_reservation",
        finalText:
          pre.lang === "es"
            ? "Seguimos modificando la habitación. Decime el nuevo tipo de habitación."
            : pre.lang === "pt"
              ? "Seguimos alterando o quarto. Me diga o novo tipo de quarto."
              : "We are still changing the room. Tell me the new room type.",
      };
    }
    return {
      nextCategory: "modify_reservation",
      finalText: buildModifyGuidance(pre.lang, nextSlots),
    };
  }

  if (inSnapshotFlow && !signal.confirmSignal) {
    return {
      nextCategory: "reservation_snapshot",
      finalText:
        pre.lang === "es"
          ? "Decime qué reserva querés ver o gestionar: la primera, la segunda, la última, o pasame el código."
          : pre.lang === "pt"
            ? "Me diga qual reserva você quer ver ou gerir: a primeira, a segunda, a última, ou me passe o código."
            : "Tell me which booking you want to view or manage: the first, second, last, or share the booking code.",
    };
  }

  if (inConfirmFlow) {
    return {
      nextCategory: "reservation",
      finalText:
        pre.lang === "es"
          ? "Seguimos en el cierre de la reserva. Si querés confirmarla, respondé \"confirmar\". Si querés cambiar algo, decímelo."
          : pre.lang === "pt"
            ? "Seguimos no fechamento da reserva. Se quiser confirmá-la, responda \"confirmar\". Se quiser mudar algo, me diga."
            : "We are still closing the booking. If you want to confirm it, reply \"confirmar\". If you want to change something, tell me.",
    };
  }

  if (!knownSlots.checkIn) return { nextCategory: "reservation", finalText: buildAskMissingDate(pre.lang, "checkIn") };
  if (!knownSlots.checkOut) return { nextCategory: "reservation", finalText: buildAskMissingDate(pre.lang, "checkOut") };
  if (!knownSlots.roomType) {
    return {
      nextCategory: "reservation",
      finalText:
        pre.lang === "es"
          ? "Seguimos con tu reserva. ¿Qué tipo de habitación querés?"
          : pre.lang === "pt"
            ? "Seguimos com a sua reserva. Que tipo de quarto você quer?"
            : "We are still working on your booking. Which room type do you want?",
    };
  }
  const createMissingField = getNextCreateFlowMissingField(knownSlots as ReservationSlotsStrict);
  if (createMissingField && pre.msg.channel === "email") {
    return {
      nextCategory: "reservation",
      finalText: buildCreateFlowPrompt(pre.lang, createMissingField, pre.msg.channel, knownSlots as ReservationSlotsStrict),
    };
  }
  if (!knownSlots.numGuests) return { nextCategory: "reservation", finalText: buildAskGuests(pre.lang) };
  if (!isSafeGuestName(knownSlots.guestName || "")) return { nextCategory: "reservation", finalText: buildAskGuestName(pre.lang) };
  return {
    nextCategory: "reservation",
    finalText: buildReservationDomainLockReply(pre, signal, nextSlots),
  };
}

function assessReservationDateCoherence(
  checkIn?: string,
  checkOut?: string,
  maxNights = 90
): { ok: true; nights: number } | { ok: false; reason: "check_order" | "range_too_long" } | null {
  if (!checkIn || !checkOut) return null;
  const ci = /^\d{4}-\d{2}-\d{2}$/.test(checkIn) ? new Date(`${checkIn}T00:00:00Z`) : new Date(checkIn);
  const co = /^\d{4}-\d{2}-\d{2}$/.test(checkOut) ? new Date(`${checkOut}T00:00:00Z`) : new Date(checkOut);
  if (Number.isNaN(ci.getTime()) || Number.isNaN(co.getTime())) return { ok: false, reason: "check_order" };
  const nights = Math.round((co.getTime() - ci.getTime()) / 86400000);
  if (nights <= 0) return { ok: false, reason: "check_order" };
  if (nights > maxNights) return { ok: false, reason: "range_too_long" };
  return { ok: true, nights };
}

function extractRawOrderedDateRange(text: string): { checkIn?: string; checkOut?: string } | null {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const numeric = raw.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s*(?:al|hasta|a|-|→|->|—)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i);
  if (numeric) {
    const toIso = (token: string) => {
      const parts = token.split(/[/-]/).map((part) => part.trim());
      if (parts.length !== 3) return undefined;
      const [dd, mm, yyyyRaw] = parts;
      const yyyy = yyyyRaw.length === 2 ? `20${yyyyRaw}` : yyyyRaw;
      return `${yyyy.padStart(4, "0")}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
    };
    return { checkIn: toIso(numeric[1]), checkOut: toIso(numeric[2]) };
  }
  const months: Record<string, number> = {
    enero: 1, ene: 1, january: 1, jan: 1,
    febrero: 2, feb: 2, february: 2,
    marzo: 3, mar: 3, march: 3,
    abril: 4, abr: 4, apr: 4, april: 4,
    mayo: 5, may: 5,
    junio: 6, jun: 6, june: 6,
    julio: 7, jul: 7, july: 7,
    agosto: 8, ago: 8, aug: 8, august: 8,
    septiembre: 9, setiembre: 9, sept: 9, sep: 9, september: 9,
    octubre: 10, oct: 10, october: 10,
    noviembre: 11, nov: 11, november: 11,
    diciembre: 12, dic: 12, dec: 12, december: 12,
  };
  const monthRange = raw
    .toLowerCase()
    .match(/(\d{1,2})\s*(?:de\s+)?([a-záéíóúñ]+)(?:\s+de\s+(\d{4}))?\s*(?:al|hasta|a)\s*(\d{1,2})\s*(?:de\s+)?([a-záéíóúñ]+)?(?:\s+de\s+(\d{4}))?/i);
  if (!monthRange) return null;
  const nowYear = new Date().getFullYear();
  const month1 = months[monthRange[2]];
  const month2 = months[monthRange[5]] || month1;
  if (!month1 || !month2) return null;
  const year1 = monthRange[3] ? parseInt(monthRange[3], 10) : nowYear;
  const year2 = monthRange[6] ? parseInt(monthRange[6], 10) : year1;
  return {
    checkIn: `${String(year1).padStart(4, "0")}-${String(month1).padStart(2, "0")}-${String(parseInt(monthRange[1], 10)).padStart(2, "0")}`,
    checkOut: `${String(year2).padStart(4, "0")}-${String(month2).padStart(2, "0")}-${String(parseInt(monthRange[4], 10)).padStart(2, "0")}`,
  };
}

function anchorCreateDayRangeToDraft(
  pre: Pick<PreLLMResult, "st" | "prevCategory" | "inModifyMode">,
  text: string,
  slots?: Partial<ReservationSlotsStrict> | null
): { checkIn?: string; checkOut?: string } {
  if (pre.inModifyMode) return {};
  const focus = getConversationFocus(pre.st);
  const createContextActive =
    pre.st?.activeFlow === "reservation" ||
    pre.st?.desiredAction === "create" ||
    pre.prevCategory === "reservation" ||
    focus?.subFlow === "create";
  if (!createContextActive) return {};
  if (extractDateRangeFromText(text).checkIn || extractDateRangeFromText(text).checkOut) return {};
  if (extractRawOrderedDateRange(text)?.checkIn || extractRawOrderedDateRange(text)?.checkOut) return {};
  if (hasNumericDateRangeWithoutYear(text)) return {};
  const compactDayRange = String(text || "").match(/\b(?:del?\s+)?(\d{1,2})\s*(?:al|hasta|a)\s*(\d{1,2})\b/i);
  if (!compactDayRange) return {};
  const knownSlots = mergeReservationSlots(pre.st?.reservationSlots, slots || {});
  const baseIso = knownSlots.checkIn || knownSlots.checkOut;
  if (!baseIso || !/^\d{4}-\d{2}-\d{2}$/.test(baseIso)) return {};
  const [baseYear, baseMonth] = baseIso.split("-").map((part) => parseInt(part, 10));
  const checkInDay = parseInt(compactDayRange[1], 10);
  const checkOutDay = parseInt(compactDayRange[2], 10);
  if (
    !Number.isFinite(baseYear) ||
    !Number.isFinite(baseMonth) ||
    !Number.isFinite(checkInDay) ||
    !Number.isFinite(checkOutDay)
  ) {
    return {};
  }
  return {
    checkIn: `${String(baseYear).padStart(4, "0")}-${String(baseMonth).padStart(2, "0")}-${String(checkInDay).padStart(2, "0")}`,
    checkOut: `${String(baseYear).padStart(4, "0")}-${String(baseMonth).padStart(2, "0")}-${String(checkOutDay).padStart(2, "0")}`,
  };
}

function hasNumericDateRangeWithoutYear(text: string): boolean {
  return /\b\d{1,2}[/-]\d{1,2}\b(?![/-]\d{2,4})\s*(?:al|hasta|a|-|→|->|—)\s*\b\d{1,2}[/-]\d{1,2}\b(?![/-]\d{2,4})/i.test(
    String(text || "")
  );
}

function extractRelativeWeekendDateRange(
  text: string,
  baseDate = new Date()
): { checkIn?: string; checkOut?: string } {
  const normalized = normalizeReferenceText(text || "");
  if (!normalized) return {};
  const mentionsWeekend =
    /\b(este\s+finde|este\s+fin\s+de\s+semana|this\s+weekend|este\s+fim\s+de\s+semana|fim\s+de\s+semana)\b/.test(normalized);
  const mentionsSaturdayToSunday =
    /\b(sabado|saturday)\b.*\b(al|a|y|and)\b.*\b(domingo|sunday)\b(?:\s+(proximo|next))?/.test(normalized);
  if (!mentionsWeekend && !mentionsSaturdayToSunday) return {};

  const anchor = new Date(baseDate.getTime());
  anchor.setUTCHours(0, 0, 0, 0);
  const weekday = anchor.getUTCDay();
  const saturdayDelta = weekday === 6 ? 0 : weekday === 0 ? 6 : 6 - weekday;
  anchor.setUTCDate(anchor.getUTCDate() + saturdayDelta);

  const checkIn = anchor.toISOString().slice(0, 10);
  const checkOutDate = new Date(anchor.getTime());
  checkOutDate.setUTCDate(checkOutDate.getUTCDate() + 1);
  const checkOut = checkOutDate.toISOString().slice(0, 10);
  return { checkIn, checkOut };
}

function extractRelativeWeekdayRange(
  text: string,
  baseDate = new Date()
): { checkIn?: string; checkOut?: string } {
  const normalized = normalizeReferenceText(text || "");
  if (!normalized) return {};
  if (extractRelativeWeekendDateRange(text, baseDate).checkIn) return {};
  const weekdayIndex: Record<string, number> = {
    domingo: 0,
    sunday: 0,
    lunes: 1,
    monday: 1,
    martes: 2,
    tuesday: 2,
    miercoles: 3,
    wednesday: 3,
    jueves: 4,
    thursday: 4,
    viernes: 5,
    friday: 5,
    sabado: 6,
    saturday: 6,
  };
  const match = normalized.match(
    /\b(domingo|sunday|lunes|monday|martes|tuesday|miercoles|wednesday|jueves|thursday|viernes|friday|sabado|saturday)\b\s*(?:al|a|y|and|hasta(?:\s+el|\s+la)?)\s*\b(domingo|sunday|lunes|monday|martes|tuesday|miercoles|wednesday|jueves|thursday|viernes|friday|sabado|saturday)\b/
  );
  if (!match) return {};
  const startWeekday = weekdayIndex[match[1]];
  const endWeekday = weekdayIndex[match[2]];
  if (typeof startWeekday !== "number" || typeof endWeekday !== "number") return {};
  const todayIso = new Date(baseDate.getTime()).toISOString().slice(0, 10);
  const checkIn = firstWeekdayOnOrAfter(todayIso, startWeekday);
  if (!checkIn) return {};
  const checkOut = firstWeekdayStrictlyAfter(checkIn, endWeekday);
  if (!checkOut) return {};
  return { checkIn, checkOut };
}

function extractRelativeWeekdayDate(
  text: string,
  baseDate = new Date()
): { checkIn?: string; checkOut?: string } {
  const explicitDates = extractDateRangeFromText(text);
  if (explicitDates.checkIn || explicitDates.checkOut) return {};
  const rawOrderedDates = extractRawOrderedDateRange(text);
  if (rawOrderedDates?.checkIn || rawOrderedDates?.checkOut) return {};
  if (extractRelativeWeekendDateRange(text, baseDate).checkIn) return {};
  const relativeWeekday = detectShortRelativeWeekday(text);
  if (typeof relativeWeekday !== "number") return {};
  const todayIso = new Date(baseDate.getTime()).toISOString().slice(0, 10);
  const anchoredCheckIn = firstWeekdayOnOrAfter(todayIso, relativeWeekday);
  return anchoredCheckIn ? { checkIn: anchoredCheckIn } : {};
}

async function extractSupportedTemporalDateRange(
  text: string,
  lang: "es" | "en" | "pt"
): Promise<{ checkIn?: string; checkOut?: string }> {
  const explicitDates = extractDateRangeFromText(text);
  if (explicitDates.checkIn || explicitDates.checkOut) return explicitDates;
  if (hasNumericDateRangeWithoutYear(text)) {
    const lightDates = extractDateRangeFromTextLight(text);
    if (lightDates.checkIn || lightDates.checkOut) return lightDates;
  }
  const chronoDates = await chronoExtractDateRange(text, lang);
  if (chronoDates.checkIn || chronoDates.checkOut) return chronoDates;
  return explicitDates;
}

function detectModifyTemporalSideIntent(
  text: string,
  temporalDates?: { checkIn?: string; checkOut?: string }
): "checkIn" | "checkOut" | undefined {
  const directSideIntent = detectDateSideFromText(text);
  if (directSideIntent) return directSideIntent;
  if (!temporalDates?.checkIn && !temporalDates?.checkOut) return undefined;
  const normalized = normalizeReferenceText(text || "");
  const mentionsCheckIn = /\b(ingreso|ingresar|ingresaria|ingresaría|entro|entrar|entraria|entraría|llego|llegar|llegaria|llegaría|arribo|arribar)\b/.test(normalized);
  const mentionsCheckOut = /\b(salida|salgo|salir|egreso|egresar|retirada|partida|partir|me voy|me iria|me iría)\b/.test(normalized);
  if (mentionsCheckIn && !mentionsCheckOut) return "checkIn";
  if (mentionsCheckOut && !mentionsCheckIn) return "checkOut";
  return undefined;
}

function buildModifyPartialDateSlots(
  baseSlots: ReservationSlotsStrict,
  temporalDates: { checkIn?: string; checkOut?: string },
  sideIntent?: "checkIn" | "checkOut"
): ReservationSlotsStrict {
  const next = { ...baseSlots };
  if (sideIntent === "checkIn") {
    next.checkIn = temporalDates.checkIn || temporalDates.checkOut || next.checkIn;
    next.checkOut = undefined;
    return next;
  }
  if (sideIntent === "checkOut") {
    next.checkOut = temporalDates.checkOut || temporalDates.checkIn || next.checkOut;
    next.checkIn = undefined;
    return next;
  }
  return {
    ...next,
    ...temporalDates,
  };
}

function resolveModifyDatesContextualMissingSide(
  pre: Pick<PreLLMResult, "st">,
  slots?: Partial<ReservationSlotsStrict> | null
): "checkIn" | "checkOut" | undefined {
  const activeField = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
  if (activeField !== "dates") return undefined;
  const knownSlots = {
    ...(pre.st?.reservationSlots || {}),
    ...(slots || {}),
  } as ReservationSlotsStrict;
  if (knownSlots.checkIn && !knownSlots.checkOut) return "checkOut";
  if (!knownSlots.checkIn && knownSlots.checkOut) return "checkIn";
  return undefined;
}

function detectShortRelativeWeekday(text: string): number | undefined {
  const normalized = normalizeReferenceText(text || "").trim();
  if (!normalized) return undefined;
  if (/\d/.test(normalized)) return undefined;
  const weekdayMap: Array<[RegExp, number]> = [
    [/\b(domingo|sunday)\b/, 0],
    [/\b(lunes|monday)\b/, 1],
    [/\b(martes|tuesday)\b/, 2],
    [/\b(miercoles|miércoles|wednesday)\b/, 3],
    [/\b(jueves|thursday)\b/, 4],
    [/\b(viernes|friday)\b/, 5],
    [/\b(sabado|sábado|saturday)\b/, 6],
  ];
  for (const [pattern, weekday] of weekdayMap) {
    if (pattern.test(normalized)) return weekday;
  }
  return undefined;
}

function firstWeekdayStrictlyAfter(baseIso: string, weekday: number): string | undefined {
  const base = new Date(`${baseIso}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return undefined;
  const candidate = new Date(base.getTime());
  let delta = (weekday - candidate.getUTCDay() + 7) % 7;
  if (delta === 0) delta = 7;
  candidate.setUTCDate(candidate.getUTCDate() + delta);
  return candidate.toISOString().slice(0, 10);
}

function firstWeekdayOnOrAfter(baseIso: string, weekday: number): string | undefined {
  const base = new Date(`${baseIso}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return undefined;
  const candidate = new Date(base.getTime());
  const delta = (weekday - candidate.getUTCDay() + 7) % 7;
  candidate.setUTCDate(candidate.getUTCDate() + delta);
  return candidate.toISOString().slice(0, 10);
}

function anchorRelativeWeekdayToCheckOutAfterCheckIn(
  text: string,
  temporalDates: { checkIn?: string; checkOut?: string },
  checkInIso?: string
): { checkIn?: string; checkOut?: string } {
  if (!checkInIso) return temporalDates;
  const explicitDates = extractDateRangeFromText(text);
  if (explicitDates.checkIn || explicitDates.checkOut) return temporalDates;
  const rawOrderedDates = extractRawOrderedDateRange(text);
  if (rawOrderedDates?.checkIn || rawOrderedDates?.checkOut) return temporalDates;
  const relativeWeekday = detectShortRelativeWeekday(text);
  if (typeof relativeWeekday !== "number") return temporalDates;
  const anchoredCheckOut = firstWeekdayStrictlyAfter(checkInIso, relativeWeekday);
  if (!anchoredCheckOut) return temporalDates;
  return { checkOut: anchoredCheckOut };
}

function anchorModifyRelativeDateToContext(
  pre: Pick<PreLLMResult, "st">,
  text: string,
  temporalDates: { checkIn?: string; checkOut?: string },
  slots?: Partial<ReservationSlotsStrict> | null
): { checkIn?: string; checkOut?: string } {
  const contextualMissingSide = resolveModifyDatesContextualMissingSide(pre, slots);
  if (contextualMissingSide !== "checkOut") return temporalDates;
  const knownSlots = {
    ...(pre.st?.reservationSlots || {}),
    ...(slots || {}),
  } as ReservationSlotsStrict;
  if (!knownSlots.checkIn || knownSlots.checkOut) return temporalDates;
  return anchorRelativeWeekdayToCheckOutAfterCheckIn(text, temporalDates, knownSlots.checkIn);
}

function resolveCreateDatesContextualMissingSide(
  pre: Pick<PreLLMResult, "st" | "prevCategory">,
  slots?: Partial<ReservationSlotsStrict> | null
): "checkIn" | "checkOut" | undefined {
  const focus = getConversationFocus(pre.st);
  const createFlowActive =
    focus?.subFlow === "create" ||
    pre.st?.activeFlow === "reservation" ||
    pre.st?.desiredAction === "create" ||
    pre.prevCategory === "reservation";
  if (!createFlowActive || pre.st?.salesStage === "close") return undefined;
  const knownSlots = {
    ...(pre.st?.reservationSlots || {}),
    ...(slots || {}),
  } as ReservationSlotsStrict;
  const missingField = getNextCreateFlowMissingField(knownSlots);
  return missingField === "checkIn" || missingField === "checkOut" ? missingField : undefined;
}

function anchorCreateRelativeDateToContext(
  pre: Pick<PreLLMResult, "st" | "prevCategory">,
  text: string,
  temporalDates: { checkIn?: string; checkOut?: string },
  slots?: Partial<ReservationSlotsStrict> | null
): { checkIn?: string; checkOut?: string } {
  const contextualMissingSide = resolveCreateDatesContextualMissingSide(pre, slots);
  if (!contextualMissingSide) return temporalDates;
  const explicitTemporalSide = detectModifyTemporalSideIntent(text, temporalDates);
  const knownSlots = {
    ...(pre.st?.reservationSlots || {}),
    ...(slots || {}),
  } as ReservationSlotsStrict;
  if (contextualMissingSide === "checkOut" && knownSlots.checkIn && !knownSlots.checkOut) {
    const anchored = anchorRelativeWeekdayToCheckOutAfterCheckIn(text, temporalDates, knownSlots.checkIn);
    if (anchored.checkOut) return { checkOut: anchored.checkOut };
    if (temporalDates.checkIn || temporalDates.checkOut) {
      return { checkOut: temporalDates.checkOut || temporalDates.checkIn };
    }
    return temporalDates;
  }
  if (contextualMissingSide === "checkIn" && !knownSlots.checkIn) {
    if (explicitTemporalSide === "checkOut" && (temporalDates.checkIn || temporalDates.checkOut)) {
      return { checkOut: temporalDates.checkOut || temporalDates.checkIn };
    }
    if (temporalDates.checkIn || temporalDates.checkOut) {
      return { checkIn: temporalDates.checkIn || temporalDates.checkOut };
    }
    const relativeWeekday = detectShortRelativeWeekday(text);
    if (typeof relativeWeekday !== "number") return temporalDates;
    const todayIso = new Date().toISOString().slice(0, 10);
    const anchoredCheckIn = firstWeekdayOnOrAfter(todayIso, relativeWeekday);
    return anchoredCheckIn ? { checkIn: anchoredCheckIn } : temporalDates;
  }
  return temporalDates;
}

function anchorAvailabilityInquiryDateToContext(
  pre: Pick<PreLLMResult, "st" | "prevCategory">,
  text: string,
  temporalDates: { checkIn?: string; checkOut?: string },
  slots?: Partial<ReservationSlotsStrict> | null
): { checkIn?: string; checkOut?: string } {
  if (!isAvailabilityInquiryActive(pre)) return temporalDates;
  const knownSlots = mergeReservationSlots(pre.st?.reservationSlots, slots || {});
  const missingField = getNextAvailabilityInquiryMissingField(knownSlots);
  if (missingField !== "checkIn" && missingField !== "checkOut") return temporalDates;
  if (missingField === "checkOut" && knownSlots.checkIn) {
    const anchored = anchorRelativeWeekdayToCheckOutAfterCheckIn(text, temporalDates, knownSlots.checkIn);
    if (anchored.checkOut) return { checkOut: anchored.checkOut };
    if (temporalDates.checkIn || temporalDates.checkOut) {
      return { checkOut: temporalDates.checkOut || temporalDates.checkIn };
    }
    return temporalDates;
  }
  if (missingField === "checkIn") {
    if (temporalDates.checkIn || temporalDates.checkOut) {
      return { checkIn: temporalDates.checkIn || temporalDates.checkOut };
    }
    const relativeWeekday = detectShortRelativeWeekday(text);
    if (typeof relativeWeekday !== "number") return temporalDates;
    const todayIso = new Date().toISOString().slice(0, 10);
    const anchoredCheckIn = firstWeekdayOnOrAfter(todayIso, relativeWeekday);
    return anchoredCheckIn ? { checkIn: anchoredCheckIn } : temporalDates;
  }
  return temporalDates;
}

function hasModifyDateCorrectionCue(text: string): boolean {
  const normalized = normalizeReferenceText(text || "").trim();
  if (!normalized) return false;
  return /\b(no|perdon|perdón|disculpa|disculpá|quise decir|queria decir|quería decir|me equivoque|me equivoqué)\b/.test(normalized);
}

function hasModifyDatesEntrySignal(
  sideIntent: ReturnType<typeof detectDateSideFromText>,
  userDates: { checkIn?: string; checkOut?: string },
  rawOrdered: { checkIn?: string; checkOut?: string } | null
): boolean {
  if (sideIntent) return true;
  if (userDates?.checkIn || userDates?.checkOut) return true;
  if (rawOrdered?.checkIn || rawOrdered?.checkOut) return true;
  return false;
}

function buildInvalidReservationDatesReply(lang: "es" | "en" | "pt", reason: "check_order" | "range_too_long" | "invalid_format"): string {
  if (reason === "invalid_format") {
    return lang === "es"
      ? "La fecha ingresada no es válida. ¿Podés corregirla?"
      : lang === "pt"
        ? "A data informada não é válida. Pode corrigi-la?"
        : "That date is not valid. Can you correct it?";
  }
  if (reason === "range_too_long") {
    return lang === "es"
      ? "Las fechas no son válidas para una reserva estándar. La estadía quedó demasiado larga. ¿Querés que las corrijamos?"
      : lang === "pt"
        ? "As datas não são válidas para uma reserva padrão. A estadia ficou longa demais. Quer corrigi-las?"
        : "Those dates are not valid for a standard booking. The stay became too long. Do you want to correct them?";
  }
  return lang === "es"
    ? "Las fechas parecen inconsistentes. El check-out debe ser posterior al check-in. ¿Podés confirmarlas?"
    : lang === "pt"
      ? "As datas parecem inconsistentes. O check-out deve ser posterior ao check-in. Pode confirmá-las?"
      : "Those dates look inconsistent. Check-out must be after check-in. Can you confirm them?";
}

function buildInvalidCreateCalendarDateReply(
  lang: "es" | "en" | "pt",
  field: "checkIn" | "checkOut"
): string {
  const label = field === "checkIn" ? "check-in" : "check-out";
  return lang === "es"
    ? `La fecha de ${label} no es válida. ¿Cuál sería la fecha correcta?`
    : lang === "pt"
      ? `A data de ${label} não é válida. Qual seria a data correta?`
      : `The ${label} date is not valid. What is the correct date?`;
}

function buildInvalidCreateCheckOutReply(lang: "es" | "en" | "pt"): string {
  return lang === "es"
    ? "La fecha de check-out debe ser posterior al check-in. ¿Cuál sería la nueva fecha de check-out? (dd/mm/aaaa)"
    : lang === "pt"
      ? "A data de check-out deve ser posterior ao check-in. Qual seria a nova data de check-out? (formato dd/mm/aaaa)"
      : "Check-out must be after check-in. What would the new check-out date be? (format dd/mm/yyyy)";
}

function detectRawReservationDateIssue(text: string): { reason: "check_order" | "range_too_long" | "invalid_format" } | null {
  const raw = String(text || "").trim();
  if (!raw) return null;

  const broadNumericTokens = Array.from(raw.matchAll(/\b(\d{1,4}[/-]\d{1,4}[/-]\d{2,4})\b/g)).map((match) => match[1]);
  if (!broadNumericTokens.length) return null;

  const strictNumericTokens: string[] = [];
  for (const token of broadNumericTokens) {
    if (!/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(token)) {
      return { reason: "invalid_format" };
    }
    const iso = ddmmyyyyToISO(token);
    if (!iso) return { reason: "invalid_format" };
    strictNumericTokens.push(iso);
  }

  if (strictNumericTokens.length >= 2) {
    const rawCoherence = assessReservationDateCoherence(strictNumericTokens[0], strictNumericTokens[1]);
    if (rawCoherence && !rawCoherence.ok) return { reason: rawCoherence.reason };
  }

  return null;
}

// === NEW: intentar structured prompt (enriquecedor/fallback)
export async function tryStructuredAnalyze(params: {
  hotelId: string;
  lang: "es" | "en" | "pt";
  channel: string;
  userQuery: string;
}): Promise<null | {
  answer: string;
  intent:
  | "general_question"
  | "reservation_inquiry"
  | "checkin_info"
  | "checkout_info"
  | "amenities_info"
  | "pricing_request"
  | "cancellation_policy"
  | "location_directions"
  | "out_of_scope";
  entities?: { checkin_date?: string; checkout_date?: string; guests?: number; room_type?: string; channel?: string; };
  actions?: { type: string; detail: string }[];
  handoff?: boolean;
  missing_fields?: Array<"checkin_date" | "checkout_date" | "guests" | "room_type" | "contact">;
  language?: "es" | "en" | "pt";
}> {
  try {
    // Skip structured analysis in test/DEBUG environments or when missing API key to avoid timeouts
    const isTestEnv = ENABLE_TEST_FASTPATH;
    if (!FORCE_GENERATION && (isTestEnv || !process.env.OPENAI_API_KEY)) {
      return null;
    }
    const hotel = await getHotelConfigSafe(params.hotelId);
    const model = applyLlmRetryPolicy(new ChatOpenAI({
      model: CONFIG.STRUCTURED_MODEL,
      temperature: 0.2,
    }));

    const servicesText =
      (hotel?.reservations?.forceCanonicalQuestion ? "- Pregunta canónica activa\n" : "") +
      (hotel?.hotelName ? `- Nombre: ${hotel.hotelName}\n` : "") +
      (hotel?.country ? `- País: ${hotel.country}\n` : "");

    // Construyo prompt como string plano (puedes ajustar si quieres usar ChatPromptTemplate)
    const formatInstructions = `Responde solo en JSON válido con la siguiente estructura: { answer: string, intent: string, entities: object, actions: array, handoff: boolean, missing_fields: array, language: string }`;
    const prompt = `Eres un asistente virtual de un hotel.\nDebes responder SIEMPRE en el idioma: ${params.lang}.\nSé cordial, breve y profesional. No inventes datos.\n\nContexto del hotel:\n- Nombre: ${hotel?.hotelName || "Hotel"}\n- Dirección: ${hotel?.address || hotel?.city || ""}\n- Servicios: ${servicesText || "- "}\n\nReglas del dominio:\n- Si el usuario consulta por reservas, solicita (si faltan): fechas (check-in y check-out), cantidad de huéspedes y tipo de habitación.\n- En check-in/check-out, informa horarios y requisitos conocidos.\n- En amenities/servicios, responde con lo disponible en el contexto.\n- Si no hay información suficiente o es un caso operacional (precio final, políticas personalizadas, gestión compleja), marca \"handoff\": true y sugiere \"notify_reception\".\n- Si la consulta está fuera del dominio hotelero, clasifica \"intent\": \"out_of_scope\", responde con cortesía y no inventes.\n\nFormato de salida: ${formatInstructions}\n\nCanal: ${params.channel}\nUsuario: ${params.userQuery}`;

    // Usa .withStructuredOutput() para obtener la respuesta validada por Zod
    // Convierte el Zod schema a JSON Schema puro para evitar el error de response_format
    // JSON Schema plano para el output estructurado (evita bug de zod-to-json-schema)
    const hotelAssistantJsonSchema = {
      type: "object",
      properties: {
        answer: { type: "string", description: "Respuesta final al usuario en lenguaje natural." },
        intent: {
          type: "string",
          enum: [
            "general_question",
            "reservation_inquiry",
            "checkin_info",
            "checkout_info",
            "amenities_info",
            "pricing_request",
            "cancellation_policy",
            "location_directions",
            "out_of_scope"
          ],
          description: "Intención principal inferida."
        },
        entities: {
          type: "object",
          properties: {
            checkin_date: { type: "string", description: "Fecha de check-in en ISO-8601 si se menciona.", nullable: true },
            checkout_date: { type: "string", description: "Fecha de check-out en ISO-8601 si se menciona.", nullable: true },
            guests: { type: "number", description: "Cantidad de huéspedes si se menciona.", nullable: true },
            room_type: { type: "string", description: "Tipo de habitación si se menciona.", nullable: true },
            channel: { type: "string", description: "Canal de origen (web, whatsapp, email) si aplica.", nullable: true }
          },
          additionalProperties: false,
          description: "Entidades relevantes detectadas."
        },
        actions: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              type: {
                type: "string",
                enum: [
                  "collect_missing_info",
                  "create_reservation_draft",
                  "send_policy_info",
                  "notify_reception",
                  "no_action"
                ],
                description: "Tipo de acción sugerida."
              },
              detail: { type: "string", description: "Detalle textual para logs / operator." }
            },
            required: ["type", "detail"],
            additionalProperties: false
          },
          description: "Acciones recomendadas tras analizar la consulta."
        },
        handoff: { type: "boolean", description: "true si debe intervenir un humano." },
        missing_fields: {
          type: "array",
          items: {
            type: "string",
            enum: ["checkin_date", "checkout_date", "guests", "room_type", "contact"]
          },
          description: "Campos que faltan para completar la gestión."
        },
        language: {
          type: "string",
          enum: ["es", "en", "pt"],
          description: "Idioma usado en la respuesta."
        }
      },
      required: ["answer", "intent", "entities", "actions", "handoff", "missing_fields", "language"],
      additionalProperties: false
    };
    const structuredLlm = model.withStructuredOutput(hotelAssistantJsonSchema);
    const result = await structuredLlm.invoke(prompt);
    return result as any;
  } catch (e) {
    console.warn("[structured] fallback/analysis error:", (e as any)?.message || e);
    return null;
  }
}


// *************************************************
const convQueues = new Map<string, Promise<any>>();
function runQueued<T>(convId: string, fn: () => Promise<T>): Promise<T> {
  const prev = convQueues.get(convId) || Promise.resolve();
  const next = prev.then(fn, fn);
  // Store a handled promise to avoid unhandled rejection warnings while preserving propagation to the caller
  const handled = next.then(
    (val) => {
      if (convQueues.get(convId) === handled || convQueues.get(convId) === next) {
        convQueues.delete(convId);
      }
      return val;
    },
    (err) => {
      if (convQueues.get(convId) === handled || convQueues.get(convId) === next) {
        convQueues.delete(convId);
      }
      // Swallow rejection for the stored promise to prevent global unhandled rejection,
      // but let the original `next` (returned) carry the rejection to the caller.
      return undefined as any;
    }
  );
  convQueues.set(convId, handled);
  return next;
}
// *************************************************

// === División en preLLM, bodyLLM, posLLM ===
// ===== Agent: InputNormalizer (preLLM) =====
type PreLLMResult = {
  readonly createDraftRevision?: Readonly<CreateDraftRevision>;
  lang: "es" | "en" | "pt";
  hotelConfig?: {
    defaultLanguage?: string | null;
    hotelName?: string;
    assistantBranding?: {
      displayName?: string;
      roleLabel?: string;
      acknowledgementLabel?: "Encantado" | "Encantada" | "Un gusto";
    } | null;
  } | null;
  currSlots: ReservationSlotsStrict;
  prevCategory: string | null;
  prevSlotsStrict: ReservationSlotsStrict;
  st: any;
  stateForPlaybook: ConversationState;
  intent: string;
  inModifyMode: boolean;
  hasDraftOrConfirmed: boolean;
  promptKey: string;
  systemInstruction: string;
  lcHistory: (HumanMessage | AIMessage)[];
  recentHistory?: ChannelMessage[];
  hints: string[];
  draftExists: boolean;
  guest: any;
  conversationId: string;
  msg: ChannelMessage;
  options?: { sendReply?: (reply: string) => Promise<void>; mode?: ChannelMode; skipPersistIncoming?: boolean; };
};

type LabC05Turn = {
  bodyEntered: boolean;
  decisionObserved: boolean;
  lastResolution?: ReservationReferenceResolution;
};

const labC05Turns = new WeakMap<PreLLMResult, LabC05Turn>();
const sinRdaTurns = new WeakMap<PreLLMResult, TurnObservation>();

function labC05Selected(pre: PreLLMResult): boolean {
  try {
    const hotelId = process.env.LAB_C05_HOTEL_ID;
    const conversationId = process.env.LAB_C05_CONVERSATION_ID;
    return process.env.LAB_C05_CAPTURE === "1" &&
      pre.msg.channel === "web" &&
      Boolean(hotelId && hotelId === pre.msg.hotelId) &&
      Boolean(conversationId && conversationId === pre.conversationId);
  } catch {
    return false;
  }
}

function labC05Log(
  pre: PreLLMResult,
  event: string,
  point: string,
  buildFields: () => Record<string, unknown> | undefined,
) {
  const logToLab = labC05Turns.has(pre);
  const observer = sinRdaTurns.get(pre);
  const capture = observer?.accepts(event, point);
  if (!logToLab && !capture) return;
  let fields;
  try {
    fields = buildFields();
  } catch {
    if (capture) observer?.markPartial();
    return;
  }
  if (!fields) return;
  if (capture) observer?.record(event, point, fields);
  if (!logToLab) return;
  try {
    debugLog(`[lab-c05][${event}]`, {
      hotelId: pre.msg.hotelId,
      conversationId: pre.conversationId,
      incomingMessageId: pre.msg.messageId,
      sourceMsgId: pre.msg.sourceMsgId,
      channel: pre.msg.channel,
      point,
      ...fields,
    });
  } catch {
    // Experimental logging is best-effort.
  }
}

function labC05Slots(slots?: ReservationSlotsStrict | null) {
  return slots == null ? slots : {
    checkIn: slots.checkIn,
    checkOut: slots.checkOut,
    roomType: typeof slots.roomType === "string" ? slots.roomType.slice(0, 80) : undefined,
    numGuests: slots.numGuests,
    locale: slots.locale,
    hasGuestName: Boolean(slots.guestName),
  };
}

function labC05State(state: any) {
  if (state == null) return state;
  const { activeReservationContext, conversationFocus, selectedReservationTarget } = state;
  return {
    lastCategory: state.lastCategory,
    activeFlow: state.activeFlow,
    desiredAction: state.desiredAction,
    salesStage: state.salesStage,
    activeReservationContext: activeReservationContext == null ? activeReservationContext : {
      kind: activeReservationContext.kind,
      reservationId: activeReservationContext.reservationId,
      phase: activeReservationContext.phase,
    },
    conversationFocus: conversationFocus == null ? conversationFocus : {
      subFlow: conversationFocus.subFlow,
      active: conversationFocus.active,
    },
    selectedReservationTarget: selectedReservationTarget == null ? selectedReservationTarget : {
      kind: selectedReservationTarget.kind,
      reservationId: selectedReservationTarget.reservationId,
      source: selectedReservationTarget.source,
    },
    reservationSlots: labC05Slots(state.reservationSlots),
    lastProposal: state.lastProposal == null ? state.lastProposal : "present",
    pendingAvailabilityVerification: state.pendingAvailabilityVerification == null
      ? state.pendingAvailabilityVerification : "present",
    modifyState: state.modifyState == null ? state.modifyState : "present",
  };
}

function labC05Decision(
  pre: PreLLMResult,
  point: string,
  readDecision: () => [
    purpose: string,
    resolution?: ReservationReferenceResolution,
    target?: { kind: string; reservationId?: string } | null,
    missingField?: string | null,
  ] | undefined,
) {
  const turn = labC05Turns.get(pre);
  if (!turn && !sinRdaTurns.get(pre)?.accepts("decision", point)) return;
  labC05Log(pre, "decision", point, () => {
    const decision = readDecision();
    if (!decision) return;
    if (turn) turn.decisionObserved = true;
    const [purpose, resolution, target, missingField] = decision;
    const observedResolution = resolution ?? turn?.lastResolution;
    return {
      purpose,
      missingField,
      resolution: observedResolution?.status ?? "not_called",
      resolutionSource: resolution ? "selected_branch" : observedResolution ? "earlier_branch" : undefined,
      resolvedTarget: observedResolution?.status === "resolved"
        ? { kind: observedResolution.target.kind, reservationId: observedResolution.target.reservationId } : undefined,
      requestedOrdinal: observedResolution?.status === "out_of_range" ? observedResolution.requested : undefined,
      availableCount: observedResolution?.status === "out_of_range" ? observedResolution.availableCount : undefined,
      target: target ? { kind: target.kind, reservationId: target.reservationId } : null,
    };
  });
}

function labC05StateResult(pre: PreLLMResult, point: string, result?: {
  accepted?: boolean;
  idempotent?: boolean;
  inserted?: boolean;
  matchedCount?: number;
  modifiedCount?: number;
  upsertedId?: unknown;
}) {
  labC05Log(pre, "state-result", point, () => {
    const outcome = result?.accepted === false ? "rejected"
      : result?.idempotent ? "idempotent"
      : result?.inserted || result?.upsertedId ? "inserted"
      : result?.modifiedCount ? "modified"
      : result?.accepted ? "accepted"
      : result?.matchedCount ? "matched_without_modification"
      : "uncertain";
    return {
      outcome,
      accepted: result?.accepted,
      idempotent: result?.idempotent,
      inserted: result?.inserted,
      matchedCount: result?.matchedCount,
      modifiedCount: result?.modifiedCount,
    };
  });
}

function labC05DomainRequest(
  pre: PreLLMResult, point: string, slots: ReservationSlotsStrict, checkIn: string, checkOut: string,
  mode: "inquiry" | "proposal",
) {
  labC05Log(pre, "domain-request", point, () => ({
    operation: "runAvailabilityCheck", mode, checkIn, checkOut, slots: labC05Slots(slots),
  }));
}

function labC05DomainResult(pre: PreLLMResult, point: string, result?: AvailabilityCheckResult) {
  labC05Log(pre, "domain-result", point, () => {
    const publication = result?.proposalPersistence;
    const matched = publication?.matched;
    const modified = publication?.modified;
    const error = publication?.error;
    const outcome = error === true ? "failed"
      : matched === true && modified === true ? "applied"
      : matched === true && modified === false ? "matched_without_modification"
      : matched === false && modified === false ? "not_matched"
      : "uncertain";
    return {
      operation: "runAvailabilityCheck",
      status: result?.status ?? "uncertain",
      needsHandoff: result?.needsHandoff,
      proposalMatched: matched,
      proposalPersistence: {
        outcome,
        matched,
        modified,
        matchedCount: publication?.matchedCount,
        modifiedCount: publication?.modifiedCount,
        error,
      },
      toolCallAt: result?.proposalIdentity?.toolCallAt,
      snapshot: labC05Slots(result?.snapshot as ReservationSlotsStrict | undefined),
    };
  });
}

async function preLLM(msg: ChannelMessage, options?: { sendReply?: (reply: string) => Promise<void>; mode?: ChannelMode; skipPersistIncoming?: boolean; }, observe?: (history: MessageDoc[] | null, state: unknown) => void): Promise<PreLLMResult> {
  const now = safeNowISO();
  debugLog("[FlujoCHKI][preLLM] IN", { msg, options });
  if (msg.content && /check.?in|check.?out|entrada|salida|ingreso/i.test(msg.content)) {
    console.log("[FlujoCHKI][preLLM] msg.content:", msg.content);
  }
  msg.messageId ||= crypto.randomUUID();
  msg.role ||= "user";
  msg.timestamp ||= now;
  msg.direction ||= "in";

  // --- Guest
  const guestId = msg.guestId ?? msg.sender ?? "guest";
  let guest = await getGuest(msg.hotelId, guestId);
  if (!guest) {
    guest = { guestId, hotelId: msg.hotelId, name: "", mode: options?.mode ?? "automatic", createdAt: now, updatedAt: now };
    await createGuest(guest);
  } else {
    await updateGuest(msg.hotelId, guestId, { updatedAt: now });
  }
  msg.guestId = guestId;

  // --- Conversation
  const conversationId = msg.conversationId || `${msg.hotelId}-${msg.channel}-${guestId}`;
  await getOrCreateConversation({ conversationId, hotelId: msg.hotelId, guestId, channel: msg.channel, startedAt: now, lastUpdatedAt: now, status: "active", subject: "" });
  msg.conversationId = conversationId;

  // Idempotencia entrante por sourceMsgId
  if (msg.direction === "in" && msg.sourceMsgId) {
    const existing = await getMessagesByConversation({ hotelId: msg.hotelId, conversationId, limit: 50 })
      .then(arr => arr.find(d => (d as any).direction === "in" && (d as any).sourceMsgId === msg.sourceMsgId));
    if (existing) { console.log("🔁 [idempotency] ya existe ese sourceMsgId → corto"); return Promise.reject("idempotent"); }
  }

  // Persist incoming
  if (!options?.skipPersistIncoming) await saveChannelMessageToAstra(msg);
  channelMemory.addMessage(msg);

  // === Estado previo de la conversación
  const st = await getConvState(msg.hotelId, conversationId);
  const prevCategory = st?.lastCategory ?? null;
  const prevSlotsStrict: ReservationSlotsStrict = toStrictSlots(st?.reservationSlots);
  console.log("🧷 [conv-state] loaded:", { conv: conversationId, prevCategory, prevSlots: prevSlotsStrict });
  const hotelConfig = await getHotelConfigSafe(msg.hotelId);
  guest = await applyExplicitConversationalActorToGuest(msg, guest, guestId, now);

  // === Contexto para el LLM (historial reciente)
  const lang = (
    normalizeRuntimeLanguage(prevSlotsStrict?.locale) ||
    normalizeRuntimeLanguage(msg.detectedLanguage) ||
    normalizeRuntimeLanguage(hotelConfig?.defaultLanguage) ||
    "es"
  ) as "es" | "en" | "pt";
  const recent = await getRecentHistorySafe(msg.hotelId, msg.channel, conversationId, CONFIG.HISTORY_LIMIT,
    observe && (history => observe(history, st)));
  const lcHistory = recent.map(toLC).filter(Boolean) as (HumanMessage | AIMessage)[];

  // --- Novedad: slots del turno actual (pre-LLM) → evitar re-preguntas
  const turnText = String(msg.content || "");
  const turnSlots = attributeSingleWordDateToPendingCreateCheckout(
    extractSlotsFromText(turnText, lang),
    turnText,
    prevSlotsStrict,
    st,
    prevCategory
  );
  const shortGuestCount = turnText.match(/^\s*(\d{1,2})\s*$/);
  if (
    !turnSlots.numGuests &&
    shortGuestCount?.[1] &&
    (st?.activeFlow === "reservation" || st?.desiredAction === "create" || prevCategory === "reservation") &&
    prevSlotsStrict?.roomType &&
    prevSlotsStrict?.checkIn &&
    prevSlotsStrict?.checkOut &&
    !prevSlotsStrict?.numGuests
  ) {
    turnSlots.numGuests = String(parseInt(shortGuestCount[1], 10));
  }
  // fusionamos: lo nuevo del turno tiene prioridad (si el usuario corrigió algo)
  const currSlots = mergeReservationSlots(prevSlotsStrict, turnSlots);
  console.log('[DEBUG-numGuests] currSlots:', JSON.stringify(currSlots));

  // Estado compacto para playbook
  const draftExists = !!currSlots.guestName || !!currSlots.roomType || !!currSlots.checkIn || !!currSlots.checkOut || !!currSlots.numGuests;
  // Detecta si hay reserva confirmada en el contexto (usando salesStage === 'close')
  const hasConfirmed = hasCanonicalConfirmedReservationContext(st);
  // confirmedBooking solo acepta { code?: string }
  const confirmedBooking = hasConfirmed ? { code: "-" } : null;
  const stateForPlaybook: ConversationState = {
    draft: draftExists
      ? {
        ...currSlots,
        numGuests: currSlots.numGuests != null ? String(currSlots.numGuests) : undefined,
      }
      : null,
    confirmedBooking,
    locale: lang,
  };
  const intent = detectIntent(String(msg.content || ""), stateForPlaybook);

  // --- NUEVO: modo modificación persistente reforzado ---
  const normalizedReservationIntent = normalizeReservationIntent(String(msg.content || ""));
  const prevWasModify = st?.lastCategory === "modify_reservation" || st?.lastCategory === "modify";
  const mentionsModify = normalizedReservationIntent.kind === "modify";
  const hasDraftOrConfirmed = !!(stateForPlaybook.draft || stateForPlaybook.confirmedBooking);
  let inModifyMode = intent === "modify" || prevWasModify;
  if (!inModifyMode && hasDraftOrConfirmed && mentionsModify) {
    inModifyMode = true;
  }

  // Fuerza el playbook de modificación si estamos en modo modificación
  let promptKey = "default";
  if (inModifyMode && hasDraftOrConfirmed) {
    promptKey = "modify_reservation";
  } else {
    try { promptKey = choosePlaybookKey(intent); } catch (e) { console.warn("[playbook] choosePlaybookKey error; using default", e); }
  }
  // DEBUG: trazas de detección nearby en preLLM
  const rawContent = String(msg.content || "");
  if (process.env.DEBUG_NEARBY_POINTS === "1") {
    console.warn("[nearby_points] preLLM check", { content: rawContent, looksNearby: looksNearbyPoints(rawContent), nearbyPK: pickNearbyPromptKey(rawContent) });
  }
  // Si parece consulta de puntos cercanos, forzar promptKey (web -> carrusel)
  const nearbyPK = pickNearbyPromptKey(rawContent);
  if (promptKey === "default" && nearbyPK) {
    const pref = (hotelConfig as any)?.nearbyPointsMode;
    if (pref === "text") {
      promptKey = "nearby_points";
    } else if (pref === "always" || pref === "carousel") {
      promptKey = "nearby_points_img";
    } else {
      // auto/undefined: usa imágenes solo si el mensaje las pide
      promptKey = wantsNearbyImages(rawContent) ? "nearby_points_img" : "nearby_points";
    }
    if (process.env.DEBUG_NEARBY_POINTS === "1") {
      console.warn("[nearby_points] preLLM override", { promptKey, channel: msg.channel, pref, hotelId: msg.hotelId });
    }
  }
  debugLog("[FlujoCHKI][preLLM] intent detected", { intent, inModifyMode, promptKey });
  let systemInstruction = "";
  try {
    systemInstruction = await buildSystemInstruction({ promptKey, lang, state: stateForPlaybook, hotelId: msg.hotelId });
  } catch (e) {
    console.warn("[playbook] buildSystemInstruction error; using safe fallback", e);
    systemInstruction = lang.startsWith("es")
      ? "Eres un asistente de reservas de hotel. Pide solo lo que falte (check-in, check-out, huéspedes) y no inventes precios ni disponibilidad."
      : lang.startsWith("pt")
        ? "Você é um assistente de reservas de hotel. Peça apenas o que falta (check-in, check-out, hóspedes) e não invente preços nem disponibilidade."
        : "You are a hotel booking assistant. Ask only for missing data (check-in, check-out, guests) and never fabricate prices or availability.";
  }
  debugLog("[preLLM] systemInstruction", systemInstruction);
  // Hints concretos para no volver a pedir datos ya presentes
  const hints: string[] = [];
  if (lang) hints.push(`- No pidas el código de idioma/locale; ya está definido como "${lang}".`);
  if (currSlots.checkIn && currSlots.checkOut) hints.push(`- Ya tenemos fechas: check-in ${currSlots.checkIn} y check-out ${currSlots.checkOut}; no vuelvas a pedirlas, solo reconfirma si hiciera falta.`);
  if (currSlots.roomType) hints.push(`- Ya hay tipo de habitación: ${currSlots.roomType}; no vuelvas a pedir ese dato salvo conflicto.`);
  if (currSlots.numGuests) hints.push(`- Ya hay número de huéspedes: ${currSlots.numGuests}.`);
  if (isSafeGuestName(currSlots.guestName)) hints.push(`- Ya tenemos el nombre del huésped: ${currSlots.guestName}; no lo vuelvas a pedir salvo que el usuario lo corrija.`);

  // Refuerzo: Si estamos en modo modificación, guiar a NO derivar al hotel y a continuar el flujo de modificación
  if (inModifyMode) {
    if (stateForPlaybook.confirmedBooking) {
      const cb = stateForPlaybook.confirmedBooking as any;
      hints.push(
        "- El usuario está modificando una reserva confirmada. Antes de modificar, solicita el CÓDIGO de reserva si no lo tienes. No derives al hotel, sigue el flujo de modificación: pide el código, luego el cambio solicitado, verifica penalidades/diferencias, recapitula y pide confirmación."
      );
      if (String(msg.content || "").toLowerCase().includes("fecha")) {
        hints.push(`- El usuario quiere modificar las fechas de su reserva actual: check-in ${cb.checkIn ?? "(sin dato)"}, check-out ${cb.checkOut ?? "(sin dato)"}. Pregunta por las nuevas fechas.`);
      }
      if (String(msg.content || "").toLowerCase().includes("habitación")) {
        hints.push(`- El usuario quiere modificar el tipo de habitación de su reserva actual: ${cb.roomType ?? "(sin dato)"}. Pregunta por el nuevo tipo de habitación.`);
      }
      if (String(msg.content || "").toLowerCase().includes("nombre")) {
        hints.push(`- El usuario quiere modificar el nombre del huésped de su reserva actual: ${cb.guestName ?? "(sin dato)"}. Pregunta por el nuevo nombre.`);
      }
      if (String(msg.content || "").toLowerCase().includes("huésped")) {
        hints.push(`- El usuario quiere modificar la cantidad de huéspedes de su reserva actual: ${cb.numGuests ?? "(sin dato)"}. Pregunta por la nueva cantidad.`);
      }
      if (["las fechas", "fechas", "cambiar fechas", "modificar fechas"].includes(String(msg.content || "").toLowerCase().trim())) {
        hints.push("- El usuario quiere cambiar las fechas. Pregunta: '¿Cuáles serían las nuevas fechas de check-in y check-out que deseas?' y espera la respuesta.");
      }
    } else if (stateForPlaybook.draft) {
      hints.push(
        "- El usuario está modificando un borrador de reserva. Modifica directamente los campos pedidos, recapitula los cambios y pregunta si confirma. No pidas código ni derives al hotel."
      );
    }
  }
  // Nota: quick intents se manejan en bodyLLM, no en preLLM

  if (hints.length) systemInstruction += `\n\nInstrucciones adicionales para este turno:\n${hints.join("\n")}`;

  return {
    lang,
    hotelConfig,
    currSlots,
    prevCategory,
    prevSlotsStrict,
    st,
    stateForPlaybook,
    intent,
    inModifyMode,
    hasDraftOrConfirmed,
    promptKey,
    systemInstruction,
    lcHistory,
    recentHistory: recent,
    hints,
    draftExists,
    guest,
    conversationId,
    msg,
    options,
  };
}

// Helper: detectar si recientemente se mostró/confirmó una reserva (para activar detecciones "light")
function hasRecentReservationMention(pre: PreLLMResult): boolean {
  if (pre.st?.lastReservation) return true;
  try {
    const lastAis = [...pre.lcHistory].reverse().filter(m => (m as any)._getType?.() === 'ai').slice(0, 4);
    return lastAis.some(m => /reserva\s+confirmada|booking\s+confirmed|tienes\s+una\s+reserva|you\s+have\s+a\s+confirmed\s+booking/i.test(String((m as any).content || '')));
  } catch { /* noop */ }
  return false;
}

function shouldClearSelectedReservationTargetForCategory(
  nextCategory: string | null | undefined,
  promptKeyUsed: string | null | undefined
): boolean {
  if (!nextCategory && !promptKeyUsed) return false;
  if (nextCategory === "amenities" || nextCategory === "amenities_info") return true;
  if (nextCategory === "billing" || nextCategory === "support") return true;
  if (nextCategory === "retrieval_based" || nextCategory === "out_of_scope") return true;
  if (
    [
      "amenities_list",
      "pool_gym_spa",
      "breakfast_bar",
      "parking",
      "payments_and_billing",
      "invoice_receipts",
      "contact_support",
    ].includes(promptKeyUsed || "")
  ) {
    return true;
  }
  return false;
}
function looksLikeEventsQuery(text: string): boolean {
  const t = String(text || "").toLowerCase();
  return /\b(evento|eventos|agenda|calendario|festival|festivales|concierto|conciertos|recital|recitales|feria|ferias|show|shows|teatro|exposicion|exposición|exposiciones|carnaval)\b/.test(t);
}
function buildStateSummary(slots: ReservationSlotsStrict, st: any) {
  return [
    "Estado actual de la reserva:",
    slots.guestName ? `- Nombre: ${slots.guestName}` : "",
    slots.roomType ? `- Habitación: ${slots.roomType}` : "",
    slots.checkIn && slots.checkOut ? `- Fechas: ${slots.checkIn} → ${slots.checkOut}` : "",
    slots.numGuests ? `- Huéspedes: ${slots.numGuests}` : "",
    st?.salesStage ? `- Estado: ${st.salesStage === 'close' ? 'confirmada' : st.salesStage}` : "",
  ].filter(Boolean).join("\n");
}

function getExplicitRecallHistory(
  lcHistory: (HumanMessage | AIMessage)[],
  currentQuestion: string,
): (HumanMessage | AIMessage)[] | undefined {
  const normalizedQuestion = String(currentQuestion || "").trim().toLowerCase();
  if (!normalizedQuestion) return undefined;

  const normalizedRecallText = normalizedQuestion
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const explicitlyReferencesPriorConversation =
    /\b(te acordas|te acuerdas|recordas|recuerdas|me dijiste|te dije|te comente|te mencione|te habia dicho|te habia comentado)\b/.test(normalizedRecallText) ||
    /\b(do you remember|remember what|remember who|i told you|i mentioned|as i said|what did i (?:say|tell))\b/.test(normalizedRecallText) ||
    /\b(voce lembra|lembra do que|lembra quem|eu te disse|eu te contei|eu mencionei|como eu disse)\b/.test(normalizedRecallText);
  if (!explicitlyReferencesPriorConversation) return undefined;

  let currentQuestionIndex = -1;
  for (let index = lcHistory.length - 1; index >= 0; index -= 1) {
    const message = lcHistory[index];
    if (message._getType() !== "human") continue;
    const content = extractTextFromLCContent(message.content).trim().toLowerCase();
    if (content === normalizedQuestion) {
      currentQuestionIndex = index;
      break;
    }
  }

  const boundedHistory = lcHistory
    .filter((_message, index) => index !== currentQuestionIndex)
    .slice(-CONFIG.HISTORY_LIMIT);
  const hasPriorHumanAntecedent = boundedHistory.some((message) => message._getType() === "human");
  return hasPriorHumanAntecedent ? boundedHistory : undefined;
}

// runAvailabilityCheck moved to ./pipeline/availability

type BodyLLMState = {
  finalText: string;
  nextCategory: string | null;
  nextSlots: ReservationSlotsStrict;
  needsSupervision: boolean;
  graphResult: any;
  explicitRich?: RichPayload;
};

function initBodyLLMState(pre: PreLLMResult): BodyLLMState {
  return {
    finalText: "",
    nextCategory: pre.prevCategory,
    nextSlots: pre.currSlots,
    needsSupervision: false,
    graphResult: null,
    explicitRich: undefined,
  };
}

function toBodyLLMResult(state: BodyLLMState) {
  return {
    finalText: state.finalText,
    nextCategory: state.nextCategory,
    nextSlots: state.nextSlots,
    needsSupervision: state.needsSupervision,
    graphResult: state.graphResult,
    rich: state.explicitRich,
  };
}

function isRenderableRoomImageUrl(value: unknown): boolean {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) || /^\/hotel[^/\s]*\//i.test(url);
}

function roomInfoImgBodyHasRenderableImages(body: unknown): boolean {
  const text = String(body || "");
  return /^Images:\s*(?:(?:https?:\/\/)|(?:\/hotel[^/\s]*\/)|(?:[-*]\s*(?:https?:\/\/|\/hotel[^/\s]*\/)))/im.test(text);
}

function hotelConfigHasRenderableRoomImages(hotelConfig: unknown): boolean {
  const rooms = (hotelConfig as { rooms?: unknown })?.rooms;
  if (!Array.isArray(rooms)) return false;
  return rooms.some((room: any) => {
    const images = Array.isArray(room?.images) ? room.images : [];
    return images.some((image: any) => {
      const url = typeof image === "string" ? image : image?.url;
      return isRenderableRoomImageUrl(url);
    });
  });
}

async function hotelHasRenderableRoomInventoryVisuals(pre: PreLLMResult): Promise<boolean> {
  if (hotelConfigHasRenderableRoomImages(pre.hotelConfig)) return true;
  try {
    const resolved = await resolveCategoryForHotel({
      hotelId: pre.msg.hotelId,
      category: "retrieval_based",
      promptKey: "room_info_img",
      desiredLang: pre.lang,
    });
    return roomInfoImgBodyHasRenderableImages(resolved?.content?.body);
  } catch (error) {
    debugLog("[room_info_img] visual availability check skipped", {
      hotelId: pre.msg.hotelId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function runKbPrecedenceRichPath(pre: PreLLMResult, promptKey: string): Promise<{
  finalText: string;
  nextCategory: string;
  graphResult: any;
  rich?: RichPayload;
} | null> {
  const rbState = await retrievalBased({
    hotelId: pre.msg.hotelId,
    conversationId: pre.conversationId,
    normalizedMessage: String(pre.msg.content || ""),
    retrievalLang: pre.lang,
    originalLang: pre.lang,
    messages: [new HumanMessage(String(pre.msg.content || ""))],
    promptKey,
    category: "retrieval_based",
  });
  const rbLast = (rbState as any)?.messages?.at?.(-1);
  const rbText = extractTextFromLCContent(rbLast?.content)?.trim();
  const rbRich = (rbState as any)?.meta?.rich as RichPayload | undefined;
  if (!rbText && !rbRich) return null;
  return {
    finalText: rbText || "",
    nextCategory: "retrieval_based",
    graphResult: {
      category: "retrieval_based",
      promptKey,
      source: "retrievalBased_kb_precedence_policy",
      meta: rbState?.meta || {},
    },
    rich: rbRich,
  };
}

function tryBodyLLMTestGreetingFastpath(pre: PreLLMResult, state: BodyLLMState): boolean {
  const tLowerBody = String(pre.msg.content || "").toLowerCase();
  const looksGreetingBody = /^(hola|buenas|hello|hi|hey|ol[aá]|oi)\b/.test(tLowerBody);
  if (!(ENABLE_TEST_FASTPATH && looksGreetingBody && !pre.inModifyMode)) return false;
  state.finalText = ruleBasedFallback(pre.lang, String(pre.msg.content || ""));
  state.nextCategory = "retrieval_based";
  emitRoutingDecision(pre.msg, {
    decision_layer: "bodyLLM",
    route_source: "test_greeting_fastpath",
    route_match: "ENABLE_TEST_FASTPATH:greeting",
    early_return: true,
    used_llm_classifier: false,
    classifier_source: "heuristic",
    final_category: state.nextCategory,
    final_prompt_key: null,
  });
  return true;
}

async function tryConversationalGuestNameCapture(pre: PreLLMResult, state: BodyLLMState): Promise<boolean> {
  const guestDisplayName = String(getConversationalDisplayName(pre.guest) || "").trim();
  const userText = String(pre.msg.content || "").trim();
  if (!userText) return false;

  const requestedNameLastTurn =
    !guestDisplayName &&
    wasConversationalNameRequested(pre.lcHistory);

  if (requestedNameLastTurn) {
    if (isConversationalNameDecline(userText)) {
      state.finalText = buildConversationalNameDeclinedReply(pre.lang);
      state.nextCategory = "retrieval_based";
      emitRoutingDecision(pre.msg, {
        decision_layer: "bodyLLM",
        route_source: "conversational_guest_name_capture",
        route_match: "declined_name_capture",
        early_return: true,
        used_llm_classifier: false,
        classifier_source: "heuristic",
        final_category: state.nextCategory,
        final_prompt_key: null,
      });
      return true;
    }

    if (looksLikeName(userText)) {
      const normalizedName = normalizeNameCase(userText);
      const firstName = normalizedName.split(/\s+/)[0] || normalizedName;
      await updateGuest(pre.msg.hotelId, pre.msg.guestId || pre.guest?.guestId || "guest", {
        name: normalizedName,
        firstName,
      });
      pre.guest = {
        ...(pre.guest || {}),
        name: normalizedName,
        firstName,
      };
      state.finalText = buildConversationalNameCapturedReply(
        pre.lang,
        firstName,
        pre.hotelConfig?.assistantBranding,
      );
      state.nextCategory = "retrieval_based";
      emitRoutingDecision(pre.msg, {
        decision_layer: "bodyLLM",
        route_source: "conversational_guest_name_capture",
        route_match: "captured_name",
        early_return: true,
        used_llm_classifier: false,
        classifier_source: "heuristic",
        final_category: state.nextCategory,
        final_prompt_key: null,
      });
      return true;
    }
  }

  if (!isPureConversationalGreeting(userText) || pre.inModifyMode) return false;

  const hasPriorTurns = hasPriorConversationTurns(pre.lcHistory, userText);
  if (guestDisplayName) {
    state.finalText = buildConversationalGreetingKnownGuest(pre.lang, guestDisplayName);
    state.nextCategory = "retrieval_based";
    emitRoutingDecision(pre.msg, {
      decision_layer: "bodyLLM",
      route_source: "conversational_guest_name_capture",
      route_match: "known_guest_greeting",
      early_return: true,
      used_llm_classifier: false,
      classifier_source: "heuristic",
      final_category: state.nextCategory,
      final_prompt_key: null,
    });
    return true;
  }

  if (hasPriorTurns) return false;

  state.finalText = buildConversationalGreetingNamePrompt(pre.lang, pre.hotelConfig);
  state.nextCategory = "retrieval_based";
  emitRoutingDecision(pre.msg, {
    decision_layer: "bodyLLM",
    route_source: "conversational_guest_name_capture",
    route_match: "new_guest_greeting",
    early_return: true,
    used_llm_classifier: false,
    classifier_source: "heuristic",
    final_category: state.nextCategory,
    final_prompt_key: null,
  });
  return true;
}

async function tryBodyLLMKnowledgeShortcuts(pre: PreLLMResult, state: BodyLLMState): Promise<boolean> {
  const kbUserText = String(pre.msg.content || "");
  const kbLower = kbUserText.toLowerCase();
  const reservationDomainLock = getReservationDomainLockSignal(pre, kbUserText);
  const dominantTurnDomain = detectDominantTurnDomain(kbUserText, pre.lang);
  const isRoomTypeFollowup = isRoomTypeFollowupInReservation(pre.lcHistory, kbUserText, pre.lang);
  const isGuestsFollowup = isGuestsFollowupInReservation(pre.lcHistory, kbUserText, pre.lang);
  const isGuestNameFollowup = isGuestNameFollowupInReservation(pre.lcHistory, kbUserText);
  const isAvailabilityVerifyAffirmative =
    askedToVerifyAvailability(pre.lcHistory, pre.lang) &&
    isPureAffirmative(kbUserText, pre.lang);
  const isReservationConfirmFollowup =
    askedToConfirmReservation(pre.lcHistory) &&
    (isPureConfirm(kbUserText) || isPureAffirmative(kbUserText, pre.lang));
  const hasReservationContext =
    pre.inModifyMode ||
    isRoomTypeFollowup ||
    isGuestsFollowup ||
    isGuestNameFollowup ||
    isAvailabilityVerifyAffirmative ||
    isReservationConfirmFollowup ||
    reservationDomainLock.compatible ||
    isReservationFlowStillActive(pre) ||
    !!pre.stateForPlaybook?.draft ||
    !!pre.stateForPlaybook?.confirmedBooking;
  const pureCreateLateralTurn = isPureLateralTurnWhileCreateActive(pre, kbUserText, dominantTurnDomain);
  const effectiveReservationContext = hasReservationContext && !pureCreateLateralTurn;
  const wantsNearby = Boolean(pickNearbyPromptKey(kbUserText));
  const looksEventIntent = (() => {
    const hay = kbUserText.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const keys = [
      "evento", "eventos", "agenda", "que hay", "que hacer", "hoy", "manana", "esta noche",
      "fin de semana", "este fin de semana", "este mes", "mes", "mensual",
      "evento turistico", "eventos turisticos",
      "event", "events", "tourist event", "tourist events", "today", "tomorrow", "tonight",
      "weekend", "this weekend", "this month", "month", "monthly",
      "hoje", "amanha", "esta noite", "fim de semana", "este fim de semana", "este mes", "mes", "mensal",
    ];
    return keys.some((k) => hay.includes(k));
  })();
  const hasEventMemory = pre.st?.lastIntentGroup === "events";
  const isShortFollowup = kbUserText.trim().length <= 40;
  const startsWithFollowup = /^\s*(¿?\s+y\b|and\b|e\b)\b/i.test(kbUserText);
  const hasPhotoSignal = /\b(foto|fotos|imagen|imagenes|imágenes|photos|pics)\b/i.test(kbUserText);
  const skipKbFastpath = hasEventMemory && (isShortFollowup || startsWithFollowup || hasPhotoSignal);
  const looksBillingByRule = RE_BILLING.test(kbLower);
  const looksInvoiceDetail = /\b(comprobante|comprobantes|factura|facturas|recibo|recibos|invoice|invoices|billing)\b/i.test(kbLower);
  const looksTransactionalPricing = looksTransactionalPricingIntent(kbUserText);

  debugLog("[KB] fastpath check", {
    hasReservationContext,
    effectiveReservationContext,
    pureCreateLateralTurn,
    wantsNearby,
    isRoomTypeFollowup,
    isGuestsFollowup,
    isAvailabilityVerifyAffirmative,
  });
  if (wantsNearby) debugLog("[KB] skip fast-path for nearby_points_img", { text: kbUserText });

  if (looksBillingByRule) {
    let forcedBillingResolved = false;
    try {
      const forcedPromptKey = looksInvoiceDetail ? "invoice_receipts" : "payments_and_billing";
      const kbForced = await answerWithKnowledge({
        question: kbUserText,
        hotelId: pre.msg.hotelId,
        desiredLang: pre.lang,
        override: { category: "billing", promptKey: forcedPromptKey },
      });
      const forcedText = kbForced.answer?.trim();
      if (kbForced.ok && forcedText) {
        state.finalText = forcedText;
        state.finalText = await harmonizeBillingCurrencyAnswer(state.finalText, kbUserText, pre.msg.hotelId, pre.lang);
        state.finalText = stripOffTopicBillingTail(state.finalText, pre.lang);
        state.finalText = ensureBillingContextualFollowup(state.finalText, pre.lang);
        state.finalText = stripGlobalTailNoise(state.finalText);
        if (/(actividad|actividades|zona|lugares para visitar|restaurants? cercanos|atracciones)/i.test(state.finalText)) {
          state.finalText = await buildDeterministicBillingReply(pre.msg.hotelId, pre.lang, kbUserText);
        }
        state.nextCategory = "billing";
        state.nextSlots = pre.currSlots;
        state.graphResult = {
          ...(kbForced.debug || {}),
          category: "billing",
          promptKey: forcedPromptKey,
          source: "knowledgeBaseAgent_forced_billing",
          contentTitle: kbForced.contentTitle,
          contentBody: kbForced.contentBody,
          retrieved: kbForced.retrieved,
        };
        forcedBillingResolved = true;
        emitRoutingDecision(pre.msg, {
          decision_layer: "bodyLLM",
          route_source: "knowledgeBaseAgent_forced_billing",
          route_match: forcedPromptKey,
          early_return: true,
          used_llm_classifier: false,
          classifier_source: "heuristic",
          final_category: state.nextCategory,
          final_prompt_key: forcedPromptKey,
        });
        return true;
      }
    } catch (e) {
      console.warn("[KB] forced billing fastpath error, sigo flujo normal:", (e as any)?.message || e);
    }
    if (!forcedBillingResolved) {
      state.finalText = await buildDeterministicBillingReply(pre.msg.hotelId, pre.lang, kbUserText);
      state.nextCategory = "billing";
      state.nextSlots = pre.currSlots;
      state.graphResult = {
        ...(state.graphResult || {}),
        category: "billing",
        promptKey: "payments_and_billing",
        source: "deterministic_billing_fallback",
      };
      emitRoutingDecision(pre.msg, {
        decision_layer: "bodyLLM",
        route_source: "deterministic_billing_fallback",
        route_match: "RE_BILLING",
        early_return: true,
        used_llm_classifier: false,
        classifier_source: "fallback",
        final_category: state.nextCategory,
        final_prompt_key: "payments_and_billing",
      });
      return true;
    }
  }

  if (!effectiveReservationContext && !wantsNearby && !looksEventIntent && !looksTransactionalPricing) {
    if (skipKbFastpath) {
      debugLog("[KB] skip fast-path for events followup", { text: kbUserText });
    } else {
      try {
        const kbPrecedence = resolveKbFastpathPrecedence({
          query: kbUserText,
          lang: pre.lang,
          channel: pre.msg.channel,
          hotelId: pre.msg.hotelId,
          hasRoomImages: await hotelHasRenderableRoomInventoryVisuals(pre),
          hasReservationContext: effectiveReservationContext,
          transactionalIntent: looksTransactionalPricing ? { kind: "create", confidence: 0.7 } : null,
        });
        if (kbPrecedence?.promptKey === "room_info_img" && !kbPrecedence.defersToRuntimeAction) {
          const richResolved = await runKbPrecedenceRichPath(pre, kbPrecedence.promptKey);
          if (richResolved) {
            state.finalText = richResolved.finalText;
            state.nextCategory = richResolved.nextCategory;
            state.nextSlots = pre.currSlots;
            state.graphResult = richResolved.graphResult;
            state.explicitRich = richResolved.rich;
            emitRoutingDecision(pre.msg, {
              decision_layer: "bodyLLM",
              route_source: "kb_precedence_policy",
              route_match: kbPrecedence.reason,
              early_return: true,
              used_llm_classifier: false,
              classifier_source: "heuristic",
              final_category: state.nextCategory,
              final_prompt_key: kbPrecedence.promptKey,
            });
            return true;
          }
        }
        const kb = await answerWithKnowledge({
          question: kbUserText,
          hotelId: pre.msg.hotelId,
          desiredLang: pre.lang,
          ...(kbPrecedence && !kbPrecedence.defersToRuntimeAction
            ? { override: { category: kbPrecedence.category, promptKey: kbPrecedence.promptKey } }
            : {}),
        });
        const cat = kb.category;
        const safeCat = isSafeAutosendCategory(cat);
        const text = kb.answer?.trim();
        if (kb.ok && safeCat && text) {
          debugLog("[KB] fastpath return", { ok: kb.ok, safeCat, hasText: Boolean(text) });
          state.finalText = text;
          state.nextCategory = cat || "retrieval_based";
          state.nextSlots = pre.currSlots;
          state.graphResult = {
            ...(kb.debug || {}),
            category: cat,
            promptKey: kb.promptKey || null,
            source: "knowledgeBaseAgent",
            contentTitle: kb.contentTitle,
            contentBody: kb.contentBody,
            retrieved: kb.retrieved,
          };
          emitRoutingDecision(pre.msg, {
            decision_layer: "bodyLLM",
            route_source: "knowledgeBaseAgent",
            route_match: "safe_kb_fastpath",
            early_return: true,
            used_llm_classifier: false,
            classifier_source: "heuristic",
            final_category: state.nextCategory,
            final_prompt_key: kb.promptKey || null,
          });
          return true;
        }
      } catch (e) {
        console.warn("[KB] answerWithKnowledge error, sigo con agentGraph:", (e as any)?.message || e);
      }
    }
  }

  return false;
}

async function runBodyLLMGraphPath(pre: PreLLMResult, state: BodyLLMState): Promise<any[]> {
  const systemInstruction = pre.systemInstruction + "\n" + buildStateSummary(pre.currSlots, pre.st);
  debugLog("[bodyLLM] systemInstruction", systemInstruction);

  const lcMessages = [
    new SystemMessage(systemInstruction),
    ...pre.lcHistory,
    new HumanMessage(String(pre.msg.content || "")),
  ];

  state.graphResult = await withTimeout(
    agentGraph.invoke({
      hotelId: pre.msg.hotelId,
      conversationId: pre.conversationId,
      guestId: pre.guest?.guestId || pre.msg.guestId || null,
      detectedLanguage: pre.msg.detectedLanguage,
      normalizedMessage: String(pre.msg.content || ""),
      messages: lcMessages,
      reservationSlots: pre.currSlots,
      meta: { channel: pre.msg.channel, prevCategory: pre.prevCategory },
      salesStage: pre.st?.salesStage ?? undefined,
      desiredAction: pre.st?.desiredAction ?? undefined,
    }),
    CONFIG.GRAPH_TIMEOUT_MS,
    "agentGraph.invoke"
  );

  debugLog("[bodyLLM] graphResult", state.graphResult);
  const last = (state.graphResult as any)?.messages?.at?.(-1);
  const lastText = extractTextFromLCContent(last?.content);
  const lastAiText = extractLastAIText((state.graphResult as any)?.messages);
  state.finalText = ((lastAiText || lastText) || "").trim();
  state.nextCategory = (state.graphResult as any).category ?? pre.prevCategory ?? null;
  debugLog("[messageHandler] resolved category", {
    nextCategory: state.nextCategory,
    promptKey: (state.graphResult as any)?.classified?.promptKey,
    category: (state.graphResult as any)?.category,
    userQuery: String(pre.msg.content || ""),
  });
  emitRoutingDecision(pre.msg, {
    decision_layer: "graph",
    route_source: String((state.graphResult as any)?.meta?.debug?.route_source || "graph_path"),
    route_match: String((state.graphResult as any)?.meta?.debug?.route_match || "agentGraph.invoke"),
    early_return: false,
    used_llm_classifier:
      String((state.graphResult as any)?.meta?.debug?.route_source || "").includes("llm_classifier") ||
      String((state.graphResult as any)?.meta?.debug?.route_source || "").includes("forced_llm_classifier") ||
      (state.graphResult as any)?.intentSource === "llm",
    classifier_source: deriveClassifierSource(state.graphResult),
    final_category: state.nextCategory,
    final_prompt_key:
      (state.graphResult as any)?.promptKey ||
      (state.graphResult as any)?.classified?.promptKey ||
      null,
  });

  const merged = mergeReservationSlots(pre.currSlots, (state.graphResult as any).reservationSlots);
  if (typeof merged.numGuests !== "undefined" && typeof merged.numGuests !== "string") {
    merged.numGuests = String((merged as any).numGuests);
  }
  state.nextSlots = merged;

  try {
    const resolved = (state.graphResult as any)?.resolved;
    const classified = (state.graphResult as any)?.classified;
    const noContent = resolved?.debug?.reason === "no-content";
    const pk = classified?.promptKey;
    const isNearby = pk === "nearby_points" || pk === "nearby_points_img";
    debugLog("[nearby_points] fallback check", {
      reason: resolved?.debug?.reason,
      promptKey: pk,
      noContent,
      isNearby,
    });
    if (noContent && isNearby) {
      debugLog("[nearby_points] fallback enter", { promptKey: pk });
      debugLog("[nearby_points] forcing retrievalBased fallback", { promptKey: pk });
      const rbState = await retrievalBased({
        hotelId: pre.msg.hotelId,
        conversationId: pre.conversationId,
        normalizedMessage: String(pre.msg.content || ""),
        retrievalLang: pre.lang,
        originalLang: pre.lang,
        messages: lcMessages,
        promptKey: pk,
        category: classified?.category || "retrieval_based",
      });
      const rbLast = (rbState as any)?.messages?.at?.(-1);
      const rbText = extractTextFromLCContent(rbLast?.content);
      const rbRich = (rbState as any)?.meta?.rich as RichPayload | undefined;
      if (rbRich) state.explicitRich = rbRich;
      if (rbText) {
        state.finalText = rbText.trim();
        state.graphResult = {
          ...(state.graphResult || {}),
          meta: { ...(state.graphResult as any)?.meta, ...(rbState?.meta || {}) },
        };
      }
    }
  } catch (e) {
    console.warn("[nearby_points] retrievalBased fallback error:", (e as any)?.message || e);
  }

  return lcMessages;
}

async function tryBodyLLMStructuredEnrichment(pre: PreLLMResult, state: BodyLLMState): Promise<void> {
  if (!CONFIG.STRUCTURED_ENABLED) return;
  const structured = await tryStructuredAnalyze({
    hotelId: pre.msg.hotelId,
    lang: pre.lang,
    channel: pre.msg.channel,
    userQuery: String(pre.msg.content || ""),
  });
  debugLog("[bodyLLM] structured", structured);
  if (!structured) return;
  const s = structured.entities || {};
  state.nextSlots = mergeReservationSlots(state.nextSlots, {
    checkIn: state.nextSlots.checkIn || s.checkin_date || undefined,
    checkOut: state.nextSlots.checkOut || s.checkout_date || undefined,
    roomType: state.nextSlots.roomType || s.room_type || undefined,
    numGuests: state.nextSlots.numGuests || (typeof s.guests === "number" ? String(s.guests) : undefined),
  });
  const structuredCat = structured.intent ? mapStructuredIntentToCategory(structured.intent) : undefined;
  const candidateCat = state.graphResult?.category || structuredCat;
  const handoffGuardCat = candidateCat === "amenities" && structuredCat === "amenities_info"
    ? structuredCat
    : candidateCat;
  const safeCat = isSafeAutosendCategory(handoffGuardCat);
  const hasRichPayload = Boolean(state.explicitRich ?? (state.graphResult as any)?.meta?.rich);
  if (structured.handoff === true && !safeCat) {
    state.needsSupervision = true;
  }
  if (!state.finalText && structured.answer && !hasRichPayload) {
    if ((pre as any).__orchestratorActive) {
      state.graphResult = state.graphResult || {};
      (state.graphResult as any).structuredFallback = structured;
    } else if (structured.handoff === true && pre.inModifyMode) {
      state.finalText = buildModifyGuidance(pre.lang, state.nextSlots);
    } else {
      state.finalText = structured.answer;
    }
  }
  if (!state.nextCategory && structured.intent) {
    state.nextCategory = mapStructuredIntentToCategory(structured.intent);
  }
}

async function tryBodyLLMStructuredFallback(pre: PreLLMResult, state: BodyLLMState): Promise<void> {
  if (!CONFIG.STRUCTURED_ENABLED) return;
  const structured = await tryStructuredAnalyze({
    hotelId: pre.msg.hotelId,
    lang: pre.lang,
    channel: pre.msg.channel,
    userQuery: String(pre.msg.content || ""),
  });
  debugLog("[bodyLLM] structured fallback", structured);
  if (!structured?.answer) return;
  if ((pre as any).__orchestratorActive) {
    state.graphResult = state.graphResult || {};
    (state.graphResult as any).structuredFallback = structured;
    return;
  }
  if (structured.handoff === true && pre.inModifyMode) {
    state.finalText = buildModifyGuidance(pre.lang, pre.currSlots);
  } else {
    state.finalText = structured.answer;
  }
  state.nextCategory = mapStructuredIntentToCategory(structured.intent || "general_question");
  const s = structured.entities || {};
  state.nextSlots = mergeReservationSlots(pre.currSlots, {
    checkIn: pre.currSlots.checkIn || s.checkin_date || undefined,
    checkOut: pre.currSlots.checkOut || s.checkout_date || undefined,
    roomType: pre.currSlots.roomType || s.room_type || undefined,
    numGuests: pre.currSlots.numGuests || (typeof s.guests === "number" ? String(s.guests) : undefined),
  });
  if (structured.handoff === true) state.needsSupervision = true;
}

type GraphProposalAttribution = {
  startedAtMs: number;
  completedAtMs: number;
  sourceText: string;
};

type CanonicalCreateProposalSnapshot = {
  guestName: string;
  roomType: string;
  checkIn: string;
  checkOut: string;
  numGuests: number;
};

function isCanonicalIsoDateValue(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeCanonicalCreateProposalSnapshot(
  slots?: Partial<ReservationSlotsStrict> | DbReservationSlots | null
): CanonicalCreateProposalSnapshot | null {
  if (!slots || !isCreateStateReadyForQuote(slots as ReservationSlotsStrict)) return null;
  const guestName = String(slots.guestName || "").trim();
  const roomType = String(slots.roomType || "").trim();
  const checkIn = String(slots.checkIn || "").trim();
  const checkOut = String(slots.checkOut || "").trim();
  const rawNumGuests = String(slots.numGuests ?? "").trim();
  const numGuests = Number(rawNumGuests);
  const coherence = assessReservationDateCoherence(checkIn, checkOut);
  if (
    !isSafeGuestName(guestName) ||
    !roomType ||
    !isCanonicalIsoDateValue(checkIn) ||
    !isCanonicalIsoDateValue(checkOut) ||
    !/^\d+$/.test(rawNumGuests) ||
    !Number.isSafeInteger(numGuests) ||
    numGuests <= 0 ||
    (coherence && !coherence.ok)
  ) {
    return null;
  }
  return { guestName, roomType, checkIn, checkOut, numGuests };
}

function proposalInputMatchesSnapshot(
  input: Record<string, unknown>,
  hotelId: string,
  snapshot: CanonicalCreateProposalSnapshot
): boolean {
  return (
    input.hotelId === hotelId &&
    input.roomType === snapshot.roomType &&
    input.numGuests === snapshot.numGuests &&
    input.checkIn === snapshot.checkIn &&
    input.checkOut === snapshot.checkOut
  );
}

function canonicalStateMatchesCreateSnapshot(
  canonicalState: ConversationFlowState,
  snapshot: CanonicalCreateProposalSnapshot
): boolean {
  const persisted = normalizeCanonicalCreateProposalSnapshot(canonicalState.reservationSlots);
  return Boolean(
    persisted &&
    persisted.guestName === snapshot.guestName &&
    persisted.roomType === snapshot.roomType &&
    persisted.checkIn === snapshot.checkIn &&
    persisted.checkOut === snapshot.checkOut &&
    persisted.numGuests === snapshot.numGuests
  );
}

async function tryUpdateAttributedCreateProposalText(params: {
  pre: PreLLMResult;
  attribution: GraphProposalAttribution | null;
  snapshot: ReservationSlotsStrict;
  finalText: string;
}): Promise<void> {
  const { pre, attribution, snapshot: rawSnapshot, finalText } = params;
  if (!attribution || !finalText) return;
  const snapshot = normalizeCanonicalCreateProposalSnapshot(rawSnapshot);
  if (!snapshot) return;

  let canonicalState: ConversationFlowState | null;
  try {
    canonicalState = await getConvState(pre.msg.hotelId, pre.conversationId);
  } catch (error) {
    console.warn("[lastProposal] canonical read failed; preserving existing proposal:", (error as any)?.message || error);
    return;
  }

  const proposal = canonicalState?.lastProposal;
  const toolCall = proposal?.toolCall;
  const toolInput = toolCall?.input as Record<string, unknown> | undefined;
  const toolCallAtMs = Date.parse(String(toolCall?.at || ""));
  const belongsToCurrentGraphInvocation =
    Number.isFinite(toolCallAtMs) &&
    toolCallAtMs >= attribution.startedAtMs &&
    toolCallAtMs <= attribution.completedAtMs;
  const hasCanonicalCreateContext = Boolean(
    canonicalState &&
    canonicalState.lastCategory === "reservation" &&
    canonicalState.desiredAction === "create" &&
    canonicalState.activeFlow === "reservation" &&
    canonicalState.conversationFocus?.domain === "reservation" &&
    canonicalState.conversationFocus?.subFlow === "create" &&
    canonicalState.conversationFocus?.active === true
  );
  const matches = Boolean(
    canonicalState &&
    proposal?.available === true &&
    (proposal.text === attribution.sourceText || proposal.text === finalText) &&
    toolCall?.name === "checkAvailability" &&
    toolCall.outputSummary === "available:true" &&
    toolCall.at &&
    toolInput &&
    belongsToCurrentGraphInvocation &&
    hasCanonicalCreateContext &&
    canonicalStateMatchesCreateSnapshot(canonicalState, snapshot) &&
    proposalInputMatchesSnapshot(toolInput, pre.msg.hotelId, snapshot)
  );
  if (!matches || !toolCall || !toolInput) {
    debugLog("[lastProposal] attribution mismatch; preserving existing proposal", {
      conversationId: pre.conversationId,
      hasCanonicalCreateContext,
      belongsToCurrentGraphInvocation,
    });
    return;
  }

  try {
    const result = await updateLastProposalTextIfCurrent(
      pre.msg.hotelId,
      pre.conversationId,
      {
        sourceText: attribution.sourceText,
        toolCallAt: toolCall.at,
        input: {
          hotelId: pre.msg.hotelId,
          roomType: snapshot.roomType,
          numGuests: snapshot.numGuests,
          checkIn: snapshot.checkIn,
          checkOut: snapshot.checkOut,
        },
      },
      finalText
    );
    if (!result.matched) {
      console.warn("[lastProposal] conditional text update lost proposal correspondence; preserving current state");
    }
  } catch (error) {
    console.warn("[lastProposal] conditional text update failed; preserving current state:", (error as any)?.message || error);
  }
}

type DeterministicCreateFinalizationResult = AvailabilityCheckResult & {
  nextSlots: ReservationSlotsStrict;
  proposalMatched: boolean;
};

function buildConservativeCreatePersistenceReply(lang: "es" | "en" | "pt"): string {
  if (lang === "pt") {
    return "Não consegui manter essa proposta como vigente com segurança. A recepção revisará a disponibilidade e entrará em contato em breve.";
  }
  if (lang === "en") {
    return "I couldn't safely keep that proposal as the current one. Reception will review availability and contact you shortly.";
  }
  return "No pude mantener esa propuesta como vigente de forma segura. Recepción revisará la disponibilidad y se pondrá en contacto a la brevedad.";
}

async function finalizeDeterministicCreateProposal(params: {
  pre: PreLLMResult;
  availabilityPre: PreLLMResult;
  createDraftRevision?: Readonly<CreateDraftRevision>;
  slots: ReservationSlotsStrict;
  checkIn: string;
  checkOut: string;
  prefixText?: string;
  reservationHistory?: LastReservation[] | null;
}): Promise<DeterministicCreateFinalizationResult> {
  const {
    pre,
    availabilityPre,
    createDraftRevision,
    slots,
    checkIn,
    checkOut,
    prefixText,
    reservationHistory,
  } = params;
  labC05DomainRequest(pre, "deterministic_create", slots, checkIn, checkOut, "proposal");
  let availabilityResult;
  try {
    availabilityResult = prefixText
      ? await runAvailabilityCheck(
          availabilityPre,
          slots,
          checkIn,
          checkOut,
          { textPrefix: prefixText, deterministicCreate: true, createDraftRevision }
        )
      : await runAvailabilityCheck(
          availabilityPre,
          slots,
          checkIn,
          checkOut,
          { deterministicCreate: true, createDraftRevision }
        );
  } finally {
    labC05DomainResult(pre, "deterministic_create", availabilityResult);
  }
  const nextSlots = {
    ...mergeReservationSlots(pre.st?.reservationSlots, availabilityResult.nextSlots, slots),
    locale: pre.lang,
  } as ReservationSlotsStrict;
  const sourceText = availabilityResult.finalText;
  const proposalText = applyConversationalProposalVocative(
    sourceText,
    pre.lang,
    availabilityPre.guest
  );
  const canonicalSnapshot = normalizeCanonicalCreateProposalSnapshot(nextSlots);
  const proposalIdentity = availabilityResult.proposalIdentity;
  const conservativeReply = buildConservativeCreatePersistenceReply(pre.lang);
  if (
    !proposalIdentity ||
    !availabilityResult.richProposal?.toolCall ||
    !availabilityResult.proposalPersistence?.matched
  ) {
    return {
      ...availabilityResult,
      finalText: conservativeReply,
      nextSlots,
      needsHandoff: true,
      proposalMatched: false,
    };
  }
  if (!canonicalSnapshot) {
    return {
      ...availabilityResult,
      finalText: proposalText,
      nextSlots,
      proposalMatched: true,
    };
  }
  const identity: DeterministicCreateProposalIdentity = {
    ...(createDraftRevision ? { createDraftRevision } : {}),
    sourceText: proposalIdentity.sourceText,
    available: proposalIdentity.available,
    availabilityStatus: proposalIdentity.availabilityStatus,
    toolCallAt: proposalIdentity.toolCallAt,
    outputSummary: proposalIdentity.outputSummary,
    input: {
      hotelId: pre.msg.hotelId,
      roomType: canonicalSnapshot.roomType,
      numGuests: canonicalSnapshot.numGuests,
      checkIn: canonicalSnapshot.checkIn,
      checkOut: canonicalSnapshot.checkOut,
    },
    snapshot: {
      guestName: canonicalSnapshot.guestName,
      roomType: canonicalSnapshot.roomType,
      numGuests: proposalIdentity.snapshot.numGuests as number | string,
      checkIn: canonicalSnapshot.checkIn,
      checkOut: canonicalSnapshot.checkOut,
      locale: pre.lang,
    },
  };
  try {
    const finalized = await finalizeDeterministicCreateProposalIfCurrent(
      pre.msg.hotelId,
      pre.conversationId,
      identity,
      proposalText,
      reservationHistory === undefined ? undefined : { reservationHistory }
    );
    return {
      ...availabilityResult,
      finalText: finalized.matched ? proposalText : conservativeReply,
      nextSlots,
      needsHandoff: finalized.matched ? availabilityResult.needsHandoff : true,
      proposalMatched: finalized.matched,
    };
  } catch (error) {
    console.warn(
      "[lastProposal] deterministic create finalization failed; preserving current proposal:",
      (error as any)?.message || error
    );
    return {
      ...availabilityResult,
      finalText: conservativeReply,
      nextSlots,
      needsHandoff: true,
      proposalMatched: false,
    };
  }
}

function isCreateProposalConfirmationEligible(
  state: ConversationFlowState | null | undefined,
  nextSlots: ReservationSlotsStrict,
  hotelId: string,
  conservativePersistenceFailureActive: boolean
): boolean {
  const proposal = state?.lastProposal;
  if (!proposal) return true;
  if (proposal.available !== true) return false;
  if (proposal.availabilityStatus && proposal.availabilityStatus !== "available") return false;
  if (conservativePersistenceFailureActive) return false;

  const hasRichIdentity = Boolean(
    proposal.availabilityStatus || proposal.snapshot
  );
  if (
    hasRichIdentity &&
    (
      state?.salesStage !== "quote" ||
      state?.conversationStage !== "reservation_quoted" ||
      (state?.activeReservationContext?.kind === "draft" &&
        state.activeReservationContext.phase !== "quoted")
    )
  ) {
    return false;
  }

  const currentSnapshot = normalizeCanonicalCreateProposalSnapshot(
    mergeReservationSlots(state?.reservationSlots, nextSlots)
  );
  if (!currentSnapshot) return false;
  const toolCall = proposal.toolCall;
  if (toolCall) {
    if (
      toolCall.name !== "checkAvailability" ||
      toolCall.outputSummary !== "available:true" ||
      !proposalInputMatchesSnapshot(
        toolCall.input as Record<string, unknown>,
        hotelId,
        currentSnapshot
      )
    ) {
      return false;
    }
  }
  if (proposal.snapshot) {
    const proposalSnapshot = normalizeCanonicalCreateProposalSnapshot(proposal.snapshot);
    if (
      !proposalSnapshot ||
      proposalSnapshot.guestName !== currentSnapshot.guestName ||
      proposalSnapshot.roomType !== currentSnapshot.roomType ||
      proposalSnapshot.checkIn !== currentSnapshot.checkIn ||
      proposalSnapshot.checkOut !== currentSnapshot.checkOut ||
      proposalSnapshot.numGuests !== currentSnapshot.numGuests
    ) {
      return false;
    }
  }
  return true;
}

function isExplicitCancellationDiscardText(text: string): boolean {
  const normalized = normalizeReferenceText(text).trim();
  const abandonsNamedOperation = /\b(?:abandona|abandonar|descarta|descartar|abort|abandon|discard|stop|pare|parar)\b(?:\s+\w+){0,4}\s+(?:(?:esa|esta|that|this|aquela)\s+)?(?:operacion|operation|operacao|cancelacion|cancellation|cancelamento)\b/i
    .test(normalized);
  const refusesCancellationConfirmation = /\bno\s+(?:confirmes|confirmar|quiero|deseo|continues|sigas|confirm|continue|quero)\b[^.!?;]*\b(?:cancelacion|cancelar|cancellation|cancel|cancelamento)\b/i
    .test(normalized);
  const multilingualRefusal = /\b(?:no|nao)\s+(?:quiero|deseo|quero|desejo|vou)\b[^.!?;]*\b(?:cancelacion|cancelar|cancellation|cancel|cancelamento|cancelar)\b/i
    .test(normalized) ||
    /\bi\s+(?:do\s+not|dont)\s+(?:want\s+to\s+)?(?:confirm|continue|cancel)\b[^.!?;]*\b(?:cancellation|cancel)?\b/i
      .test(normalized);
  return abandonsNamedOperation || refusesCancellationConfirmation || multilingualRefusal;
}

function isExplicitPendingCancellationDiscardTurn(pre: PreLLMResult, text: string): boolean {
  const pendingCancellation = pre.st?.pendingCancellation as PendingCancellation | null | undefined;
  if (!pendingCancellation?.reservationId) return false;

  const cancelFocusActive = Boolean(
    pre.st?.activeFlow === "cancel_reservation" ||
    pre.st?.desiredAction === "cancel" ||
    pre.prevCategory === "cancel_reservation" ||
    getConversationFocus(pre.st)?.subFlow === "cancel"
  );
  return cancelFocusActive && isExplicitCancellationDiscardText(text);
}

function isAmbiguousPendingCancellationSuspensionTurn(text: string): boolean {
  const normalized = normalizeReferenceText(text).trim();
  return /^(?:abandona\s+eso|abandon\s+that|abandona\s+isso|dejalo|deja\s+eso|deixa\s+isso|leave\s+it|stop|para|pare|no\s+sigas|do\s+not\s+continue|nao\s+continue|olvidalo|forget\s+it|esquece)(?:[.!?]+)?$/i
    .test(normalized);
}

function isExplicitPendingCancellationResumeTurn(text: string): boolean {
  const normalized = normalizeReferenceText(text).trim();
  return /\b(?:quiero|deseo)\s+(?:seguir|continuar|retomar)\s+con\s+(?:la|esa)?\s*cancelacion\b/i.test(normalized) ||
    /\b(?:continue|resume|proceed)\s+(?:with\s+)?(?:the\s+|that\s+)?cancellation\b/i.test(normalized) ||
    /\b(?:quero|desejo)\s+(?:continuar|prosseguir|retomar)\s+com\s+(?:o|esse)?\s*cancelamento\b/i.test(normalized);
}

function buildSuspendedCancellationClarificationReply(lang: "es" | "en" | "pt"): string {
  if (lang === "pt") {
    return "Pausarei esse cancelamento. CONFIRMAR não o executará. Você quer abandonar o cancelamento ou gerar uma nova prévia para continuar?";
  }
  if (lang === "en") {
    return "I paused that cancellation. CONFIRM will not execute it. Do you want to abandon it or generate a new preview to continue?";
  }
  return "Pausé esa cancelación. CONFIRMAR no la ejecutará. ¿Querés abandonarla o generar un nuevo preview para continuar?";
}

function buildInvalidCancellationAuthorizationReply(lang: "es" | "en" | "pt"): string {
  if (lang === "pt") {
    return "Essa autorização de cancelamento não está mais válida. Nenhuma reserva foi alterada; solicite uma nova prévia para continuar.";
  }
  if (lang === "en") {
    return "That cancellation authorization is no longer valid. No booking was changed; request a new preview to continue.";
  }
  return "Esa autorización de cancelación ya no es válida. No se modificó ninguna reserva; pedí un nuevo preview para continuar.";
}

function cancellationIntentChangeInvalidatesAuthorization(
  pre: PreLLMResult,
  text: string,
): boolean {
  if (isAmbiguousPendingCancellationSuspensionTurn(text)) return true;
  if (isExplicitCancellationDiscardText(text)) return true;
  const normalizedIntent = normalizeReservationIntent(text);
  return !isExplicitModifyExitTurn(text) && isExecutableModifyIntent(text, pre.lang, normalizedIntent);
}

async function hasValidCancellationCausalHistory(
  pre: PreLLMResult,
  pending: PendingCancellationAuthorization,
): Promise<boolean> {
  try {
    const [issuedMessage, previewMessage, confirmingMessage, history] = await Promise.all([
      getMessageById(pre.msg.hotelId, pending.issuedForMessageId),
      getMessageById(pre.msg.hotelId, pending.previewMessageId || ""),
      getMessageById(pre.msg.hotelId, pre.msg.messageId),
      readCompleteCancellationHistory(pre.msg.hotelId, pre.conversationId),
    ]);
    if (!issuedMessage || !previewMessage || !confirmingMessage || !Array.isArray(history)) return false;
    const matchesConversation = (message: MessageDoc, direction: "in" | "out") =>
      message.hotelId === pre.msg.hotelId &&
      message.conversationId === pre.conversationId &&
      message.direction === direction;
    if (
      issuedMessage.messageId !== pending.issuedForMessageId ||
      previewMessage.messageId !== pending.previewMessageId ||
      confirmingMessage.messageId !== pre.msg.messageId ||
      !matchesConversation(issuedMessage, "in") ||
      !matchesConversation(previewMessage, "out") ||
      !matchesConversation(confirmingMessage, "in") ||
      previewMessage.status !== "sent" ||
      Boolean(previewMessage.deliveryError)
    ) {
      return false;
    }
    const historyIds = new Set(history.map((message) => message.messageId));
    if (
      !historyIds.has(pending.issuedForMessageId) ||
      !historyIds.has(pending.previewMessageId || "") ||
      !historyIds.has(pre.msg.messageId)
    ) {
      return false;
    }
    const issuedAt = Date.parse(String(issuedMessage.createdAt || ""));
    const previewAt = Date.parse(String(previewMessage.createdAt || ""));
    const confirmingAt = Date.parse(String(confirmingMessage.createdAt || ""));
    if (
      !Number.isFinite(issuedAt) ||
      !Number.isFinite(previewAt) ||
      !Number.isFinite(confirmingAt) ||
      issuedAt >= previewAt ||
      previewAt >= confirmingAt
    ) {
      return false;
    }
    const causalMessages = history.filter((message) => {
      const persistedAt = Date.parse(String(message.createdAt || ""));
      return Number.isFinite(persistedAt) && persistedAt >= issuedAt && persistedAt <= confirmingAt;
    });
    if (causalMessages.length < 3) return false;
    const causalPersistenceTimes = causalMessages.map((message) => String(message.createdAt));
    if (new Set(causalPersistenceTimes).size !== causalPersistenceTimes.length) return false;
    for (const message of history) {
      if (message.direction !== "in" || message.messageId === pre.msg.messageId) continue;
      const persistedAt = Date.parse(String(message.createdAt || ""));
      if (!Number.isFinite(persistedAt)) return false;
      if (persistedAt <= previewAt || persistedAt >= confirmingAt) continue;
      if (cancellationIntentChangeInvalidatesAuthorization(pre, String(message.content || ""))) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const CANCELLATION_HISTORY_INITIAL_LIMIT = 250;
const CANCELLATION_HISTORY_MAX_LIMIT = 2000;

function cancellationHistorySnapshot(messages: MessageDoc[]): string | null {
  const identities = messages.map((message) => {
    const messageId = String(message?.messageId || "").trim();
    if (!messageId) return null;
    return [
      messageId,
      String(message.createdAt || ""),
      String(message.direction || ""),
      String(message.status || ""),
      String(message.content || ""),
    ].join("\u0000");
  });
  if (identities.some((identity) => identity === null)) return null;
  const sorted = (identities as string[]).sort();
  if (new Set(sorted.map((identity) => identity.split("\u0000", 1)[0])).size !== sorted.length) return null;
  return sorted.join("\u0001");
}

async function readCompleteCancellationHistory(
  hotelId: string,
  conversationId: string,
): Promise<MessageDoc[] | null> {
  for (
    let limit = CANCELLATION_HISTORY_INITIAL_LIMIT;
    limit <= CANCELLATION_HISTORY_MAX_LIMIT;
    limit *= 2
  ) {
    const first = await getMessagesByConversation({ hotelId, conversationId, limit });
    if (!Array.isArray(first) || first.length > limit) return null;
    if (first.length === limit) continue;

    const firstSnapshot = cancellationHistorySnapshot(first);
    if (firstSnapshot === null) return null;
    const verification = await getMessagesByConversation({ hotelId, conversationId, limit });
    if (!Array.isArray(verification) || verification.length >= limit) continue;
    const verificationSnapshot = cancellationHistorySnapshot(verification);
    if (verificationSnapshot === null || verificationSnapshot !== firstSnapshot) return null;
    return verification;
  }
  return null;
}

async function revokePendingCancellationAuthorization(pre: PreLLMResult): Promise<void> {
  const pendingCancellation = pre.st?.pendingCancellation as PendingCancellation | null | undefined;
  if (!pendingCancellation?.reservationId) return;

  const currentAuthorization = asPendingCancellationAuthorization(pendingCancellation);
  if (currentAuthorization) {
    try {
      await revokePendingCancellationAuthorizationIfCurrent(
        pre.msg.hotelId,
        pre.conversationId,
        currentAuthorization,
      );
    } catch {
      // The later causal-history guard still prevents execution after this intent change.
    }
  } else {
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      pendingCancellation: null,
      updatedBy: "ai",
    } as any);
  }

  await updateConversationState(pre.msg.hotelId, pre.conversationId, {
    conversationFocus: null,
    activeFlow: null,
    desiredAction: undefined,
    activeReservationContext: null,
    selectedReservationTarget: buildSelectedReservationTargetFromReference(
      pendingCancellation.reservationId,
      "active_focus",
      "weak"
    ),
    conversationStage: "reservation_confirmed",
    lastCategory: null,
    updatedBy: "ai",
  } as any);
}

// ===== Agent: Orchestrator/Planner (bodyLLM + agentGraph) =====
type CreateLateralComparison = {
  correlation: CreateLateralCorrelation;
  plan: (signals: CreateLateralSignals, correlation: CreateLateralCorrelation) => CreateLateralDecision;
  record: (observation: {
    decision: CreateLateralDecision;
    outcome: "kb" | "failsafe" | "delegated" | "failed";
    kb: "not_attempted" | "accepted" | "rejected" | "empty" | "unsafe" | "error";
    category?: string;
    effectsRequested: { kb: boolean; categoryPatch: boolean };
    categoryPatchResult: "not_requested" | "acknowledged" | "unconfirmed";
  }) => void;
};

async function bodyLLM(
  pre: PreLLMResult, comparison?: CreateLateralComparison, lateralObserver?: TurnObservation,
): Promise<any> {
  const labTurn = labC05Turns.get(pre);
  if (labTurn) labTurn.bodyEntered = true;
  debugLog("[bodyLLM] IN", { pre });
  const state = initBodyLLMState(pre);
  // A rejected writer can have applied its patch. Remember requests for this turn.
  let admittedKbCategoryRequested: string | undefined;
  let finalText = state.finalText;
  let nextCategory = state.nextCategory;
  let nextSlots = state.nextSlots;
  let needsSupervision = state.needsSupervision;
  let graphResult = state.graphResult;
  let explicitRich = state.explicitRich;
  let graphProposalAttribution: GraphProposalAttribution | null = null;
  const isEventLikeMessage = looksLikeEventsQuery(String(pre.msg.content || ""));
  const guestState = resolveGuestState(pre.st);
  const rawTurnText = String(pre.msg.content || "");
  let resumesSuspendedCancellation = false;
  const pendingCancellationAuthorization = pre.st?.pendingCancellation as PendingCancellation | null | undefined;
  if (pendingCancellationAuthorization?.reservationId) {
    if (isExplicitPendingCancellationDiscardTurn(pre, rawTurnText)) {
      await revokePendingCancellationAuthorization(pre);
      finalText = pre.lang === "es"
        ? "De acuerdo, abandoné esa cancelación. La reserva sigue activa."
        : pre.lang === "pt"
          ? "Certo, abandonei esse cancelamento. A reserva continua ativa."
          : "Understood. I abandoned that cancellation. The booking remains active.";
      return { finalText, nextCategory: "retrieval_based", nextSlots, needsSupervision, graphResult: null };
    }

    const normalizedTurnReservationIntent = normalizeReservationIntent(rawTurnText);
    if (
      !isExplicitModifyExitTurn(rawTurnText) &&
      isExecutableModifyIntent(rawTurnText, pre.lang, normalizedTurnReservationIntent)
    ) {
      await revokePendingCancellationAuthorization(pre);
    } else if (
      !pendingCancellationAuthorization.awaitingConfirmation &&
      isExplicitPendingCancellationResumeTurn(rawTurnText)
    ) {
      const suspendedAuthorization = asPendingCancellationAuthorization(pendingCancellationAuthorization);
      if (!suspendedAuthorization) {
        finalText = buildSuspendedCancellationClarificationReply(pre.lang);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult: null };
      }
      try {
        const revoked = await revokePendingCancellationAuthorizationIfCurrent(
          pre.msg.hotelId,
          pre.conversationId,
          suspendedAuthorization,
        );
        if (!revoked.matched) {
          finalText = buildSuspendedCancellationClarificationReply(pre.lang);
          return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult: null };
        }
      } catch {
        finalText = buildSuspendedCancellationClarificationReply(pre.lang);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult: null };
      }
      pre.st = { ...(pre.st || {}), pendingCancellation: null };
      resumesSuspendedCancellation = true;
    } else if (isAmbiguousPendingCancellationSuspensionTurn(rawTurnText)) {
      if (pendingCancellationAuthorization.awaitingConfirmation) {
        const activeAuthorization = asPendingCancellationAuthorization(pendingCancellationAuthorization);
        if (activeAuthorization) {
          try {
            await suspendPendingCancellationAuthorization(
              pre.msg.hotelId,
              pre.conversationId,
              activeAuthorization,
            );
          } catch {
            // Causal history makes a failed suspension write non-executable at confirmation.
          }
        }
      }
      finalText = buildSuspendedCancellationClarificationReply(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult: null };
    } else if (!pendingCancellationAuthorization.awaitingConfirmation && isPureConfirm(rawTurnText)) {
      finalText = buildSuspendedCancellationClarificationReply(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult: null };
    }

  }
  const correctedGuestName = extractExplicitGuestIdentityCorrection(rawTurnText);
  if (correctedGuestName) {
    const displayName = correctedGuestName.split(/\s+/)[0] || correctedGuestName;
    finalText = buildConversationalNameCorrectedReply(pre.lang, displayName);
    nextCategory = "retrieval_based";
    emitRoutingDecision(pre.msg, {
      decision_layer: "bodyLLM",
      route_source: "conversational_guest_identity_correction",
      route_match: "explicit_identity_correction",
      early_return: true,
      used_llm_classifier: false,
      classifier_source: "heuristic",
      final_category: nextCategory,
      final_prompt_key: null,
    });
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null };
  }
  const availabilityPre = { ...pre, guest: buildAvailabilityGuestContext(pre, rawTurnText) };
  const dominantTurnDomain = detectDominantTurnDomain(rawTurnText, pre.lang);
  const stableIntent = await runStableIntentsGuard({
    rawQuery: rawTurnText,
    hotelId: pre.msg.hotelId,
    preferredLanguage: pre.lang,
    responseLanguage: resolveFarewellResponseLanguage(pre),
    conversationId: pre.conversationId,
    guestState,
    conversationalDisplayName: getConversationalDisplayName(pre.guest),
    assistantBranding: pre.hotelConfig?.assistantBranding ?? null,
  });
  emitStableIntentRouting(pre.msg, {
    routing_stage: "stable_intents_guard",
    routing_decision: stableIntent.routingDecision,
    matched: stableIntent.matched,
    matched_intent: stableIntent.detectedIntentKey ?? null,
    hotel_policy_applied: stableIntent.hotelPolicyApplied,
    policy_enabled: typeof stableIntent.policyEnabled === "boolean" ? stableIntent.policyEnabled : null,
    policy_source: stableIntent.policySource ?? null,
    response_source: stableIntent.responseSource ?? null,
  });
  const shouldSuppressStableIntent =
    stableIntent.matched &&
    dominantTurnDomain.hasMultiple &&
    (dominantTurnDomain.dominant === "reservation" || dominantTurnDomain.dominant === "pricing");
  if (stableIntent.matched && stableIntent.response && !shouldSuppressStableIntent) {
    finalText = stableIntent.response;
    nextCategory =
      stableIntent.intentKey === "farewell"
        ? "farewell"
        : stableIntent.intentKey === "faq_check_out_time"
        ? "checkout_info"
        : stableIntent.intentKey === "faq_check_in_time"
          ? "checkin_info"
          : "amenities_info";
    if (stableIntent.intentKey === "farewell") {
      debugLog("[stable-intents-guard] farewell matched", {
        conversationId: pre.conversationId,
        normalizedQuery: stableIntent.normalizedQuery,
      });
      emitRoutingDecision(pre.msg, {
        decision_layer: "stable_intents_guard",
        route_source: "stable_intents_guard",
        route_match: stableIntent.intentKey,
        early_return: true,
        used_llm_classifier: false,
        classifier_source: "heuristic",
        final_category: nextCategory,
        final_prompt_key: null,
      });
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null };
    }
    const stableFocus = getConversationFocus(pre.st);
    const stableTurnSlots = extractSlotsFromText(rawTurnText, pre.lang);
    const stableTurnHasReservationData = Boolean(
      stableTurnSlots.checkIn ||
      stableTurnSlots.checkOut ||
      stableTurnSlots.roomType ||
      stableTurnSlots.numGuests ||
      looksLikeName(rawTurnText) ||
      extractRawOrderedDateRange(rawTurnText)?.checkIn
    );
    const stableLockSignal = getReservationDomainLockSignal(pre, rawTurnText);
    const shouldBlockContinuation =
      stableLockSignal.active &&
      !stableLockSignal.compatible &&
      (dominantTurnDomain.dominant === "faq" || dominantTurnDomain.dominant === "policies");
    if (
      !shouldBlockContinuation &&
      shouldAppendFocusContinuation(pre, stableFocus, {
        isLateralTurn: nextCategory === "amenities_info" || nextCategory === "checkin_info" || nextCategory === "checkout_info",
        turnHasReservationData: stableTurnHasReservationData,
      })
    ) {
      const continuation = buildFocusContinuationPrompt(pre, stableFocus, nextSlots);
      if (continuation) finalText = `${String(finalText || "").trim()} ${continuation}`.trim();
    }
    if (shouldClearSelectedReservationTargetForCategory(nextCategory, null)) {
      const shouldPreserveModifyTarget = Boolean(
        (pre.inModifyMode ||
          pre.st?.activeFlow === "modify_reservation" ||
          pre.st?.desiredAction === "modify" ||
          pre.prevCategory === "modify_reservation" ||
          getConversationFocus(pre.st)?.subFlow === "modify") &&
        (pre.st?.selectedReservationTarget?.reservationId ||
          (pre.st?.activeReservationContext?.kind === "reservation" &&
            pre.st.activeReservationContext.reservationId))
      );
      if (!shouldPreserveModifyTarget) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          selectedReservationTarget: null,
          updatedBy: "ai",
        } as any);
      }
    }
    debugLog("[stable-intents-guard] matched", {
      conversationId: pre.conversationId,
      intentKey: stableIntent.intentKey,
      normalizedQuery: stableIntent.normalizedQuery,
    });
    emitRoutingDecision(pre.msg, {
      decision_layer: "stable_intents_guard",
      route_source: "stable_intents_guard",
      route_match: stableIntent.intentKey ?? null,
      early_return: true,
      used_llm_classifier: false,
      classifier_source: "heuristic",
      final_category: nextCategory,
      final_prompt_key: null,
    });
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null };
  }
  const earlyCheckinShortcutQ = detectEarlyCheckinQuestion(rawTurnText, pre.lang);
  if (
    earlyCheckinShortcutQ &&
    !(
      dominantTurnDomain.hasMultiple &&
      (dominantTurnDomain.dominant === "reservation" || dominantTurnDomain.dominant === "pricing")
    )
  ) {
    const hotel = await getHotelConfigSafe(pre.msg.hotelId);
    const { checkIn: confCheckIn } = getConfiguredCheckTimes(hotel);
    finalText = buildEarlyCheckinResponse(pre.lang, guestState, {
      checkInTime: confCheckIn,
      asksLuggage: /\b(valijas?|equipaje|luggage|bags?|bagagem|malas?)\b/i.test(rawTurnText),
    });
    nextCategory = "checkin_info";
    emitRoutingDecision(pre.msg, {
      decision_layer: "early_checkin_heuristic",
      route_source: "early_checkin_heuristic",
      route_match: "early_checkin",
      early_return: true,
      used_llm_classifier: false,
      classifier_source: "heuristic",
      final_category: nextCategory,
      final_prompt_key: null,
    });
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null };
  }
  const rawCreateDateIssue = detectRawReservationDateIssue(String(pre.msg.content || ""));
  if (rawCreateDateIssue) {
    const rawCreateText = String(pre.msg.content || "");
    const rawCreateIntent = normalizeReservationIntent(rawCreateText);
    const rawCreateSubFlow = resolveReservationFastPathSubFlow(pre, rawCreateText);
    const isNonReservationFollowup =
      pre.prevCategory === "send_email_copy" ||
      pre.prevCategory === "send_whatsapp_copy";
    const hasExplicitCreateContext =
      /\b(reserv(ar|a|o)?|book(?:ing)?)\b/i.test(rawCreateText) ||
      pre.st?.desiredAction === "create" ||
      pre.st?.activeFlow === "reservation" ||
      pre.prevCategory === "reservation" ||
      getConversationFocus(pre.st)?.subFlow === "create";
    if (!isNonReservationFollowup && rawCreateSubFlow === "create" && rawCreateIntent.kind !== "modify" && rawCreateIntent.kind !== "cancel" && hasExplicitCreateContext) {
      return {
        finalText: buildInvalidReservationDatesReply(pre.lang, rawCreateDateIssue.reason),
        nextCategory: "reservation",
        nextSlots,
        needsSupervision,
        graphResult: null,
      };
    }
  }
  if (dominantTurnDomain.dominant === "pricing" && !dominantTurnDomain.hasReservation) {
    const pricingSlots = mergeReservationSlots(pre.st?.reservationSlots, pre.currSlots, extractSlotsFromText(rawTurnText, pre.lang));
    return {
      finalText: buildPricingClarificationReply(pre.lang, pricingSlots),
      nextCategory: "retrieval_based",
      nextSlots,
      needsSupervision,
      graphResult: null,
    };
  }
  const vagueWeekendReservationIntent =
    !isCreateContextActive(pre) &&
    !pre.inModifyMode &&
    !isExplicitCreateReservationIntent(rawTurnText) &&
    !Boolean(pre.st?.lastReservation?.reservationId) &&
    pre.st?.salesStage !== "close" &&
    pre.st?.conversationStage !== "reservation_confirmed" &&
    !extractSlotsFromText(rawTurnText, pre.lang).checkIn &&
    !extractSlotsFromText(rawTurnText, pre.lang).checkOut &&
    /\b(este\s+finde|este\s+fin\s+de\s+semana|this\s+weekend|fim\s+de\s+semana)\b/i.test(rawTurnText) &&
    /\b(quiero|quisiera|busco|algo|disponibil\w*|availability|stay|quedarme|alojarme)\b/i.test(rawTurnText);
  if (vagueWeekendReservationIntent) {
    finalText = buildAskNewDates(pre.lang);
    return {
      finalText,
      nextCategory: "retrieval_based",
      nextSlots,
      needsSupervision,
      graphResult: null,
    };
  }
  // Fast-path 0: if the user provides an explicit full date range in the same message, confirm immediately
  try {
    const userTxt0 = String(pre.msg.content || "");
    const explicitDr0 = extractDateRangeFromText(userTxt0);
    const rawDr0 = extractRawOrderedDateRange(userTxt0);
    const lightDr0 = extractDateRangeFromTextLight(userTxt0);
    const relativeWeekendDr0 = extractRelativeWeekendDateRange(userTxt0);
    const relativeWeekdayRangeDr0 = extractRelativeWeekdayRange(userTxt0);
    const turnCreateSlots0 = extractSlotsFromText(userTxt0, pre.lang);
    const anchoredCreateDr0 = anchorCreateDayRangeToDraft(pre, userTxt0, nextSlots);
    const explicitCreateIntent0 = isExplicitCreateReservationIntent(userTxt0);
    const hasNumericStyleRange0 = Boolean(
      userTxt0.match(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b\s*(?:al|hasta|a|-|→|->|—)\s*\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/i)
    );
    const explicitDr0Valid =
      Boolean(explicitDr0.checkIn && explicitDr0.checkOut) &&
      assessReservationDateCoherence(explicitDr0.checkIn, explicitDr0.checkOut)?.ok === true;
    const rawDr0Valid =
      Boolean(rawDr0?.checkIn && rawDr0?.checkOut) &&
      assessReservationDateCoherence(rawDr0?.checkIn, rawDr0?.checkOut)?.ok === true;
    const lightDr0Valid =
      Boolean(lightDr0.checkIn && lightDr0.checkOut) &&
      assessReservationDateCoherence(lightDr0.checkIn, lightDr0.checkOut)?.ok === true;
    const relativeWeekendDr0Valid =
      Boolean(relativeWeekendDr0.checkIn && relativeWeekendDr0.checkOut) &&
      assessReservationDateCoherence(relativeWeekendDr0.checkIn, relativeWeekendDr0.checkOut)?.ok === true;
    const relativeWeekdayRangeDr0Valid =
      Boolean(relativeWeekdayRangeDr0.checkIn && relativeWeekdayRangeDr0.checkOut) &&
      assessReservationDateCoherence(relativeWeekdayRangeDr0.checkIn, relativeWeekdayRangeDr0.checkOut)?.ok === true;
    const anchoredCreateDr0Valid =
      Boolean(anchoredCreateDr0.checkIn && anchoredCreateDr0.checkOut) &&
      assessReservationDateCoherence(anchoredCreateDr0.checkIn, anchoredCreateDr0.checkOut)?.ok === true;
    const dr0 =
      rawDr0Valid
        ? rawDr0!
        : explicitDr0Valid
          ? explicitDr0
          : lightDr0Valid
            ? lightDr0
            : relativeWeekendDr0Valid
              ? relativeWeekendDr0
              : relativeWeekdayRangeDr0Valid
                ? relativeWeekdayRangeDr0
                : anchoredCreateDr0Valid
                  ? anchoredCreateDr0
                  : explicitDr0.checkIn || explicitDr0.checkOut
                    ? explicitDr0
                    : hasNumericDateRangeWithoutYear(userTxt0)
                      ? lightDr0
                      : anchoredCreateDr0;
    const hasCompleteRichCreatePayloadInTurn0 = Boolean(
      explicitCreateIntent0 &&
      turnCreateSlots0.checkIn &&
      turnCreateSlots0.checkOut &&
      turnCreateSlots0.roomType &&
      turnCreateSlots0.numGuests &&
      (turnCreateSlots0.guestName || isSafeGuestName(turnCreateSlots0.guestName || ""))
    );
    if (dr0.checkIn && dr0.checkOut && !isEventLikeMessage && !hasCompleteRichCreatePayloadInTurn0) {
      const fastPathSubFlow = resolveReservationFastPathSubFlow(pre, userTxt0);
      const availabilityInquiryPolicy0 = !explicitCreateIntent0 && (isAvailabilityInquiryIntent(userTxt0) || isAvailabilityInquiryActive(pre));
      const dr0Coherence =
        assessReservationDateCoherence(rawDr0?.checkIn, rawDr0?.checkOut) ||
        assessReservationDateCoherence(dr0.checkIn, dr0.checkOut);
      if (dr0Coherence && !dr0Coherence.ok) {
        finalText = buildInvalidReservationDatesReply(pre.lang, dr0Coherence.reason);
        nextCategory = fastPathSubFlow === "modify" ? "modify_reservation" : "reservation";
        return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null };
      }
      const fastPathTurnSlots = toStrictSlots(extractSlotsFromText(userTxt0, pre.lang));
      const explicitReservationCode0 = parseReservationCode(userTxt0) || extractReservationCodeLikeToken(userTxt0);
      const fastPathSlots = mergeReservationSlots(pre.st?.reservationSlots, nextSlots, fastPathTurnSlots, {
        checkIn: dr0.checkIn,
        checkOut: dr0.checkOut,
      });
      const resolution0 = resolveReservationReference(pre.st, userTxt0);
      if (labTurn) labTurn.lastResolution = resolution0;
      const ordinalReservationTarget0 = resolveExplicitOrdinalReservationTarget(pre.st, userTxt0);
      const resolvedModifyTargetCandidate0 =
        resolution0.status === "resolved" && resolution0.target.kind === "reservation"
          ? resolution0.target
          : ordinalReservationTarget0 ||
            (explicitReservationCode0
              ? getReservationReferenceTargetById(pre.st, explicitReservationCode0)
              : pre.st?.selectedReservationTarget?.reservationId
              ? getReservationReferenceTargetById(pre.st, pre.st.selectedReservationTarget.reservationId)
              : pre.st?.activeReservationContext?.kind === "reservation"
                ? getReservationReferenceTargetById(pre.st, pre.st.activeReservationContext.reservationId)
                : resolveSingleActionableReservationTarget(pre.st) || resolveSingleKnownReservationTarget(pre.st));
      const modifyActionability0 = resolvedModifyTargetCandidate0
        ? await resolveActionableModifyTarget(pre, resolvedModifyTargetCandidate0)
        : null;
      if (fastPathSubFlow === "modify" && modifyActionability0 && !modifyActionability0.ok) {
        await clearInvalidModifyExecutionContext(pre, resolvedModifyTargetCandidate0?.reservationId);
        return {
          finalText: buildModifyActionabilityFailureReply(pre.lang, modifyActionability0),
          nextCategory: "modify_reservation",
          nextSlots,
          needsSupervision,
          graphResult: null,
        };
      }
      const resolvedModifyTarget0 = modifyActionability0?.ok ? modifyActionability0.target : null;
      const hasCompleteCreatePayloadInTurn = Boolean(
        fastPathSlots.checkIn &&
        fastPathSlots.checkOut &&
        fastPathSlots.roomType &&
        fastPathSlots.numGuests &&
        (fastPathSlots.guestName || isSafeGuestName(fastPathSlots.guestName || ""))
      );
      const shouldBypassRichCreateFastPath =
        fastPathSubFlow === "create" &&
        hasCompleteCreatePayloadInTurn;
      const shouldBypassRichModifyFastPath =
        fastPathSubFlow === "modify" &&
        Boolean(fastPathTurnSlots.roomType || fastPathTurnSlots.numGuests);
      nextSlots = { ...fastPathSlots } as ReservationSlotsStrict;
      if (shouldBypassRichCreateFastPath || shouldBypassRichModifyFastPath) {
        // Let the normal downstream paths own rich first-turn create payloads
        // and multi-field modify payloads on the same turn.
      } else {
      if (
        fastPathSubFlow === "modify" &&
        resolvedModifyTarget0?.reservationId &&
        (explicitReservationCode0 || ordinalReservationTarget0) &&
        (fastPathTurnSlots.roomType || fastPathTurnSlots.numGuests)
      ) {
        const snapshot: ReservationSlotsStrict = {
          guestName: resolvedModifyTarget0.guestName || pre.st?.reservationSlots?.guestName,
          roomType: fastPathSlots.roomType || resolvedModifyTarget0.roomType,
          numGuests: (fastPathTurnSlots.numGuests || resolveAuthoritativeNumGuests(resolvedModifyTarget0, fastPathSlots.numGuests)) as string | number | undefined,
          checkIn: fastPathSlots.checkIn || resolvedModifyTarget0.checkIn,
          checkOut: fastPathSlots.checkOut || resolvedModifyTarget0.checkOut,
          locale: pre.lang,
        };
        const fastModifyValidation = validateModifySnapshot(pre.lang, snapshot);
        if (!fastModifyValidation.ok) {
          if (fastModifyValidation.nextField) {
            await updateConversationState(pre.msg.hotelId, pre.conversationId, {
              reservationSlots: snapshot,
              modifyState: buildModifyState(fastModifyValidation.nextField),
              conversationFocus: buildConversationFocus("modify"),
              activeFlow: "modify_reservation",
              desiredAction: "modify",
              lastCategory: "modify_reservation",
              updatedBy: "ai",
            } as any);
          }
          return {
            finalText: fastModifyValidation.message,
            nextCategory: "modify_reservation",
            nextSlots: snapshot,
            needsSupervision,
            graphResult,
          };
        }
        return {
          finalText: await persistModifyPreviewContext(pre, resolvedModifyTarget0, snapshot),
          nextCategory: "modify_reservation",
          nextSlots: snapshot,
          needsSupervision,
          graphResult: null,
        };
      }
      if (availabilityInquiryPolicy0) {
        const inquiryMissingField = getNextAvailabilityInquiryMissingField(fastPathSlots);
        labC05Decision(pre, "initial_inquiry", () => [inquiryMissingField ? "collect" : "check_availability", resolution0, null, inquiryMissingField]);
        await persistAvailabilityInquiry(pre, fastPathSlots);
        if (inquiryMissingField) {
          emitRoutingDecision(pre.msg, {
            decision_layer: "bodyLLM",
            route_source: "availability_inquiry_policy",
            route_match: "availability_collecting",
            early_return: true,
            used_llm_classifier: false,
            classifier_source: "heuristic",
            final_category: "availability_inquiry",
            final_prompt_key: null,
          });
          return {
            finalText: buildAvailabilityInquiryPrompt(pre.lang, inquiryMissingField),
            nextCategory: "availability_inquiry",
            nextSlots,
            needsSupervision,
            graphResult: null,
          };
        }
        labC05DomainRequest(pre, "initial_inquiry", fastPathSlots, dr0.checkIn, dr0.checkOut, "inquiry");
        let availabilityResult;
        try {
          availabilityResult = await runAvailabilityCheck(availabilityPre, fastPathSlots, dr0.checkIn, dr0.checkOut, {
            mode: "inquiry",
            persistConvState: false,
          });
        } finally {
          labC05DomainResult(pre, "initial_inquiry", availabilityResult);
        }
        finalText = applyConversationalProposalVocative(availabilityResult.finalText, pre.lang, availabilityPre.guest);
        if (!availabilityResult.needsHandoff) {
          finalText = `${finalText}\n\n${buildAvailabilityInquiryFollowup(pre.lang)}`.trim();
        }
        nextSlots = availabilityResult.nextSlots as ReservationSlotsStrict;
        await persistAvailabilityInquiry(pre, nextSlots);
        emitRoutingDecision(pre.msg, {
          decision_layer: "bodyLLM",
          route_source: "availability_inquiry_policy",
          route_match: "availability_ready",
          early_return: true,
          used_llm_classifier: false,
          classifier_source: "heuristic",
          final_category: "availability_inquiry",
          final_prompt_key: null,
        });
        return {
          finalText,
          nextCategory: "availability_inquiry",
          nextSlots,
          needsSupervision: needsSupervision || availabilityResult.needsHandoff,
          graphResult: null,
        };
      }
      if (fastPathSubFlow === "create") {
        const createDraftConsistency = validateCreateDraftConsistency(pre.lang, fastPathSlots);
        if (!createDraftConsistency.valid) {
          labC05Decision(pre, "initial_create", () => ["correct_dates", resolution0, null]);
          await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
          return {
            finalText: createDraftConsistency.message,
            nextCategory: "reservation",
            nextSlots: { ...createDraftConsistency.sanitizedSlots },
            needsSupervision,
            graphResult: null,
          };
        }
        const missingField = getNextCreateFlowMissingField(fastPathSlots);
        if (missingField) {
          labC05Decision(pre, "initial_create", () => [missingField ? "collect" : "continue_create", resolution0, null, missingField]);
          await persistCreateDraft(pre, fastPathSlots);
          return {
            finalText: buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, fastPathSlots),
            nextCategory: "reservation",
            nextSlots,
            needsSupervision,
            graphResult: null,
          };
        }
      }
      if (fastPathSubFlow === "modify") {
        const previewTarget = resolvedModifyTarget0 || resolveCurrentModifyPreviewTarget(pre);
        if (previewTarget?.reservationId) {
          const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, fastPathSlots);
          return {
            finalText: previewResult.finalText,
            nextCategory: "modify_reservation",
            nextSlots: previewResult.nextSlots,
            needsSupervision: needsSupervision || previewResult.needsHandoff,
            graphResult: null,
          };
        }
      }
      const ciTxt = isoToDDMMYYYY(dr0.checkIn) || dr0.checkIn;
      const coTxt = isoToDDMMYYYY(dr0.checkOut) || dr0.checkOut;
      finalText = pre.lang === 'es'
        ? `Anoté nuevas fechas: ${ciTxt} → ${coTxt}. ¿Deseás que verifique disponibilidad y posibles diferencias?`
        : pre.lang === 'pt'
          ? `Anotei as novas datas: ${ciTxt} → ${coTxt}. Deseja que eu verifique a disponibilidade e possíveis diferenças?`
          : `Noted the new dates: ${ciTxt} → ${coTxt}. Do you want me to check availability and any differences?`;
      if (fastPathSubFlow === "modify") {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          modifyState: buildModifyState("dates"),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
      }
      return {
        finalText,
        nextCategory: fastPathSubFlow === "modify" ? "modify_reservation" : "reservation",
        nextSlots,
        needsSupervision,
        graphResult: null,
      };
      }
    }
  } catch { /* noop */ }
  // Fast-path: si el usuario aporta UNA sola fecha (check-in o check-out) en modo modificación o contexto de reserva,
  // pedimos la fecha faltante inmediatamente sin invocar el grafo pesado.
  try {
    const userTxtFast = String(pre.msg.content || "");
    const normalizedUserTxtFast = normalizeReferenceText(userTxtFast);
    const pendingCreateProposalFast = isPendingCreateProposalContext(pre, userTxtFast);
    const ambiguousQuotedProposalConfirmationFast =
      pendingCreateProposalFast &&
      !isStrictCreateProposalConfirmation(userTxtFast) &&
      /\b(confirmar|confirmo|confirm)\b/.test(normalizedUserTxtFast);
    if (ambiguousQuotedProposalConfirmationFast) {
      return {
        finalText: buildQuotedCreateConfirmClarification(pre.lang),
        nextCategory: "reservation",
        nextSlots,
        needsSupervision,
        graphResult: null,
      };
    }
    const supportedDrFastRaw = await extractSupportedTemporalDateRange(userTxtFast, pre.lang);
    const relativeWeekdayRangeFast = extractRelativeWeekdayRange(userTxtFast);
    const relativeWeekdayDrFast = extractRelativeWeekdayDate(userTxtFast);
    const drFastRaw =
      supportedDrFastRaw.checkIn && supportedDrFastRaw.checkOut
        ? supportedDrFastRaw
        : relativeWeekdayRangeFast.checkIn && relativeWeekdayRangeFast.checkOut
          ? relativeWeekdayRangeFast
          : supportedDrFastRaw.checkIn || supportedDrFastRaw.checkOut
            ? supportedDrFastRaw
            : relativeWeekdayDrFast;
    const drFastModifyAnchored = anchorModifyRelativeDateToContext(pre, userTxtFast, drFastRaw, nextSlots);
    const drFastCreateAnchored = anchorCreateRelativeDateToContext(pre, userTxtFast, drFastModifyAnchored, nextSlots);
    const drFast = anchorAvailabilityInquiryDateToContext(pre, userTxtFast, drFastCreateAnchored, nextSlots);
    const explicitCreateIntentFast = isExplicitCreateReservationIntent(userTxtFast);
    const availabilityInquiryPolicyFast = !explicitCreateIntentFast && (isAvailabilityInquiryIntent(userTxtFast) || isAvailabilityInquiryActive(pre));
    const activeModifyFieldFast = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
    const modifyContextActiveFast =
      pre.inModifyMode ||
      pre.prevCategory === "modify_reservation" ||
      pre.st?.activeFlow === "modify_reservation" ||
      pre.st?.desiredAction === "modify" ||
      getConversationFocus(pre.st)?.subFlow === "modify";
    const fastPathSubFlow = resolveReservationFastPathSubFlow(pre, userTxtFast);
    const explicitTurnSlotsFast = toStrictSlots(extractSlotsFromText(userTxtFast, pre.lang));
    if (fastPathSubFlow === "create" && !explicitTurnSlotsFast.guestName) {
      const safeLeadGuestName = extractSafeCreateTemporalLeadGuestName(userTxtFast);
      if (safeLeadGuestName) explicitTurnSlotsFast.guestName = safeLeadGuestName;
    }
    const fastTemporalSideIntent = detectModifyTemporalSideIntent(userTxtFast, drFast);
    const draftContextFast = pre.st?.activeReservationContext;
    const collectingCreateDraftFast =
      draftContextFast?.kind === "draft" &&
      draftContextFast.phase === "collecting" &&
      getConversationFocus(pre.st)?.subFlow === "create";
    const priorCreateSlotsFast = pre.st?.reservationSlots;
    const currentTurnCheckInFast = explicitTurnSlotsFast.checkIn || drFastRaw.checkIn;
    if (
      fastPathSubFlow === "create" &&
      explicitCreateIntentFast &&
      !isEventLikeMessage &&
      currentTurnCheckInFast &&
      !explicitTurnSlotsFast.checkOut &&
      !drFastRaw.checkOut &&
      fastTemporalSideIntent !== "checkOut" &&
      !(collectingCreateDraftFast && !priorCreateSlotsFast?.checkIn &&
        !wantsAdditionalReservation(userTxtFast, pre.st))
    ) {
      const repeatsActiveCheckIn =
        collectingCreateDraftFast &&
        priorCreateSlotsFast?.checkIn === currentTurnCheckInFast &&
        !priorCreateSlotsFast.checkOut &&
        /^(?:hola,\s+)?(?:para )?la misma reserva\b/.test(normalizedUserTxtFast);
      const draft = validateCreateDraftConsistency(pre.lang, mergeReservationSlots(
        repeatsActiveCheckIn ? priorCreateSlotsFast : undefined,
        explicitTurnSlotsFast,
        { checkIn: currentTurnCheckInFast }
      ));
      labC05Decision(pre, "partial_create_checkin", () => [draft.valid ? "collect" : "correct_dates",
        undefined, null, draft.valid ? "checkOut" : undefined]);
      await persistCreateDraftSnapshot(pre, draft.sanitizedSlots);
      return {
        finalText: draft.valid ? buildAskMissingDate(pre.lang, "checkOut", "create") : draft.message,
        nextCategory: "reservation",
        nextSlots: { ...draft.sanitizedSlots },
        needsSupervision,
        graphResult: null,
      };
    }
    const currentTurnReadyCreateFastSlots = mergeReservationSlots(
      pre.st?.reservationSlots,
      nextSlots,
      explicitTurnSlotsFast
    );
    const hasConfirmedReservationContextFast = Boolean(
      pre.st?.lastReservation?.reservationId ||
      pre.st?.activeReservationContext?.kind === "reservation"
    );
    const currentTurnReadyCreateFast =
      fastPathSubFlow === "create" &&
      explicitCreateIntentFast &&
      !hasConfirmedReservationContextFast &&
      isCreateStateReadyForQuote(currentTurnReadyCreateFastSlots as ReservationSlotsStrict);
    if (currentTurnReadyCreateFast) {
      const createDraftConsistency = validateCreateDraftConsistency(
        pre.lang,
        currentTurnReadyCreateFastSlots as ReservationSlotsStrict
      );
      if (!createDraftConsistency.valid) {
        labC05Decision(pre, "current_turn_create", () => ["correct_dates", undefined, null]);
        await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
        return {
          finalText: createDraftConsistency.message,
          nextCategory: "reservation",
          nextSlots: { ...createDraftConsistency.sanitizedSlots },
          needsSupervision,
          graphResult: null,
        };
      }
      const ciISO = createDraftConsistency.sanitizedSlots.checkIn;
      const coISO = createDraftConsistency.sanitizedSlots.checkOut;
      labC05Decision(pre, "current_turn_create", () => ["initialize_create_draft"]);
      let draftInitialization;
      try {
        const patch: Parameters<typeof initializeCreateDraftIfLatest>[3] = {
          reservationSlots: {
            ...(pre.st?.reservationSlots || {}),
            ...createDraftConsistency.sanitizedSlots,
            locale: pre.lang,
          },
          pendingAvailabilityVerification: null,
          selectedReservationTarget: null,
          modifyState: null,
          conversationFocus: buildConversationFocus("create"),
          activeReservationContext: buildDraftReservationContext("collecting"),
          activeFlow: "reservation",
          desiredAction: "create",
          salesStage: "qualify",
          lastCategory: "reservation",
          updatedBy: "ai",
        };
        labC05Log(pre, "state-request", "initializeCreateDraftIfLatest", () => ({
          patch: labC05State(patch),
          revision: pre.createDraftRevision,
        }));
        draftInitialization = await initializeCreateDraftIfLatest(
          pre.msg.hotelId,
          pre.conversationId,
          pre.createDraftRevision as CreateDraftRevision,
          patch
        );
      } catch (error) {
        console.warn(
          "[createDraftRevision] initialization failed; skipping availability:",
          (error as any)?.message || error
        );
      } finally {
        labC05StateResult(pre, "initializeCreateDraftIfLatest", draftInitialization);
      }
      if (!draftInitialization?.accepted) {
        return {
          finalText: buildConservativeCreatePersistenceReply(pre.lang),
          nextCategory: "reservation",
          nextSlots: { ...createDraftConsistency.sanitizedSlots },
          needsSupervision: true,
          graphResult: null,
        };
      }
      const readyCreateResult = await finalizeDeterministicCreateProposal({
        pre,
        availabilityPre,
        createDraftRevision: pre.createDraftRevision,
        slots: createDraftConsistency.sanitizedSlots,
        checkIn: ciISO!,
        checkOut: coISO!,
      });
      finalText = readyCreateResult.finalText;
      nextSlots = readyCreateResult.nextSlots;
      traceCreateWordDates("final_output_boundary", {
        force: isCreateWordDatesTraceCandidate(userTxtFast),
        sourceFunction: "bodyLLM.fastPath.currentTurnReadyCreate",
        finalText,
        nextSlots,
        currSlots: pre.currSlots,
        stateForPlaybookDraft: pre.stateForPlaybook?.draft,
        nextCategory: "reservation",
      });
      return {
        finalText,
        nextCategory: "reservation",
        nextSlots,
        needsSupervision: needsSupervision || readyCreateResult.needsHandoff,
        graphResult: null,
      };
    }
    const explicitCheckOutFast =
      fastTemporalSideIntent === "checkOut" ||
      Boolean(explicitTurnSlotsFast.checkOut && !explicitTurnSlotsFast.checkIn);
    const contextualMissingSideFast = resolveModifyDatesContextualMissingSide(pre, nextSlots);
    const inquiryKnownFastSlots = mergeReservationSlots(pre.st?.reservationSlots, nextSlots);
    const createContextualMissingSideFastBase = resolveCreateDatesContextualMissingSide(pre, nextSlots);
    const createContextualMissingSideFast =
      createContextualMissingSideFastBase ||
      (
        fastPathSubFlow === "create" && explicitCreateIntentFast
          ? !inquiryKnownFastSlots.checkIn
            ? "checkIn"
            : !inquiryKnownFastSlots.checkOut
              ? "checkOut"
              : undefined
          : undefined
      );
    const inquiryMissingSideFast = availabilityInquiryPolicyFast
      ? getNextAvailabilityInquiryMissingField(inquiryKnownFastSlots)
      : null;
    const createCheckOutRepairContextFast =
      fastPathSubFlow === "create" &&
      explicitCheckOutFast &&
      Boolean(pre.st?.reservationSlots?.checkIn || nextSlots.checkIn) &&
      !Boolean(pre.st?.reservationSlots?.checkOut);
    const reservationContextualMissingSideFastRaw =
      contextualMissingSideFast ||
      (createCheckOutRepairContextFast ? "checkOut" : undefined) ||
      createContextualMissingSideFast ||
      (inquiryMissingSideFast === "checkIn" || inquiryMissingSideFast === "checkOut" ? inquiryMissingSideFast : undefined);
    const createCheckInRepairContextFast =
      fastPathSubFlow === "create" &&
      !explicitCheckOutFast &&
      drFast.checkIn &&
      !drFast.checkOut &&
      !pre.st?.reservationSlots?.checkIn;
    const reservationContextualMissingSideFast =
      createCheckInRepairContextFast
        ? "checkIn"
        : reservationContextualMissingSideFastRaw;
    const singleFastISO = drFast.checkIn || drFast.checkOut;
    const hasOneDateOnly = Boolean(singleFastISO) && !(drFast.checkIn && drFast.checkOut);
    const hasContext =
      !isEventLikeMessage &&
      (
        pre.inModifyMode ||
        pre.st?.salesStage === "close" ||
        !!pre.st?.reservationSlots ||
        (fastPathSubFlow === "create" && explicitCreateIntentFast)
      );
    const hasCompleteModifyDatesFast =
      activeModifyFieldFast === "dates" &&
      Boolean((pre.st?.reservationSlots?.checkIn || nextSlots.checkIn) && (pre.st?.reservationSlots?.checkOut || nextSlots.checkOut));
    const shouldDeferSingleDateFastPath =
      fastPathSubFlow === "modify" &&
      hasCompleteModifyDatesFast &&
      !contextualMissingSideFast &&
      !fastTemporalSideIntent;
    // Let the normal Create corridor handle both explicit dates before any single-date repair.
    const hasExplicitCreateRangeFast =
      fastPathSubFlow === "create" &&
      explicitCreateIntentFast &&
      Boolean(explicitTurnSlotsFast.checkIn && explicitTurnSlotsFast.checkOut);
    // A checkout attributed at ingress belongs to the existing Create corridor.
    const hasContextualCreateCheckout =
      hasOneDateOnly &&
      fastPathSubFlow === "create" &&
      !modifyContextActiveFast &&
      !explicitCreateIntentFast &&
      !availabilityInquiryPolicyFast &&
      !pendingCreateProposalFast &&
      explicitTurnSlotsFast.checkIn &&
      !explicitTurnSlotsFast.checkOut &&
      (draftContextFast
        ? collectingCreateDraftFast
        : pre.st?.conversationStage === "reservation_collecting" &&
          getConversationFocus(pre.st)?.subFlow === "create") &&
      pre.prevSlotsStrict.checkIn &&
      !pre.prevSlotsStrict.checkOut &&
      nextSlots.checkIn === pre.prevSlotsStrict.checkIn &&
      nextSlots.checkOut &&
      nextSlots.checkOut === attributeSingleWordDateToPendingCreateCheckout(
        explicitTurnSlotsFast, userTxtFast, pre.prevSlotsStrict, pre.st, pre.prevCategory
      ).checkOut;
    if (
      hasOneDateOnly && hasContext && !shouldDeferSingleDateFastPath &&
      !hasExplicitCreateRangeFast && !hasContextualCreateCheckout
    ) {
      if (singleFastISO && reservationContextualMissingSideFast) {
        const createSingleDateSideFast =
          fastPathSubFlow === "create" && explicitCheckOutFast
            ? "checkOut"
            : reservationContextualMissingSideFast;
        const contextualFastDates = createSingleDateSideFast === "checkIn"
          ? { checkIn: singleFastISO }
          : { checkOut: singleFastISO };
        const fastPathSlots = mergeReservationSlots(pre.st?.reservationSlots, nextSlots, explicitTurnSlotsFast, contextualFastDates);
        const normalizedFastPathSlots = { ...fastPathSlots } as ReservationSlotsStrict;
        if (
          fastPathSubFlow === "create" &&
          createSingleDateSideFast === "checkOut" &&
          explicitCheckOutFast
        ) {
          const explicitCheckOutSlots = mergeReservationSlots(pre.currSlots, normalizedFastPathSlots);
          Object.assign(normalizedFastPathSlots, explicitCheckOutSlots);
          normalizedFastPathSlots.checkOut = singleFastISO;
          if (!normalizedFastPathSlots.numGuests) {
            const explicitGuestCount = extractGuests(userTxtFast);
            if (explicitGuestCount) normalizedFastPathSlots.numGuests = explicitGuestCount;
          }
        }
        if (
          fastPathSubFlow === "create" &&
          createSingleDateSideFast === "checkIn" &&
          drFast.checkIn &&
          !drFast.checkOut &&
          normalizedFastPathSlots.checkIn &&
          normalizedFastPathSlots.checkOut
        ) {
          const inheritedCheckOutCoherence = assessReservationDateCoherence(
            normalizedFastPathSlots.checkIn,
            normalizedFastPathSlots.checkOut
          );
          if (inheritedCheckOutCoherence && !inheritedCheckOutCoherence.ok) {
            delete normalizedFastPathSlots.checkOut;
          }
        }
        const ciISO = normalizedFastPathSlots.checkIn;
        const coISO = normalizedFastPathSlots.checkOut;
        if (
          fastPathSubFlow === "create" &&
          createSingleDateSideFast === "checkOut" &&
          Boolean(pre.st?.reservationSlots?.checkIn) &&
          ciISO &&
          coISO
        ) {
          const checkOutCoherence = assessReservationDateCoherence(ciISO, coISO);
          if (isPastReservationDateISO(coISO) || (checkOutCoherence && !checkOutCoherence.ok)) {
            const sanitizedCreateSlots = mergeReservationSlots(
              pre.st?.reservationSlots,
              normalizedFastPathSlots,
              explicitTurnSlotsFast
            );
            if (!sanitizedCreateSlots.numGuests) {
              const explicitGuestCount = extractGuests(userTxtFast);
              if (explicitGuestCount) sanitizedCreateSlots.numGuests = explicitGuestCount;
            }
            delete sanitizedCreateSlots.checkOut;
            nextSlots = { ...sanitizedCreateSlots } as ReservationSlotsStrict;
            labC05Decision(pre, "fast_create_checkout_guard", () => ["correct_dates"]);
            await persistCreateDraftSnapshot(pre, sanitizedCreateSlots);
            return {
              finalText: buildInvalidCreateCheckOutReply(pre.lang),
              nextCategory: "reservation",
              nextSlots,
              needsSupervision,
              graphResult: null,
            };
          }
        }
        nextSlots = { ...normalizedFastPathSlots } as ReservationSlotsStrict;
        if (availabilityInquiryPolicyFast) {
          const inquiryMissingField = getNextAvailabilityInquiryMissingField(normalizedFastPathSlots);
          labC05Decision(pre, "fast_inquiry", () => [inquiryMissingField ? "collect" : "check_availability", undefined, null, inquiryMissingField]);
          await persistAvailabilityInquiry(pre, normalizedFastPathSlots);
          if (inquiryMissingField) {
            emitRoutingDecision(pre.msg, {
              decision_layer: "bodyLLM",
              route_source: "availability_inquiry_policy",
              route_match: "availability_collecting",
              early_return: true,
              used_llm_classifier: false,
              classifier_source: "heuristic",
              final_category: "availability_inquiry",
              final_prompt_key: null,
            });
            return {
              finalText: buildAvailabilityInquiryPrompt(pre.lang, inquiryMissingField),
              nextCategory: "availability_inquiry",
              nextSlots,
              needsSupervision,
              graphResult: null,
            };
          }
          if (ciISO && coISO) {
            labC05DomainRequest(pre, "fast_inquiry", fastPathSlots, ciISO, coISO, "inquiry");
            let availabilityResult;
            try {
              availabilityResult = await runAvailabilityCheck(availabilityPre, fastPathSlots, ciISO, coISO, {
                mode: "inquiry",
                persistConvState: false,
              });
            } finally {
              labC05DomainResult(pre, "fast_inquiry", availabilityResult);
            }
            finalText = applyConversationalProposalVocative(availabilityResult.finalText, pre.lang, availabilityPre.guest);
            if (!availabilityResult.needsHandoff) {
              finalText = `${finalText}\n\n${buildAvailabilityInquiryFollowup(pre.lang)}`.trim();
            }
            nextSlots = availabilityResult.nextSlots as ReservationSlotsStrict;
            await persistAvailabilityInquiry(pre, nextSlots);
            emitRoutingDecision(pre.msg, {
              decision_layer: "bodyLLM",
              route_source: "availability_inquiry_policy",
              route_match: "availability_ready",
              early_return: true,
              used_llm_classifier: false,
              classifier_source: "heuristic",
              final_category: "availability_inquiry",
              final_prompt_key: null,
            });
            return {
              finalText,
              nextCategory: "availability_inquiry",
              nextSlots,
              needsSupervision: needsSupervision || availabilityResult.needsHandoff,
              graphResult: null,
            };
          }
        }
        if (fastPathSubFlow === "create") {
          const hasConfirmedBookingContextFast = Boolean(
            pre.st?.lastReservation?.reservationId || pre.st?.salesStage === "close"
          );
          const canAutoQuoteCreateFast =
            !hasConfirmedBookingContextFast &&
            isCreateContextActive(pre);
          const createDraftConsistency = validateCreateDraftConsistency(pre.lang, normalizedFastPathSlots);
          if (!createDraftConsistency.valid) {
            labC05Decision(pre, "fast_create", () => ["correct_dates", undefined, null]);
            await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
            return {
              finalText: createDraftConsistency.message,
              nextCategory: "reservation",
              nextSlots: { ...createDraftConsistency.sanitizedSlots },
              needsSupervision,
              graphResult: null,
            };
          }
          const missingField = getNextCreateFlowMissingField(normalizedFastPathSlots);
          labC05Decision(pre, "fast_create", () => [missingField ? "collect" : "continue_create", undefined, null, missingField]);
          await persistCreateDraft(pre, normalizedFastPathSlots);
          if (missingField) {
            return {
              finalText: buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, normalizedFastPathSlots),
              nextCategory: "reservation",
              nextSlots,
              needsSupervision,
              graphResult: null,
            };
          }
          if (canAutoQuoteCreateFast && isCreateStateReadyForQuote(normalizedFastPathSlots) && ciISO && coISO) {
            const readyCreateResult = await finalizeDeterministicCreateProposal({
              pre,
              availabilityPre,
              slots: normalizedFastPathSlots,
              checkIn: ciISO,
              checkOut: coISO,
            });
            finalText = readyCreateResult.finalText;
            nextSlots = readyCreateResult.nextSlots;
            return {
              finalText,
              nextCategory: "reservation",
              nextSlots,
              needsSupervision: needsSupervision || readyCreateResult.needsHandoff,
              graphResult: null,
            };
          }
        }
        if (ciISO && coISO) {
          if (fastPathSubFlow === "modify") {
            const previewTarget = resolveCurrentModifyPreviewTarget(pre);
            if (previewTarget?.reservationId) {
              const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, fastPathSlots);
              return {
                finalText: previewResult.finalText,
                nextCategory: "modify_reservation",
                nextSlots: previewResult.nextSlots,
                needsSupervision: needsSupervision || previewResult.needsHandoff,
                graphResult: null,
              };
            }
          }
          const ciTxt = isoToDDMMYYYY(ciISO) || ciISO;
          const coTxt = isoToDDMMYYYY(coISO) || coISO;
          finalText = pre.lang === 'es'
            ? `Anoté nuevas fechas: ${ciTxt} → ${coTxt}. ¿Deseás que verifique disponibilidad y posibles diferencias?`
            : pre.lang === 'pt'
              ? `Anotei as novas datas: ${ciTxt} → ${coTxt}. Deseja que eu verifique a disponibilidade e possíveis diferenças?`
              : `Noted the new dates: ${ciTxt} → ${coTxt}. Do you want me to check availability and any differences?`;
          if (fastPathSubFlow === "modify") {
            await updateConversationState(pre.msg.hotelId, pre.conversationId, {
              reservationSlots: {
                ...(pre.st?.reservationSlots || {}),
                ...fastPathSlots,
                locale: pre.lang,
              },
              modifyState: buildModifyState("dates"),
              conversationFocus: buildConversationFocus("modify"),
              activeFlow: "modify_reservation",
              desiredAction: "modify",
              lastCategory: "modify_reservation",
              updatedBy: "ai",
            } as any);
          }
          return {
            finalText,
            nextCategory: fastPathSubFlow === "modify" ? "modify_reservation" : "reservation",
            nextSlots,
            needsSupervision,
            graphResult: null,
          };
        }
      }
      if (singleFastISO && fastPathSubFlow === "modify" && fastTemporalSideIntent) {
        const partialModifySlots = buildModifyPartialDateSlots(
          {
            ...(pre.st?.reservationSlots || {}),
            ...(nextSlots || {}),
            locale: pre.lang,
          } as ReservationSlotsStrict,
          drFast,
          fastTemporalSideIntent
        );
        nextSlots = { ...partialModifySlots } as ReservationSlotsStrict;
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            ...partialModifySlots,
            locale: pre.lang,
          },
          modifyState: buildModifyState("dates"),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        finalText = buildAskMissingDate(
          pre.lang,
          fastTemporalSideIntent === "checkIn" ? "checkOut" : "checkIn"
        );
        return {
          finalText,
          nextCategory: "modify_reservation",
          nextSlots,
          needsSupervision,
          graphResult: null,
        };
      }
      const isConfirmedBooking = pre.st?.salesStage === "close";
      if (
        fastPathSubFlow === "create" &&
        drFast.checkIn &&
        !explicitCheckOutFast &&
        !isConfirmedBooking &&
        isPastReservationCheckInISO(drFast.checkIn)
      ) {
        const sanitizedCreateSlots = mergeReservationSlots(
          pre.st?.reservationSlots,
          nextSlots,
          explicitTurnSlotsFast
        );
        delete sanitizedCreateSlots.checkOut;
        if (
          sanitizedCreateSlots.checkIn &&
          isPastReservationCheckInISO(sanitizedCreateSlots.checkIn)
        ) {
          delete sanitizedCreateSlots.checkIn;
        }
        nextSlots = { ...sanitizedCreateSlots } as ReservationSlotsStrict;
        labC05Decision(pre, "fast_create_past_checkin", () => ["correct_dates"]);
        await persistCreateDraftSnapshot(pre, sanitizedCreateSlots);
        finalText = buildPastReservationCheckInPrompt(pre.lang, drFast.checkIn);
        return {
          finalText,
          nextCategory: "reservation",
          nextSlots,
          needsSupervision,
          graphResult: null,
        };
      }
      if (drFast.checkIn && !explicitCheckOutFast && !isConfirmedBooking && isPastReservationCheckInISO(drFast.checkIn)) {
        finalText = buildPastReservationCheckInPrompt(pre.lang, drFast.checkIn);
        const { checkIn: _dropInvalidCheckIn, ...restNextSlots } = nextSlots;
        nextSlots = restNextSlots as ReservationSlotsStrict;
        return { finalText, nextCategory: modifyContextActiveFast ? "modify_reservation" : (pre.prevCategory ?? null), nextSlots, needsSupervision, graphResult: null };
      }
      // Si existe una fecha única previa en el historial del usuario (excluyendo el mensaje actual), emparejar y confirmar rango
      const hist = [...pre.lcHistory];
      const last = hist.at(-1);
      if (last instanceof HumanMessage) {
        const lastTxt = String((last as any).content || "");
        if (lastTxt.trim() === userTxtFast.trim()) hist.pop();
      }
      const prevSingle = getLastUserDatesFromHistory(hist);
      const prevISO = prevSingle.checkIn || prevSingle.checkOut;
      const currISO = drFast.checkIn || drFast.checkOut;
      if (prevISO && currISO) {
        const a = new Date(prevISO);
        const b = new Date(currISO);
        const ciISO = a <= b ? prevISO : currISO;
        const coISO = a <= b ? currISO : prevISO;
        const fastPathTurnSlots = toStrictSlots(extractSlotsFromText(userTxtFast, pre.lang));
        const fastPathSlots = mergeReservationSlots(pre.st?.reservationSlots, nextSlots, fastPathTurnSlots, {
          checkIn: ciISO,
          checkOut: coISO,
        });
        nextSlots = { ...fastPathSlots } as ReservationSlotsStrict;
        if (fastPathSubFlow === "create") {
          const hasConfirmedBookingContextFast = Boolean(
            pre.st?.lastReservation?.reservationId || pre.st?.salesStage === "close"
          );
          const canAutoQuoteCreateFast =
            !hasConfirmedBookingContextFast &&
            isCreateContextActive(pre);
          const createDraftConsistency = validateCreateDraftConsistency(pre.lang, fastPathSlots);
          if (!createDraftConsistency.valid) {
            labC05Decision(pre, "fast_create_history_dates", () => ["correct_dates"]);
            await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
            return {
              finalText: createDraftConsistency.message,
              nextCategory: "reservation",
              nextSlots: { ...createDraftConsistency.sanitizedSlots },
              needsSupervision,
              graphResult: null,
            };
          }
          const missingField = getNextCreateFlowMissingField(fastPathSlots);
          if (missingField) {
            labC05Decision(pre, "fast_create_history_dates", () => ["collect", undefined, null, missingField]);
            await persistCreateDraft(pre, fastPathSlots);
            return {
              finalText: buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, fastPathSlots),
              nextCategory: "reservation",
              nextSlots,
              needsSupervision,
              graphResult: null,
            };
          }
          if (canAutoQuoteCreateFast) {
            labC05Decision(pre, "fast_create_history_dates", () => ["check_availability"]);
            const readyCreateResult = await finalizeDeterministicCreateProposal({
              pre,
              availabilityPre,
              slots: fastPathSlots,
              checkIn: ciISO,
              checkOut: coISO,
            });
            finalText = readyCreateResult.finalText;
            nextSlots = readyCreateResult.nextSlots;
            return {
              finalText,
              nextCategory: "reservation",
              nextSlots,
              needsSupervision: needsSupervision || readyCreateResult.needsHandoff,
              graphResult: null,
            };
          }
        }
        if (fastPathSubFlow === "modify") {
          const previewTarget = resolveCurrentModifyPreviewTarget(pre);
          if (previewTarget?.reservationId) {
            const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, fastPathSlots);
            return {
              finalText: previewResult.finalText,
              nextCategory: "modify_reservation",
              nextSlots: previewResult.nextSlots,
              needsSupervision: needsSupervision || previewResult.needsHandoff,
              graphResult: null,
            };
          }
        }
        const ciTxt = isoToDDMMYYYY(ciISO) || ciISO;
        const coTxt = isoToDDMMYYYY(coISO) || coISO;
        finalText = pre.lang === 'es'
          ? `Anoté nuevas fechas: ${ciTxt} → ${coTxt}. ¿Deseás que verifique disponibilidad y posibles diferencias?`
          : pre.lang === 'pt'
            ? `Anotei as novas datas: ${ciTxt} → ${coTxt}. Deseja que eu verifique a disponibilidade e possíveis diferenças?`
            : `Noted the new dates: ${ciTxt} → ${coTxt}. Do you want me to check availability and any differences?`;
        if (fastPathSubFlow === "modify") {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            modifyState: buildModifyState("dates"),
            conversationFocus: buildConversationFocus("modify"),
            activeFlow: "modify_reservation",
            desiredAction: "modify",
            lastCategory: "modify_reservation",
            updatedBy: "ai",
          } as any);
        }
        return {
          finalText,
          nextCategory: fastPathSubFlow === "modify" ? "modify_reservation" : "reservation",
          nextSlots,
          needsSupervision,
          graphResult: null,
        };
      }
      // No hay fecha previa: pedir la faltante
      const missingSide = drFast.checkIn ? "checkOut" : "checkIn";
      finalText = buildAskMissingDate(pre.lang, missingSide as any);
      if (modifyContextActiveFast) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            ...(pre.st?.reservationSlots || {}),
            ...(nextSlots || {}),
            ...buildModifyPartialDateSlots(
              {
                ...(pre.st?.reservationSlots || {}),
                ...(nextSlots || {}),
                locale: pre.lang,
              } as ReservationSlotsStrict,
              drFast,
              fastTemporalSideIntent
            ),
            locale: pre.lang,
          },
          modifyState: buildModifyState("dates"),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
      }
      return { finalText, nextCategory: modifyContextActiveFast ? "modify_reservation" : (pre.prevCategory ?? null), nextSlots, needsSupervision, graphResult: null };
    }
  } catch { /* noop fast-path */ }
  try {
    const queuedPendingFields = normalizeModifyFieldQueue(pre.st?.modifyState?.pendingFields || []);
    const activeQueuedModifyField = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
    if (
      queuedPendingFields.length > 0 &&
      activeQueuedModifyField &&
      (
        pre.inModifyMode ||
        pre.prevCategory === "modify_reservation" ||
        pre.st?.activeFlow === "modify_reservation" ||
        pre.st?.desiredAction === "modify"
      )
    ) {
      const queuedUserText = String(pre.msg.content || "");
      const queuedTurnSlots = toStrictSlots(extractSlotsFromText(queuedUserText, pre.lang));
      const queuedDateRange = extractRawOrderedDateRange(queuedUserText);
      const queuedFields = normalizeModifyFieldQueue([activeQueuedModifyField, ...queuedPendingFields]);
      const queuedFieldHasTurnValue = (field: ModifyField) =>
        (field === "roomType" && Boolean(queuedTurnSlots.roomType)) ||
        (field === "guests" && Boolean(queuedTurnSlots.numGuests)) ||
        (field === "dates" && Boolean(queuedDateRange?.checkIn && queuedDateRange?.checkOut));
      const satisfiedQueuedFields = queuedFields.filter(queuedFieldHasTurnValue);
      if (satisfiedQueuedFields.length > 0) {
        const mergedQueuedSlots = mergeReservationSlots(pre.st?.reservationSlots, queuedTurnSlots, queuedDateRange);
        const remainingQueuedFields = queuedFields.filter((field) => !satisfiedQueuedFields.includes(field));
        const nextQueuedModifyState = buildModifyState(remainingQueuedFields[0], remainingQueuedFields.slice(1));
        if (nextQueuedModifyState) {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: {
              ...(pre.st?.reservationSlots || {}),
              ...mergedQueuedSlots,
              locale: pre.lang,
            },
            modifyState: nextQueuedModifyState,
            conversationFocus: buildConversationFocus("modify"),
            activeFlow: "modify_reservation",
            desiredAction: "modify",
            lastCategory: "modify_reservation",
            updatedBy: "ai",
          } as any);
          return {
            finalText: buildModifyFieldPrompt(pre.lang, nextQueuedModifyState.activeField),
            nextCategory: "modify_reservation",
            nextSlots: mergedQueuedSlots,
            needsSupervision,
            graphResult: null,
          };
        }
        const previewTarget = resolveCurrentModifyPreviewTarget(pre);
        if (!previewTarget?.reservationId) {
          return {
            finalText: buildModifyInactiveTargetReply(pre.lang),
            nextCategory: "modify_reservation",
            nextSlots: mergedQueuedSlots,
            needsSupervision,
            graphResult: null,
          };
        }
        const snapshot = buildModifyCandidateSnapshot(pre, previewTarget, queuedTurnSlots, queuedDateRange);
        const snapshotValidation = validateModifySnapshot(pre.lang, snapshot);
        if (!snapshotValidation.ok) {
          if (snapshotValidation.nextField) {
            await persistModifyExecutionContext(pre, previewTarget.reservationId, {
              reservationSlots: snapshot,
              modifyState: buildModifyState(snapshotValidation.nextField),
            });
          }
          return {
            finalText: snapshotValidation.message,
            nextCategory: "modify_reservation",
            nextSlots: snapshot,
            needsSupervision,
            graphResult: null,
          };
        }
        if (queuedFields.includes("dates")) {
          const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, snapshot);
          return {
            finalText: previewResult.finalText,
            nextCategory: "modify_reservation",
            nextSlots: previewResult.nextSlots,
            needsSupervision: needsSupervision || previewResult.needsHandoff,
            graphResult: null,
          };
        }
        return {
          finalText: await persistModifyPreviewContext(pre, previewTarget, snapshot),
          nextCategory: "modify_reservation",
          nextSlots: snapshot,
          needsSupervision,
          graphResult: null,
        };
      }
    }
  } catch { /* noop queued modify continuity */ }
  // Fast-path 2: contexto de reserva confirmada o intención genérica de modificar → mostrar menú sin invocar grafo
  try {
    const userTxt = String(pre.msg.content || "");
    const explicitModifyExitFast =
      isExplicitModifyExitTurn(userTxt) &&
      (pre.inModifyMode ||
        pre.st?.desiredAction === "modify" ||
        pre.st?.activeFlow === "modify_reservation" ||
        pre.prevCategory === "modify_reservation" ||
        getConversationFocus(pre.st)?.subFlow === "modify");
    if (explicitModifyExitFast) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        modifyState: null,
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        selectedReservationTarget: null,
        activeReservationContext: null,
        updatedBy: "ai",
      } as any);
      finalText = pre.lang === "es"
        ? "De acuerdo, salgo de la modificación. Si querés, podemos revisar otra consulta."
        : pre.lang === "pt"
          ? "Certo, saio da alteração. Se quiser, podemos revisar outra consulta."
          : "Understood. I am leaving the modification flow. If you want, we can review something else.";
      return { finalText, nextCategory: "retrieval_based", nextSlots, needsSupervision, graphResult: null };
    }
    const tLower = userTxt.toLowerCase();
    const hasAnaphoraReferenceFast = /\besa\b|\bla misma\b|\bel mismo\b/.test(normalizeReferenceText(userTxt));
    const explicitReservationCodeFast = parseReservationCode(userTxt) || extractReservationCodeLikeToken(userTxt);
    const resolutionFast = resolveReservationReference(pre.st, userTxt);
    if (labTurn) labTurn.lastResolution = resolutionFast;
    const ordinalReservationTargetFast = resolveExplicitOrdinalReservationTarget(pre.st, userTxt);
    const actionableReservationCountFast = buildActionableReservationCandidates(pre.st).length;
    const hasExplicitModifyTargetFast = Boolean(explicitReservationCodeFast || ordinalReservationTargetFast);
    const hasConfirmed = hasCanonicalConfirmedReservationContext(pre.st);
    const dominantDraftContext = hasDominantDraftProposalContext(pre.st);
    const isModifyFollowupContext = pre.prevCategory === "modify_reservation" || pre.prevCategory === "modify";
    const normalizedUserTxtFast = normalizeReferenceText(userTxt);
    const normalizedReservationIntentFast = normalizeReservationIntent(userTxt);
    const mentionsReservation = /(reserva|booking)/i.test(tLower);
    const looksGreeting = /^(hola|buenas|hello|hi|hey|ol[aá]|oi)\b/i.test(tLower) || /creo que tengo una reserva|tengo una reserva|i think i have a booking|acho que tenho uma reserva/i.test(tLower);
    const hasLooseModifyVerbFast = /\b(cambiame|modificame|cambiar|modificar|change|modify|update|alterar)\b/i.test(normalizedUserTxtFast);
    const wantsConfirmedHolderChangeFast = hasHolderCorrectionIntent(userTxt);
    const isModifyInquiryFast =
      normalizedReservationIntentFast.kind === "other" &&
      hasLooseModifyVerbFast;
    const genericModify =
      !isModifyInquiryFast &&
      (
        wantsGenericModify(userTxt, pre.lang) ||
        hasLooseModifyVerbFast
      );
    const softModifyFollowup = hasConfirmed && isModifyFollowupContext && mentionsReservation && looksGreeting;
    // Evitar menú genérico si el usuario mencionó explícitamente check-in/check-out o fechas
    const userDatesFast = await extractSupportedTemporalDateRange(userTxt, pre.lang);
    const sideIntentFast = detectModifyTemporalSideIntent(userTxt, userDatesFast);
    const hasAnyDateTokenFast = /\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?/.test(userTxt);
    const mentionsDatesFast = /(fecha|fechas|date|dates|data|datas|check\s*-?in|check\s*-?out|ingres(?:o|ar|amos)|inreso|entrada|llegada|arribo|salida|egreso|retirada|partida|sa[ií]da|departure|arrival)/i.test(tLower);
    const isDateTopicFast = Boolean(sideIntentFast || userDatesFast.checkIn || userDatesFast.checkOut || hasAnyDateTokenFast || mentionsDatesFast);
    const inlineModifyTurnSlotsFast = extractSlotsFromText(userTxt, pre.lang);
    const inlineModifyDateRangeFast = extractRawOrderedDateRange(userTxt);
    const mentionsRoomFieldFast = /\b(habitacion|habitación|tipo de habitacion|tipo de habitación|room type|room|quarto|tipo de quarto)\b/i.test(normalizedUserTxtFast);
    const mentionsGuestsFieldFast = /\b(cantidad de huespedes|cantidad de huéspedes|huespedes|huéspedes|personas|guests|pessoas)\b/i.test(normalizedUserTxtFast);
    const hasImmediateModifyPayloadFast = Boolean(
      inlineModifyTurnSlotsFast.roomType ||
      inlineModifyTurnSlotsFast.numGuests ||
      (inlineModifyDateRangeFast?.checkIn && inlineModifyDateRangeFast?.checkOut)
    );
    const isExplicitFieldChangeFast =
      RE_CHANGE_DATES.test(userTxt) || RE_CHANGE_DATES.test(normalizedUserTxtFast) ||
      RE_CHANGE_ROOM.test(userTxt) || RE_CHANGE_ROOM.test(normalizedUserTxtFast) ||
      RE_CHANGE_GUESTS.test(userTxt) || RE_CHANGE_GUESTS.test(normalizedUserTxtFast);
    const hasInlineModifyFieldSignalFast =
      isExplicitFieldChangeFast ||
      hasImmediateModifyPayloadFast ||
      (genericModify && (mentionsRoomFieldFast || mentionsGuestsFieldFast || isDateTopicFast));
    if (genericModify && (resolutionFast.status === "ambiguous" || resolutionFast.status === "out_of_range")) {
      labC05Decision(pre, "fast_reference_guard", () => ["clarify_reservation_reference", resolutionFast, null]);
      finalText = buildReservationReferenceGuardReply(pre.lang, resolutionFast);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult: null };
    }
    const resolvedFastReservationTargetCandidate =
      resolutionFast.status === "resolved" && resolutionFast.target.kind === "reservation"
        ? resolutionFast.target
        : ordinalReservationTargetFast ||
          (explicitReservationCodeFast
            ? getReservationReferenceTargetById(pre.st, explicitReservationCodeFast)
            : null) ||
          (!dominantDraftContext
            ? resolveSingleActionableReservationTarget(pre.st) || resolveSingleKnownReservationTarget(pre.st)
            : null);
    const fastActionability = resolvedFastReservationTargetCandidate
      ? await resolveActionableModifyTarget(pre, resolvedFastReservationTargetCandidate)
      : null;
    if (
      resolvedFastReservationTargetCandidate?.reservationId &&
      fastActionability &&
      !fastActionability.ok &&
      (genericModify || softModifyFollowup || wantsConfirmedHolderChangeFast)
    ) {
      await clearInvalidModifyExecutionContext(pre, resolvedFastReservationTargetCandidate.reservationId);
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        selectedReservationTarget: buildSelectedReservationTargetFromReference(
          resolvedFastReservationTargetCandidate.reservationId,
          explicitReservationCodeFast ? "explicit_id" : ordinalReservationTargetFast ? "ordinal" : hasAnaphoraReferenceFast ? "anaphora" : "active_focus",
          explicitReservationCodeFast || ordinalReservationTargetFast ? "strong" : "weak"
        ),
        modifyState: null,
        updatedBy: "ai",
      } as any);
      return {
        finalText: buildModifyActionabilityFailureReply(pre.lang, fastActionability),
        nextCategory: "modify_reservation",
        nextSlots,
        needsSupervision,
        graphResult: null,
      };
    }
    const resolvedFastReservationTarget = fastActionability?.ok
      ? fastActionability.target
      : null;
    if (
      wantsConfirmedHolderChangeFast &&
      resolvedFastReservationTarget?.reservationId &&
      !dominantDraftContext
    ) {
      const holderGuardSlots = {
        ...(pre.st?.reservationSlots || {}),
        guestName: resolvedFastReservationTarget.guestName,
        roomType: resolvedFastReservationTarget.roomType,
        numGuests: resolvedFastReservationTarget.numGuests,
        checkIn: resolvedFastReservationTarget.checkIn,
        checkOut: resolvedFastReservationTarget.checkOut,
        locale: pre.lang,
      } as ReservationSlotsStrict;
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: holderGuardSlots,
        activeReservationContext: buildFocusedReservationContext(resolvedFastReservationTarget.reservationId, "confirmed"),
        selectedReservationTarget: buildSelectedReservationTargetFromReference(
          resolvedFastReservationTarget.reservationId,
          explicitReservationCodeFast ? "explicit_id" : ordinalReservationTargetFast ? "ordinal" : hasAnaphoraReferenceFast ? "anaphora" : "active_focus",
          explicitReservationCodeFast || ordinalReservationTargetFast ? "strong" : "weak"
        ),
        modifyState: null,
        updatedBy: "ai",
      } as any);
      finalText = buildConfirmedHolderChangeNotSupportedReply(pre.lang);
      return { finalText, nextCategory: "modify_reservation", nextSlots: holderGuardSlots, needsSupervision, graphResult: null };
    }
    if (
      dominantDraftContext &&
      genericModify &&
      !hasExplicitModifyTargetFast &&
      !hasImmediateModifyPayloadFast &&
      !isDateTopicFast
    ) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        selectedReservationTarget: null,
        modifyState: null,
        conversationFocus: buildConversationFocus("create"),
        activeReservationContext: buildDraftReservationContext(pre.st?.lastProposal || pre.st?.salesStage === "quote" ? "quoted" : "collecting"),
        activeFlow: "reservation",
        desiredAction: "create",
        lastCategory: "reservation",
        updatedBy: "ai",
      } as any);
      finalText = hasDraftHolderCorrectionIntent(userTxt)
        ? buildAskDraftHolderName(pre.lang)
        : pre.lang === "es"
          ? "Perfecto, trabajamos sobre la nueva reserva en curso. ¿Qué querés cambiar?"
          : pre.lang === "pt"
            ? "Perfeito, trabalhamos sobre a nova reserva em andamento. O que você quer mudar?"
            : "Perfect, we will work on the new booking draft. What would you like to change?";
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult: null };
    }
    if (
      genericModify &&
      resolvedFastReservationTarget?.reservationId &&
      hasExplicitModifyTargetFast &&
      hasImmediateModifyPayloadFast &&
      !normalizeModifyFieldQueue(pre.st?.modifyState?.pendingFields || []).length
    ) {
      const snapshot: ReservationSlotsStrict = {
        guestName: resolvedFastReservationTarget.guestName || pre.st?.reservationSlots?.guestName,
        roomType: inlineModifyTurnSlotsFast.roomType || resolvedFastReservationTarget.roomType,
        numGuests: (inlineModifyTurnSlotsFast.numGuests || resolveAuthoritativeNumGuests(resolvedFastReservationTarget, pre.st?.reservationSlots?.numGuests)) as string | number | undefined,
        checkIn: inlineModifyDateRangeFast?.checkIn || resolvedFastReservationTarget.checkIn,
        checkOut: inlineModifyDateRangeFast?.checkOut || resolvedFastReservationTarget.checkOut,
        locale: pre.lang,
      };
      const fastInlineValidation = validateModifySnapshot(pre.lang, snapshot);
      if (!fastInlineValidation.ok) {
        if (fastInlineValidation.nextField) {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: snapshot,
            modifyState: buildModifyState(fastInlineValidation.nextField),
            conversationFocus: buildConversationFocus("modify"),
            activeFlow: "modify_reservation",
            desiredAction: "modify",
            lastCategory: "modify_reservation",
            updatedBy: "ai",
          } as any);
        }
        return {
          finalText: fastInlineValidation.message,
          nextCategory: "modify_reservation",
          nextSlots: snapshot,
          needsSupervision,
          graphResult,
        };
      }
      return {
        finalText: await persistModifyPreviewContext(pre, resolvedFastReservationTarget, snapshot),
        nextCategory: "modify_reservation",
        nextSlots: snapshot,
        needsSupervision,
        graphResult: null,
      };
    }
    if (
      genericModify &&
      resolvedFastReservationTarget?.reservationId &&
      hasExplicitModifyTargetFast &&
      !hasImmediateModifyPayloadFast &&
      (mentionsRoomFieldFast || mentionsGuestsFieldFast)
    ) {
      const requestedFieldsFast = normalizeModifyFieldQueue([
        mentionsRoomFieldFast ? "roomType" : null,
        mentionsGuestsFieldFast ? "guests" : null,
      ]);
      const activeFieldFast = requestedFieldsFast[0];
      if (activeFieldFast) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            ...(pre.st?.reservationSlots || {}),
            guestName: resolvedFastReservationTarget.guestName,
            roomType: resolvedFastReservationTarget.roomType,
            numGuests: resolvedFastReservationTarget.numGuests,
            checkIn: resolvedFastReservationTarget.checkIn,
            checkOut: resolvedFastReservationTarget.checkOut,
            locale: pre.lang,
          },
          activeReservationContext: buildFocusedReservationContext(resolvedFastReservationTarget.reservationId, "confirmed"),
          selectedReservationTarget: buildSelectedReservationTargetFromReference(
            resolvedFastReservationTarget.reservationId,
            explicitReservationCodeFast ? "explicit_id" : ordinalReservationTargetFast ? "ordinal" : hasAnaphoraReferenceFast ? "anaphora" : "active_focus",
            explicitReservationCodeFast || ordinalReservationTargetFast ? "strong" : "weak"
          ),
          modifyState: buildModifyState(activeFieldFast, requestedFieldsFast.slice(1)),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        return {
          finalText: buildModifyFieldPrompt(pre.lang, activeFieldFast),
          nextCategory: "modify_reservation",
          nextSlots,
          needsSupervision,
          graphResult: null,
        };
      }
    }
    if (
      genericModify &&
      resolvedFastReservationTarget?.reservationId &&
      !hasExplicitModifyTargetFast &&
      actionableReservationCountFast === 1 &&
      Boolean(inlineModifyTurnSlotsFast.roomType) &&
      !inlineModifyTurnSlotsFast.numGuests &&
      !(inlineModifyDateRangeFast?.checkIn && inlineModifyDateRangeFast?.checkOut)
    ) {
      const snapshot: ReservationSlotsStrict = {
        guestName: resolvedFastReservationTarget.guestName || pre.st?.reservationSlots?.guestName,
        roomType: inlineModifyTurnSlotsFast.roomType,
        numGuests: resolveAuthoritativeNumGuests(resolvedFastReservationTarget, pre.st?.reservationSlots?.numGuests) as string | number | undefined,
        checkIn: resolvedFastReservationTarget.checkIn || pre.st?.reservationSlots?.checkIn,
        checkOut: resolvedFastReservationTarget.checkOut || pre.st?.reservationSlots?.checkOut,
        locale: pre.lang,
      };
      await persistModifyExecutionContext(pre, resolvedFastReservationTarget.reservationId, {
        reservationSlots: snapshot,
        modifyState: null,
        updatedBy: "ai",
      } as any);
      return {
        finalText: pre.lang === "es"
          ? "Perfecto. Tomo ese nuevo tipo de habitación para la modificación. ¿Querés cambiar algo más?"
          : pre.lang === "pt"
            ? "Perfeito. Considero esse novo tipo de quarto na alteração. Quer mudar mais alguma coisa?"
            : "Got it. I will use that new room type for the change. Would you like to change anything else?",
        nextCategory: "modify_reservation",
        nextSlots: snapshot,
        needsSupervision,
        graphResult: null,
      };
    }
    const canOpenModifyMenu =
      !isDateTopicFast &&
      !hasInlineModifyFieldSignalFast &&
      !(genericModify && actionableReservationCountFast > 1 && resolutionFast.status !== "resolved") &&
      Boolean(resolvedFastReservationTarget) &&
      (softModifyFollowup || genericModify);
    if (canOpenModifyMenu) {
      const knownSlots = {
        ...(pre.st?.reservationSlots || {}),
        ...(nextSlots || {}),
        ...(resolvedFastReservationTarget
          ? {
            guestName: resolvedFastReservationTarget.guestName,
            roomType: resolvedFastReservationTarget.roomType,
            numGuests: resolvedFastReservationTarget.numGuests,
            checkIn: resolvedFastReservationTarget.checkIn,
            checkOut: resolvedFastReservationTarget.checkOut,
          }
          : {}),
      } as ReservationSlotsStrict;
      const modifyMenuPatch: Record<string, unknown> = {
        reservationSlots: { ...knownSlots, locale: pre.lang },
        modifyState: null,
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        updatedBy: "ai",
      };
      if (resolvedFastReservationTarget?.reservationId) {
        modifyMenuPatch.activeReservationContext = buildFocusedReservationContext(resolvedFastReservationTarget.reservationId, "confirmed");
        modifyMenuPatch.selectedReservationTarget = buildSelectedReservationTargetFromReference(
          resolvedFastReservationTarget.reservationId,
          explicitReservationCodeFast ? "explicit_id" : ordinalReservationTargetFast ? "ordinal" : hasAnaphoraReferenceFast ? "anaphora" : "active_focus",
          explicitReservationCodeFast || ordinalReservationTargetFast ? "strong" : "weak"
        );
      }
      await updateConversationState(pre.msg.hotelId, pre.conversationId, modifyMenuPatch as any);
      finalText = buildModifyOptionsMenu(pre.lang, knownSlots, resolvedFastReservationTarget?.reservationId);
      return { finalText, nextCategory: "modify_reservation", nextSlots: knownSlots, needsSupervision, graphResult: null };
    }
  } catch { /* noop */ }
  // === Follow-up manejo de reintento/envío email tras fallo anterior ===
  if (pre.prevCategory === 'send_email_copy') {
    const msgLower = String(pre.msg.content || '').toLowerCase();
    // 🔀 Nuevo: desvío a WhatsApp si el usuario pide reenviar allí
    const wantsWhatsApp = /whats?app|wa\b/i.test(msgLower);
    if (wantsWhatsApp) {
      // detectar número en el mismo mensaje (normalización unificada)
      const phoneMatchWA = pre.msg.content.match(/(\+?\d[\d\s\-().]{6,}\d)/);
      if (phoneMatchWA) {
        const rawExtract = phoneMatchWA[1];
        const norm = normalizeWA(rawExtract);
        if (norm.normalized) {
          try {
            const digitsOnly = norm.normalized.replace(/^\+/, '');
            const jid = `${digitsOnly}@s.whatsapp.net`;
            const { sendReservationCopyWA } = await import('@/lib/whatsapp/sendReservationCopyWA');
            const { isWhatsAppReady } = await import('@/lib/adapters/whatsappBaileysAdapter');
            const { publishSendReservationCopy } = await import('@/lib/whatsapp/dispatch');
            const summary = {
              guestName: pre.st?.reservationSlots?.guestName || pre.currSlots.guestName,
              roomType: pre.st?.reservationSlots?.roomType || pre.currSlots.roomType,
              checkIn: pre.st?.reservationSlots?.checkIn || pre.currSlots.checkIn,
              checkOut: pre.st?.reservationSlots?.checkOut || pre.currSlots.checkOut,
              numGuests: pre.st?.reservationSlots?.numGuests || pre.currSlots.numGuests,
              reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
              locale: pre.lang,
            } as any;
            if (isWhatsAppReady()) {
              await sendReservationCopyWA({ hotelId: pre.msg.hotelId, toJid: jid, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
            } else {
              const { published, requestId } = await publishSendReservationCopy({ hotelId: pre.msg.hotelId, toJid: jid, conversationId: pre.conversationId, channel: pre.msg.channel, summary });
              if (!published) throw Object.assign(new Error('Remote dispatch publish failed'), { code: 'WA_REMOTE_DISPATCH_FAILED' });
              if (requestId) {
                const { redis } = await import('@/lib/services/redis');
                const started = Date.now();
                while (Date.now() - started < 1200) {
                  const ack = await redis.get(`wa:ack:${requestId}`);
                  if (ack) break;
                  await new Promise(r => setTimeout(r, 120));
                }
              }
            }
            const display = norm.normalized.startsWith('+') ? norm.normalized : `+${norm.normalized}`; // uniforme sin separadores
            const finalTextWA = pre.lang === 'es'
              ? `Listo, te envié una copia por WhatsApp al ${display}.`
              : pre.lang === 'pt'
                ? `Pronto, enviei uma cópia pelo WhatsApp para ${display}.`
                : `Done, I sent a copy via WhatsApp to ${display}.`;
            return { finalText: finalTextWA, nextCategory: 'send_whatsapp_copy', nextSlots: pre.currSlots, needsSupervision: false, graphResult: null };
          } catch (e) {
            const code = (e as any)?.code;
            console.warn('[wa-copy][email-followup] error:', (e as any)?.message || e, code ? { code } : '');
            const failText = pre.lang === 'es'
              ? 'No pude enviarla por WhatsApp ahora. ¿Otro número o lo derivo?'
              : pre.lang === 'pt'
                ? 'Não consegui enviar pelo WhatsApp agora. Outro número ou encaminho?'
                : 'I could not send it via WhatsApp now. Another number or escalate?';
            return { finalText: failText, nextCategory: 'send_whatsapp_copy', nextSlots: pre.currSlots, needsSupervision: code && code !== 'WA_NOT_READY', graphResult: null };
          }
        } // si no se normaliza, normalizeWA ya incrementó invalidAttempts
      }
      // Pidió WhatsApp pero no hay número detectable o válido
      const askNum = pre.lang === 'es'
        ? '¿A qué número de WhatsApp te la envío? (incluí código de país)'
        : pre.lang === 'pt'
          ? 'Para qual número de WhatsApp devo enviar? (inclua o código do país)'
          : 'Which WhatsApp number should I send it to? (include country code)';
      return { finalText: askNum, nextCategory: 'send_whatsapp_copy', nextSlots: pre.currSlots, needsSupervision: false, graphResult: null };
    }
    const emailRegexFU = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
    const emailInMsg = pre.msg.content ? pre.msg.content.match(emailRegexFU)?.[0] : undefined;
    const wantsRetry = /(reintenta|reintentar|intenta|intentá|intentalo|otra vez|de nuevo|retry|reenvi(a|á)lo|reenvialo|reenviar|mandalo|envialo)/i.test(msgLower);
    const wantsEscalate = /(deriv|recepc(i|í)on|recepção|humano|persona|agente|manual)/i.test(msgLower);
    const prevAttempt = (pre.st as any)?.lastEmailCopyAttempt;
    const lastEmail = emailInMsg || prevAttempt?.to;
    if (wantsEscalate) {
      needsSupervision = true;
      await updateConversationState(pre.msg.hotelId, pre.conversationId, { supervised: true, desiredAction: 'notify_reception', updatedBy: 'ai' } as any);
      finalText = pre.lang === 'es'
        ? 'Derivo a recepción para que lo envíen manualmente.'
        : pre.lang === 'pt'
          ? 'Encaminho à recepção para que enviem manualmente.'
          : 'Escalating to reception so they can send it manually.';
      return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
    }
    if (emailInMsg || wantsRetry) {
      if (!lastEmail) {
        finalText = pre.lang === 'es'
          ? 'Necesito el correo para reenviarla. ¿A qué correo te la envío?'
          : pre.lang === 'pt'
            ? 'Preciso do e-mail para reenviar. Para qual e-mail envio?'
            : 'I need the email address to resend it. Which email should I use?';
        return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
      }
      // Reintento / nuevo email
      const toDDMMYYYY = (iso?: string) => { if (!iso) return iso; const m = iso.match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };
      try {
        const { sendReservationCopy } = await import('@/lib/email/sendReservationCopy');
        const summary: any = {
          guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
          roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
          checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
          checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
          numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
          reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
          locale: pre.lang,
        };
        if (summary.checkIn) summary.displayCheckIn = toDDMMYYYY(summary.checkIn);
        if (summary.checkOut) summary.displayCheckOut = toDDMMYYYY(summary.checkOut);
        let attempt = 0; let sent = false; let err: any; let lastErrorType: string | undefined;
        while (attempt < 2 && !sent) {
          try {
            await sendReservationCopy({ hotelId: pre.msg.hotelId, to: lastEmail, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
            sent = true;
          } catch (e: any) {
            err = e;
            attempt++;
            // Clasificamos inmediatamente para decidir si vale la pena reintentar
            const rawMsgLoop = e?.message || String(e || '');
            try {
              const { classifyEmailError } = await import('@/lib/email/classifyEmailError');
              const cLoop = classifyEmailError(rawMsgLoop);
              lastErrorType = cLoop.type;
              if (cLoop.isNotConfigured || cLoop.isQuota) {
                // No tiene sentido un segundo intento inmediato.
                break;
              }
            } catch { }
            if (attempt < 2 && !sent) await new Promise(r => setTimeout(r, 150));
          }
        }
        if (sent) {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, { lastEmailCopyAttempt: { to: lastEmail, failures: 0, updatedAt: new Date().toISOString(), lastErrorType: undefined }, lastCategory: 'send_email_copy', updatedBy: 'ai' } as any);
          finalText = pre.lang === 'es'
            ? `Listo, te envié una copia por email a ${lastEmail}.`
            : pre.lang === 'pt'
              ? `Pronto, enviei uma cópia por e-mail para ${lastEmail}.`
              : `Done, I sent a copy by email to ${lastEmail}.`;
          return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
        }
        const rawMsg = err?.message || String(err || '');
        const { classifyEmailError } = await import('@/lib/email/classifyEmailError');
        const classification = classifyEmailError(rawMsg);
        const isNotConfigured = classification.isNotConfigured;
        const isQuota = classification.isQuota;
        const prevFailures = (prevAttempt?.failures || 0) + 1;
        const escalationThreshold = 3;
        if (prevFailures >= escalationThreshold) {
          needsSupervision = true;
          await updateConversationState(pre.msg.hotelId, pre.conversationId, { supervised: true, desiredAction: 'notify_reception', lastEmailCopyAttempt: { to: lastEmail, failures: prevFailures, updatedAt: new Date().toISOString(), lastError: rawMsg, lastErrorType: classification.type }, updatedBy: 'ai' } as any);
          finalText = pre.lang === 'es'
            ? 'No pude enviarlo tras varios intentos. Derivo a recepción.'
            : pre.lang === 'pt'
              ? 'Não consegui enviar após várias tentativas. Encaminho à recepção.'
              : 'I couldn’t send it after several attempts. Escalating to reception.';
          return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
        }
        await updateConversationState(pre.msg.hotelId, pre.conversationId, { lastEmailCopyAttempt: { to: lastEmail, failures: prevFailures, updatedAt: new Date().toISOString(), lastError: rawMsg, lastErrorType: classification.type }, lastCategory: 'send_email_copy', updatedBy: 'ai' } as any);
        if (isNotConfigured) {
          finalText = pre.lang === 'es'
            ? 'Aún no está configurado el envío de correos. ¿Otro email o lo derivo?'
            : pre.lang === 'pt'
              ? 'Envio de e-mails não configurado. Outro e-mail ou encaminho?'
              : 'Email sending not configured. Another email or escalate?';
        } else if (isQuota) {
          finalText = pre.lang === 'es'
            ? 'Se alcanzó el límite diario de envíos. ¿Otro email (otro dominio) o lo derivo?'
            : pre.lang === 'pt'
              ? 'Limite diário de envios atingido. Outro e-mail (outro domínio) ou encaminho?'
              : 'Daily sending limit reached. Another email (different domain) or escalate?';
        } else {
          finalText = pre.lang === 'es'
            ? 'Sigue fallando. ¿Intento otra vez, otro email o lo derivo?'
            : pre.lang === 'pt'
              ? 'Ainda falhou. Tentar de novo, outro e-mail ou encaminho?'
              : 'Still failing. Retry, another email, or escalate?';
        }
        return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
      } catch (e) {
        // Error inesperado en el flujo mismo
        console.warn('[email-copy-followup] unexpected error', (e as any)?.message || e);
        finalText = pre.lang === 'es'
          ? 'Tuve un problema inesperado. ¿Reintento o lo derivo a recepción?'
          : pre.lang === 'pt'
            ? 'Tive um problema inesperado. Tentar novamente ou encaminho à recepção?'
            : 'Unexpected issue. Retry or escalate to reception?';
        return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
      }
    }
    // Si el usuario simplemente repite snapshot o algo irrelevante, dejamos continuar (posibles otras detecciones)
  }
  // Detección rápida: pedido de enviar copia por email
  const userTxtRaw = String(pre.msg.content || "");
  const normalizedReferenceUserText = normalizeReferenceText(userTxtRaw);
  // Reference resolution slice: decision-only boundary. No replies, persistence, or execution here.
  const resolution = resolveReservationReference(pre.st, userTxtRaw);
  if (labTurn) labTurn.lastResolution = resolution;
  const explicitOrdinalReservationTarget = resolveExplicitOrdinalReservationTarget(pre.st, userTxtRaw);
  const persistedSelectedReservationTarget = resolveSelectedReservationTarget(pre.st);
  const hasAnaphoraReference = /\besa\b|\bla misma\b|\bel mismo\b/.test(normalizedReferenceUserText);
  const explicitReservationCode = parseReservationCode(userTxtRaw) || extractReservationCodeLikeToken(userTxtRaw);
  const explicitIdReservationTarget = explicitReservationCode
    ? getReservationReferenceTargetById(pre.st, explicitReservationCode)
    : null;
  const resolvedReferenceReservationTarget =
    resolution.status === "resolved" && resolution.target.kind === "reservation"
      ? resolution.target
      : null;
  const reservationReference = resolution;
  const normalizedReservationIntent = normalizeReservationIntent(userTxtRaw);
  const reservationDomainLock = getReservationDomainLockSignal(pre, userTxtRaw);
  const explicitModifyExit =
    isExplicitModifyExitTurn(userTxtRaw) &&
    (pre.inModifyMode ||
      pre.st?.desiredAction === "modify" ||
      pre.st?.activeFlow === "modify_reservation" ||
      pre.prevCategory === "modify_reservation" ||
      getConversationFocus(pre.st)?.subFlow === "modify");
  const hasModifyVerb = /\b(modific|cambi|alter|mudar|change|edit|update)\w*\b/i.test(normalizeReferenceText(userTxtRaw));
  const hasExecutableModifyIntent = isExecutableModifyIntent(userTxtRaw, pre.lang, normalizedReservationIntent);
  const snapshotQueryKind = detectReservationSnapshotQuery(userTxtRaw, pre.lang);
  const hasExplicitOrdinalReference = Boolean(extractReservationOrdinalReference(normalizeReferenceText(userTxtRaw)));
  const implicitOrdinalSnapshotFollowup =
    !snapshotQueryKind &&
    normalizedReservationIntent.kind === "other" &&
    hasExplicitOrdinalReference &&
    !(
      pre.inModifyMode ||
      pre.st?.desiredAction === "modify" ||
      pre.prevCategory === "modify_reservation"
    ) &&
    (pre.prevCategory === "reservation_snapshot" || !hasModifyVerb);
  const effectiveSnapshotQueryKind =
    normalizedReservationIntent.kind === "cancel" ||
    hasExecutableModifyIntent
      ? null
      : snapshotQueryKind || (implicitOrdinalSnapshotFollowup ? "full" : null);
  const looksNonReservationDomainTurn =
    normalizedReservationIntent.kind === "other" &&
    !effectiveSnapshotQueryKind &&
    !reservationDomainLock.compatible &&
    /\b(wifi|wi-fi|internet|pileta|piscina|pool|spa|gym|gimnasio|parking|estacionamiento|desayuno|breakfast|ayuda|help|soporte|support|factura|invoice|pago|payment)\b/i.test(normalizeReferenceText(userTxtRaw));
  const shouldPreserveReservationSelectionForOverride =
    looksNonReservationDomainTurn &&
    (dominantTurnDomain.dominant === "faq" || dominantTurnDomain.dominant === "policies") &&
    isReservationFlowStillActive(pre);
  if (looksNonReservationDomainTurn && pre.st?.selectedReservationTarget && !shouldPreserveReservationSelectionForOverride) {
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      selectedReservationTarget: null,
      modifyState: null,
      updatedBy: "ai",
    } as any);
  }
  const selectedReservationTarget =
    looksNonReservationDomainTurn && !shouldPreserveReservationSelectionForOverride
      ? null
      : persistedSelectedReservationTarget;
  const selectedOrActiveReservationTarget =
    selectedReservationTarget ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? getReservationReferenceTargetById(pre.st, pre.st.activeReservationContext.reservationId)
      : null);
  const activeModifyField = pre.st?.modifyState?.activeField as ModifyState["activeField"] | undefined;
  const modifyFocusActiveEarly =
    pre.inModifyMode ||
    pre.prevCategory === "modify_reservation" ||
    pre.st?.activeFlow === "modify_reservation" ||
    pre.st?.desiredAction === "modify" ||
    getConversationFocus(pre.st)?.subFlow === "modify";
  const ambiguousReservationAction = getAmbiguousReservationAction(pre, userTxtRaw, {
    reservationReference: resolution,
    snapshotQueryKind: effectiveSnapshotQueryKind,
    normalizedReservationIntent,
    hasModifyVerb,
    hasAnaphoraReference,
    explicitIdReservationTarget,
    explicitOrdinalReservationTarget,
    selectedReservationTarget,
  });
  const hasConfirmedBookingContext =
    Boolean(pre.st?.lastReservation?.reservationId) ||
    pre.st?.salesStage === "close" ||
    pre.st?.conversationStage === "reservation_confirmed";
  const availabilityInquiryCreateHandoff =
    !hasConfirmedBookingContext &&
    shouldStartCreateFromAvailabilityInquiry(pre, userTxtRaw);
  const explicitPureAvailabilityInquiry = isExplicitPureAvailabilityInquiryIntent(userTxtRaw);
  const availabilityInquiryAmbiguousAdvance =
    !hasConfirmedBookingContext &&
    !availabilityInquiryCreateHandoff &&
    isAvailabilityInquiryAmbiguousAdvanceReply(pre, userTxtRaw);
  const pendingModifyPatchEarly = pre.st?.modifyState?.pendingPatch;
  const awaitingModifyPreviewConfirmationEarly =
    Boolean(pre.st?.modifyState?.awaitingConfirmation && pendingModifyPatchEarly?.reservationId);
  if (awaitingModifyPreviewConfirmationEarly && pendingModifyPatchEarly?.reservationId) {
    const pendingTargetCandidate = getReservationReferenceTargetById(pre.st, pendingModifyPatchEarly.reservationId);
    const pendingTargetActionability = await resolveActionableModifyTarget(pre, pendingTargetCandidate);
    const localCanonicalPreviewRecord = getCanonicalReservationRecordById(pre.st, pendingModifyPatchEarly.reservationId);
    const localMaterialPreviewRecord = hasSameIdReadMaterialBaseline(localCanonicalPreviewRecord)
      ? localCanonicalPreviewRecord
      : null;
    const materialPreviewRecord = localMaterialPreviewRecord ||
      (pendingTargetActionability.ok && hasSameIdReadMaterialBaseline(pendingTargetActionability.record)
        ? pendingTargetActionability.record
        : null);
    const previewProjection = materialPreviewRecord
      ? await resolveSameIdReadProjectionForPre(
          pre,
          materialPreviewRecord,
          localMaterialPreviewRecord ? "local" : "guest_wide",
        )
      : null;
    const canonicalPreviewRecord = previewProjection?.record || null;
    const canonicalPreviewSlots = canonicalPreviewRecord
      ? buildReservationSlotsFromCanonicalRecord(canonicalPreviewRecord, pre.lang)
      : null;
    const competingPendingCancellation = pre.st?.pendingCancellation as
      | { reservationId?: string; awaitingConfirmation?: boolean }
      | null
      | undefined;
    if (competingPendingCancellation?.reservationId && competingPendingCancellation.awaitingConfirmation) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: canonicalPreviewSlots,
        modifyState: null,
        pendingCancellation: null,
        lastProposal: null,
        pendingAvailabilityVerification: null,
        selectedReservationTarget: null,
        activeReservationContext: canonicalPreviewRecord?.reservationId
          ? buildFocusedReservationContext(canonicalPreviewRecord.reservationId, "confirmed")
          : null,
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        lastCategory: "reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildCompetingReservationConfirmationsReply(pre.lang);
      return { finalText, nextCategory: "reservation", nextSlots: canonicalPreviewSlots || {}, needsSupervision, graphResult };
    }
    if (!pendingTargetActionability.ok) {
      await clearInvalidModifyExecutionContext(pre, pendingModifyPatchEarly.reservationId);
      finalText = buildModifyActionabilityFailureReply(pre.lang, pendingTargetActionability);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    if (!canonicalPreviewRecord || !canonicalPreviewSlots) {
      await clearInvalidModifyExecutionContext(pre, pendingModifyPatchEarly.reservationId);
      finalText = buildModifyActionabilityFailureReply(pre.lang, { ok: false, reason: "verification_failed" });
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    const pendingTarget = pendingTargetActionability.target;
    const currentPreviewTarget = hydrateModifyPreviewTarget(pre, pendingTarget);
    const currentPreviewSnapshot = applyModifyPreviewPatch(currentPreviewTarget, pendingModifyPatchEarly, pre.lang);
    const previewDisposition = resolveModifyPreviewDisposition(userTxtRaw, {
      pendingModifyPreviewActive: true,
    });
    const previewResolutionIntent = normalizeReservationIntent(userTxtRaw);
    const previewConfirm =
      previewDisposition === null &&
      (isPureConfirm(userTxtRaw) ||
        previewResolutionIntent.kind === "confirm" ||
        previewResolutionIntent.kind === "affirmative");
    const previewReject =
      previewResolutionIntent.kind === "deny_confirm" ||
      /^(no|no gracias|mejor no|dejalo asi|dejalo así)$/i.test(normalizeReferenceText(userTxtRaw));
    const explicitPreviewRejection = previewDisposition === "discard_changes";
    const barePreviewCancellation = previewDisposition === "ambiguous";
    const wantsReservationCancellationFromPreview =
      previewDisposition === "cancel_reservation" ||
      (previewDisposition === null && previewResolutionIntent.kind === "cancel");

    if (explicitPreviewRejection) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: canonicalPreviewSlots,
        modifyState: null,
        pendingCancellation: null,
        lastProposal: null,
        pendingAvailabilityVerification: null,
        selectedReservationTarget: buildSelectedReservationTargetFromReference(pendingTarget.reservationId, "active_focus", "weak"),
        activeReservationContext: buildFocusedReservationContext(pendingTarget.reservationId, "confirmed"),
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        lastCategory: "reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildModifyPreviewRejectedReply(pre.lang);
      return { finalText, nextCategory: "reservation", nextSlots: canonicalPreviewSlots || {}, needsSupervision, graphResult };
    }

    if (barePreviewCancellation) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: canonicalPreviewSlots,
        modifyState: null,
        pendingCancellation: null,
        lastProposal: null,
        pendingAvailabilityVerification: null,
        selectedReservationTarget: buildSelectedReservationTargetFromReference(pendingTarget.reservationId, "active_focus", "weak"),
        activeReservationContext: buildFocusedReservationContext(pendingTarget.reservationId, "confirmed"),
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        lastCategory: "reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildModifyPreviewCancellationClarificationReply(pre.lang);
      return { finalText, nextCategory: "reservation", nextSlots: canonicalPreviewSlots || {}, needsSupervision, graphResult };
    }

    if (wantsReservationCancellationFromPreview) {
      const cancellationReferenceBlocked =
        Boolean(explicitReservationCode && !explicitIdReservationTarget?.reservationId) ||
        (!explicitIdReservationTarget?.reservationId &&
          (resolution.status === "ambiguous" || resolution.status === "out_of_range"));
      const cancellationTarget = cancellationReferenceBlocked
        ? null
        : explicitIdReservationTarget ||
          explicitOrdinalReservationTarget ||
          resolvedReferenceReservationTarget ||
          selectedReservationTarget ||
          (buildActionableReservationCandidates(pre.st).length === 1
            ? buildActionableReservationCandidates(pre.st)[0]
            : null);
      const localCanonicalCancellationRecord = getCanonicalReservationRecordById(
        pre.st,
        cancellationTarget?.reservationId
      );
      const canonicalCancellationRecord =
        localCanonicalCancellationRecord ||
        (cancellationTarget?.reservationId === canonicalPreviewRecord?.reservationId
          ? canonicalPreviewRecord
          : undefined);
      const canonicalCancellationSlots = canonicalCancellationRecord
        ? buildReservationSlotsFromCanonicalRecord(canonicalCancellationRecord, pre.lang)
        : null;
      if (
        cancellationTarget?.reservationId &&
        canonicalCancellationRecord?.canonicalStatus === "active" &&
        canonicalCancellationSlots
      ) {
        const cancellationPreparation = await prepareCancellationAuthorization(
          pre,
          canonicalCancellationRecord.reservationId,
        );
        if (!cancellationPreparation.ok) {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: canonicalPreviewSlots,
            modifyState: null,
            pendingCancellation: null,
            lastProposal: null,
            pendingAvailabilityVerification: null,
            selectedReservationTarget: null,
            activeReservationContext: buildFocusedReservationContext(canonicalPreviewRecord.reservationId, "confirmed"),
            conversationFocus: null,
            activeFlow: null,
            desiredAction: undefined,
            lastCategory: "cancel_reservation",
            updatedBy: "ai",
          } as any);
          finalText = buildCancellationAuthorizationPreparationFailureReply(pre.lang, cancellationPreparation);
          return { finalText, nextCategory: "cancel_reservation", nextSlots: canonicalPreviewSlots, needsSupervision, graphResult };
        }
        const cancellationSource = explicitIdReservationTarget
          ? "explicit_id"
          : explicitOrdinalReservationTarget
            ? "ordinal"
            : hasAnaphoraReference
              ? "anaphora"
              : "active_focus";
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: canonicalCancellationSlots,
          modifyState: null,
          lastProposal: null,
          pendingAvailabilityVerification: null,
          selectedReservationTarget: buildSelectedReservationTargetFromReference(
            canonicalCancellationRecord.reservationId,
            cancellationSource,
            explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
          ),
          activeReservationContext: buildFocusedReservationContext(canonicalCancellationRecord.reservationId, "confirmed"),
          conversationFocus: buildConversationFocus("cancel"),
          activeFlow: "cancel_reservation",
          desiredAction: "cancel",
          lastCategory: "cancel_reservation",
          updatedBy: "ai",
        } as any);
        const handoffPrefix = pre.lang === "pt"
          ? "Descartei a alteração pendente. Sua reserva continua ativa."
          : pre.lang === "en"
            ? "I discarded the pending change. Your booking remains active."
            : "Descarté el cambio pendiente. Tu reserva sigue activa.";
        finalText = buildCancellationPreviewReply(pre.lang, cancellationPreparation.material, handoffPrefix);
        return {
          finalText,
          nextCategory: "cancel_reservation",
          nextSlots: canonicalCancellationSlots,
          needsSupervision,
          graphResult,
          cancelAuthorizationActivation: cancellationPreparation.authorization,
        };
      }

      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: canonicalPreviewSlots,
        modifyState: null,
        pendingCancellation: null,
        lastProposal: null,
        pendingAvailabilityVerification: null,
        selectedReservationTarget: null,
        activeReservationContext: canonicalPreviewRecord?.reservationId
          ? buildFocusedReservationContext(canonicalPreviewRecord.reservationId, "confirmed")
          : null,
        conversationFocus: buildConversationFocus("cancel"),
        activeFlow: "cancel_reservation",
        desiredAction: "cancel",
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      finalText = cancellationReferenceBlocked
        ? buildReservationReferenceGuardReply(pre.lang, resolution)
        : buildCancelInactiveTargetReply(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots: canonicalPreviewSlots || {}, needsSupervision, graphResult };
    }

    const correctionTurnSlots = toStrictSlots(extractSlotsFromText(userTxtRaw, pre.lang));
    const correctionGuestCount = extractGuests(userTxtRaw);
    const correctionDates = await extractSupportedTemporalDateRange(userTxtRaw, pre.lang);
    const updatedPreviewSnapshot: ReservationSlotsStrict = {
      guestName: correctionTurnSlots.guestName || currentPreviewSnapshot.guestName,
      roomType: correctionTurnSlots.roomType || currentPreviewSnapshot.roomType,
      numGuests: correctionTurnSlots.numGuests || correctionGuestCount || currentPreviewSnapshot.numGuests,
      checkIn: correctionDates.checkIn || currentPreviewSnapshot.checkIn,
      checkOut: correctionDates.checkOut || currentPreviewSnapshot.checkOut,
      locale: pre.lang,
    } as ReservationSlotsStrict;
    const hasPreviewCorrections =
      String(updatedPreviewSnapshot.guestName || "") !== String(currentPreviewSnapshot.guestName || "") ||
      String(updatedPreviewSnapshot.roomType || "") !== String(currentPreviewSnapshot.roomType || "") ||
      String(updatedPreviewSnapshot.numGuests || "") !== String(currentPreviewSnapshot.numGuests || "") ||
      String(updatedPreviewSnapshot.checkIn || "") !== String(currentPreviewSnapshot.checkIn || "") ||
      String(updatedPreviewSnapshot.checkOut || "") !== String(currentPreviewSnapshot.checkOut || "");

    if (previewReject) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: canonicalPreviewSlots,
        modifyState: null,
        pendingCancellation: null,
        lastProposal: null,
        pendingAvailabilityVerification: null,
        selectedReservationTarget: buildSelectedReservationTargetFromReference(pendingTarget.reservationId, "active_focus", "weak"),
        activeReservationContext: buildFocusedReservationContext(pendingTarget.reservationId, "confirmed"),
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        lastCategory: "reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildModifyPreviewRejectedReply(pre.lang);
      return { finalText, nextCategory: "reservation", nextSlots: canonicalPreviewSlots || {}, needsSupervision, graphResult };
    }

    if (hasPreviewCorrections && !previewConfirm) {
      const previewValidation = validateModifySnapshot(pre.lang, updatedPreviewSnapshot);
      if (!previewValidation.ok) {
        await persistModifyExecutionContext(pre, pendingTarget.reservationId, {
          reservationSlots: updatedPreviewSnapshot,
          modifyState: previewValidation.nextField ? buildModifyState(previewValidation.nextField) : pre.st?.modifyState,
          pendingAvailabilityVerification: null,
          updatedBy: "ai",
        } as any);
        finalText = previewValidation.message;
        return { finalText, nextCategory: "modify_reservation", nextSlots: updatedPreviewSnapshot, needsSupervision, graphResult };
      }
      finalText = await persistModifyPreviewContext(pre, pendingTarget, updatedPreviewSnapshot);
      return { finalText, nextCategory: "modify_reservation", nextSlots: updatedPreviewSnapshot, needsSupervision, graphResult };
    }

    if (!previewConfirm) {
      finalText = buildModifyPreviewReminder(pre.lang);
      return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
    }

    const previewValidation = validateModifySnapshot(pre.lang, currentPreviewSnapshot);
    if (!previewValidation.ok) {
      await persistModifyExecutionContext(pre, pendingTarget.reservationId, {
        reservationSlots: currentPreviewSnapshot,
        modifyState: previewValidation.nextField ? buildModifyState(previewValidation.nextField) : pre.st?.modifyState,
        pendingAvailabilityVerification: null,
        updatedBy: "ai",
      } as any);
      finalText = previewValidation.message;
      return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
    }
    try {
      finalText = await executeModifyReservationWithSnapshot(pre, pendingTarget.reservationId!, currentPreviewSnapshot);
      return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
    } catch (_e) {
      needsSupervision = true;
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        supervised: true,
        desiredAction: "notify_reception",
        updatedBy: "ai",
      } as any);
      finalText = pre.lang === "es"
        ? "Tuve un problema al aplicar la modificación. Un recepcionista te contactará."
        : pre.lang === "pt"
          ? "Tive um problema ao aplicar a modificação. Um recepcionista entrará em contato."
          : "I had an issue applying the change. A receptionist will reach out.";
      return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
    }
  }
  const looksExplicitNewReservation =
    (
      /\b(reserv(ar|a|o)?|book(?:ing)?)\b/i.test(userTxtRaw) ||
      availabilityInquiryCreateHandoff
    ) &&
    !explicitReservationCode &&
    normalizedReservationIntent.kind !== "modify" &&
    normalizedReservationIntent.kind !== "cancel";
  const modifyInquiryReply = buildModifyInquiryReply(pre.lang, userTxtRaw);
  if (
    modifyInquiryReply &&
    !activeModifyField &&
    !modifyFocusActiveEarly &&
    !looksExplicitNewReservation &&
    normalizedReservationIntent.kind === "other"
  ) {
    return {
      finalText: modifyInquiryReply,
      nextCategory: pre.prevCategory,
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }
  if (
    hasConfirmedBookingContext &&
    isAskAvailabilityStatusQuery(String(pre.msg.content || ""), pre.lang) &&
    normalizedReservationIntent.kind !== "modify" &&
    normalizedReservationIntent.kind !== "cancel" &&
    !looksExplicitNewReservation
  ) {
    const confirmedSnapshot = await resolveConfirmedReservationFollowupSnapshot(pre, selectedOrActiveReservationTarget);
    labC05Decision(pre, "availability_status_snapshot", () => ["answer_existing_reservation", resolution, confirmedSnapshot.reservationId ? { kind: "reservation", reservationId: confirmedSnapshot.reservationId } : null]);
    const snapshotLang = resolveReservationSnapshotLanguage(pre);
    finalText = buildReservationSnapshotAnswer(
      "full",
      snapshotLang,
      confirmedSnapshot.slots,
      confirmedSnapshot.reservationId,
      confirmedSnapshot.status
    );
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      activeReservationContext: buildFocusedReservationContext(
        confirmedSnapshot.reservationId,
        reservationPhaseFromStatus(confirmedSnapshot.status)
      ),
      selectedReservationTarget: buildSelectedReservationTargetFromReference(
        confirmedSnapshot.reservationId,
        "active_focus",
        "weak"
      ),
      lastProposal: null,
      pendingAvailabilityVerification: null,
      salesStage: "close",
      conversationStage: "reservation_confirmed",
      conversationFocus: null,
      activeFlow: null,
      desiredAction: undefined,
      lastCategory: "reservation_snapshot",
      updatedBy: "ai",
    } as any);
    nextCategory = "reservation_snapshot";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  if (
    !activeModifyField &&
    modifyFocusActiveEarly &&
    !explicitPureAvailabilityInquiry &&
    !(normalizedReservationIntent.kind === "cancel" || looksExplicitNewReservation || looksNonReservationDomainTurn)
  ) {
    const earlyModifyDates = await extractSupportedTemporalDateRange(userTxtRaw, pre.lang);
    const earlyModifySideIntent = detectModifyTemporalSideIntent(userTxtRaw, earlyModifyDates);
    if (
      earlyModifySideIntent &&
      (earlyModifyDates.checkIn || earlyModifyDates.checkOut) &&
      (selectedOrActiveReservationTarget?.reservationId ||
        resolveSingleActionableReservationTarget(pre.st)?.reservationId ||
        pre.st?.lastReservation?.reservationId)
    ) {
      const partialModifySlots = buildModifyPartialDateSlots(
        {
          ...(pre.st?.reservationSlots || {}),
          ...(nextSlots || {}),
          locale: pre.lang,
        } as ReservationSlotsStrict,
        earlyModifyDates,
        earlyModifySideIntent
      );
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: {
          ...partialModifySlots,
          locale: pre.lang,
        },
        modifyState: buildModifyState("dates"),
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildAskMissingDate(
        pre.lang,
        earlyModifySideIntent === "checkIn" ? "checkOut" : "checkIn"
      );
      nextSlots = partialModifySlots;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
  }
  if (explicitModifyExit) {
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      modifyState: null,
      conversationFocus: null,
      activeFlow: null,
      desiredAction: undefined,
      selectedReservationTarget: null,
      activeReservationContext: null,
      updatedBy: "ai",
    } as any);
    finalText = pre.lang === "es"
      ? "De acuerdo, salgo de la modificación. Si querés, podemos revisar otra consulta."
      : pre.lang === "pt"
        ? "Certo, saio da alteração. Se quiser, podemos revisar outra consulta."
        : "Understood. I am leaving the modification flow. If you want, we can review something else.";
    nextCategory = "retrieval_based";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  const userText = String(pre.msg.content || "").trim();
  const inlineGuestName = looksLikeName(userText) && isSafeGuestName(userText) ? userText : undefined;
  const reservationRoomType = nextSlots.roomType || pre.currSlots.roomType || pre.st?.reservationSlots?.roomType;
  const reservationCheckIn = nextSlots.checkIn || pre.currSlots.checkIn || pre.st?.reservationSlots?.checkIn;
  const reservationCheckOut = nextSlots.checkOut || pre.currSlots.checkOut || pre.st?.reservationSlots?.checkOut;
  const reservationGuests = nextSlots.numGuests || pre.currSlots.numGuests || pre.st?.reservationSlots?.numGuests;
  const reservationGuestName =
    inlineGuestName ||
    nextSlots.guestName ||
    pre.currSlots.guestName ||
    pre.st?.reservationSlots?.guestName;
  const turnCreateSlots = extractSlotsFromText(String(pre.msg.content || ""), pre.lang);
  const createDraftTemporalDates = await extractSupportedTemporalDateRange(userTxtRaw, pre.lang);
  const createDraftRawOrderedDates = extractRawOrderedDateRange(userTxtRaw);
  const createDraftRelativeWeekendRange = extractRelativeWeekendDateRange(userTxtRaw);
  const additionalReservationIntent = wantsAdditionalReservation(userTxtRaw, pre.st);
  const additionalReservationTurnHasNewData = Boolean(
    turnCreateSlots.checkIn ||
    turnCreateSlots.checkOut ||
    turnCreateSlots.roomType ||
    turnCreateSlots.numGuests ||
    isSafeGuestName(turnCreateSlots.guestName || "") ||
    createDraftTemporalDates.checkIn ||
    createDraftTemporalDates.checkOut ||
    createDraftRawOrderedDates?.checkIn ||
    createDraftRawOrderedDates?.checkOut ||
    createDraftRelativeWeekendRange.checkIn ||
    createDraftRelativeWeekendRange.checkOut
  );
  const createDraftCheckIn =
    reservationCheckIn ||
    createDraftTemporalDates.checkIn ||
    createDraftRawOrderedDates?.checkIn ||
    createDraftRelativeWeekendRange.checkIn;
  const createDraftCheckOut =
    reservationCheckOut ||
    createDraftTemporalDates.checkOut ||
    createDraftRawOrderedDates?.checkOut ||
    createDraftRelativeWeekendRange.checkOut;
  const createOverridesModify =
    pre.inModifyMode &&
    looksExplicitNewReservation &&
    Boolean(turnCreateSlots.checkIn && turnCreateSlots.checkOut) &&
    Boolean(turnCreateSlots.roomType || turnCreateSlots.numGuests || isSafeGuestName(turnCreateSlots.guestName || ""));
  const modifyContinuityActive = pre.inModifyMode && !createOverridesModify;
  const rawOrderedDateRange = extractRawOrderedDateRange(userTxtRaw);
  const explicitTurnDateCoherence = assessReservationDateCoherence(rawOrderedDateRange?.checkIn, rawOrderedDateRange?.checkOut);
  const reservationDateCoherence = assessReservationDateCoherence(reservationCheckIn, reservationCheckOut);
  const dateTurnTouched =
    pre.currSlots.checkIn !== pre.prevSlotsStrict?.checkIn ||
    pre.currSlots.checkOut !== pre.prevSlotsStrict?.checkOut ||
    Boolean(extractDateRangeFromText(userTxtRaw).checkIn || extractDateRangeFromText(userTxtRaw).checkOut);
  const hasOperationalReservationFlow =
    looksExplicitNewReservation ||
    pre.inModifyMode ||
    pre.st?.activeFlow === "reservation" ||
    pre.st?.activeFlow === "modify_reservation" ||
    pre.st?.desiredAction === "create" ||
    pre.st?.desiredAction === "modify" ||
    pre.prevCategory === "reservation" ||
    pre.prevCategory === "modify_reservation";
  if (
    explicitTurnDateCoherence &&
    !explicitTurnDateCoherence.ok &&
    hasOperationalReservationFlow
  ) {
    finalText = buildInvalidReservationDatesReply(pre.lang, explicitTurnDateCoherence.reason);
    nextCategory = modifyContinuityActive || pre.st?.desiredAction === "modify" || pre.prevCategory === "modify_reservation"
      ? "modify_reservation"
      : "reservation";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  if (
    reservationDateCoherence &&
    !reservationDateCoherence.ok &&
    hasOperationalReservationFlow &&
    (dateTurnTouched || isPureConfirm(userTxtRaw) || askedToVerifyAvailability(pre.lcHistory, pre.lang))
  ) {
    finalText = buildInvalidReservationDatesReply(pre.lang, reservationDateCoherence.reason);
    nextCategory = modifyContinuityActive || pre.st?.desiredAction === "modify" || pre.prevCategory === "modify_reservation"
      ? "modify_reservation"
      : "reservation";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  const trimmedUserText = userTxtRaw.trim();
  if (
    !pre.inModifyMode &&
    !hasConfirmedBookingContext &&
    isSafeGuestName(trimmedUserText) &&
    (pre.st?.activeFlow === "reservation" || pre.st?.desiredAction === "create" || pre.prevCategory === "reservation") &&
    reservationRoomType &&
    reservationCheckIn &&
    reservationCheckOut &&
    reservationGuests &&
    !isSafeGuestName(String(pre.st?.reservationSlots?.guestName || pre.currSlots.guestName || nextSlots.guestName || ""))
  ) {
    nextSlots = { ...nextSlots, guestName: trimmedUserText };
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      reservationSlots: {
        ...(pre.st?.reservationSlots || {}),
        roomType: reservationRoomType,
        checkIn: reservationCheckIn,
        checkOut: reservationCheckOut,
        numGuests: String(reservationGuests),
        guestName: trimmedUserText,
        locale: pre.lang,
      },
      conversationFocus: buildConversationFocus("create"),
      activeReservationContext: buildDraftReservationContext("collecting"),
      activeFlow: "reservation",
      desiredAction: "create",
      salesStage: "qualify",
      lastCategory: "reservation",
      updatedBy: "ai",
    } as any);
  }
  if (
    (resolution.status === "ambiguous" || resolution.status === "out_of_range") &&
    (normalizedReservationIntent.kind === "modify" || normalizedReservationIntent.kind === "cancel")
  ) {
    labC05Decision(pre, "general_modify_reference_guard", () =>
      normalizedReservationIntent.kind === "modify" ? ["clarify_reservation_reference", resolution] : undefined);
    finalText = buildReservationReferenceGuardReply(pre.lang, resolution);
    nextCategory = normalizedReservationIntent.kind === "cancel" ? "cancel_reservation" : "modify_reservation";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  if (ambiguousReservationAction) {
    if (ambiguousReservationAction === "modify") {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        modifyState: null,
        updatedBy: "ai",
      } as any);
    }
    finalText = buildAmbiguousReservationSelectionReply(
      pre.lang,
      ambiguousReservationAction,
      buildActionableReservationCandidates(pre.st).length
    );
    nextCategory =
      ambiguousReservationAction === "cancel"
        ? "cancel_reservation"
        : ambiguousReservationAction === "modify"
          ? "modify_reservation"
          : "reservation_snapshot";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  if (
    effectiveSnapshotQueryKind &&
    (resolution.status === "out_of_range" || (resolution.status === "ambiguous" && !hasConfirmedBookingContext)) &&
    !explicitOrdinalReservationTarget
  ) {
    labC05Decision(pre, "snapshot_reference_guard", () => ["clarify_reservation_reference", resolution, null]);
    finalText = buildReservationReferenceGuardReply(pre.lang, resolution);
    nextCategory = "reservation_snapshot";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  const confirmedSnapshotFallback =
    effectiveSnapshotQueryKind && hasConfirmedBookingContext
      ? await resolveConfirmedReservationFollowupSnapshot(pre, selectedOrActiveReservationTarget)
      : null;
  const resolvedSnapshotTarget =
    effectiveSnapshotQueryKind === "list"
      ? null
      : effectiveSnapshotQueryKind && resolvedReferenceReservationTarget
        ? resolvedReferenceReservationTarget
        : explicitIdReservationTarget ||
          explicitOrdinalReservationTarget ||
          selectedOrActiveReservationTarget ||
          (confirmedSnapshotFallback?.reservationId
            ? {
                kind: "reservation" as const,
                reservationId: confirmedSnapshotFallback.reservationId,
                reservationStatus: confirmedSnapshotFallback.status,
                guestName: confirmedSnapshotFallback.slots.guestName,
                roomType: confirmedSnapshotFallback.slots.roomType,
                numGuests: confirmedSnapshotFallback.slots.numGuests,
                checkIn: confirmedSnapshotFallback.slots.checkIn,
                checkOut: confirmedSnapshotFallback.slots.checkOut,
                source: "lastReservation" as const,
              }
            : null);
  const normalizedSnapshotInput = normalizeReferenceText(userTxtRaw);
  const hasActionIntent =
    normalizedReservationIntent.kind === "cancel" ||
    hasExecutableModifyIntent ||
    explicitModifyExit ||
    (hasModifyVerb && normalizedReservationIntent.kind !== "other");
  const hasTargetCorrectionIntent =
    /^\s*no\b/.test(normalizedSnapshotInput) &&
    (Boolean(extractReservationOrdinalReference(normalizedSnapshotInput)) ||
      /\b(esa|la misma|el mismo)\b/.test(normalizedSnapshotInput));
  if (
    !effectiveSnapshotQueryKind &&
    reservationDomainLock.snapshotFollowup &&
    isReservationFlowStillActive(pre) &&
    normalizedReservationIntent.kind === "other" &&
    !hasActionIntent &&
    !hasExplicitOrdinalReference &&
    !hasTargetCorrectionIntent
  ) {
    const targetId =
      selectedReservationTarget?.reservationId ||
      (pre.st?.activeReservationContext?.kind === "reservation"
        ? pre.st.activeReservationContext.reservationId
        : undefined);
    const target = targetId ? getReservationReferenceTargetById(pre.st, targetId) : null;
    if (targetId && target) {
      labC05Decision(pre, "active_snapshot_followup", () => ["answer_existing_reservation", resolution, target]);
      const snapshotLang = resolveReservationSnapshotLanguage(pre);
      const snapshotRecord = await resolveCanonicalSameIdReadProjection(pre, targetId);
      const snapshotSlots = snapshotRecord
        ? buildReservationSlotsFromCanonicalRecord(snapshotRecord, snapshotLang)
        : ({
            guestName: target.guestName,
            roomType: target.roomType,
            numGuests: target.numGuests,
            checkIn: target.checkIn,
            checkOut: target.checkOut,
            locale: snapshotLang,
          } as ReservationSlotsStrict);
      finalText = buildReservationSnapshotAnswer(
        "full",
        snapshotLang,
        snapshotSlots,
        targetId,
        snapshotRecord?.status || target.reservationStatus
      );
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        modifyState: null,
        lastCategory: "reservation_snapshot",
        updatedBy: "ai",
      } as any);
      nextCategory = "reservation_snapshot";
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    }
  }
  if (effectiveSnapshotQueryKind === "list") {
    const reservationListSource = await resolveReservationListSource(pre);
    const hotelToday = getHotelToday((pre.hotelConfig as { timezone?: string } | null)?.timezone);
    finalText = buildReservationListAnswer(
      pre.lang,
      reservationListSource.reservations,
      reservationListSource.scope,
      reservationListSource.conversationalDisplayName,
      hotelToday,
    );
    // A guest-wide read must not turn an old reservation into this conversation's state.
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      lastPresentedReservations: buildLastPresentedReservations(reservationListSource, hotelToday),
      selectedReservationTarget: null,
      modifyState: null,
      conversationFocus: null,
      activeFlow: null,
      desiredAction: undefined,
      lastCategory: "reservation_snapshot",
      updatedBy: "ai",
    } as any);
    nextCategory = "reservation_snapshot";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  if (effectiveSnapshotQueryKind && !resolvedSnapshotTarget) {
    const localConfirmed = getConfirmedGuestReservationCandidates(buildCanonicalReservationRecords(pre.st));
    if (localConfirmed.length === 0) {
      const reservationListSource = await resolveReservationListSource(pre);
      const hotelToday = getHotelToday((pre.hotelConfig as { timezone?: string } | null)?.timezone);
      const candidates = getConfirmedGuestReservationCandidates(reservationListSource.reservations);
      if (candidates.length === 1) {
        const target = candidates[0];
        finalText = buildReservationSnapshotAnswer(
          effectiveSnapshotQueryKind,
          resolveReservationSnapshotLanguage(pre),
          {
            reservationId: target.reservationId,
            guestName: target.guestName,
            roomType: target.roomType,
            numGuests: target.numGuests,
            checkIn: target.checkIn,
            checkOut: target.checkOut,
          } as any,
          target.reservationId,
          target.status,
        );
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          // Preserve only the references just shown; do not adopt guest-wide history as this conversation's state.
          lastPresentedReservations: buildLastPresentedReservations(reservationListSource, hotelToday),
          updatedBy: "ai",
        } as any);
      } else if (candidates.length > 1) {
        finalText = buildGuestReservationAmbiguityReply(
          pre.lang,
          candidates,
          reservationListSource.conversationalDisplayName,
          hotelToday,
        );
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          // The ambiguity reply lists these reservations, so ordinal follow-ups are scoped to them.
          lastPresentedReservations: buildLastPresentedReservations(reservationListSource, hotelToday),
          updatedBy: "ai",
        } as any);
      }
      if (finalText) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          lastCategory: "reservation_snapshot",
          updatedBy: "ai",
        } as any);
        nextCategory = "reservation_snapshot";
        return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
      }
    }
  }
  if (effectiveSnapshotQueryKind && resolvedSnapshotTarget) {
    const target = resolvedSnapshotTarget;
    labC05Decision(pre, "resolved_snapshot", () => [effectiveSnapshotQueryKind, resolution, target]);
    const snapshotLang = resolveReservationSnapshotLanguage(pre);
    const snapshotRecord = await resolveCanonicalSameIdReadProjection(pre, target.reservationId);
    const snapshotSlots = snapshotRecord
      ? buildReservationSlotsFromCanonicalRecord(snapshotRecord, snapshotLang)
      : ({
          guestName: target.guestName,
          roomType: target.roomType,
          numGuests: target.numGuests,
          checkIn: target.checkIn,
          checkOut: target.checkOut,
          locale: snapshotLang,
        } as ReservationSlotsStrict);
    finalText = buildReservationSnapshotAnswer(
      effectiveSnapshotQueryKind,
      snapshotLang,
      snapshotSlots,
      target.reservationId,
      snapshotRecord?.status || target.reservationStatus,
    );
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      activeReservationContext: buildFocusedReservationContext(
        target.reservationId,
        reservationPhaseFromStatus(snapshotRecord?.status || target.reservationStatus),
      ),
      selectedReservationTarget: buildSelectedReservationTargetFromReference(
        target.reservationId,
        explicitIdReservationTarget ? "explicit_id" : explicitOrdinalReservationTarget ? "ordinal" : hasAnaphoraReference ? "anaphora" : "active_focus",
        explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
      ),
      modifyState: null,
      conversationFocus: null,
      activeFlow: null,
      desiredAction: undefined,
      lastCategory: "reservation_snapshot",
      updatedBy: "ai",
    } as any);
    nextCategory = "reservation_snapshot";
    return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
  }
  const resolvedModifyTarget =
    resolvedReferenceReservationTarget
      ? resolvedReferenceReservationTarget
      : explicitIdReservationTarget ||
        explicitOrdinalReservationTarget ||
        selectedOrActiveReservationTarget ||
        (!hasDominantDraftProposalContext(pre.st) ? resolveSingleActionableReservationTarget(pre.st) : null);
  if (modifyFocusActiveEarly && explicitReservationCode && !explicitIdReservationTarget && !explicitOrdinalReservationTarget) {
    finalText = buildModifyReservationCodeNotFoundReply(pre.lang);
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      conversationFocus: buildConversationFocus("modify"),
      activeFlow: "modify_reservation",
      desiredAction: "modify",
      lastCategory: "modify_reservation",
      modifyState: null,
      updatedBy: "ai",
    } as any);
    return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
  }
  const normalizedUserTxtForModify = normalizeReferenceText(userTxtRaw);
  const mentionsModifyDatesField = /\b(fechas|fecha|dates|date|datas|data|check-in|check out|check-out|entrada|salida|ingreso)\b/i.test(normalizedUserTxtForModify);
  const mentionsModifyRoomField = /\b(habitacion|habitación|tipo de habitacion|tipo de habitación|room type|room|quarto|tipo de quarto)\b/i.test(normalizedUserTxtForModify);
  const mentionsModifyGuestsField = /\b(cantidad de huespedes|cantidad de huéspedes|huespedes|huéspedes|personas|guests|pessoas)\b/i.test(normalizedUserTxtForModify);
  const wantsChangeDates =
    RE_CHANGE_DATES.test(userTxtRaw) ||
    RE_CHANGE_DATES.test(normalizedUserTxtForModify) ||
    (hasModifyVerb && mentionsModifyDatesField);
  const wantsChangeRoom =
    RE_CHANGE_ROOM.test(userTxtRaw) ||
    RE_CHANGE_ROOM.test(normalizedUserTxtForModify) ||
    (hasModifyVerb && mentionsModifyRoomField);
  const wantsChangeGuests =
    RE_CHANGE_GUESTS.test(userTxtRaw) ||
    RE_CHANGE_GUESTS.test(normalizedUserTxtForModify) ||
    (hasModifyVerb && mentionsModifyGuestsField);
  const hasExplicitModifyFieldRequest = wantsChangeDates || wantsChangeRoom || wantsChangeGuests;
  const hasExplicitModifyTarget = Boolean(explicitIdReservationTarget || explicitOrdinalReservationTarget);
  const directModifyTurnSlots = extractSlotsFromText(userTxtRaw, pre.lang);
  const hasImmediateModifyValue =
    Boolean(rawOrderedDateRange?.checkIn && rawOrderedDateRange?.checkOut) ||
    Boolean(directModifyTurnSlots.numGuests) ||
    Boolean(directModifyTurnSlots.roomType);
  const wantsConfirmedHolderChange = hasHolderCorrectionIntent(userTxtRaw);
  const directModifyUserDates = await extractSupportedTemporalDateRange(userTxtRaw, pre.lang);
  const directModifySideIntent = detectModifyTemporalSideIntent(userTxtRaw, directModifyUserDates);
  const hasTemporalModifySignal = hasModifyDatesEntrySignal(
    directModifySideIntent,
    directModifyUserDates,
    rawOrderedDateRange
  );
  const shouldEnterResolvedModifyFlow =
    !activeModifyField &&
    Boolean(resolvedModifyTarget) &&
    !looksExplicitNewReservation &&
    (
      hasExecutableModifyIntent ||
      (
        (pre.inModifyMode || pre.prevCategory === "modify_reservation" || pre.st?.desiredAction === "modify") &&
        (hasExplicitModifyFieldRequest || hasImmediateModifyValue || hasTemporalModifySignal || Boolean(explicitReservationCode))
      )
    );
  if (
    shouldEnterResolvedModifyFlow &&
    !(hasExplicitModifyFieldRequest && (pre.inModifyMode || pre.prevCategory === "modify_reservation"))
  ) {
    if (!resolvedModifyTarget?.reservationId) {
      finalText = buildAskReservationCode(pre.lang);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    const modifyActionability = await resolveActionableModifyTarget(pre, resolvedModifyTarget);
    if (!modifyActionability.ok) {
      finalText = buildModifyActionabilityFailureReply(pre.lang, modifyActionability);
      await clearInvalidModifyExecutionContext(pre, resolvedModifyTarget.reservationId);
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        selectedReservationTarget: buildSelectedReservationTargetFromReference(
          resolvedModifyTarget.reservationId,
          explicitIdReservationTarget ? "explicit_id" : explicitOrdinalReservationTarget ? "ordinal" : "active_focus",
          explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
        ),
        modifyState: null,
        updatedBy: "ai",
      } as any);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    const target = modifyActionability.target;
    if (wantsConfirmedHolderChange) {
      const holderGuardSlots = {
        ...(pre.st?.reservationSlots || {}),
        guestName: target.guestName,
        roomType: pre.currSlots.roomType || nextSlots.roomType || target.roomType,
        numGuests: resolveAuthoritativeNumGuests(target, pre.currSlots.numGuests || nextSlots.numGuests),
        checkIn: pre.currSlots.checkIn || nextSlots.checkIn || target.checkIn,
        checkOut: pre.currSlots.checkOut || nextSlots.checkOut || target.checkOut,
        locale: pre.lang,
      } as ReservationSlotsStrict;
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: holderGuardSlots,
        activeReservationContext: buildFocusedReservationContext(target.reservationId, "confirmed"),
        selectedReservationTarget: buildSelectedReservationTargetFromReference(
          target.reservationId,
          explicitIdReservationTarget ? "explicit_id" : explicitOrdinalReservationTarget ? "ordinal" : hasAnaphoraReference ? "anaphora" : "active_focus",
          explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
        ),
        modifyState: null,
        updatedBy: "ai",
      } as any);
      finalText = buildConfirmedHolderChangeNotSupportedReply(pre.lang);
      return { finalText, nextCategory: "modify_reservation", nextSlots: holderGuardSlots, needsSupervision, graphResult };
    }
    const recentModifyRoomType = getRecentModifyRoomTypeCandidate(pre);
    const directImmediateModifyFields = normalizeModifyFieldQueue([
      rawOrderedDateRange?.checkIn && rawOrderedDateRange?.checkOut ? "dates" : null,
      directModifyTurnSlots.numGuests ? "guests" : null,
      directModifyTurnSlots.roomType ? "roomType" : null,
    ]);
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      reservationSlots: {
        ...(pre.st?.reservationSlots || {}),
        guestName: target.guestName,
        roomType: pre.currSlots.roomType || recentModifyRoomType || nextSlots.roomType || target.roomType,
        numGuests: resolveAuthoritativeNumGuests(target, pre.currSlots.numGuests || nextSlots.numGuests),
        checkIn: pre.currSlots.checkIn || nextSlots.checkIn || target.checkIn,
        checkOut: pre.currSlots.checkOut || nextSlots.checkOut || target.checkOut,
        locale: pre.lang,
      },
      activeReservationContext: buildFocusedReservationContext(target.reservationId, "confirmed"),
      selectedReservationTarget: buildSelectedReservationTargetFromReference(
        target.reservationId,
        explicitIdReservationTarget ? "explicit_id" : explicitOrdinalReservationTarget ? "ordinal" : hasAnaphoraReference ? "anaphora" : "active_focus",
        explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
      ),
      modifyState: null,
      conversationFocus: buildConversationFocus("modify"),
      activeFlow: "modify_reservation",
      desiredAction: "modify",
      lastCategory: "modify_reservation",
      updatedBy: "ai",
    } as any);
    if (!hasImmediateModifyValue && hasExplicitModifyFieldRequest && hasExplicitModifyTarget) {
      const requestedFields = resolveRequestedModifyFieldsInOrder(userTxtRaw, {
        dates: wantsChangeDates,
        guests: wantsChangeGuests,
        roomType: wantsChangeRoom,
      });
      const activeField = requestedFields[0];
      if (activeField) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          modifyState: buildModifyState(activeField, requestedFields.slice(1)),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        finalText = buildModifyFieldPrompt(pre.lang, activeField);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
    }
    if (hasImmediateModifyValue && hasExplicitModifyTarget && target.reservationId && directImmediateModifyFields.length > 0) {
      const snapshot: ReservationSlotsStrict = {
        guestName: target.guestName || pre.st?.reservationSlots?.guestName,
        roomType: directModifyTurnSlots.roomType || reservationRoomType || target.roomType,
        numGuests: (directModifyTurnSlots.numGuests || resolveAuthoritativeNumGuests(target, reservationGuests ? String(reservationGuests) : undefined)) as string | number | undefined,
        checkIn: rawOrderedDateRange?.checkIn || reservationCheckIn || target.checkIn,
        checkOut: rawOrderedDateRange?.checkOut || reservationCheckOut || target.checkOut,
        locale: pre.lang,
      };
      const modifyDateCoherence = assessReservationDateCoherence(snapshot.checkIn, snapshot.checkOut);
      if (modifyDateCoherence && !modifyDateCoherence.ok) {
        finalText = buildInvalidReservationDatesReply(pre.lang, modifyDateCoherence.reason);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const nextGuestCountNumber = Number.parseInt(String(snapshot.numGuests || ""), 10);
      const nextRoomTypeForCapacity = snapshot.roomType;
      const hasValidGuestCount = Number.isFinite(nextGuestCountNumber) && nextGuestCountNumber > 0;
      if (nextRoomTypeForCapacity && hasValidGuestCount) {
        const capacity = maxGuestsFor(nextRoomTypeForCapacity);
        if (capacity > 0 && nextGuestCountNumber > capacity) {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: snapshot,
            modifyState: buildModifyState("roomType"),
            conversationFocus: buildConversationFocus("modify"),
            activeFlow: "modify_reservation",
            desiredAction: "modify",
            lastCategory: "modify_reservation",
            updatedBy: "ai",
          } as any);
          finalText = buildCreateDraftCapacityReply(pre.lang, String(nextRoomTypeForCapacity), nextGuestCountNumber);
          return { finalText, nextCategory: "modify_reservation", nextSlots: snapshot, needsSupervision, graphResult };
        }
      }
      try {
        finalText = await persistModifyPreviewContext(pre, target, snapshot);
        return { finalText, nextCategory: "modify_reservation", nextSlots: snapshot, needsSupervision, graphResult };
      } catch (_error) {
        needsSupervision = true;
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          supervised: true,
          desiredAction: "notify_reception",
          updatedBy: "ai",
        } as any);
        finalText = pre.lang === "es"
          ? "Tuve un problema al aplicar la modificación. Un recepcionista te contactará."
          : pre.lang === "pt"
            ? "Tive um problema ao aplicar a modificação. Um recepcionista entrará em contato."
            : "I had an issue applying the change. A receptionist will reach out.";
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
    }
    if (!hasImmediateModifyValue && hasTemporalModifySignal) {
      const partialModifySlots = buildModifyPartialDateSlots({
        ...(pre.st?.reservationSlots || {}),
        guestName: target.guestName,
        roomType: reservationRoomType || target.roomType,
        numGuests: resolveAuthoritativeNumGuests(target, reservationGuests),
        checkIn: reservationCheckIn || target.checkIn,
        checkOut: reservationCheckOut || target.checkOut,
        locale: pre.lang,
      } as ReservationSlotsStrict, directModifyUserDates, directModifySideIntent);
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: partialModifySlots,
        modifyState: buildModifyState("dates"),
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        updatedBy: "ai",
      } as any);
      finalText = directModifySideIntent
        ? buildAskMissingDate(pre.lang, directModifySideIntent === "checkIn" ? "checkOut" : "checkIn")
        : buildAskNewDates(pre.lang);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    if (!hasImmediateModifyValue) {
      const modifyKnownSlots = {
        ...(pre.st?.reservationSlots || {}),
        guestName: target.guestName,
        roomType: reservationRoomType || target.roomType,
        numGuests: resolveAuthoritativeNumGuests(target, reservationGuests),
        checkIn: reservationCheckIn || target.checkIn,
        checkOut: reservationCheckOut || target.checkOut,
      } as ReservationSlotsStrict;
      finalText = buildModifyOptionsMenu(pre.lang, modifyKnownSlots, target.reservationId);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
  }
  if (
    !snapshotQueryKind &&
    normalizedReservationIntent.kind === "other" &&
    (pre.inModifyMode || pre.prevCategory === "modify_reservation") &&
    (explicitIdReservationTarget || explicitOrdinalReservationTarget || (hasAnaphoraReference ? selectedOrActiveReservationTarget : null))
  ) {
    const targetCandidate = explicitIdReservationTarget || explicitOrdinalReservationTarget || selectedOrActiveReservationTarget;
    const targetActionability = await resolveActionableModifyTarget(pre, targetCandidate);
    if (!targetActionability.ok) {
      await clearInvalidModifyExecutionContext(pre, targetCandidate?.reservationId);
      finalText = buildModifyActionabilityFailureReply(pre.lang, targetActionability);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    const target = targetActionability.target;
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      reservationSlots: {
        ...(pre.st?.reservationSlots || {}),
        guestName: target?.guestName,
        roomType: target?.roomType,
        numGuests: target?.numGuests,
        checkIn: target?.checkIn,
        checkOut: target?.checkOut,
        locale: pre.lang,
      },
      activeReservationContext: buildFocusedReservationContext(target?.reservationId, "confirmed"),
      selectedReservationTarget: buildSelectedReservationTargetFromReference(
        target?.reservationId,
        explicitIdReservationTarget ? "explicit_id" : explicitOrdinalReservationTarget ? "ordinal" : "anaphora",
        explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
      ),
      modifyState: null,
      conversationFocus: buildConversationFocus("modify"),
      activeFlow: "modify_reservation",
      desiredAction: "modify",
      lastCategory: "modify_reservation",
      updatedBy: "ai",
    } as any);
    const modifyKnownSlots = {
      ...(pre.st?.reservationSlots || {}),
      guestName: target?.guestName,
      roomType: target?.roomType,
      numGuests: target?.numGuests,
      checkIn: target?.checkIn,
      checkOut: target?.checkOut,
    } as ReservationSlotsStrict;
    finalText = buildModifyOptionsMenu(pre.lang, modifyKnownSlots, target?.reservationId);
    return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
  }
  if (
    activeModifyField &&
    (pre.inModifyMode || pre.st?.desiredAction === "modify" || pre.prevCategory === "modify_reservation") &&
    !(normalizedReservationIntent.kind === "cancel" || looksExplicitNewReservation || looksNonReservationDomainTurn)
  ) {
    const modifyLang = resolveReservationConversationLanguage(pre);
    const baseModifyTargetCandidate =
      (resolvedModifyTarget?.kind === "reservation" ? resolvedModifyTarget : null) ||
      (selectedReservationTarget?.kind === "reservation" ? selectedReservationTarget : null) ||
      (pre.st?.activeReservationContext?.kind === "reservation"
        ? getReservationReferenceTargetById(pre.st, pre.st.activeReservationContext.reservationId)
        : null);
    const baseModifyActionability = await resolveActionableModifyTarget(pre, baseModifyTargetCandidate);
    if (!baseModifyActionability.ok) {
      await clearInvalidModifyExecutionContext(pre, baseModifyTargetCandidate?.reservationId);
      finalText = buildModifyActionabilityFailureReply(pre.lang, baseModifyActionability);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    const baseModifyTarget = baseModifyActionability.target;
    const codeFromModifySubstate =
      explicitReservationCode ||
      (resolvedModifyTarget?.kind === "reservation" ? resolvedModifyTarget.reservationId : undefined) ||
      (pre.st?.activeReservationContext?.kind === "reservation"
        ? pre.st?.activeReservationContext?.reservationId
        : undefined);
    const explicitModifyTurnSlots = toStrictSlots(extractSlotsFromText(userTxtRaw, pre.lang));
    const extractedGuestCount = explicitModifyTurnSlots.numGuests || extractGuests(userTxtRaw);
    const trimmedGuestInput = String(userTxtRaw || "").trim();
    const numericGuestCount =
      activeModifyField === "guests" && /^\d{1,2}$/.test(trimmedGuestInput)
        ? trimmedGuestInput
        : undefined;
    const explicitGuestCount = extractedGuestCount || numericGuestCount;
    if (explicitGuestCount && !explicitModifyTurnSlots.numGuests) {
      explicitModifyTurnSlots.numGuests = explicitGuestCount;
    }
    const nextGuestCount = explicitGuestCount || reservationGuests;
    const recentModifyRoomType = getRecentModifyRoomTypeCandidate(pre);
    const nextRoomType = explicitModifyTurnSlots.roomType || pre.currSlots.roomType || recentModifyRoomType || nextSlots.roomType || pre.st?.reservationSlots?.roomType;
    const hasExplicitDateRange = Boolean(rawOrderedDateRange?.checkIn && rawOrderedDateRange?.checkOut);
    const baseModifyCanonicalRecord = getCanonicalReservationRecordById(pre.st, codeFromModifySubstate);
    const baseGuestName = baseModifyCanonicalRecord?.guestName || baseModifyTarget?.guestName;
    const baseRoomType = nextRoomType || baseModifyTarget?.roomType;
    const baseGuests = resolveAuthoritativeNumGuests(baseModifyTarget, reservationGuests);
    const baseCheckIn = baseModifyTarget?.checkIn || reservationCheckIn;
    const baseCheckOut = baseModifyTarget?.checkOut || reservationCheckOut;
    const currentModifyCheckIn = nextSlots.checkIn || pre.st?.reservationSlots?.checkIn || baseCheckIn;
    const currentModifyCheckOut = nextSlots.checkOut || pre.st?.reservationSlots?.checkOut || baseCheckOut;
    const nextCheckIn = hasExplicitDateRange ? rawOrderedDateRange?.checkIn : baseCheckIn;
    const nextCheckOut = hasExplicitDateRange ? rawOrderedDateRange?.checkOut : baseCheckOut;
    const modifyTemporalDatesRaw =
      activeModifyField === "dates"
        ? await extractSupportedTemporalDateRange(userTxtRaw, pre.lang)
        : {};
    const modifyTemporalDates =
      activeModifyField === "dates"
        ? anchorModifyRelativeDateToContext(pre, userTxtRaw, modifyTemporalDatesRaw, nextSlots)
        : modifyTemporalDatesRaw;
    const contextualMissingModifySide =
      activeModifyField === "dates"
        ? resolveModifyDatesContextualMissingSide(pre, {
          ...(pre.st?.reservationSlots || {}),
          ...(nextSlots || {}),
          checkIn: nextCheckIn,
          checkOut: nextCheckOut,
        } as ReservationSlotsStrict)
        : undefined;
    const modifySingleTemporalISO =
      modifyTemporalDates.checkIn || modifyTemporalDates.checkOut;
    const hasModifyDateCorrection =
      activeModifyField === "dates" &&
      Boolean(currentModifyCheckIn && currentModifyCheckOut) &&
      hasModifyDateCorrectionCue(userTxtRaw) &&
      Boolean(modifySingleTemporalISO) &&
      !hasExplicitDateRange;
    const hasContextualSingleModifyDate =
      activeModifyField === "dates" &&
      Boolean(contextualMissingModifySide) &&
      Boolean(modifySingleTemporalISO) &&
      !(modifyTemporalDates.checkIn && modifyTemporalDates.checkOut);
    const hasTurnLevelModifyValue =
      (activeModifyField === "guests" && Boolean(explicitGuestCount)) ||
      (activeModifyField === "roomType" && Boolean(explicitModifyTurnSlots.roomType)) ||
      (activeModifyField === "dates" && (hasExplicitDateRange || hasContextualSingleModifyDate));
    const awaitingModifyAvailabilityVerification =
      activeModifyField === "dates" &&
      Boolean((pre.st as any)?.pendingAvailabilityVerification) &&
      (
        isPureAffirmative(userTxtRaw, pre.lang) ||
        isPureConfirm(userTxtRaw) ||
        isAskAvailabilityStatusQuery(String(pre.msg.content || ""), pre.lang)
      );
    const awaitingModifyQuoteConfirmation =
      isPureConfirm(userTxtRaw) &&
      (
        askedToConfirmReservation(pre.lcHistory) ||
        Boolean(pre.st?.lastProposal) ||
        pre.st?.salesStage === "quote" ||
        pre.st?.conversationStage === "reservation_quoted"
      );
    const awaitingModifyExecutionContinuation =
      awaitingModifyAvailabilityVerification || awaitingModifyQuoteConfirmation;

    if (
      activeModifyField === "dates" &&
      contextualMissingModifySide &&
      modifySingleTemporalISO &&
      !hasExplicitDateRange
    ) {
      const contextualDateSlots = contextualMissingModifySide === "checkIn"
        ? { checkIn: modifySingleTemporalISO }
        : { checkOut: modifySingleTemporalISO };
      const ingestedSlots = mergeReservationSlots(
        {
          ...(pre.st?.reservationSlots || {}),
          guestName: baseGuestName,
          roomType: baseRoomType,
          numGuests: baseGuests,
          checkIn: baseCheckIn,
          checkOut: baseCheckOut,
          locale: pre.lang,
        } as ReservationSlotsStrict,
        nextSlots,
        contextualDateSlots
      );
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: {
          ...(pre.st?.reservationSlots || {}),
          ...ingestedSlots,
          locale: pre.lang,
        },
        modifyState: buildModifyState("dates"),
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        updatedBy: "ai",
      } as any);
      const previewTarget = baseModifyTarget || buildCanonicalReservationTarget(pre.st, codeFromModifySubstate, "history");
      if (!previewTarget?.reservationId) {
        finalText = buildModifyInactiveTargetReply(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, ingestedSlots);
      finalText = previewResult.finalText;
      nextSlots = previewResult.nextSlots;
      needsSupervision = needsSupervision || previewResult.needsHandoff;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }

    if (activeModifyField === "dates" && hasModifyDateCorrection) {
      const correctionSideIntent = detectModifyTemporalSideIntent(userTxtRaw, modifyTemporalDates) || "checkOut";
      const correctionTemporalDates =
        correctionSideIntent === "checkOut"
          ? anchorRelativeWeekdayToCheckOutAfterCheckIn(userTxtRaw, modifyTemporalDates, currentModifyCheckIn)
          : modifyTemporalDates;
      const correctedTemporalISO =
        correctionSideIntent === "checkIn"
          ? (correctionTemporalDates.checkIn || correctionTemporalDates.checkOut)
          : (correctionTemporalDates.checkOut || correctionTemporalDates.checkIn);
      if (correctedTemporalISO) {
        const correctedDates = correctionSideIntent === "checkIn"
          ? { checkIn: correctedTemporalISO, checkOut: currentModifyCheckOut }
          : { checkIn: currentModifyCheckIn, checkOut: correctedTemporalISO };
        const modifyDateCoherence = assessReservationDateCoherence(correctedDates.checkIn, correctedDates.checkOut);
        if (modifyDateCoherence && !modifyDateCoherence.ok) {
          finalText = buildInvalidReservationDatesReply(pre.lang, modifyDateCoherence.reason);
          return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
        }
        const correctedSlots = mergeReservationSlots(
          {
            ...(pre.st?.reservationSlots || {}),
            guestName: baseGuestName,
            roomType: baseRoomType,
            numGuests: baseGuests,
            checkIn: currentModifyCheckIn,
            checkOut: currentModifyCheckOut,
            locale: pre.lang,
          } as ReservationSlotsStrict,
          nextSlots,
          correctedDates
        );
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            ...(pre.st?.reservationSlots || {}),
            ...correctedSlots,
            locale: pre.lang,
          },
          modifyState: buildModifyState("dates"),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        const previewTarget = baseModifyTarget || buildCanonicalReservationTarget(pre.st, codeFromModifySubstate, "history");
        if (!previewTarget?.reservationId) {
          finalText = buildModifyInactiveTargetReply(pre.lang);
          return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
        }
        const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, correctedSlots);
        finalText = previewResult.finalText;
        nextSlots = previewResult.nextSlots;
        needsSupervision = needsSupervision || previewResult.needsHandoff;
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
    }

    if (!hasTurnLevelModifyValue && !awaitingModifyExecutionContinuation) {
      finalText = buildReservationLocalFallbackReply(pre, reservationDomainLock, nextSlots).finalText;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }

    if (activeModifyField === "guests" && nextGuestCount) {
      if (!codeFromModifySubstate) {
        finalText = buildAskReservationCode(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const resolvedPreviewTarget =
        baseModifyTarget || buildCanonicalReservationTarget(pre.st, codeFromModifySubstate, "history");
      const previewTarget = resolvedPreviewTarget?.reservationId
        ? buildCanonicalReservationTarget(pre.st, resolvedPreviewTarget.reservationId, resolvedPreviewTarget.source) || resolvedPreviewTarget
        : null;
      if (!previewTarget?.reservationId) {
        finalText = buildModifyInactiveTargetReply(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const snapshot = buildModifyCandidateSnapshot(pre, previewTarget, explicitModifyTurnSlots);
      const snapshotValidation = validateModifySnapshot(modifyLang, snapshot);
      if (!snapshotValidation.ok) {
        await persistModifyExecutionContext(pre, previewTarget.reservationId, {
          reservationSlots: snapshot,
          modifyState: buildModifyState(snapshotValidation.nextField || "guests"),
        });
        finalText = snapshotValidation.message;
        return { finalText, nextCategory: "modify_reservation", nextSlots: snapshot, needsSupervision, graphResult };
      }
      const queuedModifyState = getNextQueuedModifyState(pre.st?.modifyState);
      if (queuedModifyState) {
        const queuedSlots = {
          ...(pre.st?.reservationSlots || {}),
          numGuests: nextGuestCount,
          locale: modifyLang,
        } as ReservationSlotsStrict;
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: queuedSlots,
          modifyState: queuedModifyState,
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        finalText = buildModifyFieldPrompt(modifyLang, queuedModifyState.activeField);
        nextSlots = queuedSlots;
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      finalText = await persistModifyPreviewContext(pre, previewTarget, snapshot);
      nextSlots = snapshot;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }

    if (activeModifyField === "roomType" && explicitModifyTurnSlots.roomType) {
      if (!codeFromModifySubstate) {
        finalText = buildAskReservationCode(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const resolvedPreviewTarget =
        baseModifyTarget || buildCanonicalReservationTarget(pre.st, codeFromModifySubstate, "history");
      const previewTarget = resolvedPreviewTarget?.reservationId
        ? buildCanonicalReservationTarget(pre.st, resolvedPreviewTarget.reservationId, resolvedPreviewTarget.source) || resolvedPreviewTarget
        : null;
      if (!previewTarget?.reservationId) {
        finalText = buildModifyInactiveTargetReply(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const snapshot = buildModifyCandidateSnapshot(pre, previewTarget, explicitModifyTurnSlots);
      const snapshotValidation = validateModifySnapshot(modifyLang, snapshot);
      if (!snapshotValidation.ok) {
        await persistModifyExecutionContext(pre, previewTarget.reservationId, {
          reservationSlots: snapshot,
          modifyState: buildModifyState(snapshotValidation.nextField || "roomType"),
        });
        finalText = snapshotValidation.message;
        return { finalText, nextCategory: "modify_reservation", nextSlots: snapshot, needsSupervision, graphResult };
      }
      const queuedModifyState = getNextQueuedModifyState(pre.st?.modifyState);
      if (queuedModifyState) {
        const queuedSlots = {
          ...(pre.st?.reservationSlots || {}),
          roomType: nextRoomType,
          locale: modifyLang,
        } as ReservationSlotsStrict;
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: queuedSlots,
          modifyState: queuedModifyState,
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        finalText = buildModifyFieldPrompt(modifyLang, queuedModifyState.activeField);
        nextSlots = queuedSlots;
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      finalText = await persistModifyPreviewContext(pre, previewTarget, snapshot);
      nextSlots = snapshot;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }

    if (activeModifyField === "dates" && hasExplicitDateRange && nextCheckIn && nextCheckOut) {
      if (!codeFromModifySubstate) {
        finalText = buildAskReservationCode(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const modifyDateCoherence = assessReservationDateCoherence(nextCheckIn, nextCheckOut);
      if (modifyDateCoherence && !modifyDateCoherence.ok) {
        finalText = buildInvalidReservationDatesReply(pre.lang, modifyDateCoherence.reason);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const queuedModifyState = getNextQueuedModifyState(pre.st?.modifyState);
      if (queuedModifyState) {
        const queuedSlots = {
          ...(pre.st?.reservationSlots || {}),
          checkIn: nextCheckIn,
          checkOut: nextCheckOut,
          locale: modifyLang,
        } as ReservationSlotsStrict;
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: queuedSlots,
          modifyState: queuedModifyState,
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        finalText = buildModifyFieldPrompt(modifyLang, queuedModifyState.activeField);
        nextSlots = queuedSlots;
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const previewTarget =
        baseModifyTarget || buildCanonicalReservationTarget(pre.st, codeFromModifySubstate, "history");
      if (!previewTarget?.reservationId) {
        finalText = buildModifyInactiveTargetReply(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const snapshot = buildModifyCandidateSnapshot(pre, previewTarget, {}, {
        checkIn: nextCheckIn,
        checkOut: nextCheckOut,
      });
      const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, snapshot);
      finalText = previewResult.finalText;
      nextSlots = previewResult.nextSlots;
      needsSupervision = needsSupervision || previewResult.needsHandoff;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }

    if (awaitingModifyExecutionContinuation) {
      // Defer to the availability verification handlers below so the modify target
      // stays authoritative through quote/confirm instead of looping back to the field prompt.
    } else {
      finalText = buildModifyFieldPrompt(pre.lang, activeModifyField);
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
  }
  const createDraftBaseSlots =
    hasConfirmedBookingContext && additionalReservationIntent
      ? undefined
      : pre.st?.reservationSlots;
  const createDraftSlots = mergeReservationSlots(createDraftBaseSlots, {
    roomType: reservationRoomType,
    checkIn: createDraftCheckIn,
    checkOut: createDraftCheckOut,
    numGuests: reservationGuests ? String(reservationGuests) : undefined,
    guestName: isSafeGuestName(reservationGuestName || "") ? reservationGuestName : undefined,
  });
  if (additionalReservationIntent && hasConfirmedBookingContext) {
    const freshTurnSlots = toStrictSlots(extractSlotsFromText(String(pre.msg.content || ""), pre.lang));
    const additionalReservationDraft = validateCreateDraftConsistency(pre.lang, freshTurnSlots).sanitizedSlots;
    nextSlots = { ...additionalReservationDraft };
    const preservedHistory = mergeReservationHistory(
      (pre.st as any)?.reservationHistory as LastReservation[] | undefined,
      (pre.st?.lastReservation as LastReservation | undefined) ?? undefined
    );
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      reservationHistory: preservedHistory,
      reservationSlots: additionalReservationDraft as any,
      lastProposal: null,
      pendingAvailabilityVerification: null,
      selectedReservationTarget: null,
      modifyState: null,
      conversationFocus: buildConversationFocus("create"),
      activeReservationContext: buildDraftReservationContext(
        additionalReservationTurnHasNewData ? "quoted" : "collecting"
      ),
      activeFlow: "reservation",
      desiredAction: "create",
      salesStage: additionalReservationTurnHasNewData ? undefined : "qualify",
      conversationStage: additionalReservationTurnHasNewData ? undefined : pre.st?.conversationStage,
      lastCategory: "reservation",
      updatedBy: "ai",
    } as any);

    const hasCheckIn = Boolean(additionalReservationDraft.checkIn);
    const hasCheckOut = Boolean(additionalReservationDraft.checkOut);
    if (hasCheckIn && !hasCheckOut) {
      finalText = pre.lang === "es"
        ? `Perfecto, mantenemos la reserva anterior y abrimos una nueva. ${buildAskMissingDate(pre.lang, "checkOut", "create")}`
        : pre.lang === "pt"
          ? `Perfeito, mantemos a reserva anterior e abrimos uma nova. ${buildAskMissingDate(pre.lang, "checkOut", "create")}`
          : `Perfect, we will keep the previous booking and open a new one. ${buildAskMissingDate(pre.lang, "checkOut", "create")}`;
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
    }
    if (!hasCheckIn && hasCheckOut) {
      finalText = pre.lang === "es"
        ? `Perfecto, mantenemos la reserva anterior y abrimos una nueva. ${buildAskMissingDate(pre.lang, "checkIn", "create")}`
        : pre.lang === "pt"
          ? `Perfeito, mantemos a reserva anterior e abrimos uma nova. ${buildAskMissingDate(pre.lang, "checkIn", "create")}`
          : `Perfect, we will keep the previous booking and open a new one. ${buildAskMissingDate(pre.lang, "checkIn", "create")}`;
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
    }
    if (hasCheckIn && hasCheckOut) {
      const missingField = getNextCreateFlowMissingField(additionalReservationDraft);
      if (missingField) {
        finalText = pre.lang === "es"
          ? `Perfecto, mantenemos la reserva actual y abrimos una nueva. ${buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, additionalReservationDraft)}`
          : pre.lang === "pt"
            ? `Perfeito, mantemos a reserva atual e abrimos uma nova. ${buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, additionalReservationDraft)}`
            : `Perfect, we will keep the current booking and open a new one. ${buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, additionalReservationDraft)}`;
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
      const availabilityResult = await finalizeDeterministicCreateProposal({
        pre,
        availabilityPre,
        slots: additionalReservationDraft,
        checkIn: additionalReservationDraft.checkIn!,
        checkOut: additionalReservationDraft.checkOut!,
        reservationHistory: preservedHistory,
      });
      nextSlots = availabilityResult.nextSlots;
      finalText = availabilityResult.finalText;
      return {
        finalText,
        nextCategory: "reservation",
        nextSlots,
        needsSupervision: needsSupervision || availabilityResult.needsHandoff,
        graphResult,
      };
    }

    finalText = pre.lang === "es"
      ? "Perfecto, mantenemos la reserva actual y abrimos una nueva. Decime las fechas de check-in y check-out para esta otra reserva."
      : pre.lang === "pt"
        ? "Perfeito, mantemos a reserva atual e abrimos uma nova. Me diga as datas de check-in e check-out desta outra reserva."
        : "Perfect, we will keep the current booking and open a new one. Please share the check-in and check-out dates for this additional booking.";
    return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
  }
  const availabilityInquiryActive =
    !hasConfirmedBookingContext &&
    isAvailabilityInquiryActive(pre) &&
    !looksExplicitNewReservation;
  const availabilityInquiryIntent =
    !looksExplicitNewReservation &&
    explicitPureAvailabilityInquiry;
  const shouldHandleAvailabilityInquiry =
    !modifyContinuityActive &&
    !availabilityInquiryAmbiguousAdvance &&
    !availabilityInquiryCreateHandoff &&
    (availabilityInquiryActive || availabilityInquiryIntent);
  const availabilityInquirySlots = mergeReservationSlots(pre.st?.reservationSlots, {
    roomType: reservationRoomType,
    checkIn: reservationCheckIn,
    checkOut: reservationCheckOut,
    numGuests: reservationGuests ? String(reservationGuests) : undefined,
  });
  if (shouldHandleAvailabilityInquiry) {
    const inquiryMissingField = getNextAvailabilityInquiryMissingField(availabilityInquirySlots);
    if (inquiryMissingField) {
      labC05Decision(pre, "general_inquiry", () => ["collect", resolution, null, inquiryMissingField]);
      await persistAvailabilityInquiry(pre, availabilityInquirySlots);
      nextCategory = "availability_inquiry";
      emitRoutingDecision(pre.msg, {
        decision_layer: "bodyLLM",
        route_source: "availability_inquiry_policy",
        route_match: "availability_collecting",
        early_return: true,
        used_llm_classifier: false,
        classifier_source: "heuristic",
        final_category: nextCategory,
        final_prompt_key: null,
      });
      return {
        finalText: buildAvailabilityInquiryPrompt(pre.lang, inquiryMissingField),
        nextCategory,
        nextSlots,
        needsSupervision,
        graphResult,
      };
    }

    const inquiryCheckIn = availabilityInquirySlots.checkIn;
    const inquiryCheckOut = availabilityInquirySlots.checkOut;
    if (inquiryCheckIn && inquiryCheckOut) {
      const inquiryDateCoherence = assessReservationDateCoherence(inquiryCheckIn, inquiryCheckOut);
      if (inquiryDateCoherence && !inquiryDateCoherence.ok) {
        labC05Decision(pre, "general_inquiry", () => ["reject_dates", resolution, null]);
        finalText = buildInvalidReservationDatesReply(pre.lang, inquiryDateCoherence.reason);
        return { finalText, nextCategory: "availability_inquiry", nextSlots, needsSupervision, graphResult };
      }
      labC05Decision(pre, "general_inquiry", () => ["check_availability", resolution, null]);
      labC05DomainRequest(pre, "general_inquiry", availabilityInquirySlots, inquiryCheckIn, inquiryCheckOut, "inquiry");
      let availabilityResult;
      try {
        availabilityResult = await runAvailabilityCheck(availabilityPre, availabilityInquirySlots, inquiryCheckIn, inquiryCheckOut, {
          mode: "inquiry",
          persistConvState: false,
        });
      } finally {
        labC05DomainResult(pre, "general_inquiry", availabilityResult);
      }
      finalText = applyConversationalProposalVocative(availabilityResult.finalText, pre.lang, availabilityPre.guest);
      if (!availabilityResult.needsHandoff) {
        finalText = `${finalText}\n\n${buildAvailabilityInquiryFollowup(pre.lang)}`.trim();
      }
      nextSlots = availabilityResult.nextSlots as ReservationSlotsStrict;
      await persistAvailabilityInquiry(pre, nextSlots);
      nextCategory = "availability_inquiry";
      needsSupervision = needsSupervision || availabilityResult.needsHandoff;
      emitRoutingDecision(pre.msg, {
        decision_layer: "bodyLLM",
        route_source: "availability_inquiry_policy",
        route_match: "availability_ready",
        early_return: true,
        used_llm_classifier: false,
        classifier_source: "heuristic",
        final_category: nextCategory,
        final_prompt_key: null,
      });
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    }
  }
  if (availabilityInquiryAmbiguousAdvance) {
    labC05Decision(pre, "inquiry_ambiguous_advance", () => ["clarify_create_intent", resolution, null]);
    await persistAvailabilityInquiry(pre, availabilityInquirySlots);
    return {
      finalText: buildAvailabilityInquiryCreateClarification(pre.lang),
      nextCategory: "availability_inquiry",
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }
  const currentFocus = getConversationFocus(pre.st);
  const modifyExecutionActive = isModifyExecutionActive(pre) && !createOverridesModify;
  const additionalReservationCreateFlow =
    hasConfirmedBookingContext &&
    (
      looksExplicitNewReservation ||
      currentFocus?.subFlow === "create" ||
      pre.st?.activeFlow === "reservation" ||
      pre.st?.desiredAction === "create"
    );
  const activeCreateFlow =
    !effectiveSnapshotQueryKind &&
    !modifyContinuityActive &&
    (
      additionalReservationCreateFlow ||
      (
        !hasConfirmedBookingContext &&
        (
          looksExplicitNewReservation ||
          currentFocus?.subFlow === "create" ||
          pre.st?.activeFlow === "reservation" ||
          pre.st?.desiredAction === "create" ||
          pre.prevCategory === "reservation"
        )
      )
    );
  const quoteGatedCreateFlow =
    !effectiveSnapshotQueryKind &&
    !modifyContinuityActive &&
    (
      additionalReservationCreateFlow ||
      (
        !hasConfirmedBookingContext &&
        (
          looksExplicitNewReservation ||
          currentFocus?.subFlow === "create" ||
          pre.st?.desiredAction === "create"
        )
      )
    );
  const createDraftConsistency =
    activeCreateFlow || quoteGatedCreateFlow || looksExplicitNewReservation
      ? validateCreateDraftConsistency(pre.lang, createDraftSlots)
      : ({ valid: true, sanitizedSlots: createDraftSlots } as CreateDraftConsistencyResult);
  if (!createDraftConsistency.valid) {
    labC05Decision(pre, "general_create", () => ["correct_dates", resolution]);
    await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
    nextCategory = "reservation";
    return {
      finalText: createDraftConsistency.message,
      nextCategory,
      nextSlots: { ...createDraftConsistency.sanitizedSlots },
      needsSupervision,
      graphResult,
    };
  }
  const hasConversationalGuestName =
    isSafeGuestName(String(pre.guest?.name || "")) ||
    hasRecentConversationalNameHandshake(pre.lcHistory);
  const hasCreateDraftGuestName = isSafeGuestName(createDraftConsistency.sanitizedSlots.guestName || "");
  const createFollowupCarriesDateProgress = Boolean(
    createDraftTemporalDates.checkIn ||
    createDraftTemporalDates.checkOut ||
    createDraftRawOrderedDates?.checkIn ||
    createDraftRawOrderedDates?.checkOut ||
    createDraftRelativeWeekendRange.checkIn ||
    createDraftRelativeWeekendRange.checkOut ||
    (pre.currSlots.checkIn && pre.currSlots.checkIn !== pre.prevSlotsStrict?.checkIn) ||
    (pre.currSlots.checkOut && pre.currSlots.checkOut !== pre.prevSlotsStrict?.checkOut)
  );
  const createDraftReadyToQuote = Boolean(
    createDraftConsistency.sanitizedSlots.checkIn &&
    createDraftConsistency.sanitizedSlots.checkOut &&
    createDraftConsistency.sanitizedSlots.roomType &&
    createDraftConsistency.sanitizedSlots.numGuests &&
    isSafeGuestName(createDraftConsistency.sanitizedSlots.guestName || "") &&
    createFollowupCarriesDateProgress
  );
    const createQuoteTurnEligible =
      looksExplicitNewReservation ||
      createDraftReadyToQuote ||
      (activeCreateFlow && createFollowupCarriesDateProgress);
  const nextCreateMissingField = getNextCreateFlowMissingField(createDraftConsistency.sanitizedSlots);
  const pendingCreateProposal = isPendingCreateProposalContext(pre, userTxtRaw);
  const draftHolderCorrectionFollowup = isGuestNameFollowupInReservation(pre.lcHistory, userTxtRaw);
  const draftHolderCorrectionActive =
    activeCreateFlow &&
    !modifyExecutionActive &&
    !hasConfirmedBookingContext &&
    hasDominantDraftProposalContext(pre.st) &&
    (hasDraftHolderCorrectionIntent(userTxtRaw) || draftHolderCorrectionFollowup);
  if (draftHolderCorrectionActive) {
    const holderCandidate = resolveDraftHolderCandidate(userTxtRaw, pre.lang, {
      allowBareName: draftHolderCorrectionFollowup,
    });
    if (!holderCandidate) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: {
          ...(pre.st?.reservationSlots || {}),
          ...createDraftConsistency.sanitizedSlots,
          locale: pre.lang,
        },
        conversationFocus: buildConversationFocus("create"),
        activeReservationContext: buildDraftReservationContext(pendingCreateProposal ? "quoted" : "collecting"),
        activeFlow: "reservation",
        desiredAction: "create",
        lastCategory: "reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildAskDraftHolderName(pre.lang);
      return {
        finalText,
        nextCategory: "reservation",
        nextSlots: createDraftConsistency.sanitizedSlots,
        needsSupervision,
        graphResult,
      };
    }

    const updatedHolderSnapshot = {
      ...createDraftConsistency.sanitizedSlots,
      guestName: holderCandidate,
      locale: pre.lang,
    } as ReservationSlotsStrict;
    const shouldQuoteUpdatedHolder =
      Boolean(updatedHolderSnapshot.checkIn && updatedHolderSnapshot.checkOut && updatedHolderSnapshot.roomType && updatedHolderSnapshot.numGuests) &&
      (pendingCreateProposal || isCreateStateReadyForQuote(updatedHolderSnapshot));

    if (shouldQuoteUpdatedHolder) {
      const holderQuoteResult = await finalizeDeterministicCreateProposal({
        pre,
        availabilityPre,
        slots: updatedHolderSnapshot,
        checkIn: updatedHolderSnapshot.checkIn!,
        checkOut: updatedHolderSnapshot.checkOut!,
      });
      finalText = holderQuoteResult.finalText;
      return {
        finalText,
        nextCategory: "reservation",
        nextSlots: holderQuoteResult.nextSlots,
        needsSupervision: needsSupervision || holderQuoteResult.needsHandoff,
        graphResult,
      };
    }

    await persistCreateDraft(pre, updatedHolderSnapshot);
    const postHolderMissingField = getNextCreateFlowMissingField(updatedHolderSnapshot);
    finalText = postHolderMissingField
      ? buildCreateFlowPrompt(pre.lang, postHolderMissingField, pre.msg.channel, updatedHolderSnapshot)
      : buildQuotedCreateConfirmClarification(pre.lang);
    return {
      finalText,
      nextCategory: "reservation",
      nextSlots: updatedHolderSnapshot,
      needsSupervision,
      graphResult,
    };
  }
  if (
    (hasConversationalGuestName || hasCreateDraftGuestName) &&
    createQuoteTurnEligible &&
    !modifyExecutionActive &&
    (!hasConfirmedBookingContext || additionalReservationCreateFlow) &&
    !pendingCreateProposal &&
    !nextCreateMissingField &&
    isCreateStateReadyForQuote(createDraftConsistency.sanitizedSlots)
  ) {
    const readyCreateCheckIn = createDraftConsistency.sanitizedSlots.checkIn;
    const readyCreateCheckOut = createDraftConsistency.sanitizedSlots.checkOut;
    const readyCreateDateCoherence = assessReservationDateCoherence(readyCreateCheckIn, readyCreateCheckOut);
    if (readyCreateDateCoherence && !readyCreateDateCoherence.ok) {
      finalText = buildInvalidReservationDatesReply(pre.lang, readyCreateDateCoherence.reason);
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
    }
    const readyCreateResult = await finalizeDeterministicCreateProposal({
      pre,
      availabilityPre,
      slots: createDraftConsistency.sanitizedSlots,
      checkIn: readyCreateCheckIn!,
      checkOut: readyCreateCheckOut!,
    });
    finalText = readyCreateResult.finalText;
    nextSlots = readyCreateResult.nextSlots;
    return { finalText, nextCategory: "reservation", nextSlots, needsSupervision: needsSupervision || readyCreateResult.needsHandoff, graphResult };
  }
  if (pendingCreateProposal && !modifyExecutionActive) {
    const trimmedQuotedReply = String(pre.msg.content || "").trim();
    const normalizedQuotedReply = normalizeReferenceText(trimmedQuotedReply);
    const quotedReplyHasConfirmWord = /\b(confirmar|confirmo|confirm)\b/.test(normalizedQuotedReply);
    const strictQuotedConfirmation = isStrictCreateProposalConfirmation(trimmedQuotedReply);
    const quotedReplyIsNegative = isQuotedCreateNegativeReply(trimmedQuotedReply);
    const quotedReplyIsBareAffirmative =
      isPureAffirmative(trimmedQuotedReply, pre.lang) ||
      /\b(ok|okay|dale|listo|de acuerdo|sure)\b/.test(normalizedQuotedReply);

    if (quotedReplyIsNegative) {
      const pausedDraft = mergeReservationSlots(pre.st?.reservationSlots, nextSlots);
      await persistCreateDraft(pre, pausedDraft);
      finalText = buildQuotedCreateProposalPausedReply(pre.lang);
      return { finalText, nextCategory: "reservation", nextSlots: pausedDraft, needsSupervision, graphResult };
    }

    if (!strictQuotedConfirmation && quotedReplyHasConfirmWord) {
      finalText = buildQuotedCreateConfirmClarification(pre.lang);
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
    }

    if (!strictQuotedConfirmation && quotedReplyIsBareAffirmative) {
      finalText = pre.lang === "es"
        ? "Ya tengo la propuesta lista. Para emitir la reserva respondé “CONFIRMAR”."
        : pre.lang === "pt"
          ? "Já tenho a proposta pronta. Para emitir a reserva, responda “CONFIRMAR”."
          : "I already have the proposal ready. To issue the booking, reply **CONFIRMAR**.";
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
    }

    if (!strictQuotedConfirmation) {
      const quotedTurnSlots = extractSlotsFromText(trimmedQuotedReply, pre.lang);
      const quotedTurnNormalizedReply = normalizeReferenceText(trimmedQuotedReply);
      const quotedTurnWeekdayIndex: Record<string, number> = {
        domingo: 0,
        sunday: 0,
        lunes: 1,
        monday: 1,
        martes: 2,
        tuesday: 2,
        miercoles: 3,
        wednesday: 3,
        jueves: 4,
        thursday: 4,
        viernes: 5,
        friday: 5,
        sabado: 6,
        saturday: 6,
      };
      const quotedTurnDirectWeekdayMatch = quotedTurnNormalizedReply.match(
        /\b(domingo|sunday|lunes|monday|martes|tuesday|miercoles|wednesday|jueves|thursday|viernes|friday|sabado|saturday)\b\s*(?:al|a|y|and)\s*\b(domingo|sunday|lunes|monday|martes|tuesday|miercoles|wednesday|jueves|thursday|viernes|friday|sabado|saturday)\b/
      );
      const quotedTurnDirectWeekdayRange = (() => {
        if (!quotedTurnDirectWeekdayMatch) return {} as { checkIn?: string; checkOut?: string };
        const startWeekday = quotedTurnWeekdayIndex[quotedTurnDirectWeekdayMatch[1]];
        const endWeekday = quotedTurnWeekdayIndex[quotedTurnDirectWeekdayMatch[2]];
        if (typeof startWeekday !== "number" || typeof endWeekday !== "number") return {};
        const baseIso = new Date().toISOString().slice(0, 10);
        const checkIn = firstWeekdayOnOrAfter(baseIso, startWeekday);
        const checkOut = checkIn ? firstWeekdayStrictlyAfter(checkIn, endWeekday) : undefined;
        return checkIn && checkOut ? { checkIn, checkOut } : {};
      })();
      const quotedTurnSupportedDates = await extractSupportedTemporalDateRange(trimmedQuotedReply, pre.lang);
      const quotedTurnRelativeWeekendRange = extractRelativeWeekendDateRange(trimmedQuotedReply);
      const quotedTurnRelativeWeekdayRange = extractRelativeWeekdayRange(trimmedQuotedReply);
      const quotedTurnSingleRelativeDate = extractRelativeWeekdayDate(trimmedQuotedReply);
      const quotedTurnResolvedDates =
        quotedTurnSupportedDates.checkIn && quotedTurnSupportedDates.checkOut
          ? quotedTurnSupportedDates
          : quotedTurnRelativeWeekendRange.checkIn && quotedTurnRelativeWeekendRange.checkOut
            ? quotedTurnRelativeWeekendRange
            : quotedTurnDirectWeekdayRange.checkIn && quotedTurnDirectWeekdayRange.checkOut
              ? quotedTurnDirectWeekdayRange
              : quotedTurnRelativeWeekdayRange.checkIn && quotedTurnRelativeWeekdayRange.checkOut
                ? quotedTurnRelativeWeekdayRange
                : quotedTurnSupportedDates.checkIn || quotedTurnSupportedDates.checkOut
                  ? quotedTurnSupportedDates
                  : quotedTurnSingleRelativeDate;
      const quotedTurnAnchoredDates = anchorCreateRelativeDateToContext(
        pre,
        trimmedQuotedReply,
        quotedTurnResolvedDates,
        nextSlots
      );
      const quotedProposalCorrectionSlots = mergeReservationSlots(
        pre.st?.reservationSlots,
        nextSlots,
        quotedTurnSlots,
        quotedTurnAnchoredDates
      );
      const hasQuotedProposalCorrection = Boolean(
        quotedTurnSlots.roomType ||
        quotedTurnSlots.numGuests ||
        quotedTurnSupportedDates.checkIn ||
        quotedTurnSupportedDates.checkOut ||
        quotedTurnRelativeWeekendRange.checkIn ||
        quotedTurnRelativeWeekendRange.checkOut ||
        quotedTurnDirectWeekdayRange.checkIn ||
        quotedTurnDirectWeekdayRange.checkOut ||
        quotedTurnRelativeWeekdayRange.checkIn ||
        quotedTurnRelativeWeekdayRange.checkOut ||
        quotedTurnSingleRelativeDate.checkIn ||
        quotedTurnSingleRelativeDate.checkOut
      );
      const hasQuotedProposalDateCorrection = Boolean(
        quotedTurnSupportedDates.checkIn ||
        quotedTurnSupportedDates.checkOut ||
        quotedTurnRelativeWeekendRange.checkIn ||
        quotedTurnRelativeWeekendRange.checkOut ||
        quotedTurnDirectWeekdayRange.checkIn ||
        quotedTurnDirectWeekdayRange.checkOut ||
        quotedTurnRelativeWeekdayRange.checkIn ||
        quotedTurnRelativeWeekdayRange.checkOut ||
        quotedTurnSingleRelativeDate.checkIn ||
        quotedTurnSingleRelativeDate.checkOut
      );

      if (hasQuotedProposalCorrection) {
        const quotedDraftConsistency = validateCreateDraftConsistency(pre.lang, quotedProposalCorrectionSlots);
        if (!quotedDraftConsistency.valid) {
          await persistCreateDraftSnapshot(pre, quotedDraftConsistency.sanitizedSlots);
          finalText = quotedDraftConsistency.message;
          return {
            finalText,
            nextCategory: "reservation",
            nextSlots: { ...quotedDraftConsistency.sanitizedSlots },
            needsSupervision,
            graphResult,
          };
        }
        if (!isCreateStateReadyForQuote(quotedDraftConsistency.sanitizedSlots)) {
          const missingField = getNextCreateFlowMissingField(quotedDraftConsistency.sanitizedSlots);
          await persistCreateDraft(pre, quotedDraftConsistency.sanitizedSlots);
          finalText = missingField
            ? buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, quotedDraftConsistency.sanitizedSlots)
            : buildQuotedCreateConfirmClarification(pre.lang);
          return {
            finalText,
            nextCategory: "reservation",
            nextSlots: quotedDraftConsistency.sanitizedSlots,
            needsSupervision,
            graphResult,
          };
        }

        const requoteCheckIn = quotedDraftConsistency.sanitizedSlots.checkIn;
        const requoteCheckOut = quotedDraftConsistency.sanitizedSlots.checkOut;
        if (hasQuotedProposalDateCorrection && requoteCheckIn && requoteCheckOut) {
          const requoteCoherence = assessReservationDateCoherence(requoteCheckIn, requoteCheckOut);
          if (requoteCoherence && !requoteCoherence.ok) {
            finalText = buildInvalidReservationDatesReply(pre.lang, requoteCoherence.reason);
            return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
          }
          const requoteResult = await finalizeDeterministicCreateProposal({
            pre,
            availabilityPre,
            slots: quotedDraftConsistency.sanitizedSlots,
            checkIn: requoteCheckIn,
            checkOut: requoteCheckOut,
          });
          finalText = requoteResult.finalText;
          nextSlots = requoteResult.nextSlots;
          return {
            finalText,
            nextCategory: "reservation",
            nextSlots,
            needsSupervision: needsSupervision || requoteResult.needsHandoff,
            graphResult,
          };
        }

        await persistCreateDraft(pre, quotedDraftConsistency.sanitizedSlots);
        nextSlots = quotedDraftConsistency.sanitizedSlots;
      }
    }
  }
  if (
    looksExplicitNewReservation &&
    !hasConfirmedBookingContext &&
    !!nextCreateMissingField &&
    (
      createDraftConsistency.sanitizedSlots.checkIn ||
      createDraftConsistency.sanitizedSlots.checkOut ||
      createDraftConsistency.sanitizedSlots.numGuests ||
      createDraftConsistency.sanitizedSlots.roomType
    )
  ) {
    labC05Decision(pre, "general_new_create", () => ["collect", resolution, null, nextCreateMissingField]);
    await persistCreateDraft(pre, createDraftConsistency.sanitizedSlots);
    nextCategory = "reservation";
    return {
      finalText: buildCreateFlowPrompt(pre.lang, nextCreateMissingField, pre.msg.channel, createDraftConsistency.sanitizedSlots),
      nextCategory,
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }
  const turnExtractedCreateSlots = extractSlotsFromText(String(pre.msg.content || ""), pre.lang);
  const turnHasNewCreateData = Boolean(
    turnExtractedCreateSlots.checkIn ||
    turnExtractedCreateSlots.checkOut ||
    turnExtractedCreateSlots.roomType ||
    turnExtractedCreateSlots.numGuests ||
    looksLikeName(String(pre.msg.content || ""))
  );
  const verifyPendingActive =
    Boolean((pre.st as any)?.pendingAvailabilityVerification) ||
    askedToVerifyAvailability(pre.lcHistory, pre.lang);
  const turnWantsCreateContinuation =
    isPureAffirmative(userTxtRaw, pre.lang) ||
    /\b(continuar|seguir|dale|ok|listo)\b/i.test(userTxtRaw);
  if (
    activeCreateFlow &&
    !looksExplicitNewReservation &&
    nextCreateMissingField &&
    turnHasNewCreateData
  ) {
    labC05Decision(pre, "general_create_continuation", () => ["collect", resolution, null, nextCreateMissingField]);
    await persistCreateDraft(pre, createDraftConsistency.sanitizedSlots);
    nextCategory = "reservation";
    return {
      finalText: buildCreateFlowPrompt(pre.lang, nextCreateMissingField, pre.msg.channel, createDraftConsistency.sanitizedSlots),
      nextCategory,
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }
  if (
    activeCreateFlow &&
    !looksExplicitNewReservation &&
    nextCreateMissingField &&
    !turnHasNewCreateData &&
    turnWantsCreateContinuation &&
    !verifyPendingActive
  ) {
    labC05Decision(pre, "general_create_affirmative", () => ["collect", resolution, null, nextCreateMissingField]);
    await persistCreateDraft(pre, createDraftConsistency.sanitizedSlots);
    nextCategory = "reservation";
    return {
      finalText: buildCreateFlowPrompt(pre.lang, nextCreateMissingField, pre.msg.channel, createDraftSlots),
      nextCategory,
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }
  if (
    !pre.inModifyMode &&
    !hasConfirmedBookingContext &&
    /^\s*\d{1,2}\s*$/.test(userTxtRaw) &&
    (pre.st?.activeFlow === "reservation" || pre.st?.desiredAction === "create" || pre.prevCategory === "reservation") &&
    reservationRoomType &&
    reservationCheckIn &&
    reservationCheckOut &&
    reservationGuests &&
    !isSafeGuestName(reservationGuestName || "")
  ) {
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      reservationSlots: {
        ...(pre.st?.reservationSlots || {}),
        roomType: reservationRoomType,
        checkIn: reservationCheckIn,
        checkOut: reservationCheckOut,
        numGuests: String(reservationGuests),
        locale: pre.lang,
      },
      conversationFocus: buildConversationFocus("create"),
      activeReservationContext: buildDraftReservationContext("collecting"),
      activeFlow: "reservation",
      desiredAction: "create",
      salesStage: "qualify",
      lastCategory: "reservation",
      updatedBy: "ai",
    } as any);
    nextCategory = "reservation";
    return { finalText: buildAskGuestName(pre.lang), nextCategory, nextSlots, needsSupervision, graphResult };
  }
  // Pedido de enviar copia por email (soporta 'enviá', 'enviame', 'mandame', etc.)
  const emailAskRE = /((envi|mand)(?:ar|a|á|ame|áme)?\b[^\n]*\b(copia|copy)[^\n]*\b(correo|e-?mail|email))|send\b[^\n]*copy[^\n]*email/i;
  const emailRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  if (emailAskRE.test(userTxtRaw)) {
    const explicitEmail = userTxtRaw.match(emailRegex)?.[0];
    const email = explicitEmail || undefined;
    if (!email) {
      finalText = pre.lang === "es"
        ? "¿A qué correo te la envío?"
        : pre.lang === "pt"
          ? "Para qual e-mail devo enviar?"
          : "Which email should I send it to?";
      return { finalText, nextCategory: "send_email_copy", nextSlots, needsSupervision, graphResult };
    }
    const toDDMMYYYY = (iso?: string) => {
      if (!iso) return iso;
      const m = iso.match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
    };
    const { sendReservationCopy } = await import("@/lib/email/sendReservationCopy");
    const summary = {
      guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
      roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
      checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
      checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
      numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
      reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
      locale: pre.lang,
    } as any;
    if (summary.checkIn) summary.displayCheckIn = toDDMMYYYY(summary.checkIn);
    if (summary.checkOut) summary.displayCheckOut = toDDMMYYYY(summary.checkOut);
    let attempt = 0; let sentOK = false; let lastErr: any;
    while (attempt < 2 && !sentOK) {
      try {
        await sendReservationCopy({ hotelId: pre.msg.hotelId, to: email, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
        sentOK = true;
      } catch (err) {
        lastErr = err; attempt++; if (attempt < 2) await new Promise(r => setTimeout(r, 150));
      }
    }
    if (sentOK) {
      finalText = pre.lang === "es"
        ? `Listo, te envié una copia por email a ${email}.`
        : pre.lang === "pt"
          ? `Pronto, enviei uma cópia por e-mail para ${email}.`
          : `Done, I sent a copy by email to ${email}.`;
      return { finalText, nextCategory: "send_email_copy", nextSlots, needsSupervision, graphResult };
    }
    const rawMsg = (lastErr as any)?.message || String(lastErr || '');
    const isNotConfigured = /not configured|smtpHost/i.test(rawMsg);
    console.warn('[email-copy][retry-fail]', rawMsg, { isNotConfigured });
    finalText = isNotConfigured
      ? (pre.lang === 'es'
        ? 'Aún no está configurado el envío de correos. ¿Querés dar otro email o lo derivo a recepción?'
        : pre.lang === 'pt'
          ? 'O envio de e-mails não está configurado ainda. Quer informar outro e-mail ou encaminho à recepção?'
          : 'Email sending is not configured. Would you like another address or escalate to reception?')
      : (pre.lang === 'es'
        ? 'No pude enviarlo ahora. ¿Querés que lo intente de nuevo o lo derivo a recepción?'
        : pre.lang === 'pt'
          ? 'Não consegui enviar agora. Quer que eu tente novamente ou encaminho à recepção?'
          : "I couldn't send it now. Should I retry or escalate to reception?");
    // No escalamos todavía: el usuario decide.
    return { finalText, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
  }

  // Detección ligera de pedido de envío por email SIN la palabra 'copia',
  // siempre que haya una reserva reciente y el usuario provea un email o lo pida claramente.
  {
    const emailLightRegex = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
    const hasEmailAddr = emailLightRegex.test(userTxtRaw);
    // Verbos comunes de pedir envío + mención a correo/email aunque sin 'copia'
    const lightVerb = /(envi|mand|pas|compart)[a-záéíóú]*|send|mail\s*me/i.test(userTxtRaw);
    const mentionsEmailWord = /correo|e-?mail|email|mail/i.test(userTxtRaw);
    const recentReservationMention = hasRecentReservationMention(pre);
    // Condición: no coincidió el regex estricto anterior, pero hay email en el texto (o se menciona email) + verbo de envío + contexto de reserva
    if (!emailAskRE.test(userTxtRaw) && recentReservationMention && lightVerb && (hasEmailAddr || mentionsEmailWord)) {
      const explicitEmail = userTxtRaw.match(emailLightRegex)?.[0];
      if (!explicitEmail) {
        const ask = pre.lang === 'es'
          ? '¿A qué correo te la envío?'
          : pre.lang === 'pt'
            ? 'Para qual e-mail devo enviar?'
            : 'Which email should I send it to?';
        return { finalText: ask, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
      }
      const toDDMMYYYY = (iso?: string) => {
        if (!iso) return iso; const m = iso.match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
      };
      const { sendReservationCopy } = await import('@/lib/email/sendReservationCopy');
      const summary = {
        guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
        roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
        checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
        checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
        numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
        reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
        locale: pre.lang,
      } as any;
      if (summary.checkIn) summary.displayCheckIn = toDDMMYYYY(summary.checkIn);
      if (summary.checkOut) summary.displayCheckOut = toDDMMYYYY(summary.checkOut);
      let attempt = 0; let sentOK = false; let lastErr: any;
      while (attempt < 2 && !sentOK) {
        try {
          await sendReservationCopy({ hotelId: pre.msg.hotelId, to: explicitEmail, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
          sentOK = true;
        } catch (err) { lastErr = err; attempt++; if (attempt < 2) await new Promise(r => setTimeout(r, 150)); }
      }
      if (sentOK) {
        const ok = pre.lang === 'es'
          ? `Listo, te envié una copia por email a ${explicitEmail}.`
          : pre.lang === 'pt'
            ? `Pronto, enviei uma cópia por e-mail para ${explicitEmail}.`
            : `Done, I sent a copy by email to ${explicitEmail}.`;
        return { finalText: ok, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
      }
      const rawMsg = (lastErr as any)?.message || String(lastErr || '');
      const isNotConfigured = /not configured|smtpHost/i.test(rawMsg);
      console.warn('[email-copy-light][retry-fail]', rawMsg, { isNotConfigured });
      const fail = isNotConfigured
        ? (pre.lang === 'es'
          ? 'Aún no está configurado el envío de correos. ¿Querés dar otro email o lo derivo a recepción?'
          : pre.lang === 'pt'
            ? 'O envio de e-mails não está configurado ainda. Quer informar outro e-mail ou encaminho à recepção?'
            : 'Email sending is not configured. Would you like another address or escalate to reception?')
        : (pre.lang === 'es'
          ? 'No pude enviarlo ahora. ¿Querés que lo intente de nuevo o lo derivo a recepción?'
          : pre.lang === 'pt'
            ? 'Não consegui enviar agora. Quer que eu tente novamente ou encaminho à recepção?'
            : "I couldn't send it now. Should I retry or escalate to reception?");
      return { finalText: fail, nextCategory: 'send_email_copy', nextSlots, needsSupervision, graphResult };
    }
  }

  // Pedido de enviar copia por WhatsApp (cuando el usuario lo pide explícitamente)
  // Regex principal (requiere mención de 'copia' o 'copy')
  const waAskRE = /((envi|mand)[a-záéíóú]*\b[^\n]*\b(copia|copy)[^\n]*\b(whats?app|whas?tapp|wasap|wpp)|pued(?:es|e|o|en|an|ís|es)?\s+enviar\b[^\n]*\b(copia|copy)[^\n]*\b(whats?app|whas?tapp|wasap|wpp)|send\b[^\n]*copy[^\n]*(whats?app|whas?tapp))/i;
  // Soporta más conjugaciones: "enviás", "envias", "mandás", "mandas", y variantes con "podés/podes/puedes enviar"
  // NEW: Detección ligera de "compartir/pasar/mandar" SIN la palabra "copia" cuando el contexto previo tiene una reserva confirmada
  {
    const waLightAskRE = /(compart(?:i(?:r|rla|rme|ime|ila|ila)?|e(?:s|la)?)|pasa(?:la|mela)?|manda(?:la|mela)?|envia(?:la|mela)?|send|share)[^\n]{0,80}?\b(?:por|via|en|no|on)?\s*(whats?app|whas?tapp|wasap|wpp)\b/i;
    const recentReservationMention = hasRecentReservationMention(pre);
    if (!waAskRE.test(userTxtRaw) && waLightAskRE.test(userTxtRaw) && (pre.st?.lastReservation || recentReservationMention)) {
      // Reutilizamos la misma lógica de envío que el bloque principal (duplicada para aislar cambios mínimos)
      const jidFromGuest = (pre.msg.guestId || '').includes('@s.whatsapp.net') ? pre.msg.guestId : undefined;
      const jidFromConv = (pre.conversationId || '').split('whatsapp-')[1];
      const jid = jidFromGuest || (jidFromConv && /@s\.whatsapp\.net$/.test(jidFromConv) ? jidFromConv : undefined);
      if (!jid) {
        const phoneInline = userTxtRaw.match(/(\+?\d[\d\s\-().]{6,}\d)/);
        if (phoneInline) {
          const attempt = normalizeWA(phoneInline[1]);
          if (attempt.normalized) {
            const digitsInline = attempt.normalized.replace(/\D/g, '');
            const jidInline = `${digitsInline}@s.whatsapp.net`;
            try {
              const { sendReservationCopyWA } = await import('@/lib/whatsapp/sendReservationCopyWA');
              const { isWhatsAppReady } = await import('@/lib/adapters/whatsappBaileysAdapter');
              const { publishSendReservationCopy } = await import('@/lib/whatsapp/dispatch');
              const summary = {
                guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
                roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
                checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
                checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
                numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
                reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
                locale: pre.lang,
              } as any;
              if (isWhatsAppReady()) {
                await sendReservationCopyWA({ hotelId: pre.msg.hotelId, toJid: jidInline, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
              } else {
                const { published, requestId } = await publishSendReservationCopy({ hotelId: pre.msg.hotelId, toJid: jidInline, conversationId: pre.conversationId, channel: pre.msg.channel, summary });
                if (!published) throw Object.assign(new Error('Remote dispatch publish failed'), { code: 'WA_REMOTE_DISPATCH_FAILED' });
                // Esperar ACK breve (optimista)
                if (requestId) {
                  const { redis } = await import('@/lib/services/redis');
                  const started = Date.now();
                  while (Date.now() - started < 1200) {
                    const ack = await redis.get(`wa:ack:${requestId}`);
                    if (ack) break;
                    await new Promise(r => setTimeout(r, 120));
                  }
                }
              }
              const display = attempt.normalized.startsWith('+') ? attempt.normalized : `+${digitsInline}`;
              finalText = pre.lang === 'es'
                ? `Listo, te envié la reserva por WhatsApp al ${display}.`
                : pre.lang === 'pt'
                  ? `Pronto, enviei a reserva pelo WhatsApp para ${display}.`
                  : `Done, I sent the booking via WhatsApp to ${display}.`;
              return { finalText, nextCategory: 'send_whatsapp_copy', nextSlots, needsSupervision, graphResult };
            } catch (e) {
              const code = (e as any)?.code;
              console.warn('[wa-copy-light] inline error:', (e as any)?.message || e, code ? { code } : '');
              if (code !== 'WA_NOT_READY') {
                needsSupervision = true;
              }
              finalText = pre.lang === 'es'
                ? (code === 'WA_NOT_READY' ? 'Aún estoy inicializando WhatsApp. Probá de nuevo en unos segundos.' : 'No pude enviar por WhatsApp ahora. Un recepcionista te contactará.')
                : pre.lang === 'pt'
                  ? (code === 'WA_NOT_READY' ? 'Ainda estou inicializando o WhatsApp. Tente novamente em alguns segundos.' : 'Não consegui enviar pelo WhatsApp agora. Um recepcionista vai te contatar.')
                  : (code === 'WA_NOT_READY' ? 'WhatsApp is still initializing. Please try again in a few seconds.' : 'I couldn\'t send via WhatsApp now. A receptionist will reach out.');
              return { finalText, nextCategory: 'send_whatsapp_copy', nextSlots, needsSupervision, graphResult };
            }
          }
        }
        finalText = pre.lang === 'es'
          ? '¿A qué número de WhatsApp te la envío? (solo dígitos con código de país)'
          : pre.lang === 'pt'
            ? 'Para qual número do WhatsApp devo enviar? (somente dígitos com código do país)'
            : 'Which WhatsApp number should I send it to? (digits with country code)';
        return { finalText, nextCategory: 'send_whatsapp_copy', nextSlots, needsSupervision, graphResult };
      }
      try {
        const { sendReservationCopyWA } = await import('@/lib/whatsapp/sendReservationCopyWA');
        const { isWhatsAppReady } = await import('@/lib/adapters/whatsappBaileysAdapter');
        const { publishSendReservationCopy } = await import('@/lib/whatsapp/dispatch');
        const summary = {
          guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
          roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
          checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
          checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
          numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
          reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
          locale: pre.lang,
        } as any;
        if (isWhatsAppReady()) {
          await sendReservationCopyWA({ hotelId: pre.msg.hotelId, toJid: jid, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
        } else {
          const { published, requestId } = await publishSendReservationCopy({ hotelId: pre.msg.hotelId, toJid: jid, conversationId: pre.conversationId, channel: pre.msg.channel, summary });
          if (!published) throw Object.assign(new Error('Remote dispatch publish failed'), { code: 'WA_REMOTE_DISPATCH_FAILED' });
          if (requestId) {
            const { redis } = await import('@/lib/services/redis');
            const started = Date.now();
            while (Date.now() - started < 1200) {
              const ack = await redis.get(`wa:ack:${requestId}`);
              if (ack) break;
              await new Promise(r => setTimeout(r, 120));
            }
          }
        }
        finalText = pre.lang === 'es'
          ? 'Listo, te envié la reserva por WhatsApp.'
          : pre.lang === 'pt'
            ? 'Pronto, enviei a reserva pelo WhatsApp.'
            : 'Done, I sent the booking via WhatsApp.';
        return { finalText, nextCategory: 'send_whatsapp_copy', nextSlots, needsSupervision, graphResult };
      } catch (e) {
        const code = (e as any)?.code;
        console.warn('[wa-copy-light] error:', (e as any)?.message || e, code ? { code } : '');
        if (code !== 'WA_NOT_READY') {
          needsSupervision = true;
        }
        finalText = pre.lang === 'es'
          ? (code === 'WA_NOT_READY' ? 'Aún estoy inicializando WhatsApp. Probá de nuevo en unos segundos.' : 'No pude enviar por WhatsApp ahora. Un recepcionista te contactará.')
          : pre.lang === 'pt'
            ? (code === 'WA_NOT_READY' ? 'Ainda estou inicializando o WhatsApp. Tente novamente em alguns segundos.' : 'Não consegui enviar pelo WhatsApp agora. Um recepcionista vai te contatar.')
            : (code === 'WA_NOT_READY' ? 'WhatsApp is still initializing. Please try again in a few seconds.' : 'I couldn\'t send via WhatsApp now. A receptionist will reach out.');
        return { finalText, nextCategory: 'send_whatsapp_copy', nextSlots, needsSupervision, graphResult };
      }
    }
  }
  // (waAskRE ya definido arriba)
  if (waAskRE.test(userTxtRaw)) {
    // Derivar JID desde guestId (formato normalizado) o del conversationId
    // Esperamos algo como "<phone>@s.whatsapp.net" en guestId para conversaciones de WA
    const jidFromGuest = (pre.msg.guestId || "").includes("@s.whatsapp.net") ? pre.msg.guestId : undefined;
    const jidFromConv = (pre.conversationId || "").split("whatsapp-")[1];
    const jid = jidFromGuest || (jidFromConv && /@s\.whatsapp\.net$/.test(jidFromConv) ? jidFromConv : undefined);
    if (!jid) {
      // Si el usuario incluyó el número en el mismo mensaje, úsalo directamente
      const phoneInline = userTxtRaw.match(/(\+?\d[\d\s\-().]{6,}\d)/);
      if (phoneInline) {
        const attempt = normalizeWA(phoneInline[1]);
        if (attempt.normalized) {
          const digitsInline = attempt.normalized.replace(/\D/g, "");
          const jidInline = `${digitsInline}@s.whatsapp.net`;
          try {
            const { sendReservationCopyWA } = await import("@/lib/whatsapp/sendReservationCopyWA");
            const { isWhatsAppReady } = await import('@/lib/adapters/whatsappBaileysAdapter');
            const { publishSendReservationCopy } = await import('@/lib/whatsapp/dispatch');
            const summary = {
              guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
              roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
              checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
              checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
              numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
              reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
              locale: pre.lang,
            } as any;
            if (isWhatsAppReady()) {
              await sendReservationCopyWA({ hotelId: pre.msg.hotelId, toJid: jidInline, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
            } else {
              const { published, requestId } = await publishSendReservationCopy({ hotelId: pre.msg.hotelId, toJid: jidInline, conversationId: pre.conversationId, channel: pre.msg.channel, summary });
              if (!published) throw Object.assign(new Error('Remote dispatch publish failed'), { code: 'WA_REMOTE_DISPATCH_FAILED' });
              if (requestId) {
                const { redis } = await import('@/lib/services/redis');
                const started = Date.now();
                while (Date.now() - started < 1200) {
                  const ack = await redis.get(`wa:ack:${requestId}`);
                  if (ack) break;
                  await new Promise(r => setTimeout(r, 120));
                }
              }
            }
            const display = attempt.normalized.startsWith('+') ? attempt.normalized : `+${digitsInline}`;
            finalText = pre.lang === "es"
              ? `Listo, te envié una copia por WhatsApp al ${display}.`
              : pre.lang === "pt"
                ? `Pronto, enviei uma cópia pelo WhatsApp para ${display}.`
                : `Done, I sent a copy via WhatsApp to ${display}.`;
            return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
          } catch (e) {
            const code = (e as any)?.code;
            console.warn('[wa-copy] inline error:', (e as any)?.message || e, code ? { code } : "");
            if (code !== 'WA_NOT_READY') {
              needsSupervision = true;
            }
            finalText = pre.lang === "es"
              ? (code === "WA_NOT_READY" ? "Aún estoy inicializando WhatsApp. Probá de nuevo en unos segundos." : "No pude enviar por WhatsApp ahora. Un recepcionista te contactará.")
              : pre.lang === "pt"
                ? (code === "WA_NOT_READY" ? "Ainda estou inicializando o WhatsApp. Tente novamente em alguns segundos." : "Não consegui enviar pelo WhatsApp agora. Um recepcionista vai te contatar.")
                : (code === "WA_NOT_READY" ? "WhatsApp is still initializing. Please try again in a few seconds." : "I couldn't send via WhatsApp now. A receptionist will reach out.");
            return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
          }
        }
      }
      // Si no hay JID ni teléfono inline válido, pedir el número
      finalText = pre.lang === "es"
        ? "¿A qué número de WhatsApp te la envío? (solo dígitos con código de país)"
        : pre.lang === "pt"
          ? "Para qual número do WhatsApp devo enviar? (somente dígitos com código do país)"
          : "Which WhatsApp number should I send it to? (digits with country code)";
      return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
    }
    try {
      const { sendReservationCopyWA } = await import("@/lib/whatsapp/sendReservationCopyWA");
      const { isWhatsAppReady } = await import('@/lib/adapters/whatsappBaileysAdapter');
      const { publishSendReservationCopy } = await import('@/lib/whatsapp/dispatch');
      const summary = {
        guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
        roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
        checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
        checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
        numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
        reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
        locale: pre.lang,
      } as any;
      if (isWhatsAppReady()) {
        await sendReservationCopyWA({ hotelId: pre.msg.hotelId, toJid: jid, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
      } else {
        const { published, requestId } = await publishSendReservationCopy({ hotelId: pre.msg.hotelId, toJid: jid, conversationId: pre.conversationId, channel: pre.msg.channel, summary });
        if (!published) throw Object.assign(new Error('Remote dispatch publish failed'), { code: 'WA_REMOTE_DISPATCH_FAILED' });
        if (requestId) {
          const { redis } = await import('@/lib/services/redis');
          const started = Date.now();
          while (Date.now() - started < 1200) {
            const ack = await redis.get(`wa:ack:${requestId}`);
            if (ack) break;
            await new Promise(r => setTimeout(r, 120));
          }
        }
      }
      finalText = pre.lang === "es"
        ? "Listo, te envié una copia por WhatsApp."
        : pre.lang === "pt"
          ? "Pronto, enviei uma cópia pelo WhatsApp."
          : "Done, I sent a copy via WhatsApp.";
      return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
    } catch (e) {
      const code = (e as any)?.code;
      console.warn("[wa-copy] error:", (e as any)?.message || e, code ? { code } : "");
      if (code !== 'WA_NOT_READY') {
        needsSupervision = true;
      }
      finalText = pre.lang === "es"
        ? (code === "WA_NOT_READY" ? "Aún estoy inicializando WhatsApp. Probá de nuevo en unos segundos." : "No pude enviar por WhatsApp ahora. Un recepcionista te contactará.")
        : pre.lang === "pt"
          ? (code === "WA_NOT_READY" ? "Ainda estou inicializando o WhatsApp. Tente novamente em alguns segundos." : "Não consegui enviar pelo WhatsApp agora. Um recepcionista vai te contatar.")
          : (code === "WA_NOT_READY" ? "WhatsApp is still initializing. Please try again in a few seconds." : "I couldn't send via WhatsApp now. A receptionist will reach out.");
      return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
    }
  }

  // Follow-up: turno siguiente a "¿a qué número?" → detectar teléfono y enviar por WhatsApp
  if (pre.prevCategory === "send_whatsapp_copy") {
    const phoneMatch = userTxtRaw.match(/(\+?\d[\d\s\-().]{6,}\d)/);
    if (phoneMatch) {
      const digits = phoneMatch[1].replace(/\D/g, "");
      if (digits.length >= 6) {
        const jid = `${digits}@s.whatsapp.net`;
        try {
          const { sendReservationCopyWA } = await import("@/lib/whatsapp/sendReservationCopyWA");
          const { isWhatsAppReady } = await import('@/lib/adapters/whatsappBaileysAdapter');
          const { publishSendReservationCopy } = await import('@/lib/whatsapp/dispatch');
          const summary = {
            guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
            roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
            checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
            checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
            numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
            reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
            locale: pre.lang,
          } as any;
          if (isWhatsAppReady()) {
            await sendReservationCopyWA({ hotelId: pre.msg.hotelId, toJid: jid, summary, conversationId: pre.conversationId, channel: pre.msg.channel });
          } else {
            const { published, requestId } = await publishSendReservationCopy({ hotelId: pre.msg.hotelId, toJid: jid, conversationId: pre.conversationId, channel: pre.msg.channel, summary });
            if (!published) throw Object.assign(new Error('Remote dispatch publish failed'), { code: 'WA_REMOTE_DISPATCH_FAILED' });
            if (requestId) {
              const { redis } = await import('@/lib/services/redis');
              const started = Date.now();
              while (Date.now() - started < 1200) {
                const ack = await redis.get(`wa:ack:${requestId}`);
                if (ack) break;
                await new Promise(r => setTimeout(r, 120));
              }
            }
          }
          const display = digits.startsWith("+") ? digits : `+${digits}`;
          finalText = pre.lang === "es"
            ? `Listo, te envié una copia por WhatsApp al ${display}.`
            : pre.lang === "pt"
              ? `Pronto, enviei uma cópia pelo WhatsApp para ${display}.`
              : `Done, I sent a copy via WhatsApp to ${display}.`;
          return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
        } catch (e) {
          const code = (e as any)?.code;
          console.warn("[wa-copy] follow-up error:", (e as any)?.message || e, code ? { code } : "");
          if (code !== 'WA_NOT_READY') {
            needsSupervision = true;
          }
          finalText = pre.lang === "es"
            ? (code === "WA_NOT_READY" ? "Aún estoy inicializando WhatsApp. Probá de nuevo en unos segundos." : "No pude enviar por WhatsApp ahora. Un recepcionista te contactará.")
            : pre.lang === "pt"
              ? (code === "WA_NOT_READY" ? "Ainda estou inicializando o WhatsApp. Tente novamente em alguns segundos." : "Não consegui enviar pelo WhatsApp agora. Um recepcionista vai te contatar.")
              : (code === "WA_NOT_READY" ? "WhatsApp is still initializing. Please try again in a few seconds." : "I couldn't send via WhatsApp now. A receptionist will reach out.");
          return { finalText, nextCategory: "send_whatsapp_copy", nextSlots, needsSupervision, graphResult };
        }
      }
    }
  }

  // Guarda temprana: si el usuario envía un "CONFIRMAR" puro sin haber indicado huéspedes o nombre, pedirlos primero
  const hasGuests = Boolean(pre.currSlots?.numGuests || pre.st?.reservationSlots?.numGuests);
  const hasGuestName = isSafeGuestName(pre.currSlots?.guestName || pre.st?.reservationSlots?.guestName || "");
  const hasCompleteCreateDraft = Boolean(
    !pre.inModifyMode &&
    (pre.st?.activeFlow === "reservation" || pre.st?.desiredAction === "create" || pre.prevCategory === "reservation") &&
    (pre.currSlots?.roomType || pre.st?.reservationSlots?.roomType) &&
    (pre.currSlots?.checkIn || pre.st?.reservationSlots?.checkIn) &&
    (pre.currSlots?.checkOut || pre.st?.reservationSlots?.checkOut) &&
    (pre.currSlots?.numGuests || pre.st?.reservationSlots?.numGuests) &&
    hasGuestName
  );
  const pendingAvailabilityVerification = (pre.st as any)?.pendingAvailabilityVerification as { checkIn?: string; checkOut?: string } | undefined;
  const isVerifyAvailabilityAffirmative =
    (Boolean(pendingAvailabilityVerification) || askedToVerifyAvailability(pre.lcHistory, pre.lang)) &&
    isPureAffirmative(String(pre.msg.content || ""), pre.lang);
  const quotePromptActive = askedToConfirmReservation(pre.lcHistory);
  const lastAiBeforeConfirmation = [...pre.lcHistory]
    .reverse()
    .find((message) => message instanceof AIMessage) as AIMessage | undefined;
  const conservativePersistenceFailureActive =
    /no pude mantener esa propuesta como vigente|não consegui manter essa proposta como vigente|couldn't safely keep that proposal as the current one/i
      .test(String(lastAiBeforeConfirmation?.content || ""));
  const proposalAllowsCreateConfirmation = isCreateProposalConfirmationEligible(
    pre.st,
    nextSlots,
    pre.msg.hotelId,
    conservativePersistenceFailureActive
  );
  const hasCreateQuoteConfirmationContext = proposalAllowsCreateConfirmation && hasCreateQuoteConfirmationContextSignal({
    inModifyMode: pre.inModifyMode,
    quotePromptActive,
    lastProposal: pre.st?.lastProposal,
    salesStage: pre.st?.salesStage,
    conversationStage: pre.st?.conversationStage,
  });
  const { flow: reservationFlow, confirmable: reservationStateConfirmable } = isConfirmableReservationState(pre.st, nextSlots);
  const isReservationConfirmable = proposalAllowsCreateConfirmation && reservationStateConfirmable;

  // === Sprint 3: cancelar reserva ===
  const cancelCodeFromUser = parseReservationCode(userTxtRaw) || extractReservationCodeLikeToken(userTxtRaw);
  const pendingCancellation = pre.st?.pendingCancellation as PendingCancellation | null | undefined;
  const inCancelFlow = pre.prevCategory === "cancel_reservation" || pre.st?.activeFlow === "cancel_reservation";
  const wantsCancel = resumesSuspendedCancellation || normalizeReservationIntent(userTxtRaw).kind === "cancel";
  const resolvedCancelCode =
    cancelCodeFromUser ||
    (wantsCancel && reservationReference.status === "resolved" && reservationReference.target.kind === "reservation"
      ? reservationReference.target.reservationId
      : undefined) ||
    explicitIdReservationTarget?.reservationId ||
    explicitOrdinalReservationTarget?.reservationId ||
    selectedReservationTarget?.reservationId ||
    (pre.st?.activeReservationContext?.kind === "reservation"
      ? pre.st?.activeReservationContext.reservationId
      : undefined);
  const targetsPendingChanges = wantsCancel && mentionsPendingReservationChanges(userTxtRaw);
  const persistedCancellationTarget = pre.st?.selectedReservationTarget as SelectedReservationTarget | null | undefined;
  const hasSufficientCanonicalCancellationObject = Boolean(
    cancelCodeFromUser ||
    explicitOrdinalReservationTarget?.reservationId ||
    (inCancelFlow && pendingCancellation?.reservationId) ||
    (
      persistedCancellationTarget?.resolutionMode === "strong" &&
      persistedCancellationTarget.reservationId &&
      selectedReservationTarget?.reservationId === persistedCancellationTarget.reservationId
    )
  );
  const lacksCancellationObject =
    wantsCancel &&
    isObjectlessCancelRequest(userTxtRaw) &&
    !hasSufficientCanonicalCancellationObject;
  if (targetsPendingChanges || lacksCancellationObject) {
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      pendingCancellation: null,
      conversationFocus: null,
      activeFlow: null,
      desiredAction: undefined,
      lastCategory: "cancel_reservation",
      updatedBy: "ai",
    } as any);
    finalText = targetsPendingChanges
      ? buildNoPendingChangesToCancelReply(pre.lang)
      : buildCancelObjectClarificationReply(pre.lang);
    return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
  }
  if (inCancelFlow && cancelCodeFromUser && !isPureConfirm(userTxtRaw)) {
    const cancellationPreparation = await prepareCancellationAuthorization(pre, cancelCodeFromUser);
    if (!cancellationPreparation.ok) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        pendingCancellation: null,
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        updatedBy: "ai",
      } as any);
      finalText = buildCancellationAuthorizationPreparationFailureReply(pre.lang, cancellationPreparation);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      conversationFocus: buildConversationFocus("cancel"),
      activeFlow: "cancel_reservation",
      activeReservationContext: buildFocusedReservationContext(cancelCodeFromUser, "confirmed"),
      selectedReservationTarget: buildSelectedReservationTargetFromReference(cancelCodeFromUser, explicitReservationCode ? "explicit_id" : "active_focus", explicitReservationCode ? "strong" : "weak"),
      desiredAction: "cancel",
      lastCategory: "cancel_reservation",
      updatedBy: "ai",
    } as any);
    finalText = buildCancellationPreviewReply(pre.lang, cancellationPreparation.material);
    return {
      finalText,
      nextCategory: "cancel_reservation",
      nextSlots,
      needsSupervision,
      graphResult,
      cancelAuthorizationActivation: cancellationPreparation.authorization,
    };
  }
  if (pendingCancellation?.reservationId && pendingCancellation.awaitingConfirmation && isPureConfirm(userTxtRaw)) {
    const freshState = await getConvState(pre.msg.hotelId, pre.conversationId);
    const freshPending = freshState?.pendingCancellation as PendingCancellation | null | undefined;
    if (!freshPending?.reservationId || freshPending.reservationId !== pendingCancellation.reservationId) {
      finalText = buildInvalidCancellationAuthorizationReply(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }
    const freshPre = { ...pre, st: freshState };
    const activeAuthorization = asPendingCancellationAuthorization(freshPending);
    if (!activeAuthorization) {
      try {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          pendingCancellation: null,
          updatedBy: "ai",
        } as any);
      } catch {
        finalText = buildInvalidCancellationAuthorizationReply(pre.lang);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
      }
      const stateWithoutLegacyPending = await getConvState(pre.msg.hotelId, pre.conversationId);
      if (stateWithoutLegacyPending?.pendingCancellation) {
        finalText = buildInvalidCancellationAuthorizationReply(pre.lang);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
      }
      const legacyPreparation = await prepareCancellationAuthorization(
        { ...freshPre, st: stateWithoutLegacyPending },
        freshPending.reservationId,
      );
      if (!legacyPreparation.ok) {
        finalText = buildCancellationAuthorizationPreparationFailureReply(pre.lang, legacyPreparation);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
      }
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: buildConversationFocus("cancel"),
        activeFlow: "cancel_reservation",
        desiredAction: "cancel",
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildCancellationPreviewReply(pre.lang, legacyPreparation.material);
      return {
        finalText,
        nextCategory: "cancel_reservation",
        nextSlots,
        needsSupervision,
        graphResult,
        cancelAuthorizationActivation: legacyPreparation.authorization,
      };
    }

    const selectedCancellationId = freshState?.selectedReservationTarget?.reservationId;
    const activeCancellationId = freshState?.activeReservationContext?.kind === "reservation"
      ? freshState.activeReservationContext.reservationId
      : undefined;
    const scope = await resolveCancellationGuestScope(freshPre, activeAuthorization.reservationId);
    const { canonicalGuestId } = await resolveCanonicalGuestScope(freshPre);
    const hasInvalidAuthority = Boolean(
      !activeAuthorization.awaitingConfirmation ||
      !activeAuthorization.previewMessageId ||
      !scope.ok ||
      !canonicalGuestId ||
      canonicalGuestId !== activeAuthorization.canonicalGuestId ||
      (selectedCancellationId && selectedCancellationId !== activeAuthorization.reservationId) ||
      (activeCancellationId && activeCancellationId !== activeAuthorization.reservationId)
    );
    const causalHistoryValid = !hasInvalidAuthority && await hasValidCancellationCausalHistory(
      freshPre,
      activeAuthorization,
    );
    if (hasInvalidAuthority || !causalHistoryValid || !scope.ok) {
      try {
        await revokePendingCancellationAuthorizationIfCurrent(
          pre.msg.hotelId,
          pre.conversationId,
          activeAuthorization,
        );
      } catch { /* fail closed through the causal guard on any retry */ }
      finalText = buildInvalidCancellationAuthorizationReply(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }

    let consumptionMatched = false;
    try {
      const consumption = await consumePendingCancellationAuthorization(
        pre.msg.hotelId,
        pre.conversationId,
        activeAuthorization,
      );
      consumptionMatched = consumption.matched;
    } catch {
      consumptionMatched = false;
    }
    if (!consumptionMatched) {
      finalText = buildInvalidCancellationAuthorizationReply(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }

    if (!isCancellationProviderExecutionEnabled()) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      finalText = pre.lang === "pt"
        ? "Não cancelei sua reserva. Para gerenciá-la, entre em contato com a recepção ou com o canal oficial do hotel."
        : pre.lang === "en"
          ? "I did not cancel your reservation. To manage it, contact reception or the hotel's official channel."
          : "No cancelé tu reserva. Para gestionarla, contactá a recepción o al canal oficial del hotel.";
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }

    const materialRead = await readCancellationMaterial(pre.msg.hotelId, activeAuthorization.reservationId);
    if (!materialRead.ok) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        updatedBy: "ai",
      } as any);
      finalText = buildCancellationMaterialFailureReply(pre.lang, materialRead.reason);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }
    if (activeAuthorization.presentedFingerprint !== materialRead.material.presentedFingerprint) {
      const changedPreparation = await persistPreparedCancellationAuthorization(
        freshPre,
        scope,
        materialRead.material,
      );
      if (!changedPreparation.ok) {
        finalText = buildCancellationAuthorizationPreparationFailureReply(pre.lang, changedPreparation);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
      }
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: buildConversationFocus("cancel"),
        activeFlow: "cancel_reservation",
        desiredAction: "cancel",
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      const changedPrefix = pre.lang === "pt"
        ? "Os dados da reserva mudaram. Revise a versão atual antes de confirmar novamente."
        : pre.lang === "en"
          ? "The booking details changed. Review the current version before confirming again."
          : "Los datos de la reserva cambiaron. Revisá la versión actual antes de confirmar nuevamente.";
      finalText = buildCancellationPreviewReply(pre.lang, materialRead.material, changedPrefix);
      return {
        finalText,
        nextCategory: "cancel_reservation",
        nextSlots,
        needsSupervision,
        graphResult,
        cancelAuthorizationActivation: changedPreparation.authorization,
      };
    }
    try {
      const { cancelReservation } = await import("@/lib/agents/reservations");
      const r = await cancelReservation(pre.msg.hotelId, activeAuthorization.reservationId);
      const cancelledReservation = buildPersistedReservationRecord(
        freshState,
        pre.msg.hotelId,
        activeAuthorization.reservationId,
        r.ok ? "cancelled" : "error",
        ((pre.msg.channel as any) || "web") as LastReservation["channel"],
        r.ok ? r.reservation : undefined,
      );
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        lastReservation: cancelledReservation,
        reservationSlots: {
          guestName: cancelledReservation.guestName,
          roomType: cancelledReservation.roomType,
          checkIn: cancelledReservation.checkIn,
          checkOut: cancelledReservation.checkOut,
          numGuests: cancelledReservation.numGuests,
          locale: pre.lang,
        },
        reservationHistory: mergeReservationHistory(
          mergeReservationHistory(
            (freshState as any)?.reservationHistory as LastReservation[] | undefined,
            (freshState?.lastReservation as LastReservation | undefined) ?? undefined
          ),
          cancelledReservation
        ),
        activeReservationContext: buildFocusedReservationContext(
          activeAuthorization.reservationId,
          r.ok ? "cancelled" : "confirmed"
        ),
        selectedReservationTarget: buildSelectedReservationTargetFromReference(
          activeAuthorization.reservationId,
          "active_focus",
          "weak"
        ),
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      finalText = r.message;
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    } catch (e) {
      needsSupervision = true;
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        conversationFocus: null,
        activeFlow: null,
        supervised: true,
        desiredAction: "notify_reception",
        updatedBy: "ai",
      } as any);
      finalText = pre.lang === "es"
        ? "No pude cancelar ahora. Un recepcionista te contactará."
        : pre.lang === "pt"
          ? "Não consegui cancelar agora. Um recepcionista vai te contatar."
          : "I couldn’t cancel now. A receptionist will contact you.";
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }
  }
  if (wantsCancel) {
    if (
      reservationReference.status === "resolved" &&
      reservationReference.target.kind === "draft" &&
      !cancelCodeFromUser &&
      !selectedReservationTarget?.reservationId &&
      !(pre.st?.activeReservationContext?.kind === "reservation" && pre.st?.activeReservationContext?.reservationId) &&
      !pre.st?.lastReservation?.reservationId
    ) {
      const fallbackReservation =
        reservationReference.target.source === "active" &&
          pre.st?.lastReservation?.reservationId &&
          pre.st?.lastReservation?.status !== "cancelled"
          ? buildFocusedReservationContext(pre.st.lastReservation.reservationId, "confirmed")
          : null;
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: null,
        lastProposal: null,
        pendingAvailabilityVerification: null,
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        activeReservationContext: fallbackReservation,
        selectedReservationTarget: null,
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      finalText = pre.lang === "es"
        ? "Listo, descarté la nueva reserva en curso y mantuve la reserva anterior."
        : pre.lang === "pt"
          ? "Pronto, descartei a nova reserva em andamento e mantive a reserva anterior."
          : "Done, I discarded the new booking draft and kept the previous reservation.";
      return { finalText, nextCategory: "cancel_reservation", nextSlots: {}, needsSupervision, graphResult };
    }
    if (!resolvedCancelCode) {
      if (reservationReference.status === "ambiguous" || reservationReference.status === "out_of_range") {
        finalText = buildReservationReferenceGuardReply(pre.lang, reservationReference);
        return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
      }
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        pendingCancellation: null,
        conversationFocus: buildConversationFocus("cancel"),
        activeFlow: "cancel_reservation",
        desiredAction: "cancel",
        lastCategory: "cancel_reservation",
        updatedBy: "ai",
      } as any);
      finalText = buildAskReservationCode(pre.lang);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }
    const cancellationPreparation = await prepareCancellationAuthorization(pre, resolvedCancelCode);
    if (!cancellationPreparation.ok) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        pendingCancellation: null,
        conversationFocus: null,
        activeFlow: null,
        desiredAction: undefined,
        updatedBy: "ai",
      } as any);
      finalText = buildCancellationAuthorizationPreparationFailureReply(pre.lang, cancellationPreparation);
      return { finalText, nextCategory: "cancel_reservation", nextSlots, needsSupervision, graphResult };
    }
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      conversationFocus: buildConversationFocus("cancel"),
      activeFlow: "cancel_reservation",
      activeReservationContext: buildFocusedReservationContext(resolvedCancelCode, "confirmed"),
      selectedReservationTarget: buildSelectedReservationTargetFromReference(
        resolvedCancelCode,
        explicitIdReservationTarget ? "explicit_id" : explicitOrdinalReservationTarget ? "ordinal" : hasAnaphoraReference ? "anaphora" : "active_focus",
        explicitIdReservationTarget || explicitOrdinalReservationTarget ? "strong" : "weak"
      ),
      desiredAction: "cancel",
      lastCategory: "cancel_reservation",
      updatedBy: "ai",
    } as any);
    finalText = buildCancellationPreviewReply(pre.lang, cancellationPreparation.material);
    return {
      finalText,
      nextCategory: "cancel_reservation",
      nextSlots,
      needsSupervision,
      graphResult,
      cancelAuthorizationActivation: cancellationPreparation.authorization,
    };
  }
  // Early follow-up: si el mensaje previo ofreció confirmar el horario exacto de check-in/out y el usuario responde "sí"
  const offeredTimeSide = askedToConfirmCheckTime(pre.lcHistory, pre.lang);
  if (offeredTimeSide && isPureAffirmative(userTxtRaw, pre.lang)) {
    // Intentar leer horario exacto desde la configuración del hotel; si no existe, responder sin inventar
    try {
      const hotel = await getHotelConfigSafe(pre.msg.hotelId);
      const { checkIn: confCheckIn, checkOut: confCheckOut } = getConfiguredCheckTimes(hotel);
      const time = offeredTimeSide === "checkin" ? confCheckIn : confCheckOut;
      if (time && typeof time === "string") {
        finalText = pre.lang === "es"
          ? (offeredTimeSide === "checkin" ? `El check-in comienza a las ${time}.` : `El check-out es hasta las ${time}.`)
          : pre.lang === "pt"
            ? (offeredTimeSide === "checkin" ? `O check-in começa às ${time}.` : `O check-out vai até ${time}.`)
            : (offeredTimeSide === "checkin" ? `Check-in starts at ${time}.` : `Check-out is until ${time}.`);
        nextCategory = offeredTimeSide === "checkin" ? "checkin_info" : "checkout_info";
      } else {
        // No hay horario exacto configurado → no inventar; ofrecer confirmación con recepción
        finalText = pre.lang === "es"
          ? "Perfecto, consulto recepción para confirmar el horario exacto para tus fechas y te aviso a la brevedad."
          : pre.lang === "pt"
            ? "Perfeito, vou consultar a recepção para confirmar o horário exato para suas datas e te aviso em breve."
            : "Perfect, I’ll check with reception to confirm the exact time for your dates and get back to you shortly.";
        nextCategory = offeredTimeSide === "checkin" ? "checkin_info" : "checkout_info";
      }
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    } catch {
      finalText = pre.lang === "es"
        ? "Perfecto, lo consulto y te confirmo en unos minutos."
        : pre.lang === "pt"
          ? "Perfeito, vou verificar e te confirmo em alguns minutos."
          : "Great, I’ll check and confirm shortly.";
      nextCategory = offeredTimeSide === "checkin" ? "checkin_info" : "checkout_info";
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    }
  }
  if (
    activeCreateFlow &&
    nextCreateMissingField &&
    !turnHasNewCreateData &&
    isPureAffirmative(userTxtRaw, pre.lang) &&
    !isVerifyAvailabilityAffirmative
  ) {
    await persistCreateDraft(pre, createDraftSlots);
    nextCategory = "reservation";
    return {
      finalText: buildCreateFlowPrompt(pre.lang, nextCreateMissingField, pre.msg.channel, createDraftSlots),
      nextCategory,
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }
  if (
    hasCreateQuoteConfirmationContext &&
    isBareAffirmativeForQuotedCreate(userTxtRaw) &&
    !isVerifyAvailabilityAffirmative
  ) {
    finalText = pre.lang === "es"
      ? "Ya tengo la propuesta lista. Para emitir la reserva respondé “CONFIRMAR”."
      : pre.lang === "pt"
        ? "Já tenho a proposta pronta. Para emitir a reserva, responda “CONFIRMAR”."
        : "I already have the proposal ready. To issue the booking, reply **CONFIRMAR**.";
    return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
  }
  if (
    isPureConfirm(userTxtRaw) &&
    !isVerifyAvailabilityAffirmative &&
    !looksExplicitNewReservation &&
    !isAskAvailabilityStatusQuery(String(pre.msg.content || ""), pre.lang)
  ) {
    if (!isReservationConfirmable && !modifyExecutionActive && !hasCreateQuoteConfirmationContext) {
      if (reservationFlow === "confirmed") {
        finalText = pre.lang === "es"
          ? "Ya tengo una reserva confirmada para esta conversación. Si querés modificar o cancelar, decímelo."
          : pre.lang === "pt"
            ? "Já tenho uma reserva confirmada nesta conversa. Se quiser modificar ou cancelar, me avise."
            : "There is already a confirmed booking on this conversation. Tell me if you want to modify or cancel it.";
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
      if (activeCreateFlow && nextCreateMissingField) {
        await persistCreateDraft(pre, createDraftSlots);
        finalText = buildCreateFlowPrompt(pre.lang, nextCreateMissingField, pre.msg.channel, createDraftSlots);
      } else {
        finalText = pre.lang === "es"
          ? "Todavía no tengo una propuesta lista para confirmar. Decime fechas (check-in y check-out) y tipo de habitación para avanzar."
          : pre.lang === "pt"
            ? "Ainda não tenho uma proposta pronta para confirmar. Me diga as datas (check-in e check-out) e o tipo de quarto para avançar."
            : "I don’t have a proposal ready to confirm yet. Please share check-in/check-out dates and room type to continue.";
      }
      return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
    }
    if (!hasGuests) {
      if (activeCreateFlow && pre.msg.channel === "email" && nextCreateMissingField) {
        await persistCreateDraft(pre, createDraftSlots);
        finalText = buildCreateFlowPrompt(pre.lang, nextCreateMissingField, pre.msg.channel, createDraftSlots);
        return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
      }
      finalText = buildAskGuests(pre.lang);
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    }
    if (!hasGuestName) {
      if (!modifyExecutionActive) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            ...(pre.st?.reservationSlots || {}),
            ...(nextSlots || {}),
            locale: pre.lang,
          },
          conversationFocus: buildConversationFocus("create"),
          activeReservationContext: buildDraftReservationContext("collecting"),
          activeFlow: "reservation",
          desiredAction: "create",
          salesStage: "qualify",
          lastCategory: "reservation",
          updatedBy: "ai",
        } as any);
      }
      finalText = buildAskGuestName(pre.lang);
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    }
    // === Sprint 3: confirmar modificación de reserva ===
    if (modifyExecutionActive) {
      const pendingModifyPatch = pre.st?.modifyState?.pendingPatch;
      const awaitingModifyPreviewConfirmation =
        Boolean(pre.st?.modifyState?.awaitingConfirmation && pendingModifyPatch?.reservationId);
      if (awaitingModifyPreviewConfirmation && pendingModifyPatch?.reservationId) {
        const pendingTargetCandidate = getReservationReferenceTargetById(pre.st, pendingModifyPatch.reservationId);
        const pendingTargetActionability = await resolveActionableModifyTarget(pre, pendingTargetCandidate);
        if (!pendingTargetActionability.ok) {
          await clearInvalidModifyExecutionContext(pre, pendingModifyPatch.reservationId);
          finalText = buildModifyActionabilityFailureReply(pre.lang, pendingTargetActionability);
          return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
        }
        const pendingTarget = pendingTargetActionability.target;
        const currentPreviewTarget = hydrateModifyPreviewTarget(pre, pendingTarget);
        const currentPreviewSnapshot = applyModifyPreviewPatch(currentPreviewTarget, pendingModifyPatch, pre.lang);
        const previewResolutionIntent = normalizeReservationIntent(userTxtRaw);
        const previewConfirm =
          isPureConfirm(userTxtRaw) ||
          previewResolutionIntent.kind === "confirm" ||
          previewResolutionIntent.kind === "affirmative";
        const previewReject =
          previewResolutionIntent.kind === "deny_confirm" ||
          /^(no|no gracias|mejor no|cancela|cancelar|dejalo asi|dejalo así)$/i.test(normalizeReferenceText(userTxtRaw));
        const updatedPreviewSnapshot: ReservationSlotsStrict = {
          guestName: nextSlots.guestName || currentPreviewSnapshot.guestName,
          roomType: nextSlots.roomType || currentPreviewSnapshot.roomType,
          numGuests: nextSlots.numGuests || currentPreviewSnapshot.numGuests,
          checkIn: nextSlots.checkIn || currentPreviewSnapshot.checkIn,
          checkOut: nextSlots.checkOut || currentPreviewSnapshot.checkOut,
          locale: pre.lang,
        } as ReservationSlotsStrict;
        const hasPreviewCorrections =
          String(updatedPreviewSnapshot.guestName || "") !== String(currentPreviewSnapshot.guestName || "") ||
          String(updatedPreviewSnapshot.roomType || "") !== String(currentPreviewSnapshot.roomType || "") ||
          String(updatedPreviewSnapshot.numGuests || "") !== String(currentPreviewSnapshot.numGuests || "") ||
          String(updatedPreviewSnapshot.checkIn || "") !== String(currentPreviewSnapshot.checkIn || "") ||
          String(updatedPreviewSnapshot.checkOut || "") !== String(currentPreviewSnapshot.checkOut || "");

        if (previewReject) {
          await persistModifyExecutionContext(pre, pendingTarget.reservationId, {
            reservationSlots: applyModifyPreviewPatch(currentPreviewTarget, { reservationId: pendingTarget.reservationId! }, pre.lang),
            modifyState: null,
            pendingAvailabilityVerification: null,
            updatedBy: "ai",
          } as any);
          finalText = buildModifyPreviewRejectedReply(pre.lang);
          return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
        }

        if (hasPreviewCorrections && !previewConfirm) {
          const previewValidation = validateModifySnapshot(pre.lang, updatedPreviewSnapshot);
          if (!previewValidation.ok) {
            await persistModifyExecutionContext(pre, pendingTarget.reservationId, {
              reservationSlots: updatedPreviewSnapshot,
              modifyState: previewValidation.nextField ? buildModifyState(previewValidation.nextField) : pre.st?.modifyState,
              pendingAvailabilityVerification: null,
              updatedBy: "ai",
            } as any);
            finalText = previewValidation.message;
            return { finalText, nextCategory: "modify_reservation", nextSlots: updatedPreviewSnapshot, needsSupervision, graphResult };
          }
          finalText = await persistModifyPreviewContext(pre, pendingTarget, updatedPreviewSnapshot);
          return { finalText, nextCategory: "modify_reservation", nextSlots: updatedPreviewSnapshot, needsSupervision, graphResult };
        }

        if (!previewConfirm) {
          finalText = buildModifyPreviewReminder(pre.lang);
          return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
        }

        const previewValidation = validateModifySnapshot(pre.lang, currentPreviewSnapshot);
        if (!previewValidation.ok) {
          await persistModifyExecutionContext(pre, pendingTarget.reservationId, {
            reservationSlots: currentPreviewSnapshot,
            modifyState: previewValidation.nextField ? buildModifyState(previewValidation.nextField) : pre.st?.modifyState,
            pendingAvailabilityVerification: null,
            updatedBy: "ai",
          } as any);
          finalText = previewValidation.message;
          return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
        }
        try {
          finalText = await executeModifyReservationWithSnapshot(pre, pendingTarget.reservationId!, currentPreviewSnapshot);
          return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
        } catch (_e) {
          needsSupervision = true;
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            supervised: true,
            desiredAction: "notify_reception",
            updatedBy: "ai",
          } as any);
          finalText = pre.lang === "es"
            ? "Tuve un problema al aplicar la modificación. Un recepcionista te contactará."
            : pre.lang === "pt"
              ? "Tive um problema ao aplicar a modificação. Um recepcionista entrará em contato."
              : "I had an issue applying the change. A receptionist will reach out.";
          return { finalText, nextCategory: "modify_reservation", nextSlots: currentPreviewSnapshot, needsSupervision, graphResult };
        }
      }

      const codeFromUser =
        parseReservationCode(userTxtRaw) ||
        extractReservationCodeLikeToken(userTxtRaw) ||
        parseReservationCode(String(pre.msg.content || "")) ||
        extractReservationCodeLikeToken(String(pre.msg.content || "")) ||
        (reservationReference.status === "resolved" && reservationReference.target.kind === "reservation"
          ? reservationReference.target.reservationId
          : undefined) ||
        selectedReservationTarget?.reservationId ||
        (pre.st?.activeReservationContext?.kind === "reservation"
          ? pre.st?.activeReservationContext?.reservationId
          : undefined) ||
        resolveSingleActionableReservationTarget(pre.st)?.reservationId;
      const ci = nextSlots.checkIn || pre.st?.reservationSlots?.checkIn;
      const co = nextSlots.checkOut || pre.st?.reservationSlots?.checkOut;
      const rt = nextSlots.roomType || pre.st?.reservationSlots?.roomType;
      const ng = nextSlots.numGuests || pre.st?.reservationSlots?.numGuests;
      const hasChanges = Boolean(ci || co || rt || ng);
      if (
        reservationReference.status === "resolved" &&
        reservationReference.target.kind === "draft" &&
        !parseReservationCode(userTxtRaw) &&
        !extractReservationCodeLikeToken(userTxtRaw) &&
        !parseReservationCode(String(pre.msg.content || "")) &&
        !extractReservationCodeLikeToken(String(pre.msg.content || ""))
      ) {
        if (!hasChanges) {
          if (hasDraftHolderCorrectionIntent(userTxtRaw)) {
            await updateConversationState(pre.msg.hotelId, pre.conversationId, {
              conversationFocus: buildConversationFocus("create"),
              activeReservationContext: buildDraftReservationContext(pre.st?.lastProposal || pre.st?.salesStage === "quote" ? "quoted" : "collecting"),
              activeFlow: "reservation",
              desiredAction: "create",
              lastCategory: "reservation",
              updatedBy: "ai",
            } as any);
            finalText = buildAskDraftHolderName(pre.lang);
            return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
          }
          finalText = pre.lang === "es"
            ? "Perfecto, trabajamos sobre la nueva reserva en curso. ¿Qué querés cambiar?"
            : pre.lang === "pt"
              ? "Perfeito, trabalhamos sobre a nova reserva em andamento. O que você quer mudar?"
              : "Perfect, we will work on the new booking draft. What would you like to change?";
          return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
        }
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            guestName: pre.st?.reservationSlots?.guestName,
            roomType: rt,
            numGuests: ng,
            checkIn: ci,
            checkOut: co,
            locale: pre.lang,
          },
          modifyState: null,
          conversationFocus: buildConversationFocus("create"),
          activeReservationContext: buildDraftReservationContext("collecting"),
          activeFlow: "reservation",
          desiredAction: "create",
          updatedBy: "ai",
        } as any);
        finalText = pre.lang === "es"
          ? "Perfecto, apliqué el cambio sobre la nueva reserva en curso."
          : pre.lang === "pt"
            ? "Perfeito, apliquei a alteração sobre a nova reserva em andamento."
            : "Perfect, I applied the change to the new booking draft.";
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
      if (!codeFromUser) {
        if (reservationReference.status === "ambiguous" || reservationReference.status === "out_of_range") {
          finalText = buildReservationReferenceGuardReply(pre.lang, reservationReference);
          return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
        }
        finalText = buildAskReservationCode(pre.lang);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      if (!hasChanges) {
        finalText = pre.lang === "es" ? "¿Qué cambio aplico? (fechas, tipo de habitación o huéspedes)"
          : pre.lang === "pt" ? "Qual alteração aplico? (datas, tipo de quarto ou hóspedes)"
            : "What should I change? (dates, room type or guests)";
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const modifyDateCoherence = assessReservationDateCoherence(ci, co);
      if (modifyDateCoherence && !modifyDateCoherence.ok) {
        finalText = buildInvalidReservationDatesReply(pre.lang, modifyDateCoherence.reason);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const genericModifyTarget = getReservationReferenceTargetById(pre.st, codeFromUser);
      const genericModifyActionability = await resolveActionableModifyTarget(pre, genericModifyTarget);
      if (!genericModifyActionability.ok) {
        await clearInvalidModifyExecutionContext(pre, codeFromUser);
        finalText = buildModifyActionabilityFailureReply(pre.lang, genericModifyActionability);
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      const actionableGenericModifyTarget = genericModifyActionability.target;
      const snapshot: ReservationSlotsStrict = {
        guestName: pre.st?.reservationSlots?.guestName,
        roomType: rt,
        numGuests: ng,
        checkIn: ci,
        checkOut: co,
        locale: pre.lang,
      } as ReservationSlotsStrict;
      const genericModifyValidation = validateModifySnapshot(pre.lang, snapshot);
      if (!genericModifyValidation.ok) {
        if (genericModifyValidation.nextField) {
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: snapshot,
            modifyState: buildModifyState(genericModifyValidation.nextField),
            conversationFocus: buildConversationFocus("modify"),
            activeFlow: "modify_reservation",
            desiredAction: "modify",
            lastCategory: "modify_reservation",
            updatedBy: "ai",
          } as any);
        }
        finalText = genericModifyValidation.message;
        return { finalText, nextCategory: "modify_reservation", nextSlots: snapshot, needsSupervision, graphResult };
      }
      try {
        finalText = await persistModifyPreviewContext(pre, actionableGenericModifyTarget, snapshot);
        return { finalText, nextCategory: "modify_reservation", nextSlots: snapshot, needsSupervision, graphResult };
      } catch (_e) {
        needsSupervision = true;
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          supervised: true,
          desiredAction: "notify_reception",
          updatedBy: "ai",
        } as any);
        finalText = pre.lang === "es"
          ? "Tuve un problema al aplicar la modificación. Un recepcionista te contactará."
          : pre.lang === "pt"
            ? "Tive um problema ao aplicar a modificação. Um recepcionista entrará em contato."
            : "I had an issue applying the change. A receptionist will reach out.";
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
    }
    if (hasCreateQuoteConfirmationContext) {
      const snapshot = {
        ...mergeReservationSlots(pre.st?.reservationSlots, nextSlots),
        locale: pre.lang,
      };
      const createDraftConsistency = validateCreateDraftConsistency(pre.lang, snapshot as ReservationSlotsStrict);
      if (!createDraftConsistency.valid) {
        await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
        finalText = createDraftConsistency.message;
        return {
          finalText,
          nextCategory: "reservation",
          nextSlots: { ...createDraftConsistency.sanitizedSlots },
          needsSupervision,
          graphResult,
        };
      }
      if (!isCreateStateReadyForQuote(snapshot as ReservationSlotsStrict)) {
        const missingField = getNextCreateFlowMissingField(snapshot as ReservationSlotsStrict);
        if (missingField) {
          await persistCreateDraft(pre, snapshot as ReservationSlotsStrict);
          finalText = buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, snapshot as ReservationSlotsStrict);
          return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
        }
      }
      if (!snapshot.roomType || !snapshot.checkIn || !snapshot.checkOut) {
        finalText = buildAskMissingDate(pre.lang, !snapshot.checkIn ? "checkIn" : "checkOut");
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
      const createDateCoherence = assessReservationDateCoherence(snapshot.checkIn, snapshot.checkOut);
      if (createDateCoherence && !createDateCoherence.ok) {
        finalText = buildInvalidReservationDatesReply(pre.lang, createDateCoherence.reason);
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
      try {
        const { confirmAndCreate } = await import("@/lib/agents/reservations");
        const result = await confirmAndCreate(pre.msg.hotelId, snapshot as any, pre.msg.channel);
        const providerReservation = result.ok ? result.reservation : undefined;
        const hasReservationId = Boolean(String(providerReservation?.reservationId || "").trim());
        let replySnapshot: ReservationSlotsStrict = snapshot as ReservationSlotsStrict;
        if (result.ok && hasReservationId && providerReservation) {
          const createdReservation: LastReservation = {
            reservationId: providerReservation.reservationId,
            status: "created",
            createdAt: providerReservation.updatedAt,
            channel: (pre.msg.channel as any) || "web",
            guestName: providerReservation.guestName,
            roomType: providerReservation.roomType,
            checkIn: normalizeReservationCalendarDate(providerReservation.checkInDate) || providerReservation.checkInDate,
            checkOut: normalizeReservationCalendarDate(providerReservation.checkOutDate) || providerReservation.checkOutDate,
            numGuests: providerReservation.numGuests,
          };
          const preservedHistory = mergeReservationHistory(
            mergeReservationHistory(
              (pre.st as any)?.reservationHistory as LastReservation[] | undefined,
              shouldPreserveLastReservationRecord(
                (pre.st as any)?.reservationHistory as LastReservation[] | undefined,
                (pre.st?.lastReservation as LastReservation | undefined) ?? undefined
              )
                ? ((pre.st?.lastReservation as LastReservation | undefined) ?? undefined)
                : undefined
            ),
            createdReservation
          );
          const canonicalRecordForReply = buildReservationCanonicalState({
            ...(pre.st || {}),
            reservationHistory: preservedHistory,
            lastReservation: createdReservation,
          }).byId.get(createdReservation.reservationId);
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: {
              guestName: createdReservation.guestName,
              roomType: createdReservation.roomType,
              checkIn: createdReservation.checkIn,
              checkOut: createdReservation.checkOut,
              numGuests: createdReservation.numGuests,
              locale: snapshot.locale,
            },
            reservationHistory: preservedHistory,
            activeReservationContext: buildFocusedReservationContext(createdReservation.reservationId, "confirmed"),
            lastReservation: createdReservation,
            lastProposal: null,
            pendingAvailabilityVerification: null,
            salesStage: "close",
            conversationStage: "reservation_confirmed",
            conversationFocus: null,
            activeFlow: null,
            desiredAction: undefined,
            updatedBy: "ai",
          } as any);
          if (canonicalRecordForReply) {
            replySnapshot = {
              guestName: canonicalRecordForReply.guestName,
              roomType: canonicalRecordForReply.roomType,
              checkIn: canonicalRecordForReply.checkIn,
              checkOut: canonicalRecordForReply.checkOut,
              numGuests: canonicalRecordForReply.numGuests,
              locale: pre.lang,
            } as ReservationSlotsStrict;
          }
        }
        finalText = result.ok && hasReservationId
          ? (pre.lang === "es"
            ? `✅ ¡Reserva confirmada! Código **${result.reservationId ?? "pendiente"}**.\nHabitación **${localizeRoomType(replySnapshot.roomType, pre.lang)}**, Fechas **${replySnapshot.checkIn} → ${replySnapshot.checkOut}**${replySnapshot.numGuests ? ` · **${formatGuestCountLabel(replySnapshot.numGuests, pre.lang)}**` : ""}${replySnapshot.guestName ? ` · Reserva a nombre de **${replySnapshot.guestName}**.` : "."}`
            : pre.lang === "pt"
              ? `✅ Reserva confirmada! Código **${result.reservationId ?? "pendente"}**.\nQuarto **${localizeRoomType(replySnapshot.roomType, pre.lang)}**, Datas **${replySnapshot.checkIn} → ${replySnapshot.checkOut}**${replySnapshot.numGuests ? ` · **${formatGuestCountLabel(replySnapshot.numGuests, pre.lang)}**` : ""}${replySnapshot.guestName ? ` · Reserva em nome de **${replySnapshot.guestName}**.` : "."}`
              : `✅ Booking confirmed! Code **${result.reservationId ?? "pending"}**.\nRoom **${localizeRoomType(replySnapshot.roomType, pre.lang)}**, Dates **${replySnapshot.checkIn} → ${replySnapshot.checkOut}**${replySnapshot.numGuests ? ` · **${formatGuestCountLabel(replySnapshot.numGuests, pre.lang)}**` : ""}${replySnapshot.guestName ? ` · Booking under **${replySnapshot.guestName}**.` : "."}`)
          : (result.ok
            ? (pre.lang === "es"
              ? "No pude confirmar la reserva con datos incompletos. Sigamos con el dato faltante."
              : pre.lang === "pt"
                ? "Não consegui confirmar a reserva com dados incompletos. Vamos continuar com a informação que falta."
                : "I couldn't confirm the booking with incomplete data. Let's continue with the missing detail.")
            : result.message);
        return {
          finalText,
          nextCategory: "reservation",
          nextSlots: result.ok && hasReservationId ? { ...nextSlots, ...replySnapshot } : nextSlots,
          needsSupervision,
          graphResult
        };
      } catch (e) {
        needsSupervision = true;
        finalText = pre.lang === "es"
          ? "No pude confirmar la reserva ahora. Un recepcionista te contactará."
          : pre.lang === "pt"
            ? "Não consegui confirmar a reserva agora. Um recepcionista entrará em contato."
            : "I couldn't confirm the booking right now. A receptionist will contact you.";
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
    }
  }

  {
    const started = Date.now();
    void started;
    Object.assign(state, { finalText, nextCategory, nextSlots, needsSupervision, graphResult, explicitRich });
    try {
      if (await tryConversationalGuestNameCapture(pre, state)) {
        return toBodyLLMResult(state);
      }
      // Frontera 1: shortcut de test aislado del razonamiento semántico
      if (!tryBodyLLMTestGreetingFastpath(pre, state)) {
        finalText = state.finalText;
        nextCategory = state.nextCategory;
        nextSlots = state.nextSlots;
        needsSupervision = state.needsSupervision;
        graphResult = state.graphResult;
        explicitRich = state.explicitRich;
        // Frontera 2: shortcuts KB / billing determinista
        // ============================
        // NEW: Fast-path KnowledgeBase
        // ============================
        const kbUserText = String(pre.msg.content || "");
        const kbLower = kbUserText.toLowerCase();
        const kbGuestState = resolveGuestState(pre.st);
        const postBookingLateCheckoutQ = detectLateCheckoutQuestion(kbUserText, pre.lang);
        const postBookingEarlyCheckinQ = detectEarlyCheckinQuestion(kbUserText, pre.lang);
        const postBookingTimeQ = detectCheckinOrCheckoutTimeQuestion(kbUserText, pre.lang);
        const postBookingSnapshotQ = detectReservationSnapshotQuery(kbUserText, pre.lang);
        const postBookingReservationIntent = normalizeReservationIntent(kbUserText);
        const hasConfirmedBookingContext = Boolean(
          pre.st?.lastReservation?.reservationId ||
          pre.st?.salesStage === "close"
        );
        const mentionsReservationObject = /\b(reserva|booking|reservation)\b/i.test(kbUserText);
        if (
          postBookingSnapshotQ &&
          postBookingReservationIntent.kind !== "modify" &&
          postBookingReservationIntent.kind !== "cancel" &&
          (postBookingSnapshotQ === "list" || !hasConfirmedBookingContext)
        ) {
          const reservationListSource = await resolveReservationListSource(pre);
          const hotelToday = getHotelToday((pre.hotelConfig as { timezone?: string } | null)?.timezone);
          const candidates = getConfirmedGuestReservationCandidates(reservationListSource.reservations);
          if (postBookingSnapshotQ === "list") {
            finalText = buildReservationListAnswer(
              pre.lang,
              reservationListSource.reservations,
              reservationListSource.scope,
              reservationListSource.conversationalDisplayName,
              hotelToday,
            );
            await updateConversationState(pre.msg.hotelId, pre.conversationId, {
              lastPresentedReservations: buildLastPresentedReservations(reservationListSource, hotelToday),
              selectedReservationTarget: null,
              lastCategory: "reservation_snapshot",
              updatedBy: "ai",
            } as any);
            nextCategory = "reservation_snapshot";
            return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
          }
          if (candidates.length === 1) {
            const target = candidates[0];
            finalText = buildReservationSnapshotAnswer(
              postBookingSnapshotQ,
              resolveReservationSnapshotLanguage(pre),
              {
                reservationId: target.reservationId,
                guestName: target.guestName,
                roomType: target.roomType,
                numGuests: target.numGuests,
                checkIn: target.checkIn,
                checkOut: target.checkOut,
              } as any,
              target.reservationId,
              target.status,
            );
            await updateConversationState(pre.msg.hotelId, pre.conversationId, {
              // Keep the same read-only reference context as the plural snapshot path.
              lastPresentedReservations: buildLastPresentedReservations(reservationListSource, hotelToday),
              lastCategory: "reservation_snapshot",
              updatedBy: "ai",
            } as any);
            nextCategory = "reservation_snapshot";
            return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
          }
          if (candidates.length > 1) {
            finalText = buildGuestReservationAmbiguityReply(
              pre.lang,
              candidates,
              reservationListSource.conversationalDisplayName,
              hotelToday,
            );
            await updateConversationState(pre.msg.hotelId, pre.conversationId, {
              // Preserve the read-only list that this ambiguity reply just displayed.
              lastPresentedReservations: buildLastPresentedReservations(reservationListSource, hotelToday),
              lastCategory: "reservation_snapshot",
              updatedBy: "ai",
            } as any);
            nextCategory = "reservation_snapshot";
            return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
          }
        }
        if (postBookingSnapshotQ && !hasConfirmedBookingContext) {
          finalText = pre.lang === "es"
            ? "No encuentro una reserva activa en esta conversación. Si querés revisar una reserva existente, pasame el código de reserva."
            : pre.lang === "pt"
              ? "Não encontrei uma reserva ativa nesta conversa. Se quiser revisar uma reserva existente, me envie o código da reserva."
              : "I can't find an active booking on this conversation. If you want to review an existing booking, send me the booking code.";
          nextCategory = "reservation_snapshot";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
        }
        if (
          mentionsReservationObject &&
          !hasConfirmedBookingContext &&
          (postBookingReservationIntent.kind === "modify" || postBookingReservationIntent.kind === "cancel")
        ) {
          finalText = buildAskReservationCode(pre.lang);
          nextCategory = postBookingReservationIntent.kind === "cancel" ? "cancel_reservation" : "modify_reservation";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
        }
        if (
          postBookingSnapshotQ &&
          hasConfirmedBookingContext &&
          postBookingReservationIntent.kind !== "modify" &&
          postBookingReservationIntent.kind !== "cancel"
        ) {
          if (postBookingSnapshotQ === "list") {
            finalText = buildReservationListAnswer(
              pre.lang,
              buildCanonicalReservationRecords(pre.st),
              "conversation",
              undefined,
              getHotelToday((pre.hotelConfig as { timezone?: string } | null)?.timezone),
            );
          } else {
            const canonicalReservationId = pre.st?.lastReservation && "reservationId" in pre.st.lastReservation
              ? pre.st.lastReservation.reservationId
              : undefined;
            const snapshotLang = resolveReservationSnapshotLanguage(pre);
            const canonicalRecord = await resolveCanonicalSameIdReadProjection(pre, canonicalReservationId);
            const snapshotSlots = canonicalRecord
              ? buildReservationSlotsFromCanonicalRecord(canonicalRecord, snapshotLang)
              : ({
                  ...(pre.st?.reservationSlots || {}),
                  ...(nextSlots || {}),
                  locale: snapshotLang,
                } as ReservationSlotsStrict);
            finalText = buildReservationSnapshotAnswer(
              postBookingSnapshotQ,
              snapshotLang,
              snapshotSlots,
              canonicalReservationId,
              pre.st?.lastReservation?.status
            );
          }
          nextCategory = "reservation_snapshot";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
        }
        if (postBookingLateCheckoutQ && hasConfirmedBookingContext) {
          finalText = buildLateCheckoutResponse(pre.lang, kbGuestState);
          nextCategory = "checkout_info";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
        }
        if (postBookingEarlyCheckinQ && hasConfirmedBookingContext) {
          const hotel = await getHotelConfigSafe(pre.msg.hotelId);
          const { checkIn: confCheckIn } = getConfiguredCheckTimes(hotel);
          finalText = buildEarlyCheckinResponse(pre.lang, kbGuestState, {
            checkInTime: confCheckIn,
            asksLuggage: /\b(valijas?|equipaje|luggage|bags?|bagagem|malas?)\b/i.test(kbUserText),
          });
          nextCategory = "checkin_info";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
        }
        if (postBookingTimeQ && hasConfirmedBookingContext) {
          try {
            const hotel = await getHotelConfigSafe(pre.msg.hotelId);
            const { checkIn: confCheckIn, checkOut: confCheckOut } = getConfiguredCheckTimes(hotel);
            const asksCheckOut = detectDateSideFromText(kbUserText) === "checkOut" || /check\s*-?out|salida|egreso|retirada|partida|sa[ií]da/i.test(kbUserText);
            const time = asksCheckOut ? confCheckOut : confCheckIn;
            finalText = time && typeof time === "string"
              ? (pre.lang === "es"
                ? (asksCheckOut ? `El check-out es hasta las ${time}.` : `El check-in comienza a las ${time}.`)
                : pre.lang === "pt"
                  ? (asksCheckOut ? `O check-out vai até ${time}.` : `O check-in começa às ${time}.`)
                  : (asksCheckOut ? `Check-out is until ${time}.` : `Check-in starts at ${time}.`))
              : (pre.lang === "es"
                ? "Puedo consultarlo con recepción y confirmarte el horario exacto de tu reserva."
                : pre.lang === "pt"
                  ? "Posso consultar a recepção e confirmar o horário exato da sua reserva."
                  : "I can check with reception and confirm the exact time for your booking.");
            nextCategory = asksCheckOut ? "checkout_info" : "checkin_info";
            return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
          } catch {
            finalText = pre.lang === "es"
              ? "Puedo consultarlo con recepción y confirmarte el horario exacto de tu reserva."
              : pre.lang === "pt"
                ? "Posso consultar a recepção e confirmar o horário exato da sua reserva."
                : "I can check with reception and confirm the exact time for your booking.";
            nextCategory = /check\s*-?out|salida|egreso|retirada|partida|sa[ií]da/i.test(kbUserText) ? "checkout_info" : "checkin_info";
            return { finalText, nextCategory, nextSlots, needsSupervision, graphResult: null, rich: undefined };
          }
        }

        // Sólo usamos KB para consultas informativas (sin contexto transaccional de reserva)
        const wantsNearby = Boolean(pickNearbyPromptKey(kbUserText));
        const looksEventIntent = (() => {
          const hay = kbUserText
            .toLowerCase()
            .normalize("NFD")
            .replace(/\p{Diacritic}/gu, "");
          const keys = [
            "evento", "eventos", "agenda", "que hay", "que hacer", "hoy", "manana", "esta noche",
            "fin de semana", "este fin de semana", "este mes", "mes", "mensual",
            "evento turistico", "eventos turisticos",
            "event", "events", "tourist event", "tourist events", "today", "tomorrow", "tonight",
            "weekend", "this weekend", "this month", "month", "monthly",
            "hoje", "amanha", "esta noite", "fim de semana", "este fim de semana", "este mes", "mes", "mensal",
          ];
          return keys.some((k) => hay.includes(k));
        })();
        const hasEventMemory = pre.st?.lastIntentGroup === "events";
        const isShortFollowup = kbUserText.trim().length <= 40;
        const startsWithFollowup = /^\s*(¿?\s*y\b|and\b|e\b)\b/i.test(kbUserText);
        const hasPhotoSignal = /\b(foto|fotos|imagen|imagenes|imágenes|photos|pics)\b/i.test(kbUserText);
        const skipKbFastpath = hasEventMemory && (isShortFollowup || startsWithFollowup || hasPhotoSignal);
        const looksBillingByRule = RE_BILLING.test(kbLower);
        const looksInvoiceDetail = /\b(comprobante|comprobantes|factura|facturas|recibo|recibos|invoice|invoices|billing)\b/i.test(kbLower);
        const looksTransactionalPricing = looksTransactionalPricingIntent(kbUserText);
        const isRoomTypeFollowup = isRoomTypeFollowupInReservation(pre.lcHistory, kbUserText, pre.lang);
        const isGuestsFollowup = isGuestsFollowupInReservation(pre.lcHistory, kbUserText, pre.lang);
        const isGuestNameFollowup = isGuestNameFollowupInReservation(pre.lcHistory, kbUserText);
        const isAvailabilityVerifyAffirmative =
          askedToVerifyAvailability(pre.lcHistory, pre.lang) &&
          isPureAffirmative(kbUserText, pre.lang);
        const isReservationConfirmFollowup =
          askedToConfirmReservation(pre.lcHistory) &&
          (isPureConfirm(kbUserText) || isPureAffirmative(kbUserText, pre.lang));
        if (wantsNearby) {
          debugLog("[KB] skip fast-path for nearby_points_img", { text: kbUserText });
        }
        if (looksBillingByRule) {
          let forcedBillingResolved = false;
          try {
            const forcedPromptKey = looksInvoiceDetail ? "invoice_receipts" : "payments_and_billing";
            const kbForced = await answerWithKnowledge({
              question: kbUserText,
              hotelId: pre.msg.hotelId,
              desiredLang: pre.lang,
              override: { category: "billing", promptKey: forcedPromptKey },
            });
            const forcedText = kbForced.answer?.trim();
            if (kbForced.ok && forcedText) {
              finalText = forcedText;
              finalText = await harmonizeBillingCurrencyAnswer(finalText, kbUserText, pre.msg.hotelId, pre.lang);
              finalText = stripOffTopicBillingTail(finalText, pre.lang);
              finalText = ensureBillingContextualFollowup(finalText, pre.lang);
              finalText = stripGlobalTailNoise(finalText);
              // Guardrail: si quedó texto fuera de dominio billing, reconstruimos respuesta desde config.
              if (/(actividad|actividades|zona|lugares para visitar|restaurants? cercanos|atracciones)/i.test(finalText)) {
                finalText = await buildDeterministicBillingReply(pre.msg.hotelId, pre.lang, kbUserText);
              }
              nextCategory = "billing";
              nextSlots = pre.currSlots;
              graphResult = {
                ...(kbForced.debug || {}),
                category: "billing",
                promptKey: forcedPromptKey,
                source: "knowledgeBaseAgent_forced_billing",
                contentTitle: kbForced.contentTitle,
                contentBody: kbForced.contentBody,
                retrieved: kbForced.retrieved,
              };
              forcedBillingResolved = true;
              emitRoutingDecision(pre.msg, {
                decision_layer: "bodyLLM",
                route_source: "knowledgeBaseAgent_forced_billing",
                route_match: forcedPromptKey,
                early_return: true,
                used_llm_classifier: false,
                classifier_source: "heuristic",
                final_category: nextCategory,
                final_prompt_key: forcedPromptKey,
              });
              return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
            }
          } catch (e) {
            console.warn("[KB] forced billing fastpath error, sigo flujo normal:", (e as any)?.message || e);
          }
          if (!forcedBillingResolved) {
            finalText = await buildDeterministicBillingReply(pre.msg.hotelId, pre.lang, kbUserText);
            nextCategory = "billing";
            nextSlots = pre.currSlots;
            graphResult = {
              ...(graphResult || {}),
              category: "billing",
              promptKey: "payments_and_billing",
              source: "deterministic_billing_fallback",
            };
            emitRoutingDecision(pre.msg, {
              decision_layer: "bodyLLM",
              route_source: "deterministic_billing_fallback",
              route_match: "RE_BILLING",
              early_return: true,
              used_llm_classifier: false,
              classifier_source: "fallback",
              final_category: nextCategory,
              final_prompt_key: "payments_and_billing",
            });
            return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
          }
        }
        const question = identifyLateralQuestion(normalizeReferenceText(kbUserText));
        const effectsRequested = { kb: false, categoryPatch: false };
        let categoryPatchResult: Parameters<CreateLateralComparison["record"]>[0]["categoryPatchResult"] = "not_requested";
        let kbOutcome: Parameters<CreateLateralComparison["record"]>[0]["kb"] = "not_attempted";
        const allowsCrossDomainFocusOverride =
          !reservationDomainLock.compatible &&
          (
            dominantTurnDomain.dominant === "faq" ||
            dominantTurnDomain.dominant === "policies"
          );
        const hasReservationContext =
          !allowsCrossDomainFocusOverride &&
          (
            pre.inModifyMode ||
            dominantTurnDomain.dominant === "reservation" ||
            dominantTurnDomain.dominant === "pricing" ||
            isRoomTypeFollowup ||
            isGuestsFollowup ||
            isGuestNameFollowup ||
            isAvailabilityVerifyAffirmative ||
            isReservationConfirmFollowup ||
            reservationDomainLock.compatible ||
            isReservationFlowStillActive(pre) ||
            !!pre.stateForPlaybook?.draft ||
            !!pre.stateForPlaybook?.confirmedBooking
          );
        debugLog("[KB] fastpath check", {
          hasReservationContext,
          wantsNearby,
          isRoomTypeFollowup,
          isGuestsFollowup,
          isGuestNameFollowup,
          isAvailabilityVerifyAffirmative,
          isReservationConfirmFollowup,
        });
        const canonicalCorridor = !hasReservationContext && !wantsNearby && !looksEventIntent && !looksTransactionalPricing;
        const canonicalKb = canonicalCorridor && !skipKbFastpath;
        let kbPrecedence: ReturnType<typeof resolveKbFastpathPrecedence> = null;
        let kbPreparationFailed = false;
        if (canonicalKb) {
          try {
            kbPrecedence = resolveKbFastpathPrecedence({
              query: kbUserText,
              lang: pre.lang,
              channel: pre.msg.channel,
              hotelId: pre.msg.hotelId,
              hasRoomImages: await hotelHasRenderableRoomInventoryVisuals(pre),
              hasReservationContext,
              transactionalIntent: looksTransactionalPricing ? { kind: "create", confidence: 0.7 } : null,
            });
            if (kbPrecedence?.promptKey === "room_info_img" && !kbPrecedence.defersToRuntimeAction) {
              const richResolved = await runKbPrecedenceRichPath(pre, kbPrecedence.promptKey);
              if (richResolved) {
                finalText = richResolved.finalText;
                nextCategory = richResolved.nextCategory;
                nextSlots = pre.currSlots;
                graphResult = richResolved.graphResult;
                explicitRich = richResolved.rich;
                emitRoutingDecision(pre.msg, {
                  decision_layer: "bodyLLM",
                  route_source: "kb_precedence_policy",
                  route_match: kbPrecedence.reason,
                  early_return: true,
                  used_llm_classifier: false,
                  classifier_source: "heuristic",
                  final_category: nextCategory,
                  final_prompt_key: kbPrecedence.promptKey,
                });
                return { finalText, nextCategory, nextSlots, needsSupervision, graphResult, rich: explicitRich };
              }
            }
          } catch (error) {
            kbPreparationFailed = true;
            kbOutcome = "error";
            console.warn("[KB] preparation error:", (error as any)?.message || error);
          }
        } else if (canonicalCorridor) {
          debugLog("[KB] skip fast-path for events followup", { text: kbUserText });
        }

        const signals: CreateLateralSignals = {
          createContext: isCreateContextActive(pre),
          activeCreateFlow,
          focus: currentFocus?.subFlow ?? null,
          missingField: nextCreateMissingField,
          dominantDomain: dominantTurnDomain.dominant,
          reservationData: readCreateLateralReservationData(kbUserText, pre.lang),
          lockCompatible: reservationDomainLock.compatible,
          exclusions: {
            modify: pre.inModifyMode,
            nearby: wantsNearby,
            event: looksEventIntent,
            pricing: looksTransactionalPricing,
            eventFollowup: skipKbFastpath,
            visual: hasPhotoSignal || kbPrecedence?.promptKey === "room_info_img",
          },
          question,
          failsafeCategory: question?.category ?? null,
        };
        const lateralDecision = comparison
          ? comparison.plan(signals, comparison.correlation)
          : decideCreateLateral(signals, "handler.inlineKb");
        const decisionId = lateralObserver?.recordLateralDecision(lateralDecision);
        const recordLateral = (outcome: Parameters<CreateLateralComparison["record"]>[0]["outcome"], category?: string) => {
          comparison?.record({ decision: lateralDecision, outcome, kb: kbOutcome, category, effectsRequested, categoryPatchResult });
          if (decisionId) lateralObserver?.recordLateralOutcome({
            decisionId, outcome, kb: kbOutcome, category, categoryRequested: effectsRequested.categoryPatch,
            patchResult: categoryPatchResult,
          });
        };
        const markCategoryPatchRequested = () => {
          effectsRequested.categoryPatch = true;
          categoryPatchResult = "unconfirmed";
        };
        const useLateralPlan = lateralDecision.kind === "informational_lateral";
        const plannedQuestion = useLateralPlan ? lateralDecision.question ?? question : null;
        const hotel = pre.hotelConfig as LateralContext["config"];
        const trace: LateralTrace = { rejection_reason: kbPreparationFailed ? "preparation_error" : null };
        const lateral = plannedQuestion ? {
          trace,
          question: plannedQuestion,
          config: hotel && { hotelId: hotel.hotelId, amenities: hotel.amenities, schedules: hotel.schedules },
        } : undefined;
        const resolutionLog = (source: string) => lateral ? { lateral_resolution: {
          subject: lateral.question.subject, proposition: lateral.question.proposition, ...trace,
          consumer_outcome: kbOutcome, final_source: source,
        } } : {};
        const patchCategory = async (category: string) => {
          try {
            await persistCreateLateralCategoryIfNeeded(
              pre, kbUserText, dominantTurnDomain, category, lateralDecision.categoryPatchEligible, (requested) => {
                markCategoryPatchRequested();
                if (useLateralPlan) admittedKbCategoryRequested = requested;
              }, decisionId,
            );
            if (effectsRequested.categoryPatch) categoryPatchResult = "acknowledged";
          } catch (error) {
            if (!useLateralPlan || !effectsRequested.categoryPatch) throw error;
            // A lost receipt cannot tell us whether the patch took effect.
            console.warn("[KB] lateral category patch unconfirmed");
          }
        };
        const shouldQueryKb = lateralDecision.kb === "canonical" ? canonicalKb : true;
        if (shouldQueryKb && !kbPreparationFailed) {
          try {
            const conversationHistory = getExplicitRecallHistory(pre.lcHistory, kbUserText);
            effectsRequested.kb = true;
            const kb = await answerWithKnowledge({
              question: kbUserText,
              ...(lateral ? { lateral } : {}),
              hotelId: pre.msg.hotelId,
              desiredLang: pre.lang,
              ...(conversationHistory ? { conversationHistory } : {}),
              ...(kbPrecedence && !kbPrecedence.defersToRuntimeAction
                ? { override: { category: kbPrecedence.category, promptKey: kbPrecedence.promptKey } }
                : {}),
            });

            const cat = lateral?.question.category ?? kb.category;
            const safeCat = isSafeAutosendCategory(cat);
            const text = kb.answer?.trim();
            kbOutcome = lateral ? consumeLateral(kb, lateral, pre.msg.hotelId, pre.lang)
              : !kb.ok ? "rejected" : !text ? "empty" : !safeCat ? "unsafe" : "accepted";
            if (!safeCat && kbOutcome === "accepted") {
              kbOutcome = "unsafe";
              trace.rejection_reason = "autosend_category_rejected";
            }
            if (kbOutcome === "accepted" && text) {
              debugLog("[KB] fastpath return", { ok: kb.ok, safeCat, hasText: Boolean(text) });
              finalText = text;
              nextCategory = cat || "retrieval_based";
              nextSlots = pre.currSlots; // KB no toca slots de reserva
              const kbFocus = getConversationFocus(pre.st);
              const { slot, nameLike, orderedDates } = signals.reservationData;
              if (
                !useLateralPlan && shouldAppendFocusContinuation(pre, kbFocus, {
                  isLateralTurn:
                    nextCategory === "amenities_info" ||
                    nextCategory === "checkin_info" ||
                    nextCategory === "checkout_info" ||
                    nextCategory === "billing" ||
                    nextCategory === "support",
                  turnHasReservationData: slot || nameLike || orderedDates,
                })
              ) {
                const continuation = buildFocusContinuationPrompt(pre, kbFocus, nextSlots);
                if (continuation) {
                  finalText = `${String(finalText || "").trim()} ${continuation}`.trim();
                }
              }
              await patchCategory(nextCategory);

              graphResult = {
                ...(lateral ? { lateral: kb.lateral, originalCategory: kb.category } : kb.debug || {}),
                category: cat,
                promptKey: kb.promptKey || null,
                source: "knowledgeBaseAgent",
                ...(!lateral ? { contentTitle: kb.contentTitle, contentBody: kb.contentBody, retrieved: kb.retrieved } : {}),
              };

              // Atajo: no llamamos agentGraph si el KB ya resolvió bien
              emitRoutingDecision(pre.msg, {
                decision_layer: "bodyLLM",
                ...resolutionLog("knowledgeBaseAgent"),
                route_source: "knowledgeBaseAgent",
                route_match: "safe_kb_fastpath",
                early_return: true,
                used_llm_classifier: false,
                classifier_source: "heuristic",
                final_category: nextCategory,
                final_prompt_key: kb.promptKey || null,
              });
              recordLateral("kb", nextCategory);
              return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
            }
          } catch (e) {
            if (useLateralPlan && kbOutcome === "accepted") throw e;
            if (kbOutcome !== "accepted") kbOutcome = "error";
            if (lateral) trace.rejection_reason ??= "preparation_error";
            else console.warn("[KB] answerWithKnowledge error:", (e as any)?.message || e);
          }
        }

        const useFailsafe = lateralDecision.onKbMiss === "failsafe" ||
          (canonicalCorridor && lateralDecision.onKbMiss === "canonical_failsafe");
        const failsafeReply = !useFailsafe ? null : lateral
          ? { category: lateral.question.category, text: renderLateral(lateral.question, pre.lang) }
          : question ? buildDelegatedCreateFailsafeReply(pre.lang, question.subject) : null;
        if (kbOutcome !== "accepted" && failsafeReply) {
          finalText = failsafeReply.text;
          nextCategory = failsafeReply.category;
          nextSlots = pre.currSlots;
          try {
            await patchCategory(nextCategory);
          } catch (error) {
            recordLateral("failed", nextCategory);
            throw error;
          }
          graphResult = {
            ...(graphResult || {}),
            source: "create_lateral_failsafe",
            category: nextCategory,
          };
          emitRoutingDecision(pre.msg, {
            decision_layer: "bodyLLM",
            ...resolutionLog("create_lateral_failsafe"),
            route_source: "create_lateral_failsafe",
            route_match: "pure_create_lateral_after_kb_miss",
            early_return: true,
            used_llm_classifier: false,
            classifier_source: "fallback",
            final_category: nextCategory,
            final_prompt_key: null,
          });
          recordLateral("failsafe", nextCategory);
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
        }

        recordLateral("delegated");

        // Frontera 3: graph path / razonamiento semántico principal
        // Enriquecer el SystemMessage con el estado de slots y reserva
        const systemInstruction = pre.systemInstruction + "\n" + buildStateSummary(pre.currSlots, pre.st);
        debugLog("[bodyLLM] systemInstruction", systemInstruction);

        const lcMessages = [
          new SystemMessage(systemInstruction),
          ...pre.lcHistory,
          new HumanMessage(String(pre.msg.content || "")),
        ];

        const graphInvocationStartedAtMs = Date.now();
        const invocation = observeGraphInvocation(() => agentGraph.invoke({
          hotelId: pre.msg.hotelId,
          conversationId: pre.conversationId,
          guestId: pre.guest?.guestId || pre.msg.guestId || null,
          detectedLanguage: pre.msg.detectedLanguage,
          normalizedMessage: String(pre.msg.content || ""),
          messages: lcMessages,
          reservationSlots: pre.currSlots,
          meta: { channel: pre.msg.channel, prevCategory: pre.prevCategory },
          salesStage: pre.st?.salesStage ?? undefined,
          desiredAction: pre.st?.desiredAction ?? undefined,
        }));
        graphResult = await withTimeout(invocation.result, CONFIG.GRAPH_TIMEOUT_MS, "agentGraph.invoke", invocation.close);
        const graphInvocationCompletedAtMs = Date.now();

        debugLog("[bodyLLM] graphResult", graphResult);
        const last = (graphResult as any)?.messages?.at?.(-1);
        const lastText = extractTextFromLCContent(last?.content);
        const lastAiText = extractLastAIText((graphResult as any)?.messages);
        finalText = ((lastAiText || lastText) || "").trim();
        nextCategory = (graphResult as any).category ?? pre.prevCategory ?? null;
        if (nextCategory === "reservation" && finalText) {
          graphProposalAttribution = {
            startedAtMs: graphInvocationStartedAtMs,
            completedAtMs: graphInvocationCompletedAtMs,
            sourceText: finalText,
          };
        }
        debugLog("[messageHandler] resolved category", {
          nextCategory,
          promptKey: (graphResult as any)?.classified?.promptKey,
          category: (graphResult as any)?.category,
          userQuery: String(pre.msg.content || ""),
        });
        emitRoutingDecision(pre.msg, {
          decision_layer: "graph",
          route_source: String((graphResult as any)?.meta?.debug?.route_source || "graph_path"),
          route_match: String((graphResult as any)?.meta?.debug?.route_match || "agentGraph.invoke"),
          early_return: false,
          used_llm_classifier:
            String((graphResult as any)?.meta?.debug?.route_source || "").includes("llm_classifier") ||
            String((graphResult as any)?.meta?.debug?.route_source || "").includes("forced_llm_classifier") ||
            (graphResult as any)?.intentSource === "llm",
          classifier_source: deriveClassifierSource(graphResult),
          final_category: nextCategory,
          final_prompt_key:
            (graphResult as any)?.promptKey ||
            (graphResult as any)?.classified?.promptKey ||
            null,
        });

        const merged: ReservationSlotsStrict = {
          ...(pre.currSlots || {}),
          ...((graphResult as any).reservationSlots || {}),
        };
        if (typeof merged.numGuests !== "undefined" && typeof merged.numGuests !== "string") {
          merged.numGuests = String((merged as any).numGuests);
        }
        nextSlots = merged;

        // Si KB no tiene contenido para nearby_points*, forzamos retrievalBased directo para evitar fallback genérico
        try {
          const resolved = (graphResult as any)?.resolved;
          const classified = (graphResult as any)?.classified;
          const noContent = resolved?.debug?.reason === "no-content";
          const pk = classified?.promptKey;
          const isNearby = pk === "nearby_points" || pk === "nearby_points_img";
          debugLog("[nearby_points] fallback check", {
            reason: resolved?.debug?.reason,
            promptKey: pk,
            noContent,
            isNearby,
          });
          if (noContent && isNearby) {
            debugLog("[nearby_points] fallback enter", { promptKey: pk });
            debugLog("[nearby_points] forcing retrievalBased fallback", { promptKey: pk });
            const rbState = await retrievalBased({
              hotelId: pre.msg.hotelId,
              conversationId: pre.conversationId,
              normalizedMessage: String(pre.msg.content || ""),
              retrievalLang: pre.lang,
              originalLang: pre.lang,
              messages: lcMessages,
              promptKey: pk,
              category: classified?.category || "retrieval_based",
            });
            const rbLast = (rbState as any)?.messages?.at?.(-1);
            const rbText = extractTextFromLCContent(rbLast?.content);
            const rbRich = (rbState as any)?.meta?.rich as RichPayload | undefined;
            if (rbRich) explicitRich = rbRich;
            if (rbText) {
              finalText = rbText.trim();
              graphResult = {
                ...(graphResult || {}),
                meta: { ...(graphResult as any)?.meta, ...(rbState?.meta || {}) },
              };
            }
          }
        } catch (e) {
          console.warn("[nearby_points] retrievalBased fallback error:", (e as any)?.message || e);
        }
      }

      // Frontera 4: fallback / enrich estructurado post-graph
      // === NEW: enriquecer con structured si aporta algo útil (no bloqueante)
      try {
        Object.assign(state, { finalText, nextCategory, nextSlots, needsSupervision, graphResult, explicitRich });
        await tryBodyLLMStructuredEnrichment(pre, state);
        finalText = state.finalText;
        nextCategory = state.nextCategory;
        nextSlots = state.nextSlots;
        needsSupervision = state.needsSupervision;
        graphResult = state.graphResult;
        explicitRich = state.explicitRich;
      } catch (e) {
        console.warn("[structured] enrich warn:", (e as any)?.message || e);
      }
    } catch (err: any) {
      console.error("❌ [messageHandler] agentGraph error:", { errMsg: err?.message || String(err) });
      // === NEW: structured fallback si el grafo falla
      debugLog("[bodyLLM] agentGraph error", err);
      try {
        Object.assign(state, { finalText, nextCategory, nextSlots, needsSupervision, graphResult, explicitRich });
        await tryBodyLLMStructuredFallback(pre, state);
        finalText = state.finalText;
        nextCategory = state.nextCategory;
        nextSlots = state.nextSlots;
        needsSupervision = state.needsSupervision;
        graphResult = state.graphResult;
        explicitRich = state.explicitRich;
      } catch (e) {
        console.warn("[structured] fallback error:", (e as any)?.message || e);
      }
      if (!finalText) {
        // Si el orquestador está activo, dejamos finalText vacío para que el planner maneje el fallback determinista.
        if (!(pre as any).__orchestratorActive) {
          finalText = ruleBasedFallback(pre.lang, String(pre.msg.content || ""));
          console.warn("⚠️ [graph] finalText vacío → fallback determinista");
        } else {
          console.warn("⚠️ [graph] finalText vacío → delegando fallback determinista al OrchestratorPlanner");
        }
      }
    }
  }
  // FIX-PIPELINE-CREATE-NAME-GATING-09:
  // Si estamos en create y falta SOLO guestName, forzar prompt de nombre antes de fallback genérico.
  {
    const userText = String(pre.msg.content || "").trim();
    const inlineName = looksLikeName(userText) && isSafeGuestName(userText) ? userText : undefined;
    const createGatingSlots = mergeReservationSlots(
      pre.st?.reservationSlots,
      pre.currSlots,
      nextSlots,
      inlineName ? { guestName: inlineName } : {}
    );
    const createMissingField = getNextCreateFlowMissingField(createGatingSlots);
    const createFlowActive = isCreateContextActive(pre);
    if (createFlowActive && createMissingField === "guestName" && nextCategory === "reservation") {
      await persistCreateDraft(pre, createGatingSlots);
      nextCategory = "reservation";
      finalText = buildCreateFlowPrompt(pre.lang, "guestName", pre.msg.channel, createGatingSlots);
    }
  }
  const reservationLocalFallbackNeeded = shouldUseReservationLocalFallback(pre, nextCategory, finalText, reservationDomainLock);
  if (reservationLocalFallbackNeeded) {
    const localFallback = buildReservationLocalFallbackReply(pre, reservationDomainLock, nextSlots);
    nextCategory = localFallback.nextCategory;
    finalText = localFallback.finalText;
    const fallbackSlots = mergeReservationSlots(pre.st?.reservationSlots, pre.currSlots, nextSlots);
    if (Object.keys(fallbackSlots).length > 0) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: {
          ...(pre.st?.reservationSlots || {}),
          ...fallbackSlots,
          locale: pre.lang,
        },
        conversationFocus:
          localFallback.nextCategory === "modify_reservation"
            ? buildConversationFocus("modify")
            : localFallback.nextCategory === "reservation"
              ? buildConversationFocus("create")
              : null,
        activeReservationContext:
          localFallback.nextCategory === "modify_reservation"
            ? pre.st?.activeReservationContext
            : buildDraftReservationContext("collecting"),
        activeFlow: localFallback.nextCategory,
        desiredAction:
          localFallback.nextCategory === "modify_reservation"
            ? "modify"
            : localFallback.nextCategory === "reservation_snapshot"
              ? pre.st?.desiredAction
              : "create",
        salesStage:
          localFallback.nextCategory === "reservation"
            ? (pre.st?.salesStage || "qualify")
            : pre.st?.salesStage,
        lastCategory: localFallback.nextCategory,
        updatedBy: "ai",
      } as any);
    }
  }
  if (!admittedKbCategoryRequested || nextCategory !== admittedKbCategoryRequested) {
    await persistCreateLateralCategoryIfNeeded(pre, rawTurnText, dominantTurnDomain, nextCategory);
  }
  // Post-procesamiento: si seguimos en modo modificación y la respuesta sugiere "contactar al hotel", reorientar a guía de modificación
  if (pre.inModifyMode) {
    // 1) Si el modelo intenta derivar al hotel, forzamos guía de modificación
    if (isContactHotelText(finalText, pre.lang)) {
      finalText = buildModifyGuidance(pre.lang, nextSlots);
    } else {
      // 1.b) Si el modelo respondió con una cotización o pide confirmación sin que el usuario
      //      haya aportado nuevos datos de cambio en este turno, redirigimos a la guía.
      const currText = String(pre.msg.content || "");
      const userDatesNow = extractDateRangeFromText(currText);
      const userMentionedSide = !!detectDateSideFromText(currText);
      const userAffirmAfterVerify = askedToVerifyAvailability(pre.lcHistory, pre.lang) && isPureAffirmative(currText, pre.lang);
      const ackedVerifyInThisReply = /verifico\s+disponibilidad|vou\s+verificar\s+a\s+disponibilidade|check\s+availability/i.test(finalText || "");
      const noNewChangeData = !userDatesNow.checkIn && !userDatesNow.checkOut && !userMentionedSide && !userAffirmAfterVerify;
      if (!ackedVerifyInThisReply && noNewChangeData && isQuoteOrConfirmText(finalText, pre.lang)) {
        finalText = buildModifyGuidance(pre.lang, nextSlots);
      }
    }
  }
  // Activar menú de modificar inmediatamente si detectamos quick intents del usuario
  {
    const userTxt = String(pre.msg.content || "");
    const normalizedUserTxt = normalizeReferenceText(userTxt);
    const mentionsChangeDates = /\b(fechas|fecha|dates|date|datas|data|check-in|check out|check-out|entrada|salida|ingreso)\b/i.test(normalizedUserTxt);
    const mentionsChangeRoom = /\b(habitacion|habitación|tipo de habitacion|tipo de habitación|room type|room|quarto|tipo de quarto)\b/i.test(normalizedUserTxt);
    const mentionsChangeGuests = /\b(cantidad de huespedes|cantidad de huéspedes|huespedes|huéspedes|personas|guests|pessoas)\b/i.test(normalizedUserTxt);
    const hasModifyVerbQuick = /\b(cambiar|modificar|alterar|change)\b/i.test(normalizedUserTxt);
    const modifyLang = resolveReservationConversationLanguage(pre);
    const wantsChangeDates =
      RE_CHANGE_DATES.test(userTxt) ||
      RE_CHANGE_DATES.test(normalizedUserTxt) ||
      (hasModifyVerbQuick && mentionsChangeDates);
    const wantsChangeRoom =
      RE_CHANGE_ROOM.test(userTxt) ||
      RE_CHANGE_ROOM.test(normalizedUserTxt) ||
      (hasModifyVerbQuick && mentionsChangeRoom);
    const wantsChangeGuests =
      RE_CHANGE_GUESTS.test(userTxt) ||
      RE_CHANGE_GUESTS.test(normalizedUserTxt) ||
      (hasModifyVerbQuick && mentionsChangeGuests);
    const immediateTurnSlots = toStrictSlots(extractSlotsFromText(userTxt, pre.lang));
    const immediateDateRange = extractRawOrderedDateRange(userTxt);
    const recentModifyRoomType = getRecentModifyRoomTypeCandidate(pre);
    const knownSlots = mergeReservationSlots(
      pre.st?.reservationSlots,
      recentModifyRoomType ? ({ roomType: recentModifyRoomType } as ReservationSlotsStrict) : undefined,
      nextSlots,
      immediateTurnSlots
    );
    const hasBoundReservationTarget =
      pre.st?.activeReservationContext?.kind === "reservation" &&
      Boolean(pre.st?.activeReservationContext?.reservationId);
    const hasImmediateDateValue = Boolean(immediateDateRange?.checkIn && immediateDateRange?.checkOut);
    const hasImmediateGuestValue = Boolean(immediateTurnSlots.numGuests);
    const hasImmediateRoomValue = Boolean(immediateTurnSlots.roomType);
    const temporalUserDates = await extractSupportedTemporalDateRange(userTxt, pre.lang);
    const temporalSideIntent = detectModifyTemporalSideIntent(userTxt, temporalUserDates);
    const hasTemporalModifySignal = hasModifyDatesEntrySignal(
      temporalSideIntent,
      temporalUserDates,
      immediateDateRange
    );
    const modifyContextActive =
      pre.inModifyMode ||
      pre.st?.activeFlow === "modify_reservation" ||
      pre.st?.desiredAction === "modify" ||
      pre.prevCategory === "modify_reservation" ||
      getConversationFocus(pre.st)?.subFlow === "modify";
    const requestedChangeDates = wantsChangeDates || (modifyContextActive && mentionsChangeDates);
    const requestedChangeRoom = wantsChangeRoom || (modifyContextActive && mentionsChangeRoom);
    const requestedChangeGuests = wantsChangeGuests || (modifyContextActive && mentionsChangeGuests);
    const hasImplicitModifyValueFollowup =
      modifyContextActive &&
      (hasBoundReservationTarget || Boolean(selectedReservationTarget?.reservationId) || Boolean(resolveSingleActionableReservationTarget(pre.st)?.reservationId)) &&
      (hasImmediateDateValue || hasImmediateGuestValue || hasImmediateRoomValue);
    if (
      !activeModifyField &&
      modifyContextActive &&
      (hasBoundReservationTarget || Boolean(selectedReservationTarget?.reservationId) || Boolean(resolveSingleActionableReservationTarget(pre.st)?.reservationId)) &&
      hasTemporalModifySignal &&
      !hasImmediateDateValue &&
      !wantsChangeDates
    ) {
      const partialModifySlots = buildModifyPartialDateSlots(knownSlots, temporalUserDates, temporalSideIntent);
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        reservationSlots: {
          ...partialModifySlots,
          locale: pre.lang,
        },
        modifyState: buildModifyState("dates"),
        conversationFocus: buildConversationFocus("modify"),
        activeFlow: "modify_reservation",
        desiredAction: "modify",
        lastCategory: "modify_reservation",
        updatedBy: "ai",
      } as any);
      finalText = temporalSideIntent
        ? buildAskMissingDate(pre.lang, temporalSideIntent === "checkIn" ? "checkOut" : "checkIn")
        : buildAskNewDates(pre.lang);
      nextSlots = partialModifySlots;
      return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
    }
    if (!activeModifyField && (requestedChangeDates || requestedChangeRoom || requestedChangeGuests || hasImplicitModifyValueFollowup)) {
      if ((pre.inModifyMode || pre.prevCategory === "modify_reservation") && (hasBoundReservationTarget || pre.prevCategory === "modify_reservation")) {
        const requestedFields = resolveRequestedModifyFieldsInOrder(userTxtRaw, {
          dates: requestedChangeDates || hasImmediateDateValue,
          guests: requestedChangeGuests || hasImmediateGuestValue,
          roomType: requestedChangeRoom || hasImmediateRoomValue,
        });
        const activeField: ModifyState["activeField"] =
          requestedFields[0] ||
          (requestedChangeDates || hasImmediateDateValue ? "dates" : requestedChangeGuests || hasImmediateGuestValue ? "guests" : "roomType");
        const immediateFields = normalizeModifyFieldQueue([
          hasImmediateDateValue ? "dates" : null,
          hasImmediateGuestValue ? "guests" : null,
          hasImmediateRoomValue ? "roomType" : null,
        ]);
        const pendingRequestedFields = requestedFields.filter((field) => !immediateFields.includes(field));
        const hasImmediateFieldValue = immediateFields.length > 0;
        if (hasImmediateFieldValue) {
          const ingestedSlots = mergeReservationSlots(knownSlots, immediateTurnSlots, immediateDateRange);
          const nextQueuedModifyState = pendingRequestedFields.length > 0
            ? buildModifyState(pendingRequestedFields[0], pendingRequestedFields.slice(1))
            : buildModifyState(activeField);
          await updateConversationState(pre.msg.hotelId, pre.conversationId, {
            reservationSlots: {
              ...(pre.st?.reservationSlots || {}),
              ...ingestedSlots,
              locale: modifyLang,
            },
            modifyState: nextQueuedModifyState,
            conversationFocus: buildConversationFocus("modify"),
            activeFlow: "modify_reservation",
            desiredAction: "modify",
            lastCategory: "modify_reservation",
            updatedBy: "ai",
          } as any);
          if (pendingRequestedFields.length > 0) {
            finalText = buildModifyFieldPrompt(modifyLang, pendingRequestedFields[0]);
            nextSlots = ingestedSlots;
            return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
          }
          if (activeField === "dates" && ingestedSlots.checkIn && ingestedSlots.checkOut) {
            const previewTarget =
              resolvedModifyTarget?.reservationId
                ? resolvedModifyTarget
                : buildCanonicalReservationTarget(pre.st, resolvedModifyTarget?.reservationId || selectedReservationTarget?.reservationId, "history");
            if (previewTarget?.reservationId) {
              const previewResult = await buildModifyDatesPreviewWithAvailability(pre, previewTarget, ingestedSlots);
              finalText = previewResult.finalText;
              nextSlots = previewResult.nextSlots;
              needsSupervision = needsSupervision || previewResult.needsHandoff;
              return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
            }
          }
          finalText = activeField === "dates"
            ? (modifyLang === "es"
              ? "Perfecto. Tomo esas nuevas fechas para la modificación. ¿Querés cambiar algo más?"
              : modifyLang === "pt"
                ? "Perfeito. Considero essas novas datas para a alteração. Quer mudar mais alguma coisa?"
                : "Got it. I will use those new dates for the change. Would you like to change anything else?")
            : activeField === "guests"
              ? (modifyLang === "es"
                ? "Perfecto. Tomo esa nueva cantidad de huéspedes para la modificación. ¿Querés cambiar algo más?"
                : modifyLang === "pt"
                  ? "Perfeito. Considero essa nova quantidade de hóspedes na alteração. Quer mudar mais alguma coisa?"
                  : "Got it. I will use that new guest count for the change. Would you like to change anything else?")
              : (modifyLang === "es"
                ? "Perfecto. Tomo ese nuevo tipo de habitación para la modificación. ¿Querés cambiar algo más?"
                : modifyLang === "pt"
                  ? "Perfeito. Considero esse novo tipo de quarto na alteração. Quer mudar mais alguma coisa?"
                  : "Got it. I will use that new room type for the change. Would you like to change anything else?");
          nextSlots = ingestedSlots;
          return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
        }
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          modifyState: buildModifyState(activeField, requestedFields.slice(1)),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        if (activeField === "dates") {
          finalText = buildAskNewDates(modifyLang);
        } else if (activeField === "guests") {
          finalText = modifyLang === "es"
            ? "¿Cuál sería la nueva cantidad de huéspedes?"
            : modifyLang === "pt"
              ? "Qual seria a nova quantidade de hóspedes?"
              : "What would be the new number of guests?";
        } else {
          finalText = modifyLang === "es"
            ? "¿Qué tipo de habitación querés ahora?"
            : modifyLang === "pt"
              ? "Qual tipo de quarto você quer agora?"
              : "Which room type would you like now?";
        }
        nextSlots = knownSlots;
        return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
      }
      finalText = buildModifyOptionsMenu(pre.lang, knownSlots, resolvedModifyTarget?.reservationId);
      nextSlots = knownSlots;
    }
  }
  // 2) Manejo robusto de fechas: consolidar y confirmar cuando se aportan fechas,
  //    incluso si el estado no está marcado como "confirmada". Usa historial para follow-up.
  {
    // Si el usuario provee o cambia la cantidad de huéspedes y ya tenemos fechas, recalcular de inmediato
    const msgLower = String(pre.msg.content || "").toLowerCase();
    const guestsFromText = extractSlotsFromText(String(pre.msg.content || ""), pre.lang).numGuests;
    const guestsParsed = guestsFromText ? parseInt(String(guestsFromText), 10) : NaN;
    // Importante: comparar contra los "huéspedes" previos al turno (prevSlotsStrict/estado),
    // no contra nextSlots que ya fusiona el turno actual; así detectamos correctamente el cambio nuevo.
    const prevGuestsVal = pre.prevSlotsStrict?.numGuests || pre.st?.reservationSlots?.numGuests || "";
    const hasNewGuests = Number.isFinite(guestsParsed) && guestsParsed > 0 && String(guestsParsed) !== prevGuestsVal;
    const haveDatesNow = Boolean((nextSlots.checkIn || pre.st?.reservationSlots?.checkIn) && (nextSlots.checkOut || pre.st?.reservationSlots?.checkOut));
    // Legacy recotización eliminada: la recotización por cambio de huéspedes con fechas conocidas
    // es manejada exclusivamente por el OrchestratorPlanner (runOrchestratorPlanner).

    // Oferta de menú compacto de modificación cuando el usuario dice "quiero modificar" y ya hay fechas conocidas
    if (pre.inModifyMode && wantsGenericModify(String(pre.msg.content || ""), pre.lang) && (nextSlots.checkIn || pre.st?.reservationSlots?.checkIn) && (nextSlots.checkOut || pre.st?.reservationSlots?.checkOut)) {
      // Preferimos los slots actuales fusionados, con fallback al estado
      const knownSlots = {
        ...pre.st?.reservationSlots,
        ...nextSlots,
        ...(resolvedModifyTarget
          ? {
            guestName: resolvedModifyTarget.guestName,
            roomType: resolvedModifyTarget.roomType,
            numGuests: resolvedModifyTarget.numGuests,
            checkIn: resolvedModifyTarget.checkIn,
            checkOut: resolvedModifyTarget.checkOut,
          }
          : {}),
      } as ReservationSlotsStrict;
      if (resolvedModifyTarget?.reservationId) {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: { ...knownSlots, locale: pre.lang },
          activeReservationContext: buildFocusedReservationContext(resolvedModifyTarget.reservationId, "confirmed"),
          modifyState: null,
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
      }
      finalText = buildModifyOptionsMenu(pre.lang, knownSlots, resolvedModifyTarget?.reservationId);
      debugLog("[modify-menu] emitted options", { knownSlots });
      // No interrumpimos: permitimos que el resto del flujo siga si añade más detalles
    }

    const userDates = await extractSupportedTemporalDateRange(String(pre.msg.content || ""), pre.lang);
    const tLower = String(pre.msg.content || "").toLowerCase();
    const mentionsDates = /(fecha|fechas|date|dates|data|datas|check\s*-?in|check\s*-?out|ingres(?:o|ar|amos)|inreso|entrada|llegada|arribo|salida|egreso|retirada|partida|sa[ií]da|departure|arrival)/i.test(tLower);
    const datePhrases = [
      // ES
      "nuevas fechas", "fechas nuevas", "cambio de fechas", "cambiar fechas", "modificar fechas", "cambiar fecha", "modificar fecha", "otra fecha", "otras fechas",
      // EN
      "new date", "new dates", "change date", "change the date", "change the dates", "modify date", "modify the date", "modify dates", "update date", "update dates", "booking date", "booking dates",
      // PT
      "data nova", "datas novas", "trocar as datas", "mudar as datas", "alterar as datas", "alterar data"
    ];
    const mentionsNewDates = datePhrases.some((p) => tLower.includes(p));
    const lateCheckoutQ = detectLateCheckoutQuestion(String(pre.msg.content || ""), pre.lang);
    const earlyCheckinQ = detectEarlyCheckinQuestion(String(pre.msg.content || ""), pre.lang);
    // Guard: si es una pregunta de horario de check-in/out, no dispares el flujo de cambio de fechas
    const timeQ = detectCheckinOrCheckoutTimeQuestion(String(pre.msg.content || ""), pre.lang);
    // Disparar flujo de fechas también si hay cualquier token de fecha corto o completo en el mensaje (dd/mm o dd/mm/yyyy)
    const hasAnyDateToken = /\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?/.test(String(pre.msg.content || ''));
    const awaitingAvailabilityFollowup =
      Boolean((pre.st as any)?.pendingAvailabilityVerification) &&
      (
        isPureAffirmative(String(pre.msg.content || ""), pre.lang) ||
        isPureConfirm(String(pre.msg.content || "")) ||
        isAskAvailabilityStatusQuery(String(pre.msg.content || ""), pre.lang)
      );
    const explicitPureAvailabilityInquiryTurn = isExplicitPureAvailabilityInquiryIntent(String(pre.msg.content || ""));
    const currentTurnRelativeWeekendRange = extractRelativeWeekendDateRange(String(pre.msg.content || ""));
    // Solo usamos los slots capturados en el turno actual para decidir si el mensaje ya trae un create completo.
    // El estado persistido no debe hacer pasar un modify como si fuera create.
    const currentTurnCreateSlots = attributeSingleWordDateToPendingCreateCheckout(
      extractSlotsFromText(String(pre.msg.content || ""), pre.lang),
      String(pre.msg.content || ""),
      pre.prevSlotsStrict,
      pre.st,
      pre.prevCategory
    );
    const shouldMergeCreateTemporalDates =
      !pre.inModifyMode &&
      pre.st?.activeFlow !== "modify_reservation" &&
      pre.st?.desiredAction !== "modify" &&
      pre.prevCategory !== "modify_reservation";
    const currentTurnCreateTemporalSlots = shouldMergeCreateTemporalDates
      ? mergeReservationSlots(userDates, currentTurnCreateSlots)
      : currentTurnCreateSlots;
    traceCreateWordDates("after_extractSlotsFromText", {
      checkIn: currentTurnCreateTemporalSlots.checkIn,
      checkOut: currentTurnCreateTemporalSlots.checkOut,
      roomType: currentTurnCreateTemporalSlots.roomType,
      numGuests: currentTurnCreateTemporalSlots.numGuests,
      guestName: currentTurnCreateTemporalSlots.guestName,
      display_name: availabilityPre?.guest?.name,
      source_function: "create_word_dates_runtime",
    });
    const currentTurnCreatePayloadComplete = Boolean(
      currentTurnCreateTemporalSlots.checkIn &&
      currentTurnCreateTemporalSlots.checkOut &&
      currentTurnCreateTemporalSlots.roomType &&
      currentTurnCreateTemporalSlots.numGuests &&
      isSafeGuestName(currentTurnCreateTemporalSlots.guestName || "")
    );
    const currentTurnCarriesDateProgress = Boolean(
      hasAnyDateToken ||
      userDates.checkIn ||
      userDates.checkOut ||
      currentTurnCreateTemporalSlots.checkIn ||
      currentTurnCreateTemporalSlots.checkOut ||
      currentTurnRelativeWeekendRange.checkIn ||
      currentTurnRelativeWeekendRange.checkOut
    );
    const currentTurnCreateReadyToQuote = Boolean(
      currentTurnCreatePayloadComplete &&
      currentTurnCarriesDateProgress
    );
    const currentTurnCreateRangeResolved =
      currentTurnCarriesDateProgress &&
      currentTurnCreatePayloadComplete &&
      pre.st?.salesStage !== "quote" &&
      pre.st?.conversationStage !== "reservation_quoted" &&
      (isCreateContextActive(pre) || looksExplicitNewReservation);
    const createQuoteReadyOnCurrentTurn =
      (
        Boolean(currentTurnRelativeWeekendRange.checkIn && currentTurnRelativeWeekendRange.checkOut) ||
        currentTurnCreateRangeResolved ||
        currentTurnCreateReadyToQuote
      ) &&
      (isCreateContextActive(pre) || looksExplicitNewReservation || currentTurnCreateReadyToQuote);
    traceCreateWordDates("after_create_quote_decision", {
      createQuoteReady: Boolean(
        currentTurnCreateTemporalSlots.checkIn &&
        currentTurnCreateTemporalSlots.checkOut &&
        currentTurnCreateTemporalSlots.roomType &&
        currentTurnCreateTemporalSlots.numGuests &&
        isSafeGuestName(currentTurnCreateTemporalSlots.guestName || "")
      ),
      createQuoteReadyOnCurrentTurn,
      currentTurnCreateRangeResolved,
      currentTurnCarriesDateProgress,
      checkIn: currentTurnCreateTemporalSlots.checkIn,
      checkOut: currentTurnCreateTemporalSlots.checkOut,
      roomType: currentTurnCreateTemporalSlots.roomType,
      numGuests: currentTurnCreateTemporalSlots.numGuests,
      guestName: currentTurnCreateTemporalSlots.guestName,
    });
    const triggerDateFlow =
      !activeModifyField &&
      !explicitPureAvailabilityInquiryTurn &&
      !awaitingAvailabilityFollowup &&
      !createQuoteReadyOnCurrentTurn &&
      !timeQ &&
      !lateCheckoutQ &&
      !earlyCheckinQ &&
      (pre.inModifyMode || mentionsDates || hasAnyDateToken || Boolean(userDates.checkIn || userDates.checkOut));

    if (lateCheckoutQ) {
      finalText = buildLateCheckoutResponse(pre.lang, guestState);
      nextCategory = "checkout_info";
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    } else if (earlyCheckinQ) {
      const hotel = await getHotelConfigSafe(pre.msg.hotelId);
      const { checkIn: confCheckIn } = getConfiguredCheckTimes(hotel);
      finalText = buildEarlyCheckinResponse(pre.lang, guestState, {
        checkInTime: confCheckIn,
        asksLuggage: /\b(valijas?|equipaje|luggage|bags?|bagagem|malas?)\b/i.test(String(pre.msg.content || "")),
      });
      nextCategory = "checkin_info";
      return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
    } else if (timeQ) {
      const hasConfirmedBookingContext = Boolean(
        pre.st?.lastReservation?.reservationId ||
        pre.st?.salesStage === "close"
      );
      if (hasConfirmedBookingContext) {
        try {
          const hotel = await getHotelConfigSafe(pre.msg.hotelId);
          const { checkIn: confCheckIn, checkOut: confCheckOut } = getConfiguredCheckTimes(hotel);
          const asksCheckOut = detectDateSideFromText(String(pre.msg.content || "")) === "checkOut" || /check\s*-?out|salida|egreso|retirada|partida|sa[ií]da/i.test(String(pre.msg.content || ""));
          const time = asksCheckOut ? confCheckOut : confCheckIn;
          if (time && typeof time === "string") {
            finalText = pre.lang === "es"
              ? (asksCheckOut ? `El check-out es hasta las ${time}.` : `El check-in comienza a las ${time}.`)
              : pre.lang === "pt"
                ? (asksCheckOut ? `O check-out vai até ${time}.` : `O check-in começa às ${time}.`)
                : (asksCheckOut ? `Check-out is until ${time}.` : `Check-in starts at ${time}.`);
          } else {
            finalText = pre.lang === "es"
              ? "Puedo consultarlo con recepción y confirmarte el horario exacto de tu reserva."
              : pre.lang === "pt"
                ? "Posso consultar a recepção e confirmar o horário exato da sua reserva."
                : "I can check with reception and confirm the exact time for your booking.";
          }
          nextCategory = asksCheckOut ? "checkout_info" : "checkin_info";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
        } catch {
          finalText = pre.lang === "es"
            ? "Puedo consultarlo con recepción y confirmarte el horario exacto de tu reserva."
            : pre.lang === "pt"
              ? "Posso consultar a recepção e confirmar o horário exato da sua reserva."
              : "I can check with reception and confirm the exact time for your booking.";
          nextCategory = /check\s*-?out|salida|egreso|retirada|partida|sa[ií]da/i.test(String(pre.msg.content || "")) ? "checkout_info" : "checkin_info";
          return { finalText, nextCategory, nextSlots, needsSupervision, graphResult };
        }
      }
      // No sobrescribimos la respuesta aquí: dejamos que el grafo clasifique a retrieval_based
      // y responda desde la base de conocimiento. Solo evitamos disparar el flujo de fechas.
      if (!nextCategory) nextCategory = "retrieval_based";
      // finalText queda como lo devolvió el grafo (idealmente RAG tras la corrección en graph.ts)
    } else if (triggerDateFlow) {
      const modifyTemporalSideIntent = detectModifyTemporalSideIntent(String(pre.msg.content || ""), userDates);
      const hasConfirmedModifyTargetContext =
        Boolean(pre.st?.activeReservationContext?.reservationId) ||
        Boolean(selectedReservationTarget?.reservationId) ||
        Boolean(resolveSingleActionableReservationTarget(pre.st)?.reservationId) ||
        Boolean(pre.st?.lastReservation?.reservationId);
      const shouldPersistPartialModifyDate =
        (pre.inModifyMode ||
          pre.prevCategory === "modify_reservation" ||
          pre.st?.activeFlow === "modify_reservation" ||
          pre.st?.desiredAction === "modify" ||
          hasConfirmedModifyTargetContext) &&
        Boolean(modifyTemporalSideIntent && (userDates.checkIn || userDates.checkOut));
      if (shouldPersistPartialModifyDate && modifyTemporalSideIntent) {
        const partialModifySlots = buildModifyPartialDateSlots(
          {
            ...(pre.st?.reservationSlots || {}),
            ...(nextSlots || {}),
            locale: pre.lang,
          } as ReservationSlotsStrict,
          userDates,
          modifyTemporalSideIntent
        );
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: {
            ...partialModifySlots,
            locale: pre.lang,
          },
          modifyState: buildModifyState("dates"),
          conversationFocus: buildConversationFocus("modify"),
          activeFlow: "modify_reservation",
          desiredAction: "modify",
          lastCategory: "modify_reservation",
          updatedBy: "ai",
        } as any);
        nextSlots = partialModifySlots;
      }
      // 1) Prompts iniciales si no hay fechas todavía
      const hasDateTokenInMsg = hasAnyDateToken; // reutilizamos cálculo previo
      let preserveAskCheckIn: string | null = null;
      if (!hasDateTokenInMsg) {
        const sideIntent = detectDateSideFromText(String(pre.msg.content || ""));
        if (modifyTemporalSideIntent && (userDates.checkIn || userDates.checkOut)) {
          finalText = buildAskMissingDate(
            pre.lang,
            modifyTemporalSideIntent === "checkIn" ? "checkOut" : "checkIn"
          );
        } else if (sideIntent) {
          finalText = buildAskMissingDate(pre.lang, sideIntent);
          if (sideIntent === 'checkIn') preserveAskCheckIn = finalText; // preservar si luego se genera confirmación accidental
        } else if (mentionsNewDates || mentionsDates) {
          finalText = buildAskNewDates(pre.lang);
        }
      }
      // 2) Consolidación modular (multi-fecha, herencia de año, follow-ups)
      try {
        const cons = (await import('./pipeline/dateConsolidation')).consolidateDates({
          lang: pre.lang,
          msgText: String(pre.msg.content || ''),
          lcHistory: pre.lcHistory,
          // IMPORTANTE: usar los slots PREVIOS (estado persistido antes de este turno)
          // y NO currSlots (que ya incluye fechas del mensaje actual). Si pasamos currSlots
          // la consolidación no detecta cambios (isDifferent === false) y no genera confirmación.
          prevSlots: { checkIn: pre.prevSlotsStrict?.checkIn, checkOut: pre.prevSlotsStrict?.checkOut },
          nextSlots,
          st: pre.st,
          preserveAskCheckInPrompt: preserveAskCheckIn,
        });
        if (cons.changed) {
          const userProvidedSomeDate = /\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?/.test(String(pre.msg.content || ''));
          const userModifiesCheckInWithoutDate = !userProvidedSomeDate && /modificar\s+.*check\s*-?in|change\s+.*check-?in/i.test(String(pre.msg.content || ''));
          const isEmpty = !finalText || /^(entendido\.?|ok\.?|vale\.?|perfecto\.?|claro\.?|sí\.?|si\.?|okay\.?|de acuerdo\.?|great\.?|sure\.?)$/i.test((finalText || '').trim());
          if (!userModifiesCheckInWithoutDate && (isEmpty || cons.finalText)) {
            nextSlots = cons.nextSlots as any;
            if (cons.finalText) finalText = cons.finalText;
          }
          if (cons.preservedPrompt && /anot[eé] nuevas fechas|anotei as novas datas|noted the new dates/i.test(finalText || '')) {
            finalText = cons.preservedPrompt; // restaurar prompt original
          }
        }
      } catch (e) { console.warn('[dates] consolidateDates error', (e as any)?.message || e); }

      // Salvaguarda adicional: si tras la consolidación tenemos un rango NUEVO (checkIn+checkOut)
      // distinto al rango previo y la respuesta quedó en un ack genérico ("Entendido.",
      // "Podemos modificar tu reserva confirmada...", etc.), forzamos la confirmación temprana
      // con el formato esperado por los tests ("Anoté nuevas fechas: dd/mm/aaaa → dd/mm/aaaa ...").
      try {
        const prevCI = pre.prevSlotsStrict?.checkIn;
        const prevCO = pre.prevSlotsStrict?.checkOut;
        const newCI = nextSlots.checkIn;
        const newCO = nextSlots.checkOut;
        const createQuoteReadySlots = mergeReservationSlots(pre.st?.reservationSlots, currentTurnCreateTemporalSlots, nextSlots);
        const createQuoteReady =
          (
            Boolean(currentTurnRelativeWeekendRange.checkIn && currentTurnRelativeWeekendRange.checkOut) ||
            currentTurnCreateRangeResolved ||
            currentTurnCreateReadyToQuote
          ) &&
          (isCreateContextActive(pre) || looksExplicitNewReservation || currentTurnCreateReadyToQuote) &&
          !getNextCreateFlowMissingField(createQuoteReadySlots);
        if (newCI && newCO && (newCI !== prevCI || newCO !== prevCO)) {
          const txt = (finalText || '').trim();
          // Fechas ya presentes? si ya mencionamos dd/mm/yyyy evitamos duplicar
          const hasDatesMentioned = /\d{2}\/\d{2}\/\d{4}/.test(txt);
          const genericAck = /^(entendido\.?|perfecto\.?|ok\.?|vale\.?|claro\.?|podemos modificar tu reserva confirmada\.|dime que deseas modificar de tu reserva\.?|podemos modificar tu reserva confirmada\. dime qué quieres cambiar\.?)/i.test(txt);
          if ((!txt || genericAck || !hasDatesMentioned)) {
            const toDDMMYYYY = (iso?: string) => {
              if (!iso) return iso || '';
              const m = iso.match(/(\d{4})-(\d{2})-(\d{2})/);
              return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
            };
            const ciTxt = toDDMMYYYY(newCI);
            const coTxt = toDDMMYYYY(newCO);
            // Sólo sobre-escribimos si no preservamos un prompt explícito de pedir fecha faltante
            if (!modifyExecutionActive && !createQuoteReady && !/¿cu[aá]l es la fecha de check\-?out|what is the check\-?out date|qual é a data de check\-?out/i.test(txt)) {
              finalText = pre.lang === 'es'
                ? `Anoté nuevas fechas: ${ciTxt} → ${coTxt}. ¿Deseás que verifique disponibilidad y posibles diferencias?`
                : pre.lang === 'pt'
                  ? `Anotei as novas datas: ${ciTxt} → ${coTxt}. Deseja que eu verifique a disponibilidade e possíveis diferenças?`
                  : `Noted the new dates: ${ciTxt} → ${coTxt}. Do you want me to check availability and any differences?`;
            }
          }
        }
      } catch (e) {
        console.warn('[dates][safeguard] error', (e as any)?.message || e);
      }

      // Reparación específica follow-up: caso "vamos a ingresar el 03/10/2025" (pregunta check-out)
      // seguido por "05/10/2025". Si la confirmación resultante duplica la segunda fecha (X → X)
      // intentamos recuperar la fecha única previa del historial y reconstruir el rango correcto.
      try {
        const hasDuplicateRange = /Anot[eé] nuevas fechas: (\d{2}\/\d{2}\/\d{4}) \u2192 \1/i.test(finalText || '');
        if (hasDuplicateRange) {
          // Buscar en el historial último mensaje de usuario con UNA sola fecha distinta a la actual
          const currentDates = (String(pre.msg.content || '').match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/g) || []).map(d => d);
          const currentDate = currentDates[0];
          let previousSingle: string | null = null;
          for (let i = pre.lcHistory.length - 1; i >= 0; i--) {
            const m = pre.lcHistory[i];
            if (m instanceof HumanMessage) {
              const txt = String(m.content || '');
              const dates = txt.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/g) || [];
              if (dates.length === 1 && dates[0] !== currentDate) { previousSingle = dates[0]; break; }
            }
          }
          if (previousSingle && currentDate) {
            // Normalizar a dd/mm/yyyy (ya lo están) y asegurar orden cronológico
            const toISO = (d: string) => {
              const [dd, mm, yyyy] = d.split(/[\/\-]/); return `${yyyy}-${mm}-${dd}`;
            };
            const d1ISO = toISO(previousSingle);
            const d2ISO = toISO(currentDate);
            const ciISO = new Date(d1ISO) <= new Date(d2ISO) ? d1ISO : d2ISO;
            const coISO = ciISO === d1ISO ? d2ISO : d1ISO;
            const toDDMMYYYY = (iso?: string) => iso ? iso.replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '';
            const ciTxt = toDDMMYYYY(ciISO);
            const coTxt = toDDMMYYYY(coISO);
            // Actualizar slots y texto de confirmación
            nextSlots.checkIn = ciISO; nextSlots.checkOut = coISO;
            if (!modifyExecutionActive) {
              finalText = pre.lang === 'es'
                ? `Anoté nuevas fechas: ${ciTxt} → ${coTxt}. ¿Deseás que verifique disponibilidad y posibles diferencias?`
                : pre.lang === 'pt'
                  ? `Anotei as novas datas: ${ciTxt} → ${coTxt}. Deseja que eu verifique a disponibilidade e possíveis diferenças?`
                  : `Noted the new dates: ${ciTxt} → ${coTxt}. Do you want me to check availability and any differences?`;
            }
          }
        }
      } catch (e) { console.warn('[dates][repair-duplicate-range] error', (e as any)?.message || e); }
    }
  }

  // 3) Si el turno anterior fue una pregunta de verificación de disponibilidad y el usuario
  //    responde afirmativamente ("sí", "ok", "por favor", etc.), siempre confirmamos la acción
  //    usando el rango de fechas más reciente propuesto (historial) antes que slots antiguos del estado.
  //    Importante: sobreescribimos cualquier salida previa para garantizar el ACK explícito
  //    con "verifico disponibilidad" y las fechas en formato dd/mm/aaaa (requisito de test).
  if (isVerifyAvailabilityAffirmative) {
    const proposed = getProposedAvailabilityRange(pre.lcHistory);
    const ciISO = pendingAvailabilityVerification?.checkIn || proposed.checkIn || nextSlots.checkIn || pre.st?.reservationSlots?.checkIn;
    const coISO = pendingAvailabilityVerification?.checkOut || proposed.checkOut || nextSlots.checkOut || pre.st?.reservationSlots?.checkOut;
          const createQuoteSlots = mergeReservationSlots(pre.st?.reservationSlots, createDraftConsistency.sanitizedSlots, nextSlots, {
            checkIn: ciISO,
            checkOut: coISO,
          });
          traceCreateWordDates("before_availability_or_create_prompt", {
            source_function: "isAskAvailabilityStatusQuery",
            missingField: getNextCreateFlowMissingField(createQuoteSlots),
            checkIn: createQuoteSlots.checkIn,
            checkOut: createQuoteSlots.checkOut,
            roomType: createQuoteSlots.roomType,
            numGuests: createQuoteSlots.numGuests,
            guestName: createQuoteSlots.guestName,
          });
    if (quoteGatedCreateFlow) {
      const createDraftConsistency = validateCreateDraftConsistency(pre.lang, createQuoteSlots);
      if (!createDraftConsistency.valid) {
        await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
        finalText = createDraftConsistency.message;
        return {
          finalText,
          nextCategory: "reservation",
          nextSlots: { ...createDraftConsistency.sanitizedSlots },
          needsSupervision,
          graphResult,
        };
      }
    }
    if (quoteGatedCreateFlow && !isCreateStateReadyForQuote(createQuoteSlots)) {
      const missingField = getNextCreateFlowMissingField(createQuoteSlots);
      if (missingField && (pre.msg.channel === "email" || missingField === "checkIn" || missingField === "checkOut" || missingField === "roomType")) {
        await persistCreateDraft(pre, createQuoteSlots);
        finalText = buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, createQuoteSlots as ReservationSlotsStrict);
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
    }
    const ci = ciISO ? (isoToDDMMYYYY(ciISO) || ciISO) : undefined;
    const co = coISO ? (isoToDDMMYYYY(coISO) || coISO) : undefined;
    if (ci && co) {
      const availabilityDateCoherence = assessReservationDateCoherence(ciISO, coISO);
      if (availabilityDateCoherence && !availabilityDateCoherence.ok) {
        finalText = buildInvalidReservationDatesReply(pre.lang, availabilityDateCoherence.reason);
        return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
      }
      try {
        let availabilityNeedsHandoff = false;
        if (modifyExecutionActive) {
          const modifyReservationId = getModifyExecutionReservationId(pre, reservationReference, resolvedModifyTarget);
          const modifyTarget = modifyReservationId
            ? getReservationReferenceTargetById(pre.st, modifyReservationId)
            : null;
          if (!modifyTarget?.reservationId) {
            finalText = buildModifyInactiveTargetReply(pre.lang);
            return { finalText, nextCategory: "modify_reservation", nextSlots, needsSupervision, graphResult };
          }
          const modifySnapshot = {
            guestName: modifyTarget.guestName || pre.st?.reservationSlots?.guestName,
            roomType: modifyTarget.roomType || nextSlots.roomType || pre.st?.reservationSlots?.roomType,
            numGuests: resolveAuthoritativeNumGuests(modifyTarget, nextSlots.numGuests || pre.st?.reservationSlots?.numGuests),
            checkIn: ciISO,
            checkOut: coISO,
            locale: pre.lang,
          } as ReservationSlotsStrict;
          const previewResult = await buildModifyDatesPreviewWithAvailability(pre, modifyTarget, modifySnapshot);
          finalText = previewResult.finalText;
          nextSlots = previewResult.nextSlots;
          availabilityNeedsHandoff = previewResult.needsHandoff;
          needsSupervision = needsSupervision || availabilityNeedsHandoff;
          nextCategory = "modify_reservation";
        } else {
          // Línea de acuse explícito con "verifico" y fechas en dd/mm/aaaa
          const ackLine = pre.lang === "es"
            ? `Perfecto, verifico disponibilidad para ${ci} → ${co}.`
            : pre.lang === "pt"
              ? `Perfeito, vou verificar a disponibilidade para ${ci} → ${co}.`
              : `Great, I'll check availability for ${ci} → ${co}.`;
          const res = await finalizeDeterministicCreateProposal({
            pre,
            availabilityPre,
            slots: {
              ...mergeReservationSlots(pre.st?.reservationSlots, nextSlots, {
                checkIn: ciISO,
                checkOut: coISO,
              }),
              locale: pre.lang,
            } as ReservationSlotsStrict,
            checkIn: ciISO!,
            checkOut: coISO!,
            prefixText: ackLine,
          });
          finalText = res.finalText;
          nextSlots = res.nextSlots;
          availabilityNeedsHandoff = Boolean(res.needsHandoff);
        }
        if (availabilityNeedsHandoff) {
          needsSupervision = true;
        }
      } catch (e) {
        // Fallback a simple confirmación si la herramienta falla
        finalText = pre.lang === "es"
          ? `Perfecto, verifico disponibilidad para ${ci} → ${co}. Te aviso en un momento.`
          : pre.lang === "pt"
            ? `Perfeito, vou verificar a disponibilidade para ${ci} → ${co}. Aviso você em instantes.`
            : `Great, I'll check availability for ${ci} → ${co}. I'll let you know shortly.`;
      }
    } else {
      // Si por algún motivo no tenemos ambas fechas aún, pedimos la faltante
      const missing = !ciISO ? "checkIn" : !coISO ? "checkOut" : undefined;
      if (missing) finalText = buildAskMissingDate(pre.lang, missing as any, modifyExecutionActive ? "modify" : "create");
    }
    return {
      finalText,
      nextCategory: nextCategory || (modifyExecutionActive ? "modify_reservation" : "reservation"),
      nextSlots,
      needsSupervision,
      graphResult,
    };
  }

  // 4) Follow-up del usuario consultando estado de la verificación ("pudiste confirmar/verificar?")
  //    Si hay una propuesta previa o al menos un rango de fechas reciente, intentamos ejecutar
  //    la verificación ahora mismo y devolvemos el resultado (evita derivar a retrieval).
  if (isAskAvailabilityStatusQuery(String(pre.msg.content || ""), pre.lang)) {
    try {
      const proposed = getProposedAvailabilityRange(pre.lcHistory);
      const ciISO = proposed.checkIn || nextSlots.checkIn || pre.st?.reservationSlots?.checkIn;
      const coISO = proposed.checkOut || nextSlots.checkOut || pre.st?.reservationSlots?.checkOut;
      const createQuoteSlots = mergeReservationSlots(pre.st?.reservationSlots, createDraftConsistency.sanitizedSlots, nextSlots, {
        checkIn: ciISO,
        checkOut: coISO,
      });
      traceCreateWordDates("before_availability_or_create_prompt", {
        source_function: "isVerifyAvailabilityAffirmative",
        missingField: getNextCreateFlowMissingField(createQuoteSlots),
        checkIn: createQuoteSlots.checkIn,
        checkOut: createQuoteSlots.checkOut,
        roomType: createQuoteSlots.roomType,
        numGuests: createQuoteSlots.numGuests,
        guestName: createQuoteSlots.guestName,
      });
      if (quoteGatedCreateFlow) {
        const createDraftConsistency = validateCreateDraftConsistency(pre.lang, createQuoteSlots);
        if (!createDraftConsistency.valid) {
          await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
          finalText = createDraftConsistency.message;
          return {
            finalText,
            nextCategory: "reservation",
            nextSlots: { ...createDraftConsistency.sanitizedSlots },
            needsSupervision,
            graphResult,
          };
        }
      }
      if (quoteGatedCreateFlow && !isCreateStateReadyForQuote(createQuoteSlots)) {
        const missingField = getNextCreateFlowMissingField(createQuoteSlots);
        if (missingField && (pre.msg.channel === "email" || missingField === "checkIn" || missingField === "checkOut" || missingField === "roomType")) {
          await persistCreateDraft(pre, createQuoteSlots);
          finalText = buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, createQuoteSlots as ReservationSlotsStrict);
          return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
        }
      }
      if (ciISO && coISO) {
        const availabilityStatusDateCoherence = assessReservationDateCoherence(ciISO, coISO);
        if (availabilityStatusDateCoherence && !availabilityStatusDateCoherence.ok) {
          finalText = buildInvalidReservationDatesReply(pre.lang, availabilityStatusDateCoherence.reason);
          return { finalText, nextCategory: "reservation", nextSlots, needsSupervision, graphResult };
        }
        if (modifyExecutionActive) {
          const res = await runAvailabilityCheck(availabilityPre, { ...nextSlots }, ciISO, coISO);
          finalText = applyConversationalProposalVocative(res.finalText, pre.lang, availabilityPre.guest);
          nextSlots = { ...nextSlots, ...res.nextSlots };
          const modifyReservationId = getModifyExecutionReservationId(pre, reservationReference, resolvedModifyTarget);
          await persistModifyExecutionContext(pre, modifyReservationId, {
            reservationSlots: {
              ...(pre.st?.reservationSlots || {}),
              ...(res.nextSlots || {}),
              locale: pre.lang,
            },
            lastProposal: {
              text: finalText,
              available: true,
            },
            salesStage: "quote",
            conversationStage: "reservation_quoted",
          });
          nextCategory = "modify_reservation";
          if (res.needsHandoff) {
            needsSupervision = true;
          }
        } else {
          const res = await finalizeDeterministicCreateProposal({
            pre,
            availabilityPre,
            slots: {
              ...createQuoteSlots,
              locale: pre.lang,
            } as ReservationSlotsStrict,
            checkIn: ciISO,
            checkOut: coISO,
          });
          finalText = res.finalText;
          nextSlots = res.nextSlots;
          if (res.needsHandoff) {
            needsSupervision = true;
          }
        }
      } else {
        // Si faltan fechas aún, pedir explícitamente
        const missing = !ciISO ? "checkIn" : "checkOut";
        finalText = buildAskMissingDate(pre.lang, missing as any, modifyExecutionActive ? "modify" : "create");
      }
    } catch (e) {
      console.warn("[followup-status] availability error:", (e as any)?.message || e);
      finalText = pre.lang === "es"
        ? "Tuve un problema al consultar la disponibilidad. ¿Podés intentar nuevamente?"
        : pre.lang === "pt"
          ? "Tive um problema ao verificar a disponibilidade. Pode tentar novamente?"
          : "I had an issue checking availability. Could you try again?";
    }
  }
  const promptKeyUsed = String((graphResult as any)?.classified?.promptKey || "");
  const isAmenitiesTurn =
    nextCategory === "amenities" ||
    nextCategory === "amenities_info" ||
    ["amenities_list", "pool_gym_spa", "breakfast_bar", "parking"].includes(promptKeyUsed);
  const isBillingTurn =
    nextCategory === "billing" ||
    ["payments_and_billing", "invoice_receipts"].includes(promptKeyUsed);
  const isSupportTurn =
    nextCategory === "support" ||
    ["contact_support"].includes(promptKeyUsed);
  if (isAmenitiesTurn) {
    finalText = stripOffTopicAmenitiesTail(String(finalText || ""), pre.lang);
    finalText = applyCommittedHotelTone(String(finalText || ""), pre.lang);
  }
  if (isBillingTurn) {
    finalText = await harmonizeBillingCurrencyAnswer(
      String(finalText || ""),
      String(pre.msg.content || ""),
      pre.msg.hotelId,
      pre.lang
    );
    finalText = stripOffTopicBillingTail(String(finalText || ""), pre.lang);
    finalText = ensureBillingContextualFollowup(String(finalText || ""), pre.lang);
  }
  if (isSupportTurn) {
    finalText = applyCommittedHotelTone(String(finalText || ""), pre.lang);
  }
  const focusAfterTurn = getConversationFocus(pre.st);
  const focusTurnExtractedSlots = extractSlotsFromText(String(pre.msg.content || ""), pre.lang);
  const focusTurnHasReservationData = Boolean(
    focusTurnExtractedSlots.checkIn ||
    focusTurnExtractedSlots.checkOut ||
    focusTurnExtractedSlots.roomType ||
    focusTurnExtractedSlots.numGuests ||
    looksLikeName(String(pre.msg.content || "")) ||
    extractRawOrderedDateRange(String(pre.msg.content || ""))?.checkIn
  );
  if (
    shouldAppendFocusContinuation(pre, focusAfterTurn, {
      isLateralTurn: isAmenitiesTurn,
      turnHasReservationData: focusTurnHasReservationData,
    })
  ) {
    const continuation = buildFocusContinuationPrompt(pre, focusAfterTurn, nextSlots);
    if (continuation) {
      finalText = `${String(finalText || "").trim()} ${continuation}`.trim();
    }
  }
  if (shouldClearSelectedReservationTargetForCategory(nextCategory, promptKeyUsed)) {
    const shouldPreserveModifyTarget = Boolean(
      (pre.inModifyMode ||
        pre.st?.activeFlow === "modify_reservation" ||
        pre.st?.desiredAction === "modify" ||
        pre.prevCategory === "modify_reservation" ||
        getConversationFocus(pre.st)?.subFlow === "modify") &&
      (pre.st?.selectedReservationTarget?.reservationId ||
        (pre.st?.activeReservationContext?.kind === "reservation" &&
          pre.st.activeReservationContext.reservationId))
    );
    if (!shouldPreserveModifyTarget) {
      await updateConversationState(pre.msg.hotelId, pre.conversationId, {
        selectedReservationTarget: null,
        updatedBy: "ai",
      } as any);
    }
  }
  const quotedReservationSnapshot = {
      ...mergeReservationSlots(
        pre.st?.reservationSlots,
        createDraftConsistency.sanitizedSlots,
        nextSlots
      ),
    locale: pre.lang,
  };
  if (
    quoteGatedCreateFlow &&
    !modifyExecutionActive &&
    !hasConfirmedBookingContext &&
    (isQuoteOrConfirmText(String(finalText || ""), pre.lang) || isVerifyAvailabilityPrompt(String(finalText || "")))
  ) {
    const createDraftConsistency = validateCreateDraftConsistency(pre.lang, quotedReservationSnapshot as ReservationSlotsStrict);
    if (!createDraftConsistency.valid) {
      await persistCreateDraftSnapshot(pre, createDraftConsistency.sanitizedSlots);
      nextCategory = "reservation";
      finalText = createDraftConsistency.message;
    } else if (!isCreateStateReadyForQuote(quotedReservationSnapshot as ReservationSlotsStrict)) {
      const missingField = getNextCreateFlowMissingField(quotedReservationSnapshot as ReservationSlotsStrict);
      if (missingField) {
        await persistCreateDraft(pre, quotedReservationSnapshot as ReservationSlotsStrict);
        nextCategory = "reservation";
        finalText = buildCreateFlowPrompt(pre.lang, missingField, pre.msg.channel, quotedReservationSnapshot as ReservationSlotsStrict);
      }
    }
  }
  if (
    !modifyExecutionActive &&
    isQuoteOrConfirmText(String(finalText || ""), pre.lang) &&
    quotedReservationSnapshot.roomType &&
    quotedReservationSnapshot.checkIn &&
    quotedReservationSnapshot.checkOut &&
    quotedReservationSnapshot.numGuests &&
    isSafeGuestName(quotedReservationSnapshot.guestName || "")
  ) {
    finalText = applyConversationalProposalVocative(String(finalText || ""), pre.lang, availabilityPre.guest);
  }
  const normalizedFinalTextForOutput = stripGlobalTailNoise(String(finalText || ""));
  if (
    !modifyExecutionActive &&
    isQuoteOrConfirmText(String(finalText || ""), pre.lang) &&
    quotedReservationSnapshot.roomType &&
    quotedReservationSnapshot.checkIn &&
    quotedReservationSnapshot.checkOut &&
    quotedReservationSnapshot.numGuests &&
    isSafeGuestName(quotedReservationSnapshot.guestName || "")
  ) {
    await updateConversationState(pre.msg.hotelId, pre.conversationId, {
      reservationSlots: quotedReservationSnapshot,
      ...(graphProposalAttribution
        ? {}
        : {
          lastProposal: {
            text: normalizedFinalTextForOutput,
            available: true,
          },
        }),
      conversationFocus: buildConversationFocus("create"),
      activeReservationContext: buildDraftReservationContext("quoted"),
      activeFlow: "reservation",
      desiredAction: "create",
      salesStage: "quote",
      conversationStage: "reservation_quoted",
      lastCategory: "reservation",
      updatedBy: "ai",
    } as any);
    await tryUpdateAttributedCreateProposalText({
      pre,
      attribution: graphProposalAttribution,
      snapshot: quotedReservationSnapshot as ReservationSlotsStrict,
      finalText: normalizedFinalTextForOutput,
    });
  }
  finalText = normalizedFinalTextForOutput;
  const rich = explicitRich ?? (graphResult as any)?.meta?.rich;
  traceCreateWordDates("final_output_boundary", {
    force: isCreateWordDatesTraceCandidate(String(pre.msg.content || "")),
    sourceFunction: "bodyLLM.final_output_boundary",
    finalText,
    nextSlots,
    currSlots: pre.currSlots,
    stateForPlaybookDraft: pre.stateForPlaybook?.draft,
    quotedReservationSnapshot,
    nextCategory,
  });
  if (!(graphResult as any)?.meta?.debug?.route_source && finalText) {
    emitRoutingDecision(pre.msg, {
      decision_layer: "bodyLLM",
      route_source: "bodyLLM_postprocess",
      route_match: "final_text_emitted",
      early_return: false,
      used_llm_classifier: false,
      classifier_source: "fallback",
      final_category: nextCategory,
      final_prompt_key:
        (graphResult as any)?.promptKey ||
        (graphResult as any)?.classified?.promptKey ||
        null,
    });
  }
  debugLog("[bodyLLM] OUT", { finalText, nextCategory, nextSlots, needsSupervision, graphResult });
  return { finalText, nextCategory, nextSlots, needsSupervision, graphResult, rich };
}

function stripOffTopicAmenitiesTail(text: string, lang: "es" | "en" | "pt"): string {
  const raw = String(text || "").trim();
  if (!raw) return raw;
  const patterns =
    lang === "es"
      ? [
        /(?:\n|\r\n){1,}si deseas explorar la zona[\s\S]*$/i,
        /(?:\n|\r\n){1,}te recomiendo visitar[\s\S]*$/i,
        /(?:\n|\r\n){1,}¿hay alguna actividad específica[\s\S]*$/i,
      ]
      : lang === "pt"
        ? [
          /(?:\n|\r\n){1,}se quiser explorar a regi[aã]o[\s\S]*$/i,
          /(?:\n|\r\n){1,}recomendo visitar[\s\S]*$/i,
        ]
        : [
          /(?:\n|\r\n){1,}if you want to explore the area[\s\S]*$/i,
          /(?:\n|\r\n){1,}i recommend visiting[\s\S]*$/i,
        ];
  let out = raw;
  for (const re of patterns) out = out.replace(re, "").trim();
  return out;
}

function stripOffTopicBillingTail(text: string, lang: "es" | "en" | "pt"): string {
  const raw = String(text || "").trim();
  if (!raw) return raw;
  const patterns =
    lang === "es"
      ? [
        /(?:\n|\r\n){1,}¿prefer[íi]s opciones tranquilas o con m[aá]s movimiento\??[\s\S]*$/i,
        /(?:\n|\r\n){1,}si deseas explorar la zona[\s\S]*$/i,
        /(?:\n|\r\n){1,}te recomiendo visitar[\s\S]*$/i,
        /(?:\n|\r\n){1,}¿le gustar[íi]a saber m[aá]s sobre alg[uú]n otro servicio o actividad en la zona\??[\s\S]*$/i,
        /(?:\n|\r\n){1,}¿te gustar[íi]a saber m[aá]s sobre las actividades en la zona\??[\s\S]*$/i,
        /(?:\n|\r\n){1,}¿hay alg[uú]n otro aspecto en el que pueda ayudarle\??[\s\S]*$/i,
      ]
      : lang === "pt"
        ? [
          /(?:\n|\r\n){1,}voc[eê] prefere op[cç][oõ]es tranquilas ou com mais movimento\??[\s\S]*$/i,
          /(?:\n|\r\n){1,}gostaria de saber mais sobre algum outro servi[cç]o ou atividade na regi[aã]o\??[\s\S]*$/i,
        ]
        : [
          /(?:\n|\r\n){1,}do you prefer quiet options or more activity\??[\s\S]*$/i,
          /(?:\n|\r\n){1,}would you like to know more about other services or activities in the area\??[\s\S]*$/i,
        ];
  let out = raw;
  for (const re of patterns) out = out.replace(re, "").trim();
  return out;
}

async function harmonizeBillingCurrencyAnswer(
  answer: string,
  userText: string,
  hotelId: string,
  lang: "es" | "en" | "pt"
): Promise<string> {
  const norm = String(userText || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const asksAcceptance = /(aceptan|acepta|pagar con|pay with|accept|aceitam|aceita|pagar com)/i.test(norm);
  if (!asksAcceptance) return answer;

  const aliases: Array<{ code: string; re: RegExp }> = [
    { code: "BTC", re: /\b(btc|bitcoin)\b/i },
    { code: "USDT", re: /\b(usdt|tether)\b/i },
    { code: "ETH", re: /\b(eth|ethereum)\b/i },
    { code: "USDC", re: /\b(usdc)\b/i },
  ];
  const hit = aliases.find((a) => a.re.test(norm));
  if (!hit) return answer;

  try {
    const cfg = await getHotelConfig(hotelId);
    const currencies = new Set<string>(
      [
        ...(Array.isArray((cfg as any)?.payments?.currencies) ? (cfg as any).payments.currencies : []),
        (cfg as any)?.payments?.currency,
      ]
        .filter(Boolean)
        .map((x: any) => String(x).trim().toUpperCase())
    );
    const accepted = currencies.has(hit.code);
    if (accepted) {
      const isNegative = new RegExp(`\\b(no\\s+aceptamos|no\\s+admitimos)\\b[\\s\\S]*\\b${hit.code}\\b`, "i").test(answer);
      if (!isNegative) return answer;
      return lang === "es"
        ? `Sí, ${hit.code} está habilitado actualmente como medio de pago.\n\n¿Querés que te detalle monedas y comprobantes disponibles?`
        : lang === "pt"
          ? `Sim, ${hit.code} está habilitado atualmente como meio de pagamento.\n\nQuer que eu detalhe moedas e comprovantes disponíveis?`
          : `Yes, ${hit.code} is currently enabled as a payment method.\n\nDo you want details on available currencies and invoices?`;
    }

    const enabledList = Array.from(currencies).join(", ") || (lang === "es" ? "sin monedas configuradas" : lang === "pt" ? "sem moedas configuradas" : "no currencies configured");
    return lang === "es"
      ? `Por el momento ${hit.code} está deshabilitado. Si querés, lo consulto con recepción y te confirmo alternativas para tu reserva.\n\nMonedas habilitadas hoy: ${enabledList}.`
      : lang === "pt"
        ? `No momento, ${hit.code} está desabilitado. Se quiser, consulto a recepção e confirmo alternativas para a sua reserva.\n\nMoedas habilitadas hoje: ${enabledList}.`
        : `At the moment, ${hit.code} is disabled. If you want, I can check with reception and confirm alternatives for your booking.\n\nEnabled currencies today: ${enabledList}.`;
  } catch {
    return answer;
  }
}

function ensureBillingContextualFollowup(text: string, lang: "es" | "en" | "pt"): string {
  const out = String(text || "").trim();
  if (!out) return out;
  const hasQuestion = /[?؟]\s*$/.test(out) || /\n\s*[-*]\s*¿/.test(out);
  if (hasQuestion) return out;
  const followup =
    lang === "es"
      ? "¿Querés que te detalle medios, monedas o comprobantes?"
      : lang === "pt"
        ? "Quer que eu detalhe meios de pagamento, moedas ou comprovantes?"
        : "Do you want details on payment methods, currencies, or invoices?";
  return `${out}\n\n${followup}`;
}

async function buildDeterministicBillingReply(
  hotelId: string,
  lang: "es" | "en" | "pt",
  userText: string
): Promise<string> {
  try {
    const cfg = await getHotelConfig(hotelId);
    const methods = Array.isArray((cfg as any)?.payments?.methods) ? (cfg as any).payments.methods : [];
    const currencies = Array.isArray((cfg as any)?.payments?.currencies)
      ? (cfg as any).payments.currencies
      : ((cfg as any)?.payments?.currency ? [(cfg as any).payments.currency] : []);
    const requiresCard = Boolean((cfg as any)?.payments?.requiresCardForBooking);
    const issuesInvoices = Boolean((cfg as any)?.billing?.issuesInvoices);
    const docs = Array.isArray((cfg as any)?.billing?.invoiceNotesTags) ? (cfg as any).billing.invoiceNotesTags : [];

    const textNorm = (userText || "").toLowerCase();
    const asksCurrency = /(moneda|monedas|currency|currencies|moeda|moedas)/i.test(textNorm);
    const asksAcceptance = /(aceptan|acepta|pagar con|pay with|accept|aceitam|aceita|pagar com)/i.test(textNorm);
    const asksInvoices = /(factura|facturas|invoice|invoices|comprobante|comprobantes|recibo|recibos)/i.test(textNorm);
    const alias: Array<{ code: string; re: RegExp }> = [
      { code: "BTC", re: /\b(btc|bitcoin)\b/i },
      { code: "USDT", re: /\b(usdt|tether)\b/i },
      { code: "ETH", re: /\b(eth|ethereum)\b/i },
      { code: "USDC", re: /\b(usdc)\b/i },
    ];
    const hit = alias.find((a) => a.re.test(textNorm));
    const accepted = hit ? currencies.map((c: any) => String(c).toUpperCase()).includes(hit.code) : false;

    if (lang === "pt") {
      if (asksAcceptance && hit) {
        return accepted
          ? `Sim, aceitamos ${hit.code} no momento.\n\nMoedas habilitadas hoje: ${currencies.join(", ") || "(a confirmar)"}.\nQuer que eu detalhe meios de pagamento e comprovantes?`
          : `No momento, ${hit.code} está desabilitado. Se quiser, consulto a recepção e confirmo alternativas para a sua reserva.\n\nMoedas habilitadas hoje: ${currencies.join(", ") || "(a confirmar)"}.`;
      }
      if (asksCurrency) return `Moedas habilitadas hoje: ${currencies.join(", ") || "(a confirmar)"}.\n\nQuer que eu detalhe meios de pagamento e comprovantes?`;
      if (asksInvoices) return `Emitimos fatura: ${issuesInvoices ? "sim" : "por enquanto não"}.\nComprovantes: ${docs.join(", ") || "(a confirmar)"}.\n\nQuer que eu detalhe meios de pagamento e moedas?`;
      return `Meios de pagamento habilitados: ${methods.join(", ") || "(a confirmar)"}.\nMoedas habilitadas: ${currencies.join(", ") || "(a confirmar)"}.\nGarantia com cartão: ${requiresCard ? "sim" : "não"}.\nFatura: ${issuesInvoices ? "sim" : "a confirmar"}.\n\nQuer que eu detalhe meios, moedas ou comprovantes?`;
    }
    if (lang === "en") {
      if (asksAcceptance && hit) {
        return accepted
          ? `Yes, ${hit.code} is currently enabled.\n\nEnabled currencies today: ${currencies.join(", ") || "(to be confirmed)"}.\nDo you want details on payment methods and invoices?`
          : `At the moment, ${hit.code} is disabled. If you want, I can check with reception and confirm alternatives for your booking.\n\nEnabled currencies today: ${currencies.join(", ") || "(to be confirmed)"}.`;
      }
      if (asksCurrency) return `Enabled currencies today: ${currencies.join(", ") || "(to be confirmed)"}.\n\nDo you want details on payment methods and invoices?`;
      if (asksInvoices) return `Invoices issued: ${issuesInvoices ? "yes" : "currently disabled"}.\nInvoice documents: ${docs.join(", ") || "(to be confirmed)"}.\n\nDo you want details on payment methods and currencies?`;
      return `Enabled payment methods: ${methods.join(", ") || "(to be confirmed)"}.\nEnabled currencies: ${currencies.join(", ") || "(to be confirmed)"}.\nCard required for guarantee: ${requiresCard ? "yes" : "no"}.\nInvoices: ${issuesInvoices ? "yes" : "to be confirmed"}.\n\nDo you want details on methods, currencies, or invoices?`;
    }

    if (asksAcceptance && hit) {
      return accepted
        ? `Sí, ${hit.code} está habilitado por el momento.\n\nMonedas habilitadas hoy: ${currencies.join(", ") || "(a confirmar)"}.\n¿Querés que te detalle medios de pago y comprobantes?`
        : `Por el momento ${hit.code} está deshabilitado. Si querés, lo consulto con recepción y te confirmo alternativas para tu reserva.\n\nMonedas habilitadas hoy: ${currencies.join(", ") || "(a confirmar)"}.`;
    }
    if (asksCurrency) return `Monedas habilitadas hoy: ${currencies.join(", ") || "(a confirmar)"}.\n\n¿Querés que te detalle medios de pago y comprobantes?`;
    if (asksInvoices) return `Emitimos factura: ${issuesInvoices ? "sí" : "por el momento no"}.\nComprobantes: ${docs.join(", ") || "(a confirmar)"}.\n\n¿Querés que te detalle medios de pago y monedas?`;
    return `Medios de pago habilitados: ${methods.join(", ") || "(a confirmar)"}.\nMonedas habilitadas: ${currencies.join(", ") || "(a confirmar)"}.\nTarjeta para garantía: ${requiresCard ? "sí" : "no"}.\nFactura: ${issuesInvoices ? "sí" : "a confirmar"}.\n\n¿Querés que te detalle medios, monedas o comprobantes?`;
  } catch {
    if (lang === "pt") return "Posso te ajudar com pagamentos e faturamento. Quer que eu detalhe meios, moedas ou comprovantes?";
    if (lang === "en") return "I can help with payments and billing. Do you want details on methods, currencies, or invoices?";
    return "Puedo ayudarte con pagos y facturación. ¿Querés que te detalle medios, monedas o comprobantes?";
  }
}

function applyCommittedHotelTone(text: string, lang: "es" | "en" | "pt"): string {
  let out = String(text || "").trim();
  if (!out) return out;

  if (lang === "es") {
    out = out
      .replace(/\blamentablemente,\s*no\b/gi, "Por el momento")
      .replace(/\blamentamos,\s*pero\s*no\b/gi, "Por el momento")
      .replace(/\bno est[aá] habilitad[oa]\b/gi, "por el momento no está habilitado")
      .replace(/\bno est[aá] disponible\b/gi, "por el momento no está disponible")
      .replace(/\bno contamos con\b/gi, "por el momento no contamos con")
      .replace(/\bno hay\b/gi, "por el momento no hay")
      .replace(/(^|\n)\s*no\s+([a-záéíóúñ])/gi, "$1Por el momento no $2");

    const hasRestriction = /(por el momento no est[aá]|por el momento no contamos|por el momento no hay)/i.test(out);
    const hasProactive = /(si quer[eé]s.*consult|te lo consulto|te confirmo alternativas|puedo consultarlo)/i.test(out);
    if (hasRestriction && !hasProactive) {
      out = `${out}\n\nSi querés, lo consulto con recepción y te confirmo alternativas para tu estadía.`;
    }
  }

  if (lang === "pt") {
    out = out
      .replace(/\bn[aã]o est[aá] habilitad[oa]\b/gi, "no momento, não está habilitado")
      .replace(/\bn[aã]o est[aá] dispon[ií]vel\b/gi, "no momento, não está disponível")
      .replace(/\bn[aã]o contamos com\b/gi, "no momento, não contamos com");
  }

  if (lang === "en") {
    out = out
      .replace(/\bis not enabled\b/gi, "is currently not enabled")
      .replace(/\bis not available\b/gi, "is currently not available");
  }

  return out;
}

function stripGlobalTailNoise(text: string): string {
  let out = String(text || "").trim();
  if (!out) return out;
  const patterns = [
    /(?:\n|\r\n){1,}¿prefer[íi]s opciones tranquilas o con m[aá]s movimiento\??[\s\S]*$/i,
    /(?:\n|\r\n){1,}preferis opciones tranquilas o con mas movimiento\??[\s\S]*$/i,
    /(?:\n|\r\n){1,}do you prefer quiet options or more activity\??[\s\S]*$/i,
    /(?:\n|\r\n){1,}voc[eê] prefere op[cç][oõ]es tranquilas ou com mais movimento\??[\s\S]*$/i,
  ];
  for (const re of patterns) out = out.replace(re, "").trim();
  return out;
}

function buildModifyGuidance(
  lang: "es" | "en" | "pt",
  slots: ReservationSlotsStrict
): string {
  const hasDates = Boolean(slots.checkIn && slots.checkOut);
  const es = () =>
    `Podemos modificar tu reserva confirmada. Decime qué querés cambiar: ${hasDates ? "nuevas fechas, " : "fechas (check-in y check-out), "
    }tipo de habitación o cantidad de huéspedes. Si es por fechas, indicá nuevo check-in y check-out.`;
  const en = () =>
    `We can modify your confirmed booking. Tell me what you'd like to change: ${hasDates ? "new dates, " : "check-in and check-out dates, "
    }room type, or number of guests. For dates, please provide the new check-in and check-out.`;
  const pt = () =>
    `Podemos modificar sua reserva confirmada. Diga o que você deseja alterar: ${hasDates ? "novas datas, " : "datas de check-in e check-out, "
    }tipo de quarto ou quantidade de hóspedes. Para datas, informe o novo check-in e check-out.`;
  return lang === "es" ? es() : lang === "pt" ? pt() : en();
}

function isContactHotelText(text: string, lang: "es" | "en" | "pt"): boolean {
  const t = (text || "").toLowerCase();
  if (!t) return false;
  // Palabras clave típicas de derivación al hotel por idioma
  const es = /(ponerte en contacto|ponte en contacto|pongas en contacto|póngase en contacto|ponerse en contacto|contact[oa] con el hotel|contactarse\s+(?:con|al)\s*hotel|comunicate|comunícate|whatsapp\s*(?:al|:)|tel[eé]fono\s*(?:al|:)|correo electr[oó]nico|email\s*:|hotel dem[oó])/i;
  const en = /(contact the hotel|get in touch|reach out|whatsapp\s*(?:at|:)|phone\s*(?:at|:)|email\s*:)/i;
  const pt = /(entrar em contato|contato com o hotel|fale com|whatsapp\s*(?:no|:)|telefone\s*(?:no|:)|email\s*:)/i;
  const re = lang === "es" ? es : lang === "pt" ? pt : en;
  return re.test(t);
}

// Quick intents mínimos (modo modificar)
const RE_CHANGE_DATES = /(cambiar|modificar|alterar|change)\s+(fechas?|datas?|dates?)/i;
const RE_CHANGE_ROOM = /(cambiar|modificar|alterar|change)\s+(habitaci[oó]n|habitacion|tipo|room|quarto)/i;
const RE_CHANGE_GUESTS = /(cambiar|modificar|alterar|change)\s+(hu[eé]spedes|huespedes|personas|guests|pessoas)/i;

// Detecta textos de cotización/pedido de confirmación que empujan al cierre sin cambios
function isQuoteOrConfirmText(text: string, lang: "es" | "en" | "pt"): boolean {
  const t = (text || "").toLowerCase();
  if (!t) return false;
  const reEs = /(¿confirm[aá]s\s+la\s+reserva\?|respond[eé]\s*“?confirmar|tarifa\s+por\s+noche|tengo\s+[^\n]*\s+disponible\.|hay\s+disponibilidad\.)/i;
  const rePt = /(confirma\s+a\s+reserva|responda\s*“?confirmar|tarifa\s+por\s+noite|tenho\s+[^\n]*\s+dispon[ií]vel\.|h[aá]\s+disponibilidade\.)/i;
  const reEn = /(do\s+you\s+confirm\s+the\s+booking\?|reply\s*“?confirmar|rate\s+per\s+night|i\s+have\s+[^\n]*\s+available\.|availability\s+found\.)/i;
  const re = lang === "es" ? reEs : lang === "pt" ? rePt : reEn;
  return re.test(t);
}

// Detecta pedidos genéricos de modificar sin especificar aún el cambio
function wantsGenericModify(text: string, lang: "es" | "en" | "pt"): boolean {
  const t = (text || "").toLowerCase();
  if (!t) return false;
  const normalizedReservationIntent = normalizeReservationIntent(text || "");
  const normalizedText = normalizedReservationIntent.normalizedText;
  if (
    /\b(modificar|cambiar|alterar|mudar|change|edit|update)\b.*\b(si|if|se)\b.*\b(hay|have|tem|availability|disponibilidad|lugar)\b/i.test(normalizedText) ||
    /\b(saber\s+si\s+puedo|know\s+if\s+i\s+can|se\s+posso)\b.*\b(modificar|cambiar|alterar|mudar|change|edit|update)\b/i.test(normalizedText) ||
    /\b(antes\s+de\s+(modificar|cambiar|alterar|mudar)|before\s+(?:i\s+)?(?:modify|change|edit|update))\b.*\b(precio|price|tarifa)\b/i.test(normalizedText)
  ) {
    return false;
  }
  if (normalizedReservationIntent.kind === "modify") return true;
  if (normalizedReservationIntent.kind !== "other") return false;
  if (lang === "es") return /((quiero|quisiera|deseo)\s+(modificar|cambiar)(la|lo|mi|\b))|\b(modifica|modificá|modificá|cambia|cambiá)\b/i.test(t);
  if (lang === "pt") return /(quero|gostaria de|desejo)\s+(modificar|mudar|alterar)(\s|$)/i.test(t);
  return /(i\s+want\s+to\s+)?(modify|change)(\s+it|\s+(?:my\s+)?booking|\s+reservation|$)/i.test(t);
}

function isExecutableModifyIntent(
  text: string,
  lang: "es" | "en" | "pt",
  normalizedReservationIntent?: ReturnType<typeof normalizeReservationIntent>
): boolean {
  const normalizedIntent = normalizedReservationIntent || normalizeReservationIntent(text || "");
  return normalizedIntent.kind === "modify" || wantsGenericModify(text, lang);
}

function buildModifyInquiryReply(lang: "es" | "en" | "pt", text: string): string | null {
  const normalizedIntent = normalizeReservationIntent(text || "");
  if (normalizedIntent.kind !== "other") return null;

  const normalizedText = normalizedIntent.normalizedText;
  const asksBeforePrice = /\b(antes\s+de\s+(modificar|cambiar|alterar|mudar)|before\s+(?:i\s+)?(?:modify|change|edit|update))\b.*\b(precio|price|tarifa)\b/i.test(normalizedText);
  const asksConditionalAvailability = /\b(modificar|cambiar|alterar|mudar|change|edit|update)\b.*\b(si|if|se)\b.*\b(hay|have|tem|availability|disponibilidad|lugar)\b/i.test(normalizedText);
  const asksCanModify = /\b(saber\s+si\s+puedo|know\s+if\s+i\s+can|se\s+posso)\b.*\b(modificar|cambiar|alterar|mudar|change|edit|update)\b/i.test(normalizedText);

  if (!(asksBeforePrice || asksConditionalAvailability || asksCanModify)) return null;

  if (lang === "es") {
    if (asksBeforePrice) return "¿De cuál reserva querés que te recuerde el precio?";
    if (asksConditionalAvailability) return "¿Qué cambio querés consultar? Decime la habitación, fechas o cantidad de huéspedes para revisar disponibilidad.";
    return "Sí, podés modificar una reserva activa. Decime qué cambio querés consultar o cuál reserva querés revisar.";
  }
  if (lang === "pt") {
    if (asksBeforePrice) return "De qual reserva você quer que eu relembre o preço?";
    if (asksConditionalAvailability) return "Qual alteração você quer consultar? Diga o quarto, as datas ou a quantidade de hóspedes para eu verificar a disponibilidade.";
    return "Sim, você pode alterar uma reserva ativa. Diga qual mudança deseja consultar ou qual reserva quer revisar.";
  }
  if (asksBeforePrice) return "Which booking would you like me to remind you of the price for?";
  if (asksConditionalAvailability) return "What change would you like to check? Tell me the room, dates, or number of guests so I can review availability.";
  return "Yes, you can modify an active booking. Tell me what change you want to check or which booking you want to review.";
}

function buildModifyOptionsMenu(
  lang: "es" | "en" | "pt",
  slots: ReservationSlotsStrict,
  reservationId?: string
): string {
  const hasDates = Boolean(slots.checkIn && slots.checkOut);
  const selectionIntro = reservationId
    ? buildModifyReservationSelectionIntro(lang, {
      kind: "reservation",
      reservationId,
      guestName: slots.guestName,
      roomType: slots.roomType,
      numGuests: slots.numGuests,
      checkIn: slots.checkIn,
      checkOut: slots.checkOut,
      source: "history",
    })
    : "";
  if (lang === "es") {
    const header = hasDates
      ? "Podemos modificar tu reserva confirmada. ¿Qué te gustaría cambiar?"
      : "¿Qué te gustaría cambiar de tu reserva?";
    return [
      selectionIntro,
      header,
      "- Fechas (check-in y check-out)",
      "- Tipo de habitación",
      "- Cantidad de huéspedes",
      "Respondé: 'cambiar fechas', 'cambiar habitación' o 'cambiar huéspedes'.",
    ].filter(Boolean).join("\n");
  }
  if (lang === "pt") {
    const header = hasDates
      ? "Podemos modificar sua reserva confirmada. O que você deseja alterar?"
      : "O que você deseja alterar na sua reserva?";
    return [
      selectionIntro,
      header,
      "- Datas (check-in e check-out)",
      "- Tipo de quarto",
      "- Quantidade de hóspedes",
      "Responda: 'alterar datas', 'alterar quarto' ou 'alterar hóspedes'.",
    ].filter(Boolean).join("\n");
  }
  const header = hasDates
    ? "We can modify your confirmed booking. What would you like to change?"
    : "What would you like to change in your booking?";
  return [
    selectionIntro,
    header,
    "- Dates (check-in and check-out)",
    "- Room type",
    "- Number of guests",
    "Reply: 'change dates', 'change room', or 'change guests'.",
  ].filter(Boolean).join("\n");
}

function buildModifyReservationSelectionIntro(
  lang: "es" | "en" | "pt",
  target: ReservationReferenceTarget | null | undefined
): string {
  if (!target?.reservationId) return "";
  const roomType = target.roomType ? localizeRoomType(target.roomType, lang) : undefined;
  const checkIn = isoToDDMMYYYY(target.checkIn) || target.checkIn || (lang === "pt" ? "sem data" : lang === "en" ? "no date" : "sin fecha");
  const checkOut = isoToDDMMYYYY(target.checkOut) || target.checkOut || (lang === "pt" ? "sem data" : lang === "en" ? "no date" : "sin fecha");
  const statusLabel =
    target.reservationStatus === "cancelled"
      ? (lang === "pt" ? "cancelada" : lang === "en" ? "cancelled" : "cancelada")
      : target.reservationStatus === "error"
        ? (lang === "pt" ? "com erro" : lang === "en" ? "error" : "con error")
        : (lang === "pt" ? "ativa" : lang === "en" ? "active" : "activa");
  if (lang === "pt") {
    return [
      "Ok, vamos alterar esta reserva:",
      `${target.reservationId} · ${statusLabel}${target.guestName ? ` · em nome de ${target.guestName}` : ""}${roomType ? ` · quarto: ${roomType}` : ""} · ${checkIn} → ${checkOut}${target.numGuests ? ` · hóspedes: ${target.numGuests}` : ""}.`,
      "",
    ].join("\n");
  }
  if (lang === "en") {
    return [
      "Ok, we will modify this booking:",
      `${target.reservationId} · ${statusLabel}${target.guestName ? ` · under ${target.guestName}` : ""}${roomType ? ` · room: ${roomType}` : ""} · ${checkIn} → ${checkOut}${target.numGuests ? ` · guests: ${target.numGuests}` : ""}.`,
      "",
    ].join("\n");
  }
  return [
    "Ok, vamos a modificar esta reserva:",
    `${target.reservationId} · ${statusLabel}${target.guestName ? ` · a nombre de ${target.guestName}` : ""}${roomType ? ` · habitación: ${roomType}` : ""} · ${checkIn} → ${checkOut}${target.numGuests ? ` · huéspedes: ${target.numGuests}` : ""}.`,
    "",
  ].join("\n");
}

// Detecta respuestas genéricas/irrelevantes del asistente que no deberían bloquear
// una confirmación de verificación de disponibilidad
function isGenericFallbackText(text: string, lang: "es" | "en" | "pt"): boolean {
  const t = (text || "").toLowerCase();
  if (!t) return true;
  const genericEs = /(¿en qué puedo ayudarte\??|parece que tu mensaje est[aá] incompleto|mensaje incompleto|no entend[ií]|pod[eé]s reformular)/i;
  const genericEn = /(how can i help you\??|your message seems incomplete|i didn't understand|could you rephrase)/i;
  const genericPt = /(em que posso ajudar\??|sua mensagem parece incompleta|n[aã]o entendi|pode reformular)/i;
  const hotelDemo = /hotel\s+dem[oó]/i;
  const re = lang === "es" ? genericEs : lang === "pt" ? genericPt : genericEn;
  return re.test(t) || hotelDemo.test(t);
}

// === Sprint 3: helpers de código de reserva ===
function parseReservationCode(text: string): string | undefined {
  const candidates = String(text || "").match(/[A-Z0-9-]{5,24}/gi) || [];
  for (const candidate of candidates) {
    const normalized = candidate.toUpperCase();
    if (!/^[A-Z][A-Z0-9-]{4,23}$/.test(normalized)) continue;
    if (!/\d/.test(normalized)) continue;
    return normalized;
  }
  return undefined;
}
function extractReservationCodeLikeToken(text: string): string | undefined {
  const candidates = String(text || "").match(/\b[A-Z]{1,8}-[A-Z0-9-]{4,24}\b/gi) || [];
  return candidates[0]?.toUpperCase();
}
function buildAskReservationCode(lang: "es" | "en" | "pt"): string {
  return lang === "es" ? "¿Me compartís el *código de reserva*?"
    : lang === "pt" ? "Pode me informar o *código da reserva*?"
      : "Could you share the *booking code*?";
}


// === Helpers para envío de copia de reserva ===
function buildReservationCopySummary(pre: PreLLMResult, nextSlots: ReservationSlotsStrict) {
  return {
    guestName: pre.st?.reservationSlots?.guestName || nextSlots.guestName,
    roomType: pre.st?.reservationSlots?.roomType || nextSlots.roomType,
    checkIn: pre.st?.reservationSlots?.checkIn || nextSlots.checkIn,
    checkOut: pre.st?.reservationSlots?.checkOut || nextSlots.checkOut,
    numGuests: pre.st?.reservationSlots?.numGuests || nextSlots.numGuests,
    reservationId: pre.st?.lastReservation && 'reservationId' in pre.st.lastReservation ? pre.st.lastReservation.reservationId : undefined,
    locale: pre.lang,
  } as any;
}

function detectWhatsAppCopyRequest(pre: PreLLMResult, text: string): { matched: boolean; mode?: 'explicit' | 'light'; inlinePhone?: string } {
  const userTxtRaw = String(text || "");
  // Explicita: debe contener "copia"/"copy" y whatsapp
  const explicitRe = /((envi|mand)[a-záéíóú]*\b[^\n]*\b(copia|copy)[^\n]*\b(whats?app|whas?tapp|wasap|wpp)|pued(?:es|e|o|en|an|ís|es)?\s+enviar\b[^\n]*\b(copia|copy)[^\n]*\b(whats?app|whas?tapp|wasap|wpp)|send\b[^\n]*copy[^\n]*(whats?app|whas?tapp))/i;
  if (explicitRe.test(userTxtRaw)) {
    const phoneInline = userTxtRaw.match(/(\+?\d[\d\s\-().]{6,}\d)/);
    return { matched: true, mode: 'explicit', inlinePhone: phoneInline?.[1] };
  }
  // Light: verbos de compartir sin la palabra copia, requiriendo contexto de reserva
  const lightRe = /(compart(?:i(?:r|rla|rme|ime|ila)?|e(?:s|la)?)|pasa(?:la|mela)?|manda(?:la|mela)?|envia(?:la|mela)?|send|share)[^\n]{0,80}?\b(?:por|via|en|no|on)?\s*(whats?app|whas?tapp|wasap|wpp)\b/i;
  if (lightRe.test(userTxtRaw)) {
    const hasReservationContext = Boolean(pre?.st?.lastReservation || pre?.st?.reservationSlots?.checkIn || pre?.st?.reservationSlots?.reservationId);
    if (hasReservationContext) {
      const phoneInline = userTxtRaw.match(/(\+?\d[\d\s\-().]{6,}\d)/);
      return { matched: true, mode: 'light', inlinePhone: phoneInline?.[1] };
    }
  }
  return { matched: false };
}

// ===== Agent: Orchestrator/Planner › Audit Advisory (posLLM) =====
async function posLLM(pre: PreLLMResult, body: any): Promise<{ verdictInfo: any; llmInterp: Interpretation; needsSupervision: any }> {
  // Solo asesoramiento/auditoría: comparación pre vs LLM
  // Si se requiere, puedes exponer el resultado de esta función para logging, análisis o UI
  debugLog("[posLLM] IN", { pre, body });
  const llmSlotsForAudit: SlotMap = {
    guestName: body.nextSlots?.guestName,
    roomType: body.nextSlots?.roomType,
    checkIn: body.nextSlots?.checkIn,
    checkOut: body.nextSlots?.checkOut,
    numGuests: body.nextSlots?.numGuests,
  };
  const llmIntentConf = intentConfidenceByRules(String(pre.msg.content || ""), (body.nextCategory as any) || "retrieval_based");
  const llmSlotConfs = slotsConfidenceByRules(llmSlotsForAudit);
  const llmInterp: Interpretation = {
    source: "llm",
    category: (body.nextCategory as any) ?? "retrieval_based",
    desiredAction: undefined,
    slots: llmSlotsForAudit,
    confidence: { intent: llmIntentConf, slots: llmSlotConfs },
    notes: ["llm via agentGraph/structured result"],
  };
  let verdictInfo: any = null;
  let needsSupervision = body.needsSupervision;
  try {
    const preInterp = preLLMInterpret(String(pre.msg.content || ""), {
      guestName: pre.currSlots.guestName,
      roomType: pre.currSlots.roomType,
      checkIn: pre.currSlots.checkIn,
      checkOut: pre.currSlots.checkOut,
      numGuests: pre.currSlots.numGuests != null ? String(pre.currSlots.numGuests) : undefined,
    });
    verdictInfo = auditVerdict(preInterp, llmInterp);
    const riskyCategory = CONFIG.SENSITIVE_CATEGORIES.has(String(llmInterp.category || ""));
    const lowIntentConf = typeof llmInterp.confidence?.intent === "number" && llmInterp.confidence.intent < CONFIG.SUPERVISE_LOW_CONF_INTENT;
    needsSupervision = needsSupervision || (riskyCategory && verdictInfo?.status === "disagree") || lowIntentConf;
  } catch (e) {
    console.warn("[BP-A4W] verdict:error", (e as any)?.message || e);
  }
  // Devuelve solo asesoramiento
  debugLog("[posLLM] OUT", { llmInterp, verdictInfo, needsSupervision });
  return { verdictInfo, llmInterp, needsSupervision };
}

// (SupervisorDecision and OutputFormatter helpers moved to /lib/agents)

type IncomingMessageOptions = {
  sendReply?: (reply: string) => Promise<void>;
  mode?: ChannelMode;
  skipPersistIncoming?: boolean;
  onlyBodyLLM?: boolean;
  preLLMInput?: PreLLMResult;
};

export async function handleIncomingMessage(msg: ChannelMessage, options?: IncomingMessageOptions): Promise<void> {
  return handleIncomingMessageWithPlanner(msg, options);
}

/** Internal composition for the offline comparator. */
export function composeCreateLateralComparison(comparison: CreateLateralComparison): typeof handleIncomingMessage {
  return (msg, options) => handleIncomingMessageWithPlanner(msg, options, comparison);
}

const evaluatedCreateLateralTurns = new Set<string>();

function isSelectedCreateLateralTurn(msg: ChannelMessage, conversationId: string | undefined) {
  const { LAB_CREATE_LATERAL_HOTEL_ID, LAB_CREATE_LATERAL_CONVERSATION_ID, LAB_CREATE_LATERAL_MESSAGE_ID } = process.env;
  // The authorized Web ingress binds the server-derived guest source ID to the message ID.
  if (msg.channel !== "web" || msg.sourceProvider !== "web" || msg.direction !== "in" || msg.role !== "user" ||
      !LAB_CREATE_LATERAL_HOTEL_ID || msg.hotelId !== LAB_CREATE_LATERAL_HOTEL_ID ||
      !LAB_CREATE_LATERAL_CONVERSATION_ID || conversationId !== LAB_CREATE_LATERAL_CONVERSATION_ID ||
      msg.conversationId !== conversationId ||
      !LAB_CREATE_LATERAL_MESSAGE_ID || msg.messageId !== LAB_CREATE_LATERAL_MESSAGE_ID ||
      msg.sourceMsgId !== msg.messageId || !/^guest:[a-f0-9]{64}$/.test(msg.messageId)) return false;
  return true;
}

async function selectCreateLateralComparison(pre: PreLLMResult): Promise<CreateLateralComparison | undefined> {
  const { msg, conversationId } = pre;
  if (!isSelectedCreateLateralTurn(msg, conversationId)) return;

  const turnKey = JSON.stringify([msg.hotelId, conversationId, msg.messageId]);
  // The conversation queue serializes claims. Web ingress owns durable deduplication.
  if (evaluatedCreateLateralTurns.has(turnKey)) return;

  const planner = await import("@/lib/agents/mhFlowGraph").catch(() => undefined);
  if (!planner) return;
  return {
    correlation: { revision: "LAB-SIN-RDA-04-PREP", turn: msg.messageId, object: conversationId },
    plan(signals, correlation) {
      evaluatedCreateLateralTurns.add(turnKey);
      return planner.runMhFlowGraphCreateLateralPlan(signals, correlation);
    },
    record(observation) {
      try {
        const event = sanitizeForLogging({ hotelId: msg.hotelId, ...observation });
        console.info(`[lab-create-lateral] ${JSON.stringify(event)}`);
      } catch {
        // Experimental logging must not affect the turn.
      }
    },
  };
}

async function handleIncomingMessageWithPlanner(
  msg: ChannelMessage,
  options?: IncomingMessageOptions,
  comparison?: CreateLateralComparison,
): Promise<void> {
  const createDraftRevision = Object.freeze<CreateDraftRevision>({
    startedAt: safeNowISO(),
    messageId: msg.messageId,
  });
  if (process.env.DEBUG_ROUTING === "1") {
    debugLog("[routing] handleIncomingMessage input", {
      conversationId: msg.conversationId,
      content: msg.content,
      hotelId: msg.hotelId,
      mode: options?.mode,
    });
  }
  /**
   * Autosend policy:
   * - SENT siempre: reservation_snapshot, reservation_verify, salesStage=close
   * - SENT si modo combinado = "automatic" y category ∈ SAFE_AUTOSEND_CATEGORIES
   * - PENDING en "supervised" para el resto
   * Logs: lang_in, lang_retrieval, lang_out (cuando aplica) y autosend_reason
   */
  debugLog("[FlujoCHKI][handleIncomingMessage] IN", { msg, options });

  // Flags evaluadas en runtime (evita cacheo entre tests por module scope)
  const GRAPH_ENABLED = process.env.USE_MH_FLOW_GRAPH === '1' || process.env.USE_MH_FLOW_GRAPH === 'true';
  const ORCH_ENABLED = process.env.USE_ORCHESTRATOR_AGENT === '1' || process.env.USE_ORCHESTRATOR_AGENT === 'true';
  const lockId = msg.conversationId || `${msg.hotelId}-${msg.channel}-${(msg.sender || msg.guestId || "guest")}`;
  // Aseguramos orden serial por conversación
  const outerObserver = options?.preLLMInput || comparison ? undefined : claimGuestTurnLifecycle(msg);
  const handleQueued = async () => {
    let observer: TurnObservation | undefined;
    // Flag runtime: si USE_PRE_POS_PIPELINE=1 activamos preLLM+posLLM (a menos que onlyBodyLLM lo fuerce)
    // Por defecto (sin la env) conservamos comportamiento actual (skip = true)
    const pipelineEnabled = process.env.USE_PRE_POS_PIPELINE === '1';
    const skipPrePos = options?.onlyBodyLLM === true ? true : !pipelineEnabled;
    if (process.env.DEBUG_ROUTING === "1") {
      debugLog("[mh][flags]", { GRAPH_ENABLED, ORCH_ENABLED, pipelineEnabled, skipPrePos });
    }
    if (!skipPrePos) {
      if (!(globalThis as any).__loggedPrePosOnce) {
        (globalThis as any).__loggedPrePosOnce = true;
        debugLog('[pipeline] Activado preLLM/posLLM (USE_PRE_POS_PIPELINE=1)');
      }
    } else if (!(globalThis as any).__loggedSkipOnce) {
      (globalThis as any).__loggedSkipOnce = true;
      debugLog('[pipeline] Modo compacto (solo bodyLLM). Set USE_PRE_POS_PIPELINE=1 para activar fases.');
    }
    let pre: PreLLMResult;
    const observe = options?.preLLMInput ? undefined : (history: MessageDoc[] | null, state: unknown) => {
      const selected = !comparison && !GRAPH_ENABLED && process.env.LAB_CREATE_LATERAL_ENABLED === "1" &&
        isSelectedCreateLateralTurn(msg, msg.conversationId);
      if (outerObserver) {
        observer = outerObserver;
        try {
          observer.completeInput(msg, history, createDraftRevision.startedAt, () => labC05State(state),
            selected ? () => state : undefined);
        } catch {
          observer.markPartial();
        }
      } else {
        observer = startObservation(msg, history, createDraftRevision.startedAt, () => labC05State(state),
          selected ? () => state : undefined);
      }
    };
    if (skipPrePos) {
      if (process.env.DEBUG_ROUTING === "1") {
        debugLog("[routing] before getObjectiveContext", { conversationId: msg.conversationId, content: msg.content });
      }
      // Inicializa contexto objetivo antes de bodyLLM
      const ctx = await getObjectiveContext(msg, options, observe);
      if (process.env.DEBUG_ROUTING === "1") {
        debugLog("[routing] after getObjectiveContext", { conversationId: msg.conversationId, lang: ctx.lang, prevCategory: ctx.prevCategory });
      }
      const inModifyModeFallback = computeInModifyMode(ctx.st, ctx.currSlots, String(msg.content || ""));
      pre = options?.preLLMInput || {
        lang: ctx.lang,
        hotelConfig: ctx.hotelConfig,
        currSlots: ctx.currSlots,
        prevCategory: ctx.prevCategory,
        prevSlotsStrict: ctx.prevSlotsStrict,
        st: ctx.st,
        stateForPlaybook: { draft: null, confirmedBooking: null, locale: ctx.lang },
        intent: "general_question",
        inModifyMode: inModifyModeFallback,
        hasDraftOrConfirmed: false,
        promptKey: "default",
        systemInstruction: "Eres un asistente de reservas de hotel.",
        lcHistory: ctx.lcHistory,
        hints: [],
        draftExists: false,
        guest: ctx.guest,
        conversationId: ctx.conversationId,
        msg,
        options: options ?? {},
      };
      debugLog("[handleIncomingMessage] preLLM/pre", pre);
    } else {
      pre = await preLLM(msg, options, observe);
      // Asegura que pre.options exista aunque preLLM no lo devuelva (retrocompatibilidad)
      if (!pre.options) pre.options = options ?? {};
    }
    pre = { ...pre, createDraftRevision };
    const selectedObserver = observer?.matches(pre.msg, pre.conversationId) ? observer : undefined;
    if (selectedObserver) sinRdaTurns.set(pre, selectedObserver);
    return withTurnObservation(selectedObserver,
      () => continueTurn(pre, pipelineEnabled, skipPrePos, selectedObserver));
  };
  const continueTurn = async (
    pre: PreLLMResult, pipelineEnabled: boolean, skipPrePos: boolean, observer?: TurnObservation,
  ) => {
    const labTurn = labC05Selected(pre) ? { bodyEntered: false, decisionObserved: false } : undefined;
    if (labTurn) {
      labC05Turns.set(pre, labTurn);
      labC05Log(pre, "context", "prepared", () => ({
        profile: { graph: GRAPH_ENABLED, orchestrator: ORCH_ENABLED, prePos: !skipPrePos },
        prevCategory: pre.prevCategory,
        lang: pre.lang,
        currentSlots: labC05Slots(pre.currSlots),
        previousSlots: labC05Slots(pre.prevSlotsStrict),
        state: labC05State(pre.st),
        priorReservationId: pre.st?.lastReservation?.reservationId,
        playbookDraftSlots: labC05Slots(pre.stateForPlaybook?.draft),
        playbookConfirmedCode: pre.stateForPlaybook?.confirmedBooking?.code,
        storedRevision: pre.st?.createDraftRevision == null ? pre.st?.createDraftRevision : {
          startedAt: pre.st.createDraftRevision.startedAt,
          messageId: pre.st.createDraftRevision.messageId,
        },
        revision: pre.createDraftRevision,
        history: pre.lcHistory.map(entry => ({
          messageId: entry.id,
          role: entry instanceof HumanMessage ? "user" : "assistant",
          text: typeof entry.content === "string" ? entry.content.slice(0, 240) : undefined,
          truncated: typeof entry.content === "string" && entry.content.length > 240,
        })),
      }));
    }
    // --- bodyLLM OR grafo completo (Fase 3) ---
    let body: any;
    let auditFromGraph: { verdictInfo?: any; llmInterp?: any; needsSupervision?: boolean } | null = null;
    if (process.env.DEBUG_ROUTING === "1") {
      debugLog("[mh][branch]", { GRAPH_ENABLED, ORCH_ENABLED, skipPrePos });
    }
    if (comparison) {
      body = await bodyLLM(pre, comparison);
    } else if (GRAPH_ENABLED) {
      try { if (IS_TEST) debugLog('[mh][branch] GRAPH_ENABLED=true → invoking orchestratorProxy'); } catch { }
      // Camino nuevo: delegamos a grafo que incluye orquestación.
      const { runOrchestratorProxy } = await import("@/lib/agents/orchestratorAgent");
      const orch = await runOrchestratorProxy(pre, async () => await bodyLLM(pre));
      const { runMhFlowGraph } = await import("@/lib/agents/mhFlowGraph");
      const graphState = await runMhFlowGraph({
        rawInput: { msg, options },
        orchestrator: orch,
        meta: { featureFlags: { USE_ORCHESTRATOR_AGENT: ORCH_ENABLED, USE_MH_FLOW_GRAPH: GRAPH_ENABLED, USE_PRE_POS_PIPELINE: pipelineEnabled }, timings: {} }
      });
      body = orch; // mantener nombre local body para reutilizar lógica existente si hiciera falta
      debugLog("[handleIncomingMessage][graph] state", graphState);
      // Reemplazar variables clave desde graphState (paridad con flujo legacy)
      const gsAny: any = graphState as any;
      const orchFromGraph = gsAny?.orchestrator as any;
      if (orchFromGraph != null) {
        body.finalText = orchFromGraph.finalText;
        body.nextCategory = orchFromGraph.nextCategory;
        body.nextSlots = orchFromGraph.nextSlots;
      }
      body.needsSupervision = graphState.supervision?.needsSupervision ?? body.needsSupervision;
      // Capturamos auditoría desde el grafo si pipeline de pre/pos está activa
      if (pipelineEnabled) {
        auditFromGraph = {
          verdictInfo: graphState.audit?.verdictInfo,
          llmInterp: graphState.audit?.llmInterp,
          needsSupervision: graphState.orchestrator?.needsSupervision,
        };
      }
      // saltamos posLLM si grafo activo (Fase 3 solo pipeline principal)
      if (ORCH_ENABLED && !skipPrePos) {
        // Intencional: mantenemos posibilidad de posLLM si pre-pos pipeline activo y orquestador ON.
      }
    } else {
      try { if (IS_TEST) debugLog('[mh][branch] GRAPH_ENABLED=false → legacy path'); } catch { }
      const selectedComparison = process.env.LAB_CREATE_LATERAL_ENABLED === "1" && !options?.preLLMInput
        ? await selectCreateLateralComparison(pre)
        : undefined;
      const lateralObserver = selectedComparison ? observer : undefined;
      if (ORCH_ENABLED) {
        const { runOrchestratorProxy } = await import("@/lib/agents/orchestratorAgent");
        body = await runOrchestratorProxy(pre, async () => await bodyLLM(pre, selectedComparison, lateralObserver));
      } else {
        body = await bodyLLM(pre, selectedComparison, lateralObserver);
      }
    }
    debugLog("[handleIncomingMessage] bodyLLM/body", body);
    // ===== Agent: StateUpdater =====
    // Persist minimal conv_state only for copy follow-ups so next turn can continue that flow
    const needsFollowupPersist = body?.nextCategory === "send_whatsapp_copy" || body?.nextCategory === "send_email_copy";
    if (needsFollowupPersist) {
      try {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: body?.nextSlots || pre.currSlots,
          lastCategory: body?.nextCategory ?? pre.prevCategory ?? null,
          updatedBy: "ai",
        } as any);
      } catch (e) {
        console.warn("[handleIncomingMessage] updateConversationState warn:", (e as any)?.message || e);
      }
    }
    const verifyPendingSnapshot =
      shouldPersistCreateAvailabilityVerification(pre, body?.nextCategory, body?.nextSlots, body?.finalText)
        ? {
          checkIn: body.nextSlots.checkIn,
          checkOut: body.nextSlots.checkOut,
        }
        : null;
    if (verifyPendingSnapshot) {
      try {
        await updateConversationState(pre.msg.hotelId, pre.conversationId, {
          reservationSlots: body.nextSlots,
          pendingAvailabilityVerification: verifyPendingSnapshot,
          lastCategory: body?.nextCategory ?? pre.prevCategory ?? "reservation",
          updatedBy: "ai",
        } as any);
      } catch (e) {
        console.warn("[handleIncomingMessage] verify-pending persist warn:", (e as any)?.message || e);
      }
    }
    // --- Persistir y emitir respuesta (siempre, independientemente de posLLM) ---
    let needsSupervision = body.needsSupervision;
    let verdictInfo = undefined as any;
    let llmInterp = undefined as any;
    if (!skipPrePos) {
      if (USE_MH_FLOW_GRAPH && auditFromGraph) {
        // Paridad: cuando el grafo está activo, usar su nodo de auditoría
        verdictInfo = auditFromGraph.verdictInfo;
        llmInterp = auditFromGraph.llmInterp;
        if (typeof auditFromGraph.needsSupervision === "boolean") {
          needsSupervision = auditFromGraph.needsSupervision;
        }
        debugLog("[handleIncomingMessage][graph] audit", auditFromGraph);
      } else {
        // Flujo legacy: auditoría inline (posLLM)
        const pos = await posLLM(pre, body);
        debugLog("[handleIncomingMessage] posLLM/pos", pos);
        verdictInfo = pos.verdictInfo;
        llmInterp = pos.llmInterp;
        needsSupervision = pos.needsSupervision;
      }
    }
    // Fuerza bypass de supervisión en desarrollo cuando se solicita generación forzada.
    // Esto evita el estado "pendiente" y permite validar el flujo E2E en UI.
    if (process.env.FORCE_GENERATION === "1" || process.env.FORCE_GENERATION === "true") {
      if (needsSupervision) {
        debugLog("[autosend] FORCE_GENERATION activo → override needsSupervision=false (dev)");
      }
      needsSupervision = false;
    }
    const suggestion = body.finalText;
    debugLog("[handleIncomingMessage] suggestion", suggestion);
    // Payload enriquecido opcional emitido desde el grafo (p.ej., room-info-img)
    const richPayload: RichPayload | undefined = (body as any)?.rich ?? (body as any)?.graphResult?.meta?.rich;
    // ===== Agent: SupervisorDecision =====
    const respCategory = (body?.graphResult?.category || body?.nextCategory || pre.prevCategory) as string | undefined;
    const respPromptKey = (
      body?.graphResult?.promptKey ||
      body?.graphResult?.classified?.promptKey ||
      pre.promptKey ||
      null
    ) as string | null;
    const respContentVersion = (
      body?.graphResult?.resolved?.content?.version ||
      body?.graphResult?.debug?.resolved?.content?.version ||
      null
    ) as string | null;
    const respSource = (
      body?.graphResult?.source ||
      null
    ) as string | null;
    const respSalesStage = (body?.graphResult?.salesStage || pre.st?.salesStage) as string | undefined;
    const combinedMode: ChannelMode = combineModes(pre.options?.mode, pre.guest.mode ?? "automatic");
    const safeCat = isSafeAutosendCategory(respCategory || "");
    const decision = decideSupervisorStatus({
      combinedMode,
      category: respCategory,
      salesStage: respSalesStage,
      needsSupervision,
      isSafeCategory: safeCat,
    });
    const riskLevel = decideRiskLevel({
      category: respCategory,
      salesStage: respSalesStage,
      needsSupervision,
      isSafeCategory: safeCat,
    });
    const riskPolicyDecision = applyRiskPolicyToSupervisorDecision({
      combinedMode,
      supervisorStatus: decision.status,
      riskLevel,
    });
    const finalStatus = riskPolicyDecision.finalStatus;
    debugLog("[autosend]", { category: respCategory, salesStage: respSalesStage, mode: combinedMode, autosendReason: decision.autosendReason });
    if (riskPolicyDecision.autoApproved) {
      debugLog("[PIPELINE_AUTO_APPROVED_BY_POLICY]", {
        hotelId: pre.msg.hotelId,
        channel: pre.msg.channel,
        guestId: pre.msg.guestId,
        category: respCategory ?? null,
        salesStage: respSalesStage ?? null,
        riskLevel,
        autosendReason: decision.autosendReason,
        reason: riskPolicyDecision.reason,
        finalStatus,
      });
    }

    // Construir el mensaje AI sin heredar direction/content del mensaje del huésped
    const aiMsg: ChannelMessage = {
      messageId: crypto.randomUUID(),
      hotelId: pre.msg.hotelId,
      channel: pre.msg.channel,
      conversationId: pre.conversationId,
      sender: "assistant",
      guestId: pre.msg.guestId,
      role: "ai",
      content: suggestion,
      suggestion,
      status: finalStatus,
      timestamp: safeNowISO(),
      direction: 'out',
      detectedLanguage: pre.lang,
      respondedBy: needsSupervision ? "assistant" : undefined,
      meta: {
        responseTrace: {
          category: respCategory ?? null,
          promptKey: respPromptKey,
          contentVersion: respContentVersion,
          source: respSource,
        },
      },
    } as ChannelMessage;
    if (richPayload) (aiMsg as any).rich = richPayload;

    // Telemetry: count autosend decision
    try {
      const autosendReason = riskPolicyDecision.autoApproved ? "safe_category" : decision.autosendReason;
      incAutosend(autosendReason, respCategory ?? "unknown", aiMsg.status === "sent");
    } catch { /* metrics are best-effort */ }
    if ((pre.msg as any).sourceProvider) {
      (aiMsg as any).sourceProvider = (pre.msg as any).sourceProvider;
    }
    debugLog("[handleIncomingMessage] aiMsg", aiMsg);
    (aiMsg as any).audit = verdictInfo ? { verdict: verdictInfo, llm: llmInterp } : undefined;
    let replyPersistence: Awaited<ReturnType<typeof saveChannelMessageToAstra>> | undefined;
    try {
      replyPersistence = await saveChannelMessageToAstra(aiMsg);
    } finally {
      if (labTurn || observer) {
        labC05Log(pre, "reply", "persist_suggestion", () => ({
          outgoingMessageId: aiMsg.messageId,
          category: respCategory,
          kind: "suggestion",
          persistence: replyPersistence?.status ?? "uncertain",
          emission: "not_attempted",
          bodyEntered: labTurn?.bodyEntered,
          focalDecisionObserved: labTurn?.decisionObserved,
          coverage: labTurn?.decisionObserved ? "focal_decision_observed" : "partial",
          coverageReason: !labTurn?.bodyEntered ? "body_bypassed"
            : !labTurn?.decisionObserved ? "outside_focal_decisions" : undefined,
        }));
      }
    }
    const preparedCancellation = asPendingCancellationAuthorization(
      (body as any)?.cancelAuthorizationActivation as PendingCancellation | undefined,
    );
    let durablePreparedCancellation: PendingCancellationAuthorization | null = null;
    if (preparedCancellation && aiMsg.status === "sent") {
      try {
        const durablePreview = await getMessageById(pre.msg.hotelId, aiMsg.messageId);
        const previewIsDurable = Boolean(
          durablePreview &&
          durablePreview.messageId === aiMsg.messageId &&
          durablePreview.hotelId === pre.msg.hotelId &&
          durablePreview.conversationId === pre.conversationId &&
          durablePreview.direction === "out" &&
          durablePreview.content === suggestion
        );
        if (previewIsDurable) {
          durablePreparedCancellation = preparedCancellation;
        } else {
          console.warn("[cancel-authorization] preview durability could not be verified; authorization remains inactive");
        }
      } catch (error) {
        console.warn("[cancel-authorization] preview verification failed closed:", (error as Error)?.message || error);
      }
    }
    try {
      await appendConversationReplyTrace(pre.msg.hotelId, pre.conversationId, {
        messageId: aiMsg.messageId,
        timestamp: aiMsg.timestamp,
        category: respCategory ?? null,
        promptKey: respPromptKey,
        contentVersion: respContentVersion,
        source: respSource,
      }, 300);
    } catch (e) {
      console.warn("[conversation-trace] stamp warn:", (e as any)?.message || e);
    }
    channelMemory.addMessage(aiMsg);
    try {
      if (aiMsg.status === "sent") {
        debugLog("📤 [reply] via adapter?", !!pre.options?.sendReply, { len: suggestion.length });
        await emitReply(pre.conversationId, suggestion, pre.options?.sendReply, richPayload);
        if (labTurn || observer) {
          labC05Log(pre, "reply", "emit_web", () => ({
            outgoingMessageId: aiMsg.messageId,
            category: respCategory,
            kind: "suggestion",
            persistence: replyPersistence?.status ?? "uncertain",
            emission: "returned",
            transport: pre.options?.sendReply ? "adapter" : "sse",
          }));
        }
        debugLog("[handleIncomingMessage] emitReply sent", { conversationId: pre.conversationId, suggestion });
        if (durablePreparedCancellation) {
          try {
            const activation = await activatePendingCancellationAuthorization(
              pre.msg.hotelId,
              pre.conversationId,
              durablePreparedCancellation,
              aiMsg.messageId,
            );
            if (!activation.matched) {
              console.warn("[cancel-authorization] delivered preview activation CAS did not match");
            }
          } catch (error) {
            console.warn("[cancel-authorization] post-delivery activation failed closed:", (error as Error)?.message || error);
          }
        }
      } else {
        debugLog("[handleIncomingMessage] emitReply pending", { conversationId: pre.conversationId, reason: verdictInfo?.reason });
        const pending = buildPendingNotice(pre.lang, verdictInfo);
        await emitReply(pre.conversationId, pending, pre.options?.sendReply);
        if (labTurn || observer) {
          labC05Log(pre, "reply", "emit_web", () => ({
            outgoingMessageId: aiMsg.messageId,
            category: respCategory,
            kind: "pending_notice",
            persistence: replyPersistence?.status ?? "uncertain",
            emission: "returned",
            transport: pre.options?.sendReply ? "adapter" : "sse",
          }));
        }
      }
    } catch (err) {
      if (labTurn || observer) {
        labC05Log(pre, "reply", "emit_web", () => ({
          outgoingMessageId: aiMsg.messageId,
          category: respCategory,
          kind: aiMsg.status === "sent" ? "suggestion" : "pending_notice",
          persistence: replyPersistence?.status ?? "uncertain",
          emission: "failed",
        }));
      }
      debugLog("[handleIncomingMessage] sendReply error", err);
      console.error("❌ [messageHandler] sendReply error:", err);
      try {
        await updateMessageInAstra(pre.msg.hotelId, aiMsg.messageId, {
          status: "failed",
          deliveryError: String((err as Error)?.message || err),
        });
      } catch (deliveryPersistenceError) {
        console.error("[messageHandler] failed to persist known delivery failure:", deliveryPersistenceError);
      }
      if (durablePreparedCancellation) {
        try {
          const revoked = await revokePendingCancellationAuthorizationIfCurrent(
            pre.msg.hotelId,
            pre.conversationId,
            durablePreparedCancellation,
          );
          if (!revoked.matched) {
            console.warn("[cancel-authorization] delivery-failure revocation CAS did not match; no replacement was altered");
          }
        } catch (compensationError) {
          console.error(
            "[cancel-authorization] delivery-failure revocation failed; prepared authorization remains non-executable:",
            compensationError,
          );
        }
      }
    }
  };
  return withoutTurnObservation(() => runQueued(lockId, outerObserver ? async () => {
    try {
      return await handleQueued();
    } finally {
      outerObserver.closeHandler();
    }
  } : handleQueued));
}
