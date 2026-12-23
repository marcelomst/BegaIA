// Path: scripts/semantic-normalization-spike/sin-rda/process.ts
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  captureVersion, classifyUpdateOneCounts, focalWriteLabels, instrument, hash, sinInstrumentSha256, writeOutcomes, writePoint,
  auditFields, lateralVersion, protectedFields, protectedWritePaths,
} from "../../../lib/experimental/sinRda/capture";
import { validateSinV2 } from "../sin-v2/validator";
import { digestSinV2 } from "./rules/evaluate";
import { VERSION, stateFacets, type Candidate, type Envelope, type Evidence } from "./rules/conversational-transition/contract";
import { digestCandidate, evaluateTransition } from "./rules/conversational-transition/evaluate";

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const state = z.object({
  activeFlow: z.string().nullable().optional(),
  desiredAction: z.string().nullable().optional(),
  activeReservationContext: z.object({ kind: z.string(), status: z.string() }).nullable().optional(),
  activeReservationRef: hex.optional(),
  focus: z.object({ subFlow: z.string(), active: z.boolean() }).nullable().optional(),
});
const token = z.string().regex(/^[\w-]{1,80}$/);
const turnKey = z.strictObject({ hotelId: hex, conversationId: hex, turnId: hex });
const timestamp = z.iso.datetime();
const presence = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("known"), type: z.enum(["object", "string", "null"]), digest: hex }),
  z.strictObject({ status: z.literal("absent") }),
  z.strictObject({ status: z.literal("unknown") }),
]);
const structuredFields = ["activeReservationContext", "conversationFocus"] as const;
const documentProjection = z.strictObject({
  document: z.enum(["present", "absent", "unknown"]),
  updatedAt: timestamp.optional(),
  category: token.nullable().optional(),
  fields: z.partialRecord(z.enum([...protectedFields, "lastCategory"]), presence),
  rda: z.strictObject({
    activeFlow: token.nullable().optional(),
    desiredAction: token.nullable().optional(),
    activeReservationContext: z.strictObject({ kind: token, status: token }).nullable().optional(),
    activeReservationRef: hex.optional(),
    focus: z.strictObject({ domain: token, action: token, reservationRef: hex.optional() }).nullable().optional(),
    referenceAbsent: z.boolean(),
  }),
}).superRefine((snapshot, context) => {
  const { document, fields, rda } = snapshot;
  const scalarValues = { lastCategory: snapshot.category, activeFlow: rda.activeFlow, desiredAction: rda.desiredAction };
  for (const [field, value] of Object.entries(scalarValues)) {
    const presence = fields[field as keyof typeof scalarValues];
    if (value !== undefined && (presence?.status !== "known" ||
        presence.type !== (value === null ? "null" : "string") || presence.digest !== hash(JSON.stringify(value)))) {
      context.addIssue({ code: "custom", path: [field], message: "Scalar conflicts with its observation" });
    }
  }
  const structuredValues = {
    activeReservationContext: rda.activeReservationContext,
    conversationFocus: rda.focus,
  };
  for (const field of structuredFields) {
    const value = structuredValues[field];
    if (value === undefined) continue;
    const observed = fields[field];
    if (observed?.status !== "known" || observed.type !== (value === null ? "null" : "object") ||
        (value === null && observed.digest !== hash("null"))) {
      context.addIssue({ code: "custom", path: [field], message: "Structured projection conflicts with its observation" });
    }
  }
  if ((document !== "present" && Object.values(fields).some(field => field.status !== "unknown")) ||
      (rda.referenceAbsent && rda.activeReservationRef !== undefined)) {
    context.addIssue({ code: "custom", message: "Contradictory document or reference observation" });
  }
});
const paths = z.array(z.string().min(1).max(160)).max(64);
const lateralWrite = z.strictObject({
  decisionId: z.string().optional(), category: token.nullable().optional(),
  set: paths, unset: paths, protectedSet: paths, protectedUnset: paths,
});
const decisionFields = z.strictObject({
  author: z.literal("mhFlowGraph.plan"), rule: z.literal("createLateralAdmission"), version: z.literal(2),
  kind: z.enum(["informational_lateral", "delegate"]), kb: z.enum(["query", "canonical"]),
  onKbMiss: z.enum(["failsafe", "canonical_failsafe", "continue"]), categoryPatchEligible: z.boolean(),
  conditions: z.strictObject({
    createContext: z.boolean(), informativeDomain: z.boolean(), noSlot: z.boolean(), noExtractedGuestName: z.boolean(),
    noNameLike: z.boolean(), noOrderedDates: z.boolean(), activeCreate: z.boolean(), coherentFocus: z.boolean(),
    hasMissingField: z.boolean(), noCompatibleLock: z.boolean(), notModify: z.boolean(), notNearby: z.boolean(),
    notEvent: z.boolean(), notPricing: z.boolean(), notEventFollowup: z.boolean(), notVisual: z.boolean(),
    hasFailsafe: z.boolean(),
  }),
  missingField: token.optional(),
});
const outcomeFields = z.strictObject({
  decisionId: z.string(), outcome: z.enum(["kb", "failsafe", "delegated", "failed"]),
  kb: z.enum(["not_attempted", "accepted", "rejected", "empty", "unsafe", "error"]), category: token.optional(),
  categoryRequested: z.boolean(), patchResult: z.enum(["not_requested", "acknowledged", "unconfirmed"]),
});
const persistedRead = z.strictObject({
  id: token, at: timestamp, turn: turnKey, sourceRef: hex,
  source: z.literal("conv_state"), artifactSha256: hex, state: documentProjection,
});
const persistedPair = z.strictObject({
  version: z.literal(lateralVersion), captureKey: hex, turn: turnKey, sourceRef: hex,
  executableRevision: z.string().regex(/^[a-f0-9]{40}$/),
  window: z.strictObject({
    provenanceRef: token, startedAt: timestamp, finishedAt: timestamp,
    isolation: z.enum(["exclusive", "unverified", "competing_writer"]),
  }),
  before: persistedRead.extend({ role: z.literal("before") }),
  after: persistedRead.extend({ role: z.literal("after") }),
});

const writeRequestFields = z.strictObject({
  facets: z.strictObject({
    activeFlow: token.nullable().optional(),
    desiredAction: token.nullable().optional(),
    activeReservationContext: z.strictObject({ kind: token, status: token }).nullable().optional(),
    activeReservationRef: hex.nullable().optional(),
    conversationFocus: z.strictObject({ subFlow: token, active: z.boolean() }).nullable().optional(),
  }),
  label: z.enum(focalWriteLabels).optional(),
  updatedAt: timestamp.optional(),
  lateral: lateralWrite.optional(),
});
const receiptCount = z.number().optional();
const writeResultFields = z.strictObject({
  outcome: z.enum(writeOutcomes), matchedCount: receiptCount, modifiedCount: receiptCount, upsertedCount: receiptCount,
}).transform(({ outcome, ...counts }) => outcome === classifyUpdateOneCounts(counts) ? outcome : "uncertain");
const eventSchema = z.object({
  id: z.string(),
  event: z.enum(["decision", "decision-outcome", "state-request", "state-result", "domain-request", "domain-result", "reply"]),
  point: z.string().max(80),
  operationId: z.string().optional(),
  fields: z.object({
    patch: state.optional(), outcome: z.string().optional(), modifiedCount: z.number().optional(),
    target: hex.optional(), purpose: z.string().optional(),
  }).passthrough(),
});
const captureSchema = z.strictObject({
  version: z.literal(captureVersion),
  instrument: z.literal(instrument),
  key: hex,
  recordedAt: z.string(),
  turn: turnKey,
  sourceRef: hex.optional(),
  historyStatus: z.enum(["available", "unavailable"]),
  input: z.strictObject({ caseId: hex, message: z.string().min(1).max(1600), allowedContext: z.string().max(12000) }).nullable(),
  inputTruncated: z.boolean(),
  before: state,
  events: z.array(eventSchema).max(48),
  coverage: z.enum(["focal_decision_observed", "partial"]),
  truncated: z.boolean(),
  lateral: z.strictObject({
    version: z.literal(lateralVersion), anchor: documentProjection,
    finishedAt: timestamp, priorUnprojectedWrite: z.boolean(),
  }).optional(),
});

export function parseCapture(raw: unknown) {
  const capture = captureSchema.parse(raw);
  const { turn, key, sourceRef, input, events } = capture;
  const expected = hash(JSON.stringify([turn.hotelId, turn.conversationId, sourceRef ?? turn.turnId, instrument]));
  if (capture.historyStatus === "available" ? input === null : input !== null || capture.coverage !== "partial") {
    throw new Error("Capture history status mismatch");
  }
  if (key !== expected || (input && key !== input.caseId) ||
      events.some((event, index) => event.id !== `${key}.${index + 1}`)) throw new Error("Capture identity mismatch");
  return capture;
}

export function admissibleSinInput(capture: ReturnType<typeof parseCapture>) {
  return capture.historyStatus === "available" && !capture.inputTruncated ? capture.input : null;
}

const generation = z.object({
  format: z.literal("sin-interactive-generation-result-v1"),
  status: z.literal("valid"),
  caseId: hex,
  inputSha256: hex,
  instrumentSha256: z.literal(sinInstrumentSha256),
  output: z.json(),
});
type ObservedState = z.infer<typeof state>;
const unknown = { status: "unknown" } as const;
const observed = <T>(value: T) => ({ status: "known" as const, value });
const optional = <T>(value: T | undefined) => value === undefined ? unknown : observed(value);

function stateFacetsFrom(source: ObservedState, requested = false): Candidate["before"] {
  return {
    activeFlow: optional(source.activeFlow),
    desiredAction: optional(source.desiredAction),
    activeReservationContext: optional(source.activeReservationContext),
    activeReservationRef: optional(source.activeReservationRef),
    conversationFocus: optional(source.focus === null ? null :
      requested && source.focus?.active && source.focus.subFlow === "create"
        ? { domain: "reservation", action: source.focus.subFlow, reservationRef: unknown } : undefined),
  };
}

function transverseFacets(facets: z.infer<typeof writeRequestFields>["facets"]): Candidate["requested"] {
  const requested = <T>(value: T | null | undefined) => value === null ? { status: "absent" as const } : optional(value);
  const focus = facets.conversationFocus;
  return {
    activeFlow: requested(facets.activeFlow),
    desiredAction: requested(facets.desiredAction),
    activeReservationContext: requested(facets.activeReservationContext),
    activeReservationRef: requested(facets.activeReservationRef),
    conversationFocus: requested(focus?.active
      ? { domain: "reservation", action: focus.subFlow, reservationRef: unknown } : focus === null ? null : undefined),
  };
}

const same = (a: unknown, b: unknown) => a === undefined || b === undefined
  ? a === b : isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const sameTurn = (a: z.infer<typeof turnKey>, b: z.infer<typeof turnKey>) =>
  a.hotelId === b.hotelId && a.conversationId === b.conversationId && a.turnId === b.turnId;
const time = Date.parse;
const taggedWrite = z.object({ lateral: z.object({ decisionId: z.unknown() }) });
const isTaggedWrite = (fields: unknown) => {
  const parsed = taggedWrite.safeParse(fields);
  return parsed.success && Object.hasOwn(parsed.data.lateral, "decisionId");
};

function inspectDecision(capture: ReturnType<typeof parseCapture>) {
  const { events, sourceRef, turn } = capture;
  const decisions = events.filter(event => event.event === "decision" && event.point === "createLateralPlan");
  const outcomes = events.filter(event => event.event === "decision-outcome");
  const [decision] = decisions;
  const [outcome] = outcomes;
  const plan = decisionFields.safeParse(decision?.fields);
  const end = outcomeFields.safeParse(outcome?.fields);
  const requests = events.filter(event => event.event === "state-request" && event.point === writePoint &&
    isTaggedWrite(event.fields));
  const [request] = requests;
  const patch = writeRequestFields.safeParse(request?.fields);
  const receipts = request ? events.filter(event => event.operationId === request.id && event.event === "state-result") : [];
  const [receipt] = receipts;
  const receiptFields = writeResultFields.safeParse(receipt?.fields);
  const decisionIndex = events.indexOf(decision);
  const outcomeIndex = events.indexOf(outcome);
  const requestIndex = events.indexOf(request);
  const write = patch.success ? patch.data.lateral : undefined;
  const receiptInOrder = receipts.length === 1 && receipt.point === writePoint &&
    events.indexOf(receipt) > requestIndex && events.indexOf(receipt) < outcomeIndex;
  const writeOutcome = receiptInOrder && receiptFields.success ? receiptFields.data : "unknown";
  const base = { decision, outcome, request, receipt: receiptInOrder ? receipt : undefined, writeOutcome,
    updatedAt: patch.success ? patch.data.updatedAt : undefined, write };
  if (!capture.lateral || capture.truncated || sourceRef !== turn.turnId || !plan.success || !end.success ||
      decisions.length !== 1 || outcomes.length !== 1 || outcome.point !== decision.point ||
      end.data.decisionId !== decision.id || decisionIndex >= outcomeIndex ||
      (plan.data.kind === "informational_lateral") !== Object.values(plan.data.conditions).every(Boolean) ||
      end.data.categoryRequested === (end.data.patchResult === "not_requested") ||
      (end.data.categoryRequested && !plan.data.categoryPatchEligible)) {
    return { ...base, status: "uncertain" as const };
  }
  if (!request) return { ...base, status: end.data.categoryRequested ? "uncertain" as const : "no_request" as const };
  if (requests.length !== 1 || !write || request.operationId !== request.id ||
      write.decisionId !== decision.id || requestIndex <= decisionIndex || requestIndex >= outcomeIndex ||
      !end.data.categoryRequested || !write.category || patch.data?.label !== undefined ||
      (end.data.category !== undefined && end.data.category !== write.category) ||
      !write.set.includes("lastCategory") || !write.set.includes("updatedAt") || !base.updatedAt ||
      new Set([...write.set, ...write.unset]).size !== write.set.length + write.unset.length ||
      !same(write.protectedSet, protectedWritePaths(write.set)) || !same(write.protectedUnset, protectedWritePaths(write.unset)) ||
      receipts.length > 1 || (receipts.length === 1 && !receiptInOrder) ||
      (end.data.patchResult === "acknowledged" && writeOutcome === "rejected") ||
      (end.data.patchResult === "unconfirmed" && ["modified", "inserted", "matched_without_modification"].includes(writeOutcome))) {
    return { ...base, status: "uncertain" as const };
  }
  return { ...base, status: "linked" as const };
}

function sameKnownObservation(left?: z.infer<typeof presence>, right?: z.infer<typeof presence>) {
  return left?.status === "known" && right?.status === "known" &&
    left.type === right.type && left.digest === right.digest;
}

function contradictsAnchoredProjection(
  before: z.infer<typeof documentProjection>, after: z.infer<typeof documentProjection>,
) {
  // The full-object digest includes fields omitted by RDA, so the anchored
  // projection is the comparison source when both readings have that digest.
  const sameFocus = sameKnownObservation(before.fields.conversationFocus, after.fields.conversationFocus);
  if (sameFocus && after.rda.focus !== undefined && !same(before.rda.focus, after.rda.focus)) {
    return true;
  }
  const sameContext = sameKnownObservation(before.fields.activeReservationContext, after.fields.activeReservationContext);
  if (!sameContext) return false;
  return (after.rda.activeReservationContext !== undefined &&
      !same(before.rda.activeReservationContext, after.rda.activeReservationContext)) ||
    (after.rda.activeReservationRef !== undefined && after.rda.activeReservationRef !== before.rda.activeReservationRef) ||
    (after.rda.referenceAbsent && !before.rda.referenceAbsent);
}

function inspectPersistedPair(capture: ReturnType<typeof parseCapture>, raw: unknown, chain: ReturnType<typeof inspectDecision>) {
  const parsed = persistedPair.safeParse(raw);
  if (!parsed.success) return { status: raw === undefined ? "pending" as const : "rejected" as const };
  const pair = parsed.data;
  const { before, after, window } = pair;
  if (!capture.lateral || pair.captureKey !== capture.key || pair.sourceRef !== capture.sourceRef ||
      !sameTurn(pair.turn, capture.turn) || [before, after].some(read =>
        !sameTurn(read.turn, capture.turn) || read.sourceRef !== capture.sourceRef) || before.id === after.id ||
      !(time(window.startedAt) <= time(before.at) && time(before.at) < time(capture.recordedAt) &&
        time(capture.recordedAt) <= time(capture.lateral.finishedAt) &&
        time(capture.lateral.finishedAt) < time(after.at) && time(after.at) <= time(window.finishedAt)) ||
      !same(before.state, capture.lateral.anchor) ||
      contradictsAnchoredProjection(before.state, after.state)) return { status: "rejected" as const };
  if (window.isolation !== "exclusive" || before.state.document !== "present" || after.state.document !== "present" ||
      !before.state.updatedAt || !after.state.updatedAt ||
      time(before.state.updatedAt) > time(before.at) || time(after.state.updatedAt) > time(after.at)) {
    return { status: "uncertain" as const };
  }
  const competing = capture.lateral.priorUnprojectedWrite ||
    capture.events.some(event => event.event === "state-request" && event.id !== chain.request?.id);
  const applied = chain.status === "linked" && chain.writeOutcome === "modified";
  const updateInWindow = chain.updatedAt && time(capture.recordedAt) <= time(chain.updatedAt) &&
    time(chain.updatedAt) <= time(capture.lateral.finishedAt) && time(before.state.updatedAt) < time(chain.updatedAt);
  const categoryOnly = chain.write && chain.write.unset.length === 0 &&
    chain.write.set.every(path => path === "lastCategory" || auditFields.some(field => field === path));
  const compare = (field: typeof protectedFields[number] | "lastCategory") => {
    const left = before.state.fields[field];
    const right = after.state.fields[field];
    if (!left || !right || left.status === "unknown" || right.status === "unknown") return "unknown";
    if (left.status === "absent" && right.status === "absent") return "absent";
    return sameKnownObservation(left, right) ? "conserved" : "changed";
  };
  const fields = Object.fromEntries(([...protectedFields, "lastCategory"] as const).map(field => [field, compare(field)] as const));
  const changedProtectedField = protectedFields.some(field => fields[field] === "changed");
  const contrast = !competing && chain.status === "linked" && (
    (applied && (after.state.updatedAt !== chain.updatedAt || after.state.category !== chain.write?.category ||
      (categoryOnly && changedProtectedField))) ||
    chain.writeOutcome === "inserted" ||
    (chain.writeOutcome === "matched_without_modification" && (
      before.state.updatedAt !== after.state.updatedAt || fields.lastCategory === "changed" || changedProtectedField
    ))
  );
  if (contrast) return { status: "uncertain" as const, fields, reason: "snapshot_disagrees_with_effect" as const };
  return { status: "observed" as const, pair, fields,
    effect: !capture.truncated && !competing && applied && !!updateInWindow && !!categoryOnly };
}

function persistedFacets(source: z.infer<typeof documentProjection>): Candidate["before"] {
  const { rda, fields } = source;
  const absent = { status: "absent" } as const;
  const facet = <T>(field: typeof protectedFields[number], value: T | undefined) =>
    fields[field]?.status === "absent" ? absent : fields[field]?.status === "known" ? optional(value) : unknown;
  return {
    activeFlow: facet("activeFlow", rda.activeFlow),
    desiredAction: facet("desiredAction", rda.desiredAction),
    activeReservationContext: facet("activeReservationContext", rda.activeReservationContext),
    activeReservationRef: rda.referenceAbsent && fields.activeReservationContext &&
      fields.activeReservationContext.status !== "unknown" ? absent : facet("activeReservationContext", rda.activeReservationRef),
    conversationFocus: facet("conversationFocus", rda.focus ? {
      domain: rda.focus.domain, action: rda.focus.action, reservationRef: optional(rda.focus.reservationRef),
    } : rda.focus),
  };
}

function freezeCandidate(candidate: Candidate): Candidate {
  const freeze = (value: object) => {
    for (const child of Object.values(value)) if (child && typeof child === "object") freeze(child);
    Object.freeze(value);
  };
  const copy = structuredClone(candidate);
  freeze(copy);
  return copy;
}

export function evaluateCapture(capture: ReturnType<typeof parseCapture>, generationRecord?: unknown, persistedObservations?: unknown) {
  const { events, turn, key } = capture;
  const input = admissibleSinInput(capture);
  const record = generation.safeParse(generationRecord);
  const validation = input && record.success && record.data.caseId === key &&
      record.data.inputSha256 === hash(JSON.stringify([input.message, input.allowedContext]))
    ? validateSinV2(record.data.output) : undefined;
  const original: Envelope["original"] = input && record.success && validation?.valid && validation.output.message === input.message
    ? { status: "available", payload: validation.output, digest: digestSinV2(validation.output),
        sourceRef: `${key}.original.json#${record.data.instrumentSha256}` }
    : { status: "unavailable", reason: "No correlated validated SIN V2 original" };
  const chain = capture.lateral ? inspectDecision(capture) : undefined;
  const snapshots = chain ? inspectPersistedPair(capture, persistedObservations, chain) : undefined;
  const decisions = events.filter(event => event.event === "decision" && (event.fields.purpose || event === chain?.decision));
  const evaluations = events.flatMap((request, requestIndex) => {
    if (request.event !== "state-request" || request.operationId !== request.id) return [];
    const transverse = request.point === writePoint;
    const projection = transverse ? writeRequestFields.safeParse(request.fields) : undefined;
    if (transverse ? !projection?.success : !request.fields.patch) return [];
    const lateralRequest = isTaggedWrite(request.fields);
    if (lateralRequest && (chain?.status !== "linked" || request !== chain.request)) return [];
    const pair = lateralRequest && snapshots?.status === "observed" && snapshots.effect ? snapshots.pair : undefined;
    const label = projection?.data?.label ?? request.point;
    const phase = label === "persistAvailabilityInquiry" ? "inquiry"
      : label === "persistCreateDraft" || label === "persistCreateDraftSnapshot" ||
        (!transverse && label === "initializeCreateDraftIfLatest") ? "preparation"
        : transverse ? "unknown" : undefined;
    if (!phase) return [];
    const facets = projection?.success ? transverseFacets(projection.data.facets)
      : stateFacetsFrom(request.fields.patch!, true);
    const requested: Candidate["requested"] = Object.fromEntries(
      stateFacets.filter(facet => facets[facet]?.status !== "unknown" && facets[facet])
        .map(facet => [facet, facets[facet]]),
    );
    if (!lateralRequest && (projection?.success ? !Object.values(projection.data.facets).some(value => value !== undefined)
      : Object.keys(requested).length === 0)) return [];
    const returns = events.filter((event, index) => event.event === "state-result" && event.point === request.point &&
      event.operationId === request.id && (transverse || index > requestIndex));
    const uniqueResult = returns.length === 1 && events.indexOf(returns[0]) > requestIndex ? returns[0] : undefined;
    const classified = transverse && uniqueResult ? writeResultFields.safeParse(uniqueResult.fields) : undefined;
    const result = !transverse || classified?.success ? uniqueResult : undefined;
    const writeOutcome = lateralRequest ? chain?.writeOutcome : transverse ? classified?.data : result?.fields.outcome;
    const applied = writeOutcome === "inserted" ||
      (writeOutcome === "modified" && (transverse || (result?.fields.modifiedCount ?? 0) > 0));
    const conservation = pair && protectedFields.every(field =>
      snapshots?.fields?.[field] === "conserved" || snapshots?.fields?.[field] === "absent")
      ? [{ id: `${request.id}.conservation`, objectRef: turn.conversationId, condition: "conserved",
          beforeObservation: pair.before.id, afterObservation: pair.after.id }]
      : [];
    const transition: Candidate = {
      version: VERSION, turn, object: { hotelId: turn.hotelId, conversationId: turn.conversationId, kind: "conversation_state" },
      candidateId: `${request.id}.candidate`, effectId: `${request.id}.effect`,
      originalDigest: original.status === "available" ? original.digest : null,
      before: pair ? persistedFacets(pair.before.state) : stateFacetsFrom(transverse ? {} : capture.before),
      requested, after: pair ? persistedFacets(pair.after.state) : stateFacetsFrom({}),
      operationalTarget: unknown, application: applied ? "applied" : "unknown",
      phase, conserved: conservation, grounds: [],
      uncertainties: [{ facet: "causalPredicate", detail: "Independent semantic evidence pending" }],
    };
    const candidate = lateralRequest ? freezeCandidate(transition) : transition;
    const candidateDigest = digestCandidate(candidate);
    const evidence: Evidence[] = [];
    const add = (stage: "before" | "requested" | "after" | "application" | "phase" | "conservation", facet: Evidence["scope"]["facet"],
      ref: string, value: Extract<Evidence, { kind: "transition" }>["value"], snapshot = false) => {
      evidence.push({
        kind: "transition", id: `${ref}.${facet}`, stage, value,
        source: { kind: snapshot ? "snapshot" : "record", ref, version: snapshot ? lateralVersion : captureVersion },
        scope: { turn, object: candidate.object, facet, candidateId: candidate.candidateId,
          effectId: candidate.effectId, originalDigest: candidate.originalDigest, candidateDigest },
      });
    };
    for (const facet of stateFacets) {
      const previous = candidate.before[facet];
      const change = requested[facet];
      if (previous.status !== "unknown") add("before", facet, pair?.before.id ?? `${key}.before`, previous, !!pair);
      const after = candidate.after[facet];
      if (pair && after.status !== "unknown") add("after", facet, pair.after.id, after, true);
      if (change) add("requested", facet, request.id, change);
    }
    if (pair) for (const condition of conservation) {
      add("conservation", "conservation", `${pair.before.id}:${pair.after.id}`, condition, true);
    }
    if (phase !== "unknown") add("phase", "phase", request.id, phase);
    if (applied && result) add("application", "application", result.id, "applied");
    const audit = evaluateTransition({ candidate, candidateDigest, original }, { reviewRef: key, evidence });
    return { requestId: request.id, resultId: result?.id, writeOutcome: writeOutcome ?? "unknown",
      ...(transverse ? { point: writePoint, updatedAt: projection?.data?.updatedAt } : {}),
      candidate, candidateDigest, evidence, audit };
  });
  return { turn, key, historyStatus: capture.historyStatus,
    ...(evaluations.some(entry => entry.point === writePoint) ? { initialTurnState: capture.before } : {}),
    coverage: capture.historyStatus === "available" && decisions.length && !capture.truncated && !capture.inputTruncated &&
      chain?.status !== "uncertain" &&
      !evaluations.some(entry => entry.point === writePoint && !entry.resultId)
      ? "focal_decision_observed" : "partial",
    ...(chain ? { lateral: {
      fingerprints: {
        capture: hash(JSON.stringify(capture)),
        observations: persistedObservations === undefined ? undefined : hash(JSON.stringify(persistedObservations)),
        original: original.status === "available" ? original.digest : undefined,
      },
      version: lateralVersion, status: chain.status, plan: chain.decision, outcome: chain.outcome,
      requestId: chain.request?.id, operationId: chain.request?.operationId, receiptId: chain.receipt?.id,
      update: chain.write, writeOutcome: chain.writeOutcome, snapshots,
      protectedRequest: chain.status === "linked" && chain.write
        ? chain.write.protectedSet.length || chain.write.protectedUnset.length ? "intersects" : "untouched"
        : "unknown",
      provenanceStatus: "pending_guardian",
      originalStatus: original.status === "available" ? "correlated" : "pending",
    } } : {}),
    decisionIds: decisions.map(event => event.id), originalStatus: original.status, operationalAuthorization: false, evaluations };
}
