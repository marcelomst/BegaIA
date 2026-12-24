// Path: scripts/semantic-normalization-spike/sin-rda/process.test.ts
import { constants } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes } from "node:fs/promises";
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
  captureVersion, hash, instrument, lateralVersion, lifecycleVersion, projectLateralDocument, sinInstrumentSha256, writePoint,
} from "../../../lib/experimental/sinRda/capture";
import { decideCreateLateral } from "../../../lib/handlers/pipeline/createLateralDecision";
import { publishEvidence, readEvidence } from "../../../lib/experimental/sinRda/spool";
import { makeSin, makeUnit } from "../sin-v2/fixtures";
import { runPilotCommand } from "./cli";
import { developerObservation, evaluateCapture, parseCapture } from "./process";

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
    const competing = {
      ...structuredClone(capture.events[1]), id: `${capture.key}.5`, operationId: `${capture.key}.5`,
      fields: { facets: {}, updatedAt: at(5) },
    };
    const parsed = parseCapture({ ...capture, events: [...capture.events, competing] });
    const report = evaluateCapture(parsed, undefined, pair);
    assert.partialDeepStrictEqual(report.lateral?.snapshots, { status: "observed", effect: false });
    assert.equal(report.evaluations[0].candidate.before.activeFlow.status, "unknown");
    pair.window.isolation = "competing_writer";
    assert.equal(evaluateCapture(parsed, undefined, pair).lateral?.snapshots?.status, "uncertain");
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
  const final: ReturnType<typeof projectLateralDocument> = { ...structuredClone(pair.after.state), updatedAt: at(8) };
  capture.lateral.anchor = anchor;
  capture.lateral.finishedAt = at(7);
  capture.events[1].fields.updatedAt = at(6);
  const administrative: Array<Record<string, any>> = [];
  const add = (seconds: number, item: Record<string, any>) => {
    administrative.push({ id: `${lifecycleAttempt}.admin.${administrative.length + 1}`, at: at(seconds), ...item });
  };
  const write = (
    seconds: number, phase: "shell" | "acquire" | "release", state: typeof final,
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

async function custodyFixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "sin-rda-private-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.method(Date, "now", () => Date.parse(at(12)));
  const run = "run.y9EDBk.bRTZhA";
  const source = join(home, ".local/state/begaia/sin-rda/lab-06/custody", run);
  const destination = join(home, "derived");
  await mkdir(source, { recursive: true, mode: 0o700 });
  await mkdir(destination, { mode: 0o700 });
  const { capture, observations } = lifecycleFixture();
  const { original, accreditation } = accreditedOriginal(parseCapture(capture));
  const stem = `${capture.key}.${lifecycleAttempt}`;
  const records = { capture, observations, original, input: capture.input, "original-accreditation": accreditation.evidence };
  for (const [role, record] of Object.entries(records)) {
    const name = `${stem}.${role}.json`;
    await publishEvidence(source, name, record);
    await utimes(join(source, name), new Date(at(-172800)), new Date(at(-172800)));
  }
  const inventory = async () => Promise.all((await readdir(source)).sort().map(async name => {
    const path = join(source, name);
    const { atimeNs, mtimeNs, ctimeNs, ino, mode } = await stat(path, { bigint: true });
    const bytes = await readFile(path, { flag: constants.O_RDONLY | constants.O_NOATIME });
    return { name, bytes, atimeNs, mtimeNs, ctimeNs, ino, mode };
  }));
  const before = await inventory();
  const fingerprint = (record: unknown) => hash(JSON.stringify(record));
  const grant = {
    version: "sin-rda-custody-v1", authority: "repo_guardian", authorization: "AGPT–AH",
    purpose: "SIN-RDA-DEVELOPER-EVIDENCE-01", run, captureKey: capture.key, attemptRef: lifecycleAttempt,
    expiresAt: "2026-12-31T00:00:00-03:00", operationalAuthorization: false,
    captureSha256: fingerprint(capture), observationsSha256: fingerprint(observations),
    sin: { inputSha256: fingerprint(capture.input), originalSha256: fingerprint(original),
      accreditationSha256: accreditation.guardianSha256 },
  };
  const args = ["developer", source, capture.key, "--attempt", lifecycleAttempt];
  const authorize = async (body: object) => {
    const file = `${fingerprint(body)}.json`;
    await publishEvidence(home, file, body);
    return [...args, "--authorization", join(home, file), "--guardian-sha256", fingerprint(body), "--output", destination];
  };
  return { home, source, destination, capture, observations, original, accreditation, stem,
    inventory, before, fingerprint, grant, args, authorize };
}

describe("observación Developer offline", () => {
  it("separa SIN, ejecución, conservación y auditoría sin modificar el informe formal", () => {
    const { capture, observations } = lifecycleFixture();
    const parsed = parseCapture(capture);
    const { original, accreditation } = accreditedOriginal(parsed);
    const args = [parsed, original, observations, hash(JSON.stringify(observations)), accreditation] as const;
    const baseline = evaluateCapture(...args);
    const before = JSON.stringify(baseline);
    const view = developerObservation(...args);
    assert.partialDeepStrictEqual(view, {
      version: "sin-rda-developer-observation-v1", operationalAuthorization: false,
      semantic: { original: "accredited", status: "pending", reason: "independent_review_required" },
      execution: { linkage: "linked", outcome: "kb", writeOutcome: "modified" },
      conservation: { intermediate: "derived", fields: { reservationSlots: "conserved", lastCategory: "changed" } },
      formal: { effect: true, evaluations: [{ application: "applied", verdict: "indeterminate" }] },
    });
    assert.deepEqual(view.formal.evaluations[0].obligations, baseline.evaluations[0].audit.obligations);
    assert.ok(view.formal.evaluations[0].obligations.some(item => item.status === "pending"));
    assert.equal(JSON.stringify(evaluateCapture(...args)), before);
    assert.ok(!JSON.stringify(view).includes(original.output.message));
    const preliminary = developerObservation(parsed, original, observations);
    assert.partialDeepStrictEqual(preliminary, { semantic: { status: "pending" },
      execution: { writeOutcome: "modified" }, conservation: { fields: { reservationSlots: "conserved" } },
      formal: { effect: false, evaluations: [{ application: "unknown" }] } });
    const changed = structuredClone(original);
    changed.output.units[0].act = "instruct";
    assert.equal(developerObservation(parsed, changed, observations, undefined, accreditation).semantic.status, "pending");
    const evidence = { ...accreditation.evidence, originalSha256: hash(JSON.stringify(changed)) };
    const updated = { ...accreditation, evidence, guardianSha256: hash(JSON.stringify(evidence)) };
    assert.equal(developerObservation(parsed, changed, observations, undefined, updated).semantic.status, "pending");
  });

  it("mantiene la lectura histórica sin elevar correlación legacy a procedencia independiente", () => {
    const { capture, pair } = fixture();
    const { original } = accreditedOriginal(parseCapture(lifecycleFixture().capture));
    const parsed = parseCapture(capture);
    const report = evaluateCapture(parsed, original, pair);
    const view = developerObservation(parsed, original, pair);
    assert.equal(report.originalStatus, "available");
    assert.equal(view.semantic.status, "pending");
    assert.equal(view.formal.effect, report.lateral?.snapshots?.effect);
    assert.equal(view.formal.evaluations[0].verdict, report.evaluations[0].audit.verdict);
    assert.equal(view.fingerprints.report, hash(JSON.stringify(report)));
    assert.equal(JSON.stringify(evaluateCapture(parsed, original, pair)), JSON.stringify(report));
    assert.equal(developerObservation(parseCapture({ ...capture, lateral: undefined, events: [] })).execution.linkage, "unknown");
  });

  it("no atribuye la conservación a la escritura con otro escritor o un recibo incompleto", () => {
    for (const scenario of ["competing_writer", "missing_receipt"]) {
      const { capture, observations } = lifecycleFixture();
      if (scenario === "competing_writer") observations.window.isolation = scenario;
      else {
        capture.events.splice(2, 1);
        capture.events[2].id = `${capture.key}.3`;
      }
      const parsed = parseCapture(capture);
      observations.accreditation.captureSha256 = hash(JSON.stringify(parsed));
      const view = developerObservation(parsed, undefined, observations, hash(JSON.stringify(observations)));
      assert.equal(view.conservation.fields?.reservationSlots, "conserved");
      assert.equal(view.formal.effect, false);
      assert.equal(view.formal.evaluations[0].application, "unknown");
      assert.equal(view.semantic.status, "pending");
      if (scenario === "missing_receipt") assert.equal(view.execution.receiptId, undefined);
    }
  });

  it("FIX01: la custodia documental no acredita exclusividad ni cobertura causal", async t => {
    const { capture, observations, original, accreditation, stem, destination, grant, authorize } = await custodyFixture(t);
    assert.equal(observations.window.isolation, "exclusive");
    assert.equal(observations.accreditation.coverage, "all_writers_and_endpoints");
    await runPilotCommand(await authorize(grant));
    const view = await readEvidence(join(destination, `${stem}.developer.json`));
    assert.partialDeepStrictEqual(view, {
      conservation: { continuity: "verified" },
      formal: { provenanceVerified: false, isolation: "unverified", effect: false,
        evaluations: [{ application: "unknown", candidate: { conserved: [] } }] },
    });
    const parsed = parseCapture(capture);
    const documentary = evaluateCapture(parsed, original, observations, undefined, accreditation);
    assert.partialDeepStrictEqual(view, { fingerprints: { report: hash(JSON.stringify(documentary)) } });
    const causal = evaluateCapture(parsed, original, observations, hash(JSON.stringify(observations)), accreditation);
    assert.partialDeepStrictEqual(causal.lifecycle, { provenanceVerified: true, isolation: "exclusive", effect: true });
    assert.equal(causal.evaluations[0].candidate.application, "applied");
  });

  it("admite sólo el intento acreditado en plazo y preserva los originales vencidos del spool", async t => {
    const { home, source, destination, capture, observations, original, accreditation, stem,
      inventory, before, fingerprint, grant, args, authorize } = await custodyFixture(t);
    const valid = await authorize(grant);
    const file = join(destination, `${stem}.developer.json`);
    const captureFile = join(source, `${stem}.capture.json`);
    const spoolFile = join(home, "ordinary.json");
    await publishEvidence(home, "ordinary.json", capture);
    await utimes(spoolFile, new Date(at(12 - 86400)), new Date(at(12 - 86400)));
    await assert.rejects(readEvidence(spoolFile), /Evidence unavailable/);
    await utimes(spoolFile, new Date(at(13 - 86400)), new Date(at(13 - 86400)));
    assert.equal(fingerprint(await readEvidence(spoolFile)), grant.captureSha256);
    const { evidence } = reviewFixture();
    await publishEvidence(home, `${stem}.review.json`, evidence);
    const reviewed = await authorize({ ...grant, reviewSha256: fingerprint(evidence) });
    await assert.rejects(runPilotCommand(await authorize({ ...grant, reviewSha256: hash("planner") })));
    await runPilotCommand(reviewed);
    assert.partialDeepStrictEqual(await readEvidence(file), {
      semantic: { status: "supported", reviewSha256: fingerprint(evidence) },
      custody: { files: { [`${stem}.capture.json`]: { sha256: grant.captureSha256 } } },
    });
    await rm(file);
    await assert.rejects(runPilotCommand(args));
    await assert.rejects(runPilotCommand([...valid.slice(0, -1), join(source, "nested")]));
    await assert.rejects(runPilotCommand(["evaluate", source, capture.key, "--attempt", lifecycleAttempt]));
    await assert.rejects(runPilotCommand(["export-input", source, capture.key, "--attempt", lifecycleAttempt]));
    await assert.rejects(runPilotCommand(["prune", source]));
    await assert.rejects(runPilotCommand([...valid.slice(0, -1), source]));
    await assert.rejects(runPilotCommand([...valid.slice(0, -3), hash("wrong"), "--output", destination]));
    await assert.rejects(runPilotCommand([...args.slice(0, -1), "77000000-0000-4000-8000-000000000002", ...valid.slice(5)]));
    for (const override of [{ expiresAt: at(12) }, { expiresAt: "2027-01-01T00:00:00Z" },
      { authorization: undefined }, { authority: "planner" }, { operationalAuthorization: true },
      { captureSha256: hash("other") }, { observationsSha256: hash("other") },
      { sin: { ...grant.sin, accreditationSha256: hash("other") } }]) {
      await assert.rejects(runPilotCommand(await authorize({ ...grant, ...override })));
    }
    assert.deepEqual(await readdir(destination), []);
    await runPilotCommand(valid);
    const published = await readFile(file);
    const derived = JSON.parse(published.toString("utf8"));
    const baseline = evaluateCapture(parseCapture(capture), original, observations, undefined, accreditation);
    assert.equal(derived.fingerprints.report, hash(JSON.stringify(baseline)));
    assert.equal(derived.custody.files[`${stem}.observations.json`].sha256, grant.observationsSha256);
    for (const item of before) assert.equal(derived.custody.files[item.name].mtimeNs, item.mtimeNs.toString());
    assert.partialDeepStrictEqual(await readEvidence(file), {
      version: "sin-rda-developer-observation-v1", operationalAuthorization: false,
      semantic: { original: "accredited" }, formal: { effect: false },
    });
    await assert.rejects(runPilotCommand(valid), { code: "EEXIST" });
    assert.deepEqual(await readFile(file), published);
    assert.deepEqual(await inventory(), before);
    const conflicting = structuredClone(observations);
    conflicting.accreditation.captureSha256 = hash("foreign capture");
    await rm(join(source, `${stem}.observations.json`));
    await publishEvidence(source, `${stem}.observations.json`, conflicting);
    await assert.rejects(runPilotCommand(await authorize({ ...grant, observationsSha256: fingerprint(conflicting) })),
      /Contradictory custody accreditation/);
    await rm(file);
    await rm(join(source, `${stem}.observations.json`));
    const documentary = { ...observations, accreditation: undefined, window: { ...observations.window, isolation: "unverified" } };
    await publishEvidence(source, `${stem}.observations.json`, documentary);
    const documentaryArgs = await authorize({ ...grant, sin: undefined, observationsSha256: fingerprint(documentary) });
    await runPilotCommand(documentaryArgs);
    assert.partialDeepStrictEqual(await readEvidence(file), {
      semantic: { status: "pending", originalStatus: "unavailable" },
      conservation: { continuity: "verified" },
      formal: { provenanceVerified: false, isolation: "unverified", effect: false },
    });
    await rm(file);
    await chmod(captureFile, 0o644);
    await assert.rejects(runPilotCommand(documentaryArgs), /Invalid custody file/);
    await chmod(captureFile, 0o600);
    await assert.rejects(readEvidence(captureFile), /Evidence unavailable/);
    await chmod(destination, 0o755);
    await assert.rejects(runPilotCommand(valid));
    await chmod(destination, 0o700);
    const alias = join(home, "alias");
    await symlink(source, alias);
    await assert.rejects(runPilotCommand([...valid.slice(0, -1), alias]));
    await rm(join(source, `${stem}.capture.json`));
    await symlink(join(source, `${stem}.original.json`), join(source, `${stem}.capture.json`));
    await assert.rejects(runPilotCommand(valid), { code: "ELOOP" });
    assert.deepEqual(await readdir(destination), []);
  });
});

function reviewFixture(withReply = false) {
  const { capture, observations } = lifecycleFixture();
  const reply = { id: `${capture.key}.5`, event: "reply", point: "emit_web",
    fields: { outgoingMessageId: hash("reply"), emission: "returned" } };
  const parsed = parseCapture(withReply ? { ...capture, events: [...capture.events, reply] } : capture);
  observations.accreditation.captureSha256 = hash(JSON.stringify(parsed));
  const { original, accreditation } = accreditedOriginal(parsed);
  const pairDigest = hash(JSON.stringify(observations));
  const args = [parsed, original, observations, pairDigest, accreditation] as const;
  const report = evaluateCapture(...args);
  const finding = {
    reviewRef: "review-1", source: "independent_review", reviewerRef: "independent-linguist",
    unitIds: ["u1"], conclusion: "supported", reasonRef: "meaning-check-1",
    dependenciesReviewed: true, reservationDataReviewed: true, ambiguityReviewed: true, createContinuityReviewed: true,
  };
  const evidence = {
    authority: "repo_guardian", captureKey: parsed.key, attemptRef: lifecycleAttempt,
    turn: parsed.turn, object: report.evaluations[0].candidate.object,
    rule: "createLateralAdmission", ruleVersion: 2, decisionId: parsed.events[0].id,
    captureSha256: report.lateral!.fingerprints.capture, originalDigest: report.lateral!.fingerprints.original,
    contextRef: observations.before.id, contextSha256: observations.before.artifactSha256,
    contextStateSha256: hash(JSON.stringify(observations.before.state)),
    inputSha256: original.inputSha256, subject: "lateral_admission", reviews: [finding],
  };
  const admit = (body: unknown) => ({ evidence: body, guardianSha256: hash(JSON.stringify(body)) });
  return { args, evidence, finding, admit, report };
}

describe("contrato de evidencia Developer v1", () => {
  it("LAB-06 sintético conserva Create, deriva el intermedio y deja pendientes significado y efecto", () => {
    const { capture, observations } = lifecycleFixture();
    Object.assign(capture.events[3].fields, { kb: "unsafe", outcome: "failsafe" });
    const replies = ["persist_suggestion", "emit_web"].map((point, index) => ({
      id: `${capture.key}.${index + 5}`, event: "reply", point,
      fields: { outgoingMessageId: hash("reply"), persistence: "persisted", emission: "returned" },
    }));
    const parsed = parseCapture({ ...capture, events: [...capture.events, ...replies] });
    const pair = { ...observations, accreditation: undefined, window: { ...observations.window, isolation: "unverified" } };
    const view = developerObservation(parsed, undefined, pair, hash(JSON.stringify(pair)));
    assert.partialDeepStrictEqual(view, {
      attemptRef: lifecycleAttempt, turn: parsed.turn, operationalAuthorization: false,
      execution: { linkage: "linked", ruleConformance: "verified", outcome: "failsafe", kb: "unsafe",
        decisionId: capture.events[0].id, requestId: capture.events[1].id, receiptId: capture.events[2].id,
        category: "amenities_info", writeOutcome: "modified", protectedRequest: "untouched",
        plan: { missingField: "roomType" }, replies: [{ point: "persist_suggestion" }, { point: "emit_web" }] },
      conservation: { continuity: "verified", intermediate: "derived", guardContinuity: "verified",
        endpoints: { before: pair.before.id, after: pair.after.id },
        fields: { reservationSlots: "conserved", activeFlow: "conserved", desiredAction: "conserved",
          activeReservationContext: "conserved", conversationFocus: "conserved", createDraftRevision: "absent",
          lastCategory: "changed" } },
      semantic: { status: "pending", originalStatus: "unavailable" },
      formal: { isolation: "unverified", provenanceVerified: false, effect: false,
        evaluations: [{ application: "unknown", verdict: "indeterminate", candidate: { requested: {}, conserved: [] } }] },
    });
    assert.equal(view.execution.operations?.length, 3);
    assert.deepEqual(view.execution.operations?.map(item => item.outcome), ["matched_without_modification", "modified", "modified"]);
    assert.equal(Object.keys(view.execution.plan!.conditions).length, 17);
    assert.equal(view.fingerprints.report, hash(JSON.stringify(evaluateCapture(parsed, undefined, pair, hash(JSON.stringify(pair))))));
    assert.ok(!Object.hasOwn(view, "verdict"));
  });

  for (const isolation of ["exclusive", "unverified", "competing_writer"]) {
    for (const verified of [true, false]) {
      for (const continuous of [true, false]) {
        it(`mantiene la fórmula causal ${isolation}, procedencia ${verified}, continuidad ${continuous}`, () => {
          const { capture, observations, administrative } = lifecycleFixture();
          observations.window.isolation = isolation;
          if (!continuous) administrative[8].idempotent = true;
          const parsed = parseCapture(capture);
          observations.accreditation.captureSha256 = hash(JSON.stringify(parsed));
          const pin = verified ? hash(JSON.stringify(observations)) : undefined;
          const report = evaluateCapture(parsed, undefined, observations, pin);
          const view = developerObservation(parsed, undefined, observations, pin);
          const effect = verified && continuous && isolation === "exclusive";
          assert.equal(view.conservation.continuity, continuous ? "verified" : "unestablished");
          assert.equal(view.formal.provenanceVerified, verified);
          assert.equal(view.formal.isolation, verified || isolation === "competing_writer" ? isolation : "unverified");
          assert.equal(view.formal.effect, effect);
          assert.equal(view.formal.evaluations[0].application, effect ? "applied" : "unknown");
          assert.deepEqual(view.formal.evaluations[0].candidate, report.evaluations[0].candidate);
          assert.equal(view.fingerprints.report, hash(JSON.stringify(report)));
          assert.equal(view.operationalAuthorization, false);
        });
      }
    }
  }

  for (const scenario of ["duplicate_receipt", "early_receipt", "extra_patch", "foreign_guard",
    "early_after", "absent_document", "unknown_field", "changed_slot", "foreign_attempt"]) {
    it(`preserva los hechos acreditables ante ${scenario}`, () => {
      const { capture, observations, administrative } = lifecycleFixture();
      const events = structuredClone(capture.events);
      const after = observations.after;
      switch (scenario) {
        case "duplicate_receipt": events.splice(3, 0, structuredClone(events[2])); break;
        case "early_receipt": [events[1], events[2]] = [events[2], events[1]]; break;
        case "extra_patch": {
          const extra = structuredClone(events[1]);
          extra.operationId = `${capture.key}.5`;
          events.push(extra);
          break;
        }
        case "foreign_guard": administrative[9].guard = "other"; break;
        case "early_after": after.at = at(7); break;
        case "absent_document": after.state = projectLateralDocument(null); break;
        case "unknown_field": after.state.fields.reservationSlots = { status: "unknown" }; break;
        case "changed_slot": after.state.fields.reservationSlots = { status: "known", type: "object", digest: hash("new slots") }; break;
        case "foreign_attempt": after.attemptRef = "77000000-0000-4000-8000-000000000002"; break;
      }
      events.forEach((event, index) => { event.id = `${capture.key}.${index + 1}`; });
      const parsed = parseCapture({ ...capture, events });
      observations.accreditation.captureSha256 = hash(JSON.stringify(parsed));
      const view = developerObservation(parsed, undefined, observations, hash(JSON.stringify(observations)));
      assert.equal(view.formal.effect, false);
      assert.equal(view.execution.decisionId, events[0].id);
      assert.ok(view.formal.evaluations.every(item => item.application === "unknown"));
      if (scenario === "foreign_guard" || scenario === "extra_patch") assert.equal(view.formal.isolation, "competing_writer");
      if (scenario === "early_after" || scenario === "foreign_attempt") {
        assert.equal(view.conservation.observations, "rejected");
        assert.equal(view.conservation.readings, undefined);
        assert.equal(view.execution.writeOutcome, "modified");
      } else {
        assert.equal(view.conservation.fields?.reservationSlots, scenario === "changed_slot" ? "changed" :
          ["absent_document", "unknown_field"].includes(scenario) ? "unknown" : "conserved");
      }
      if (scenario.endsWith("receipt")) assert.equal(view.execution.receiptId, undefined);
    });
  }

  it("FIX01: una revisión admitida no convierte la captura ni sus derivados en fuente hotelera", () => {
    const { args, evidence, admit } = reviewFixture(true);
    const [capture] = args;
    const plan = capture.events[0];
    const reply = capture.events[4];
    const factual = { ...evidence, subject: "answer_content" };
    assert.equal(developerObservation(...args, admit(evidence)).semantic.status, "supported");
    const sources = [
      { ref: "capture", digest: evidence.captureSha256 },
      { ref: "hotel-alias", digest: evidence.captureSha256 },
      { ref: "planner-copy", digest: hash(JSON.stringify(plan.fields)) },
      { ref: "answer", digest: hash(JSON.stringify(reply)) },
      { ref: "hotel-export", digest: hash(JSON.stringify({ response: reply.fields })) },
      { ref: "alternate-record", digest: hash(JSON.stringify({ rule: plan.fields, answer: reply.fields })) },
      { ref: "unverified-hotel", digest: hash("unverified record") },
    ];
    for (const item of sources) {
      const hotelSource = { source: "admitted_hotel_record", ...item, replyId: reply.id };
      const view = developerObservation(...args, admit({ ...factual, hotelSource }));
      assert.partialDeepStrictEqual(view.semantic, { status: "pending", reason: "hotel_source_required" }, item.ref);
      assert.equal(view.operationalAuthorization, false);
    }
  });

  it("vincula la revisión al original, la regla, el objeto, la decisión y el contexto previo independientes", () => {
    const { args, evidence, finding, admit, report } = reviewFixture();
    const review = (body: unknown) => developerObservation(...args, admit(body));
    const supported = review(evidence);
    assert.partialDeepStrictEqual(supported.semantic, { status: "supported", subject: "lateral_admission",
      unitIds: ["u1"], contextRef: evidence.contextRef, reviews: [{ reviewRef: "review-1" }] });
    const proposed = review({ ...evidence, subject: "proposed_conservation" });
    assert.partialDeepStrictEqual(proposed.semantic, { subject: "proposed_conservation", status: "supported" });
    assert.deepEqual(proposed.formal, supported.formal);
    const negative = { ...finding, reviewRef: "review-2", conclusion: "contradicted", reasonRef: "conflict" };
    assert.equal(review({ ...evidence, reviews: [negative] }).semantic.status, "contradicted");
    for (const reviews of [[finding, negative], [negative, finding], [{ ...finding, conclusion: "disputed" }]]) {
      assert.equal(review({ ...evidence, reviews }).semantic.status, "disputed");
    }
    for (const override of [
      { captureKey: hash("foreign") }, { attemptRef: "77000000-0000-4000-8000-000000000002" },
      { turn: { ...evidence.turn, turnId: hash("other") } }, { object: { ...evidence.object, conversationId: hash("other") } },
      { decisionId: args[0].events[1].id }, { ruleVersion: 1 }, { captureSha256: hash("other") },
      { originalDigest: hash("other") }, { contextRef: args[2].after.id }, { contextSha256: hash("other") },
      { inputSha256: hash("other") }, { contextStateSha256: hash("altered") }, { subject: "answer_content" }, { reviews: [] },
      ...[{ unitIds: ["unknown"] }, { unitIds: ["u1", "u1"] }, { source: "planner" },
        { reviewerRef: "mhFlowGraph.plan" }, { reviewRef: evidence.contextRef }, { reviewRef: evidence.decisionId },
        { reasonRef: evidence.contextRef }, { reasonRef: finding.reviewRef }, { dependenciesReviewed: false }, { ambiguityReviewed: false },
        { reservationDataReviewed: false }, { createContinuityReviewed: false }]
        .map(change => ({ reviews: [{ ...finding, ...change }] })),
    ]) assert.equal(review({ ...evidence, ...override }).semantic.status, "pending", JSON.stringify(override));
    const [capture, original, observations, pin, proof] = args;
    const approved = admit(evidence);
    assert.equal(developerObservation(...args, { ...approved, guardianSha256: hash("foreign") }).semantic.status, "pending");
    for (const change of [{ attemptRef: "77000000-0000-4000-8000-000000000002" }, { status: "invalid" },
      { output: { ...original.output, message: "other" } }, { inputSha256: hash("other") }]) {
      const changed = { ...original, ...change };
      const record = { ...proof.evidence, originalSha256: hash(JSON.stringify(changed)) };
      const relabeled = { ...proof, evidence: record, guardianSha256: hash(JSON.stringify(record)) };
      assert.equal(developerObservation(capture, changed, observations, pin, relabeled, approved).semantic.status, "pending");
    }
    const altered = { ...proof, exportedInput: { ...capture.input, allowedContext: "other" } };
    assert.equal(developerObservation(capture, original, observations, pin, altered, approved).semantic.status, "pending");
    const ambiguous = structuredClone(original);
    ambiguous.output.globalUncertainty = ["unresolved intent"];
    ambiguous.output.status = "partial";
    const bound = { ...proof.evidence, originalSha256: hash(JSON.stringify(ambiguous)) };
    const revised = { ...proof, evidence: bound, guardianSha256: hash(JSON.stringify(bound)) };
    const rebound = evaluateCapture(capture, ambiguous, observations, pin, revised);
    const disputed = admit({ ...evidence, originalDigest: rebound.lateral?.fingerprints.original });
    assert.equal(developerObservation(capture, ambiguous, observations, pin, revised, disputed).semantic.status, "disputed");
    const candidate = supported.formal.evaluations[0];
    assert.deepEqual(candidate.candidate, report.evaluations[0].candidate);
    assert.deepEqual(candidate.rejectedEvidence, report.evaluations[0].audit.rejectedEvidence);
    assert.deepEqual(candidate.candidate.requested, {});
    assert.equal(candidate.candidate.phase, "unknown");
    assert.equal(candidate.verdict, "indeterminate");
    for (const reason of ["change_not_declared", "phase_unknown", "focus_basis_unestablished_or_disputed"]) {
      assert.ok(candidate.obligations.some(item => item.status === "pending" && item.reason === reason), reason);
    }
    const unsigned = developerObservation(capture, original, observations, undefined, proof, approved);
    assert.equal(unsigned.semantic.status, "supported");
    assert.equal(unsigned.formal.effect, false);
    assert.deepEqual(unsigned.formal.evaluations[0].candidate.conserved, []);
    assert.equal(unsigned.formal.evaluations[0].application, "unknown");
    assert.equal(unsigned.fingerprints.report, hash(JSON.stringify(evaluateCapture(capture, original, observations, undefined, proof))));
  });
});
