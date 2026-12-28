// Path: lib/kb/createLateralFactualAssessment.ts
import type { resolveCategoryForHotel } from "@/lib/categories/resolveCategory";
import { promptMetadata } from "@/lib/prompts/promptMetadata";
import type { HotelConfig } from "@/types/channel";
import type { LateralQuestion } from "@/lib/handlers/pipeline/createLateralDecision";
import type { KnowledgeAnswer } from "@/lib/agents/knowledgeBaseAgent";

type Status = "confirmed_positive" | "confirmed_negative" | "unknown" | "insufficient"
  | "conflicting" | "rate_dependent" | "operationally_dependent";
// Turn-local diagnostics only. Never use this record to authorize a response.
export type LateralTrace = {
  route_origin?: "classifier" | "explicit_precedence" | "deterministic_lateral";
  classifier_invoked?: boolean;
  classified_category?: string | null;
  classified_promptKey?: string | null;
  requested_category?: string | null;
  requested_promptKey?: string | null;
  effective_category?: string | null;
  effective_promptKey?: string | null;
  tenant_match?: boolean;
  language_match?: boolean;
  route_enabled?: boolean;
  retrieval_scope_verified?: boolean;
  factual_status?: Status;
  factual_source?: LateralAssessment["source"];
  evidence_ref?: string | null;
  generation_invoked?: boolean;
  rejection_reason?: string | null;
};

export type LateralContext = {
  trace?: LateralTrace;
  question: LateralQuestion;
  config?: Pick<HotelConfig, "hotelId" | "amenities" | "schedules"> | null;
};
export type LateralAssessment = LateralQuestion & {
  status: Status;
  source: "hotel_config" | "none";
  evidenceRef?: string;
  time?: string;
};

function normalizeAmenityEvidence(value: string): string {
  return value.trim().replace(/\s+/gu, " ").replace(/\bwi(?: ?\p{Dash_Punctuation} ?| )fi\b/giu, "wifi");
}

export function assessLateral({ question, config }: LateralContext, hotelId: string): LateralAssessment {
  const { subject, proposition } = question;
  const result = (status: Status, evidenceRef?: string, time?: string): LateralAssessment =>
    ({ ...question, status, source: evidenceRef ? "hotel_config" : "none", evidenceRef, time });
  if (!hotelId || hotelId === "system" || config?.hotelId !== hotelId) return result("unknown");
  if (proposition === "tariff_inclusion") return result("rate_dependent");
  if (proposition === "operational_availability") return result("operationally_dependent");
  if (subject === "checkin" || subject === "checkout") {
    const key = subject === "checkin" ? "checkIn" : "checkOut";
    const time = config.schedules?.[key];
    if (!time) return result("unknown");
    return proposition === "schedule" && typeof time === "string" && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(time)
      ? result("confirmed_positive", `schedules.${key}`, time) : result("insufficient");
  }

  const amenities = config.amenities;
  const wifi = subject === "wifi";
  const tag = wifi ? /^(?:free_wifi|wifi)$/i : /^(?:parking|estacionamiento|estacionamento|aparcamiento)$/i;
  const tagged = Array.isArray(amenities?.tags) &&
    amenities.tags.some(t => typeof t === "string" && tag.test(normalizeAmenityEvidence(t)));
  const parking = wifi ? undefined : amenities?.hasParking;
  // Only exact declarations settle polarity. A qualified note can block a claim.
  const notes = [amenities?.notes, wifi ? undefined : amenities?.parkingNotes];
  const service = wifi ? /\b(?:wifi|internet)\b/i : /\b(?:parking|estacionamiento|estacionamento|aparcamiento)\b/i;
  const declaration = wifi
    ? /^(no hay|sin|no|sem|hay) wifi(?: en el hotel)?[.]?$/i
    : /^(no hay|sin|no|sem|hay) (?:estacionamiento|parking|aparcamiento|estacionamento)(?: en el hotel)?[.]?$/i;
  let positive = tagged || parking === true;
  let negative = parking === false;
  let evidence = tagged ? "amenities.tags" : "amenities.hasParking";
  let ambiguous = false;
  for (const [index, value] of notes.entries()) {
    if (typeof value !== "string" || !value.trim()) continue;
    const note = normalizeAmenityEvidence(value);
    if (index === 0 && !service.test(note)) continue;
    const match = declaration.exec(note);
    if (!match) {
      ambiguous = true;
      continue;
    }
    if (!positive && !negative) evidence = index === 0 ? "amenities.notes" : "amenities.parkingNotes";
    if (match[1].toLowerCase() === "hay") positive = true;
    else negative = true;
  }
  if (positive && negative) return result("conflicting");
  if (ambiguous) return result("insufficient");
  if (!positive && !negative) return result("unknown");
  if (proposition !== "existence") return result("insufficient");
  return result(positive ? "confirmed_positive" : "confirmed_negative",
    evidence);
}

export function renderLateral(q: LateralQuestion, lang: string, fact?: LateralAssessment) {
  const pick = (es: string, en: string, pt: string) => lang === "pt" ? pt : lang === "en" ? en : es;
  const name = q.subject === "wifi" ? "Wi-Fi" : q.subject === "parking"
    ? pick("estacionamiento", "parking", "estacionamento") : q.subject === "checkin" ? "check-in" : "check-out";
  if (fact?.status === "confirmed_positive") {
    return fact.time
      ? pick(`El horario de ${name} es a las ${fact.time}.`, `Regular ${name} is at ${fact.time}.`, `O horário de ${name} é às ${fact.time}.`)
      : pick(`El hotel dispone de ${name}.`, `The hotel offers ${name}.`, `O hotel oferece ${name}.`);
  }
  if (fact?.status === "confirmed_negative")
    return pick(`El hotel no dispone de ${name}.`, `The hotel does not offer ${name}.`, `O hotel não oferece ${name}.`);
  switch (q.proposition) {
    case "tariff_inclusion": return pick(`No tengo confirmado si el ${name} está incluido en tu tarifa.`, `I can't confirm whether ${name} is included in your rate.`, `Não tenho confirmação de que o ${name} esteja incluído na sua tarifa.`);
    case "price": return pick(`No tengo confirmado si el ${name} tiene costo.`, `I can't confirm whether there is a charge for ${name}.`, `Não tenho confirmação sobre o custo de ${name}.`);
    case "schedule": return pick(`No tengo confirmado el horario de ${name}.`, `I can't confirm the ${name} time.`, `Não tenho confirmação do horário de ${name}.`);
    case "operational_availability": return pick(`La disponibilidad actual de ${name} requiere confirmación del hotel.`, `The hotel needs to confirm current ${name} availability.`, `O hotel precisa confirmar a disponibilidade atual de ${name}.`);
    case "existence": return pick(`No tengo confirmado si el hotel dispone de ${name}.`, `I can't confirm whether the hotel offers ${name}.`, `Não tenho confirmação de que o hotel ofereça ${name}.`);
    default: return pick(`No tengo confirmado ese detalle sobre el ${name}.`, `I can't confirm that detail about ${name}.`, `Não tenho confirmação desse detalhe sobre o ${name}.`);
  }
}

export type LateralScope = Readonly<{
  hotelId: string;
  category: string;
  promptKey: string;
  targetLang: string;
}>;

function knownRoute(category: string, key: string) {
  return typeof category === "string" && typeof key === "string" &&
    Object.hasOwn(promptMetadata, category) && promptMetadata[category].includes(key);
}

export function lateralScopeFailure(scope: LateralScope) {
  const { hotelId, category, promptKey, targetLang } = scope;
  if (typeof hotelId !== "string" || !hotelId.trim() || hotelId !== hotelId.trim() || hotelId === "system")
    return "tenant_mismatch";
  if (!knownRoute(category, promptKey)) return "incompatible_effective_route";
  if (!["es", "en", "pt"].includes(targetLang)) return "language_mismatch";
  return null;
}

// Only the producer can authorize a redirect from the original identity.
export function lateralResolutionFailure(
  entry: Awaited<ReturnType<typeof resolveCategoryForHotel>>,
  scope: LateralScope,
  role: "origin" | "terminal",
) {
  const invalid = lateralScopeFailure(scope);
  if (invalid) return invalid;
  const { registry, override, router } = entry;
  const id = scope.category + "/" + scope.promptKey;
  if (entry.hotelId !== scope.hotelId || (override && override.hotelId !== scope.hotelId)) return "tenant_mismatch";
  if (entry.categoryId !== id || (registry && registry.categoryId !== id) || (override && override.categoryId !== id))
    return "incompatible_effective_route";
  if (entry.enabled !== true || registry?.enabled === false || override?.enabled === false) return "route_disabled";
  if (entry.lang !== scope.targetLang) return "language_mismatch";
  if (!router) return "incompatible_effective_route";
  if (role === "terminal" && (router.category !== scope.category || router.promptKey !== scope.promptKey))
    return "redirect_rejected";
  if (!knownRoute(router.category, router.promptKey)) return "incompatible_effective_route";
  return null;
}

type ScopeFailure = NonNullable<ReturnType<typeof lateralResolutionFailure>> | "retrieval_scope_mismatch";
const retrievalCodes: Record<ScopeFailure, string> = {
  tenant_mismatch: "create_lateral_tenant_mismatch",
  incompatible_effective_route: "create_lateral_incompatible_route",
  redirect_rejected: "create_lateral_redirect_rejected",
  route_disabled: "create_lateral_route_disabled",
  language_mismatch: "create_lateral_language_mismatch",
  retrieval_scope_mismatch: "create_lateral_filter_mismatch",
};

export function lateralRetrievalError(reason: ScopeFailure) {
  return new Error(retrievalCodes[reason]);
}

export function lateralRetrievalReason(error: unknown) {
  if (!(error instanceof Error)) return "retrieval_error";
  if (error.message === "create_lateral_hotel_filter_mismatch") return "retrieval_scope_mismatch";
  return Object.entries(retrievalCodes).find(([, code]) => code === error.message)?.[0] ?? "retrieval_error";
}

export function compatibleLateralRoute(q: LateralQuestion, category: string, key: string | null) {
  if (category === "retrieval_based") return key === "kb_general";
  if (category !== "amenities" || (q.subject !== "wifi" && q.subject !== "parking")) return false;
  return key === "amenities_list" || (q.subject === "parking" && key === "parking");
}

export function consumeLateral(kb: KnowledgeAnswer, ctx: LateralContext, hotelId: string, lang: string) {
  const route = kb.lateral;
  const q = ctx.question;
  function reject<T extends "rejected" | "empty" | "unsafe">(verdict: T, reason: string) {
    if (ctx.trace) ctx.trace.rejection_reason = reason;
    return verdict;
  }
  if (kb.ok !== true) return reject("rejected", "producer_rejected");
  if (!kb.answer?.trim()) return reject("empty", "empty_answer");
  const originalKey = route?.originalPromptKey === null && kb.category === "retrieval_based"
    ? "kb_general" : route?.originalPromptKey;
  if (kb.hotelId !== hotelId) return reject("unsafe", "tenant_mismatch");
  if (kb.lang !== lang) return reject("unsafe", "language_mismatch");
  if (route?.enabled !== true) return reject("unsafe", ctx.trace?.rejection_reason ?? "route_disabled");
  if (!originalKey) return reject("unsafe", "missing_original_prompt_key");
  if (!compatibleLateralRoute(q, kb.category, originalKey) || !compatibleLateralRoute(q, kb.category, kb.promptKey))
    return reject("unsafe", "incompatible_original_route");
  if (!compatibleLateralRoute(q, route.effectiveCategory, route.effectivePromptKey))
    return reject("unsafe", "incompatible_effective_route");
  const fact = assessLateral(ctx, hotelId);
  const supplied = route.assessment;
  if (!supplied || supplied.source !== fact.source || supplied.status !== fact.status ||
      supplied.category !== q.category || supplied.subject !== q.subject || supplied.proposition !== q.proposition ||
      supplied.evidenceRef !== fact.evidenceRef || supplied.time !== fact.time)
    return reject("rejected", "assessment_mismatch");
  if (!fact.evidenceRef) {
    if (ctx.config && (ctx.config.hotelId !== hotelId || hotelId === "system")) return reject("rejected", "tenant_mismatch");
    return reject("rejected", fact.status === "conflicting" ? "factual_conflict" : `factual_${fact.status}`);
  }
  if (kb.answer !== renderLateral(q, lang, fact)) return reject("rejected", "answer_mismatch");
  if (ctx.trace) ctx.trace.rejection_reason = null;
  return "accepted";
}
