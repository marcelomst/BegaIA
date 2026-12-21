// Path: lib/experimental/sinRda/capture.ts
import { createHash } from "node:crypto";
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
const writers = new Set([
  "persistAvailabilityInquiry", "persistCreateDraft", "persistCreateDraftSnapshot", "initializeCreateDraftIfLatest",
]);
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
type Fields = NonNullable<ReturnType<typeof projectEvent>>;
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
  private focal = false;
  private truncated = false;
  private closed = false;

  constructor(private readonly directory: string, private readonly capture: Omit<Capture, "events" | "coverage" | "truncated">) {}

  accepts(event: string, point: string) {
    if (this.closed) return false;
    if (event === "decision") return decisionPoints.has(point);
    if (event === "state-request" || event === "state-result") return writers.has(point);
    if (event === "domain-request" || event === "domain-result") return domainPoints.has(point);
    return this.focal && event === "reply" && (point === "persist_suggestion" || point === "emit_web");
  }

  record(event: string, point: string, raw: Record<string, unknown>) {
    try {
      const fields = projectEvent(event, raw);
      if (!fields) return;
      if (this.events.length >= maxEvents) {
        this.truncated = true;
        return;
      }
      const id = `${this.capture.key}.${this.events.length + 1}`;
      let operationId: string | undefined;
      if (event.endsWith("-request")) {
        operationId = id;
        this.pending.set(point, id);
      } else if (event.endsWith("-result")) {
        operationId = this.pending.get(point);
        this.pending.delete(point);
      }
      this.events.push({ id, event, point, operationId, fields });
      this.focal = true;
    } catch {
      this.truncated = true;
    }
  }

  markPartial() {
    this.focal = true;
    this.truncated = true;
  }

  finish() {
    this.closed = true;
    if (!this.focal) return;
    const truncated = this.truncated || this.capture.inputTruncated || this.pending.size > 0;
    storeCapture(this.directory, {
      ...this.capture, events: this.events, truncated,
      coverage: this.capture.historyStatus === "available" && !truncated &&
        this.events.some(({ event }) => event === "decision") ? "focal_decision_observed" : "partial",
    });
  }
}

export function startObservation(msg: ChannelMessage, history: readonly MessageDoc[] | null, startedAt: string, readState: () => unknown) {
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
    });
  } catch {
    return undefined;
  }
}
