// Path: scripts/semantic-normalization-spike/sin-rda/process.ts
import { z } from "zod";
import { captureVersion, instrument, hash, sinInstrumentSha256 } from "../../../lib/experimental/sinRda/capture";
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
const eventSchema = z.object({
  id: z.string(),
  event: z.enum(["decision", "state-request", "state-result", "domain-request", "domain-result", "reply"]),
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
  turn: z.strictObject({ hotelId: hex, conversationId: hex, turnId: hex }),
  sourceRef: hex.optional(),
  historyStatus: z.enum(["available", "unavailable"]),
  input: z.strictObject({ caseId: hex, message: z.string().min(1).max(1600), allowedContext: z.string().max(12000) }).nullable(),
  inputTruncated: z.boolean(),
  before: state,
  events: z.array(eventSchema).max(48),
  coverage: z.enum(["focal_decision_observed", "partial"]),
  truncated: z.boolean(),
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

export function evaluateCapture(capture: ReturnType<typeof parseCapture>, generationRecord?: unknown) {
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
  const decisions = events.filter(event => event.event === "decision" && event.fields.purpose);
  const evaluations = events.flatMap(request => {
    if (request.event !== "state-request" || request.operationId !== request.id || !request.fields.patch) return [];
    const phase = request.point === "persistAvailabilityInquiry" ? "inquiry"
      : ["persistCreateDraft", "persistCreateDraftSnapshot", "initializeCreateDraftIfLatest"].includes(request.point)
        ? "preparation" : undefined;
    if (!phase) return [];
    const facets = stateFacetsFrom(request.fields.patch, true);
    const requested: Candidate["requested"] = Object.fromEntries(
      stateFacets.filter(facet => facets[facet].status !== "unknown").map(facet => [facet, facets[facet]]),
    );
    if (Object.keys(requested).length === 0) return [];
    const returns = events.filter(event => event.event === "state-result" && event.point === request.point &&
      event.operationId === request.id && events.indexOf(event) > events.indexOf(request));
    const result = returns.length === 1 ? returns[0] : undefined;
    const applied = result?.fields.outcome === "inserted" ||
      (result?.fields.outcome === "modified" && (result.fields.modifiedCount ?? 0) > 0);
    const candidate: Candidate = {
      version: VERSION, turn, object: { hotelId: turn.hotelId, conversationId: turn.conversationId, kind: "conversation_state" },
      candidateId: `${request.id}.candidate`, effectId: `${request.id}.effect`,
      originalDigest: original.status === "available" ? original.digest : null,
      before: stateFacetsFrom(capture.before), requested, after: stateFacetsFrom({}),
      operationalTarget: unknown, application: applied ? "applied" : "unknown",
      phase, conserved: [], grounds: [],
      uncertainties: [{ facet: "causalPredicate", detail: "Independent semantic evidence pending" }],
    };
    const candidateDigest = digestCandidate(candidate);
    const evidence: Evidence[] = [];
    const add = (stage: "before" | "requested" | "application" | "phase", facet: Evidence["scope"]["facet"],
      ref: string, value: Extract<Evidence, { kind: "transition" }>["value"]) => {
      evidence.push({
        kind: "transition", id: `${ref}.${facet}`, stage, value,
        source: { kind: "record", ref, version: captureVersion },
        scope: { turn, object: candidate.object, facet, candidateId: candidate.candidateId,
          effectId: candidate.effectId, originalDigest: candidate.originalDigest, candidateDigest },
      });
    };
    for (const facet of stateFacets) {
      const previous = candidate.before[facet];
      const change = requested[facet];
      if (previous.status !== "unknown") add("before", facet, `${key}.before`, previous);
      if (change) add("requested", facet, request.id, change);
    }
    add("phase", "phase", request.id, phase);
    if (applied && result) add("application", "application", result.id, "applied");
    const audit = evaluateTransition({ candidate, candidateDigest, original }, { reviewRef: key, evidence });
    return { requestId: request.id, resultId: result?.id, writeOutcome: result?.fields.outcome ?? "unknown",
      candidate, candidateDigest, evidence, audit };
  });
  return { turn, key, historyStatus: capture.historyStatus,
    coverage: capture.historyStatus === "available" && decisions.length && !capture.truncated
      ? "focal_decision_observed" : "partial",
    decisionIds: decisions.map(event => event.id), originalStatus: original.status, operationalAuthorization: false, evaluations };
}
