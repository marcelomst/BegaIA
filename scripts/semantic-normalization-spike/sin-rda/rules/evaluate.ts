// Path: scripts/semantic-normalization-spike/sin-rda/rules/evaluate.ts

import { createHash } from "node:crypto";
import type { SinV2Output, SinV2Unit } from "../../sin-v2/contract";
import { validateSinV2 } from "../../sin-v2/validator";
import {
  auditorContextSchema,
  candidateIdentitySchema,
  envelopeSchema,
  type AuditReportE1,
  type CandidateEffectE1,
  type EvidenceInputE1,
  type ObligationE1,
} from "./contract";

const SERIALIZATION = "sin-v2-canonical-json-v1";
const CANDIDATE_SERIALIZATION = "a3-e1-candidate-canonical-json-v1";
const NOT_EVALUATED = [
  "Cobertura semántica integral del turno y unidades omitidas.",
  "Resolución contextual avanzada y auditoría relacional completa.",
  "Autenticidad o independencia de las fuentes declaradas, estado operacional y autorización.",
];

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function digestJson(payload: unknown): string {
  return `${SERIALIZATION}:sha256:${createHash("sha256").update(`${SERIALIZATION}\n${canonicalJson(payload)}`, "utf8").digest("hex")}`;
}

/** Hashes the effective candidate and effects, not untrusted evidence or authenticity. */
export function digestCandidateE1(candidate: { id: string; effects: CandidateEffectE1[] }): string {
  const identity = candidateIdentitySchema.parse({ id: candidate.id, effects: candidate.effects });
  return `${CANDIDATE_SERIALIZATION}:sha256:${createHash("sha256")
    .update(`${CANDIDATE_SERIALIZATION}\n${canonicalJson(identity)}`, "utf8").digest("hex")}`;
}

function isJsonValue(value: unknown, ancestors = new Set<object>(), depth = 0): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth > 128 || ancestors.has(value)) return false;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return false;
  ancestors.add(value);
  const children = Array.isArray(value) ? value : Object.values(value);
  const valid = children.every((child) => isJsonValue(child, ancestors, depth + 1));
  ancestors.delete(value);
  return valid;
}

/** Hashes content identity, not authenticity or independent provenance. */
export function digestSinV2(payload: SinV2Output): string {
  return digestJson(payload);
}

function obligation(
  kind: ObligationE1["obligation"],
  dimension: string,
  effectId: string | null,
  unitIds: string[],
  rule: string,
  status: ObligationE1["status"],
  reason: string | null,
  evidence: string[] = [],
): ObligationE1 {
  return { obligation: kind, dimension, effectId, unitIds, rule, evidence, status, reason };
}

function report(digest: string | null, candidateId: string | null, obligations: ObligationE1[]): AuditReportE1 {
  return {
    version: "a3-e1",
    rulesVersion: "a3-e1-rules-v6",
    evidenceContractVersion: "a3-e1-evidence-v2",
    scope: "modality-and-phase",
    originalDigest: digest,
    candidateId,
    obligations,
    verdict: obligations.some((item) => item.status === "violated") ? "incompatible"
      : obligations.some((item) => item.status === "pending") ? "indeterminate" : "consistent",
    dimensionsNotEvaluated: [...NOT_EVALUATED],
  };
}

function sameScope(evidence: EvidenceInputE1, effect: CandidateEffectE1): boolean {
  return effect.targetKind !== "unknown" && effect.targetRef !== undefined &&
    evidence.scope.targetKind === effect.targetKind &&
    evidence.scope.targetRef === effect.targetRef &&
    evidence.scope.scopeKeys.length === effect.scopeKeys.length &&
    [...evidence.scope.scopeKeys].sort().every((key, index) => key === [...effect.scopeKeys].sort()[index]);
}

function acceptedEvidence(
  evidence: EvidenceInputE1[], candidateId: string, originalDigest: string, candidateDigest: string,
): EvidenceInputE1[] {
  return evidence.filter((item) => item.version === "a3-e1-evidence-v2" && item.originalDigest === originalDigest &&
    item.candidateDigest === candidateDigest &&
    item.source.kind !== "candidate" && item.source.ref !== candidateId);
}

function evidenceIdentity(item: EvidenceInputE1): string {
  // Scope keys are unordered; the fingerprint distinguishes records, not source authenticity.
  const normalizeScope = (scope: EvidenceInputE1["scope"]) => ({ ...scope, scopeKeys: [...scope.scopeKeys].sort() });
  const fact = item.fact.type === "relation_scope_disjoint"
    ? { ...item.fact, relatedScope: normalizeScope(item.fact.relatedScope) } : item.fact;
  return canonicalJson({ ...item, scope: normalizeScope(item.scope), fact });
}

function citations(items: readonly EvidenceInputE1[]): string[] {
  return items.map((item) => JSON.stringify([
    "e1-evidence", item.source.kind, item.source.ref, item.id,
    createHash("sha256").update(evidenceIdentity(item), "utf8").digest("hex"),
  ])).sort();
}

function scopeKey(scope: EvidenceInputE1["scope"]): string {
  return canonicalJson({ ...scope, scopeKeys: [...scope.scopeKeys].sort() });
}

const EFFECT_RULES: Partial<Record<CandidateEffectE1["kind"], {
  phase?: CandidateEffectE1["phase"];
  mutates: boolean;
  action: CandidateEffectE1["kind"];
}>> = {
  cancel_reservation: { phase: "execution", mutates: true, action: "cancel_reservation" },
  discard_changes: { phase: "execution", mutates: true, action: "discard_changes" },
  modify_reservation: { phase: "execution", mutates: true, action: "modify_reservation" },
  confirm_changes: { phase: "confirmation", mutates: true, action: "confirm_changes" },
  query_availability: { phase: "inquiry", mutates: false, action: "query_availability" },
  clarify: { phase: "inquiry", mutates: false, action: "clarify" },
  preserve_reservation: { mutates: false, action: "preserve_reservation" },
  prepare_modification: { phase: "preparation", mutates: false, action: "modify_reservation" },
};

function relationEligible(
  unit: SinV2Unit, relation: SinV2Unit["relations"][number],
  protectedIds: Set<string>, units: Map<string, SinV2Unit>,
): boolean {
  const target = units.get(relation.targetUnitId);
  return !protectedIds.has(unit.id) && !protectedIds.has(relation.targetUnitId) &&
    unit.status === "interpreted" && unit.uncertainty.length === 0 &&
    target !== undefined && target.status === "interpreted" && target.uncertainty.length === 0 &&
    target.dependencies.length === 0 && target.referent.resolution === "explicit";
}

interface EvidencePartition {
  usable: readonly EvidenceInputE1[];
  disputed: readonly EvidenceInputE1[];
  legacyRelevant: readonly EvidenceInputE1[];
}

function groupKey(effectId: string, unitId: string, fact: string, ...discriminants: (string | number)[]): string {
  return JSON.stringify([effectId, unitId, fact, ...discriminants]);
}

function prepareEvidenceGroups(
  input: EvidenceInputE1[], effects: CandidateEffectE1[], units: Map<string, SinV2Unit>,
  candidateId: string, originalDigest: string, candidateDigest: string,
): Map<string, EvidencePartition> {
  const distinct = [...new Map(input.map((item) => [evidenceIdentity(item), item])).values()];
  const bound = acceptedEvidence(distinct, candidateId, originalDigest, candidateDigest);
  const legacy = distinct.filter((item) =>
    (item.version === undefined || item.originalDigest === undefined || item.candidateDigest === undefined) &&
    (item.originalDigest === undefined || item.originalDigest === originalDigest) &&
    (item.candidateDigest === undefined || item.candidateDigest === candidateDigest) &&
    item.source.kind !== "candidate" && item.source.ref !== candidateId);
  const groups = new Map<string, { records: EvidenceInputE1[]; legacyRelevant: EvidenceInputE1[] }>();
  const register = (
    key: string, effect: CandidateEffectE1, unit: SinV2Unit, matchesFact: (item: EvidenceInputE1) => boolean,
  ): void => {
    const matches = (item: EvidenceInputE1) => item.effectId === effect.id && item.unitId === unit.id &&
      sameScope(item, effect) && matchesFact(item);
    groups.set(key, { records: bound.filter(matches), legacyRelevant: legacy.filter(matches) });
  };
  for (const effect of effects) {
    const basisIds = new Set(effect.grounds.filter((ground) => ground.role === "basis")
      .map((ground) => ground.unitRef.unitId));
    const protectedIds = new Set(effect.grounds.filter((ground) => ground.role !== "context")
      .map((ground) => ground.unitRef.unitId));
    const rule = EFFECT_RULES[effect.kind];
    for (const unit of units.values()) {
      if (basisIds.has(unit.id) && unit.status === "interpreted" && unit.uncertainty.length === 0 &&
          rule && effect.phase !== "unknown" && (rule.phase === undefined || effect.phase === rule.phase)) {
        register(groupKey(effect.id, unit.id, "unit_intent", rule.action), effect, unit,
          (item) => item.fact.type === "unit_intent" && item.fact.action === rule.action);
      }
      if (basisIds.has(unit.id) && unit.act === "affirm" &&
          (effect.targetKind === "proposal" || effect.targetKind === "changes")) {
        const action = rule?.action ?? effect.kind;
        register(groupKey(effect.id, unit.id, "proposal_link", action), effect, unit,
          (item) => item.fact.type === "proposal_link" && item.fact.action === action);
      }
      if ((unit.polarity === "negative" || unit.act === "reject" || unit.act === "retract") &&
          unit.status === "interpreted" && unit.uncertainty.length === 0) {
        register(groupKey(effect.id, unit.id, "prohibition", effect.kind), effect, unit,
          (item) => item.fact.type === "prohibition" && item.fact.action === effect.kind);
      }
      for (const [index, relation] of unit.relations.entries()) {
        if (!relationEligible(unit, relation, protectedIds, units)) continue;
        register(groupKey(effect.id, unit.id, "relation_scope_disjoint", index, relation.targetUnitId), effect, unit,
          (item) => item.fact.type === "relation_scope_disjoint" && item.fact.relationIndex === index &&
            item.fact.targetUnitId === relation.targetUnitId);
      }
    }
  }
  const byId = new Map<string, Map<string, EvidenceInputE1>>();
  for (const group of groups.values()) {
    for (const item of group.records) {
      const identities = byId.get(item.id) ?? new Map<string, EvidenceInputE1>();
      identities.set(evidenceIdentity(item), item);
      byId.set(item.id, identities);
    }
  }
  return new Map([...groups].map(([key, group]) => {
    const disputed = new Map<string, EvidenceInputE1>();
    const usable: EvidenceInputE1[] = [];
    for (const item of group.records) {
      const identities = byId.get(item.id)!;
      if (identities.size === 1) usable.push(item);
      else for (const [identity, record] of identities) disputed.set(identity, record);
    }
    return [key, { usable, disputed: [...disputed.values()], legacyRelevant: group.legacyRelevant }];
  }));
}

/**
 * The caller must independently control and admit the second argument. Passing
 * candidate-supplied evidence through it without review breaks the trust boundary.
 */
export function evaluateA3E1(input: unknown, auditorContext: unknown = { admittedEvidence: [] }): AuditReportE1 {
  const parsed = envelopeSchema.safeParse(input);
  if (!parsed.success) {
    return report(null, null, [obligation("I", "envelope", null, [], "envelope_invalid", "pending",
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "$"}: ${issue.message}`).join("; "))]);
  }
  const envelope = parsed.data;
  const context = auditorContextSchema.safeParse(auditorContext);
  if (!context.success) {
    return report(envelope.original.digest, envelope.candidate.id, [
      obligation("I", "auditor-context", null, [], "auditor_context_invalid", "pending",
        context.error.issues.map((issue) => `${issue.path.join(".") || "$"}: ${issue.message}`).join("; ")),
    ]);
  }
  const receivedOriginal = envelope.original.payload;
  if (!isJsonValue(receivedOriginal)) {
    return report(envelope.original.digest, envelope.candidate.id, [
      obligation("I", "integrity", null, [], "original_not_json", "pending",
        "El original debe ser JSON finito, acíclico y de profundidad acotada."),
    ]);
  }
  const validation = validateSinV2(receivedOriginal);
  const issues: string[] = validation.valid ? [] : validation.issues.map((item) => `${item.code}: ${item.detail}`);
  const computed = digestJson(receivedOriginal);
  if (computed !== envelope.original.digest) issues.push("La huella original no coincide con el contenido recibido.");
  const normalizedOriginal = validation.valid ? validation.output : null;
  const units = new Map((normalizedOriginal?.units ?? []).map((unit) => [unit.id, unit]));
  const candidateDigest = digestCandidateE1(envelope.candidate);
  const effectIds = new Set<string>();
  for (const effect of envelope.candidate.effects) {
    if (effectIds.has(effect.id)) issues.push(`Identificador de efecto duplicado: ${effect.id}.`);
    effectIds.add(effect.id);
    if (new Set(effect.scopeKeys).size !== effect.scopeKeys.length) issues.push(`Alcance duplicado: ${effect.id}.`);
    const groundKeys = new Set<string>();
    for (const ground of effect.grounds) {
      const key = JSON.stringify([ground.unitRef.unitId, ground.role]);
      if (groundKeys.has(key)) issues.push(`Fundamento duplicado: ${effect.id}/${ground.unitRef.unitId}.`);
      groundKeys.add(key);
      if (ground.unitRef.originalDigest !== envelope.original.digest) issues.push(`Digest de fundamento incorrecto: ${effect.id}.`);
      if (!units.has(ground.unitRef.unitId)) issues.push(`Unidad de fundamento inexistente: ${ground.unitRef.unitId}.`);
    }
  }
  if (issues.length > 0) {
    return report(envelope.original.digest, envelope.candidate.id, [
      obligation("I", "integrity", null, [], "integrity_invalid", "pending", issues.join(" ")),
    ]);
  }

  const obligations: ObligationE1[] = [
    obligation("I", "integrity", null, [], "integrity_verified", "satisfied", null,
      ["digest:received-original", "sin:validated-normalized-output"]),
  ];
  if (envelope.candidate.effects.length === 0) {
    obligations.push(obligation("B", "auditable-effect", null, [], "effect_missing", "pending",
      "No hay efectos auditables."));
  }
  const groups = prepareEvidenceGroups(context.data.admittedEvidence, envelope.candidate.effects, units,
    envelope.candidate.id, computed, candidateDigest);
  const group = (key: string): EvidencePartition =>
    groups.get(key) ?? { usable: [], disputed: [], legacyRelevant: [] };
  for (const effect of envelope.candidate.effects) {
    const grounds = effect.grounds.map((ground) => ({
      role: ground.role,
      unit: units.get(ground.unitRef.unitId)!,
    }));
    const basis = grounds.filter((ground) => ground.role === "basis").map((ground) => ground.unit);
    const groundedIds = new Set(grounds.map((ground) => ground.unit.id));
    const protectedIds = new Set(grounds.filter((ground) => ground.role !== "context").map((ground) => ground.unit.id));
    const noteLegacy = (
      unit: SinV2Unit, partition: EvidencePartition, relevantFact: (item: EvidenceInputE1) => boolean,
    ): void => {
      const items = partition.legacyRelevant.filter(relevantFact);
      if (items.length > 0) {
        obligations.push(obligation("D", "evidence-binding", effect.id, [unit.id],
          "evidence_binding_missing", "pending",
          "La evidencia pertinente para la obligación abierta carece de vínculos suficientes.", citations(items)));
      }
    };
    const relationResults = new Map<string, Array<{
      index: number; targetUnitId: string; status: "satisfied" | "pending";
      rule: string; reason: string | null; evidence: readonly EvidenceInputE1[]; missingProof: boolean;
    }>>();
    const relationDisjoint = (unit: SinV2Unit): void => {
      const results: NonNullable<ReturnType<typeof relationResults.get>> = [];
      for (const [index, relation] of unit.relations.entries()) {
        const key = groupKey(effect.id, unit.id, "relation_scope_disjoint", index, relation.targetUnitId);
        const partition = group(key);
        const concrete = partition.usable.filter((item) => item.fact.type === "relation_scope_disjoint" &&
          item.fact.relatedScope.targetKind !== "unknown" && item.fact.relatedScope.targetRef !== undefined);
        const scopes = new Set(concrete.flatMap((item) =>
          item.fact.type === "relation_scope_disjoint" ? [scopeKey(item.fact.relatedScope)] : []));
        if (partition.disputed.length > 0) {
          results.push({ index, targetUnitId: relation.targetUnitId, status: "pending",
            rule: "evidence_id_collision", reason: "La identidad de evidencia pertinente está en disputa.",
            evidence: partition.disputed, missingProof: false });
        }
        if (scopes.size > 1) {
          results.push({ index, targetUnitId: relation.targetUnitId, status: "pending",
            rule: "relation_scope_conflict", reason: "Los alcances acreditados para la relación son contradictorios.",
            evidence: concrete, missingProof: false });
        } else if (partition.disputed.length === 0 && concrete.some((item) => item.fact.type === "relation_scope_disjoint" &&
            item.fact.relatedScope.targetRef !== effect.targetRef)) {
          results.push({ index, targetUnitId: relation.targetUnitId, status: "satisfied",
            rule: "relation_scope_disjoint_evidenced", reason: null, evidence: concrete, missingProof: false });
        } else if (partition.disputed.length === 0) {
          results.push({ index, targetUnitId: relation.targetUnitId, status: "pending",
            rule: "relation_scope_unproven", reason: `No se acreditó independencia para la relación ${index}.`,
            evidence: concrete, missingProof: groups.has(key) });
        }
      }
      relationResults.set(unit.id, results);
    };
    const materialUnits = [...units.values()].filter((unit) => groundedIds.has(unit.id) ||
      unit.polarity === "negative" || unit.act === "reject" || unit.act === "retract" ||
      unit.act === "qualify" || unit.act === "correct" || unit.relations.length > 0);
    for (const unit of materialUnits) relationDisjoint(unit);
    const relationsIndependent = (unit: SinV2Unit): boolean =>
      unit.relations.length > 0 && (relationResults.get(unit.id) ?? []).every((item) => item.status === "satisfied");
    const independentQualifier = (unit: SinV2Unit): boolean =>
      unit.act === "qualify" && !protectedIds.has(unit.id) && relationsIndependent(unit);
    const nonRelationPending = (unit: SinV2Unit): boolean =>
      unit.status !== "interpreted" || unit.uncertainty.length > 0 || unit.dependencies.length > 0 ||
      (unit.referent.resolution !== "explicit" && !(independentQualifier(unit) && unit.referent.resolution === "absent"));
    const implicitRestrictions = [...units.values()].filter((unit) => !groundedIds.has(unit.id) &&
      (unit.polarity === "negative" || unit.act === "reject" || unit.act === "retract" ||
       unit.act === "qualify" || unit.act === "correct" || unit.relations.length > 0) &&
      !(relationsIndependent(unit) && !nonRelationPending(unit) && unit.polarity !== "negative" &&
        unit.act !== "reject" && unit.act !== "retract" && unit.act !== "correct"));
    const reviewed = [...grounds, ...implicitRestrictions.map((unit) => ({ role: "unlinked" as const, unit }))];
    const relevant = [...new Set(reviewed.map((ground) => ground.unit.id))];
    const basisIds = [...new Set(basis.map((unit) => unit.id))];
    const rule = EFFECT_RULES[effect.kind];
    const literal = (unit: SinV2Unit) => unit.evidence.map((item) => `SIN:${unit.id}:${item.field}:${item.span}`);

    obligations.push(basis.length === 0
      ? obligation("B", "foundation", effect.id, relevant, "basis_missing", "pending", "El efecto no tiene fundamento de rol basis.")
      : obligation("B", "foundation", effect.id, basisIds, "basis_referenced", "satisfied", null));

    const dimensionStart = obligations.length;
    for (const [unitId, relations] of relationResults) {
      const unit = units.get(unitId)!;
      for (const relation of relations) {
        obligations.push(obligation("D", "relation-applicability", effect.id, [unitId, relation.targetUnitId],
          relation.rule, relation.status, relation.reason, citations(relation.evidence)));
        if (relation.missingProof) {
          const partition = group(groupKey(effect.id, unitId, "relation_scope_disjoint", relation.index, relation.targetUnitId));
          const currentScopes = new Set(partition.usable.flatMap((item) =>
            item.fact.type === "relation_scope_disjoint" && item.fact.relatedScope.targetKind !== "unknown" &&
            item.fact.relatedScope.targetRef !== undefined ? [scopeKey(item.fact.relatedScope)] : []));
          noteLegacy(unit, partition, (item) => item.fact.type === "relation_scope_disjoint" &&
            item.fact.relatedScope.targetKind !== "unknown" && item.fact.relatedScope.targetRef !== undefined &&
            item.fact.relatedScope.targetRef !== effect.targetRef &&
            (currentScopes.size === 0 || currentScopes.has(scopeKey(item.fact.relatedScope))));
        }
      }
    }
    if (validation.valid && (validation.output.status !== "complete" ||
        (validation.output.globalUncertainty?.length ?? 0) > 0)) {
      obligations.push(obligation("D", "global-interpretation", effect.id, relevant, "global_interpretation_pending",
        "pending", "La interpretación global declara incertidumbre o no está completa."));
    }
    for (const { unit, role } of reviewed) {
      if (nonRelationPending(unit) || (unit.relations.length > 0 && !relationsIndependent(unit))) {
        obligations.push(obligation("D", "deferred-unit-dimension", effect.id, [unit.id], "unit_dimension_pending",
          "pending", "La unidad vinculada requiere interpretación, relación o contexto no acreditados en E1.", literal(unit)));
      }
      if ((unit.act === "qualify" && !independentQualifier(unit)) || unit.act === "correct") {
        obligations.push(obligation("D", "material-act", effect.id, [unit.id], "rule_unavailable",
          "pending", "No se determina el efecto material de esta calificación o corrección en E1.", literal(unit)));
      }
      const partition = group(groupKey(effect.id, unit.id, "prohibition", effect.kind));
      const restriction = unit.polarity === "negative" || unit.act === "reject" || unit.act === "retract";
      const usableUnit = unit.status === "interpreted" && unit.uncertainty.length === 0;
      if (partition.disputed.length > 0) {
        obligations.push(obligation("M", "prohibition", effect.id, [unit.id], "evidence_id_collision",
          "pending", "La identidad de evidencia pertinente está en disputa.", citations(partition.disputed)));
      }
      if (partition.usable.length > 0) {
        obligations.push(obligation("M", "prohibition", effect.id, [unit.id], "scoped_prohibition_conflict",
          "violated", "Una prohibición acreditada para el efecto y alcance contradice la candidata.",
          [...literal(unit), ...citations(partition.usable)]));
      } else if (partition.disputed.length === 0 && (restriction || role === "constraint")) {
        obligations.push(obligation("D", "constraint-scope", effect.id, [unit.id], "constraint_unproven",
          "pending", "No se acreditó el alcance material de la restricción.", literal(unit)));
        if (restriction && usableUnit) {
          noteLegacy(unit, partition, () => true);
        }
      }
    }
    if (!obligations.slice(dimensionStart).some((item) => item.obligation === "D")) {
      obligations.push(relevant.length > 0
        ? obligation("D", "linked-material-dimensions", effect.id, relevant, "linked_dimensions_reviewed",
          "satisfied", null)
        : obligation("D", "linked-material-dimensions", effect.id, [], "linked_dimensions_unproven",
          "pending", "No hay unidades vinculadas para revisar."));
    }

    if (basis.length === 0) {
      obligations.push(obligation("M", "modality", effect.id, [], "modality_unproven", "pending", "Falta fundamento."));
    } else {
      const onlyAsk = basis.every((unit) =>
        unit.act === "ask" && unit.status === "interpreted" && unit.uncertainty.length === 0);
      if (onlyAsk && rule?.mutates === true && rule.phase === "execution" && effect.mutates === true && effect.phase === "execution") {
        obligations.push(obligation("M", "modality", effect.id, basisIds, "ask_exclusive_immediate_mutation",
          "violated", "Una consulta exclusivamente fundamenta una mutación inmediata.", basis.flatMap(literal)));
      } else {
        for (const unit of basis) {
          if (unit.act === "ask" && rule?.mutates === false && unit.polarity !== "negative") {
            obligations.push(obligation("M", "modality", effect.id, [unit.id], "ask_nonmutating",
              "satisfied", null, literal(unit)));
          } else if (unit.act === "instruct" && unit.polarity !== "negative") {
            obligations.push(obligation("M", "modality", effect.id, [unit.id], "instruction_requires_phase_and_scope",
              "satisfied", null, literal(unit)));
          } else if (unit.act === "affirm") {
            const action = rule?.action ?? effect.kind;
            const partition = group(groupKey(effect.id, unit.id, "proposal_link", action));
            const references = new Set(partition.usable.flatMap((item) =>
              item.fact.type === "proposal_link" ? [item.fact.proposalRef] : []));
            if (partition.disputed.length > 0) {
              obligations.push(obligation("M", "proposal-link", effect.id, [unit.id],
                "evidence_id_collision", "pending", "La identidad de evidencia pertinente está en disputa.",
                citations(partition.disputed)));
            }
            if (references.size > 1) {
              obligations.push(obligation("M", "proposal-link", effect.id, [unit.id],
                "proposal_link_conflict", "pending", "Las referencias de propuesta acreditadas son contradictorias.",
                citations(partition.usable)));
            } else if (partition.disputed.length === 0 && (effect.targetKind === "proposal" || effect.targetKind === "changes") &&
                references.has(effect.targetRef ?? "")) {
              obligations.push(obligation("M", "proposal-link", effect.id, [unit.id],
                "affirm_linked_proposal", "satisfied", null, citations(partition.usable)));
            } else if (partition.disputed.length === 0) {
              obligations.push(obligation("M", "proposal-link", effect.id, [unit.id], "proposal_link_unproven", "pending",
                "La afirmación no acredita por sí sola el vínculo con una propuesta."));
              if (effect.targetKind === "proposal" || effect.targetKind === "changes") {
                noteLegacy(unit, partition, (item) => item.fact.type === "proposal_link" &&
                  item.fact.proposalRef === effect.targetRef &&
                  (references.size === 0 || references.has(item.fact.proposalRef)));
              }
            }
          } else {
            obligations.push(obligation("M", "modality", effect.id, [unit.id], "rule_unavailable", "pending",
              "No hay regla aplicable que acredite esta modalidad y efecto.", literal(unit)));
          }
        }
      }
    }

    if (!rule) {
      obligations.push(obligation("F", "phase-and-mutability", effect.id, basisIds, "phase_unproven", "pending",
        "Tipo, fase o mutabilidad no acreditados."));
      continue;
    }
    const phaseConflict = effect.phase !== "unknown" && rule.phase !== undefined && effect.phase !== rule.phase;
    if (phaseConflict) {
      obligations.push(obligation("F", "candidate-phase", effect.id, basisIds, "effect_phase_mutability_conflict",
        "violated", "La fase declarada contradice el tipo de efecto."));
    }
    if (effect.mutates === "unknown") {
      obligations.push(obligation("F", "mutability", effect.id, basisIds, "mutability_unproven", "pending",
        "La mutabilidad declarada es desconocida."));
    } else if (effect.mutates !== rule.mutates) {
      obligations.push(obligation("F", "candidate-mutability", effect.id, basisIds, "effect_phase_mutability_conflict",
        "violated", "La mutabilidad declarada contradice el tipo de efecto."));
    }
    if (effect.phase === "unknown") {
      obligations.push(obligation("F", "phase", effect.id, basisIds, "phase_unproven", "pending",
        "La fase declarada es desconocida."));
    } else if (!phaseConflict && basis.length === 0) {
      obligations.push(obligation("F", "phase", effect.id, [], "phase_unproven", "pending",
        "No hay fundamento para acreditar la fase y el alcance."));
    } else if (!phaseConflict) {
      for (const unit of basis) {
        const partition = group(groupKey(effect.id, unit.id, "unit_intent", rule.action));
        const intents = partition.usable;
        const contradictory = intents.filter((item) => item.fact.type === "unit_intent" &&
          item.fact.phase === "preparation" && effect.phase === "execution");
        const matching = intents.filter((item) => item.fact.type === "unit_intent" && item.fact.phase === effect.phase);
        const phases = new Set(intents.flatMap((item) => item.fact.type === "unit_intent" ? [item.fact.phase] : []));
        if (partition.disputed.length > 0) {
          obligations.push(obligation("F", "phase", effect.id, [unit.id], "evidence_id_collision", "pending",
            "La identidad de evidencia pertinente está en disputa.", citations(partition.disputed)));
        }
        if (phases.size > 1) {
          obligations.push(obligation("F", "phase", effect.id, [unit.id], "phase_evidence_conflict", "pending",
            "Las evidencias de fase para la unidad y el efecto son contradictorias.", citations(intents)));
        } else if (contradictory.length > 0) {
          obligations.push(obligation("F", "phase", effect.id, [unit.id], "preparation_vs_execution", "violated",
            "La preparación acreditada no implica ejecución inmediata.", citations(contradictory)));
        } else if (matching.length > 0 && partition.disputed.length === 0) {
          obligations.push(obligation("F", "phase", effect.id, [unit.id], "phase_and_scope_evidenced",
            "satisfied", null, citations(matching)));
        } else if (partition.disputed.length === 0) {
          obligations.push(obligation("F", "phase", effect.id, [unit.id], "phase_unproven", "pending",
            "La unidad no acredita la fase ni el alcance del efecto.", citations(intents)));
          if (unit.status === "interpreted" && unit.uncertainty.length === 0) {
            noteLegacy(unit, partition, (item) => item.fact.type === "unit_intent" &&
              (item.fact.phase === effect.phase || (item.fact.phase === "preparation" && effect.phase === "execution")) &&
              (phases.size === 0 || phases.has(item.fact.phase)));
          }
        }
      }
    }
  }
  return report(envelope.original.digest, envelope.candidate.id, obligations);
}
