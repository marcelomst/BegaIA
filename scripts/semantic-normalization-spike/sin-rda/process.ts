// Path: scripts/semantic-normalization-spike/sin-rda/process.ts
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  captureVersion, classifyUpdateOneCounts, focalWriteLabels, instrument, hash, sinInstrumentSha256, writeOutcomes, writePoint,
  auditFields, lateralVersion, lifecycleVersion, protectedFields, protectedWritePaths,
} from "../../../lib/experimental/sinRda/capture";
import { validateSinV2 } from "../sin-v2/validator";
import { digestSinV2 } from "./rules/evaluate";
import { VERSION, candidateSchema, stateFacets, type Candidate, type Envelope, type Evidence } from "./rules/conversational-transition/contract";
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
export const attemptRefSchema = z.uuidv4();
const adminId = z.string().max(80);
const adminPhase = z.enum(["shell", "acquire", "assert", "release"]);
const adminStage = z.enum(["shell", "before-acquire", "after-acquire", "assert", "after-release"]);
const eventIdentity = { id: adminId, at: timestamp };
const adminEvent = z.discriminatedUnion("kind", [
  z.strictObject({ ...eventIdentity, kind: z.literal("request"), phase: adminPhase.exclude(["assert"]),
    adminOperationId: adminId, condition: z.enum(["shell-upsert", "guard-absent", "guard-matches"]),
    requestedUpdatedAt: timestamp, set: paths, unset: paths, setOnInsert: paths, pathsComplete: z.boolean() }),
  z.strictObject({ ...eventIdentity, kind: z.literal("receipt"), adminOperationId: adminId,
    receipt: z.enum(["present", "absent", "exception"]), acknowledged: z.boolean().optional(),
    result: z.strictObject({ outcome: z.enum(writeOutcomes), matchedCount: receiptCount,
      modifiedCount: receiptCount, upsertedCount: receiptCount }) }),
  z.strictObject({ ...eventIdentity, kind: z.literal("inspection"), stage: adminStage,
    adminOperationId: adminId.optional(), status: z.enum(["owned", "unowned", "missing", "malformed", "uncertain", "error"]),
    guard: z.enum(["expected", "present", "other", "absent", "malformed", "unknown"]),
    document: documentProjection.optional() }),
  z.strictObject({ ...eventIdentity, kind: z.literal("ownership-result"), phase: adminPhase,
    adminOperationId: adminId.optional(), status: token, idempotent: z.boolean().optional() }),
  z.strictObject({ ...eventIdentity, kind: z.enum(["handler-enter", "handler-exit"]) }),
]);
const lifecycle = z.strictObject({
  version: z.literal(lifecycleVersion), attemptRef: attemptRefSchema, operationalAuthorization: z.literal(false),
  outcome: z.enum(["executed", "rejected", "deduplicated", "failed"]), finishedAt: timestamp,
  writer: z.strictObject({ instanceRef: hex, buildRef: hex }).optional(),
  administrative: z.array(adminEvent).max(48),
});
const lifecyclePair = persistedPair.extend({
  version: z.literal(lifecycleVersion), attemptRef: attemptRefSchema,
  before: persistedRead.extend({ role: z.literal("before"), attemptRef: attemptRefSchema }),
  after: persistedRead.extend({ role: z.literal("after"), attemptRef: attemptRefSchema }),
  accreditation: z.strictObject({
    authority: z.literal("repo_guardian"), reviewRef: token, captureSha256: hex, instanceRef: hex, buildRef: hex,
    beforeArtifactSha256: hex, afterArtifactSha256: hex, writersEvidenceRef: token,
    endpointsEvidenceRef: token, coverage: z.literal("all_writers_and_endpoints"),
  }).optional(),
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
  lifecycle: lifecycle.optional(),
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
  const cycle = capture.lifecycle;
  if (cycle) {
    const records = cycle.administrative;
    const markers = records.filter(event => event.kind === "handler-enter" || event.kind === "handler-exit");
    if (sourceRef !== turn.turnId || !timestamp.safeParse(capture.recordedAt).success ||
        time(capture.recordedAt) > time(cycle.finishedAt) || records.some((event, index) =>
          event.id !== `${cycle.attemptRef}.admin.${index + 1}` ||
          time(event.at) < time(records[index - 1]?.at ?? capture.recordedAt) ||
          time(event.at) > time(cycle.finishedAt) ||
          (event.kind === "request" && event.adminOperationId !== `${cycle.attemptRef}.write.${index + 1}`) ||
          ("adminOperationId" in event && event.adminOperationId !== undefined &&
            !records.slice(0, index + 1).some(request => request.kind === "request" && request.adminOperationId === event.adminOperationId))) ||
        records.some(event => event.kind === "inspection" && (
          event.status === "owned" ? !["expected", "other", "present"].includes(event.guard) || event.document?.document !== "present"
            : event.status === "unowned" ? event.guard !== "absent" || event.document?.document !== "present"
              : event.status === "missing" ? event.guard !== "absent" || event.document?.document !== "absent"
                : event.document !== undefined || event.guard !== (event.status === "malformed" ? "malformed" : "unknown")
        )) ||
        markers.length > 2 || markers[0]?.kind === "handler-exit" ||
        (markers.length === 2 && markers[1].kind !== "handler-exit") ||
        (!markers.length && (input || events.length || capture.lateral))) {
      throw new Error("Lifecycle identity, order or handler boundary mismatch");
    }
  }
  return capture;
}

export function admissibleSinInput(capture: ReturnType<typeof parseCapture>) {
  return capture.historyStatus === "available" && !capture.inputTruncated &&
    (!capture.lifecycle || capture.lifecycle.outcome === "executed") ? capture.input : null;
}

const generation = z.object({
  format: z.literal("sin-interactive-generation-result-v1"),
  status: z.literal("valid"),
  caseId: hex,
  inputSha256: hex,
  instrumentSha256: z.literal(sinInstrumentSha256),
  output: z.json(),
});
const originalProvenance = z.strictObject({
  version: z.literal("sin-rda-original-provenance-v1"),
  authority: z.literal("repo_guardian"),
  captureKey: hex,
  attemptRef: attemptRefSchema,
  captureSha256: hex,
  exportedInputSha256: hex,
  inputSha256: hex,
  instrumentSha256: z.literal(sinInstrumentSha256),
  originalSha256: hex,
  execution: z.strictObject({
    authorizationRef: token, recordRef: token, recordSha256: hex,
  }),
});
type OriginalAccreditation = { evidence: unknown; guardianSha256: string; exportedInput: unknown };

function originalHasProvenance(
  capture: ReturnType<typeof parseCapture>, input: NonNullable<ReturnType<typeof admissibleSinInput>>,
  raw: unknown, record: z.infer<typeof generation>, accreditation?: OriginalAccreditation,
) {
  if (!capture.lifecycle) return true;
  if (!accreditation) return false;
  const parsed = originalProvenance.safeParse(accreditation.evidence);
  if (!parsed.success || accreditation.guardianSha256 !== hash(JSON.stringify(accreditation.evidence))) return false;
  const proof = parsed.data;
  const attemptRef = capture.lifecycle.attemptRef;
  return proof.captureKey === capture.key && proof.attemptRef === attemptRef &&
    z.object({ attemptRef: z.literal(attemptRef) }).safeParse(raw).success &&
    proof.captureSha256 === hash(JSON.stringify(capture)) &&
    same(input, accreditation.exportedInput) &&
    proof.exportedInputSha256 === hash(JSON.stringify(accreditation.exportedInput)) &&
    proof.inputSha256 === record.inputSha256 && proof.instrumentSha256 === record.instrumentSha256 &&
    proof.originalSha256 === hash(JSON.stringify(raw));
}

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

type Projection = z.infer<typeof documentProjection>;
const adminShape = {
  shell: { condition: "shell-upsert", set: [], unset: [], setOnInsert: ["_id", "conversationId", "hotelId", "updatedAt", "updatedBy"] },
  acquire: { condition: "guard-absent", set: ["conversationWriterGuard", "updatedAt", "updatedBy"], unset: [], setOnInsert: [] },
  release: { condition: "guard-matches", set: ["updatedAt", "updatedBy"], unset: ["conversationWriterGuard"], setOnInsert: [] },
} as const;

function inspectLifecycle(capture: ReturnType<typeof parseCapture>, raw: unknown,
  chain: ReturnType<typeof inspectDecision> | undefined, guardianSha256?: string,
) {
  const cycle = capture.lifecycle!;
  const events = cycle.administrative;
  const requests = events.filter(event => event.kind === "request");
  const inspections = events.filter(event => event.kind === "inspection");
  const results = events.filter(event => event.kind === "ownership-result");
  const operations = requests.map(request => {
    const related = events.filter(event => "adminOperationId" in event && event.adminOperationId === request.adminOperationId);
    const receipts = related.filter(event => event.kind === "receipt");
    const reads = related.filter(event => event.kind === "inspection");
    const returns = related.filter(event => event.kind === "ownership-result");
    const [receipt] = receipts;
    const [read] = reads;
    const [result] = returns;
    const expected = adminShape[request.phase];
    const shapeValid = request.pathsComplete && request.condition === expected.condition &&
      same([...request.set].sort(), expected.set) && same([...request.unset].sort(), expected.unset) &&
      same([...request.setOnInsert].sort(), expected.setOnInsert);
    const orderValid = receipts.length === 1 && reads.length === 1 && returns.length === 1 &&
      read.stage === (request.phase === "shell" ? "shell" : request.phase === "acquire" ? "after-acquire" : "after-release") &&
      result.phase === request.phase && events.indexOf(request) < events.indexOf(receipt) &&
      events.indexOf(receipt) < events.indexOf(read) && events.indexOf(read) < events.indexOf(result) &&
      time(request.requestedUpdatedAt) <= time(request.at);
    const outcome = receipt?.receipt === "present" && receipt.acknowledged !== false
      ? classifyUpdateOneCounts(receipt.result) : "uncertain";
    return { request, receipt, read, result, shapeValid, orderValid,
      outcome: shapeValid && orderValid && outcome === receipt?.result.outcome ? outcome : "uncertain" as const };
  });
  const parsed = lifecyclePair.safeParse(raw);
  const pair = parsed.success ? parsed.data : undefined;
  const identity = pair && pair.captureKey === capture.key && pair.attemptRef === cycle.attemptRef &&
    pair.sourceRef === capture.sourceRef && sameTurn(pair.turn, capture.turn) &&
    [pair.before, pair.after].every(read => read.attemptRef === cycle.attemptRef &&
      read.sourceRef === capture.sourceRef && sameTurn(read.turn, capture.turn)) &&
    pair.before.id !== pair.after.id &&
    time(pair.window.startedAt) <= time(pair.before.at) && time(pair.before.at) < time(capture.recordedAt) &&
    time(cycle.finishedAt) < time(pair.after.at) && time(pair.after.at) <= time(pair.window.finishedAt) &&
    [pair.before, pair.after].every(read => !read.state.updatedAt || time(read.state.updatedAt) <= time(read.at)) &&
    !contradictsAnchoredProjection(pair.before.state, pair.after.state) &&
    !contradictsAnchoredProjection(pair.after.state, pair.before.state);
  const admitted = identity ? pair : undefined;
  const proof = admitted?.accreditation;
  const provenanceVerified = !!(proof && cycle.writer &&
    guardianSha256 === hash(JSON.stringify(raw)) && proof.captureSha256 === hash(JSON.stringify(capture)) &&
    proof.instanceRef === cycle.writer.instanceRef && proof.buildRef === cycle.writer.buildRef &&
    hash(admitted.executableRevision) === proof.buildRef &&
    proof.beforeArtifactSha256 === admitted.before.artifactSha256 && proof.afterArtifactSha256 === admitted.after.artifactSha256 &&
    proof.reviewRef === admitted.window.provenanceRef && proof.writersEvidenceRef !== proof.endpointsEvidenceRef);
  const competing = admitted?.window.isolation === "competing_writer" || inspections.some(event => event.guard === "other") ||
    !!capture.lateral?.priorUnprojectedWrite ||
    capture.events.some(event => event.event === "state-request" && event.id !== chain?.request?.id);
  const isolation = competing ? "competing_writer" as const
    : provenanceVerified && admitted?.window.isolation === "exclusive" ? "exclusive" as const : "unverified" as const;
  const fields = admitted ? Object.fromEntries(([...protectedFields, "lastCategory"] as const).map(field => {
    const left = admitted.before.state.fields[field];
    const right = admitted.after.state.fields[field];
    const status = admitted.before.state.document !== "present" || admitted.after.state.document !== "present" ||
      !left || !right || left.status === "unknown" || right.status === "unknown" ? "unknown"
      : left.status === "absent" && right.status === "absent" ? "absent" : sameKnownObservation(left, right) ? "conserved" : "changed";
    return [field, status];
  })) : undefined;
  const report = { version: lifecycleVersion, outcome: cycle.outcome, attemptRef: cycle.attemptRef,
    observations: admitted ? "observed" : raw === undefined ? "pending" : "rejected",
    isolation, provenanceVerified, operations, inspections, ownershipResults: results, fields,
  };
  const [shell, acquire, release] = operations;
  const beforeAcquire = inspections.filter(event => event.stage === "before-acquire");
  const assertions = inspections.filter(event => event.stage === "assert");
  const assertResults = results.filter(event => event.phase === "assert");
  const enter = events.find(event => event.kind === "handler-enter");
  const exit = events.find(event => event.kind === "handler-exit");
  const anchor = capture.lateral?.anchor;
  const order = [shell?.result, beforeAcquire[0], acquire?.request, acquire?.result,
    assertions[0], assertResults[0], enter, exit, release?.request, release?.result].map(event => event ? events.indexOf(event) : -1);
  const shellState = shell?.read?.document;
  const released = release?.read?.document;
  const unchanged = (left: Projection, right: Projection) =>
    same({ ...left, updatedAt: undefined }, { ...right, updatedAt: undefined });
  const timestamps = [shellState?.updatedAt, acquire?.request.requestedUpdatedAt, chain?.updatedAt, release?.request.requestedUpdatedAt];
  const intermediate = anchor && chain?.write?.category && chain.updatedAt ? {
    ...anchor, updatedAt: chain.updatedAt, category: chain.write.category,
    fields: { ...anchor.fields, lastCategory: { status: "known" as const, type: "string" as const,
      digest: hash(JSON.stringify(chain.write.category)) } },
  } : undefined;
  const shellLinked = admitted && shellState && (shell?.outcome === "inserted"
    ? admitted.before.state.document === "absent" && shellState.updatedAt === shell.request.requestedUpdatedAt &&
      [...protectedFields, "lastCategory"].every(field => shellState.fields[field as keyof Projection["fields"]]?.status === "absent")
    : shell?.outcome === "matched_without_modification" && same(admitted.before.state, shellState));
  const guardContinuity = !!(shellState?.document === "present" && shell.read.guard === "absent" && shell.result?.status === "ready" &&
    operations.length === 3 && inspections.length === 5 && results.length === 4 &&
    order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])) &&
    beforeAcquire[0].guard === "absent" && same(beforeAcquire[0].document, shellState) &&
    acquire.request.phase === "acquire" && acquire.outcome === "modified" && acquire.result.status === "acquired" &&
    acquire.result.idempotent === false && acquire.read.guard === "expected" && anchor?.document === "present" &&
    anchor.updatedAt === acquire.request.requestedUpdatedAt &&
    unchanged(shellState, anchor) && same(acquire.read.document, anchor) && same(assertions[0].document, anchor) &&
    assertions[0].guard === "expected" && assertResults[0].status === "owned" &&
    cycle.outcome === "executed" && !capture.truncated && !capture.lateral?.priorUnprojectedWrite &&
    chain?.status === "linked" && chain.writeOutcome === "modified" && chain.write?.unset.length === 0 &&
    same([...chain.write.set].sort(), [...auditFields, "lastCategory"].sort()) &&
    capture.events.filter(event => event.event === "state-request").length === 1 &&
    capture.lateral && time(capture.lateral.finishedAt) <= time(exit!.at) &&
    time(enter!.at) <= time(chain.updatedAt!) && time(chain.updatedAt!) <= time(capture.lateral.finishedAt) &&
    release.read &&
    timestamps.every((stamp, i) => stamp && (i === 0 || time(stamp) > time(timestamps[i - 1]!)) &&
      time(stamp) <= time([shell.read.at, acquire.read.at, exit!.at, release.read.at][i])) &&
    release.request.phase === "release" && release.outcome === "modified" && release.result.status === "released" &&
    release.read.guard === "absent" && released && intermediate && released.updatedAt === release.request.requestedUpdatedAt &&
    unchanged(intermediate, released));
  const continuity = guardContinuity && !!shellLinked && same(released, admitted?.after.state);
  const effect = continuity && isolation === "exclusive";
  return { ...report, guardContinuity: guardContinuity ? "verified" : "unestablished", continuity: continuity ? "verified" : "unestablished", effect,
    intermediate: guardContinuity ? {
      status: "derived", state: intermediate, requestId: chain?.request?.id,
      receiptId: chain?.receipt?.id, releaseObservationId: release.read.id,
    } : { status: "unknown" },
    endpoints: admitted ? { before: admitted.before.id, after: admitted.after.id } : undefined,
  };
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

export function evaluateCapture(
  capture: ReturnType<typeof parseCapture>, generationRecord?: unknown, persistedObservations?: unknown,
  guardianSha256?: string, originalAccreditation?: OriginalAccreditation,
) {
  const { events, turn, key } = capture;
  const input = admissibleSinInput(capture);
  const attempt = capture.lifecycle;
  const record = generation.safeParse(generationRecord);
  const validation = input && record.success && record.data.caseId === key &&
      record.data.inputSha256 === hash(JSON.stringify([input.message, input.allowedContext])) &&
      originalHasProvenance(capture, input, generationRecord, record.data, originalAccreditation)
    ? validateSinV2(record.data.output) : undefined;
  const original: Envelope["original"] = input && record.success && validation?.valid && validation.output.message === input.message
    ? { status: "available", payload: validation.output, digest: digestSinV2(validation.output),
        sourceRef: `${key}${attempt ? `.${attempt.attemptRef}` : ""}.original.json#${record.data.instrumentSha256}` }
    : { status: "unavailable", reason: attempt ? "No correlated SIN V2 original with independent provenance" : "No correlated validated SIN V2 original" };
  const chain = capture.lateral ? inspectDecision(capture) : undefined;
  const snapshots = chain && !attempt ? inspectPersistedPair(capture, persistedObservations, chain) : undefined;
  const cycle = attempt ? inspectLifecycle(capture, persistedObservations, chain, guardianSha256) : undefined;
  const decisions = events.filter(event => event.event === "decision" && (event.fields.purpose || event === chain?.decision));
  const evaluations = events.flatMap((request, requestIndex) => {
    if (request.event !== "state-request" || request.operationId !== request.id) return [];
    const transverse = request.point === writePoint;
    const projection = transverse ? writeRequestFields.safeParse(request.fields) : undefined;
    if (transverse ? !projection?.success : !request.fields.patch) return [];
    const lateralRequest = isTaggedWrite(request.fields);
    if (attempt && (attempt.outcome !== "executed" || !lateralRequest)) return [];
    if (lateralRequest && (chain?.status !== "linked" || request !== chain.request)) return [];
    const pair = lateralRequest && snapshots?.status === "observed" && snapshots.effect ? snapshots.pair : undefined;
    const derived = cycle?.effect && cycle.intermediate.status === "derived" ? cycle.intermediate.state : undefined;
    const derivedRef = derived && cycle
      ? `${cycle.intermediate.receiptId}:${cycle.intermediate.releaseObservationId}` : undefined;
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
    const applied = attempt ? cycle?.effect === true : writeOutcome === "inserted" ||
      (writeOutcome === "modified" && (transverse || (result?.fields.modifiedCount ?? 0) > 0));
    const endpoints = pair ? { before: pair.before.id, after: pair.after.id } : cycle?.effect ? cycle.endpoints : undefined;
    const observedFields = snapshots?.fields ?? cycle?.fields;
    const conservation = endpoints && protectedFields.every(field =>
      observedFields?.[field] === "conserved" || observedFields?.[field] === "absent")
      ? [{ id: `${request.id}.conservation`, objectRef: turn.conversationId, condition: "conserved",
          beforeObservation: endpoints.before, afterObservation: endpoints.after }]
      : [];
    const transition: Candidate = {
      version: VERSION, turn, object: { hotelId: turn.hotelId, conversationId: turn.conversationId, kind: "conversation_state" },
      candidateId: `${request.id}${attempt ? `.${attempt.attemptRef}` : ""}.candidate`,
      effectId: `${request.id}${attempt ? `.${attempt.attemptRef}` : ""}.effect`,
      originalDigest: original.status === "available" ? original.digest : null,
      before: pair ? persistedFacets(pair.before.state) :
        cycle?.effect && capture.lateral ? persistedFacets(capture.lateral.anchor) : stateFacetsFrom(transverse ? {} : capture.before),
      requested, after: pair ? persistedFacets(pair.after.state) : derived ? persistedFacets(derived) : stateFacetsFrom({}),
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
      if (previous.status !== "unknown") add("before", facet, pair?.before.id ?? (attempt ? `${key}.${attempt.attemptRef}.capture.json#lateral.anchor` : `${key}.before`), previous, !!pair);
      const after = candidate.after[facet];
      if (after.status !== "unknown") {
        if (pair) add("after", facet, pair.after.id, after, true);
        else if (derivedRef) add("after", facet, derivedRef, after);
      }
      if (change) add("requested", facet, request.id, change);
    }
    for (const condition of conservation) {
      add("conservation", "conservation", `${condition.beforeObservation}:${condition.afterObservation}`, condition, true);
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
    ...(cycle ? { lifecycle: cycle } : {}),
    decisionIds: decisions.map(event => event.id), originalStatus: original.status, operationalAuthorization: false, evaluations };
}

// Guardian binds this independent review package separately from the planner trace.
const reviewPackage = z.strictObject({
  authority: z.literal("repo_guardian"), captureKey: hex, attemptRef: attemptRefSchema,
  turn: turnKey, object: candidateSchema.shape.object,
  rule: decisionFields.shape.rule, ruleVersion: decisionFields.shape.version,
  decisionId: z.string(), captureSha256: hex, originalDigest: z.string().min(1),
  contextRef: token, contextSha256: hex, contextStateSha256: hex, inputSha256: hex,
  subject: z.enum(["lateral_admission", "proposed_conservation", "answer_content"]),
  reviews: z.array(z.strictObject({
    reviewRef: token, source: z.literal("independent_review"), reviewerRef: token,
    unitIds: z.array(z.string().min(1)).min(1), conclusion: z.enum(["supported", "contradicted", "disputed"]),
    reasonRef: token, dependenciesReviewed: z.literal(true), reservationDataReviewed: z.literal(true),
    ambiguityReviewed: z.literal(true), createContinuityReviewed: z.literal(true),
  })).min(1),
  hotelSource: z.strictObject({ source: z.literal("admitted_hotel_record"), ref: token, digest: hex, replyId: z.string() }).optional(),
});

type ReviewAdmission = { evidence: unknown; guardianSha256: string };
type Report = ReturnType<typeof evaluateCapture>;
type Capture = ReturnType<typeof parseCapture>;
type Readings = z.infer<typeof lifecyclePair>;

function reviewSemantics(capture: Capture, report: Report, raw: unknown, readings?: Readings, proof?: ReviewAdmission) {
  const lateral = report.lateral;
  const originalDigest = lateral?.fingerprints.original;
  const pending = (reason: string) => ({ status: "pending" as const, reason });
  if (!capture.lifecycle || report.originalStatus !== "available" || !originalDigest) return pending("own_original_required");
  if (!proof) return pending("independent_review_required");
  const parsed = reviewPackage.safeParse(proof.evidence);
  if (!parsed.success || hash(JSON.stringify(proof.evidence)) !== proof.guardianSha256) return pending("review_not_admitted");
  const review = parsed.data;
  const decision = lateral.plan;
  const plan = decisionFields.safeParse(decision?.fields);
  if (!decision || !plan.success || !Object.values(plan.data.conditions).every(Boolean) || plan.data.kind !== "informational_lateral" || capture.truncated ||
      report.decisionIds.length !== 1 || review.captureKey !== capture.key ||
      review.attemptRef !== capture.lifecycle.attemptRef || !sameTurn(review.turn, capture.turn) ||
      review.object.hotelId !== capture.turn.hotelId || review.object.conversationId !== capture.turn.conversationId ||
      review.captureSha256 !== lateral.fingerprints.capture || review.originalDigest !== originalDigest ||
      review.decisionId !== decision.id || review.rule !== plan.data.rule || review.ruleVersion !== plan.data.version) {
    return pending("review_scope_mismatch");
  }
  // Only the independently recorded pre-turn state can ground Create continuity.
  const prior = readings?.before;
  const record = generation.parse(raw);
  if (!prior || prior.state.document !== "present" || prior.id !== review.contextRef ||
      prior.artifactSha256 !== review.contextSha256 || hash(JSON.stringify(prior.state)) !== review.contextStateSha256 ||
      prior.state.rda.activeFlow !== "reservation" ||
      prior.state.rda.desiredAction !== "create" || prior.state.rda.focus?.action !== "create" ||
      prior.state.rda.focus.domain !== "reservation" || review.inputSha256 !== record.inputSha256) {
    return pending("prior_context_unestablished");
  }
  // A pinned review authenticates the reviewer's claim only. This offline contract
  // has no independent admission for a hotel record or its lineage.
  if (review.subject === "answer_content") return pending("hotel_source_required");
  const sin = validateSinV2(record.output).output;
  if (!sin?.units.length) return pending("units_unavailable");
  // A subset could omit a conflicting instruction or a dependency of another unit.
  const ids = sin.units.map(unit => unit.id).sort();
  const refs = new Set(review.reviews.map(item => item.reviewRef));
  if (refs.size !== review.reviews.length) return pending("duplicate_review_ref");
  const reserved = new Set([prior.id, decision.id, plan.data.author, plan.data.rule, capture.key,
    readings?.window.provenanceRef, readings?.after.id, review.hotelSource?.ref, ...capture.events.map(event => event.id)]);
  for (const item of review.reviews) {
    if ([item.reviewRef, item.reasonRef, item.reviewerRef].some(ref => reserved.has(ref)) ||
        refs.has(item.reasonRef) || refs.has(item.reviewerRef) || item.reviewerRef === item.reasonRef ||
        !same([...item.unitIds].sort(), ids)) return pending("circular_or_unbound_review");
  }
  const conclusions = new Set(review.reviews.map(item => item.conclusion));
  const ambiguous = sin.status !== "complete" || !!sin.globalUncertainty?.length ||
    sin.units.some(unit => unit.status !== "interpreted" || unit.uncertainty.length || unit.referent.resolution === "ambiguous");
  const disputed = ambiguous || conclusions.size > 1 || conclusions.has("disputed");
  return {
    subject: review.subject, status: disputed ? "disputed" : review.reviews[0].conclusion,
    reason: ambiguous ? "ambiguous_original" : disputed ? "contested_review" : "independent_review",
    decisionId: decision.id, ruleVersion: review.ruleVersion, contextRef: prior.id, contextSha256: prior.artifactSha256,
    reviewSha256: proof.guardianSha256, unitIds: ids,
    inputSha256: review.inputSha256, contextStateSha256: review.contextStateSha256,
    reviews: review.reviews.map(({ reviewRef, reviewerRef, reasonRef, conclusion }) =>
      ({ reviewRef, reviewerRef, reasonRef, conclusion })),
  };
}

// In custody, reject inconsistent document bindings even without a causal attestation.
// Matching these references never establishes the scope of the writer inventory.
function conflictsWithInventory(capture: Capture, readings: Readings) {
  const proof = readings.accreditation;
  if (!proof) return false;
  const writer = capture.lifecycle?.writer;
  return !writer || proof.captureSha256 !== hash(JSON.stringify(capture)) ||
    proof.instanceRef !== writer.instanceRef || proof.buildRef !== writer.buildRef ||
    proof.buildRef !== hash(readings.executableRevision) ||
    proof.beforeArtifactSha256 !== readings.before.artifactSha256 ||
    proof.afterArtifactSha256 !== readings.after.artifactSha256 ||
    proof.reviewRef !== readings.window.provenanceRef || proof.writersEvidenceRef === proof.endpointsEvidenceRef;
}

// This projection consumes the completed audit. Its observations never enter RDA evidence.
export function developerObservation(
  ...args: [...Parameters<typeof evaluateCapture>, review?: ReviewAdmission]
) {
  const [capture, raw, observed, guardianSha256, accreditation, review] = args;
  const report = evaluateCapture(capture, raw, observed, guardianSha256, accreditation);
  const { lateral, lifecycle } = report;
  const parsed = lifecycle?.observations === "observed" ? lifecyclePair.parse(observed) : undefined;
  const pair = parsed ?? lateral?.snapshots?.pair;
  const plan = decisionFields.safeParse(lateral?.plan?.fields).data;
  const outcome = outcomeFields.safeParse(lateral?.outcome?.fields).data;
  const linked = lateral?.status === "linked";
  const contradictoryProvenance = !!parsed?.accreditation &&
    (guardianSha256 === undefined ? conflictsWithInventory(capture, parsed) : !lifecycle?.provenanceVerified);
  const semantic = reviewSemantics(capture, report, raw, contradictoryProvenance ? undefined : parsed, review);
  const endpoints = pair && {
    before: { id: pair.before.id, at: pair.before.at, artifactSha256: pair.before.artifactSha256 },
    after: { id: pair.after.id, at: pair.after.at, artifactSha256: pair.after.artifactSha256 },
  };
  const allConditions = plan && Object.values(plan.conditions).every(Boolean);
  const ruleVerified = linked && allConditions && plan.categoryPatchEligible && plan.kind === "informational_lateral" &&
    plan.kb === "query" && plan.onKbMiss === "failsafe" && !!plan.missingField &&
    (outcome?.outcome === "kb" && outcome.kb === "accepted" ||
      outcome?.outcome === "failsafe" && ["unsafe", "rejected", "error", "empty"].includes(outcome.kb));
  const evaluations = report.evaluations.map(({ requestId, candidateDigest, candidate, audit }) => ({
    requestId, candidateDigest, candidate, application: candidate.application, ...audit,
  }));
  return {
    version: "sin-rda-developer-observation-v1" as const,
    captureKey: capture.key, attemptRef: lifecycle?.attemptRef, turn: report.turn,
    object: { hotelId: report.turn.hotelId, conversationId: report.turn.conversationId, kind: "conversation_state" },
    evaluatorRevision: { instrument, transition: VERSION, projection: 1 },
    executableRevision: pair?.executableRevision,
    fingerprints: {
      capture: lateral?.fingerprints.capture ?? hash(JSON.stringify(capture)),
      observations: lateral?.fingerprints.observations ?? (observed === undefined ? undefined : hash(JSON.stringify(observed))),
      original: lateral?.fingerprints.original, report: hash(JSON.stringify(report)),
    },
    observationsRef: pair?.window.provenanceRef,
    contradictoryProvenance,
    semantic: {
      original: lifecycle && report.originalStatus === "available" ? "accredited" : "pending",
      originalStatus: report.originalStatus, originalDigest: lifecycle ? lateral?.fingerprints.original : undefined,
      ...semantic,
    },
    execution: {
      decisionId: lateral?.plan?.id, linkage: lateral?.status ?? "unknown", kind: plan?.kind ?? "unknown",
      ruleConformance: ruleVerified ? "verified" : "unknown", plan,
      coverage: report.coverage, category: linked ? lateral.update?.category : undefined,
      outcomeId: lateral?.outcome?.id, outcome: outcome?.outcome, kb: outcome?.kb, patchResult: outcome?.patchResult,
      requestId: lateral?.requestId, operationId: lateral?.operationId, receiptId: lateral?.receiptId,
      writeOutcome: lateral?.writeOutcome ?? "unknown", update: lateral?.update,
      protectedRequest: lateral?.protectedRequest,
      operations: lifecycle?.operations.map(({ request, receipt, read, result, outcome }) => ({
        phase: request.phase, requestId: request.id, receiptId: receipt?.id, readId: read?.id, resultId: result?.id, outcome,
      })),
      replies: capture.events.filter(event => event.event === "reply").map(({ id, point, fields }) => ({
        id, point, outgoingMessageId: hex.safeParse(fields.outgoingMessageId).data,
        persistence: token.safeParse(fields.persistence).data ?? "unknown", emission: token.safeParse(fields.emission).data ?? "unknown",
      })),
    },
    conservation: {
      observations: lifecycle?.observations ?? lateral?.snapshots?.status ?? "pending",
      endpoints: lifecycle?.endpoints, readings: endpoints, fields: lifecycle?.fields ?? lateral?.snapshots?.fields,
      anchor: capture.lateral && { ref: "capture.lateral.anchor", at: capture.lateral.anchor.updatedAt,
        document: capture.lateral.anchor.document, fields: capture.lateral.anchor.fields },
      guardContinuity: lifecycle?.guardContinuity, continuity: lifecycle?.continuity,
      inspections: lifecycle?.inspections.map(({ id, stage, guard, at }) => ({ id, stage, guard, at })),
      intermediate: lifecycle?.intermediate.status, derivation: lifecycle?.intermediate,
    },
    formal: {
      isolation: lifecycle?.isolation, provenanceVerified: lifecycle?.provenanceVerified,
      effect: lifecycle?.effect ?? lateral?.snapshots?.effect ?? false, evaluations,
    },
    operationalAuthorization: false as const,
  };
}
