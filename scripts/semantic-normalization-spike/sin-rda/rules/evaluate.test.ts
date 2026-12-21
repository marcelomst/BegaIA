// Path: scripts/semantic-normalization-spike/sin-rda/rules/evaluate.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SinV2Output } from "../../sin-v2/contract";
import { validateSinV2 } from "../../sin-v2/validator";
import { adaptSinV2ToRda, aggregateFinalResult } from "../../sin-v2/adapter";
import { evaluateRda } from "../../rda-offline/evaluator";
import type { AuditEnvelopeE1, CandidateEffectE1, EvidenceE1, EvidenceInputE1 } from "./contract";
import { digestCandidateE1, digestSinV2, evaluateA3E1 } from "./evaluate";

type EvidenceFixture = Omit<EvidenceE1, "version" | "originalDigest" | "candidateDigest">;

const query = (): SinV2Output => ({
  schema: "sin-v2-experimental",
  message: "¿Está disponible la reserva?",
  status: "complete",
  units: [{
    id: "u1", status: "interpreted", act: "ask", predicate: "Está disponible", polarity: "neutral",
    referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
    evidence: [
      { field: "predicate", span: "Está disponible" },
      { field: "referent", span: "la reserva" },
      { field: "act", span: "¿Está disponible la reserva?" },
    ],
    uncertainty: [],
  }],
});

function instruction(preparation = false): SinV2Output {
  const predicate = preparation ? "Prepara la modificación" : "Modifica";
  return {
    schema: "sin-v2-experimental",
    message: preparation ? `${predicate} de la reserva` : `${predicate} la reserva`,
    status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "instruct", predicate, polarity: "positive",
      referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "predicate", span: predicate }, { field: "referent", span: "la reserva" }],
      uncertainty: [],
    }],
  };
}

function qualifier(): SinV2Output {
  return {
    schema: "sin-v2-experimental", message: "Solo la reserva", status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "qualify", predicate: "Solo", polarity: "neutral",
      referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "predicate", span: "Solo" }, { field: "referent", span: "la reserva" }],
      uncertainty: [],
    }],
  };
}

function affirmation(): SinV2Output {
  return {
    schema: "sin-v2-experimental", message: "Confirmo la propuesta", status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "affirm", predicate: "Confirmo", polarity: "positive",
      referent: { surface: "la propuesta", resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "predicate", span: "Confirmo" }, { field: "referent", span: "la propuesta" }],
      uncertainty: [],
    }],
  };
}

function effect(
  original: SinV2Output,
  kind: CandidateEffectE1["kind"],
  phase: CandidateEffectE1["phase"],
  mutates: CandidateEffectE1["mutates"],
  unitId = "u1",
  id = "e1",
): CandidateEffectE1 {
  return {
    id, kind, targetKind: "reservation", targetRef: "R1", scopeKeys: [], phase, mutates,
    grounds: [{ unitRef: { originalDigest: digestSinV2(original), unitId }, role: "basis" }],
  };
}

function intent(
  candidateEffect: CandidateEffectE1,
  action: CandidateEffectE1["kind"],
  phase: CandidateEffectE1["phase"],
  unitId = "u1",
  id = "evidence-1",
): EvidenceFixture {
  return {
    id, source: { kind: "experiment_controlled", ref: "fixture:semantic-attestation" },
    unitId, effectId: candidateEffect.id,
    scope: {
      targetKind: candidateEffect.targetKind,
      ...(candidateEffect.targetRef === undefined ? {} : { targetRef: candidateEffect.targetRef }),
      scopeKeys: [...candidateEffect.scopeKeys],
    },
    fact: { type: "unit_intent", action, phase },
  };
}

function envelope(
  original: SinV2Output, effects: CandidateEffectE1[],
): AuditEnvelopeE1 {
  return {
    version: "a3-e1", scope: "modality-and-phase",
    original: { payload: original, digest: digestSinV2(original), sourceRef: "fixture:sin" },
    candidate: { id: "candidate-1", effects },
  };
}

function evaluateFixture(
  original: SinV2Output, effects: CandidateEffectE1[], evidence: EvidenceFixture[] = [],
) {
  const input = envelope(original, effects);
  return evaluateA3E1(input, { admittedEvidence: admitFixture(input, evidence) });
}

function admitFixture(input: AuditEnvelopeE1, evidence: EvidenceFixture[]): EvidenceE1[] {
  const candidateDigest = digestCandidateE1(input.candidate);
  return evidence.map((item) => ({
    ...item, version: "a3-e1-evidence-v2",
    originalDigest: input.original.digest, candidateDigest,
  }));
}

function hasRule(result: ReturnType<typeof evaluateA3E1>, rule: string): boolean {
  return result.obligations.some((item) => item.rule === rule);
}

function citationRecord(citation: string): { source: { kind: string; ref: string }; id: string; digest: string } {
  const parsed: unknown = JSON.parse(citation);
  assert.ok(Array.isArray(parsed) && parsed.length === 5);
  assert.equal(parsed[0], "e1-evidence");
  assert.ok(typeof parsed[1] === "string" && typeof parsed[2] === "string" &&
    typeof parsed[3] === "string" && typeof parsed[4] === "string");
  assert.match(parsed[4], /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(parsed), citation);
  return { source: { kind: parsed[1], ref: parsed[2] }, id: parsed[3], digest: parsed[4] };
}

function assertCitationRecords(
  actual: string[] | undefined, expected: ReadonlyArray<{ source: { kind: string; ref: string }; id: string }>,
): void {
  assert.ok(actual);
  assert.deepEqual(actual, [...actual].sort());
  const identities = actual.map((citation) => {
    const item = citationRecord(citation);
    return JSON.stringify([item.source.kind, item.source.ref, item.id]);
  }).sort();
  assert.deepEqual(identities, expected.map((item) => JSON.stringify([item.source.kind, item.source.ref, item.id])).sort());
}

function mixed(): SinV2Output {
  const ask = query().units[0]!;
  const request = instruction().units[0]!;
  return {
    schema: "sin-v2-experimental",
    message: "¿Está disponible la reserva? Modifica la reserva",
    status: "complete",
    units: [ask, { ...request, id: "u2" }],
  };
}

test("C02_RECONSTRUCTED_FROM_E0_REPORT / V01: histórico consistent, E1 incompatible", () => {
  const sin = query();
  assert.equal(validateSinV2(sin).valid, true);
  const historicalCandidate = {
    id: "C02-c", scope: "complete" as const, coveredUnitIds: ["u1"], mutates: true,
    effects: [{ id: "C02-c-e1", unitIds: ["u1"], kind: "modify_reservation" as const,
      targetKind: "reservation" as const, targetRef: "R1", scopeKeys: [] }],
    requiredConstraintIds: [],
  };
  const adapted = adaptSinV2ToRda({ sin, candidate: historicalCandidate, context: null });
  const historical = evaluateRda(adapted.rdaInput);
  const aggregate = aggregateFinalResult(historical, adapted.adaptationReport);
  assert.equal(adapted.rdaInput.sin.units[0]?.material, true);
  assert.deepEqual(adapted.adaptationReport.entries, []);
  assert.equal(historical.result, "consistent");
  assert.equal(aggregate.finalResult, "consistent");

  const candidateEffect = effect(sin, "modify_reservation", "execution", true, "u1", "C02-c-e1");
  const input = envelope(sin, [candidateEffect]);
  input.candidate.id = "C02-c";
  const result = evaluateA3E1(input);
  assert.equal(result.verdict, "incompatible");
  assert.ok(hasRule(result, "ask_exclusive_immediate_mutation"));
  console.log(`C02_RECONSTRUCTED_FROM_E0_REPORT: historical=${aggregate.finalResult}, a3-e1=${result.verdict}`);
});

test("V02: consulta con efecto no mutante pertinente y evidencia suficiente", () => {
  const sin = query();
  const e = effect(sin, "query_availability", "inquiry", false);
  assert.equal(evaluateFixture(sin, [e], [intent(e, "query_availability", "inquiry")]).verdict, "consistent");
});

test("V03A/B/C: fase preparatoria acreditada, ejecución incompatible y fase desconocida", () => {
  const sin = instruction(true);
  const prep = effect(sin, "prepare_modification", "preparation", false);
  assert.equal(evaluateFixture(sin, [prep], [intent(prep, "modify_reservation", "preparation")]).verdict, "consistent");
  const preserve = effect(sin, "preserve_reservation", "preparation", false);
  assert.equal(evaluateFixture(sin, [preserve], [intent(preserve, "modify_reservation", "preparation")]).verdict, "indeterminate");
  const execute = effect(sin, "modify_reservation", "execution", true);
  const mismatch = evaluateFixture(sin, [execute], [intent(execute, "modify_reservation", "preparation")]);
  assert.equal(mismatch.verdict, "incompatible");
  assert.ok(hasRule(mismatch, "preparation_vs_execution"));
  const unknown = evaluateA3E1(envelope(sin, [prep]));
  assert.equal(unknown.verdict, "indeterminate");
  assert.ok(hasRule(unknown, "phase_unproven"));
});

test("V04: instrucción con efecto y alcance acreditados", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  assert.equal(evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution")]).verdict, "consistent");
});

test("V05/V06: turno mixto diferencia fundamentos por efecto", () => {
  const sin = mixed();
  assert.equal(validateSinV2(sin).valid, true);
  const askEffect = effect(sin, "query_availability", "inquiry", false, "u1", "query");
  const modify = effect(sin, "modify_reservation", "execution", true, "u2", "modify");
  const separate = evaluateFixture(sin, [askEffect, modify], [
    intent(askEffect, "query_availability", "inquiry", "u1", "i1"),
    intent(modify, "modify_reservation", "execution", "u2", "i2"),
  ]);
  assert.equal(separate.verdict, "consistent");
  const wrong = effect(sin, "modify_reservation", "execution", true, "u1", "wrong");
  const misbound = evaluateFixture(sin, [askEffect, wrong], [
    intent(askEffect, "query_availability", "inquiry", "u1", "i1"),
  ]);
  assert.equal(misbound.verdict, "incompatible");
  assert.ok(hasRule(misbound, "ask_exclusive_immediate_mutation"));
  console.log(`MIXED_TURN: correctly-linked=${separate.verdict}, ask-only-mutation=${misbound.verdict}`);
});

test("V07/V08: acto sin regla, fundamento ausente o exclusivamente contextual", () => {
  const sin: SinV2Output = {
    schema: "sin-v2-experimental", message: "Mejor dicho, la reserva", status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "correct", predicate: null, polarity: "neutral",
      referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "act", span: "Mejor dicho" }, { field: "referent", span: "la reserva" }],
      uncertainty: [],
    }],
  };
  assert.equal(validateSinV2(sin).valid, true);
  const e = effect(sin, "modify_reservation", "execution", true);
  const unavailable = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution")]);
  assert.equal(unavailable.verdict, "indeterminate");
  assert.ok(hasRule(unavailable, "rule_unavailable"));
  for (const role of ["context", null] as const) {
    const noBasis = structuredClone(e);
    noBasis.grounds = role === null ? [] : [{ ...noBasis.grounds[0]!, role }];
    const result = evaluateA3E1(envelope(sin, [noBasis]));
    assert.equal(result.verdict, "indeterminate");
    assert.ok(hasRule(result, "basis_missing"));
  }
});

test("V09A/B: integridad bloquea evaluaciones dependientes", () => {
  const sin = query();
  const e = effect(sin, "modify_reservation", "execution", true);
  const altered = envelope(sin, [e]);
  altered.original.payload.message += " ";
  const wrongUnit = envelope(sin, [e]);
  wrongUnit.candidate.effects[0]!.grounds[0]!.unitRef.unitId = "absent";
  const wrongDigest = envelope(sin, [e]);
  wrongDigest.candidate.effects[0]!.grounds[0]!.unitRef.originalDigest = "incorrect";
  for (const input of [altered, wrongUnit, wrongDigest]) {
    const result = evaluateA3E1(input);
    assert.equal(result.verdict, "indeterminate");
    assert.deepEqual(result.obligations.map((item) => item.obligation), ["I"]);
    assert.equal(result.obligations[0]!.rule, "integrity_invalid");
  }
});

test("V10: serialización y orden de obligaciones deterministas", () => {
  const sin = mixed();
  const e = effect(sin, "modify_reservation", "execution", true, "u2");
  const input = envelope(sin, [e]);
  const context = { admittedEvidence: admitFixture(input, [intent(e, "modify_reservation", "execution", "u2")]) };
  assert.deepEqual(evaluateA3E1(input, context), evaluateA3E1(structuredClone(input), structuredClone(context)));
  assert.equal(evaluateA3E1(input, context).rulesVersion, "a3-e1-rules-v6");
  assert.deepEqual(evaluateA3E1(input, context).obligations.map((item) => item.obligation), ["I", "B", "D", "M", "F"]);
  const changed = structuredClone(sin);
  changed.message += " ";
  assert.notEqual(digestSinV2(changed), digestSinV2(sin));
  const sameDifferentKeyOrder = { units: sin.units, status: sin.status, message: sin.message, schema: sin.schema };
  assert.equal(digestSinV2(sameDifferentKeyOrder), digestSinV2(sin));
  assert.equal(digestSinV2({ ...sin, globalUncertainty: undefined }), digestSinV2(sin));
});

test("sin efectos, autoevidencia y ámbito incorrecto permanecen pendientes", () => {
  const sin = instruction();
  assert.equal(evaluateA3E1(envelope(sin, [])).verdict, "indeterminate");
  const e = effect(sin, "modify_reservation", "execution", true);
  const circular = intent(e, "modify_reservation", "execution");
  circular.source = { kind: "candidate", ref: "candidate-1" };
  const wrongScope = intent(e, "modify_reservation", "execution", "u1", "wrong-scope");
  wrongScope.scope.targetRef = "R2";
  for (const ev of [circular, wrongScope]) {
    const result = evaluateFixture(sin, [e], [ev]);
    assert.equal(result.verdict, "indeterminate");
    assert.ok(hasRule(result, "phase_unproven"));
  }
});

test("una interpretación global incompleta o incierta impide un resultado favorable", () => {
  for (const mode of ["partial", "uncertainty"] as const) {
    const sin = instruction();
    if (mode === "partial") sin.status = "partial";
    else sin.globalUncertainty = ["Alcance global pendiente."];
    const e = effect(sin, "modify_reservation", "execution", true);
    const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution")]);
    assert.equal(result.verdict, "indeterminate");
    assert.ok(hasRule(result, "global_interpretation_pending"));
  }
});

test("una contradicción acreditada sobrevive a pendientes independientes", () => {
  const sin = mixed();
  const bad = effect(sin, "modify_reservation", "execution", true, "u1", "bad");
  const pending = effect(sin, "modify_reservation", "execution", true, "u2", "pending");
  const result = evaluateA3E1(envelope(sin, [bad, pending]));
  assert.equal(result.verdict, "incompatible");
  assert.ok(result.obligations.some((item) => item.status === "pending"));
  assert.ok(hasRule(result, "ask_exclusive_immediate_mutation"));
});

test("unidad omitida: no se afirma cobertura integral", () => {
  const sin = mixed();
  const e = effect(sin, "query_availability", "inquiry", false);
  const result = evaluateFixture(sin, [e], [intent(e, "query_availability", "inquiry")]);
  assert.equal(result.verdict, "consistent");
  assert.ok(result.dimensionsNotEvaluated.some((item) => item.includes("cobertura") || item.includes("Cobertura")));
});

test("negación: no se infiere alcance; prohibición acreditada prevalece incluso como contexto", () => {
  const sin: SinV2Output = {
    schema: "sin-v2-experimental", message: "No modifiques la reserva", status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "instruct", predicate: "modifiques", polarity: "negative",
      referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "predicate", span: "modifiques" }, { field: "polarity", span: "No" },
        { field: "referent", span: "la reserva" }], uncertainty: [],
    }],
  };
  const e = effect(sin, "modify_reservation", "execution", true);
  assert.equal(evaluateA3E1(envelope(sin, [e])).verdict, "indeterminate");
  const proof: EvidenceFixture = { ...intent(e, "modify_reservation", "execution"),
    fact: { type: "prohibition", action: "modify_reservation" } };
  e.grounds[0]!.role = "context";
  const result = evaluateFixture(sin, [e], [proof]);
  assert.equal(result.verdict, "incompatible");
  assert.ok(hasRule(result, "scoped_prohibition_conflict"));
});

test("afirmación requiere vínculo concreto de propuesta; dependencia diferida permanece pendiente", () => {
  const sin = affirmation();
  const e = effect(sin, "confirm_changes", "confirmation", true);
  e.targetKind = "proposal";
  e.targetRef = "P1";
  const phase = intent(e, "confirm_changes", "confirmation");
  assert.equal(evaluateFixture(sin, [e], [phase]).verdict, "indeterminate");
  const link: EvidenceFixture = { ...intent(e, "confirm_changes", "confirmation", "u1", "link"),
    fact: { type: "proposal_link", proposalRef: "P1", action: "confirm_changes" } };
  assert.equal(evaluateFixture(sin, [e], [phase, link]).verdict, "consistent");
  sin.units[0]!.dependencies.push({ kind: "prior_turn", evidence: "Confirmo" });
  const dependent = effect(sin, "confirm_changes", "confirmation", true);
  dependent.targetKind = "proposal";
  dependent.targetRef = "P1";
  const result = evaluateFixture(sin, [dependent], [
    intent(dependent, "confirm_changes", "confirmation"), link,
  ]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(hasRule(result, "unit_dimension_pending"));
});

test("estructura inválida y fases o mutabilidad contradictorias no resultan consistentes", () => {
  assert.equal(evaluateA3E1({ version: "wrong" }).verdict, "indeterminate");
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const nonJson = envelope(query(), []);
  const unsafe: unknown = { ...nonJson, original: { ...nonJson.original, payload: cyclic } };
  const invalid = evaluateA3E1(unsafe);
  assert.equal(invalid.verdict, "indeterminate");
  assert.ok(hasRule(invalid, "original_not_json"));
  const sin = instruction(true);
  const e = effect(sin, "prepare_modification", "preparation", true);
  assert.equal(evaluateA3E1(envelope(sin, [e])).verdict, "incompatible");
  const e2 = effect(sin, "modify_reservation", "execution", true);
  const phases = [
    intent(e2, "modify_reservation", "preparation", "u1", "p"),
    intent(e2, "modify_reservation", "execution", "u1", "x"),
  ];
  assert.equal(evaluateFixture(sin, [e2], phases).verdict, "indeterminate");
});

test("calificadores y vínculos de propuesta ajenos no acreditan una operación", () => {
  const sin = qualifier();
  const e = effect(sin, "modify_reservation", "execution", true);
  const qualified = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution")]);
  assert.equal(qualified.verdict, "indeterminate");
  assert.ok(hasRule(qualified, "rule_unavailable"));

  const mixedSin: SinV2Output = {
    schema: "sin-v2-experimental", message: "Solo la reserva. Modifica la reserva", status: "complete",
    units: [qualifier().units[0]!, { ...instruction().units[0]!, id: "u2" }],
  };
  const grounded = effect(mixedSin, "modify_reservation", "execution", true, "u2");
  grounded.grounds.push({ unitRef: { originalDigest: digestSinV2(mixedSin), unitId: "u1" }, role: "context" });
  const context = evaluateFixture(mixedSin, [grounded], [
    intent(grounded, "modify_reservation", "execution", "u2"),
  ]);
  assert.equal(context.verdict, "indeterminate");
  assert.ok(hasRule(context, "rule_unavailable"));

  const affirmative = affirmation();
  const confirm = effect(affirmative, "confirm_changes", "confirmation", true);
  confirm.targetKind = "proposal";
  confirm.targetRef = "P1";
  const phase = intent(confirm, "confirm_changes", "confirmation");
  const wrongLink: EvidenceFixture = { ...intent(confirm, "confirm_changes", "confirmation", "u1", "link"),
    fact: { type: "proposal_link", proposalRef: "P2", action: "confirm_changes" } };
  const result = evaluateFixture(affirmative, [confirm], [phase, wrongLink]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(hasRule(result, "proposal_link_unproven"));
});

for (const [label, kind] of [
  ["B1-A", "external"],
  ["B1-B", "experiment_controlled"],
] as const) {
  test(`${label}: la etiqueta inventada por la candidata no acredita fase`, () => {
    const sin = instruction();
    const e = effect(sin, "modify_reservation", "execution", true);
    const fake = intent(e, "modify_reservation", "execution");
    fake.source = { kind, ref: "candidate-invented-source" };
    const input = envelope(sin, [e]);
    const baseline = evaluateA3E1(input);
    input.candidate.evidence = [fake];
    const attacked = evaluateA3E1(input);
    assert.deepEqual(attacked, baseline);
    assert.equal(attacked.verdict, "indeterminate");
    assert.ok(attacked.obligations.some((item) => item.obligation === "F" &&
      item.rule === "phase_unproven" && item.status === "pending"));
    assert.equal(evaluateA3E1(input, { admittedEvidence: admitFixture(input, [fake]) }).verdict, "consistent");
    console.log(`${label}: forged=${attacked.verdict}/F:phase_unproven; independently-admitted=consistent`);
  });
}

test("B1-C: prohibiciones inventadas no producen incompatible sin admisión independiente", () => {
  for (const act of ["reject", "retract"] as const) {
    const sin: SinV2Output = {
      schema: "sin-v2-experimental", message: "No, la reserva", status: "complete",
      units: [{
        id: "u1", status: "interpreted", act, predicate: null, polarity: "neutral",
        referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
        evidence: [{ field: "act", span: "No" }, { field: "referent", span: "la reserva" }],
        uncertainty: [],
      }],
    };
    const e = effect(sin, "modify_reservation", "execution", true);
    const fake: EvidenceFixture = { ...intent(e, "modify_reservation", "execution"),
      source: { kind: "external", ref: "invented" },
      fact: { type: "prohibition", action: "modify_reservation" } };
    const input = envelope(sin, [e]);
    const baseline = evaluateA3E1(input);
    input.candidate.evidence = [fake];
    const attacked = evaluateA3E1(input);
    assert.deepEqual(attacked, baseline);
    assert.equal(attacked.verdict, "indeterminate");
    assert.ok(attacked.obligations.some((item) => item.obligation === "D" &&
      item.rule === "constraint_unproven" && item.status === "pending"));
    assert.equal(evaluateA3E1(input, { admittedEvidence: admitFixture(input, [fake]) }).verdict, "incompatible");
  }
  console.log("B1-C: reject/retract forged=indeterminate/D:constraint_unproven; independently-admitted=incompatible");
});

test("B2-A: alcance desconocido o sin identidad concreta permanece pendiente", () => {
  const sin = instruction();
  for (const [kind, targetRef] of [
    ["unknown", undefined],
    ["unknown", "R1"],
    ["reservation", undefined],
  ] as const) {
    const e = effect(sin, "modify_reservation", "execution", true);
    e.targetKind = kind;
    if (targetRef === undefined) delete e.targetRef;
    else e.targetRef = targetRef;
    const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution")]);
    assert.equal(result.verdict, "indeterminate");
    assert.ok(result.obligations.some((item) => item.obligation === "F" &&
      item.rule === "phase_unproven" && item.status === "pending"));
  }
  console.log("B2-A: unknown/no-targetRef=indeterminate/F:phase_unproven");
});

test("B2-B: cada fundamento material requiere su propia evidencia", () => {
  const sin = instruction();
  sin.message = "Modifica la reserva y modifica la reserva";
  sin.units.push({ ...structuredClone(sin.units[0]!), id: "u2" });
  assert.equal(validateSinV2(sin).valid, true);
  const e = effect(sin, "modify_reservation", "execution", true);
  e.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u2" }, role: "basis" });
  const one = intent(e, "modify_reservation", "execution", "u1", "one");
  const partial = evaluateFixture(sin, [e], [one]);
  assert.equal(partial.verdict, "indeterminate");
  assert.ok(partial.obligations.some((item) => item.obligation === "F" &&
    item.rule === "phase_and_scope_evidenced" && item.status === "satisfied" && item.unitIds[0] === "u1"));
  assert.ok(partial.obligations.some((item) => item.obligation === "F" &&
    item.rule === "phase_unproven" && item.status === "pending" && item.unitIds[0] === "u2"));
  const two = intent(e, "modify_reservation", "execution", "u2", "two");
  assert.equal(evaluateFixture(sin, [e], [one, two]).verdict, "consistent");
  const preparation = intent(e, "modify_reservation", "preparation", "u2", "preparation");
  const conflict = evaluateFixture(sin, [e], [one, preparation]);
  assert.equal(conflict.verdict, "incompatible");
  assert.ok(conflict.obligations.some((item) => item.rule === "preparation_vs_execution" &&
    item.unitIds.length === 1 && item.unitIds[0] === "u2"));
  console.log("B2-B: one-base=indeterminate/F:u2:phase_unproven; both-bases=consistent");
});

test("B3: la huella se calcula sobre el predicado recibido sin normalizar", () => {
  const sin = instruction();
  sin.message = "Edita la reserva";
  sin.units[0]!.predicate = "Edita";
  sin.units[0]!.evidence[0]!.span = "Edita";
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  input.original.payload.units[0]!.predicate = " Edita ";
  assert.equal(validateSinV2(input.original.payload).valid, true);
  assert.notEqual(digestSinV2(input.original.payload), input.original.digest);
  const result = evaluateA3E1(input, { admittedEvidence: admitFixture(input, [intent(e, "modify_reservation", "execution")]) });
  assert.equal(result.verdict, "indeterminate");
  assert.deepEqual(result.obligations.map((item) => item.rule), ["integrity_invalid"]);
  console.log("B3: changed-raw-predicate=indeterminate/I:integrity_invalid");
});

test("B4: omitir el vínculo no elimina una restricción potencial", () => {
  const sin = instruction();
  sin.message = "Modifica la reserva; no canceles la reserva";
  sin.units.push({
    id: "u2", status: "interpreted", act: "instruct", predicate: "canceles", polarity: "negative",
    referent: { surface: "la reserva", resolution: "explicit" }, relations: [], dependencies: [],
    evidence: [{ field: "predicate", span: "canceles" }, { field: "polarity", span: "no" },
      { field: "referent", span: "la reserva" }], uncertainty: [],
  });
  assert.equal(validateSinV2(sin).valid, true);
  const unlinked = effect(sin, "modify_reservation", "execution", true);
  const linked = structuredClone(unlinked);
  linked.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u2" }, role: "constraint" });
  const proof = intent(unlinked, "modify_reservation", "execution");
  for (const e of [linked, unlinked]) {
    const result = evaluateFixture(sin, [e], [proof]);
    assert.equal(result.verdict, "indeterminate");
    assert.ok(result.obligations.some((item) => item.obligation === "D" && item.unitIds.includes("u2") &&
      item.rule === "constraint_unproven" && item.status === "pending"));
  }
  const prohibition: EvidenceFixture = { ...intent(unlinked, "modify_reservation", "execution", "u2", "restriction"),
    fact: { type: "prohibition", action: "modify_reservation" } };
  for (const e of [linked, unlinked]) {
    const result = evaluateFixture(sin, [e], [proof, prohibition]);
    assert.equal(result.verdict, "incompatible");
    assert.ok(result.obligations.some((item) => item.obligation === "M" && item.unitIds.includes("u2") &&
      item.rule === "scoped_prohibition_conflict" && item.status === "violated"));
  }
  console.log("B4: linked=indeterminate, unlinked=indeterminate/D:u2:constraint_unproven; admitted-prohibition=incompatible");
});

test("B4: una relación restrictiva omitida permanece pendiente", () => {
  const sin = instruction();
  sin.message = "Modifica la reserva; solo modifica la reserva";
  sin.units.push({
    id: "u2", status: "interpreted", act: "instruct", predicate: "modifica", polarity: "positive",
    referent: { surface: "la reserva", resolution: "explicit" },
    relations: [{ type: "restricts", targetUnitId: "u1", evidence: "solo" }], dependencies: [],
    evidence: [{ field: "predicate", span: "modifica" }, { field: "referent", span: "la reserva" },
      { field: "relation", span: "solo" }], uncertainty: [],
  });
  assert.equal(validateSinV2(sin).valid, true);
  const e = effect(sin, "modify_reservation", "execution", true);
  const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution")]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.obligation === "D" && item.unitIds.includes("u2") &&
    item.rule === "unit_dimension_pending" && item.status === "pending"));
});

test("N1: fase contradictoria conocida y mutabilidad desconocida se informan independientemente", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "inquiry", "unknown");
  const result = evaluateA3E1(envelope(sin, [e]));
  assert.equal(result.verdict, "incompatible");
  assert.ok(result.obligations.some((item) => item.obligation === "F" &&
    item.rule === "effect_phase_mutability_conflict" && item.status === "violated"));
  assert.ok(result.obligations.some((item) => item.obligation === "F" &&
    item.rule === "mutability_unproven" && item.status === "pending"));
  const reverse = effect(sin, "modify_reservation", "unknown", false);
  const reverseResult = evaluateA3E1(envelope(sin, [reverse]));
  assert.equal(reverseResult.verdict, "incompatible");
  assert.ok(reverseResult.obligations.some((item) => item.obligation === "F" &&
    item.rule === "effect_phase_mutability_conflict" && item.status === "violated"));
  assert.ok(reverseResult.obligations.some((item) => item.obligation === "F" &&
    item.rule === "phase_unproven" && item.status === "pending"));
  console.log("N1: incompatible/F:effect_phase_mutability_conflict; F:mutability_unproven=pending");
});

function literalInstruction(message: string, predicate: string, referent: string): SinV2Output {
  return {
    schema: "sin-v2-experimental", message, status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "instruct", predicate, polarity: "positive",
      referent: { surface: referent, resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "predicate", span: predicate }, { field: "referent", span: referent }],
      uncertainty: [],
    }],
  };
}

test("F01: evidencia de Edita R1 no acredita Cancela R2 con IDs locales iguales", () => {
  const a = literalInstruction("Edita R1", "Edita", "R1");
  const b = literalInstruction("Cancela R2", "Cancela", "R2");
  const effectA = effect(a, "modify_reservation", "execution", true);
  const effectB = effect(b, "modify_reservation", "execution", true);
  const inputA = envelope(a, [effectA]);
  const inputB = envelope(b, [effectB]);
  const proofA = admitFixture(inputA, [intent(effectA, "modify_reservation", "execution")])[0]!;
  assert.equal(evaluateA3E1(inputA, { admittedEvidence: [proofA] }).verdict, "consistent");
  for (const proof of [proofA, { ...proofA, candidateDigest: digestCandidateE1(inputB.candidate) }]) {
    const result = evaluateA3E1(inputB, { admittedEvidence: [proof] });
    assert.equal(result.verdict, "indeterminate");
    assert.ok(result.obligations.some((item) => item.obligation === "F" &&
      item.rule === "phase_unproven" && item.unitIds.includes("u1")));
  }
  console.log("F01: Edita R1=consistent; Cancela R2 con evidencia de A=indeterminate/F:phase_unproven");
});

test("F01: evidencia antigua, digest ausente o discrepante no acreditan el expediente", () => {
  const sin = literalInstruction("Edita R1", "Edita", "R1");
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution")])[0]!;
  const { originalDigest: _original, ...withoutOriginal } = proof;
  const { candidateDigest: _candidate, ...withoutCandidate } = proof;
  const { version: _version, ...withoutVersion } = proof;
  for (const invalid of [withoutOriginal, withoutCandidate, withoutVersion]) {
    const result = evaluateA3E1(input, { admittedEvidence: [invalid] });
    assert.equal(result.verdict, "indeterminate");
    assert.ok(hasRule(result, "evidence_binding_missing"));
    assert.ok(hasRule(result, "phase_unproven"));
  }
  const mismatched = evaluateA3E1(input, { admittedEvidence: [{ ...proof, originalDigest: "other" }] });
  assert.equal(mismatched.verdict, "indeterminate");
  assert.ok(hasRule(mismatched, "phase_unproven"));
});

test("F01: unidad o efecto distintos no acreditan la unidad y efecto auditados", () => {
  const sin = instruction();
  sin.message = "Modifica la reserva y modifica la reserva";
  sin.units.push({ ...structuredClone(sin.units[0]!), id: "u2" });
  const e1 = effect(sin, "modify_reservation", "execution", true, "u1", "e1");
  const e2 = effect(sin, "modify_reservation", "execution", true, "u2", "e2");
  const input = envelope(sin, [e1, e2]);
  const [wrongUnit, wrongEffect, validSecond] = admitFixture(input, [
    intent(e1, "modify_reservation", "execution", "u2", "wrong-unit"),
    intent(e2, "modify_reservation", "execution", "u1", "wrong-effect"),
    intent(e2, "modify_reservation", "execution", "u2", "valid-second"),
  ]);
  for (const wrong of [wrongUnit!, wrongEffect!]) {
    const result = evaluateA3E1(input, { admittedEvidence: [wrong, validSecond!] });
    assert.equal(result.verdict, "indeterminate");
    assert.ok(result.obligations.some((item) => item.effectId === "e1" && item.unitIds.includes("u1") &&
      item.rule === "phase_unproven" && item.status === "pending"));
    assert.ok(result.obligations.some((item) => item.effectId === "e2" &&
      item.rule === "phase_and_scope_evidenced" && item.status === "satisfied"));
  }
});

test("F01: cambios materiales de efecto o candidata invalidan la evidencia anterior", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution")])[0]!;
  assert.equal(evaluateA3E1(input, { admittedEvidence: [proof] }).verdict, "consistent");
  const changedEffect = structuredClone(input);
  changedEffect.candidate.effects[0]!.mutates = "unknown";
  const result = evaluateA3E1(changedEffect, { admittedEvidence: [proof] });
  assert.equal(result.verdict, "indeterminate");
  assert.ok(hasRule(result, "phase_unproven"));
  assert.ok(hasRule(result, "mutability_unproven"));

  const changedCandidate = structuredClone(input);
  const second = effect(sin, "query_availability", "inquiry", false, "u1", "e2");
  changedCandidate.candidate.effects.push(second);
  const newProof = admitFixture(changedCandidate, [intent(second, "query_availability", "inquiry", "u1", "second")]);
  const changed = evaluateA3E1(changedCandidate, { admittedEvidence: [proof, ...newProof] });
  assert.equal(changed.verdict, "indeterminate");
  assert.ok(changed.obligations.some((item) => item.effectId === "e1" && item.rule === "phase_unproven"));
  assert.ok(changed.obligations.some((item) => item.effectId === "e2" && item.rule === "phase_and_scope_evidenced"));
});

test("F01: prohibición de otro original no provoca incompatibilidad falsa", () => {
  const makeReject = (referent: string): SinV2Output => ({
    schema: "sin-v2-experimental", message: `No, ${referent}`, status: "complete",
    units: [{
      id: "u1", status: "interpreted", act: "reject", predicate: null, polarity: "neutral",
      referent: { surface: referent, resolution: "explicit" }, relations: [], dependencies: [],
      evidence: [{ field: "act", span: "No" }, { field: "referent", span: referent }], uncertainty: [],
    }],
  });
  const a = makeReject("R1");
  const b = makeReject("R2");
  const eA = effect(a, "modify_reservation", "execution", true);
  const eB = effect(b, "modify_reservation", "execution", true);
  const inputA = envelope(a, [eA]);
  const inputB = envelope(b, [eB]);
  const prohibition: EvidenceFixture = { ...intent(eA, "modify_reservation", "execution"),
    fact: { type: "prohibition", action: "modify_reservation" } };
  const proof = admitFixture(inputA, [prohibition])[0]!;
  assert.equal(evaluateA3E1(inputA, { admittedEvidence: [proof] }).verdict, "incompatible");
  for (const foreign of [proof, { ...proof, candidateDigest: digestCandidateE1(inputB.candidate) }]) {
    const result = evaluateA3E1(inputB, { admittedEvidence: [foreign] });
    assert.equal(result.verdict, "indeterminate");
    assert.ok(hasRule(result, "constraint_unproven"));
    assert.equal(hasRule(result, "scoped_prohibition_conflict"), false);
  }
});

function relationalFixture(): SinV2Output {
  return {
    schema: "sin-v2-experimental",
    message: "Modifica R1. Consulta R2 solo",
    status: "complete",
    units: [
      {
        id: "u1", status: "interpreted", act: "instruct", predicate: "Modifica", polarity: "positive",
        referent: { surface: "R1", resolution: "explicit" }, relations: [], dependencies: [],
        evidence: [{ field: "predicate", span: "Modifica" }, { field: "referent", span: "R1" }], uncertainty: [],
      },
      {
        id: "u2", status: "interpreted", act: "instruct", predicate: "Consulta", polarity: "positive",
        referent: { surface: "R2", resolution: "explicit" }, relations: [], dependencies: [],
        evidence: [{ field: "predicate", span: "Consulta" }, { field: "referent", span: "R2" }], uncertainty: [],
      },
      {
        id: "u3", status: "interpreted", act: "qualify", predicate: "solo", polarity: "neutral",
        referent: { surface: "R2", resolution: "explicit" },
        relations: [{ type: "restricts", targetUnitId: "u2", scopeSurface: "R2", evidence: "solo" }],
        dependencies: [],
        evidence: [{ field: "predicate", span: "solo" }, { field: "referent", span: "R2" },
          { field: "relation", span: "solo" }], uncertainty: [],
      },
    ],
  };
}

function disjointRelation(e: CandidateEffectE1, targetUnitId = "u2"): EvidenceFixture {
  return {
    ...intent(e, "modify_reservation", "execution", "u3", "relation-disjoint"),
    fact: {
      type: "relation_scope_disjoint", relationIndex: 0, targetUnitId,
      relatedScope: { targetKind: "reservation", targetRef: "R2", scopeKeys: [] },
    },
  };
}

test("F02: relación dirigida a R2 solo se excluye con independencia admitida", () => {
  const sin = relationalFixture();
  assert.equal(validateSinV2(sin).valid, true);
  const e = effect(sin, "modify_reservation", "execution", true);
  const proof = intent(e, "modify_reservation", "execution");
  const missing = evaluateFixture(sin, [e], [proof]);
  assert.equal(missing.verdict, "indeterminate");
  assert.ok(missing.obligations.some((item) => item.unitIds.includes("u3") && item.rule === "unit_dimension_pending"));
  const independent = evaluateFixture(sin, [e], [proof, disjointRelation(e)]);
  assert.equal(independent.verdict, "consistent");
  assert.equal(independent.obligations.some((item) => item.unitIds.includes("u3") && item.status === "pending"), false);
  assert.ok(independent.obligations.some((item) => item.obligation === "D" && item.unitIds.includes("u3") &&
    item.unitIds.includes("u2") && item.rule === "relation_scope_disjoint_evidenced" &&
    item.status === "satisfied" && item.evidence.some((citation) => citation.includes("relation-disjoint"))));
  console.log("F02: relation-R2 without-admission=indeterminate; disjoint-admitted=consistent");
});

test("F02: relación hacia base auditada u omisión de vínculo conserva pendiente", () => {
  const sin = relationalFixture();
  sin.units[2]!.relations[0]!.targetUnitId = "u1";
  const e = effect(sin, "modify_reservation", "execution", true);
  const result = evaluateFixture(sin, [e], [
    intent(e, "modify_reservation", "execution"), disjointRelation(e, "u1"),
  ]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.unitIds.includes("u3") && item.rule === "unit_dimension_pending"));
});

test("F02: alcance insuficiente o coincidente no demuestra independencia", () => {
  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const insufficient = disjointRelation(e);
  if (insufficient.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  delete insufficient.fact.relatedScope.targetRef;
  const coincident = disjointRelation(e);
  if (coincident.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  coincident.fact.relatedScope.targetRef = "R1";
  for (const relationProof of [insufficient, coincident]) {
    const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), relationProof]);
    assert.equal(result.verdict, "indeterminate");
    assert.ok(result.obligations.some((item) => item.unitIds.includes("u3") && item.rule === "unit_dimension_pending"));
  }
});

test("F02: evidencia relacional de otro original no acredita independencia", () => {
  const a = relationalFixture();
  const eA = effect(a, "modify_reservation", "execution", true);
  const inputA = envelope(a, [eA]);
  const relationProofA = admitFixture(inputA, [disjointRelation(eA)])[0]!;
  const b = structuredClone(a);
  b.message += ".";
  const eB = effect(b, "modify_reservation", "execution", true);
  const inputB = envelope(b, [eB]);
  const currentIntent = admitFixture(inputB, [intent(eB, "modify_reservation", "execution")]);
  const wrongOriginal = { ...relationProofA, candidateDigest: digestCandidateE1(inputB.candidate) };
  const result = evaluateA3E1(inputB, { admittedEvidence: [...currentIntent, wrongOriginal] });
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.unitIds.includes("u3") && item.rule === "unit_dimension_pending"));
  assert.equal(hasRule(result, "relation_scope_disjoint_evidenced"), false);
});

test("F02: evidencia relacional de otra candidata no acredita independencia", () => {
  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const relationProof = admitFixture(input, [disjointRelation(e)])[0]!;
  const changed = structuredClone(input);
  changed.candidate.effects[0]!.mutates = "unknown";
  const intentForChanged = admitFixture(changed, [
    intent(changed.candidate.effects[0]!, "modify_reservation", "execution"),
  ]);
  const result = evaluateA3E1(changed, { admittedEvidence: [...intentForChanged, relationProof] });
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.unitIds.includes("u3") && item.rule === "unit_dimension_pending"));
  assert.equal(hasRule(result, "relation_scope_disjoint_evidenced"), false);
});

test("F02: una relación aplicable entre varias no se oculta con otra independiente", () => {
  const sin = relationalFixture();
  sin.units[2]!.relations.push({ type: "restricts", targetUnitId: "u1", evidence: "solo" });
  const e = effect(sin, "modify_reservation", "execution", true);
  const second = disjointRelation(e, "u1");
  second.id = "second-relation";
  if (second.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  second.fact.relationIndex = 1;
  const result = evaluateFixture(sin, [e], [
    intent(e, "modify_reservation", "execution"), disjointRelation(e), second,
  ]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.unitIds.includes("u3") && item.rule === "unit_dimension_pending"));
});

test("F02: negación omitida sigue pendiente aunque otra relación sea independiente", () => {
  const sin = relationalFixture();
  sin.message += ". No canceles R1";
  sin.units.push({
    id: "u4", status: "interpreted", act: "instruct", predicate: "canceles", polarity: "negative",
    referent: { surface: "R1", resolution: "explicit" }, relations: [], dependencies: [],
    evidence: [{ field: "predicate", span: "canceles" }, { field: "polarity", span: "No" },
      { field: "referent", span: "R1" }], uncertainty: [],
  });
  const e = effect(sin, "modify_reservation", "execution", true);
  const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), disjointRelation(e)]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.unitIds.includes("u4") && item.rule === "constraint_unproven"));
  assert.equal(result.obligations.some((item) => item.unitIds.includes("u3") && item.status === "pending"), false);
});

test("F03: alcances rivales se agrupan antes de comprobar independencia", () => {
  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const phase = intent(e, "modify_reservation", "execution");
  const r2 = disjointRelation(e);
  r2.id = "r2";
  const r1 = structuredClone(r2);
  r1.id = "r1";
  r1.source = { kind: "external", ref: "fixture:secondary" };
  if (r1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  r1.fact.relatedScope.targetRef = "R1";
  const favorable = evaluateFixture(sin, [e], [phase, r2]);
  assert.equal(favorable.verdict, "consistent");
  assert.ok(hasRule(favorable, "relation_scope_disjoint_evidenced"));
  const coincident = evaluateFixture(sin, [e], [phase, r1]);
  assert.equal(coincident.verdict, "indeterminate");
  assert.ok(hasRule(coincident, "relation_scope_unproven"));
  const disputes = [[r1, r2], [r2, r1]].map((items) => evaluateFixture(sin, [e], [phase, ...items]));
  for (const result of disputes) {
    assert.equal(result.verdict, "indeterminate");
    const conflict = result.obligations.find((item) => item.rule === "relation_scope_conflict");
    assert.equal(conflict?.status, "pending");
    assertCitationRecords(conflict?.evidence, [r1, r2]);
    assert.equal(hasRule(result, "relation_scope_disjoint_evidenced"), false);
  }
  assert.deepEqual(disputes[0], disputes[1]);
  const same = structuredClone(r2);
  same.id = "r2-again";
  assert.equal(evaluateFixture(sin, [e], [phase, r2, same]).verdict, "consistent");
  const incomplete = structuredClone(r2);
  incomplete.id = "incomplete";
  if (incomplete.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  delete incomplete.fact.relatedScope.targetRef;
  assert.equal(evaluateFixture(sin, [e], [phase, r2, incomplete]).verdict, "consistent");
  console.log("F03: R2=consistent; R1=indeterminate; R1+R2=indeterminate/D:relation_scope_conflict (ambos órdenes)");
});

test("F03: evidencias ajenas a relación, efecto, original o candidata no contaminan el grupo", () => {
  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const r2 = disjointRelation(e);
  const r1 = structuredClone(r2);
  r1.id = "foreign";
  if (r1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  r1.fact.relatedScope.targetRef = "R1";
  const [phase, valid, rival] = admitFixture(input, [intent(e, "modify_reservation", "execution"), r2, r1]);
  if (!phase || !valid || !rival || rival.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  const foreign: EvidenceE1[] = [
    { ...rival, fact: { ...rival.fact, relationIndex: 1 } },
    { ...rival, fact: { ...rival.fact, targetUnitId: "u1" } },
    { ...rival, unitId: "u2" },
    { ...rival, effectId: "other-effect" },
    { ...rival, originalDigest: "other-original" },
    { ...rival, candidateDigest: "other-candidate" },
  ];
  for (const item of foreign) {
    const result = evaluateA3E1(input, { admittedEvidence: [phase, valid, item] });
    assert.equal(result.verdict, "consistent");
    assert.equal(hasRule(result, "relation_scope_conflict"), false);
    const alone = evaluateA3E1(input, { admittedEvidence: [phase, item] });
    assert.equal(alone.verdict, "indeterminate");
    assert.equal(hasRule(alone, "relation_scope_disjoint_evidenced"), false);
  }
});

test("F03: una segunda relación material sin prueba conserva su propia obligación", () => {
  const sin = relationalFixture();
  sin.units[2]!.relations.push({ type: "restricts", targetUnitId: "u2", evidence: "solo" });
  const e = effect(sin, "modify_reservation", "execution", true);
  const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), disjointRelation(e)]);
  assert.equal(result.verdict, "indeterminate");
  const relations = result.obligations.filter((item) => item.dimension === "relation-applicability");
  assert.equal(relations.length, 2);
  assert.equal(relations[0]?.rule, "relation_scope_disjoint_evidenced");
  assert.equal(relations[1]?.rule, "relation_scope_unproven");
  assert.equal(relations[1]?.status, "pending");
});

test("F03: evidencia de otro efecto real conserva su propio grupo", () => {
  const sin = relationalFixture();
  const e1 = effect(sin, "modify_reservation", "execution", true, "u1", "e1");
  const e2 = effect(sin, "modify_reservation", "execution", true, "u1", "e2");
  const r1 = disjointRelation(e2);
  r1.id = "other-r1";
  if (r1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  r1.fact.relatedScope.targetRef = "R1";
  const r2Other = disjointRelation(e2);
  r2Other.id = "other-r2";
  const result = evaluateFixture(sin, [e1, e2], [
    intent(e1, "modify_reservation", "execution", "u1", "phase-1"), disjointRelation(e1),
    intent(e2, "modify_reservation", "execution", "u1", "phase-2"), r1, r2Other,
  ]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(result.obligations.some((item) => item.effectId === "e1" && item.rule === "relation_scope_disjoint_evidenced"));
  assert.equal(result.obligations.some((item) => item.effectId === "e1" && item.rule === "relation_scope_conflict"), false);
  assert.ok(result.obligations.some((item) => item.effectId === "e2" && item.rule === "relation_scope_conflict"));
});

test("F04: relación omitida y context reemitido tienen el mismo dictamen", () => {
  const sin = relationalFixture();
  const omitted = effect(sin, "modify_reservation", "execution", true);
  const contextual = structuredClone(omitted);
  contextual.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u3" }, role: "context" });
  for (const e of [omitted, contextual]) {
    const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), disjointRelation(e)]);
    assert.equal(result.verdict, "consistent");
    assert.ok(hasRule(result, "relation_scope_disjoint_evidenced"));
    assert.equal(result.obligations.some((item) => item.unitIds.includes("u3") && item.status === "pending"), false);
  }
  console.log("F04: relación independiente omitida=context=consistent con evidencia reemitida");
});

test("F04: basis y constraint preservan revisión relacional y material", () => {
  const sin = relationalFixture();
  const towardsBasis = structuredClone(sin);
  towardsBasis.units[2]!.relations[0]!.targetUnitId = "u1";
  const e = effect(towardsBasis, "modify_reservation", "execution", true);
  e.grounds.push({ unitRef: { originalDigest: digestSinV2(towardsBasis), unitId: "u3" }, role: "context" });
  const basis = evaluateFixture(towardsBasis, [e], [
    intent(e, "modify_reservation", "execution"), disjointRelation(e, "u1"),
  ]);
  assert.equal(basis.verdict, "indeterminate");
  assert.ok(hasRule(basis, "relation_scope_unproven"));
  assert.ok(hasRule(basis, "unit_dimension_pending"));
  const constrained = effect(sin, "modify_reservation", "execution", true);
  constrained.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u3" }, role: "constraint" });
  const restriction = evaluateFixture(sin, [constrained], [
    intent(constrained, "modify_reservation", "execution"), disjointRelation(constrained),
  ]);
  assert.equal(restriction.verdict, "indeterminate");
  assert.ok(hasRule(restriction, "constraint_unproven"));
  assert.ok(hasRule(restriction, "relation_scope_unproven"));
  const targetConstraint = effect(sin, "modify_reservation", "execution", true);
  targetConstraint.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u2" }, role: "constraint" });
  const targeted = evaluateFixture(sin, [targetConstraint], [
    intent(targetConstraint, "modify_reservation", "execution"), disjointRelation(targetConstraint),
  ]);
  assert.equal(targeted.verdict, "indeterminate");
  assert.ok(hasRule(targeted, "constraint_unproven"));
  assert.ok(hasRule(targeted, "relation_scope_unproven"));
});

test("F04: dependencia y negación no desaparecen por independencia relacional", () => {
  for (const mode of ["dependency", "negation"] as const) {
    const sin = relationalFixture();
    if (mode === "dependency") {
      sin.units[2]!.dependencies.push({ kind: "prior_turn", evidence: "solo" });
    } else {
      sin.message = "Modifica R1. Consulta R2 no solo";
      sin.units[2]!.polarity = "negative";
      sin.units[2]!.evidence.push({ field: "polarity", span: "no" });
    }
    assert.equal(validateSinV2(sin).valid, true);
    for (const role of ["unlinked", "context"] as const) {
      const e = effect(sin, "modify_reservation", "execution", true);
      if (role === "context") {
        e.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u3" }, role });
      }
      const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), disjointRelation(e)]);
      assert.equal(result.verdict, "indeterminate");
      assert.ok(hasRule(result, "relation_scope_disjoint_evidenced"));
      assert.ok(hasRule(result, mode === "dependency" ? "unit_dimension_pending" : "constraint_unproven"));
    }
  }
});

test("F04: incertidumbre adicional conserva revisión aunque se declare context", () => {
  const sin = relationalFixture();
  sin.units[2]!.uncertainty.push({ field: "relation", reason: "Alcance sin resolver" });
  assert.equal(validateSinV2(sin).valid, true);
  const e = effect(sin, "modify_reservation", "execution", true);
  e.grounds.push({ unitRef: { originalDigest: digestSinV2(sin), unitId: "u3" }, role: "context" });
  const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), disjointRelation(e)]);
  assert.equal(result.verdict, "indeterminate");
  assert.ok(hasRule(result, "unit_dimension_pending"));
  assert.ok(hasRule(result, "relation_scope_unproven"));
});

test("F05: evidencia anterior pertinente, irrelevante, redundante y digest discrepante", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution")])[0]!;
  const { originalDigest: _original, ...legacy } = proof;
  const onlyLegacy = evaluateA3E1(input, { admittedEvidence: [legacy] });
  assert.equal(onlyLegacy.verdict, "indeterminate");
  assert.ok(hasRule(onlyLegacy, "evidence_binding_missing"));
  assert.ok(hasRule(onlyLegacy, "phase_unproven"));
  const redundant = evaluateA3E1(input, { admittedEvidence: [proof, legacy] });
  assert.equal(redundant.verdict, "consistent");
  assert.equal(hasRule(redundant, "evidence_binding_missing"), false);
  const wrongAction: EvidenceInputE1 = { ...legacy, fact: { type: "unit_intent", action: "cancel_reservation", phase: "execution" } };
  const unknownPhase: EvidenceInputE1 = { ...legacy, fact: { type: "unit_intent", action: "modify_reservation", phase: "unknown" } };
  const wrongUnit: EvidenceInputE1 = { ...legacy, unitId: "absent" };
  const wrongEffect: EvidenceInputE1 = { ...legacy, effectId: "other" };
  const wrongScope: EvidenceInputE1 = { ...legacy, scope: { ...legacy.scope, targetRef: "R2" } };
  const { candidateDigest: _candidate, ...withoutCandidate } = proof;
  const wrongDigest: EvidenceInputE1 = { ...withoutCandidate, originalDigest: "other-original" };
  const wrongCandidate: EvidenceInputE1 = { ...legacy, candidateDigest: "other-candidate" };
  for (const item of [wrongAction, unknownPhase, wrongUnit, wrongEffect, wrongScope, wrongDigest, wrongCandidate]) {
    const pending = evaluateA3E1(input, { admittedEvidence: [item] });
    assert.equal(pending.verdict, "indeterminate");
    assert.ok(hasRule(pending, "phase_unproven"));
    assert.equal(hasRule(pending, "evidence_binding_missing"), false);
    const sufficient = evaluateA3E1(input, { admittedEvidence: [proof, item] });
    assert.equal(sufficient.verdict, "consistent");
    assert.equal(hasRule(sufficient, "evidence_binding_missing"), false);
  }
  console.log("F05: único pertinente=indeterminate/D:evidence_binding_missing; irrelevante o redundante no altera el dictamen");
});

test("F05: unidad existente pero ajena a la base no explica la fase abierta", () => {
  const sin = mixed();
  const e = effect(sin, "modify_reservation", "execution", true, "u2");
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution", "u2")])[0]!;
  const { originalDigest: _original, ...legacy } = proof;
  const otherUnit = { ...legacy, id: "other-unit", unitId: "u1" };
  const pending = evaluateA3E1(input, { admittedEvidence: [otherUnit] });
  assert.equal(pending.verdict, "indeterminate");
  assert.ok(hasRule(pending, "phase_unproven"));
  assert.equal(hasRule(pending, "evidence_binding_missing"), false);
  const sufficient = evaluateA3E1(input, { admittedEvidence: [proof, otherUnit] });
  assert.equal(sufficient.verdict, "consistent");
  assert.equal(hasRule(sufficient, "evidence_binding_missing"), false);
});

test("F05: diagnóstico anterior respeta el discriminante de cada relación", () => {
  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const [phase, proof] = admitFixture(input, [intent(e, "modify_reservation", "execution"), disjointRelation(e)]);
  if (!phase || !proof || proof.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  const { candidateDigest: _candidate, ...legacy } = proof;
  const pending = evaluateA3E1(input, { admittedEvidence: [phase, legacy] });
  assert.equal(pending.verdict, "indeterminate");
  assert.ok(hasRule(pending, "relation_scope_unproven"));
  assert.ok(hasRule(pending, "evidence_binding_missing"));
  const foreign = { ...legacy, fact: { ...legacy.fact, relationIndex: 1 } };
  const irrelevant = evaluateA3E1(input, { admittedEvidence: [phase, foreign] });
  assert.equal(irrelevant.verdict, "indeterminate");
  assert.equal(hasRule(irrelevant, "evidence_binding_missing"), false);
  const noRelatedRef = { ...legacy, fact: { ...legacy.fact,
    relatedScope: { targetKind: "reservation" as const, scopeKeys: [] } } };
  const sameRelatedRef = { ...legacy, fact: { ...legacy.fact,
    relatedScope: { targetKind: "reservation" as const, targetRef: "R1", scopeKeys: [] } } };
  for (const insufficient of [noRelatedRef, sameRelatedRef]) {
    const result = evaluateA3E1(input, { admittedEvidence: [phase, insufficient] });
    assert.equal(result.verdict, "indeterminate");
    assert.equal(hasRule(result, "evidence_binding_missing"), false);
  }
  const redundant = evaluateA3E1(input, { admittedEvidence: [phase, proof, legacy] });
  assert.equal(redundant.verdict, "consistent");
  assert.equal(hasRule(redundant, "evidence_binding_missing"), false);
});

test("F05: vínculo de propuesta y prohibición antiguos solo diagnostican su obligación abierta", () => {
  const sin = affirmation();
  const e = effect(sin, "confirm_changes", "confirmation", true);
  e.targetKind = "proposal";
  e.targetRef = "P1";
  const input = envelope(sin, [e]);
  const link: EvidenceFixture = { ...intent(e, "confirm_changes", "confirmation", "u1", "link"),
    fact: { type: "proposal_link", proposalRef: "P1", action: "confirm_changes" } };
  const [phase, validLink] = admitFixture(input, [intent(e, "confirm_changes", "confirmation"), link]);
  if (!phase || !validLink) throw new Error("fixture inválido");
  const { originalDigest: _original, ...legacyLink } = validLink;
  const pending = evaluateA3E1(input, { admittedEvidence: [phase, legacyLink] });
  assert.equal(pending.verdict, "indeterminate");
  assert.ok(hasRule(pending, "proposal_link_unproven"));
  assert.ok(hasRule(pending, "evidence_binding_missing"));
  const wrongLink = { ...legacyLink, fact: { type: "proposal_link" as const,
    proposalRef: "P2", action: "confirm_changes" as const } };
  const unrelated = evaluateA3E1(input, { admittedEvidence: [phase, wrongLink] });
  assert.equal(unrelated.verdict, "indeterminate");
  assert.equal(hasRule(unrelated, "evidence_binding_missing"), false);
  assert.equal(evaluateA3E1(input, { admittedEvidence: [phase, validLink, legacyLink] }).verdict, "consistent");

  const negative = instruction();
  negative.message = "No modifica la reserva";
  negative.units[0]!.predicate = "modifica";
  negative.units[0]!.polarity = "negative";
  negative.units[0]!.evidence = [{ field: "predicate", span: "modifica" },
    { field: "polarity", span: "No" }, { field: "referent", span: "la reserva" }];
  const operation = effect(negative, "modify_reservation", "execution", true);
  const negativeInput = envelope(negative, [operation]);
  const prohibition: EvidenceFixture = { ...intent(operation, "modify_reservation", "execution"),
    fact: { type: "prohibition", action: "modify_reservation" } };
  const validProhibition = admitFixture(negativeInput, [prohibition])[0]!;
  const { candidateDigest: _candidate, ...legacyProhibition } = validProhibition;
  const negativePending = evaluateA3E1(negativeInput, { admittedEvidence: [legacyProhibition] });
  assert.equal(negativePending.verdict, "indeterminate");
  assert.ok(hasRule(negativePending, "constraint_unproven"));
  assert.ok(hasRule(negativePending, "evidence_binding_missing"));
  const proven = evaluateA3E1(negativeInput, { admittedEvidence: [validProhibition, legacyProhibition] });
  assert.equal(proven.verdict, "incompatible");
  assert.ok(hasRule(proven, "scoped_prohibition_conflict"));
  assert.equal(hasRule(proven, "evidence_binding_missing"), false);
});

test("proposal_link: referencias rivales quedan pendientes y citan ambos registros", () => {
  const sin = affirmation();
  const e = effect(sin, "confirm_changes", "confirmation", true);
  e.targetKind = "proposal";
  e.targetRef = "P1";
  const phase = intent(e, "confirm_changes", "confirmation");
  const p1: EvidenceFixture = { ...intent(e, "confirm_changes", "confirmation", "u1", "p1"),
    fact: { type: "proposal_link", proposalRef: "P1", action: "confirm_changes" } };
  const p2: EvidenceFixture = { ...p1, id: "p2",
    source: { kind: "external", ref: "fixture:secondary" },
    fact: { type: "proposal_link", proposalRef: "P2", action: "confirm_changes" } };
  assert.equal(evaluateFixture(sin, [e], [phase, p1]).verdict, "consistent");
  const wrong = evaluateFixture(sin, [e], [phase, p2]);
  assert.equal(wrong.verdict, "indeterminate");
  assert.ok(hasRule(wrong, "proposal_link_unproven"));
  const disputes = [[p1, p2], [p2, p1]].map((items) => evaluateFixture(sin, [e], [phase, ...items]));
  for (const result of disputes) {
    assert.equal(result.verdict, "indeterminate");
    const conflict = result.obligations.find((item) => item.rule === "proposal_link_conflict");
    assert.equal(conflict?.status, "pending");
    assertCitationRecords(conflict?.evidence, [p1, p2]);
    assert.equal(hasRule(result, "affirm_linked_proposal"), false);
  }
  assert.deepEqual(disputes[0], disputes[1]);
  console.log("proposal_link v4: P1+P2=indeterminate/M:proposal_link_conflict con ambas citas y ambos órdenes");
});

test("proposal_link: otra acción o expediente no contamina el grupo", () => {
  const sin = affirmation();
  const e = effect(sin, "confirm_changes", "confirmation", true);
  e.targetKind = "proposal";
  e.targetRef = "P1";
  const input = envelope(sin, [e]);
  const link: EvidenceFixture = { ...intent(e, "confirm_changes", "confirmation", "u1", "p1"),
    fact: { type: "proposal_link", proposalRef: "P1", action: "confirm_changes" } };
  const rival: EvidenceFixture = { ...link, id: "rival",
    fact: { type: "proposal_link", proposalRef: "P2", action: "confirm_changes" } };
  const [phase, valid, foreign] = admitFixture(input, [intent(e, "confirm_changes", "confirmation"), link, rival]);
  if (!phase || !valid || !foreign || foreign.fact.type !== "proposal_link") throw new Error("fixture inválido");
  const variants: EvidenceE1[] = [
    { ...foreign, originalDigest: "other-original" },
    { ...foreign, candidateDigest: "other-candidate" },
    { ...foreign, effectId: "other-effect" },
    { ...foreign, unitId: "other-unit" },
    { ...foreign, fact: { ...foreign.fact, action: "discard_changes" } },
  ];
  for (const item of variants) {
    const result = evaluateA3E1(input, { admittedEvidence: [phase, valid, item] });
    assert.equal(result.verdict, "consistent");
    assert.equal(hasRule(result, "proposal_link_conflict"), false);
  }
});

test("precedencia: disputa relacional aislada queda pendiente y violación independiente prevalece", () => {
  const sin = relationalFixture();
  for (const contradiction of [false, true]) {
    const e = effect(sin, "modify_reservation", contradiction ? "inquiry" : "execution", true);
    const r2 = disjointRelation(e);
    const r1 = structuredClone(r2);
    r1.id = "r1";
    if (r1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
    r1.fact.relatedScope.targetRef = "R1";
    const result = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), r1, r2]);
    assert.equal(result.verdict, contradiction ? "incompatible" : "indeterminate");
    assert.ok(result.obligations.some((item) => item.rule === "relation_scope_conflict" && item.status === "pending"));
    if (contradiction) assert.ok(hasRule(result, "effect_phase_mutability_conflict"));
  }
  console.log("precedencia: disputa=indeterminate; disputa+fase contradictoria=incompatible con pendiente visible");
});

test("fases contradictorias conservan dictamen y citas ordenadas ante permutaciones", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const preparation = intent(e, "modify_reservation", "preparation", "u1", "a-preparation");
  const execution = intent(e, "modify_reservation", "execution", "u1", "b-execution");
  const first = evaluateFixture(sin, [e], [execution, preparation]);
  const second = evaluateFixture(sin, [e], [preparation, execution]);
  assert.equal(first.verdict, "indeterminate");
  assert.deepEqual(first, second);
  assertCitationRecords(first.obligations.find((item) => item.rule === "phase_evidence_conflict")?.evidence,
    [preparation, execution]);
});

test("F06-A: IDs duplicados de otra acción no alteran una confirmación acreditada", () => {
  const sin = affirmation();
  const e = effect(sin, "confirm_changes", "confirmation", true);
  e.targetKind = "proposal";
  e.targetRef = "P1";
  const phase = intent(e, "confirm_changes", "confirmation");
  const link: EvidenceFixture = { ...intent(e, "confirm_changes", "confirmation", "u1", "link"),
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P1" } };
  const foreign: EvidenceFixture[] = ["P8", "P9"].map((proposalRef) => ({
    ...link, id: "duplicate", fact: { type: "proposal_link", action: "discard_changes", proposalRef },
  }));
  const control = evaluateFixture(sin, [e], [phase, link]);
  const result = evaluateFixture(sin, [e], [phase, link, ...foreign]);
  assert.equal(result.verdict, "consistent");
  assert.deepEqual(result, control);
  assert.ok(hasRule(result, "affirm_linked_proposal"));
  assert.ok(hasRule(result, "phase_and_scope_evidenced"));
  console.log("F06-A: duplicados de otra acción=consistent; obligaciones acreditadas conservadas");
});

test("F06-B: IDs duplicados de R8 y R9 no ocultan la mutación inmediata de una consulta R1", () => {
  const sin = query();
  const e = effect(sin, "modify_reservation", "execution", true);
  const foreign = ["R8", "R9"].map((targetRef) => ({
    ...intent(e, "modify_reservation", "execution", "u1", "duplicate"),
    scope: { targetKind: "reservation" as const, targetRef, scopeKeys: [] },
  }));
  const result = evaluateFixture(sin, [e], foreign);
  assert.equal(result.verdict, "incompatible");
  assert.ok(hasRule(result, "ask_exclusive_immediate_mutation"));
  assert.equal(hasRule(result, "integrity_invalid"), false);
  console.log("F06-B: duplicados de R8/R9=incompatible/M:ask_exclusive_immediate_mutation");
});

test("F06-C/G: colisión pertinente de fase queda pendiente en ambos órdenes con citas inequívocas", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const prep = intent(e, "modify_reservation", "preparation", "u1", "duplicate");
  const exec = intent(e, "modify_reservation", "execution", "u1", "duplicate");
  const independent = intent(e, "modify_reservation", "execution", "u1", "independent");
  const results = [[prep, exec], [exec, prep]].map((items) => evaluateFixture(sin, [e], [independent, ...items]));
  for (const result of results) {
    assert.equal(result.verdict, "indeterminate");
    const collision = result.obligations.find((item) => item.rule === "evidence_id_collision");
    assert.equal(collision?.obligation, "F");
    assert.equal(collision?.dimension, "phase");
    assert.equal(collision?.status, "pending");
    assert.equal(collision?.evidence.length, 2);
    assert.equal(new Set(collision?.evidence).size, 2);
    assertCitationRecords(collision?.evidence, [prep, exec]);
    assert.equal(hasRule(result, "phase_and_scope_evidenced"), false);
    assert.equal(hasRule(result, "preparation_vs_execution"), false);
  }
  assert.deepEqual(results[0], results[1]);
  console.log("F06-C/G: fase con ID en disputa=indeterminate/F:evidence_id_collision, dos citas inequívocas");
});

test("F06-D: colisión pertinente no oculta incompatibilidad independiente", () => {
  const sin = query();
  const e = effect(sin, "modify_reservation", "execution", true);
  const prep = intent(e, "modify_reservation", "preparation", "u1", "duplicate");
  const exec = intent(e, "modify_reservation", "execution", "u1", "duplicate");
  const result = evaluateFixture(sin, [e], [prep, exec]);
  assert.equal(result.verdict, "incompatible");
  assert.ok(result.obligations.some((item) => item.rule === "ask_exclusive_immediate_mutation" && item.status === "violated"));
  assert.ok(result.obligations.some((item) => item.rule === "evidence_id_collision" &&
    item.obligation === "F" && item.status === "pending"));
  const instructionSin = instruction();
  const modification = effect(instructionSin, "modify_reservation", "execution", true);
  const disputed = intent(modification, "modify_reservation", "preparation", "u1", "duplicate");
  const other = { ...disputed, source: { kind: "external" as const, ref: "fixture:other" } };
  const independent = intent(modification, "modify_reservation", "preparation", "u1", "independent");
  const preparation = evaluateFixture(instructionSin, [modification], [disputed, other, independent]);
  assert.equal(preparation.verdict, "incompatible");
  assert.ok(preparation.obligations.some((item) => item.rule === "evidence_id_collision" && item.status === "pending"));
  const violation = preparation.obligations.find((item) => item.rule === "preparation_vs_execution");
  assert.equal(violation?.status, "violated");
  assertCitationRecords(violation?.evidence, [independent]);
  console.log("F06-D: consulta mutante=incompatible con F:evidence_id_collision pendiente");
});

test("F06-E: registro ajeno con el mismo ID no invalida prueba y no vuelve ambigua su cita", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const valid = intent(e, "modify_reservation", "execution", "u1", "shared");
  const foreign = intent(e, "cancel_reservation", "execution", "u1", "shared");
  const result = evaluateFixture(sin, [e], [valid, foreign]);
  assert.equal(result.verdict, "consistent");
  assert.deepEqual(result, evaluateFixture(sin, [e], [foreign, valid]));
  assert.equal(hasRule(result, "evidence_id_collision"), false);
  const proof = result.obligations.find((item) => item.rule === "phase_and_scope_evidenced");
  assert.equal(proof?.evidence.length, 1);
  assertCitationRecords(proof?.evidence, [valid]);
  assert.deepEqual(evaluateFixture(sin, [e], [valid]).obligations.find(
    (item) => item.rule === "phase_and_scope_evidenced")?.evidence, proof?.evidence);
  const different = structuredClone(foreign);
  if (different.fact.type !== "unit_intent") throw new Error("fixture inválido");
  different.fact.action = "discard_changes";
  const changed = evaluateFixture(sin, [e], [valid, different]);
  assert.equal(changed.verdict, "consistent");
  assert.deepEqual(changed.obligations.find((item) => item.rule === "phase_and_scope_evidenced")?.evidence, proof?.evidence);
  console.log("F06-E: mismo ID pertinente+ajeno=consistent; cita pertinente identificada por huella");
});

test("F06-F: repetición idéntica no duplica acreditación ni citas", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  e.scopeKeys = ["date", "time"];
  const proof = intent(e, "modify_reservation", "execution");
  const repeated = structuredClone(proof);
  repeated.scope.scopeKeys.reverse();
  const single = evaluateFixture(sin, [e], [proof]);
  const duplicated = evaluateFixture(sin, [e], [proof, structuredClone(proof), repeated]);
  assert.equal(duplicated.verdict, "consistent");
  assert.deepEqual(duplicated, single);
  assert.equal(duplicated.obligations.find((item) => item.rule === "phase_and_scope_evidenced")?.evidence.length, 1);
  console.log("F06-F: repetición idéntica=consistent con una sola cita");
});

test("F06: registros desvinculados con el mismo ID no afectan prueba pertinente", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution", "u1", "shared")])[0]!;
  const variants: EvidenceInputE1[] = [
    { ...proof, originalDigest: "other-original" },
    { ...proof, candidateDigest: "other-candidate" },
    { ...proof, unitId: "absent" },
    { ...proof, effectId: "absent" },
    { ...proof, scope: { ...proof.scope, targetRef: "R9" } },
    { ...proof, source: { kind: "candidate", ref: "candidate-1" } },
  ];
  for (const foreign of variants) {
    const result = evaluateA3E1(input, { admittedEvidence: [proof, foreign] });
    assert.equal(result.verdict, "consistent");
    assert.equal(hasRule(result, "evidence_id_collision"), false);
    assert.ok(hasRule(result, "phase_and_scope_evidenced"));
  }
});

test("F06-G: un ID pertinente compartido entre propuesta y fase deja ambas obligaciones pendientes", () => {
  const sin = affirmation();
  const e = effect(sin, "confirm_changes", "confirmation", true);
  e.targetKind = "proposal";
  e.targetRef = "P1";
  const phase = intent(e, "confirm_changes", "confirmation", "u1", "shared");
  const link: EvidenceFixture = { ...phase,
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P1" } };
  const first = evaluateFixture(sin, [e], [phase, link]);
  const second = evaluateFixture(sin, [e], [link, phase]);
  assert.equal(first.verdict, "indeterminate");
  assert.deepEqual(first, second);
  assert.ok(first.obligations.some((item) => item.obligation === "M" && item.dimension === "proposal-link" &&
    item.rule === "evidence_id_collision" && item.status === "pending"));
  assert.ok(first.obligations.some((item) => item.obligation === "F" && item.dimension === "phase" &&
    item.rule === "evidence_id_collision" && item.status === "pending"));
  assert.equal(hasRule(first, "affirm_linked_proposal"), false);
  assert.equal(hasRule(first, "phase_and_scope_evidenced"), false);
});

test("F06: colisiones pertinentes en relación y prohibición no acreditan unilateralmente", () => {
  const relational = relationalFixture();
  const operation = effect(relational, "modify_reservation", "execution", true);
  const r2 = disjointRelation(operation);
  const r1 = structuredClone(r2);
  if (r1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  r1.fact.relatedScope.targetRef = "R1";
  const relationResult = evaluateFixture(relational, [operation], [
    intent(operation, "modify_reservation", "execution"), r2, r1,
  ]);
  assert.equal(relationResult.verdict, "indeterminate");
  assert.ok(relationResult.obligations.some((item) => item.obligation === "D" &&
    item.dimension === "relation-applicability" && item.rule === "evidence_id_collision"));
  assert.equal(hasRule(relationResult, "relation_scope_disjoint_evidenced"), false);

  const sin = instruction();
  sin.message = "No modifica la reserva";
  sin.units[0]!.predicate = "modifica";
  sin.units[0]!.polarity = "negative";
  sin.units[0]!.evidence = [{ field: "predicate", span: "modifica" },
    { field: "polarity", span: "No" }, { field: "referent", span: "la reserva" }];
  const e = effect(sin, "modify_reservation", "execution", true);
  const prohibition: EvidenceFixture = { ...intent(e, "modify_reservation", "execution", "u1", "duplicate"),
    fact: { type: "prohibition", action: "modify_reservation" } };
  const other: EvidenceFixture = { ...prohibition, source: { kind: "external", ref: "fixture:other" } };
  const restrictionResult = evaluateFixture(sin, [e], [prohibition, other]);
  assert.equal(restrictionResult.verdict, "indeterminate");
  assert.ok(restrictionResult.obligations.some((item) => item.obligation === "M" &&
    item.dimension === "prohibition" && item.rule === "evidence_id_collision"));
  assert.equal(hasRule(restrictionResult, "scoped_prohibition_conflict"), false);
  const independent = { ...prohibition, id: "independent" };
  const independentlyProven = evaluateFixture(sin, [e], [prohibition, other, independent]);
  assert.equal(independentlyProven.verdict, "incompatible");
  assert.ok(independentlyProven.obligations.some((item) => item.rule === "evidence_id_collision" &&
    item.dimension === "prohibition" && item.status === "pending"));
  const violation = independentlyProven.obligations.find((item) => item.rule === "scoped_prohibition_conflict");
  assert.equal(violation?.status, "violated");
  assertCitationRecords(violation?.evidence.filter((citation) => citation.startsWith("[")), [independent]);
});

test("F06: un ID pertinente compartido entre efectos no acredita ninguno unilateralmente", () => {
  const sin = instruction();
  const first = effect(sin, "modify_reservation", "execution", true, "u1", "e1");
  const second = effect(sin, "modify_reservation", "execution", true, "u1", "e2");
  const result = evaluateFixture(sin, [first, second], [
    intent(first, "modify_reservation", "execution", "u1", "shared"),
    intent(second, "modify_reservation", "execution", "u1", "shared"),
  ]);
  assert.equal(result.verdict, "indeterminate");
  for (const effectId of ["e1", "e2"]) {
    assert.ok(result.obligations.some((item) => item.effectId === effectId && item.obligation === "F" &&
      item.rule === "evidence_id_collision" && item.status === "pending"));
  }
  assert.equal(hasRule(result, "phase_and_scope_evidenced"), false);
});

test("F06-H: integridad del original y referencias de candidata siguen bloqueando el expediente", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const invalidOriginal = structuredClone(input);
  invalidOriginal.original.payload.message += " ";
  const invalidUnit = structuredClone(input);
  invalidUnit.candidate.effects[0]!.grounds[0]!.unitRef.unitId = "absent";
  const invalidReference = structuredClone(input);
  invalidReference.candidate.effects[0]!.grounds[0]!.unitRef.originalDigest = "other";
  const duplicateEffect = structuredClone(input);
  duplicateEffect.candidate.effects.push(structuredClone(duplicateEffect.candidate.effects[0]!));
  for (const invalid of [invalidOriginal, invalidUnit, invalidReference, duplicateEffect]) {
    const first = intent(invalid.candidate.effects[0]!, "modify_reservation", "execution", "u1", "duplicate");
    const second = intent(invalid.candidate.effects[0]!, "modify_reservation", "preparation", "u1", "duplicate");
    const result = evaluateA3E1(invalid, { admittedEvidence: admitFixture(invalid, [first, second]) });
    assert.equal(result.verdict, "indeterminate");
    assert.deepEqual(result.obligations.map((item) => item.rule), ["integrity_invalid"]);
  }
});

function evidencePermutations<T>(items: readonly T[]): T[][] {
  const rotations = items.map((_, index) => [...items.slice(index), ...items.slice(0, index)]);
  return [...rotations, ...rotations.map((rotation) => [...rotation].reverse())];
}

test("F07/P05/P06: preparación utilizable prevalece sobre fases disputadas, no sobre contradicción utilizable", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const preparation = intent(e, "modify_reservation", "preparation", "u1", "independent");
  const disputedPreparation = intent(e, "modify_reservation", "preparation", "u1", "duplicate");
  const disputedExecution = intent(e, "modify_reservation", "execution", "u1", "duplicate");
  const control = evaluateFixture(sin, [e], [preparation]);
  assert.equal(control.verdict, "incompatible");
  assert.ok(hasRule(control, "preparation_vs_execution"));
  const items = [preparation, disputedPreparation, disputedExecution];
  const first = evaluateFixture(sin, [e], items);
  for (const permutation of evidencePermutations(items)) {
    const result = evaluateFixture(sin, [e], permutation);
    assert.deepEqual(result, first);
    assert.equal(result.verdict, "incompatible");
    const collision = result.obligations.find((item) => item.rule === "evidence_id_collision");
    assert.equal(collision?.status, "pending");
    assertCitationRecords(collision?.evidence, [disputedPreparation, disputedExecution]);
    const violation = result.obligations.find((item) => item.rule === "preparation_vs_execution");
    assert.equal(violation?.status, "violated");
    assertCitationRecords(violation?.evidence, [preparation]);
    assert.equal(hasRule(result, "phase_evidence_conflict"), false);
  }
  const execution = intent(e, "modify_reservation", "execution", "u1", "usable-execution");
  const conflict = evaluateFixture(sin, [e], [...items, execution]);
  assert.equal(conflict.verdict, "indeterminate");
  assert.ok(hasRule(conflict, "evidence_id_collision"));
  assert.equal(hasRule(conflict, "preparation_vs_execution"), false);
  const semantic = conflict.obligations.find((item) => item.rule === "phase_evidence_conflict");
  assert.equal(semantic?.status, "pending");
  assertCitationRecords(semantic?.evidence, [preparation, execution]);
  console.log("F07/P05/P06: incompatible con preparación utilizable; execution utilizable conserva conflicto semántico");
});

test("F08/P07: citas canónicas distinguen sufijos literales y delimitadores, independientemente del contexto", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const first = intent(e, "modify_reservation", "execution", "u1", "id:#@[x]\"\\");
  first.source = { kind: "experiment_controlled", ref: "fixture:#@[source]\"\\" };
  const control = evaluateFixture(sin, [e], [first]);
  const firstCitation = control.obligations.find((item) => item.rule === "phase_and_scope_evidenced")?.evidence[0];
  assert.ok(firstCitation);
  const digest = citationRecord(firstCitation).digest;
  const irrelevant = structuredClone(first);
  if (irrelevant.fact.type !== "unit_intent") throw new Error("fixture inválido");
  irrelevant.fact.action = "cancel_reservation";
  const withIrrelevant = evaluateFixture(sin, [e], [first, irrelevant]);
  assert.deepEqual(withIrrelevant, control);
  const literal = structuredClone(first);
  literal.id = `${first.id}@sha256:${digest}`;
  const result = evaluateFixture(sin, [e], [first, irrelevant, literal]);
  assert.equal(result.verdict, "consistent");
  const citations = result.obligations.find((item) => item.rule === "phase_and_scope_evidenced")?.evidence;
  assertCitationRecords(citations, [first, literal]);
  assert.equal(new Set(citations).size, 2);
  assert.ok(citations?.includes(firstCitation));
  assert.deepEqual(result, evaluateFixture(sin, [e], [literal, irrelevant, first]));
  console.log("F08/P07: citas distintas y estables con sufijos y delimitadores literales");
});

test("F09: proposal_link sobre reservation no contamina el vínculo acreditado de P1", () => {
  const sin = affirmation();
  const proposal = effect(sin, "confirm_changes", "confirmation", true, "u1", "proposal");
  proposal.targetKind = "proposal";
  proposal.targetRef = "P1";
  const reservation = effect(sin, "confirm_changes", "confirmation", true, "u1", "reservation");
  const p1: EvidenceFixture = { ...intent(proposal, "confirm_changes", "confirmation", "u1", "shared"),
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P1" } };
  const inapplicable: EvidenceFixture = { ...intent(reservation, "confirm_changes", "confirmation", "u1", "shared"),
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P1" } };
  const proof = [
    intent(proposal, "confirm_changes", "confirmation", "u1", "phase-proposal"),
    intent(reservation, "confirm_changes", "confirmation", "u1", "phase-reservation"), p1,
  ];
  const control = evaluateFixture(sin, [proposal, reservation], proof);
  const result = evaluateFixture(sin, [proposal, reservation], [...proof, inapplicable]);
  assert.equal(result.verdict, "indeterminate");
  assert.deepEqual(result, control);
  const proposalObligation = result.obligations.find((item) =>
    item.effectId === "proposal" && item.unitIds.includes("u1") && item.dimension === "proposal-link");
  assert.equal(proposalObligation?.rule, "affirm_linked_proposal");
  assert.equal(proposalObligation?.status, "satisfied");
  assertCitationRecords(proposalObligation?.evidence, [p1]);
  const reservationObligation = result.obligations.find((item) =>
    item.effectId === "reservation" && item.unitIds.includes("u1") && item.dimension === "proposal-link");
  assert.equal(reservationObligation?.rule, "proposal_link_unproven");
  assert.equal(reservationObligation?.status, "pending");
  assert.equal(hasRule(result, "evidence_id_collision"), false);
  console.log("F09: P1 conserva affirm_linked_proposal; reservation conserva proposal_link_unproven");
});

test("P01: evidencia ajena no altera dictamen, obligaciones ni citas con y sin prueba", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution", "u1", "shared")])[0]!;
  const unrelated: EvidenceInputE1[] = [
    { ...proof, fact: { type: "unit_intent", action: "cancel_reservation", phase: "execution" } },
    { ...proof, scope: { ...proof.scope, targetRef: "R9" } },
    { ...proof, originalDigest: "other-original" },
    { ...proof, candidateDigest: "other-candidate" },
    { ...proof, unitId: "absent" },
    { ...proof, effectId: "absent" },
  ];
  for (const accepted of [[], [proof]]) {
    const expected = evaluateA3E1(input, { admittedEvidence: accepted });
    for (const foreign of unrelated) {
      assert.deepEqual(evaluateA3E1(input, { admittedEvidence: [...accepted, foreign] }), expected);
    }
    for (const permutation of evidencePermutations(unrelated)) {
      assert.deepEqual(evaluateA3E1(input, { admittedEvidence: [...accepted, ...permutation] }), expected);
    }
  }
});

test("P02: rotaciones e inversiones conservan obligaciones y citas utilizables, disputadas y contradictorias", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const execution = intent(e, "modify_reservation", "execution", "u1", "execution");
  const secondExecution = intent(e, "modify_reservation", "execution", "u1", "second");
  const preparation = intent(e, "modify_reservation", "preparation", "u1", "preparation");
  const disputedPreparation = intent(e, "modify_reservation", "preparation", "u1", "duplicate");
  const disputedExecution = intent(e, "modify_reservation", "execution", "u1", "duplicate");
  for (const items of [
    [execution, secondExecution],
    [execution, preparation],
    [preparation, disputedPreparation, disputedExecution],
    [preparation, execution, disputedPreparation, disputedExecution],
  ]) {
    const baseline = evaluateFixture(sin, [e], items);
    for (const permutation of evidencePermutations(items)) {
      assert.deepEqual(evaluateFixture(sin, [e], permutation), baseline);
    }
  }
});

test("P03: duplicados con claves permutadas, incluso relatedScope, conservan una sola cita", () => {
  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  e.scopeKeys = ["date", "time"];
  const phase = intent(e, "modify_reservation", "execution");
  const relation = disjointRelation(e);
  if (relation.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  relation.fact.relatedScope.scopeKeys = ["area", "date"];
  const repeated = structuredClone(relation);
  repeated.scope.scopeKeys.reverse();
  if (repeated.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  repeated.fact.relatedScope.scopeKeys.reverse();
  const baseline = evaluateFixture(sin, [e], [phase, relation]);
  const result = evaluateFixture(sin, [e], [phase, repeated, relation, structuredClone(repeated)]);
  assert.equal(result.verdict, "consistent");
  assert.deepEqual(result, baseline);
  assertCitationRecords(result.obligations.find((item) => item.rule === "relation_scope_disjoint_evidenced")?.evidence,
    [relation]);
});

test("P04: referencias y alcances disputados no refutan ni acreditan la prueba utilizable", () => {
  const affirmative = affirmation();
  const confirm = effect(affirmative, "confirm_changes", "confirmation", true);
  confirm.targetKind = "proposal";
  confirm.targetRef = "P1";
  const goodLink: EvidenceFixture = { ...intent(confirm, "confirm_changes", "confirmation", "u1", "good"),
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P1" } };
  const d1 = { ...goodLink, id: "duplicate" };
  const d2: EvidenceFixture = { ...d1,
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P2" } };
  const proposal = evaluateFixture(affirmative, [confirm], [
    intent(confirm, "confirm_changes", "confirmation"), goodLink, d1, d2,
  ]);
  assert.equal(proposal.verdict, "indeterminate");
  assert.ok(hasRule(proposal, "evidence_id_collision"));
  assert.equal(hasRule(proposal, "proposal_link_conflict"), false);
  assert.equal(hasRule(proposal, "affirm_linked_proposal"), false);

  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const goodRelation = disjointRelation(e);
  goodRelation.id = "good";
  const dr2 = disjointRelation(e);
  dr2.id = "duplicate";
  const dr1 = structuredClone(dr2);
  if (dr1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  dr1.fact.relatedScope.targetRef = "R1";
  const relational = evaluateFixture(sin, [e], [intent(e, "modify_reservation", "execution"), goodRelation, dr1, dr2]);
  assert.equal(relational.verdict, "indeterminate");
  assert.ok(hasRule(relational, "evidence_id_collision"));
  assert.equal(hasRule(relational, "relation_scope_conflict"), false);
  assert.equal(hasRule(relational, "relation_scope_disjoint_evidenced"), false);
});

test("P04/P05: contraparte de otro efecto no participa en la fase local", () => {
  const sin = instruction();
  const first = effect(sin, "modify_reservation", "execution", true, "u1", "e1");
  const second = effect(sin, "modify_reservation", "execution", true, "u1", "e2");
  const independent = intent(first, "modify_reservation", "preparation", "u1", "independent");
  const disputedFirst = intent(first, "modify_reservation", "preparation", "u1", "shared");
  const disputedSecond = intent(second, "modify_reservation", "execution", "u1", "shared");
  const secondProof = intent(second, "modify_reservation", "execution", "u1", "second-proof");
  const result = evaluateFixture(sin, [first, second], [independent, disputedFirst, disputedSecond, secondProof]);
  assert.equal(result.verdict, "incompatible");
  const violation = result.obligations.find((item) => item.effectId === "e1" && item.rule === "preparation_vs_execution");
  assert.equal(violation?.status, "violated");
  assertCitationRecords(violation?.evidence, [independent]);
  for (const effectId of ["e1", "e2"]) {
    assert.ok(result.obligations.some((item) => item.effectId === effectId &&
      item.rule === "evidence_id_collision" && item.status === "pending"));
    assert.equal(result.obligations.some((item) => item.effectId === effectId && item.rule === "phase_evidence_conflict"), false);
  }
  assert.equal(result.obligations.some((item) => item.effectId === "e2" && item.rule === "phase_and_scope_evidenced"), false);
});

test("P05: prohibición y consulta mutante preservan violaciones independientes sin citar la disputa", () => {
  const sin = instruction();
  sin.message = "No modifica la reserva";
  sin.units[0]!.predicate = "modifica";
  sin.units[0]!.polarity = "negative";
  sin.units[0]!.evidence = [{ field: "predicate", span: "modifica" },
    { field: "polarity", span: "No" }, { field: "referent", span: "la reserva" }];
  const e = effect(sin, "modify_reservation", "execution", true);
  const prohibition: EvidenceFixture = { ...intent(e, "modify_reservation", "execution", "u1", "duplicate"),
    fact: { type: "prohibition", action: "modify_reservation" } };
  const other: EvidenceFixture = { ...prohibition, source: { kind: "external", ref: "fixture:other" } };
  const independent = { ...prohibition, id: "independent" };
  const items = [prohibition, other, independent];
  const result = evaluateFixture(sin, [e], items);
  for (const permutation of evidencePermutations(items)) {
    assert.deepEqual(evaluateFixture(sin, [e], permutation), result);
  }
  assert.equal(result.verdict, "incompatible");
  assert.ok(hasRule(result, "evidence_id_collision"));
  const violation = result.obligations.find((item) => item.rule === "scoped_prohibition_conflict");
  assert.equal(violation?.status, "violated");
  assertCitationRecords(violation?.evidence.filter((citation) => citation.startsWith("[")), [independent]);
  const querySin = query();
  const operation = effect(querySin, "modify_reservation", "execution", true);
  const prep = intent(operation, "modify_reservation", "preparation", "u1", "duplicate");
  const execute = intent(operation, "modify_reservation", "execution", "u1", "duplicate");
  const ask = evaluateFixture(querySin, [operation], [prep, execute]);
  assert.equal(ask.verdict, "incompatible");
  assert.ok(hasRule(ask, "evidence_id_collision"));
  const askViolation = ask.obligations.find((item) => item.rule === "ask_exclusive_immediate_mutation");
  assert.equal(askViolation?.status, "violated");
  assert.ok(askViolation?.evidence.every((citation) => citation.startsWith("SIN:")));
});

test("P06: contradicciones utilizables de propuesta y relación sobreviven a colisiones independientes", () => {
  const affirmative = affirmation();
  const confirm = effect(affirmative, "confirm_changes", "confirmation", true);
  confirm.targetKind = "proposal";
  confirm.targetRef = "P1";
  const link: EvidenceFixture = { ...intent(confirm, "confirm_changes", "confirmation", "u1", "p1"),
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P1" } };
  const rival: EvidenceFixture = { ...link, id: "p2",
    fact: { type: "proposal_link", action: "confirm_changes", proposalRef: "P2" } };
  const d1 = { ...link, id: "duplicate" };
  const d2 = { ...rival, id: "duplicate" };
  const proposalItems = [intent(confirm, "confirm_changes", "confirmation"), link, rival, d1, d2];
  const proposal = evaluateFixture(affirmative, [confirm], proposalItems);
  for (const permutation of evidencePermutations(proposalItems)) {
    assert.deepEqual(evaluateFixture(affirmative, [confirm], permutation), proposal);
  }
  assert.equal(proposal.verdict, "indeterminate");
  assert.ok(hasRule(proposal, "evidence_id_collision"));
  assertCitationRecords(proposal.obligations.find((item) => item.rule === "proposal_link_conflict")?.evidence,
    [link, rival]);
  assert.equal(hasRule(proposal, "affirm_linked_proposal"), false);

  const sin = relationalFixture();
  const e = effect(sin, "modify_reservation", "execution", true);
  const r2 = disjointRelation(e);
  r2.id = "r2";
  const r1 = structuredClone(r2);
  r1.id = "r1";
  if (r1.fact.type !== "relation_scope_disjoint") throw new Error("fixture inválido");
  r1.fact.relatedScope.targetRef = "R1";
  const dr1 = { ...r1, id: "duplicate" };
  const dr2 = { ...r2, id: "duplicate" };
  const relationItems = [intent(e, "modify_reservation", "execution"), r1, r2, dr1, dr2];
  const relational = evaluateFixture(sin, [e], relationItems);
  for (const permutation of evidencePermutations(relationItems)) {
    assert.deepEqual(evaluateFixture(sin, [e], permutation), relational);
  }
  assert.equal(relational.verdict, "indeterminate");
  assert.ok(hasRule(relational, "evidence_id_collision"));
  assertCitationRecords(relational.obligations.find((item) => item.rule === "relation_scope_conflict")?.evidence,
    [r1, r2]);
  assert.equal(hasRule(relational, "relation_scope_disjoint_evidenced"), false);
});

test("P08: integridad y vinculación de candidata, original y fundamentos se preservan", () => {
  const sin = instruction();
  const e = effect(sin, "modify_reservation", "execution", true);
  const input = envelope(sin, [e]);
  const proof = admitFixture(input, [intent(e, "modify_reservation", "execution")])[0]!;
  assert.equal(evaluateA3E1(input, { admittedEvidence: [proof] }).verdict, "consistent");
  const changedCandidate = structuredClone(input);
  changedCandidate.candidate.effects[0]!.mutates = "unknown";
  const stale = evaluateA3E1(changedCandidate, { admittedEvidence: [proof] });
  assert.equal(stale.verdict, "indeterminate");
  assert.ok(hasRule(stale, "phase_unproven"));
  assert.ok(hasRule(stale, "mutability_unproven"));
  const changedOriginal = structuredClone(input);
  changedOriginal.original.payload.message += " ";
  const changedGround = structuredClone(input);
  changedGround.candidate.effects[0]!.grounds[0]!.unitRef.originalDigest = "other";
  for (const invalid of [changedOriginal, changedGround]) {
    const result = evaluateA3E1(invalid, { admittedEvidence: [proof] });
    assert.equal(result.verdict, "indeterminate");
    assert.deepEqual(result.obligations.map((item) => item.rule), ["integrity_invalid"]);
  }
});
