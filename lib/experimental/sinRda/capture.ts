// Path: lib/experimental/sinRda/capture.ts
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { CreateLateralDecision } from "@/lib/handlers/pipeline/createLateralDecision";
import type { MessageDoc } from "@/lib/db/messages";
import type { ChannelMessage } from "@/types/channel";
import { storeCapture } from "./spool";

export const sinInstrumentSha256 = "bc457194ed9c7e79c1481cf5208a49be8b41a296703a9c2eb853b182a367ce5d";
export const instrument = `sin-v2:${sinInstrumentSha256}:rda-transition-fix01`;
export const captureVersion = "begaia-sin-rda-capture-v1";
const maxEvents = 48;
const maxText = 1600;
const decisionPoints = new Set([
  "initial_inquiry", "initial_create", "partial_create_checkin", "current_turn_create",
  "fast_create_checkout_guard", "fast_inquiry", "fast_create", "fast_create_past_checkin",
  "fast_create_history_dates", "general_inquiry", "inquiry_ambiguous_advance", "general_create",
  "general_new_create", "general_create_continuation", "general_create_affirmative",
]);
export const focalWriteLabels = ["persistAvailabilityInquiry", "persistCreateDraft", "persistCreateDraftSnapshot"] as const;
export type FocalWriteLabel = typeof focalWriteLabels[number];
export const writePoint = "upsertConvState";
export const writeOutcomes = ["modified", "inserted", "matched_without_modification", "rejected", "uncertain"] as const;

const domainPoints = new Set(["deterministic_create", "initial_inquiry", "fast_inquiry", "general_inquiry"]);

export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const text = (value: string) => value.slice(0, maxText)
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
  .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]")
  .replace(/(?<![\d-])(?:\+\d[ ().-]*|\d[ ().-]*){7,}(?![\d-])/g, "[number]");
const token = (value: unknown) => typeof value === "string" && /^[\w-]{1,80}$/.test(value) ? value : undefined;
const ref = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 256 ? hash(value) : undefined;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? value as Record<string, unknown> : {};

export function projectState(value: unknown) {
  const state = object(value);
  const active = object(state.activeReservationContext);
  const focus = object(state.conversationFocus);
  return {
    activeFlow: state.activeFlow === null ? null : token(state.activeFlow),
    desiredAction: state.desiredAction === null ? null : token(state.desiredAction),
    activeReservationContext: state.activeReservationContext === null ? null : token(active.kind) && token(active.phase)
      ? { kind: token(active.kind), status: token(active.phase) } : undefined,
    activeReservationRef: ref(active.reservationId),
    focus: token(focus.subFlow) && typeof focus.active === "boolean"
      ? { subFlow: token(focus.subFlow), active: focus.active } : state.conversationFocus === null ? null : undefined,
  };
}

function projectWrite(set: Record<string, unknown>, unset: Record<string, unknown>) {
  const effective = (field: string) => Object.hasOwn(unset, field) ? null
    : Object.hasOwn(set, field) ? set[field] : undefined;
  const context = effective("activeReservationContext");
  const projected = projectState({
    activeReservationContext: context,
    conversationFocus: effective("conversationFocus"),
    activeFlow: effective("activeFlow"),
    desiredAction: effective("desiredAction"),
  });
  const active = object(context);
  const { focus, activeReservationRef, ...facets } = projected;
  return {
    ...facets,
    activeReservationRef: context === null || ((active.kind === "draft" || active.kind === "reservation") && active.reservationId == null)
      ? null : activeReservationRef,
    conversationFocus: focus,
  };
}

export const lateralVersion = "sin-rda-create-lateral-v1";
export const protectedFields = [
  "reservationSlots", "createDraftRevision", "activeFlow", "desiredAction",
  "activeReservationContext", "conversationFocus",
] as const;
export const auditFields = ["hotelId", "conversationId", "updatedAt", "updatedBy"] as const;
export type WriteObservation = FocalWriteLabel | { decisionId: string };
type Presence = { status: "absent" | "unknown" } | {
  status: "known"; type: "object" | "string" | "null"; digest: string;
};
type DocumentProjection = ReturnType<typeof projectLateralDocument>;

function canonicalJson(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))) return value;
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error("Non-JSON state");
  }
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, entry]) => [key, canonicalJson(entry)]));
}

export function projectLateralDocument(value: unknown) {
  const present = !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
  const source = object(value);
  const completeness = (field: string): Presence => {
    if (!present) return { status: "unknown" };
    if (!Object.hasOwn(source, field)) return { status: "absent" };
    const entry = source[field];
    const scalar = field === "lastCategory" || field === "activeFlow" || field === "desiredAction";
    const type = entry === null ? "null" : scalar && token(entry) ? "string"
      : !scalar && entry && typeof entry === "object" && !Array.isArray(entry) ? "object" : undefined;
    if (!type) return { status: "unknown" };
    try {
      return { status: "known", type, digest: hash(JSON.stringify(canonicalJson(entry))) };
    } catch {
      return { status: "unknown" };
    }
  };
  const fields = Object.fromEntries([...protectedFields, "lastCategory"].map(field => [field, completeness(field)]));
  const category = source.lastCategory === null ? null : token(source.lastCategory);
  const { focus, ...representable } = projectState(source);
  const rawFocus = object(source.conversationFocus);
  const updatedAt = typeof source.updatedAt === "string" ? Date.parse(source.updatedAt) : NaN;
  return {
    document: present ? "present" as const : value === null ? "absent" as const : "unknown" as const,
    updatedAt: Number.isFinite(updatedAt) ? new Date(updatedAt).toISOString() : undefined,
    category,
    fields,
    rda: {
      ...representable,
      focus: focus === null ? null : focus?.active && token(rawFocus.domain)
        ? { domain: token(rawFocus.domain)!, action: focus.subFlow!, reservationRef: ref(rawFocus.reservationId) }
        : undefined,
      referenceAbsent: present && (source.activeReservationContext === null ||
        fields.activeReservationContext.status === "absent" ||
        (typeof source.activeReservationContext === "object" && !Object.hasOwn(object(source.activeReservationContext), "reservationId"))),
    },
  };
}

const effectivePaths = (update: Record<string, unknown>) => Object.keys(update).sort();
export const protectedWritePaths = (paths: string[]) =>
  paths.filter(path => protectedFields.some(field => path === field || path.startsWith(field + ".")));
type LateralWrite = {
  decisionId?: string;
  category?: string | null;
  set: string[];
  unset: string[];
  protectedSet: string[];
  protectedUnset: string[];
};
type WriteRequest = { facets: ReturnType<typeof projectWrite>; label?: FocalWriteLabel; updatedAt: string; lateral?: LateralWrite };
type WriteResult = {
  outcome: typeof writeOutcomes[number];
  matchedCount?: number;
  modifiedCount?: number;
  upsertedCount?: number;
};

export function classifyUpdateOneCounts(
  { matchedCount, modifiedCount, upsertedCount }: Partial<Record<keyof Omit<WriteResult, "outcome">, unknown>>,
): WriteResult["outcome"] {
  if (matchedCount === 0 && modifiedCount === 0) {
    if (upsertedCount === 1) return "inserted";
    if (upsertedCount === 0) return "rejected";
  }
  if (matchedCount === 1 && upsertedCount === 0) {
    if (modifiedCount === 1) return "modified";
    if (modifiedCount === 0) return "matched_without_modification";
  }
  return "uncertain";
}

function projectEvent(event: string, fields: Record<string, unknown>) {
  switch (event) {
    case "decision":
      return { purpose: token(fields.purpose), missingField: token(fields.missingField),
        resolution: fields.resolutionSource === "selected_branch" ? token(fields.resolution) : undefined,
        target: ref(object(fields.target).reservationId) };
    case "state-request": {
      const revision = object(fields.revision);
      return { patch: projectState(fields.patch), revision: ref(revision.messageId) };
    }
    case "state-result":
      return { outcome: token(fields.outcome), modifiedCount: count(fields.modifiedCount), matchedCount: count(fields.matchedCount) };
    case "domain-request":
      return { operation: token(fields.operation), mode: token(fields.mode) };
    case "domain-result":
      return { operation: token(fields.operation), status: token(fields.status),
        publication: token(object(fields.proposalPersistence).outcome) };
    case "reply":
      return { outgoingMessageId: ref(fields.outgoingMessageId), category: token(fields.category),
        persistence: token(fields.persistence), emission: token(fields.emission), kind: token(fields.kind) };
  }
}

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
type DecisionFields = { author: "mhFlowGraph.plan"; rule: string; version: number; kind: string; kb: string; onKbMiss: string; categoryPatchEligible: boolean; conditions: Record<string, boolean>; missingField?: string };
type LateralOutcomeFields = { decisionId: string; outcome: string; kb: string; category?: string; categoryRequested: boolean; patchResult: string };
type Fields = DecisionFields | LateralOutcomeFields | NonNullable<ReturnType<typeof projectEvent>> | WriteRequest | WriteResult;
export type CaptureEvent = { id: string; event: string; point: string; operationId?: string; fields: Fields };
export type Capture = {
  version: typeof captureVersion;
  instrument: typeof instrument;
  recordedAt: string;
  key: string;
  turn: { hotelId: string; conversationId: string; turnId: string };
  sourceRef?: string;
  historyStatus: "available" | "unavailable";
  input: { caseId: string; message: string; allowedContext: string } | null;
  inputTruncated: boolean;
  before: ReturnType<typeof projectState>;
  events: CaptureEvent[];
  coverage: "focal_decision_observed" | "partial";
  truncated: boolean;
  lateral?: {
    version: typeof lateralVersion;
    anchor: DocumentProjection;
    finishedAt: string;
    priorUnprojectedWrite: boolean;
  };
};

function priorDialogue(msg: ChannelMessage, history: readonly MessageDoc[], startedAt: string) {
  const cutoff = Math.min(Date.parse(msg.timestamp), Date.parse(startedAt));
  const seen = new Set<string>();
  const admitted = [];
  for (const entry of history.slice(0, 60).sort((a, b) => Date.parse(b.timestamp ?? "") - Date.parse(a.timestamp ?? ""))) {
    if (entry.channel !== "web" || entry.hotelId !== msg.hotelId || entry.conversationId !== msg.conversationId ||
        !entry.messageId || entry.messageId === msg.messageId || seen.has(entry.messageId) ||
        (msg.sourceMsgId && entry.sourceMsgId === msg.sourceMsgId) || !entry.content ||
        !Number.isFinite(cutoff) || !(Date.parse(entry.timestamp ?? "") < cutoff)) continue;
    if (!(Date.parse(entry.createdAt ?? "") < cutoff)) continue;
    const assistant = entry.role === "ai" || entry.sender === "assistant";
    if (assistant
      ? entry.status !== "sent" || !(Date.parse(entry.deliveredAt ?? "") < cutoff)
      : entry.role === "system" || (entry.role !== "user" && entry.direction !== "in")) continue;
    seen.add(entry.messageId);
    admitted.push({ role: assistant ? "assistant" : "user", text: text(entry.content).slice(0, maxText) });
    if (admitted.length === 5) break;
  }
  return JSON.stringify(admitted.reverse());
}

export class TurnObservation {
  private readonly events: CaptureEvent[] = [];
  private readonly pending = new Map<string, string>();
  private publishable = false;
  private openWrites = 0;
  private truncated = false;
  private closed = false;
  private decisionId?: string;
  private priorUnprojectedWrite = false;

  constructor(private readonly directory: string, private readonly capture: Omit<Capture, "events" | "coverage" | "truncated">,
    private readonly identity: { hotelId: string; conversationId: string; messageId: string },
    private readonly anchor?: DocumentProjection) {}

  isOpen() {
    return !this.closed;
  }

  matches(msg: ChannelMessage, conversationId: string) {
    return this.isOpen() && msg.channel === "web" && msg.direction !== "out" &&
      msg.conversationId === conversationId && this.matchesObject(msg.hotelId, conversationId) &&
      msg.messageId === this.identity.messageId;
  }

  matchesObject(hotelId: string, conversationId: string) {
    return hotelId === this.identity.hotelId && conversationId === this.identity.conversationId;
  }

  private nextId() {
    if (this.closed) return;
    if (this.events.length === maxEvents) {
      this.truncated = true;
      return;
    }
    return `${this.capture.key}.${this.events.length + 1}`;
  }

  observesLateral() {
    return this.decisionId !== undefined;
  }

  noteUnprojectedWriteBeforeDecision() {
    if (this.anchor && !this.decisionId) this.priorUnprojectedWrite = true;
  }

  recordLateralDecision(plan: CreateLateralDecision) {
    const evidence = plan.evidence;
    if (!this.anchor || evidence?.executionPoint !== "mhFlowGraph.plan" ||
        evidence.turn !== this.identity.messageId || evidence.object !== this.identity.conversationId) return;
    const id = this.nextId();
    if (!id) return;
    this.events.push({ id, event: "decision", point: "createLateralPlan", fields: {
      author: evidence.executionPoint, rule: evidence.rule, version: evidence.version,
      kind: plan.kind, kb: plan.kb, onKbMiss: plan.onKbMiss, categoryPatchEligible: plan.categoryPatchEligible,
      conditions: { ...evidence.conditions }, missingField: token(evidence.derivedInputs.missingField),
    } });
    this.publishable = true;
    this.decisionId = id;
    return id;
  }

  recordLateralOutcome(fields: LateralOutcomeFields) {
    const id = this.nextId();
    if (id) this.events.push({ id, event: "decision-outcome", point: "createLateralPlan",
      fields: { ...fields, category: token(fields.category) } });
  }

  recordWriteRequest(fields: WriteRequest) {
    const id = this.nextId();
    if (!id) return;
    this.events.push({ id, event: "state-request", point: writePoint, operationId: id, fields });
    this.publishable = true;
    this.openWrites++;
    return id;
  }

  recordWriteResult(operationId: string, fields: WriteResult) {
    const id = this.nextId();
    if (!id) return;
    this.events.push({ id, event: "state-result", point: writePoint, operationId, fields });
    this.openWrites--;
  }

  accepts(event: string, point: string) {
    if (this.closed) return false;
    if (event === "decision") return decisionPoints.has(point);
    if (event === "state-request" || event === "state-result") return point === "initializeCreateDraftIfLatest";
    if (event === "domain-request" || event === "domain-result") return domainPoints.has(point);
    return this.publishable && event === "reply" && (point === "persist_suggestion" || point === "emit_web");
  }

  record(event: string, point: string, raw: Record<string, unknown>) {
    try {
      const fields = projectEvent(event, raw);
      if (!fields) return;
      const id = this.nextId();
      if (!id) return;
      let operationId: string | undefined;
      if (event.endsWith("-request")) {
        operationId = id;
        this.pending.set(point, id);
      } else if (event.endsWith("-result")) {
        operationId = this.pending.get(point);
        this.pending.delete(point);
      }
      this.events.push({ id, event, point, operationId, fields });
      this.publishable = true;
    } catch {
      this.truncated = true;
    }
  }

  markPartial() {
    if (this.closed) return;
    this.publishable = true;
    this.truncated = true;
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    if (!this.publishable) return;
    const truncated = this.truncated || this.capture.inputTruncated || this.pending.size > 0 || this.openWrites > 0;
    try {
      storeCapture(this.directory, {
        ...this.capture, events: this.events, truncated,
        ...(this.decisionId && this.anchor ? { lateral: { version: lateralVersion, anchor: this.anchor,
          finishedAt: new Date().toISOString(), priorUnprojectedWrite: this.priorUnprojectedWrite } } : {}),
        coverage: this.capture.historyStatus === "available" && !truncated &&
          this.events.some(({ event }) => event === "decision") ? "focal_decision_observed" : "partial",
      });
    } catch {
      // Publication is best-effort.
    }
  }
}

export function startObservation(msg: ChannelMessage, history: readonly MessageDoc[] | null, startedAt: string, readState: () => unknown, readLateralState?: () => unknown) {
  try {
    const { SIN_RDA_CAPTURE, SIN_RDA_HOTEL_ID, SIN_RDA_CONVERSATION_ID, SIN_RDA_DIRECTORY } = process.env;
    if (SIN_RDA_CAPTURE !== "1" || msg.channel !== "web" || msg.direction === "out" ||
        !SIN_RDA_HOTEL_ID || SIN_RDA_HOTEL_ID !== msg.hotelId ||
        !SIN_RDA_CONVERSATION_ID || SIN_RDA_CONVERSATION_ID !== msg.conversationId ||
        !SIN_RDA_DIRECTORY || !msg.messageId || !msg.content?.trim()) return;
    const turn = { hotelId: ref(msg.hotelId), conversationId: ref(msg.conversationId), turnId: ref(msg.messageId) };
    if (!turn.hotelId || !turn.conversationId || !turn.turnId) return;
    const message = text(msg.content);
    if (!message.trim()) return;
    const sourceRef = ref(msg.sourceMsgId);
    const key = hash(JSON.stringify([turn.hotelId, turn.conversationId, sourceRef ?? turn.turnId, instrument]));
    return new TurnObservation(SIN_RDA_DIRECTORY, {
      version: captureVersion, instrument, recordedAt: startedAt, key, sourceRef,
      turn: { hotelId: turn.hotelId, conversationId: turn.conversationId, turnId: turn.turnId },
      historyStatus: history === null ? "unavailable" : "available",
      input: history === null ? null : {
        caseId: key, message: message.slice(0, maxText), allowedContext: priorDialogue(msg, history, startedAt),
      },
      inputTruncated: msg.content.length > maxText || message.length > maxText,
      before: projectState(readState()),
    }, { hotelId: msg.hotelId, conversationId: msg.conversationId, messageId: msg.messageId },
    readLateralState ? projectLateralDocument(readLateralState()) : undefined);
  } catch {
    return undefined;
  }
}

type ObservationScope = { observer: TurnObservation; active: boolean };
const observationScope = new AsyncLocalStorage<ObservationScope | undefined>();

function runIsolated<T>(scope: ObservationScope | undefined, run: () => T): T {
  let entered = false;
  try {
    return observationScope.run(scope, () => {
      entered = true;
      return run();
    });
  } catch (error) {
    if (entered) throw error;
    scope?.observer.markPartial();
    const previous = observationScope.getStore();
    if (!previous) return run();
    // A failed child setup must not attribute the invocation to the parent.
    observationScope.enterWith(undefined);
    try {
      return run();
    } finally {
      observationScope.enterWith(previous);
    }
  }
}

export function withoutTurnObservation<T>(run: () => T): T {
  return observationScope.getStore() ? runIsolated(undefined, run) : run();
}

export function withTurnObservation<T>(
  observer: TurnObservation | undefined, run: () => Promise<T>,
): Promise<T> {
  if (!observer) return run();
  return runIsolated({ observer, active: true }, async () => {
    try {
      return await run();
    } finally {
      observer.finish();
    }
  });
}

const activeScope = (scope: ObservationScope | undefined): scope is ObservationScope =>
  !!scope?.active && scope.observer.isOpen();

export function observeGraphInvocation<T>(invoke: () => T): { result: T; close?: () => void } {
  const parent = observationScope.getStore();
  if (!activeScope(parent)) return { result: invoke() };
  const child = { ...parent };
  const close = () => { child.active = false; };
  try {
    return { result: runIsolated(child, invoke), close };
  } catch (error) {
    close();
    throw error;
  }
}

export function observeWriteRequest(
  hotelId: string, conversationId: string, set: Record<string, unknown>, unset: Record<string, unknown>,
  updatedAt: string, observation?: WriteObservation,
) {
  const scope = observationScope.getStore();
  if (!activeScope(scope) || !scope.observer.matchesObject(hotelId, conversationId)) return;
  try {
    const facets = projectWrite(set, unset);
    const label = typeof observation === "string" ? observation : undefined;
    const decisionId = typeof observation === "object" ? observation.decisionId : undefined;
    const setPaths = scope.observer.observesLateral() ? effectivePaths(set) : undefined;
    const unsetPaths = setPaths ? effectivePaths(unset) : undefined;
    const lateral = setPaths && unsetPaths ? {
      decisionId, category: set.lastCategory === null ? null : token(set.lastCategory),
      set: setPaths, unset: unsetPaths,
      protectedSet: protectedWritePaths(setPaths),
      protectedUnset: protectedWritePaths(unsetPaths),
    } : undefined;
    if (!lateral && !Object.values(facets).some(value => value !== undefined)) {
      scope.observer.noteUnprojectedWriteBeforeDecision();
      return;
    }
    const operationId = scope.observer.recordWriteRequest({ facets, label, updatedAt, lateral });
    if (operationId) return { scope, operationId };
  } catch {
    scope.observer.markPartial();
  }
}

export function observeWriteResult(
  operation: ReturnType<typeof observeWriteRequest>,
  disposition: "accepted" | "owned-miss" | "unowned-miss" | "uncertain",
  receipt?: unknown,
) {
  if (!operation || !activeScope(operation.scope) || observationScope.getStore() !== operation.scope) return;
  try {
    const { matchedCount, modifiedCount, upsertedCount } = object(receipt);
    const counts = {
      matchedCount: count(matchedCount), modifiedCount: count(modifiedCount), upsertedCount: count(upsertedCount),
    };
    const classified = classifyUpdateOneCounts({ matchedCount, modifiedCount, upsertedCount });
    const outcome = disposition === "accepted" && classified !== "rejected" ? classified
      : (disposition === "owned-miss" || disposition === "unowned-miss") && classified === "rejected"
        ? "rejected" : "uncertain";
    operation.scope.observer.recordWriteResult(operation.operationId, { outcome, ...counts });
  } catch {
    operation.scope.observer.markPartial();
  }
}
