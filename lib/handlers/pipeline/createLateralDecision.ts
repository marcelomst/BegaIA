// Path: lib/handlers/pipeline/createLateralDecision.ts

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
  failsafeCategory: "buildPureCreateLateralFailsafeReply",
} satisfies Record<keyof CreateLateralSignals, string>;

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
    ? { kind: "informational_lateral", kb: "query", onKbMiss: "failsafe" } as const
    : { kind: "delegate", kb: "canonical", onKbMiss: canonicalFailsafe ? "canonical_failsafe" : "continue" } as const;
  return {
    ...plan,
    categoryPatchEligible,
    evidence: correlation && {
      rule: "createLateralAdmission",
      version: 2,
      ...correlation,
      executionPoint,
      derivedInputs: signals,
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
