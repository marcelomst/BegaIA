// Path: /lib/demoAstraBaseline/astraAdapter.ts

import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { lstatSync, readFileSync, mkdirSync, realpathSync } from "node:fs";
import { Client, auth, policies } from "cassandra-driver";
import { DataAPIClient, Table } from "@datastax/astra-db-ts";
import { DEMO_CHANNEL_MANAGER_RESERVATIONS_SCHEMA } from "@/lib/db/demoChannelManagerReservations";
import { assertTargetIdentity, consumeMutationPermit, BaselineContractError, objectCreationFailure } from "@/lib/demoAstraBaseline/contract";
import type {
  CapacityEvidence, DemoAstraBaselineAdapter,
  NamespaceInventory,
  ObjectInspection,
  PermissionInspection,
  PhysicalSchemaStatus,
  SeedDocument,
} from "@/lib/demoAstraBaseline/contract";
import type { BaselineObjectContract } from "@/lib/demoAstraBaseline/manifest";
import { canonicalJson, COLLECTION_DEFAULT_TTL, CONDITIONAL_CAPACITY, DEMO_ASTRA_OBJECTS, sha256Text, SAAS_TARGET, VECTOR_CONTRACT, INDEX_ESTIMATES } from "@/lib/demoAstraBaseline/manifest";

const GUEST_ALIASES_SCHEMA = Table.schema({
  columns: {
    hotelid: "text",
    alias: "text",
    guestid: "text",
    createdat: "timestamp",
  },
  primaryKey: {
    partitionBy: ["hotelid"],
    partitionSort: { alias: 1 },
  },
});

const GUEST_ALIASES_BY_GUEST_SCHEMA = Table.schema({
  columns: {
    hotelid: "text",
    guestid: "text",
    alias: "text",
    createdat: "timestamp",
  },
  primaryKey: {
    partitionBy: ["hotelid", "guestid"],
    partitionSort: { alias: 1 },
  },
});

type Definition = {
  columns: Record<string, string>;
  primaryKey: { partitionBy: readonly string[]; partitionSort?: Record<string, number> };
};

const contentKey = ["hotelId", "category", "promptKey", "lang"];
const contentColumns = { hotelId: "text", category: "text", promptKey: "text", lang: "text" };

export const TABLE_SCHEMAS: Record<string, Definition> = {
  guest_aliases: GUEST_ALIASES_SCHEMA,
  guest_aliases_by_guest: GUEST_ALIASES_BY_GUEST_SCHEMA,
  demo_cm_reservations: DEMO_CHANNEL_MANAGER_RESERVATIONS_SCHEMA,
  message_guards: {
    columns: { hotel_id: "text", conversation_id: "text", direction: "text", source_msg_id: "text", created_at: "timestamp" },
    primaryKey: { partitionBy: ["hotel_id", "conversation_id"], partitionSort: { direction: 1, source_msg_id: 1 } },
  },
  category_registry: {
    columns: {
      categoryId: "text", name: "text", enabled: "boolean", routerCategory: "text", routerPromptKey: "text",
      retrieverTopK: "int", retrieverFilters: "map<text,text>", intents: "list<text>", templates: "map<text,text>",
      fallback: "text", version: "int", createdAt: "timestamp", updatedAt: "timestamp",
    },
    primaryKey: { partitionBy: ["categoryId"] },
  },
  hotel_content: {
    columns: { ...contentColumns, version: "text", body: "text", title: "text", type: "text", createdAt: "text", updatedAt: "text" },
    primaryKey: { partitionBy: contentKey, partitionSort: { version: 1 } },
  },
  hotel_version_index: {
    columns: { ...contentColumns, currentVersion: "text", currentId: "uuid", lastVersion: "text", lastId: "uuid" },
    primaryKey: { partitionBy: contentKey },
  },
  hotel_text_collection: {
    columns: {
      hotelId: "text", originalName: "text", version: "text", chunkIndex: "int", id: "uuid",
      author: "text", targetLang: "text", textPart: "text", uploadedAt: "timestamp", uploader: "text",
    },
    primaryKey: { partitionBy: ["hotelId", "originalName", "version"], partitionSort: { chunkIndex: 1 } },
  },
  category_overrides: {
    columns: {
      hotelId: "text", categoryId: "text", enabled: "boolean", preferLang: "text", preferVersion: "text",
      preferContentId: "text", routerOverrideCategory: "text", routerOverridePromptKey: "text",
      retrieverOverrideTopK: "int", retrieverOverrideFilters: "map<text,text>", notes: "text",
      createdAt: "timestamp", updatedAt: "timestamp",
    },
    primaryKey: { partitionBy: ["hotelId"], partitionSort: { categoryId: 1 } },
  },
};

const ttl = (name: string) => name === "message_guards" ? 604800 : 0;
const quote = (name: string) => `"${name}"`;
const qualified = (name: string) => `${quote(SAAS_TARGET.keyspace)}.${quote(name)}`;

export function createTableCql(name: string) {
  if (!Object.hasOwn(TABLE_SCHEMAS, name)) throw new BaselineContractError("TABLE_SCHEMA_NOT_VERSIONED");
  const { columns, primaryKey } = TABLE_SCHEMAS[name];
  const partition = primaryKey.partitionBy.map(quote);
  const sort = Object.keys(primaryKey.partitionSort ?? {}).map(quote);
  const keys = [partition.length > 1 ? `(${partition.join(", ")})` : partition[0], ...sort];
  const fields = Object.entries(columns).map(([column, type]) => `${quote(column)} ${type}`);
  fields.push(`PRIMARY KEY (${keys.join(", ")})`);
  const order = sort.length ? ` AND CLUSTERING ORDER BY (${sort.map(k => k + " ASC").join(", ")})` : "";
  return `CREATE TABLE ${qualified(name)} (${fields.join(", ")}) WITH default_time_to_live = ${ttl(name)}${order}`;
}

type Row = Record<string, unknown>;

export function tableSchemaStatus(name: string, defaultTtl: unknown, columns: Row[]): PhysicalSchemaStatus {
  const expected = TABLE_SCHEMAS[name];
  if (!expected || typeof defaultTtl !== "number" || !columns.length) return "unverified";
  if (ttl(name) !== defaultTtl || Object.keys(expected.columns).length !== columns.length) return "incompatible";
  const seen = new Set<string>();
  for (const { column_name: key, type, kind, position, clustering_order: order } of columns) {
    if (typeof key !== "string" || typeof type !== "string" || !kind) return "unverified";
    if (seen.has(key) || expected.columns[key] !== type.replace(/\s+/g, "")) return "incompatible";
    seen.add(key);
    const partition = expected.primaryKey.partitionBy.indexOf(key);
    const sort = Object.keys(expected.primaryKey.partitionSort ?? {}).indexOf(key);
    if (partition >= 0) {
      if (kind !== "partition_key" || position !== partition) return "incompatible";
    } else if (sort >= 0) {
      if (kind !== "clustering" || position !== sort || order !== "asc") return "incompatible";
    } else if (kind !== "regular") return "incompatible";
  }
  return "compatible";
}

export function collectionOptions(name: string) {
  const disabled = { lexical: { enabled: false }, rerank: { enabled: false } };
  if (name !== "hotel999_collection") return disabled;
  return {
    ...disabled,
    vector: { dimension: VECTOR_CONTRACT.dimension, metric: VECTOR_CONTRACT.metric },
    indexing: { allow: [...VECTOR_CONTRACT.filters] },
  };
}

export function collectionStatus(name: string, options: Row | undefined, physicalTtl: unknown): PhysicalSchemaStatus {
  if (typeof physicalTtl !== "number" || !Number.isSafeInteger(physicalTtl)) return "unverified";
  if (physicalTtl !== COLLECTION_DEFAULT_TTL) return "incompatible";
  if (!options) return "unverified";
  const { vector, lexical, rerank, indexing } = options;
  if (!lexical || !rerank) return "unverified";
  if ((lexical as Row).enabled !== false || (rerank as Row).enabled !== false || (rerank as Row).service || options.vectorize) return "incompatible";
  if (name !== "hotel999_collection") return vector || indexing ? "incompatible" : "compatible";
  if (!vector || !indexing) return "unverified";
  const allow = (indexing as Row).allow;
  if (!Array.isArray(allow) || (indexing as Row).deny) return "incompatible";
  const actual = vector as Row;
  return actual.dimension === VECTOR_CONTRACT.dimension && actual.metric === VECTOR_CONTRACT.metric &&
    !actual.service && canonicalJson([...allow].sort()) === canonicalJson([...VECTOR_CONTRACT.filters].sort())
    ? "compatible" : "incompatible";
}

function providerFailed(response: unknown) {
  const errors = (response as Row | null)?.errors;
  return (errors && (!Array.isArray(errors) || errors.length)) || (response as Row | null)?.error;
}

export function checkedResponse<T>(response: T): T {
  if (providerFailed(response)) {
    throw new BaselineContractError("PROVIDER_RESPONSE_ERROR");
  }
  return response;
}

export function assertKeyspaces(names: string[]) {
  const internal = new Set(["system", "system_schema", "system_auth", "system_distributed", "system_traces",
    "system_views", "system_virtual_schema", "data_endpoint_auth", "datastax_sla"]);
  const application = names.filter(name => !internal.has(name));
  if (application.length !== 1 || application[0] !== SAAS_TARGET.keyspace) {
    throw new BaselineContractError("APPLICATION_KEYSPACE_MISMATCH");
  }
}

// Private operator review, never a provider assertion. Digests detect substitution
// of the reviewed artifacts. The operator controls the review and its provenance.
type AdministrativeReview = {
  target: typeof SAAS_TARGET & { endpoint: string };
  verifiedAt: string;
  expiresAt: string;
  token: { reference: string; sha256: string };
  bundle: { source: "Astra Portal"; downloadRef: string; databaseId: string; region: string; sha256: string };
  role: { id: string; databaseId: string; keyspace: string; reviewRef: string; permissions: string[] };
  capacity: { mode: "confirmed"; quota: number; confirmationRef: string } |
    { mode: "conditional"; quota: null };
  execution?: {
    authorizationRef: string; planFingerprint: string; operation: "initialize" | "recover";
    phases: string[]; conditionalAdmission?: typeof CONDITIONAL_CAPACITY & { acceptanceRef: string };
  };
};

const reference = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);

function privateDirectory() {
  return join(userInfo().homedir, ".begasist-demo-astra");
}

function readReview(directory: string, endpoint: string, tokenDigest: string) {
  try {
    const { uid } = userInfo();
    const repo = resolve(fileURLToPath(new URL("../../", import.meta.url)));
    const reviewPath = join(directory, "review.json");
    const bundlePath = join(directory, "bundle.zip");
    if (realpathSync(directory) !== directory || directory === repo || directory.startsWith(repo + sep)) throw new Error();
    for (const path of [directory, reviewPath, bundlePath]) {
      const stat = lstatSync(path);
      if (stat.uid !== uid || (stat.mode & 0o077) ||
          (path === directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) throw new Error();
    }
    const raw = readFileSync(reviewPath, "utf8");
    const review: AdministrativeReview = JSON.parse(raw);
    const { target, token, bundle, role, capacity, verifiedAt, expiresAt } = review;
    const now = Date.now();
    if (canonicalJson(target) !== canonicalJson({ ...SAAS_TARGET, endpoint }) ||
        !reference(token.reference) || token.sha256 !== tokenDigest ||
        bundle.source !== "Astra Portal" || !reference(bundle.downloadRef) ||
        bundle.databaseId !== target.databaseId || bundle.region !== target.region ||
        bundle.sha256 !== createHash("sha256").update(readFileSync(bundlePath)).digest("hex") ||
        !reference(role.id) || !reference(role.reviewRef) || role.databaseId !== target.databaseId ||
        role.keyspace !== target.keyspace || !Array.isArray(role.permissions) ||
        !role.permissions.includes("metadata-read") || !role.permissions.includes("data-read") ||
        !["confirmed", "conditional"].includes(capacity.mode) ||
        (capacity.quota !== null && !Number.isSafeInteger(capacity.quota)) ||
        ![verifiedAt, expiresAt].every(t => typeof t === "string" && t.endsWith("Z") && Number.isFinite(Date.parse(t))) ||
        Date.parse(verifiedAt) > now || Date.parse(expiresAt) <= now) throw new Error();
    return { review, digest: sha256Text(raw) };
  } catch {
    throw new BaselineContractError("ADMINISTRATIVE_REVIEW_INVALID");
  }
}

function hasWriteScope(review: AdministrativeReview) {
  const permissions = review.role.permissions;
  const required = ["metadata-read", "data-read", "schema-create", "seed-insert", "marker-insert"];
  return permissions.length === required.length && required.every(p => permissions.includes(p));
}

function validAdmission(review: AdministrativeReview): boolean {
  const { capacity, execution } = review;
  if (!execution || !reference(execution.authorizationRef) || !/^[a-f0-9]{64}$/.test(execution.planFingerprint) ||
      !Array.isArray(execution.phases) || canonicalJson([...execution.phases].sort()) !== '["marker","schema","seed"]') return false;
  if (capacity.mode === "confirmed") {
    return Number.isSafeInteger(capacity.quota) && capacity.quota >= INDEX_ESTIMATES.conservative &&
      reference(capacity.confirmationRef) && execution.conditionalAdmission === undefined;
  }
  if (capacity.mode !== "conditional" || capacity.quota !== null || !execution.conditionalAdmission ||
      "confirmationRef" in capacity) return false;
  const { acceptanceRef, ...policy } = execution.conditionalAdmission;
  return reference(acceptanceRef) && acceptanceRef !== execution.authorizationRef &&
    canonicalJson(policy) === canonicalJson(CONDITIONAL_CAPACITY);
}

export class AstraDataApiBaselineAdapter implements DemoAstraBaselineAdapter {
  readonly #db;
  readonly #cql: Client;
  readonly #directory = privateDirectory();
  readonly #endpoint: string;
  readonly #tokenDigest: string;
  #reviewDigest?: string;
  #run?: object;
  #capacity?: CapacityEvidence;
  #connected = false;
  #closed = false;
  #inventory?: NamespaceInventory;
  #options = new Map<string, Row>();
  #ttls = new Map<string, unknown>();

  constructor(input: { endpoint: string; keyspace: string; token: string }) {
    const target = assertTargetIdentity({ ...input, expectedFingerprint: SAAS_TARGET.fingerprint });
    if (Object.keys(input).some(name => !["endpoint", "keyspace", "token"].includes(name))) {
      throw new BaselineContractError("EXTERNAL_SESSION_REJECTED");
    }
    const token = input.token.trim();
    if (!token) throw new BaselineContractError("DEMO_ASTRA_TOKEN_REQUIRED");
    this.#tokenDigest = sha256Text(token);
    this.#endpoint = target.endpoint;
    this.#db = new DataAPIClient(token).db(target.endpoint, { keyspace: target.keyspace });
    this.#cql = new Client({ cloud: { secureConnectBundle: join(this.#directory, "bundle.zip") }, keyspace: target.keyspace,
      policies: { retry: new policies.retry.FallthroughRetryPolicy() },
      authProvider: new auth.PlainTextAuthProvider("token", token) });
  }

  async close() {
    this.#closed = true;
    await this.#cql.shutdown();
  }

  #review() {
    if (this.#closed) throw new BaselineContractError("SESSION_CLOSED");
    const { digest, review } = readReview(this.#directory, this.#endpoint, this.#tokenDigest);
    if (this.#reviewDigest && this.#reviewDigest !== digest) throw new BaselineContractError("SESSION_EVIDENCE_CHANGED");
    this.#reviewDigest = digest;
    return review;
  }

  async #authorize(permit: object | undefined, phase: "schema" | "seed" | "marker", payload: BaselineObjectContract | SeedDocument) {
    const grant = consumeMutationPermit(this, permit, phase, payload);
    const capacity = this.#capacity;
    if (!this.#connected || !this.#inventory || !capacity?.admitted || !capacity.consistent ||
        capacity.physicalIndexes + capacity.remaining > (capacity.effectiveQuota ?? INDEX_ESTIMATES.conservative)) {
      throw new BaselineContractError("CAPACITY_NOT_ADMITTED");
    }
    if (phase === "schema") {
      const observed = await this.#indexes();
      if (!observed.consistent || observed.count !== capacity.physicalIndexes) {
        throw new BaselineContractError("CAPACITY_CHANGED");
      }
      this.#capacity = undefined;
    }
    const review = this.#review();
    const execution = review.execution;
    if (!execution || !hasWriteScope(review) || !validAdmission(review) ||
        execution.planFingerprint !== grant.planFingerprint || !execution.phases.includes(phase) ||
        execution.operation !== (grant.recovery ? "recover" : "initialize") ||
        this.#cql.keyspace !== SAAS_TARGET.keyspace || (this.#run && this.#run !== grant.run)) {
      throw new BaselineContractError("EXECUTION_NOT_AUTHORIZED");
    }
    if (!this.#run) {
      // Atomic, persistent claim immediately before the first write. A failed
      // or interrupted run consumes its authorization, including across restarts.
      try {
        mkdirSync(join(this.#directory, "used-" + sha256Text(execution.authorizationRef)), { mode: 0o700 });
      } catch {
        throw new BaselineContractError("EXECUTION_CLAIM_FAILED");
      }
      this.#run = grant.run;
    }
  }

  async #execute(statement: string, params: unknown[] = []) {
    if (!this.#connected || this.#closed) throw new BaselineContractError("SESSION_EVIDENCE_REQUIRED");
    return this.#cql.execute(statement, params, { prepare: params.length > 0 });
  }

  async #query(statement: string, params: unknown[] = []) {
    try {
      const result = checkedResponse(await this.#execute(statement, params));
      if (result.pageState || !Array.isArray(result.rows)) throw new BaselineContractError("CQL_RESULT_INCOMPLETE");
      return result.rows;
    } catch (error) {
      if (error instanceof BaselineContractError) throw error;
      throw new BaselineContractError("CQL_OPERATION_FAILED");
    }
  }

  async inspectNamespace(): Promise<NamespaceInventory> {
    this.#inventory = undefined;
    this.#review();
    try {
      const info = checkedResponse(await this.#db.info());
      if (info.id !== SAAS_TARGET.databaseId || info.name !== SAAS_TARGET.database || info.region !== SAAS_TARGET.region || info.apiEndpoint !== this.#endpoint) {
        throw new BaselineContractError("DATABASE_IDENTITY_MISMATCH");
      }
      assertKeyspaces(info.keyspaces);
      if (!this.#connected) {
        await this.#cql.connect();
        this.#review();
        this.#connected = true;
      }
      if (this.#cql.keyspace !== SAAS_TARGET.keyspace) throw new BaselineContractError("CQL_TARGET_MISMATCH");
      const spaces = await this.#query("SELECT keyspace_name FROM system_schema.keyspaces");
      assertKeyspaces(spaces.map(row => String(row.keyspace_name)));
      const response = checkedResponse(await this.#db.command({ findCollections: { options: { explain: true } } }));
      const collections = response.status?.collections as { name: string; options: Row }[];
      if (!Array.isArray(collections)) throw new BaselineContractError("NAMESPACE_INVENTORY_INCOMPLETE");
      this.#options = new Map(collections.map(item => [item.name, item.options]));
      const tables = await this.#query("SELECT table_name, default_time_to_live FROM system_schema.tables WHERE keyspace_name = ?", [SAAS_TARGET.keyspace]);
      this.#ttls = new Map(tables.map(row => [String(row.table_name), row.default_time_to_live]));
      if (this.#ttls.size !== tables.length || collections.some(c => !this.#ttls.has(c.name))) {
        throw new BaselineContractError("NAMESPACE_INVENTORY_INCOMPLETE");
      }
      this.#inventory = {
        collections: collections.map(c => c.name),
        tables: [...this.#ttls.keys()].filter(name => !this.#options.has(name)),
        collectionsComplete: true, tablesComplete: true, permissionsVerified: this.#connected,
      };
      return structuredClone(this.#inventory);
    } catch (error) {
      if (error instanceof BaselineContractError) throw error;
      throw new BaselineContractError("NAMESPACE_INVENTORY_FAILED");
    }
  }

  async inspectPermissions(): Promise<PermissionInspection> {
    const readable = this.#connected && !!this.#inventory;
    const reviewed = readable && hasWriteScope(this.#review());
    return {
      metadataRead: readable, dataRead: readable, schemaWrite: reviewed, dataWrite: reviewed,
      verified: reviewed, method: reviewed ? "administrative-review" : "metadata-only",
    };
  }

  async #indexes() {
    const rows = await this.#query("SELECT table_name, index_name FROM system_schema.indexes WHERE keyspace_name = ?", [SAAS_TARGET.keyspace]);
    const consistent = rows.every(row => this.#ttls.has(String(row.table_name)) &&
      typeof row.index_name === "string" && row.index_name.trim()) &&
      new Set(rows.map(row => row.index_name)).size === rows.length &&
      [...this.#options.keys()].every(name => rows.some(row => row.table_name === name));
    return { count: rows.length, consistent };
  }

  async inspectCapacity(missing: readonly string[]): Promise<CapacityEvidence> {
    this.#capacity = undefined;
    const { count, consistent } = await this.#indexes();
    const review = this.#review();
    const absent = DEMO_ASTRA_OBJECTS.filter(o => o.kind === "collection" && missing.includes(o.name));
    // Reserve ten indexes per missing collection. No secondary table indexes.
    const evidence = {
      physicalIndexes: count, consistent, remaining: absent.length * 10,
      schemaDigest: sha256Text(canonicalJson(DEMO_ASTRA_OBJECTS.map(o =>
        o.kind === "table" ? createTableCql(o.name) : [o.name, collectionOptions(o.name), COLLECTION_DEFAULT_TTL]))),
      admitted: validAdmission(review), effectiveQuota: review.capacity.quota,
      mode: review.capacity.mode, approvedPlan: review.execution?.planFingerprint,
    };
    this.#capacity = evidence;
    return { ...evidence };
  }

  async inspectObject(object: BaselineObjectContract, limit: number): Promise<ObjectInspection> {
    if (!this.#inventory || this.#closed) throw new BaselineContractError("NAMESPACE_INVENTORY_REQUIRED");
    const { name, kind } = object;
    if (!(kind === "collection" ? this.#inventory.collections : this.#inventory.tables).includes(name)) {
      return { exists: false, rowCount: 0, schemaStatus: "unverified" };
    }
    try {
      const schemaStatus = kind === "collection" ? collectionStatus(name, this.#options.get(name), this.#ttls.get(name)) :
        tableSchemaStatus(name, this.#ttls.get(name), await this.#query(
          "SELECT column_name, type, kind, position, clustering_order FROM system_schema.columns WHERE keyspace_name = ? AND table_name = ?",
          [SAAS_TARGET.keyspace, name]));
      const rows = kind === "collection"
        ? await this.#db.collection(name).find({}, { limit, projection: { _id: 1 } }).toArray()
        : await this.#query(`SELECT ${quote(TABLE_SCHEMAS[name].primaryKey.partitionBy[0])} FROM ${qualified(name)} LIMIT ?`, [limit]);
      return { exists: true, rowCount: rows.length, truncated: rows.length >= limit, schemaStatus };
    } catch {
      throw new BaselineContractError("TARGET_INSPECTION_FAILED");
    }
  }

  async getDocument(name: string, key: Readonly<Row>): Promise<Row | null> {
    if (!this.#inventory || this.#closed) throw new BaselineContractError("NAMESPACE_INVENTORY_REQUIRED");
    try {
      if (name !== "category_registry") return await this.#db.collection<Row>(name).findOne({ ...key });
      const [row] = await this.#query(`SELECT * FROM ${qualified(name)} WHERE "categoryId" = ?`, [key.categoryId]);
      if (!row) return null;
      const value = { ...row };
      if (value.intents === null) value.intents = []; // CQL empty non-frozen list
      for (const field of ["createdAt", "updatedAt"]) if (value[field] === null) delete value[field];
      return value;
    } catch {
      throw new BaselineContractError("TARGET_DOCUMENT_READ_FAILED");
    }
  }

  async createObject(input: BaselineObjectContract, permit?: object): Promise<void> {
    const object = structuredClone(input);
    await this.#authorize(permit, "schema", object);
    let response: unknown;
    try {
      // SDK 2.0.1 createCollection omits lexical and rerank from the wire command.
      response = object.kind === "collection"
        ? await this.#db.command({ createCollection: { name: object.name, options: collectionOptions(object.name) } })
        : await this.#execute(createTableCql(object.name));
      if (!providerFailed(response)) return;
    } catch (error) {
      throw objectCreationFailure(object.name, error);
    }
    throw objectCreationFailure(object.name, response);
  }

  async upsertDocument(input: SeedDocument, permit?: object): Promise<void> {
    const document = structuredClone(input);
    await this.#authorize(permit, document.objectName === "baseline_control" ? "marker" : "seed", document);
    try {
      const { objectName, value } = document;
      if (objectName !== "category_registry") {
        checkedResponse(await this.#db.collection<Row>(objectName).insertOne({ ...value }));
        return;
      }
      const fields = Object.keys(value);
      const [result] = await this.#query(
        `INSERT INTO ${qualified(objectName)} (${fields.map(quote).join(", ")}) VALUES (${fields.map(() => "?").join(", ")}) IF NOT EXISTS`,
        Object.values(value));
      if (result?.["[applied]"] !== true) throw new BaselineContractError("REGISTRY_INSERT_REJECTED");
    } catch {
      throw new BaselineContractError("TARGET_DOCUMENT_INSERT_FAILED");
    }
  }
}
