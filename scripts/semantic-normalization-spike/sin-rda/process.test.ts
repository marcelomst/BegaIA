// Path: scripts/semantic-normalization-spike/sin-rda/process.test.ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  captureVersion, hash, instrument, lateralVersion, projectLateralDocument, sinInstrumentSha256, writePoint,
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
