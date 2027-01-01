// Path: /lib/demoAstraBaseline/contract.ts

import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildBaselineControlDocument,
  canonicalJson,
  DEMO_ASTRA_APPLY_CONFIRMATION,
  DEMO_ASTRA_BASELINE_VERSION,
  DEMO_ASTRA_HOTEL_ID,
  DEMO_ASTRA_OBJECTS,
  DEMO_ASTRA_SOURCE_CONTRACT,
  KNOWN_DEVELOPER_KEYSPACES,
  SAAS_TARGET, CONDITIONAL_CAPACITY, INDEX_ESTIMATES, DEMO_ASTRA_RECOVERY_CONFIRMATION,
  SYNTHETIC_HOTEL_CONFIG,
  SYNTHETIC_HOTEL_CONFIG_SHA256,
} from "@/lib/demoAstraBaseline/manifest";
import type { BaselineObjectContract } from "@/lib/demoAstraBaseline/manifest";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));
const MAX_INSPECTED_ROWS = 1_001;

export type TargetIdentityInput = Readonly<{
  endpoint: string;
  keyspace: string;
  expectedFingerprint: string;
}>;

export type VerifiedTargetIdentity = Readonly<{
  endpoint: string;
  keyspace: string;
  fingerprint: string;
}>;

export type SeedDocument = Readonly<{
  objectName: "baseline_control" | "hotel_config" | "category_registry" | "system_playbook";
  key: Readonly<Record<string, unknown>>;
  value: Readonly<Record<string, unknown>>;
}>;

export type PhysicalSchemaStatus = "compatible" | "incompatible" | "unverified";

export type ObjectInspection = Readonly<{
  exists: boolean;
  rowCount: number;
  truncated?: boolean;
  schemaStatus: PhysicalSchemaStatus;
}>;

export type NamespaceInventory = Readonly<{
  collections: readonly string[];
  tables: readonly string[];
  collectionsComplete: boolean;
  tablesComplete: boolean;
  permissionsVerified: boolean;
}>;

export type PermissionInspection = Readonly<{
  metadataRead: boolean;
  dataRead: boolean;
  schemaWrite: boolean;
  dataWrite: boolean;
  verified: boolean;
  method: string;
}>;

export type CapacityEvidence = Readonly<{
  physicalIndexes: number;
  effectiveQuota: number | null;
  mode?: "confirmed" | "conditional";
  approvedPlan?: string;
  schemaDigest?: string;
  admitted: boolean;
  consistent: boolean;
  // Conservative additional indexes for every missing object, including POI.
  remaining: number;
}>;

export interface DemoAstraBaselineAdapter {
  inspectCapacity(missing: readonly string[]): Promise<CapacityEvidence>;
  inspectNamespace(): Promise<NamespaceInventory>;
  inspectPermissions(): Promise<PermissionInspection>;
  inspectObject(object: BaselineObjectContract, limit: number): Promise<ObjectInspection>;
  getDocument(objectName: string, key: Readonly<Record<string, unknown>>): Promise<Record<string, unknown> | null>;
  createObject(object: BaselineObjectContract, authorization?: object): Promise<void>;
  upsertDocument(document: SeedDocument, authorization?: object): Promise<void>;
}

// Snapshot only contractual primitives. CLI formatting never reads the public
// properties of a thrown value, even if a caller has replaced them.
const publicCodes = new Set([
  "ADMINISTRATIVE_REVIEW_INVALID", "APPLICATION_KEYSPACE_MISMATCH", "APPLY_CONFIRMATION_REQUIRED",
  "BASELINE_OBJECT_MISSING", "CAPACITY_CHANGED", "CAPACITY_NOT_ADMITTED",
  "CATEGORY_REGISTRY_SOURCE_INVALID", "CLI_COMMAND_INVALID", "CLI_OPTION_AMBIGUOUS", "CLI_OPTION_DUPLICATE",
  "CLI_OPTION_INVALID", "CQL_OPERATION_FAILED", "CQL_RESULT_INCOMPLETE", "CQL_TARGET_MISMATCH",
  "CREATION_INVENTORY_MISMATCH", "DATABASE_IDENTITY_MISMATCH", "DEMO_ASTRA_TOKEN_REQUIRED",
  "DEVELOPER_KEYSPACE_REJECTED", "EXECUTION_CLAIM_FAILED", "EXECUTION_NOT_AUTHORIZED",
  "EXPECTED_TARGET_FINGERPRINT_REQUIRED", "EXTERNAL_SESSION_REJECTED", "MANIFEST_SEED_MAPPING_INCOMPLETE",
  "MUTATION_NOT_AUTHORIZED", "NAMESPACE_INVENTORY_AMBIGUOUS", "NAMESPACE_INVENTORY_FAILED",
  "NAMESPACE_INVENTORY_INCOMPLETE", "NAMESPACE_INVENTORY_OBJECT_MISMATCH",
  "NAMESPACE_INVENTORY_PERMISSION_UNVERIFIED", "NAMESPACE_INVENTORY_REQUIRED",
  "OPERATIONAL_STATE_NOT_EMPTY", "PARTIAL_RECOVERY_AUTHORIZATION_REQUIRED", "PHYSICAL_SCHEMA_MISMATCH",
  "PHYSICAL_SCHEMA_UNVERIFIED", "PROVIDER_RESPONSE_ERROR", "REGISTRY_INSERT_REJECTED",
  "REGISTRY_PROJECTION_LOSS", "SEEDED_DOCUMENT_MISMATCH", "SEEDED_OBJECT_CARDINALITY_MISMATCH",
  "SESSION_CLOSED", "SESSION_EVIDENCE_CHANGED", "SESSION_EVIDENCE_REQUIRED",
  "SOURCE_PATH_ESCAPES_REPOSITORY", "SYNTHETIC_HOTEL_CONFIG_HASH_MISMATCH", "SYNTHETIC_HOTEL_ID_INVALID",
  "SYNTHETIC_OPERATIONAL_STATE_NOT_EMPTY", "SYNTHETIC_SEED_CONTAINS_CREDENTIAL_FIELD",
  "SYNTHETIC_SEED_CONTAINS_PERSONAL_CONTACT", "SYNTHETIC_SEED_NOT_WEB_ONLY",
  "SYNTHETIC_SEED_USERS_NOT_EMPTY", "SYNTHETIC_WEB_CHANNEL_INVALID", "SYSTEM_CONFIG_INVALID",
  "SYSTEM_MAPPING_INVALID", "SYSTEM_PLAYBOOK_SOURCE_INVALID", "TABLE_SCHEMA_NOT_VERSIONED",
  "TARGET_CHANGED", "TARGET_CONTENT_UNBOUNDED", "TARGET_CONTENT_UNVERIFIED",
  "TARGET_DOCUMENT_INSERT_FAILED", "TARGET_DOCUMENT_READ_FAILED", "TARGET_ENDPOINT_AMBIGUOUS",
  "TARGET_ENDPOINT_INVALID", "TARGET_ENDPOINT_MUST_USE_HTTPS", "TARGET_FINGERPRINT_MISMATCH",
  "TARGET_INSPECTION_FAILED", "TARGET_KEYSPACE_AMBIGUOUS", "TARGET_KEYSPACE_REQUIRED",
  "TARGET_NOT_AUTHORIZED", "TARGET_NOT_EMPTY", "TARGET_OBJECT_CREATE_FAILED",
  "UNAUTHORIZED_NAMESPACE_COLLECTION", "UNAUTHORIZED_NAMESPACE_TABLE", "VERSIONED_SOURCE_HASH_MISMATCH",
  "VERSIONED_SOURCE_MISSING", "WRITE_PERMISSIONS_NOT_VERIFIED",
]);
const contractCodes = new WeakMap<object, string>();

export class BaselineContractError extends Error {
  constructor(readonly code: string) {
    super(typeof code === "string" ? code : "UNEXPECTED_FAILURE");
    if (typeof code === "string" && publicCodes.has(code)) contractCodes.set(this, code);
    this.name = "BaselineContractError";
  }
}

type CreationFailureClass = "QUERY_INVALID" | "AUTHORIZATION_DENIED" | "PROVIDER_REJECTED" |
  "TIMEOUT" | "TRANSPORT" | "DATA_API_INTERNAL" | "UNKNOWN";

// Only these protocol codes may leave the provider boundary.
const cqlFailures = new Map<number, CreationFailureClass>([
  [0x2000, "QUERY_INVALID"], [0x2200, "QUERY_INVALID"],
  [0x0100, "AUTHORIZATION_DENIED"], [0x2100, "AUTHORIZATION_DENIED"],
  [0x1100, "TIMEOUT"], [0x1200, "TIMEOUT"],
  [0x1001, "PROVIDER_REJECTED"], [0x2300, "PROVIDER_REJECTED"], [0x2400, "PROVIDER_REJECTED"],
]);
const apiFailures = new Map<string, CreationFailureClass>([
  ["UNAUTHORIZED", "AUTHORIZATION_DENIED"], ["UNAUTHENTICATED", "AUTHORIZATION_DENIED"],
  ["FORBIDDEN", "AUTHORIZATION_DENIED"], ["LIMIT_EXCEEDED", "PROVIDER_REJECTED"],
  ["COLLECTION_ALREADY_EXISTS", "PROVIDER_REJECTED"], ["INTERNAL_SERVER_ERROR", "DATA_API_INTERNAL"],
  ["TIMEOUT", "TIMEOUT"],
]);
const transportCodes = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH"]);

type CreationDiagnostic = Readonly<{
  phase: "schema";
  object: string;
  kind: BaselineObjectContract["kind"];
  interface: "cql" | "data_api";
  failureClass: CreationFailureClass;
  providerCode: string | number | null;
  httpStatus?: number;
}>;

// Never trust extra properties attached to an exception by a caller.
const creationDiagnostics = new WeakMap<object, CreationDiagnostic>();
export function sanitizedContractFailure(error: unknown) {
  const key = typeof error === "object" && error !== null ? error : null;
  const code = (key && contractCodes.get(key)) ?? "UNEXPECTED_FAILURE";
  const detail = key && creationDiagnostics.get(key);
  return { ok: false, code, ...detail };
}

function classifyCreation(kind: BaselineObjectContract["kind"], cause: unknown):
    Pick<CreationDiagnostic, "failureClass" | "providerCode" | "httpStatus"> {
  function own(value: unknown, key: string): unknown {
    if (!value || typeof value !== "object") return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
  }

  const classes = new Set<CreationFailureClass>();
  const codes = new Set<string | number>();
  const name = own(cause, "name");
  let httpStatus: number | undefined;
  let rejected = false;
  for (const code of [own(cause, "code"), own(own(cause, "cause"), "code")]) {
    if (typeof code === "string" && (code === "ETIMEDOUT" || transportCodes.has(code))) {
      classes.add(code === "ETIMEDOUT" ? "TIMEOUT" : "TRANSPORT");
      codes.add(code);
    }
  }
  if (kind === "table") {
    const code = own(cause, "code");
    if (typeof code === "number" && cqlFailures.has(code)) {
      classes.add(cqlFailures.get(code)!);
      codes.add(code);
    }
    if (name === "AuthenticationError") classes.add("AUTHORIZATION_DENIED");
    if (name === "OperationTimedOutError") classes.add("TIMEOUT");
  } else {
    const status = own(cause, "status");
    if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) httpStatus = status;
    if (httpStatus === 401 || httpStatus === 403) classes.add("AUTHORIZATION_DENIED");
    if (name === "DataAPITimeoutError" || httpStatus === 408 || httpStatus === 504) classes.add("TIMEOUT");
    rejected = httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500;

    function collect(descriptor: unknown) {
      const code = own(descriptor, "errorCode");
      const family = own(descriptor, "family");
      if (typeof code === "string" && apiFailures.has(code)) {
        classes.add(apiFailures.get(code)!);
        codes.add(code);
      }
      if (family === "SERVER") classes.add("DATA_API_INTERNAL");
      if (family === "REQUEST") rejected = true;
    }

    // SDK 2.0.1 exposes errorDescriptors via a prototype getter backed by
    // rawResponse.errors. Read the backing data without invoking the getter.
    for (const list of [own(cause, "errorDescriptors"), own(cause, "errors"), own(own(cause, "rawResponse"), "errors")]) {
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) collect(own(list, String(i)));
    }
    collect(own(cause, "error"));
  }
  if (!classes.size && rejected) classes.add("PROVIDER_REJECTED");
  const failureClass = classes.size === 1 ? [...classes][0] : "UNKNOWN";
  const providerCode = classes.size === 1 && codes.size === 1 ? [...codes][0] : null;
  return { failureClass, providerCode, httpStatus };
}

export function objectCreationFailure(name: string, cause: unknown) {
  const error = new BaselineContractError("TARGET_OBJECT_CREATE_FAILED");
  const object = DEMO_ASTRA_OBJECTS.find(entry => entry.name === name);
  if (!object) return error;
  let detail: ReturnType<typeof classifyCreation>;
  try {
    detail = classifyCreation(object.kind, cause);
  } catch {
    // A malformed provider exception (including throwing getters) is never serialized.
    detail = { failureClass: "UNKNOWN", providerCode: null };
  }
  creationDiagnostics.set(error, Object.freeze({
    phase: "schema", object: object.name, kind: object.kind,
    interface: object.kind === "table" ? "cql" : "data_api", ...detail,
  }));
  return error;
}

export type PlanAction = Readonly<{
  object: string;
  action:
    | "create"
    | "seed"
    | "verify-empty"
    | "verify-seed"
    | "blocked-schema-unverified"
    | "blocked-schema-incompatible";
}>;

export type BaselinePlan = Readonly<{
  mode: "plan";
  writes: false;
  target: Readonly<{ keyspace: string; fingerprint: string }>;
  baselineVersion: string;
  planFingerprint: string;
  physicalIndexes: number;
  effectiveQuota: number | null;
  capacityMode: "confirmed" | "conditional" | "unconfirmed";
  capacityAdmitted: boolean;
  recoveryRequired: boolean;
  writePermissionsReviewed: boolean;
  actions: readonly PlanAction[];
}>;

export type BaselineVerification = Readonly<{
  mode: "verify";
  verification: "frozen" | "active";
  writes: false;
  ok: true;
  target: Readonly<{ keyspace: string; fingerprint: string }>;
  baselineVersion: string;
  objectsVerified: number;
  seedDocumentsVerified: number;
}>;

export type BaselineApplyResult = Readonly<{
  mode: "apply";
  ok: true;
  idempotent: boolean;
  target: Readonly<{ keyspace: string; fingerprint: string }>;
  baselineVersion: string;
  createdObjects: number;
  upsertedDocuments: number;
}>;

export type RecoveryPlan = Readonly<{
  mode: "recovery";
  writes: false;
  target: Readonly<{ keyspace: string; fingerprint: string }>;
  baselineVersion: string;
  destructiveOperations: readonly [];
  steps: readonly string[];
}>;

function normalizeEndpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BaselineContractError("TARGET_ENDPOINT_INVALID");
  }
  if (url.protocol !== "https:") throw new BaselineContractError("TARGET_ENDPOINT_MUST_USE_HTTPS");
  if (url.username || url.password || url.search || url.hash) {
    throw new BaselineContractError("TARGET_ENDPOINT_AMBIGUOUS");
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new BaselineContractError("TARGET_ENDPOINT_AMBIGUOUS");
  }
  return url.origin.toLowerCase();
}

export function computeTargetFingerprint(endpoint: string, keyspace: string): string {
  const normalizedEndpoint = normalizeEndpoint(endpoint);
  const normalizedKeyspace = String(keyspace ?? "").trim();
  if (!normalizedKeyspace) throw new BaselineContractError("TARGET_KEYSPACE_REQUIRED");
  const material = [
    "begaia-demo-astra-target-v1",
    `endpoint=${normalizedEndpoint}`,
    `keyspace=${normalizedKeyspace}`,
  ].join("\n");
  return crypto.createHash("sha256").update(material).digest("hex");
}

export function assertTargetIdentity(input: TargetIdentityInput): VerifiedTargetIdentity {
  const endpoint = normalizeEndpoint(input.endpoint);
  const keyspace = String(input.keyspace ?? "").trim();
  if (!keyspace) throw new BaselineContractError("TARGET_KEYSPACE_REQUIRED");
  if (KNOWN_DEVELOPER_KEYSPACES.some((known) => known.toLowerCase() === keyspace.toLowerCase())) {
    throw new BaselineContractError("DEVELOPER_KEYSPACE_REJECTED");
  }
  if (!/^[a-zA-Z][a-zA-Z0-9_]{1,47}$/.test(keyspace)) {
    throw new BaselineContractError("TARGET_KEYSPACE_AMBIGUOUS");
  }
  const fingerprint = computeTargetFingerprint(endpoint, keyspace);
  const expected = String(input.expectedFingerprint ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    throw new BaselineContractError("EXPECTED_TARGET_FINGERPRINT_REQUIRED");
  }
  if (fingerprint !== expected) {
    throw new BaselineContractError("TARGET_FINGERPRINT_MISMATCH");
  }
  const authorized = `https://${SAAS_TARGET.databaseId}-${SAAS_TARGET.region}.apps.astra.datastax.com`;
  if (endpoint !== authorized || keyspace !== SAAS_TARGET.keyspace || fingerprint !== SAAS_TARGET.fingerprint) {
    throw new BaselineContractError("TARGET_NOT_AUTHORIZED");
  }
  return { endpoint, keyspace, fingerprint };
}

async function sha256File(filePath: string): Promise<string> {
  return crypto.createHash("sha256").update(await fs.readFile(filePath)).digest("hex");
}

async function listFilesRecursive(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listFilesRecursive(absolute));
    } else if (entry.isFile() && !entry.name.endsWith(":Zone.Identifier")) {
      files.push(absolute);
    }
  }
  return files.sort((left, right) => left.localeCompare(right));
}

async function sha256DirectoryLikeSha256sum(directory: string): Promise<string> {
  const lines: string[] = [];
  for (const absolute of await listFilesRecursive(directory)) {
    const relative = path.relative(REPO_ROOT, absolute).split(path.sep).join("/");
    lines.push(`${await sha256File(absolute)}  ${relative}\n`);
  }
  return crypto.createHash("sha256").update(lines.join("")).digest("hex");
}

export async function verifyVersionedSources(): Promise<void> {
  for (const source of DEMO_ASTRA_SOURCE_CONTRACT) {
    const absolute = path.resolve(REPO_ROOT, source.path);
    if (!absolute.startsWith(`${REPO_ROOT}${path.sep}`)) {
      throw new BaselineContractError("SOURCE_PATH_ESCAPES_REPOSITORY");
    }
    let actual: string;
    try {
      const stat = await fs.stat(absolute);
      actual = stat.isDirectory()
        ? await sha256DirectoryLikeSha256sum(absolute)
        : await sha256File(absolute);
    } catch {
      throw new BaselineContractError("VERSIONED_SOURCE_MISSING");
    }
    if (actual !== source.sha256) throw new BaselineContractError("VERSIONED_SOURCE_HASH_MISMATCH");
  }
}

function assertNoForbiddenStructuredFields(value: unknown, pathParts: string[] = []): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoForbiddenStructuredFields(entry, [...pathParts, String(index)]));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
    if (/password|secret|credential|apikey|token|username/.test(normalized)) {
      throw new BaselineContractError("SYNTHETIC_SEED_CONTAINS_CREDENTIAL_FIELD");
    }
    assertNoForbiddenStructuredFields(nested, [...pathParts, key]);
  }
}

export function assertSyntheticSeedSafe(documents: readonly SeedDocument[]): void {
  const hotelConfig = documents.find((document) => document.objectName === "hotel_config")?.value;
  if (!hotelConfig || hotelConfig.hotelId !== DEMO_ASTRA_HOTEL_ID) {
    throw new BaselineContractError("SYNTHETIC_HOTEL_ID_INVALID");
  }
  if (!Array.isArray(hotelConfig.users) || hotelConfig.users.length !== 0) {
    throw new BaselineContractError("SYNTHETIC_SEED_USERS_NOT_EMPTY");
  }
  const global = documents.find(d => d.objectName === "hotel_config" && d.value.hotelId === "system")?.value;
  if (!global || canonicalJson(global.users) !== "[]" || canonicalJson(global.channelConfigs) !== "{}" ||
      Object.keys(global).some(k => !["_id", "hotelId", "users", "channelConfigs", "iso3to1"].includes(k))) {
    throw new BaselineContractError("SYSTEM_CONFIG_INVALID");
  }
  const channels = hotelConfig.channelConfigs as Record<string, unknown> | undefined;
  if (!channels || Object.keys(channels).length !== 1 || !channels.web) {
    throw new BaselineContractError("SYNTHETIC_SEED_NOT_WEB_ONLY");
  }
  const web = channels.web as Record<string, unknown>;
  if (web.enabled !== true || web.mode !== "automatic") {
    throw new BaselineContractError("SYNTHETIC_WEB_CHANNEL_INVALID");
  }
  const contacts = hotelConfig.contacts as Record<string, unknown> | undefined;
  if (contacts && ["email", "phone", "whatsapp"].some((field) => contacts[field])) {
    throw new BaselineContractError("SYNTHETIC_SEED_CONTAINS_PERSONAL_CONTACT");
  }
  const forbiddenSeedTargets = new Set(["guests", "conversations", "messages", "conv_state", "demo_cm_reservations"]);
  if (documents.some((document) => forbiddenSeedTargets.has(document.objectName))) {
    throw new BaselineContractError("SYNTHETIC_OPERATIONAL_STATE_NOT_EMPTY");
  }
  documents.forEach((document) => assertNoForbiddenStructuredFields(document.value));
}

function parseJsonLines(raw: string): Record<string, unknown>[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

type Row = Record<string, unknown>;

export function projectRegistry(entry: Row): Row {
  const { categoryId, name, enabled, fallback, intents, version, audience } = entry;
  const router = entry.router as Row;
  const retriever = entry.retriever as Row;
  const templates = Object.entries(entry.templates as Row).map(([lang, template]) => [
    lang, canonicalJson(audience === undefined ? template : { ...(template as Row), audience }),
  ]);
  return {
    categoryId, name, enabled, fallback, intents, version,
    routerCategory: router.category, routerPromptKey: router.promptKey,
    retrieverTopK: retriever.topK, retrieverFilters: retriever.filters,
    templates: Object.fromEntries(templates),
  };
}

export function restoreRegistry(row: Row): Row {
  const { categoryId, name, enabled, fallback, intents, version } = row;
  const result: Row = {
    categoryId, name, enabled, fallback, intents, version,
    router: { category: row.routerCategory, promptKey: row.routerPromptKey },
    retriever: { topK: row.retrieverTopK, filters: row.retrieverFilters },
  };
  result.templates = Object.fromEntries(Object.entries(row.templates as Record<string, string>).map(([lang, json]) => {
    const { audience, ...template } = JSON.parse(json);
    if (audience !== undefined) result.audience = audience;
    return [lang, template];
  }));
  return result;
}

async function systemConfig() {
  // Read only the pinned literal. Importing the update script would execute a write.
  const source = DEMO_ASTRA_SOURCE_CONTRACT.find(entry => entry.id === "system_languages")!;
  const script = await fs.readFile(path.join(REPO_ROOT, source.path), "utf8");
  const literal = script.match(/const iso3to1 = [{]([^}]+)[}]/)?.[1] ?? "";
  const pairs = Array.from(literal.matchAll(/^\s*([a-z]{3}): "([a-z]{2})",/gm), m => [m[1], m[2]]);
  const iso3to1 = Object.fromEntries(pairs);
  if (Object.keys(iso3to1).length !== 14 || iso3to1.spa !== "es") {
    throw new BaselineContractError("SYSTEM_MAPPING_INVALID");
  }
  return { _id: "system", hotelId: "system", users: [], channelConfigs: {}, iso3to1 };
}

export async function loadSeedDocuments(targetFingerprint: string): Promise<readonly SeedDocument[]> {
  await verifyVersionedSources();
  const hotelConfigHash = crypto.createHash("sha256").update(canonicalJson(SYNTHETIC_HOTEL_CONFIG)).digest("hex");
  if (hotelConfigHash !== SYNTHETIC_HOTEL_CONFIG_SHA256) {
    throw new BaselineContractError("SYNTHETIC_HOTEL_CONFIG_HASH_MISMATCH");
  }
  const categories = JSON.parse(
    await fs.readFile(path.join(REPO_ROOT, "seeds/category_registry.json"), "utf8"),
  ) as Record<string, unknown>[];
  const playbooks = parseJsonLines(
    await fs.readFile(path.join(REPO_ROOT, "seeds/system_playbook.seed.jsonl"), "utf8"),
  );
  if (categories.length !== 27 || new Set(categories.map(c => c.categoryId)).size !== 27 || categories.some((entry) => typeof entry.categoryId !== "string")) {
    throw new BaselineContractError("CATEGORY_REGISTRY_SOURCE_INVALID");
  }
  if (playbooks.length !== 3 || new Set(playbooks.map(p => p._id)).size !== 3 || playbooks.some((entry) => entry.language !== "spa" || typeof entry._id !== "string" || typeof entry.text !== "string")) {
    throw new BaselineContractError("SYSTEM_PLAYBOOK_SOURCE_INVALID");
  }
  const system = await systemConfig();
  const documents: SeedDocument[] = [
    { objectName: "hotel_config", key: { hotelId: DEMO_ASTRA_HOTEL_ID }, value: SYNTHETIC_HOTEL_CONFIG },
    { objectName: "hotel_config", key: { hotelId: "system" }, value: system },
    ...categories.map(entry => {
      const value = projectRegistry(entry);
      if (canonicalJson(restoreRegistry(value)) !== canonicalJson(entry)) {
        throw new BaselineContractError("REGISTRY_PROJECTION_LOSS");
      }
      return { objectName: "category_registry" as const, key: { categoryId: entry.categoryId }, value };
    }),
    ...playbooks.map(entry => ({
      objectName: "system_playbook" as const,
      key: { _id: entry._id },
      value: { ...entry, langIso1: system.iso3to1.spa, uploadedAt: "2026-11-25T00:00:00.000Z" },
    })),
    {
      objectName: "baseline_control",
      key: { _id: `baseline:${DEMO_ASTRA_BASELINE_VERSION}` },
      value: buildBaselineControlDocument(targetFingerprint),
    },
  ];
  assertSyntheticSeedSafe(documents);
  return documents;
}

function assertUniqueInventoryNames(names: readonly string[]): void {
  if (names.some((name) => typeof name !== "string" || !name.trim())) {
    throw new BaselineContractError("NAMESPACE_INVENTORY_AMBIGUOUS");
  }
  if (new Set(names).size !== names.length) {
    throw new BaselineContractError("NAMESPACE_INVENTORY_AMBIGUOUS");
  }
}

async function inspectAll(adapter: DemoAstraBaselineAdapter): Promise<Map<string, ObjectInspection>> {
  let inventory: NamespaceInventory;
  try {
    inventory = await adapter.inspectNamespace();
  } catch (error) {
    if (error instanceof BaselineContractError) throw error;
    throw new BaselineContractError("NAMESPACE_INVENTORY_FAILED");
  }
  if (inventory.permissionsVerified !== true) {
    throw new BaselineContractError("NAMESPACE_INVENTORY_PERMISSION_UNVERIFIED");
  }
  if (inventory.collectionsComplete !== true || inventory.tablesComplete !== true) {
    throw new BaselineContractError("NAMESPACE_INVENTORY_INCOMPLETE");
  }
  assertUniqueInventoryNames(inventory.collections);
  assertUniqueInventoryNames(inventory.tables);
  const collectionNames = new Set(inventory.collections);
  const tableNames = new Set(inventory.tables);
  if (inventory.collections.some((name) => tableNames.has(name))) {
    throw new BaselineContractError("NAMESPACE_INVENTORY_AMBIGUOUS");
  }
  const authorizedCollections = new Set(
    DEMO_ASTRA_OBJECTS.filter((object) => object.kind === "collection").map((object) => object.name),
  );
  const authorizedTables = new Set(
    DEMO_ASTRA_OBJECTS.filter((object) => object.kind === "table").map((object) => object.name),
  );
  if (inventory.collections.some((name) => !authorizedCollections.has(name))) {
    throw new BaselineContractError("UNAUTHORIZED_NAMESPACE_COLLECTION");
  }
  if (inventory.tables.some((name) => !authorizedTables.has(name))) {
    throw new BaselineContractError("UNAUTHORIZED_NAMESPACE_TABLE");
  }

  const snapshots = new Map<string, ObjectInspection>();
  for (const object of DEMO_ASTRA_OBJECTS) {
    const snapshot = await adapter.inspectObject(object, MAX_INSPECTED_ROWS);
    const listed = object.kind === "collection"
      ? collectionNames.has(object.name)
      : tableNames.has(object.name);
    if (!Number.isSafeInteger(snapshot.rowCount) || snapshot.rowCount < 0 || (!listed && snapshot.rowCount)) {
      throw new BaselineContractError("TARGET_CONTENT_UNVERIFIED");
    }
    if (snapshot.exists !== listed) {
      throw new BaselineContractError("NAMESPACE_INVENTORY_OBJECT_MISMATCH");
    }
    snapshots.set(object.name, snapshot);
  }
  return snapshots;
}

function assertPhysicalSchemaVerified(snapshot: ObjectInspection): void {
  if (snapshot.schemaStatus !== "compatible" && snapshot.schemaStatus !== "incompatible") {
    throw new BaselineContractError("PHYSICAL_SCHEMA_UNVERIFIED");
  }
  if (snapshot.schemaStatus === "incompatible") {
    throw new BaselineContractError("PHYSICAL_SCHEMA_MISMATCH");
  }
}

function safeTarget(target: VerifiedTargetIdentity) {
  return { keyspace: target.keyspace, fingerprint: target.fingerprint } as const;
}

function documentsByObject(documents: readonly SeedDocument[]): Map<string, readonly SeedDocument[]> {
  const grouped = new Map<string, SeedDocument[]>();
  for (const document of documents) {
    const existing = grouped.get(document.objectName) ?? [];
    existing.push(document);
    grouped.set(document.objectName, existing);
  }
  return grouped;
}

export async function planBaseline(
  input: TargetIdentityInput,
  adapter: DemoAstraBaselineAdapter,
): Promise<BaselinePlan> {
  const target = assertTargetIdentity(input);
  const documents = await loadSeedDocuments(target.fingerprint);
  const snapshots = await inspectAll(adapter);
  const grouped = documentsByObject(documents);
  const actions: PlanAction[] = [];
  for (const object of DEMO_ASTRA_OBJECTS) {
    const snapshot = snapshots.get(object.name)!;
    if (!snapshot.exists) {
      actions.push({
        object: object.name,
        action: "create",
      });
    }
    if (snapshot.exists && snapshot.schemaStatus === "unverified") {
      actions.push({ object: object.name, action: "blocked-schema-unverified" });
    }
    if (snapshot.exists && snapshot.schemaStatus === "incompatible") {
      actions.push({ object: object.name, action: "blocked-schema-incompatible" });
    }
    actions.push({
      object: object.name,
      action: object.state === "empty" ? "verify-empty" : "verify-seed",
    });
    if (object.state === "seeded" && (grouped.get(object.name)?.length ?? 0) === 0) {
      throw new BaselineContractError("MANIFEST_SEED_MAPPING_INCOMPLETE");
    }
  }
  const canInitialize = !snapshots.get("baseline_control")!.rowCount &&
    [...snapshots.values()].every(s => !s.exists || s.schemaStatus === "compatible");
  const pending = canInitialize
    ? await checkContents(adapter, snapshots, documents.filter(d => d.objectName !== "baseline_control"), "partial")
    : [];
  const capacity = await measureCapacity(adapter, snapshots, pending);
  return {
    mode: "plan",
    planFingerprint: capacity.planFingerprint,
    physicalIndexes: capacity.physicalIndexes,
    effectiveQuota: capacity.effectiveQuota,
    capacityMode: capacity.mode ?? "unconfirmed",
    writes: false,
    target: safeTarget(target),
    baselineVersion: DEMO_ASTRA_BASELINE_VERSION,
    recoveryRequired: snapshots.get("baseline_control")!.rowCount === 0 && [...snapshots.values()].some(s => s.exists),
    writePermissionsReviewed: canWrite(await adapter.inspectPermissions()),
    capacityAdmitted: canInitialize && capacityAllowed(capacity),
    actions,
  };
}

function canWrite(permissions: PermissionInspection): boolean {
  if (!["synthetic-adapter", "administrative-review"].includes(permissions.method)) return false;
  return [permissions.verified, permissions.metadataRead, permissions.dataRead,
    permissions.schemaWrite, permissions.dataWrite].every(value => value === true);
}

async function measureCapacity(adapter: DemoAstraBaselineAdapter, snapshots: Map<string, ObjectInspection>,
  pending: readonly SeedDocument[]) {
  const missing = [...snapshots].filter(([, state]) => !state.exists).map(([name]) => name);
  const evidence = await adapter.inspectCapacity(missing);
  const planFingerprint = crypto.createHash("sha256").update(canonicalJson({
    target: SAAS_TARGET, baseline: buildBaselineControlDocument(SAAS_TARGET.fingerprint),
    objects: DEMO_ASTRA_OBJECTS, schemaDigest: evidence.schemaDigest ?? null, pending,
    initial: [...snapshots].map(([name, s]) => [name, s.exists, s.rowCount]),
    physicalIndexes: evidence.physicalIndexes, effectiveQuota: evidence.effectiveQuota,
    policy: evidence.mode === "conditional" ? CONDITIONAL_CAPACITY : "confirmed",
  })).digest("hex");
  return { ...evidence, missing, planFingerprint };
}

type Measurement = Awaited<ReturnType<typeof measureCapacity>>;

function capacityAllowed(current: Measurement, previous?: Measurement): boolean {
  const { admitted, consistent, physicalIndexes, effectiveQuota, remaining, missing } = current;
  if (current.mode && !previous && current.approvedPlan !== current.planFingerprint) return false;
  const conditional = current.mode === "conditional";
  if (conditional !== (effectiveQuota === null)) return false;
  const limit = conditional ? INDEX_ESTIMATES.conservative : effectiveQuota;
  if (admitted !== true || consistent !== true || limit === null ||
      ![physicalIndexes, limit, remaining].every(n => Number.isSafeInteger(n) && n >= 0)) return false;
  if (previous && (physicalIndexes < previous.physicalIndexes || previous.effectiveQuota !== effectiveQuota ||
      previous.mode !== current.mode || previous.approvedPlan !== current.approvedPlan ||
      previous.schemaDigest !== current.schemaDigest)) return false;
  const collections = DEMO_ASTRA_OBJECTS.filter(object => object.kind === "collection");
  const absent = collections.filter(object => missing.includes(object.name));
  if (remaining < absent.length || physicalIndexes < collections.length - absent.length) return false;
  if (!missing.length && remaining !== 0) return false;
  if (missing.includes("poi") && remaining < INDEX_ESTIMATES.withPoi - INDEX_ESTIMATES.withoutPoi) return false;
  return Math.max(INDEX_ESTIMATES.conservative, physicalIndexes + remaining) <= limit;
}

type VerificationMode = "frozen" | "active" | "partial";

async function checkContents(adapter: DemoAstraBaselineAdapter, snapshots: Map<string, ObjectInspection>,
  documents: readonly SeedDocument[], mode: VerificationMode): Promise<SeedDocument[]> {
  const grouped = documentsByObject(documents);
  const pending: SeedDocument[] = [];
  for (const object of DEMO_ASTRA_OBJECTS) {
    const snapshot = snapshots.get(object.name)!;
    const expected = grouped.get(object.name) ?? [];
    if (!snapshot.exists) {
      if (mode !== "partial") throw new BaselineContractError("BASELINE_OBJECT_MISSING");
      pending.push(...expected);
      continue;
    }
    assertPhysicalSchemaVerified(snapshot);
    const mutable = mode === "active" && object.name !== "baseline_control";
    if (snapshot.truncated && !mutable) throw new BaselineContractError("TARGET_CONTENT_UNBOUNDED");
    if (!mutable && !expected.length && snapshot.rowCount) throw new BaselineContractError("OPERATIONAL_STATE_NOT_EMPTY");
    let matched = 0;
    for (const document of expected) {
      const actual = await adapter.getDocument(object.name, document.key);
      if (!actual && mode === "partial") {
        pending.push(document);
        continue;
      }
      if (!actual || canonicalJson(actual) !== canonicalJson(document.value)) {
        throw new BaselineContractError("SEEDED_DOCUMENT_MISMATCH");
      }
      matched++;
    }
    if (!mutable && snapshot.rowCount !== matched) throw new BaselineContractError("SEEDED_OBJECT_CARDINALITY_MISMATCH");
  }
  return pending;
}

export async function verifyBaseline(
  input: TargetIdentityInput, adapter: DemoAstraBaselineAdapter, mode: "frozen" | "active" = "frozen",
): Promise<BaselineVerification> {
  const target = assertTargetIdentity(input);
  const documents = await loadSeedDocuments(target.fingerprint);
  await checkContents(adapter, await inspectAll(adapter), documents, mode);
  return {
    mode: "verify", verification: mode, writes: false, ok: true, target: safeTarget(target),
    baselineVersion: DEMO_ASTRA_BASELINE_VERSION, objectsVerified: DEMO_ASTRA_OBJECTS.length,
    seedDocumentsVerified: documents.length,
  };
}

type MutationPhase = "schema" | "seed" | "marker";
type Mutation = BaselineObjectContract | SeedDocument;

// Only applyBaseline can issue a one-use permit after its preflight. A forwarded
// call from another adapter (including a fixture) cannot redeem that permit.
const permits = new WeakMap<object, {
  adapter: DemoAstraBaselineAdapter; phase: MutationPhase; payload: string;
  run: object; recovery: boolean; planFingerprint: string;
}>();

export function consumeMutationPermit(adapter: DemoAstraBaselineAdapter, permit: object | undefined,
  phase: MutationPhase, payload: Mutation) {
  const grant = permit && permits.get(permit);
  if (permit) permits.delete(permit);
  if (!grant || grant.adapter !== adapter || grant.phase !== phase || grant.payload !== canonicalJson(payload)) {
    throw new BaselineContractError("MUTATION_NOT_AUTHORIZED");
  }
  return { recovery: grant.recovery, planFingerprint: grant.planFingerprint, run: grant.run };
}

export async function applyBaseline(
  input: TargetIdentityInput & Readonly<{ confirmation: string; recoveryConfirmation?: string }>,
  adapter: DemoAstraBaselineAdapter,
): Promise<BaselineApplyResult> {
  const target = assertTargetIdentity(input);
  if (input.confirmation !== DEMO_ASTRA_APPLY_CONFIRMATION) throw new BaselineContractError("APPLY_CONFIRMATION_REQUIRED");
  const documents = await loadSeedDocuments(target.fingerprint);
  let snapshots = await inspectAll(adapter);
  const result = { mode: "apply", ok: true, target: safeTarget(target), baselineVersion: DEMO_ASTRA_BASELINE_VERSION } as const;
  for (const snapshot of snapshots.values()) if (snapshot.exists) assertPhysicalSchemaVerified(snapshot);
  if (snapshots.get("baseline_control")!.rowCount) {
    await checkContents(adapter, snapshots, documents, "active");
    return { ...result, idempotent: true, createdObjects: 0, upsertedDocuments: 0 };
  }
  if ([...snapshots.values()].some(s => s.exists) && input.recoveryConfirmation !== DEMO_ASTRA_RECOVERY_CONFIRMATION) {
    throw new BaselineContractError("PARTIAL_RECOVERY_AUTHORIZATION_REQUIRED");
  }
  const seeds = documents.filter(d => d.objectName !== "baseline_control");
  const pending = await checkContents(adapter, snapshots, seeds, "partial");
  if (!canWrite(await adapter.inspectPermissions())) throw new BaselineContractError("WRITE_PERMISSIONS_NOT_VERIFIED");
  let capacity = await measureCapacity(adapter, snapshots, pending);
  if (!capacityAllowed(capacity)) throw new BaselineContractError("CAPACITY_NOT_ADMITTED");

  const recovery = [...snapshots.values()].some(s => s.exists);
  const run = {};
  const { planFingerprint } = capacity;
  async function mutate(phase: MutationPhase, payload: Mutation) {
    const permit = {};
    permits.set(permit, { adapter, phase, payload: canonicalJson(payload), recovery, planFingerprint, run });
    try {
      if ("kind" in payload) await adapter.createObject(payload, permit);
      else await adapter.upsertDocument(payload, permit);
    } finally {
      permits.delete(permit);
    }
  }

  let createdObjects = 0;
  for (const object of DEMO_ASTRA_OBJECTS) {
    if (snapshots.get(object.name)!.exists) continue;
    await mutate("schema", object);
    createdObjects++;
    snapshots = await inspectAll(adapter);
    const next = await measureCapacity(adapter, snapshots, pending);
    if (!capacityAllowed(next, capacity) ||
        (object.kind === "collection" && next.physicalIndexes === capacity.physicalIndexes)) {
      throw new BaselineContractError("CAPACITY_NOT_ADMITTED");
    }
    if (next.missing.includes(object.name) || next.missing.length !== capacity.missing.length - 1 ||
        next.missing.some(name => !capacity.missing.includes(name))) throw new BaselineContractError("CREATION_INVENTORY_MISMATCH");
    for (const state of snapshots.values()) if (state.exists) assertPhysicalSchemaVerified(state);
    capacity = next;
  }
  const current = await checkContents(adapter, snapshots, seeds, "partial");
  if (canonicalJson(current) !== canonicalJson(pending)) throw new BaselineContractError("TARGET_CHANGED");
  for (const document of pending) await mutate("seed", document);
  await checkContents(adapter, await inspectAll(adapter), seeds, "frozen");
  await mutate("marker", documents.find(d => d.objectName === "baseline_control")!);
  await verifyBaseline(input, adapter);
  return { ...result, idempotent: false, createdObjects, upsertedDocuments: pending.length + 1 };
}

export function buildRecoveryPlan(input: TargetIdentityInput): RecoveryPlan {
  const target = assertTargetIdentity(input);
  return {
    mode: "recovery",
    writes: false,
    target: safeTarget(target),
    baselineVersion: DEMO_ASTRA_BASELINE_VERSION,
    destructiveOperations: [],
    steps: [
      "Mantener el destino afectado fuera de tráfico y conservarlo para análisis.",
      "Requerir autorización específica para completar sólo faltantes compatibles.",
      "Conservar el destino V2 aprobado y detenerse ante discrepancias.",
      "Ejecutar plan para comprobar precondiciones sin escrituras.",
      "Ejecutar apply sólo mediante una autorización operacional independiente, confirmación explícita y permisos verificados.",
      "Ejecutar verify después del apply para comprobar el baseline resultante.",
      "Cambiar la configuración operacional únicamente en un hito de cutover separado.",
    ],
  };
}
