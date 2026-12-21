// Path: scripts/semantic-normalization-spike/sin-rda/rules/conversational-transition/contract.ts

import { z } from "zod";
import type { ObligationE1 } from "../contract";

export const VERSION = "a3-e1-conversational-transition-v1";
const id = z.string().min(1);
const objectKey = z.strictObject({ hotelId: id, conversationId: id });
const turn = objectKey.extend({ turnId: id });
const object = objectKey.extend({ kind: z.literal("conversation_state") });
const unitRef = z.strictObject({ originalDigest: id, unitId: id });

const value = <T extends z.ZodType>(schema: T) => z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("known"), value: schema }),
  z.strictObject({ status: z.literal("absent") }),
  z.strictObject({ status: z.literal("unknown") }),
]);

const phase = z.enum(["inquiry", "preparation", "unknown"]);
const application = z.enum(["proposed", "applied", "unknown"]);
const state = z.strictObject({
  activeReservationContext: value(z.strictObject({ kind: id, status: id }).nullable()),
  activeReservationRef: value(id),
  conversationFocus: value(z.strictObject({ domain: id, action: id, reservationRef: value(id) }).nullable()),
  activeFlow: value(id.nullable()),
  desiredAction: value(id.nullable()),
});

export const stateFacets = state.keyof().options;
export const facet = z.enum([...stateFacets, "application", "phase", "conservation"]);
const condition = z.strictObject({
  id, objectRef: id, condition: id, beforeObservation: id, afterObservation: id,
});
export const candidateSchema = z.strictObject({
  version: z.literal(VERSION),
  turn, object,
  candidateId: id,
  effectId: id,
  originalDigest: id.nullable(),
  before: state,
  requested: state.partial(),
  after: state,
  operationalTarget: value(id),
  application,
  phase,
  conserved: z.array(condition),
  grounds: z.array(z.strictObject({
    unitRef,
    role: z.enum(["basis", "constraint", "context"]),
  })),
  uncertainties: z.array(z.strictObject({
    facet: facet.or(z.enum(["causalPredicate", "operationalTarget", "availability"])),
    detail: id,
  })),
});

export const envelopeSchema = z.strictObject({
  candidate: candidateSchema,
  candidateDigest: id,
  original: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("available"), payload: z.json(), digest: id, sourceRef: id }),
    z.strictObject({ status: z.literal("unavailable"), reason: id }),
  ]),
});

const scope = z.strictObject({
  turn, object, candidateId: id, effectId: id, candidateDigest: id, originalDigest: id.nullable(),
  facet,
});
const provenance = z.strictObject({ ref: id, version: id });
const fact = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("existing_reservation_inquiry"), reservationRef: id }),
  z.strictObject({ kind: z.literal("new_reservation_purpose") }),
  z.strictObject({ kind: z.literal("context_displacement_allowed"), reservationRef: id }),
  z.strictObject({ kind: z.literal("create_excluded") }),
  z.strictObject({ kind: z.literal("retain_reservation_link"), reservationRef: id }),
  z.strictObject({ kind: z.literal("referent_ambiguous"), alternatives: z.array(id).min(2) }),
]);

const evidenceIdentity = { id, scope };
export const evidenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...evidenceIdentity, kind: z.literal("transition"),
    source: provenance.extend({ kind: z.enum(["record", "snapshot", "controlled_fixture"]) }),
    stage: z.enum(["before", "requested", "after", "application", "phase", "conservation"]),
    value: z.json(),
  }),
  z.strictObject({
    ...evidenceIdentity, kind: z.literal("semantic"),
    source: provenance.extend({
      kind: z.enum(["independent_review", "controlled_fixture"]),
      contextRef: id.optional(),
    }),
    unitRef, fact,
  }),
]);

export const admissionSchema = z.strictObject({
  reviewRef: id,
  evidence: z.array(z.unknown()),
});

export type Candidate = z.infer<typeof candidateSchema>;
export type Envelope = z.infer<typeof envelopeSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type Facet = z.infer<typeof facet>;
export type StateFacet = (typeof stateFacets)[number];
export type Admission = z.infer<typeof admissionSchema>;

export interface Obligation extends Pick<ObligationE1, "status" | "reason"> {
  obligation: "I" | "E" | "P";
  facet?: Facet;
  scope?: "proposal" | "applied";
  evidence: string[];
}

export interface AuditReport {
  version: typeof VERSION;
  scope: "proposal" | "applied" | "unknown";
  verdict: "consistent" | "incompatible" | "indeterminate";
  obligations: Obligation[];
  uncertainties: Candidate["uncertainties"];
  rejectedEvidence: string[];
  evidenceSources: { id: string; source: Evidence["source"] }[];
  originalSource: string | null;
  reviewRef: string | null;
  operationalAuthorization: false;
}
