// Path: scripts/semantic-normalization-spike/sin-rda/rules/contract.ts

import { z } from "zod";
import type { SinV2Output } from "../../sin-v2/contract";
import type { AuditResult } from "../../rda-offline/evaluator";

const nonEmpty = z.string().trim().min(1);
export const effectKindSchema = z.enum([
  "cancel_reservation", "discard_changes", "modify_reservation", "confirm_changes",
  "preserve_reservation", "query_availability", "clarify", "other", "prepare_modification",
]);
export const targetKindSchema = z.enum(["reservation", "changes", "proposal", "other", "unknown"]);
export const phaseSchema = z.enum(["inquiry", "preparation", "proposal", "confirmation", "execution", "unknown"]);
const scopeSchema = z.object({
  targetKind: targetKindSchema,
  targetRef: nonEmpty.optional(),
  scopeKeys: z.array(nonEmpty),
}).strict();

export const candidateEffectSchema = scopeSchema.extend({
  id: nonEmpty,
  kind: effectKindSchema,
  phase: phaseSchema,
  mutates: z.union([z.boolean(), z.literal("unknown")]),
  grounds: z.array(z.object({
    unitRef: z.object({ originalDigest: nonEmpty, unitId: nonEmpty }).strict(),
    role: z.enum(["basis", "constraint", "context"]),
  }).strict()),
}).strict();

const evidenceBodySchema = z.object({
  id: nonEmpty,
  source: z.object({
    kind: z.enum(["experiment_controlled", "external", "candidate"]),
    ref: nonEmpty,
  }).strict(),
  unitId: nonEmpty,
  effectId: nonEmpty,
  scope: scopeSchema,
  fact: z.discriminatedUnion("type", [
    z.object({ type: z.literal("unit_intent"), action: effectKindSchema, phase: phaseSchema }).strict(),
    z.object({ type: z.literal("prohibition"), action: effectKindSchema }).strict(),
    z.object({ type: z.literal("proposal_link"), proposalRef: nonEmpty, action: effectKindSchema }).strict(),
    // The auditor attests disjointness for this specific relation and its target scope.
    z.object({
      type: z.literal("relation_scope_disjoint"),
      relationIndex: z.number().int().nonnegative(),
      targetUnitId: nonEmpty,
      relatedScope: scopeSchema,
    }).strict(),
  ]),
}).strict();

export const evidenceSchema = evidenceBodySchema.extend({
  version: z.literal("a3-e1-evidence-v2"),
  originalDigest: nonEmpty,
  candidateDigest: nonEmpty,
}).strict();

// Legacy records are parsed only to report missing bindings, never to prove an obligation.
const evidenceInputSchema = evidenceBodySchema.extend({
  version: z.literal("a3-e1-evidence-v2").optional(),
  originalDigest: nonEmpty.optional(),
  candidateDigest: nonEmpty.optional(),
}).strict();

export const candidateIdentitySchema = z.object({
  id: nonEmpty,
  effects: z.array(candidateEffectSchema),
}).strict();

export const envelopeSchema = z.object({
  version: z.literal("a3-e1"),
  scope: z.literal("modality-and-phase"),
  original: z.object({ payload: z.unknown(), digest: nonEmpty, sourceRef: nonEmpty }).strict(),
  candidate: candidateIdentitySchema.extend({
    evidence: z.unknown().optional(),
  }).strict(),
}).strict();

export const auditorContextSchema = z.object({
  admittedEvidence: z.array(evidenceInputSchema),
}).strict();

export type CandidateEffectE1 = z.infer<typeof candidateEffectSchema>;
export type EvidenceE1 = z.infer<typeof evidenceSchema>;
export type EvidenceInputE1 = z.infer<typeof evidenceInputSchema>;
export type AuditorContextE1 = z.infer<typeof auditorContextSchema>;
export type AuditEnvelopeE1 = Omit<z.infer<typeof envelopeSchema>, "original"> & {
  original: { payload: SinV2Output; digest: string; sourceRef: string };
};

export interface ObligationE1 {
  obligation: "I" | "B" | "M" | "F" | "D";
  dimension: string;
  effectId: string | null;
  unitIds: string[];
  rule: string;
  evidence: string[];
  status: "satisfied" | "pending" | "violated";
  reason: string | null;
}

export interface AuditReportE1 {
  version: "a3-e1";
  rulesVersion: "a3-e1-rules-v6";
  evidenceContractVersion: "a3-e1-evidence-v2";
  scope: "modality-and-phase";
  originalDigest: string | null;
  candidateId: string | null;
  obligations: ObligationE1[];
  verdict: AuditResult;
  dimensionsNotEvaluated: string[];
}
