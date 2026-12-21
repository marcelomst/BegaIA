// Path: scripts/semantic-normalization-spike/sin-rda/rules/conversational-transition/evaluate.ts

import { createHash } from "node:crypto";
import { validateSinV2 } from "../../../sin-v2/validator";
import { digestSinV2 } from "../evaluate";
import {
  VERSION, admissionSchema, candidateSchema, envelopeSchema, evidenceSchema, stateFacets,
  type AuditReport, type Candidate, type Evidence, type Facet, type Obligation, type StateFacet,
} from "./contract";

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

export function digestCandidate(candidate: Candidate): string {
  const serialization = `${VERSION}-canonical-json`;
  const hash = createHash("sha256").update(`${serialization}\n${canonical(candidateSchema.parse(candidate))}`);
  return `${serialization}:sha256:${hash.digest("hex")}`;
}

type Transition = Extract<Evidence, { kind: "transition" }>;
type Semantic = Extract<Evidence, { kind: "semantic" }>;
type Scope = NonNullable<Obligation["scope"]>;
const same = (left: unknown, right: unknown) => canonical(left) === canonical(right);
const known = <T>(item: { status: "known"; value: T } | { status: "absent" | "unknown" } | undefined) =>
  item?.status === "known" ? item.value : undefined;

function matchesStage(item: Transition): boolean {
  return stateFacets.some((facet) => facet === item.scope.facet)
    ? item.stage === "before" || item.stage === "requested" || item.stage === "after"
    : item.stage === item.scope.facet;
}

const semanticFacets: Record<Semantic["fact"]["kind"], Facet> = {
  existing_reservation_inquiry: "conversationFocus",
  new_reservation_purpose: "conversationFocus",
  create_excluded: "conversationFocus",
  context_displacement_allowed: "activeReservationRef",
  retain_reservation_link: "activeReservationRef",
  referent_ambiguous: "activeReservationRef",
};

function admits(item: Evidence, candidate: Candidate, digest: string, units: Set<string>): boolean {
  const scope = item.scope;
  if (!same(scope.turn, candidate.turn) || !same(scope.object, candidate.object) ||
      scope.candidateId !== candidate.candidateId || scope.effectId !== candidate.effectId ||
      scope.candidateDigest !== digest || scope.originalDigest !== candidate.originalDigest ||
      item.source.ref === candidate.candidateId || item.source.ref === candidate.effectId) return false;
  if (item.kind === "transition") return matchesStage(item);
  return item.scope.facet === semanticFacets[item.fact.kind] &&
    item.unitRef.originalDigest === candidate.originalDigest && units.has(item.unitRef.unitId) &&
    (item.fact.kind === "create_excluded" || item.fact.kind === "new_reservation_purpose" ||
      item.source.contextRef !== undefined);
}

export function evaluateTransition(input: unknown, auditor: unknown): AuditReport {
  const envelope = envelopeSchema.safeParse(input);
  const review = admissionSchema.safeParse(auditor);
  const obligations: Obligation[] = [];
  const rejectedEvidence: string[] = [];
  const evidence = new Map<string, Evidence>();
  const candidate = envelope.data?.candidate;
  const scope = candidate?.application === "applied" ? "applied"
    : candidate?.application === "proposed" ? "proposal" : "unknown";
  const add = (
    obligation: Obligation["obligation"], status: Obligation["status"], reason: string,
    citations: Evidence[] = [], facet?: Facet, evaluatedScope?: Scope,
  ) => {
    const finding = { obligation, status, reason, facet, scope: evaluatedScope,
      evidence: [...new Set(citations.map((item) => item.id))].sort() };
    obligations.push(finding);
    return finding;
  };
  const report = (): AuditReport => ({
    version: VERSION, scope, obligations, rejectedEvidence,
    verdict: obligations.some((item) => item.obligation === "P" && item.status === "violated") ? "incompatible"
      : obligations.every((item) => item.status === "satisfied") ? "consistent" : "indeterminate",
    uncertainties: candidate?.uncertainties ?? [],
    evidenceSources: [...evidence.values()].map(({ id, source }) => ({ id, source })),
    originalSource: envelope.data?.original.status === "available" ? envelope.data.original.sourceRef : null,
    reviewRef: review.data?.reviewRef ?? null,
    operationalAuthorization: false,
  });

  if (!envelope.success || !candidate) {
    add("I", "violated", "invalid_envelope");
    return report();
  }
  const { original, candidateDigest } = envelope.data;
  const units = new Set<string>();
  const validation = original.status === "available" ? validateSinV2(original.payload) : undefined;
  if (validation?.valid) for (const unit of validation.output.units) units.add(unit.id);
  const originalValid = original.status === "available"
    ? validation?.valid && original.digest === candidate.originalDigest &&
      digestSinV2(validation.output) === original.digest &&
      candidate.grounds.every(({ unitRef }) => unitRef.originalDigest === original.digest && units.has(unitRef.unitId))
    : candidate.originalDigest === null && candidate.grounds.length === 0;
  const proposedHasResult = candidate.application === "proposed" &&
    stateFacets.some((name) => candidate.after[name].status !== "unknown");
  if (digestCandidate(candidate) !== candidateDigest ||
      candidate.object.hotelId !== candidate.turn.hotelId ||
      candidate.object.conversationId !== candidate.turn.conversationId ||
      proposedHasResult || new Set(candidate.conserved.map((condition) => condition.id)).size !== candidate.conserved.length) {
    add("I", "violated", "candidate_identity_or_application_invalid");
    return report();
  }
  add("I", "satisfied", "candidate_identity_matches");
  add("I", !originalValid ? "violated" : original.status === "available" ? "satisfied" : "pending",
    !originalValid ? "original_or_grounds_invalid" : original.status === "available" ? "original_matches" : "original_unavailable");

  const records = (review.data?.evidence ?? []).map((entry) => evidenceSchema.safeParse(entry));
  const byId = new Map<string, Set<string>>();
  for (const record of records) {
    if (!record.success) continue;
    const item = record.data;
    const versions = byId.get(item.id) ?? new Set<string>();
    versions.add(canonical(item));
    byId.set(item.id, versions);
  }
  records.forEach((record, index) => {
    if (!record.success) {
      rejectedEvidence.push(`entry:${index}`);
      return;
    }
    const item = record.data;
    if (byId.get(item.id)?.size !== 1 || !admits(item, candidate, candidateDigest, units) ||
        (item.kind === "semantic" && !originalValid)) {
      rejectedEvidence.push(item.id);
      return;
    }
    evidence.set(item.id, item);
  });
  const transition = [...evidence.values()].filter((item): item is Transition => item.kind === "transition");
  const semantic = [...evidence.values()].filter((item): item is Semantic => item.kind === "semantic");

  function attest(stage: Transition["stage"], facet: Facet, expected: unknown, within: Scope) {
    const cites = transition.filter((item) => item.stage === stage && item.scope.facet === facet &&
      (stage !== "conservation" || (
        typeof item.value === "object" && item.value !== null && "id" in item.value &&
        typeof expected === "object" && expected !== null && "id" in expected && item.value.id === expected.id
      )));
    const alternatives = new Set(cites.map((item) => canonical(item.value)));
    const unknown = typeof expected === "object" && expected !== null &&
      "status" in expected && expected.status === "unknown";
    if (alternatives.size > 1) return add("E", "pending", `${stage}_disputed`, cites, facet, within);
    if (unknown || cites.length === 0) return add("E", "pending", `${stage}_unestablished`, cites, facet, within);
    return same(cites[0].value, expected)
      ? add("E", "satisfied", `${stage}_attested`, cites, facet, within)
      : add("E", "violated", `${stage}_discrepancy`, cites, facet, within);
  }

  const before = new Map<StateFacet, Obligation>();
  const requested = new Map<StateFacet, Obligation>();
  const after = new Map<StateFacet, Obligation>();
  for (const name of stateFacets) {
    before.set(name, attest("before", name, candidate.before[name], "proposal"));
    if (candidate.requested[name] !== undefined) {
      requested.set(name, attest("requested", name, candidate.requested[name], "proposal"));
    }
    if (scope === "applied") after.set(name, attest("after", name, candidate.after[name], "applied"));
  }
  if (requested.size === 0) add("E", "pending", "change_not_declared", [], undefined, "proposal");
  const phase = candidate.phase === "unknown" ? add("E", "pending", "phase_unknown", [], "phase")
    : attest("phase", "phase", candidate.phase, "proposal");
  const application = scope === "applied" ? attest("application", "application", "applied", "applied")
    : scope === "unknown" ? add("E", "pending", "application_unknown", [], "application") : undefined;
  for (const condition of candidate.conserved) attest("conservation", "conservation", condition, "applied");
  if (!originalValid || original.status === "unavailable") {
    add("P", "pending", "own_original_required");
    return report();
  }

  const facts = (kind: Semantic["fact"]["kind"], reservationRef?: string) =>
    semantic.filter(({ fact }) => fact.kind === kind &&
      (reservationRef === undefined || ("reservationRef" in fact && fact.reservationRef === reservationRef)));
  const citesFor = (findings: Obligation[]) => {
    const ids = new Set(findings.flatMap((item) => item.evidence));
    return transition.filter((item) => ids.has(item.id));
  };
  const satisfied = (findings: (Obligation | undefined)[]): findings is Obligation[] =>
    findings.every((item) => item?.status === "satisfied");
  const prior = known(candidate.before.activeReservationRef);
  const createFacets = ["conversationFocus", "activeFlow", "desiredAction"] as const;
  const exclusions = facts("create_excluded");
  const newPurpose = facts("new_reservation_purpose");
  const inquiries = facts("existing_reservation_inquiry");
  const ambiguity = facts("referent_ambiguous");
  const retention = prior ? facts("retain_reservation_link", prior) : [];
  const displacement = prior ? facts("context_displacement_allowed", prior) : [];
  const purposeDisputed = newPurpose.length > 0 && inquiries.length > 0;
  const linkDisputed = retention.length > 0 && displacement.length > 0;

  function assess(within: Scope) {
    const state: Partial<Candidate["before"]> = within === "applied" ? candidate!.after : candidate!.requested;
    const effective = <K extends StateFacet>(name: K): Candidate["before"][K] | { status: "unknown" } => {
      if (name === "activeReservationRef" && state[name] === undefined &&
          state.activeReservationContext !== undefined &&
          !same(state.activeReservationContext, candidate!.before.activeReservationContext)) {
        return { status: "unknown" } as const;
      }
      return state[name] ?? candidate!.before[name];
    };
    const dependencies = (names: readonly StateFacet[]) => [
      ...names.flatMap((name) => [
        before.get(name),
        ...(within === "applied" ? [after.get(name)] : []),
        ...(requested.has(name) ? [requested.get(name)] : []),
      ]),
      ...(within === "applied" ? [application] : []),
    ];
    const focus = known(effective("conversationFocus"));
    const create = focus?.domain === "reservation" && focus.action === "create" &&
      known(effective("activeFlow")) === "reservation" && known(effective("desiredAction")) === "create";
    const opensCreate = create && createFacets.some((name) => !same(effective(name), candidate!.before[name]));
    const createDeps = dependencies(createFacets);
    const link = effective("activeReservationRef");
    const moved = prior !== undefined && link.status !== "unknown" && known(link) !== prior;
    const linkDeps = dependencies(["activeReservationRef"]);
    const preparationDeps = [...createDeps, phase];

    if (opensCreate && satisfied(createDeps) && exclusions.length > 0) {
      add("P", "violated", "create_excluded_by_turn", [...exclusions, ...citesFor(createDeps)], "conversationFocus", within);
    } else if (opensCreate && satisfied(preparationDeps) && candidate!.phase === "preparation" &&
        newPurpose.length > 0 && exclusions.length === 0 && !purposeDisputed) {
      add("P", "satisfied", "new_reservation_preparation_supported", [...newPurpose, ...citesFor(preparationDeps)],
        "conversationFocus", within);
    } else {
      const inquiryDeps = [...createDeps, ...linkDeps, ...dependencies(["activeReservationContext"]), phase];
      const supporting = prior ? facts("existing_reservation_inquiry", prior) : [];
      const conflictingInquiry = inquiries.some(({ fact }) => fact.kind === "existing_reservation_inquiry" &&
        fact.reservationRef !== prior);
      const inquiry = focus?.domain === "reservation" && focus.action === "inquiry" &&
        known(focus.reservationRef) === prior && known(link) === prior &&
        same(effective("activeReservationContext"), candidate!.before.activeReservationContext) &&
        effective("desiredAction").status !== "unknown" && known(effective("desiredAction")) !== "create" &&
        candidate!.phase === "inquiry";
      if (prior && inquiry && supporting.length > 0 && !conflictingInquiry && !purposeDisputed &&
          ambiguity.length === 0 && satisfied(inquiryDeps)) {
        add("P", "satisfied", "inquiry_on_existing_reservation_supported", [...supporting, ...citesFor(inquiryDeps)],
          "conversationFocus", within);
      } else {
        add("P", "pending", "focus_basis_unestablished_or_disputed",
          [...exclusions, ...inquiries, ...newPurpose, ...ambiguity, ...citesFor(createDeps.filter((item) => item !== undefined))],
          "conversationFocus", within);
      }
    }
    if (moved && retention.length > 0 && !linkDisputed && ambiguity.length === 0 && satisfied(linkDeps)) {
      add("P", "violated", "required_link_displaced", [...retention, ...citesFor(linkDeps)], "activeReservationRef", within);
    } else if (satisfied(linkDeps) && link.status !== "unknown" && ambiguity.length === 0 &&
        (!moved || (displacement.length > 0 && !linkDisputed))) {
      add("P", "satisfied", moved ? "displacement_supported" : "no_prior_link_displaced",
        [...(moved ? displacement : []), ...citesFor(linkDeps)], "activeReservationRef", within);
    } else {
      add("P", "pending", "link_basis_unestablished_or_disputed",
        [...ambiguity, ...displacement, ...retention, ...citesFor(linkDeps.filter((item) => item !== undefined))], "activeReservationRef", within);
    }
  }

  assess("proposal");
  if (scope === "applied") assess("applied");
  return report();
}
