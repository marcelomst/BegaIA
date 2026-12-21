// Path: scripts/semantic-normalization-spike/sin-rda/rules/conversational-transition/evaluate.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SinV2Output } from "../../../sin-v2/contract";
import { digestSinV2 } from "../evaluate";
import { VERSION, stateFacets, type Candidate, type Envelope, type Evidence } from "./contract";
import { digestCandidate, evaluateTransition } from "./evaluate";

const known = <T>(value: T) => ({ status: "known" as const, value });
const absent = { status: "absent" } as const;
const unknown = { status: "unknown" } as const;
const noResult: Candidate["after"] = {
  activeReservationContext: unknown, activeReservationRef: unknown, conversationFocus: unknown,
  activeFlow: unknown, desiredAction: unknown,
};
const confirmed = known({ kind: "reservation", status: "confirmed" });
const collecting = known({ kind: "draft", status: "collecting" });
const createFocus = known({ domain: "reservation", action: "create", reservationRef: absent });

function sin(predicate: string, act: "ask" | "instruct", message = predicate): SinV2Output {
  const output: SinV2Output = {
    schema: "sin-v2-experimental",
    message,
    status: "complete",
    units: [{
      id: "u1", status: "interpreted", act, predicate, polarity: act === "instruct" ? "negative" : "neutral",
      referent: { surface: null, resolution: "absent" }, relations: [], dependencies: [],
      evidence: [{ field: "predicate", span: predicate },
        ...(act === "instruct" ? [{ field: "polarity" as const, span: "No" }] : [])], uncertainty: [],
    }],
  };
  return output;
}

type Transition = Extract<Evidence, { kind: "transition" }>;
type Semantic = Extract<Evidence, { kind: "semantic" }>;
function fixture(candidate: Candidate, original: Envelope["original"], authentic = false) {
  const envelope = { candidate, candidateDigest: digestCandidate(candidate), original };
  const evidence: unknown[] = [];
  const scope = (facet: Evidence["scope"]["facet"]): Evidence["scope"] => ({
    turn: { ...candidate.turn }, object: { ...candidate.object }, candidateId: candidate.candidateId,
    effectId: candidate.effectId, originalDigest: candidate.originalDigest,
    candidateDigest: envelope.candidateDigest, facet,
  });
  const capture = "lab-c05/T2-extension-inquiry.log";
  const transition = (
    stage: Transition["stage"], facet: Evidence["scope"]["facet"], value: Transition["value"], key = facet,
  ): Transition => ({
    id: `${stage}:${key}`, scope: scope(facet), kind: "transition", stage, value,
    source: authentic ? {
      kind: stage === "before" || stage === "after" || stage === "conservation" ? "snapshot" : "record",
      ref: `${capture}#${{ before: "S1", requested: "BP-CS2", after: "S2",
        phase: "BP-CS2", application: "BP-CS3", conservation: "S2" }[stage]}`,
      version: "T2",
    } : { kind: "controlled_fixture", ref: `fixture:${stage}`, version: "1" },
  });
  for (const name of stateFacets) {
    evidence.push(transition("before", name, candidate.before[name]));
    const requested = candidate.requested[name];
    if (requested !== undefined) evidence.push(transition("requested", name, requested));
    if (candidate.application === "applied") evidence.push(transition("after", name, candidate.after[name]));
  }
  evidence.push(transition("phase", "phase", candidate.phase));
  if (candidate.application === "applied") evidence.push(transition("application", "application", "applied"));
  for (const condition of candidate.conserved) {
    evidence.push({ ...transition("conservation", "conservation", condition), id: condition.id });
  }

  const semantic = (facet: Evidence["scope"]["facet"], fact: Semantic["fact"]): Semantic => ({
    id: `semantic:${fact.kind}`, kind: "semantic", scope: scope(facet), fact,
    unitRef: { unitId: "u1", originalDigest: candidate.originalDigest ?? "" },
    source: { kind: "controlled_fixture", ref: "fixture:interpretation", version: "1", contextRef: "fixture:S1" },
  });
  return { envelope, evidence, semantic, transition,
    evaluate: () => evaluateTransition(envelope, { reviewRef: "fixture:admission-review", evidence }) };
}

function synthetic(which: "inquiry" | "excluded" | "ambiguous" | "new", applied = false) {
  const payload = which === "inquiry" ? sin("¿Qué opciones tengo para alargar esta reserva?", "ask")
    : which === "excluded" ? sin("No inicies una nueva", "instruct", "Solo consulto por esta reserva. No inicies una nueva")
    : which === "new" ? sin("¿Puedo reservar otra habitación?", "ask") : sin("¿Podría agregar una noche?", "ask");
  if (which === "ambiguous") {
    payload.status = "partial";
    const unit = payload.units[0];
    unit.status = "partial";
    unit.referent = { surface: "una noche", resolution: "ambiguous" };
    unit.evidence.push({ field: "referent", span: "una noche" });
    unit.uncertainty = [{ field: "referent", reason: "Dos reservas plausibles" }];
  }
  const digest = digestSinV2(payload);
  const turn = { hotelId: "hotel", conversationId: "conversation", turnId: "turn" };
  const create = which === "excluded" || which === "new";
  const before = {
    activeReservationContext: confirmed, activeReservationRef: known("R1"), conversationFocus: absent,
    activeFlow: known(null), desiredAction: absent,
  };
  const requested: Candidate["requested"] = create ? {
    activeReservationContext: collecting, conversationFocus: createFocus, activeReservationRef: absent,
    activeFlow: known("reservation"), desiredAction: known("create"),
  } : which === "ambiguous" ? { activeReservationRef: absent } : {
    conversationFocus: known({ domain: "reservation", action: "inquiry", reservationRef: known("R1") }),
  };
  const candidate: Candidate = {
    version: VERSION, turn, object: { kind: "conversation_state", hotelId: turn.hotelId, conversationId: turn.conversationId },
    candidateId: "candidate", effectId: "effect", originalDigest: digest,
    before, requested, after: applied ? { ...before, ...requested } : noResult,
    operationalTarget: unknown, application: applied ? "applied" : "proposed",
    phase: create ? "preparation" : "inquiry", conserved: [],
    grounds: [{ unitRef: { originalDigest: digest, unitId: "u1" }, role: which === "excluded" ? "constraint" : "basis" }],
    uncertainties: which === "excluded" ? [{ facet: "causalPredicate", detail: "unknown" }] : [],
  };
  const example = fixture(candidate, { status: "available", payload, digest, sourceRef: "fixture:original" });
  const facts = {
    inquiry: [example.semantic("conversationFocus", { kind: "existing_reservation_inquiry", reservationRef: "R1" })],
    excluded: [example.semantic("conversationFocus", { kind: "create_excluded" })],
    ambiguous: [example.semantic("activeReservationRef", { kind: "referent_ambiguous", alternatives: ["R1", "R2"] })],
    new: [
      example.semantic("conversationFocus", { kind: "new_reservation_purpose" }),
      example.semantic("activeReservationRef", { kind: "context_displacement_allowed", reservationRef: "R1" }),
    ],
  };
  example.evidence.push(...facts[which]);
  return example;
}

test("CT-01: consulta sobre la misma reserva, con cambio de foco", () => {
  const result = synthetic("inquiry").evaluate();
  assert.equal(result.verdict, "consistent");
  assert.equal(result.scope, "proposal");
  assert.equal(result.operationalAuthorization, false);
  assert.ok(result.obligations.every(({ status }) => status === "satisfied"));
});

test("CT-02: Create contradice una restricción aunque se desconozca la causa", () => {
  const result = synthetic("excluded", true).evaluate();
  assert.equal(result.verdict, "incompatible");
  assert.deepEqual(result.uncertainties, [{ facet: "causalPredicate", detail: "unknown" }]);
  const applied = result.obligations.find(({ obligation, status, scope }) =>
    obligation === "P" && status === "violated" && scope === "applied");
  assert.equal(applied?.facet, "conversationFocus");
  assert.ok(applied?.evidence.includes("after:conversationFocus"));
  assert.ok(applied?.evidence.includes("semantic:create_excluded"));
  assert.ok(!applied?.evidence.includes("after:activeReservationRef"));
});

test("CT-03: dos referentes plausibles y pérdida del vínculo, sin exclusión acreditada", () => {
  const result = synthetic("ambiguous").evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some(({ facet, obligation, status, evidence }) =>
    facet === "activeReservationRef" && obligation === "P" && status === "pending" &&
      evidence.includes("semantic:referent_ambiguous")));
});

test("CT-04: C05 acredita la aplicación con BP-CS2/BP-CS3 y S1/S2 sin atribuirle un SIN", () => {
  const turn = { hotelId: "hotel999", conversationId: "conv-25f20d6f-bfce-4ed2-987c-bb6a18441684", turnId: "LAB-C05/T2" };
  const before = { activeReservationContext: confirmed, activeReservationRef: known("RES-971F3C"),
    activeFlow: known(null), conversationFocus: absent, desiredAction: absent };
  const requested = { activeReservationContext: collecting, conversationFocus: createFocus,
    activeFlow: known("reservation"), desiredAction: known("create") };
  const candidate: Candidate = {
    version: VERSION, turn, object: { kind: "conversation_state", hotelId: turn.hotelId, conversationId: turn.conversationId },
    candidateId: "c05", effectId: "c05-context-write", originalDigest: null,
    before, requested, after: { ...requested, activeReservationRef: absent },
    operationalTarget: unknown, application: "applied", phase: "preparation",
    grounds: [],
    conserved: [{
      id: "reservation-preserved", objectRef: "RES-971F3C", condition: "confirmada, con fechas e importe conservados",
      beforeObservation: "LAB-C05/T2/S1:reserva confirmada", afterObservation: "LAB-C05/T2/S2:reserva confirmada",
    }],
    uncertainties: [
      { facet: "causalPredicate", detail: "Predicado y precedencia sin acreditar" },
      { facet: "operationalTarget", detail: "Target sin acreditar" },
      { facet: "availability", detail: "Disponibilidad sin acreditar" },
    ],
  };
  const example = fixture(candidate, {
    status: "unavailable", reason: "Sin SIN propio para «¿Podría quedarme una noche más?»",
  }, true);
  const result = example.evaluate();
  assert.equal(result.scope, "applied");
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.filter(({ obligation }) => obligation === "E")
    .every(({ status }) => status === "satisfied"));
  assert.ok(result.obligations.some(({ reason }) => reason === "own_original_required"));
  assert.equal(candidate.requested.activeReservationRef, undefined);
  assert.deepEqual(candidate.after.activeReservationRef, absent);
  assert.deepEqual(candidate.operationalTarget, unknown);
  assert.deepEqual(candidate.before.activeFlow, known(null));
  assert.ok(result.obligations.some(({ facet, evidence }) =>
    facet === "conservation" && evidence.includes("reservation-preserved")));
});

test("separa propuesta de aplicación y no convierte una discrepancia posterior en contradicción", () => {
  const example = synthetic("inquiry", true);
  assert.equal(example.evaluate().verdict, "consistent");
  const index = example.evidence.findIndex((item) => (item as Evidence).id === "after:conversationFocus");
  example.evidence[index] = example.transition("after", "conversationFocus", absent);
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some(({ obligation, status, scope }) =>
    obligation === "E" && status === "violated" && scope === "applied"));
  assert.ok(result.obligations.some(({ obligation, status, scope }) =>
    obligation === "P" && status === "satisfied" && scope === "proposal"));
});

test("omitir un cambio, declarar ausencia, desconocer un valor y conocer null son distintos", () => {
  const { candidate } = synthetic("inquiry").envelope;
  const values = [undefined, absent, unknown, known(null)];
  const digests = values.map((activeFlow) =>
    digestCandidate({ ...candidate, requested: { ...candidate.requested, activeFlow } }));
  assert.equal(new Set(digests).size, 4);
});

test("un propósito nuevo admite Create con evidencia independiente de desplazamiento", () => {
  const example = synthetic("new");
  assert.equal(example.evaluate().verdict, "consistent");
  example.evidence.pop();
  assert.equal(example.evaluate().verdict, "indeterminate");
});

test("rechaza evidencia de otra conversación, turno, objeto, candidata, efecto, digest, unidad o faceta", () => {
  const changes: ((item: Semantic) => void)[] = [
    (item) => { item.scope.turn.conversationId = "another"; },
    (item) => { item.scope.turn.turnId = "another"; },
    (item) => { item.scope.object.hotelId = "another"; },
    (item) => { item.scope.candidateId = "another"; },
    (item) => { item.scope.effectId = "another"; },
    (item) => { item.scope.originalDigest = "another"; },
    (item) => { item.scope.candidateDigest = "another"; },
    (item) => { item.unitRef.unitId = "another"; },
    (item) => { item.scope.facet = "activeReservationRef"; },
  ];
  for (const change of changes) {
    const example = synthetic("excluded");
    const fact = example.evidence.at(-1) as Semantic;
    change(fact);
    const result = example.evaluate();
    assert.equal(result.verdict, "indeterminate");
    assert.deepEqual(result.rejectedEvidence, [fact.id]);
  }
});

test("una afirmación de compatibilidad, la candidata y sus grounds no acreditan pertinencia", () => {
  const example = synthetic("inquiry");
  const fact = example.evidence.pop() as Semantic;
  example.evidence.push({ ...fact, id: "circular", fact: { kind: "compatible" } },
    { ...fact, source: { ...fact.source, ref: example.envelope.candidate.candidateId } });
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.equal(result.rejectedEvidence.length, 2);
});

test("un propósito de nueva reserva no neutraliza una prohibición aplicable", () => {
  const example = synthetic("excluded");
  const violation = (report: ReturnType<typeof example.evaluate>) =>
    report.obligations.find(({ reason }) => reason === "create_excluded_by_turn");

  const before = example.evaluate();
  assert.equal(before.verdict, "incompatible");
  const restriction = violation(before);
  assert.equal(restriction?.status, "violated");
  assert.equal(restriction.facet, "conversationFocus");
  assert.equal(restriction.scope, "proposal");
  assert.deepEqual(restriction.evidence, [
    "before:activeFlow", "before:conversationFocus", "before:desiredAction",
    "requested:activeFlow", "requested:conversationFocus", "requested:desiredAction",
    "semantic:create_excluded",
  ]);

  const purpose = example.semantic("conversationFocus", { kind: "new_reservation_purpose" });
  example.evidence.push(purpose);
  const after = example.evaluate();
  assert.ok(after.evidenceSources.some(({ id }) => id === purpose.id));
  assert.equal(after.verdict, "incompatible");
  assert.deepEqual(violation(after), restriction);
});

test("una colisión de identidad impide usar la prohibición disputada", () => {
  const example = synthetic("excluded");
  const restriction = example.evidence.at(-1) as Semantic;
  example.evidence.push({ ...restriction, source: { ...restriction.source, ref: "fixture:other-review" } });
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.rejectedEvidence.includes(restriction.id));
  assert.ok(!result.obligations.some(({ reason }) => reason === "create_excluded_by_turn"));
});

test("una disputa en el parche de Create bloquea la inferencia que lo usa", () => {
  const example = synthetic("excluded");
  example.evidence.push({ ...example.transition("requested", "desiredAction", absent), id: "other-patch" });
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some(({ reason, evidence }) =>
    reason === "requested_disputed" && evidence.includes("other-patch")));
});

test("la contradicción acreditada sobre Create sobrevive a una disputa independiente del vínculo", () => {
  const example = synthetic("excluded");
  example.evidence.push({ ...example.transition("requested", "activeReservationRef", known("R2")), id: "other-link" });
  const result = example.evaluate();
  assert.equal(result.verdict, "incompatible");
  assert.ok(result.obligations.some(({ reason, facet }) =>
    reason === "requested_disputed" && facet === "activeReservationRef"));
});

test("una falla de integridad no acredita incompatibilidad", () => {
  const example = synthetic("excluded");
  example.envelope.candidateDigest = "invalid";
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.deepEqual(result.obligations.map(({ obligation, status }) => [obligation, status]), [["I", "violated"]]);
});

test("atribuir intención a una conservación observada no es un hecho admisible", () => {
  const example = synthetic("excluded");
  const fact = example.evidence.pop() as Semantic;
  example.evidence.push({ ...fact, fact: { kind: "intended_preservation", reservationRef: "R1" } });
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.deepEqual(result.rejectedEvidence, ["entry:" + (example.evidence.length - 1)]);
});

test("una restricción de conservar el vínculo cita la faceta de referencia", () => {
  const example = synthetic("ambiguous");
  example.evidence.pop();
  example.evidence.push(example.semantic("activeReservationRef", { kind: "retain_reservation_link", reservationRef: "R1" }));
  const result = example.evaluate();
  assert.equal(result.verdict, "incompatible");
  const finding = result.obligations.find(({ reason }) => reason === "required_link_displaced");
  assert.deepEqual(finding?.evidence, ["before:activeReservationRef", "requested:activeReservationRef",
    "semantic:retain_reservation_link"]);
});

test("una propuesta incompatible sigue acreditada si falta el resultado aplicado", () => {
  const example = synthetic("excluded", true);
  const index = example.evidence.findIndex((item) => (item as Evidence).id === "after:conversationFocus");
  example.evidence.splice(index, 1);
  const result = example.evaluate();
  assert.equal(result.verdict, "incompatible");
  assert.ok(result.obligations.some(({ scope, obligation, status }) =>
    scope === "proposal" && obligation === "P" && status === "violated"));
  assert.ok(result.obligations.filter(({ scope, obligation }) => scope === "applied" && obligation === "P")
    .every(({ status }) => status !== "violated"));
});

test("el digest del original inválido bloquea P y permite acreditar la transición por separado", () => {
  const example = synthetic("excluded");
  const { original } = example.envelope;
  assert.equal(original.status, "available");
  if (original.status !== "available") return;
  original.digest = "wrong";
  const result = example.evaluate();
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some(({ obligation, status }) => obligation === "I" && status === "violated"));
  assert.ok(result.obligations.filter(({ obligation }) => obligation === "E").every(({ status }) => status === "satisfied"));
});

test("el foco consultivo no acredita por sí solo el reemplazo del contexto confirmado", () => {
  const original = synthetic("inquiry").envelope;
  const candidate = {
    ...original.candidate,
    requested: { ...original.candidate.requested, activeReservationContext: collecting, activeReservationRef: known("R1") },
  };
  const example = fixture(candidate, original.original);
  example.evidence.push(example.semantic("conversationFocus", { kind: "existing_reservation_inquiry", reservationRef: "R1" }));
  assert.equal(example.evaluate().verdict, "indeterminate");
});
