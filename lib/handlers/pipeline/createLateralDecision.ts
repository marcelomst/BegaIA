// Path: lib/handlers/pipeline/createLateralDecision.ts

export type LateralQuestion = {
  subject: "wifi" | "parking" | "checkin" | "checkout";
  category: "amenities_info" | "checkin_info" | "checkout_info";
  proposition: "operational_availability" | "tariff_inclusion" | "price" | "schedule" | "existence" | "other";
};

function identifyProposition(text: string, subject: LateralQuestion["subject"]): LateralQuestion["proposition"] {
  if (/\b(ahora|hoy|agora|hoje|today|now|currently|available|disponible|disponivel|plazas?|vagas?|early|late|antes|tarde)\b/.test(text))
    return "operational_availability";
  if (/\b(inclu\w*|tarifa\w*|rate|plan|diaria|package)\b/.test(text)) return "tariff_inclusion";
  if (/\b(gratis|gratuit\w*|free|complimentary|precio|preco|price|cost\w*|cuesta|custa|cargo|charge\w*|pago|paga\w*|fee)\b/.test(text))
    return "price";
  if (subject === "checkin" || subject === "checkout")
    return /\b(hora\w*|time|when|cuando|quando)\b/.test(text) ? "schedule" : "other";
  // A qualified service request (password, speed, coverage, etc.) needs more than a tag.
  const service = text.replace(/^[¿?\s]+|[?.!\s]+$/g, "")
    .replace(/^(?:hay|tienen|tiene|tem|ha|is there|do you have|ofrecen|cuentan con)\s+/, "")
    .replace(/^(el|o|the)\s+/, "").replace(/ (en el hotel|at the hotel|no hotel)$/, "");
  return /^(wi[- ]?fi|internet|parking|estacionamiento|aparcamiento)$/.test(service) ? "existence" : "other";
}

// Same recognition order and vocabulary as the v2 failsafe.
export function identifyLateralQuestion(normalized: string): LateralQuestion | null {
  const subject = /\b(wifi|wi[- ]?fi|internet)\b/.test(normalized) ? "wifi"
    : /\b(parking|estacionamiento|aparcamiento)\b/.test(normalized) ? "parking"
    : /\b(checkin|ingreso|entrada|llegada|arribo)\b/.test(normalized) ? "checkin"
    : /\b(checkout|salida|egreso|partida|retirada)\b/.test(normalized) ? "checkout" : null;
  if (!subject) return null;
  return {
    subject,
    category: subject === "wifi" || subject === "parking" ? "amenities_info" : `${subject}_info`,
    proposition: identifyProposition(normalized, subject),
  };
}

type ReservationDataSignals = {
  slot: boolean;
  extractedGuestName: boolean;
  nameLike: boolean;
  orderedDates: boolean;
};

export type CreateLateralSignals = {
  createContext: boolean;
  activeCreateFlow: boolean;
  focus: string | null;
  missingField: string | null;
  dominantDomain: string;
  reservationData: ReservationDataSignals;
  lockCompatible: boolean;
  exclusions: {
    modify: boolean;
    nearby: boolean;
    event: boolean;
    pricing: boolean;
    eventFollowup: boolean;
    visual: boolean;
  };
  question?: LateralQuestion | null;
  failsafeCategory: string | null;
};

const signalSources = {
  createContext: "isCreateContextActive",
  activeCreateFlow: "bodyLLM.activeCreateFlow",
  focus: "getConversationFocus",
  missingField: "getNextCreateFlowMissingField",
  dominantDomain: "detectDominantTurnDomain",
  reservationData: "extractSlotsFromText, looksLikeName, extractRawOrderedDateRange",
  lockCompatible: "getReservationDomainLockSignal",
  exclusions: "inline KB exclusions and resolveKbFastpathPrecedence",
  failsafeCategory: "identifyLateralQuestion",
} satisfies Record<Exclude<keyof CreateLateralSignals, "question">, string>;

function evaluatePurity(
  signals: Pick<CreateLateralSignals, "createContext" | "dominantDomain" | "reservationData">,
) {
  const { slot, extractedGuestName, nameLike, orderedDates } = signals.reservationData;
  return {
    createContext: signals.createContext,
    informativeDomain: ["faq", "policies"].includes(signals.dominantDomain),
    noSlot: !slot,
    noExtractedGuestName: !extractedGuestName,
    noNameLike: !nameLike,
    noOrderedDates: !orderedDates,
  };
}

export function isPureCreateLateral(signals: Parameters<typeof evaluatePurity>[0]): boolean {
  return Object.values(evaluatePurity(signals)).every(Boolean);
}

export type CreateLateralCorrelation = { revision: string; turn: string; object: string };

export function decideCreateLateral(
  signals: CreateLateralSignals,
  executionPoint: "handler.inlineKb" | "mhFlowGraph.plan",
  correlation?: CreateLateralCorrelation,
) {
  const { question, ...derivedInputs } = signals;
  const purity = evaluatePurity(signals);
  const conditions = {
    ...purity,
    activeCreate: signals.activeCreateFlow,
    coherentFocus: signals.focus === "create",
    hasMissingField: signals.missingField !== null,
    noCompatibleLock: !signals.lockCompatible,
    notModify: !signals.exclusions.modify,
    notNearby: !signals.exclusions.nearby,
    notEvent: !signals.exclusions.event,
    notPricing: !signals.exclusions.pricing,
    notEventFollowup: !signals.exclusions.eventFollowup,
    notVisual: !signals.exclusions.visual,
    hasFailsafe: signals.failsafeCategory !== null,
  };
  const failedConditions = Object.values(conditions).filter((passed) => !passed);
  const admitted = failedConditions.length === 0;
  // The historical category patch ignores extractedGuestName. The executor still checks
  // the actual response category against the historical allowlist.
  const categoryPatchChecks = [
    purity.createContext, purity.informativeDomain, purity.noSlot, purity.noNameLike, purity.noOrderedDates,
  ];
  const categoryPatchEligible = categoryPatchChecks.filter((passed) => !passed).length === 0;
  const canonicalFailsafe = [categoryPatchEligible, purity.noExtractedGuestName, conditions.hasFailsafe]
    .filter((passed) => !passed).length === 0;
  const plan = admitted
    ? { kind: "informational_lateral", question, kb: "query", onKbMiss: "failsafe" } as const
    : { kind: "delegate", kb: "canonical", onKbMiss: canonicalFailsafe ? "canonical_failsafe" : "continue" } as const;
  return {
    ...plan,
    categoryPatchEligible,
    evidence: correlation && {
      rule: "createLateralAdmission",
      version: 2,
      ...correlation,
      executionPoint,
      derivedInputs,
      signalSources,
      conditions,
      // Both passing and failing evaluations run every named predicate before aggregating.
      notEvaluated: [],
      outsideTrace: [
        "stable intents",
        "transactional and continuation returns",
        "prior KB and rich returns",
        "canonical KB context and precedence preparation",
      ],
      decision: plan.kind,
      preserveDraft: admitted,
    },
  };
}

export type CreateLateralDecision = ReturnType<typeof decideCreateLateral>;
