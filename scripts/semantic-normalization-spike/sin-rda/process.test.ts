// Path: scripts/semantic-normalization-spike/sin-rda/process.test.ts
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  captureVersion, hash, instrument, lateralVersion, lifecycleVersion, projectLateralDocument, sinInstrumentSha256, writePoint,
} from "../../../lib/experimental/sinRda/capture";
import { decideCreateLateral } from "../../../lib/handlers/pipeline/createLateralDecision";
import { publishEvidence, readEvidence } from "../../../lib/experimental/sinRda/spool";
import { makeSin, makeUnit } from "../sin-v2/fixtures";
import { runPilotCommand } from "./cli";
import { evaluateCapture, parseCapture } from "./process";

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 8, 0, seconds)).toISOString();

function fixture() {
  const turn = { hotelId: hash("hotel"), conversationId: hash("conversation"), turnId: hash("guest") };
  const sourceRef = turn.turnId;
  const key = hash(JSON.stringify([turn.hotelId, turn.conversationId, sourceRef, instrument]));
  const before = {
    updatedAt: at(0), lastCategory: "reservation", activeFlow: "reservation", desiredAction: "create",
    conversationFocus: { domain: "reservation", subFlow: "create", active: true },
    activeReservationContext: { kind: "draft", phase: "collecting" },
    reservationSlots: { checkIn: "2027-02-01", checkOut: "2027-02-03", numGuests: 2, locale: "spa" },
  };
  const after = { ...before, updatedAt: at(4), lastCategory: "amenities_info" };
  const anchor = projectLateralDocument(before);
  const decisionId = `${key}.1`;
  const operationId = `${key}.2`;
  const plan = decideCreateLateral({
    createContext: true, activeCreateFlow: true, focus: "create", missingField: "roomType",
    dominantDomain: "faq", reservationData: { slot: false, extractedGuestName: false, nameLike: false, orderedDates: false },
    lockCompatible: false, exclusions: { modify: false, nearby: false, event: false, pricing: false, eventFollowup: false, visual: false },
    failsafeCategory: "amenities_info",
  }, "mhFlowGraph.plan", { revision: "fixture", turn: "guest", object: "conversation" });
  const capture = {
    version: captureVersion, instrument, key, turn, sourceRef, recordedAt: at(3), historyStatus: "available",
    input: { caseId: key, message: "¿Hay wifi?", allowedContext: "[]" },
    inputTruncated: false, before: {}, coverage: "focal_decision_observed", truncated: false,
    lateral: { version: lateralVersion, anchor, finishedAt: at(5), priorUnprojectedWrite: false },
    events: [
      { id: decisionId, event: "decision", point: "createLateralPlan", fields: {
        author: "mhFlowGraph.plan", rule: "createLateralAdmission", version: 2, kind: plan.kind, kb: plan.kb,
        onKbMiss: plan.onKbMiss, categoryPatchEligible: plan.categoryPatchEligible, conditions: plan.evidence!.conditions,
        missingField: "roomType",
      } },
      { id: operationId, event: "state-request", point: writePoint, operationId, fields: {
        facets: {}, updatedAt: at(4), lateral: {
          decisionId, category: "amenities_info", set: ["conversationId", "hotelId", "lastCategory", "updatedAt", "updatedBy"],
          unset: [], protectedSet: [], protectedUnset: [],
        },
      } },
      { id: `${key}.3`, event: "state-result", point: writePoint, operationId, fields: {
        outcome: "modified", matchedCount: 1, modifiedCount: 1, upsertedCount: 0,
      } },
      { id: `${key}.4`, event: "decision-outcome", point: "createLateralPlan", fields: {
        decisionId, outcome: "kb", kb: "accepted", category: "amenities_info", categoryRequested: true, patchResult: "acknowledged",
      } },
    ],
  };
  const observation = { turn: { ...turn }, sourceRef, source: "conv_state", artifactSha256: hash("private record") };
  const pair = {
    version: lateralVersion, captureKey: key, turn: { ...turn }, sourceRef, executableRevision: "a".repeat(40),
    window: { provenanceRef: "fixture-custody", startedAt: at(1), finishedAt: at(7), isolation: "exclusive" },
    before: { ...observation, id: "read-before", role: "before", at: at(2), state: structuredClone(anchor) },
    after: { ...observation, id: "read-after", role: "after", at: at(6), state: projectLateralDocument(after) },
  };
  return { capture, pair };
}

describe("admisión offline del lateral", () => {
  it("correlaciona el efecto y acredita el par sin original SIN", () => {
    const { capture, pair } = fixture();
    const report = evaluateCapture(parseCapture(capture), undefined, pair);
    assert.partialDeepStrictEqual(report, {
      operationalAuthorization: false, originalStatus: "unavailable",
      lateral: { status: "linked", writeOutcome: "modified", originalStatus: "pending",
        snapshots: { status: "observed", effect: true, fields: {
          reservationSlots: "conserved", createDraftRevision: "absent", lastCategory: "changed",
        } } },
    });
    assert.equal(report.evaluations.length, 1);
    assert.partialDeepStrictEqual(report.evaluations[0], {
      candidate: { phase: "unknown", requested: {}, application: "applied",
        before: { activeReservationContext: { status: "known", value: { kind: "draft", status: "collecting" } } } },
      audit: { verdict: "indeterminate", operationalAuthorization: false, rejectedEvidence: [] },
    });
    assert.deepEqual(report.evaluations[0].candidate.requested, {});
    const reasons = report.evaluations[0].audit.obligations.map(obligation => obligation.reason);
    assert.ok(reasons.includes("own_original_required"));
    assert.ok(reasons.includes("conservation_attested"));
  });

  for (const dimension of ["hotelId", "conversationId", "turnId", "sourceRef", "captureKey", "order", "anchor"] as const) {
    it(`rechaza observaciones cruzadas o incompatibles por ${dimension}`, () => {
      const { capture, pair } = fixture();
      if (dimension === "order") pair.after.at = at(4);
      else if (dimension === "anchor") pair.before.state.updatedAt = at(1);
      else if (dimension === "captureKey") pair.captureKey = hash("different capture");
      else if (dimension === "sourceRef") pair.after.sourceRef = hash("different source");
      else pair.after.turn = { ...pair.after.turn, [dimension]: hash("different object") };
      assert.equal(evaluateCapture(parseCapture(capture), undefined, pair).lateral?.snapshots?.status, "rejected");
    });
  }

  for (const dimension of ["decision", "receipt", "outcome", "request", "cross", "unordered", "truncated"] as const) {
    it(`deja pendiente la cadena con evidencia ${dimension}`, () => {
      const { capture, pair } = fixture();
      const [decision, request, receipt, outcome] = capture.events;
      const duplicate = { decision, receipt, outcome, request };
      if (dimension === "truncated") capture.truncated = true;
      else if (dimension === "cross") request.fields.lateral!.decisionId = `${hash("another turn")}.1`;
      else if (dimension === "unordered") capture.events = [decision, receipt, request, outcome];
      else capture.events.push(structuredClone(duplicate[dimension]));
      capture.events.forEach((event, index) => { event.id = `${capture.key}.${index + 1}`; });
      const report = evaluateCapture(parseCapture(capture), undefined, pair);
      assert.equal(report.lateral?.status, "uncertain");
      assert.equal(report.evaluations.length, 0);
    });
  }

  it("distingue recibos ambiguos y lecturas incompletas de ausencia acreditada", () => {
    const { capture, pair } = fixture();
    capture.events[2].fields.modifiedCount = undefined;
    delete pair.after.state.fields.createDraftRevision;
    const report = evaluateCapture(parseCapture(capture), undefined, pair);
    assert.partialDeepStrictEqual(report.lateral, {
      status: "linked", writeOutcome: "uncertain",
      snapshots: { effect: false, fields: { createDraftRevision: "unknown", reservationSlots: "conserved" } },
    });
    assert.equal(report.evaluations[0].candidate.application, "unknown");
  });

  it("separa el estado observado por turno del efecto cuando hay otro escritor", () => {
    const { capture, pair } = fixture();
    capture.events.push({
      ...structuredClone(capture.events[1]), id: `${capture.key}.5`, operationId: `${capture.key}.5`,
      fields: { facets: {}, updatedAt: at(5) },
    });
    const report = evaluateCapture(parseCapture(capture), undefined, pair);
    assert.partialDeepStrictEqual(report.lateral?.snapshots, { status: "observed", effect: false });
    assert.equal(report.evaluations[0].candidate.before.activeFlow.status, "unknown");
    pair.window.isolation = "competing_writer";
    assert.equal(evaluateCapture(parseCapture(capture), undefined, pair).lateral?.snapshots?.status, "uncertain");
  });

  it("mantiene pendiente la atribución si hubo una escritura antes del plan", () => {
    const { capture, pair } = fixture();
    capture.lateral.priorUnprojectedWrite = true;
    assert.partialDeepStrictEqual(evaluateCapture(parseCapture(capture), undefined, pair).lateral?.snapshots,
      { status: "observed", effect: false });
  });

  for (const dimension of ["version", "category", "draft"] as const) {
    it(`detecta un posterior discordante en ${dimension}`, () => {
      const { capture, pair } = fixture();
      if (dimension === "version") pair.after.state.updatedAt = at(5);
      if (dimension === "category") {
        pair.after.state.category = "checkin_info";
        pair.after.state.fields.lastCategory = { status: "known", type: "string", digest: hash(JSON.stringify("checkin_info")) };
      }
      if (dimension === "draft") pair.after.state.fields.reservationSlots = { status: "known", type: "object", digest: hash("different slots") };
      assert.partialDeepStrictEqual(evaluateCapture(parseCapture(capture), undefined, pair).lateral?.snapshots, {
        status: "uncertain", reason: "snapshot_disagrees_with_effect",
      });
    });
  }

  for (const [field, projection, discordant] of [
    ["conversationFocus", "focus", { domain: "reservation", action: "modify" }],
    ["activeReservationContext", "activeReservationContext", { kind: "reservation", status: "confirmed" }],
  ] as const) {
    for (const [name, value] of [["null", null], ["objeto discordante", discordant]] as const) {
      it(`rechaza ${name} para ${field} con huella conservada`, () => {
        const { capture, pair } = fixture();
        Object.assign(pair.after.state.rda, { [projection]: value });
        const report = evaluateCapture(parseCapture(capture), undefined, pair);
        assert.equal(report.lateral?.snapshots?.status, "rejected");
        assert.equal(report.evaluations[0].candidate.after[field].status, "unknown");
        assert.deepEqual(report.evaluations[0].candidate.conserved, []);
      });
    }
  }

  it("distingue facetas estructuradas nulas, ausentes y sin proyección", () => {
    const { capture, pair } = fixture();
    const nullObservation = projectLateralDocument({ conversationFocus: null });
    for (const observation of [capture.lateral.anchor, pair.before.state, pair.after.state]) {
      observation.fields.conversationFocus = nullObservation.fields.conversationFocus;
      observation.rda.focus = null;
      observation.fields.activeReservationContext = { status: "absent" };
      observation.rda.activeReservationContext = undefined;
    }
    let report = evaluateCapture(parseCapture(capture), undefined, pair);
    assert.partialDeepStrictEqual(report.lateral?.snapshots, {
      status: "observed", fields: { conversationFocus: "conserved", activeReservationContext: "absent" },
    });
    assert.deepEqual(report.evaluations[0].candidate.after.conversationFocus, { status: "known", value: null });
    assert.deepEqual(report.evaluations[0].candidate.after.activeReservationContext, { status: "absent" });

    pair.after.state.rda.focus = undefined;
    report = evaluateCapture(parseCapture(capture), undefined, pair);
    assert.partialDeepStrictEqual(report.lateral?.snapshots, {
      status: "observed", fields: { conversationFocus: "conserved" },
    });
    assert.deepEqual(report.evaluations[0].candidate.after.conversationFocus, { status: "unknown" });
  });

  it("rechaza referencias discordantes para un contexto con huella conservada", () => {
    const { capture, pair } = fixture();
    pair.after.state.rda.activeReservationRef = hash("different reservation");
    pair.after.state.rda.referenceAbsent = false;
    const report = evaluateCapture(parseCapture(capture), undefined, pair);
    assert.equal(report.lateral?.snapshots?.status, "rejected");
    assert.deepEqual(report.evaluations[0].candidate.conserved, []);
  });

  it("admite el original propio y conserva las obligaciones de propósito pendientes", () => {
    const { capture, pair } = fixture();
    const { message, allowedContext } = capture.input;
    const generation = {
      format: "sin-interactive-generation-result-v1", status: "valid",
      caseId: capture.key, inputSha256: hash(JSON.stringify([message, allowedContext])),
      instrumentSha256: sinInstrumentSha256,
      output: makeSin(message, [makeUnit("u1", "ask", "Hay wifi", "neutral", null, "absent")]),
    };
    const parsed = parseCapture(capture);
    const report = evaluateCapture(parsed, generation, pair);
    assert.equal(report.originalStatus, "available");
    assert.partialDeepStrictEqual(report.evaluations[0].audit, {
      verdict: "indeterminate", operationalAuthorization: false,
      obligations: [{ reason: "change_not_declared" }, { reason: "phase_unknown" }],
    });
    for (const conflicting of [{ caseId: hash("other") }, { instrumentSha256: hash("other") },
      { inputSha256: hash("other") }, { output: { ...generation.output, message: "¿Hay té?" } }]) {
      assert.equal(evaluateCapture(parsed, { ...generation, ...conflicting }, pair).originalStatus, "unavailable");
    }
  });

  it("lee por CLI el par explícito en el directorio privado", async () => {
    const { capture, pair } = fixture();
    const directory = await mkdtemp(join(tmpdir(), "sin-rda-process-"));
    const name = "reads.observations.json";
    try {
      await publishEvidence(directory, `${capture.key}.capture.json`, capture);
      await publishEvidence(directory, name, pair);
      await assert.rejects(runPilotCommand(["evaluate", directory, capture.key, `../${name}`]), /Usage/);
      await runPilotCommand(["export-input", directory, capture.key]);
      assert.deepEqual(await readEvidence(join(directory, `${capture.key}.input.json`)), capture.input);
      await runPilotCommand(["evaluate", directory, capture.key, name]);
      assert.partialDeepStrictEqual(await readEvidence(join(directory, `${capture.key}.report.json`)), {
        lateral: { snapshots: { status: "observed", effect: true }, originalStatus: "pending" },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("admite la captura histórica y mantiene pendiente un artefacto ausente", () => {
    const { capture } = fixture();
    assert.equal(evaluateCapture(parseCapture(capture)).lateral?.snapshots?.status, "pending");
    const historical = { ...capture, lateral: undefined, events: [] };
    const report = evaluateCapture(parseCapture(historical), { status: "valid", caseId: hash("other input") });
    assert.equal(Object.hasOwn(report, "lateral"), false);
    assert.equal(report.originalStatus, "unavailable");
    assert.equal(report.operationalAuthorization, false);
  });
});

const lifecycleAttempt = "77000000-0000-4000-8000-000000000001";
const revision = "a".repeat(40);

function lifecycleFixture() {
  const base = fixture();
  const { capture, pair } = base;
  const shellState = structuredClone(pair.before.state);
  const anchor = { ...structuredClone(shellState), updatedAt: at(4) };
  const final = { ...structuredClone(pair.after.state), updatedAt: at(8) };
  capture.lateral.anchor = anchor;
  capture.lateral.finishedAt = at(7);
  capture.events[1].fields.updatedAt = at(6);
  const administrative: Array<Record<string, any>> = [];
  const add = (seconds: number, item: Record<string, any>) => {
    administrative.push({ id: `${lifecycleAttempt}.admin.${administrative.length + 1}`, at: at(seconds), ...item });
  };
  const write = (
    seconds: number, phase: "shell" | "acquire" | "release", state: typeof anchor,
  ) => {
    const adminOperationId = `${lifecycleAttempt}.write.${administrative.length + 1}`;
    const shell = phase === "shell";
    const acquire = phase === "acquire";
    add(seconds, { kind: "request", phase, adminOperationId, requestedUpdatedAt: at(seconds),
      condition: shell ? "shell-upsert" : acquire ? "guard-absent" : "guard-matches",
      set: shell ? [] : acquire ? ["conversationWriterGuard", "updatedAt", "updatedBy"] : ["updatedAt", "updatedBy"],
      unset: phase === "release" ? ["conversationWriterGuard"] : [],
      setOnInsert: shell ? ["_id", "conversationId", "hotelId", "updatedAt", "updatedBy"] : [],
      pathsComplete: true });
    add(seconds, { kind: "receipt", receipt: "present", adminOperationId,
      result: { outcome: shell ? "matched_without_modification" : "modified",
        matchedCount: 1, modifiedCount: shell ? 0 : 1, upsertedCount: 0 } });
    add(seconds, { kind: "inspection", stage: shell ? "shell" : acquire ? "after-acquire" : "after-release",
      adminOperationId, status: acquire ? "owned" : "unowned", guard: acquire ? "expected" : "absent", document: state });
    add(seconds, { kind: "ownership-result", phase, adminOperationId,
      status: shell ? "ready" : acquire ? "acquired" : "released", ...(acquire ? { idempotent: false } : {}) });
  };
  write(3, "shell", shellState);
  add(3, { kind: "inspection", stage: "before-acquire", status: "unowned", guard: "absent", document: shellState });
  write(4, "acquire", anchor);
  add(5, { kind: "inspection", stage: "assert", status: "owned", guard: "expected", document: anchor });
  add(5, { kind: "ownership-result", phase: "assert", status: "owned" });
  add(5, { kind: "handler-enter" });
  add(7, { kind: "handler-exit" });
  write(8, "release", final);
  const writer = { instanceRef: hash("instance"), buildRef: hash(revision) };
  const lifecycle = { version: lifecycleVersion, attemptRef: lifecycleAttempt, operationalAuthorization: false,
    outcome: "executed", finishedAt: at(9), writer, administrative };
  const captured = { ...capture, lifecycle };
  const observations = {
    ...pair, version: lifecycleVersion, attemptRef: lifecycleAttempt, executableRevision: revision,
    window: { ...pair.window, finishedAt: at(11), isolation: "exclusive" },
    before: { ...pair.before, attemptRef: lifecycleAttempt },
    after: { ...pair.after, attemptRef: lifecycleAttempt, at: at(10), state: structuredClone(final) },
    accreditation: { authority: "repo_guardian", reviewRef: pair.window.provenanceRef, ...writer,
      captureSha256: hash(JSON.stringify(parseCapture(captured))), beforeArtifactSha256: pair.before.artifactSha256,
      afterArtifactSha256: pair.after.artifactSha256, writersEvidenceRef: "writers-check", endpointsEvidenceRef: "endpoint-check",
      coverage: "all_writers_and_endpoints" },
  };
  return { capture: captured, observations, administrative };
}

function accreditedOriginal(capture: ReturnType<typeof parseCapture>) {
  const input = capture.input!;
  const original = {
    format: "sin-interactive-generation-result-v1", status: "valid", caseId: capture.key,
    inputSha256: hash(JSON.stringify([input.message, input.allowedContext])), instrumentSha256: sinInstrumentSha256,
    output: makeSin(input.message, [makeUnit("u1", "ask", "Hay wifi", "neutral", null, "absent")]),
    attemptRef: capture.lifecycle!.attemptRef,
  };
  const evidence = {
    version: "sin-rda-original-provenance-v1", authority: "repo_guardian",
    captureKey: capture.key, attemptRef: original.attemptRef, captureSha256: hash(JSON.stringify(capture)),
    exportedInputSha256: hash(JSON.stringify(input)), inputSha256: original.inputSha256,
    instrumentSha256: sinInstrumentSha256, originalSha256: hash(JSON.stringify(original)),
    execution: { authorizationRef: "fixture-authorization", recordRef: "fixture-count-gen", recordSha256: hash("fixture-run") },
  };
  return { original, accreditation: { evidence, guardianSha256: hash(JSON.stringify(evidence)), exportedInput: input } };
}

describe("admisión por intento Web", () => {
  it("reconcilia cuatro timestamps y distingue el estado derivado de las lecturas", () => {
    const { capture, observations } = lifecycleFixture();
    const parsed = parseCapture(capture);
    const result = evaluateCapture(parsed, undefined, observations, hash(JSON.stringify(observations)));
    assert.partialDeepStrictEqual(result.lifecycle, {
      guardContinuity: "verified", continuity: "verified", effect: true, isolation: "exclusive",
      intermediate: { status: "derived", state: { updatedAt: at(6) } },
      fields: { reservationSlots: "conserved", createDraftRevision: "absent", lastCategory: "changed" },
    });
    assert.equal(result.evaluations.length, 1);
    assert.equal(result.evaluations[0].candidate.application, "applied");
    assert.equal(result.evaluations[0].candidate.conserved.length, 1);
    assert.ok(result.evaluations[0].evidence.some(event => event.kind === "transition" && event.stage === "after"));
    assert.ok(result.evaluations[0].evidence.filter(event => event.kind === "transition" && event.stage === "after")
      .every(event => event.source.kind === "record" && event.source.ref.includes(`${lifecycleAttempt}.admin.`)));
    assert.equal(result.originalStatus, "unavailable");
    assert.equal(result.operationalAuthorization, false);
  });

  for (const isolation of ["exclusive", "unverified", "competing_writer"]) {
    it(`conserva sólo continuidad ante ventana ${isolation} sin acreditación confiable`, () => {
      const { capture, observations } = lifecycleFixture();
      observations.window.isolation = isolation;
      const result = evaluateCapture(parseCapture(capture), undefined, observations);
      assert.partialDeepStrictEqual(result.lifecycle, { continuity: "verified", effect: false,
        isolation: isolation === "competing_writer" ? isolation : "unverified" });
      assert.equal(result.evaluations[0].candidate.application, "unknown");
      assert.equal(result.evaluations[0].candidate.after.activeFlow.status, "unknown");
    });
  }

  it("degrada la atribución si cambia el paquete después de acreditar su huella", () => {
    const { capture, observations } = lifecycleFixture();
    const guardianSha256 = hash(JSON.stringify(observations));
    observations.accreditation.writersEvidenceRef = "other-writers-check";
    const report = evaluateCapture(parseCapture(capture), undefined, observations, guardianSha256);
    assert.partialDeepStrictEqual(report.lifecycle, { continuity: "verified", isolation: "unverified", effect: false });
  });

  for (const scenario of ["missing receipt", "duplicate receipt", "contradictory counts", "exception confirmed",
    "release miss", "wrong order", "protected path", "unknown path", "extra timestamp", "truncated", "idempotent", "missing ownership result"]) {
    it(`no atribuye escrituras con evidencia ${scenario}`, () => {
      const { capture, observations, administrative } = lifecycleFixture();
      const releaseReceipt = administrative[14];
      switch (scenario) {
        case "missing receipt": administrative.splice(14, 1); break;
        case "duplicate receipt": administrative.splice(15, 0, structuredClone(releaseReceipt)); break;
        case "contradictory counts": releaseReceipt.result.modifiedCount = 0; break;
        case "exception confirmed": Object.assign(releaseReceipt, { receipt: "exception", result: { outcome: "uncertain" } }); break;
        case "release miss": releaseReceipt.result = { outcome: "rejected", matchedCount: 0, modifiedCount: 0, upsertedCount: 0 }; break;
        case "wrong order": [administrative[14], administrative[15]] = [administrative[15], administrative[14]]; break;
        case "protected path": administrative[13].set.push("reservationSlots"); break;
        case "unknown path": administrative[13].pathsComplete = false; break;
        case "extra timestamp": observations.after.state.updatedAt = at(9); break;
        case "truncated": capture.truncated = true; break;
        case "idempotent": administrative[8].idempotent = true; break;
        case "missing ownership result": {
          const { id, at } = administrative[3];
          administrative[3] = { id, at, kind: "inspection", stage: "before-acquire",
            status: "unowned", guard: "absent", document: administrative[2].document };
          break;
        }
      }
      administrative.forEach((event, index) => { event.id = `${lifecycleAttempt}.admin.${index + 1}`; });
      const parsed = parseCapture(capture);
      observations.accreditation.captureSha256 = hash(JSON.stringify(parsed));
      const report = evaluateCapture(parsed, undefined, observations, hash(JSON.stringify(observations)));
      assert.partialDeepStrictEqual(report.lifecycle, { continuity: "unestablished", effect: false });
      assert.ok(report.evaluations.every(entry => entry.candidate.application === "unknown"));
    });
  }

  it("reconcilia la inserción del shell sin atribuir conservación al documento ausente", () => {
    const { capture, observations, administrative } = lifecycleFixture();
    const empty = projectLateralDocument({ updatedAt: at(3) });
    observations.before.state = projectLateralDocument(null);
    administrative[1].result = { outcome: "inserted", matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    administrative[2].document = empty;
    administrative[4].document = empty;
    const anchor = { ...structuredClone(empty), updatedAt: at(4) };
    administrative[7].document = anchor;
    administrative[9].document = anchor;
    capture.lateral.anchor = anchor;
    const final = projectLateralDocument({ updatedAt: at(8), lastCategory: "amenities_info" });
    administrative[15].document = final;
    observations.after.state = final;
    const parsed = parseCapture(capture);
    observations.accreditation.captureSha256 = hash(JSON.stringify(parsed));
    const report = evaluateCapture(parsed, undefined, observations, hash(JSON.stringify(observations)));
    assert.partialDeepStrictEqual(report.lifecycle, { continuity: "verified", effect: true,
      fields: { reservationSlots: "unknown", createDraftRevision: "unknown" } });
    assert.deepEqual(report.evaluations[0].candidate.conserved, []);
  });

  it("impide reutilizar y reetiquetar un original acreditado de otro intento con entrada idéntica", () => {
    const { capture, observations } = lifecycleFixture();
    const parsed = parseCapture(capture);
    const otherAttempt = "77000000-0000-4000-8000-000000000002";
    const other = structuredClone(capture);
    other.lifecycle.attemptRef = otherAttempt;
    for (const event of other.lifecycle.administrative) {
      event.id = event.id.replace(lifecycleAttempt, otherAttempt);
      if (event.adminOperationId) event.adminOperationId = event.adminOperationId.replace(lifecycleAttempt, otherAttempt);
    }
    const { original, accreditation } = accreditedOriginal(parseCapture(other));
    const relabeled = { ...original, attemptRef: lifecycleAttempt };
    assert.equal(evaluateCapture(parsed, original, observations, undefined, accreditation).originalStatus, "unavailable");
    assert.equal(evaluateCapture(parsed, relabeled, observations, undefined, accreditation).originalStatus, "unavailable");
    assert.equal(evaluateCapture(parsed, relabeled, observations).originalStatus, "unavailable");
  });

  it("exige acreditación independiente y rechaza cambios posteriores o evidencia contradictoria", () => {
    const { capture, observations } = lifecycleFixture();
    const parsed = parseCapture(capture);
    const { original, accreditation } = accreditedOriginal(parsed);
    const run = (record: unknown, proof?: typeof accreditation) =>
      evaluateCapture(parsed, record, observations, hash(JSON.stringify(observations)), proof);
    const nominal = run(original, accreditation);
    assert.equal(nominal.originalStatus, "available");
    assert.equal(nominal.operationalAuthorization, false);
    assert.equal(run(original).originalStatus, "unavailable");
    assert.equal(run(undefined, accreditation).originalStatus, "unavailable");
    assert.equal(run(original).lifecycle?.effect, true);
    assert.equal(run({ ...original, output: makeSin(original.output.message,
      [makeUnit("u2", "ask", "wifi", "neutral", null, "absent")]) }, accreditation).originalStatus, "unavailable");
    assert.equal(run(original, { ...accreditation, exportedInput: { ...capture.input, allowedContext: "different" } })
      .originalStatus, "unavailable");
    const changed = { ...accreditation.evidence, attemptRef: "77000000-0000-4000-8000-000000000002" };
    assert.equal(run(original, { ...accreditation, evidence: changed }).originalStatus, "unavailable");
    assert.equal(run(original, { ...accreditation, evidence: changed, guardianSha256: hash(JSON.stringify(changed)) })
      .originalStatus, "unavailable");
    const { execution: _missing, ...incomplete } = accreditation.evidence;
    assert.equal(evaluateCapture(parsed, original, observations, undefined, { ...accreditation,
      evidence: incomplete, guardianSha256: hash(JSON.stringify(incomplete)) }).originalStatus, "unavailable");
  });

  it("lee acreditación propia por CLI separada de la ventana y permite evaluación preliminar", async () => {
    const { capture } = lifecycleFixture();
    const { original, accreditation } = accreditedOriginal(parseCapture(capture));
    const directory = await mkdtemp(join(tmpdir(), "sin-rda-original-provenance-"));
    const stem = `${capture.key}.${lifecycleAttempt}`;
    const args = [directory, capture.key, "--attempt", lifecycleAttempt];
    try {
      await publishEvidence(directory, `${stem}.capture.json`, capture);
      await publishEvidence(directory, `${stem}.original.json`, original);
      await publishEvidence(directory, `${stem}.original-accreditation.json`, accreditation.evidence);
      const report = join(directory, `${stem}.report.json`);
      await runPilotCommand(["evaluate", ...args, "--original-guardian-sha256", accreditation.guardianSha256]);
      assert.partialDeepStrictEqual(await readEvidence(report), { originalStatus: "unavailable", operationalAuthorization: false });
      await rm(report);
      await runPilotCommand(["export-input", ...args]);
      await runPilotCommand(["evaluate", ...args, "--original-guardian-sha256", accreditation.guardianSha256]);
      assert.partialDeepStrictEqual(await readEvidence(report), {
        originalStatus: "available", operationalAuthorization: false, lifecycle: { isolation: "unverified" },
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rechaza una proyección exterior estructurada contradictoria con la huella conservada", () => {
    const { capture, observations } = lifecycleFixture();
    observations.after.state.rda.focus = { domain: "reservation", action: "modify", reservationRef: undefined };
    const result = evaluateCapture(parseCapture(capture), undefined, observations, hash(JSON.stringify(observations)));
    assert.equal(result.lifecycle?.observations, "rejected");
    assert.equal(result.evaluations[0].candidate.application, "unknown");
  });

  it("rechaza el par de otro intento y conserva el rechazo legacy equivalente a LAB-05", () => {
    const { capture, observations } = lifecycleFixture();
    const parsed = parseCapture(capture);
    observations.after.attemptRef = "77000000-0000-4000-8000-000000000002";
    assert.equal(evaluateCapture(parsed, undefined, observations).lifecycle?.observations, "rejected");
    const legacy = fixture();
    legacy.capture.lateral.anchor.updatedAt = at(1);
    assert.equal(evaluateCapture(parseCapture(legacy.capture), undefined, legacy.pair).lateral?.snapshots?.status, "rejected");
  });

  for (const outcome of ["rejected", "deduplicated"]) {
    it(`mantiene el intento ${outcome} sin entrada o candidatos`, () => {
      const { capture } = lifecycleFixture();
      capture.events = [];
      capture.lifecycle.outcome = outcome;
      capture.lifecycle.administrative = capture.lifecycle.administrative.slice(0, 9);
      const parsed = parseCapture({ ...capture, input: null, lateral: undefined, historyStatus: "unavailable", coverage: "partial" });
      const result = evaluateCapture(parsed);
      assert.equal(result.lifecycle?.outcome, outcome);
      assert.deepEqual(result.evaluations, []);
    });
  }

  it("separa nombres e identidad del intento en la CLI y protege la publicación", async () => {
    const { capture, observations } = lifecycleFixture();
    const directory = await mkdtemp(join(tmpdir(), "sin-rda-attempt-"));
    const stem = `${capture.key}.${lifecycleAttempt}`;
    const options = [directory, capture.key, "--attempt", lifecycleAttempt];
    try {
      await publishEvidence(directory, `${stem}.capture.json`, capture);
      await publishEvidence(directory, `${stem}.observations.json`, observations);
      await assert.rejects(runPilotCommand(["evaluate", directory, capture.key]));
      await assert.rejects(runPilotCommand(["evaluate", ...options, "other.observations.json"]));
      await chmod(join(directory, `${stem}.capture.json`), 0o644);
      await assert.rejects(runPilotCommand(["export-input", ...options]), /Evidence unavailable/);
      await chmod(join(directory, `${stem}.capture.json`), 0o600);
      await runPilotCommand(["export-input", ...options]);
      await assert.rejects(runPilotCommand(["export-input", ...options]));
      assert.deepEqual(await readEvidence(join(directory, `${stem}.input.json`)), capture.input);
      await runPilotCommand(["evaluate", ...options, `${stem}.observations.json`, "--guardian-sha256", hash(JSON.stringify(observations))]);
      assert.partialDeepStrictEqual(await readEvidence(join(directory, `${stem}.report.json`)), {
        originalStatus: "unavailable", operationalAuthorization: false, lifecycle: { attemptRef: lifecycleAttempt, effect: true },
      });
      await assert.rejects(runPilotCommand(["evaluate", ...options]));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
