// Path: /test/unit/demoAstraBaseline.spec.ts

import { readFileSync, statSync } from "node:fs";
import { canonicalizeRoomType, maxGuestsForRoomType } from "@/lib/schemas/reservation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_CHANNEL_MANAGER_RESERVATIONS_SCHEMA } from "@/lib/db/demoChannelManagerReservations";
import {
  applyBaseline, restoreRegistry,
  assertSyntheticSeedSafe,
  assertTargetIdentity,
  BaselineContractError,
  buildRecoveryPlan,
  computeTargetFingerprint,
  loadSeedDocuments,
  objectCreationFailure,
  planBaseline,
  verifyBaseline,
} from "@/lib/demoAstraBaseline/contract";
import type {
  DemoAstraBaselineAdapter,
  NamespaceInventory,
  ObjectInspection,
  PhysicalSchemaStatus,
  SeedDocument,
} from "@/lib/demoAstraBaseline/contract";
import {
  buildBaselineControlDocument,
  canonicalJson,
  sha256Text,
  SYNTHETIC_HOTEL_CONFIG,
  SYNTHETIC_HOTEL_CONFIG_SHA256,
  DEMO_ASTRA_APPLY_CONFIRMATION,
  DEMO_ASTRA_OBJECTS, SAAS_TARGET, CONDITIONAL_CAPACITY, DEMO_ASTRA_RECOVERY_CONFIRMATION,
} from "@/lib/demoAstraBaseline/manifest";
import type { BaselineObjectContract } from "@/lib/demoAstraBaseline/manifest";
import {
  formatSanitizedCliFailure,
  parseDemoAstraBaselineArgs, runDemoAstraBaselineCli,
} from "../../scripts/demo-astra-baseline";

import { TABLE_SCHEMAS, tableSchemaStatus, createTableCql, collectionStatus, collectionOptions,
  checkedResponse, assertKeyspaces } from "@/lib/demoAstraBaseline/astraAdapter";
vi.mock("dotenv", () => ({ config: vi.fn() }));

const endpoint = `https://${SAAS_TARGET.databaseId}-${SAAS_TARGET.region}.apps.astra.datastax.com`;
const keyspace = SAAS_TARGET.keyspace;
const expectedFingerprint = computeTargetFingerprint(endpoint, keyspace);
const target = { endpoint, keyspace, expectedFingerprint, recoveryConfirmation: DEMO_ASTRA_RECOVERY_CONFIRMATION } as const;

class FakeBaselineAdapter implements DemoAstraBaselineAdapter {
  readonly objects = new Map<string, { exists: boolean; schemaStatus: PhysicalSchemaStatus; rows: Record<string, unknown>[] }>();
  readonly calls = { inventory: 0, inspect: 0, permission: 0, create: 0, upsert: 0, get: 0 };
  readonly extraCollections = new Set<string>();
  readonly extraTables = new Set<string>();
  permissionsVerified = true;
  inventoryCollectionsComplete = true;
  inventoryTablesComplete = true;
  inventoryPermissionsVerified = true;
  inventoryError = false;

  constructor(schemaFixtures: Readonly<Record<string, PhysicalSchemaStatus>>) {
    for (const object of DEMO_ASTRA_OBJECTS) {
      this.objects.set(object.name, {
        exists: true,
        schemaStatus: schemaFixtures[object.name] ?? "unverified",
        rows: [],
      });
    }
  }

  async inspectNamespace(): Promise<NamespaceInventory> {
    this.calls.inventory += 1;
    if (this.inventoryError) throw new Error("synthetic inventory failure");
    const collections = DEMO_ASTRA_OBJECTS
      .filter((object) => object.kind === "collection" && this.objects.get(object.name)?.exists)
      .map((object) => object.name);
    const tables = DEMO_ASTRA_OBJECTS
      .filter((object) => object.kind === "table" && this.objects.get(object.name)?.exists)
      .map((object) => object.name);
    return {
      collections: [...collections, ...this.extraCollections],
      tables: [...tables, ...this.extraTables],
      collectionsComplete: this.inventoryCollectionsComplete,
      tablesComplete: this.inventoryTablesComplete,
      permissionsVerified: this.inventoryPermissionsVerified,
    };
  }

  capacity = { effectiveQuota: 100 as number | null, physicalIndexes: 73, admitted: true, consistent: true };
  measurements = 0;
  async inspectCapacity(missing: readonly string[]) {
    this.measurements++;
    return { ...this.capacity, remaining: missing.length * 10 };
  }

  async inspectPermissions() {
    this.calls.permission += 1;
    return {
      metadataRead: true,
      dataRead: true,
      schemaWrite: this.permissionsVerified,
      dataWrite: this.permissionsVerified,
      verified: this.permissionsVerified,
      method: "synthetic-adapter",
    };
  }

  async inspectObject(object: BaselineObjectContract, limit: number): Promise<ObjectInspection> {
    this.calls.inspect += 1;
    const state = this.objects.get(object.name) ?? { exists: false, schemaStatus: "unverified" as const, rows: [] };
    return {
      exists: state.exists,
      rowCount: state.rows.slice(0, limit).length,
      truncated: state.rows.length >= limit,
      schemaStatus: state.schemaStatus,
    };
  }

  async getDocument(objectName: string, key: Readonly<Record<string, unknown>>) {
    this.calls.get += 1;
    const rows = this.objects.get(objectName)?.rows ?? [];
    return rows.find((row) => Object.entries(key).every(([field, value]) => row[field] === value)) ?? null;
  }

  async createObject(object: BaselineObjectContract) {
    this.calls.create += 1;
    if (object.kind === "collection") this.capacity.physicalIndexes += 8;
    this.objects.set(object.name, { exists: true, schemaStatus: "compatible", rows: [] });
  }

  async upsertDocument(document: SeedDocument) {
    this.calls.upsert += 1;
    const state = this.objects.get(document.objectName)!;
    const index = state.rows.findIndex((row) =>
      Object.entries(document.key).every(([field, value]) => row[field] === value),
    );
    const next = structuredClone(document.value) as Record<string, unknown>;
    if (index >= 0) state.rows[index] = next;
    else state.rows.push(next);
  }

  writeCalls(): number {
    return this.calls.create + this.calls.upsert;
  }
}

const COMPATIBLE_SCHEMA_FIXTURES = Object.fromEntries(
  DEMO_ASTRA_OBJECTS.map((object) => [object.name, "compatible"]),
) as Record<string, PhysicalSchemaStatus>;

function compatibleAdapter(): FakeBaselineAdapter {
  return new FakeBaselineAdapter(COMPATIBLE_SCHEMA_FIXTURES);
}

afterEach(() => vi.unstubAllGlobals());

describe("Demo Astra baseline contract", () => {
  it("planifica por defecto sin escrituras", async () => {
    const adapter = compatibleAdapter();
    expect(parseDemoAstraBaselineArgs([
      "node",
      "script",
      "--endpoint",
      endpoint,
      "--keyspace",
      keyspace,
      "--expected-target-fingerprint",
      expectedFingerprint,
    ]).command).toBe("plan");
    const plan = await planBaseline(target, adapter);
    expect(plan.mode).toBe("plan");
    expect(plan.writes).toBe(false);
    expect(adapter.writeCalls()).toBe(0);
  });

  it("verifica un baseline aplicado sin escrituras", async () => {
    const adapter = compatibleAdapter();
    await applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter);
    const writesBeforeVerify = adapter.writeCalls();
    const result = await verifyBaseline(target, adapter);
    expect(result.ok).toBe(true);
    expect(adapter.writeCalls()).toBe(writesBeforeVerify);
  });

  it("rechaza endpoint inseguro y keyspace Developer conocido", () => {
    expect(() => assertTargetIdentity({
      endpoint: "http://demo.invalid",
      keyspace,
      expectedFingerprint,
    })).toThrowError(expect.objectContaining({ code: "TARGET_ENDPOINT_MUST_USE_HTTPS" }));
    const developerFingerprint = computeTargetFingerprint(endpoint, "hotel_data");
    expect(() => assertTargetIdentity({
      endpoint,
      keyspace: "hotel_data",
      expectedFingerprint: developerFingerprint,
    })).toThrowError(expect.objectContaining({ code: "DEVELOPER_KEYSPACE_REJECTED" }));
  });

  it("rechaza un destino cuyo fingerprint no fue autorizado", () => {
    expect(() => assertTargetIdentity({ ...target, expectedFingerprint: "0".repeat(64) }))
      .toThrowError(expect.objectContaining({ code: "TARGET_FINGERPRINT_MISMATCH" }));
  });

  it("rechaza un target no vacío sin marcador del baseline", async () => {
    const adapter = compatibleAdapter();
    adapter.objects.get("guests")!.rows.push({ hotelId: "hotel999", guestId: "real-person" });
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter))
      .rejects.toMatchObject({ code: "OPERATIONAL_STATE_NOT_EMPTY" });
    expect(adapter.writeCalls()).toBe(0);
  });

  it("exige confirmación V2 y crea la colección vectorial faltante", async () => {
    const withoutConfirmation = compatibleAdapter();
    await expect(applyBaseline({ ...target, confirmation: "" }, withoutConfirmation))
      .rejects.toMatchObject({ code: "APPLY_CONFIRMATION_REQUIRED" });
    expect(withoutConfirmation.writeCalls()).toBe(0);

    const withoutVectorCollection = compatibleAdapter();
    withoutVectorCollection.objects.get("hotel999_collection")!.exists = false;
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, withoutVectorCollection))
      .resolves.toMatchObject({ createdObjects: 1 });
  });

  it("rechaza usuarios, SecretRefs, credenciales y canales externos", async () => {
    const seed = await loadSeedDocuments(expectedFingerprint);
    const withUser = structuredClone(seed) as SeedDocument[];
    const configWithUser = withUser.find((document) => document.objectName === "hotel_config")!;
    (configWithUser.value.users as unknown[]).push({ email: "person@example.com" });
    expect(() => assertSyntheticSeedSafe(withUser))
      .toThrowError(expect.objectContaining({ code: "SYNTHETIC_SEED_USERS_NOT_EMPTY" }));

    const withSecret = structuredClone(seed) as SeedDocument[];
    const configWithSecret = withSecret.find((document) => document.objectName === "hotel_config")!;
    (configWithSecret.value as Record<string, unknown>).secretRef = "provider-real";
    expect(() => assertSyntheticSeedSafe(withSecret))
      .toThrowError(expect.objectContaining({ code: "SYNTHETIC_SEED_CONTAINS_CREDENTIAL_FIELD" }));

    const withEmail = structuredClone(seed) as SeedDocument[];
    const configWithEmail = withEmail.find((document) => document.objectName === "hotel_config")!;
    (configWithEmail.value.channelConfigs as Record<string, unknown>).email = { enabled: true };
    expect(() => assertSyntheticSeedSafe(withEmail))
      .toThrowError(expect.objectContaining({ code: "SYNTHETIC_SEED_NOT_WEB_ONLY" }));
  });

  it("preserva los identificadores de la demo, las imágenes y el hash del seed de hotel999", async () => {
    const seed = await loadSeedDocuments(expectedFingerprint);
    const hotel = seed.find(doc => doc.objectName === "hotel_config")!.value;
    expect(hotel).toEqual(SYNTHETIC_HOTEL_CONFIG);
    expect(sha256Text(canonicalJson(hotel))).toBe(SYNTHETIC_HOTEL_CONFIG_SHA256);
    expect(buildBaselineControlDocument(expectedFingerprint).sourceHashes.hotel_config).toBe(SYNTHETIC_HOTEL_CONFIG_SHA256);

    const { rooms, schedules } = SYNTHETIC_HOTEL_CONFIG;
    expect(schedules.checkIn).toBe("15:00");
    expect(rooms.map(room => room.name)).toEqual(["single", "double", "twin", "triple"]);
    expect(["Single Standard", "Doble", "Twin", "Triple"].map(canonicalizeRoomType)).toEqual(rooms.map(room => room.name));
    expect(rooms[2]).toMatchObject({ beds: "2 camas individuales", images: ["/hotel999/rooms/twin/twin.jpg"] });
    for (const room of rooms) {
      expect(room.capacity).toBe(maxGuestsForRoomType(room.name));
      expect(room.images[0]).toMatch(/^\/hotel999\/rooms\//);
      expect(statSync("public" + room.images[0]).size).toBeGreaterThan(0);
    }
  });

  it("habilita exclusivamente Web y mantiene estado operacional vacío", async () => {
    const seed = await loadSeedDocuments(expectedFingerprint);
    const hotel = seed.find((document) => document.objectName === "hotel_config")!.value;
    expect(hotel.channelConfigs).toEqual({ web: { enabled: true, mode: "automatic" } });
    expect(hotel.users).toEqual([]);
    expect(seed.some((document) => ["guests", "conversations", "messages", "conv_state"].includes(document.objectName)))
      .toBe(false);
  });

  it("mantiene el manifest ligado a los schemas físicos inspeccionados", () => {
    const names = new Set(DEMO_ASTRA_OBJECTS.map((object) => object.name));
    for (const object of DEMO_ASTRA_OBJECTS) {
      for (const dependency of object.dependsOn ?? []) expect(names.has(dependency)).toBe(true);
    }
    expect(DEMO_ASTRA_OBJECTS.find((object) => object.name === "hotel999_collection"))
      .toMatchObject({ creation: "create-if-missing", state: "empty" });
    expect(DEMO_ASTRA_OBJECTS.find((object) => object.name === "demo_cm_reservations")?.schemaRef)
      .toContain("DEMO_CHANNEL_MANAGER_RESERVATIONS_SCHEMA");
    expect(canonicalJson(DEMO_CHANNEL_MANAGER_RESERVATIONS_SCHEMA)).toContain("num_guests");
    expect(canonicalJson(DEMO_CHANNEL_MANAGER_RESERVATIONS_SCHEMA)).toContain("reservation_id");
  });

  it("rechaza schema vectorial unverified en verify aunque la colección exista y esté vacía", async () => {
    const adapter = compatibleAdapter();
    await applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter);
    const writesBeforeVerify = adapter.writeCalls();
    const vector = adapter.objects.get("hotel999_collection")!;
    vector.schemaStatus = "unverified";
    expect(vector.exists).toBe(true);
    expect(vector.rows).toEqual([]);
    await expect(verifyBaseline(target, adapter))
      .rejects.toMatchObject({ code: "PHYSICAL_SCHEMA_UNVERIFIED" });
    expect(adapter.writeCalls()).toBe(writesBeforeVerify);
  });

  it("rechaza schema vectorial unverified en apply antes de escribir", async () => {
    const adapter = compatibleAdapter();
    adapter.objects.get("hotel999_collection")!.schemaStatus = "unverified";
    const plan = await planBaseline(target, adapter);
    expect(plan.actions).toContainEqual({
      object: "hotel999_collection",
      action: "blocked-schema-unverified",
    });
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter))
      .rejects.toMatchObject({ code: "PHYSICAL_SCHEMA_UNVERIFIED" });
    expect(adapter.writeCalls()).toBe(0);
  });

  it("permite compatibilidad vectorial sólo cuando el fixture la declara explícitamente", async () => {
    const adapter = compatibleAdapter();
    expect(adapter.objects.get("hotel999_collection")!.schemaStatus).toBe("compatible");
    const result = await applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter);
    expect(result.ok).toBe(true);
  });

  it("rechaza una Collection con schema físico incompatible antes de escribir", async () => {
    const adapter = compatibleAdapter();
    adapter.objects.get("hotel999_collection")!.schemaStatus = "incompatible";
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter))
      .rejects.toMatchObject({ code: "PHYSICAL_SCHEMA_MISMATCH" });
    expect(adapter.writeCalls()).toBe(0);
  });

  it("rechaza una Collection Data API adicional fuera del manifest", async () => {
    const adapter = compatibleAdapter();
    adapter.extraCollections.add("unexpected_collection");
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter))
      .rejects.toMatchObject({ code: "UNAUTHORIZED_NAMESPACE_COLLECTION" });
    expect(adapter.writeCalls()).toBe(0);
  });

  it("rechaza una tabla CQL adicional fuera del manifest", async () => {
    const adapter = compatibleAdapter();
    adapter.extraTables.add("unexpected_table");
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter))
      .rejects.toMatchObject({ code: "UNAUTHORIZED_NAMESPACE_TABLE" });
    expect(adapter.writeCalls()).toBe(0);
  });

  it("rechaza errores, inventarios parciales y permisos insuficientes de enumeración", async () => {
    const failed = compatibleAdapter();
    failed.inventoryError = true;
    await expect(planBaseline(target, failed))
      .rejects.toMatchObject({ code: "NAMESPACE_INVENTORY_FAILED" });

    const partial = compatibleAdapter();
    partial.inventoryTablesComplete = false;
    await expect(planBaseline(target, partial))
      .rejects.toMatchObject({ code: "NAMESPACE_INVENTORY_INCOMPLETE" });

    const unauthorized = compatibleAdapter();
    unauthorized.inventoryPermissionsVerified = false;
    await expect(planBaseline(target, unauthorized))
      .rejects.toMatchObject({ code: "NAMESPACE_INVENTORY_PERMISSION_UNVERIFIED" });

    expect(failed.writeCalls() + partial.writeCalls() + unauthorized.writeCalls()).toBe(0);
  });

  it("aplica de forma idempotente sobre el adaptador simulado", async () => {
    const adapter = compatibleAdapter();
    const first = await applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter);
    const writesAfterFirst = adapter.writeCalls();
    const second = await applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter);
    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(adapter.writeCalls()).toBe(writesAfterFirst);
  });

  it("define recovery sin operaciones destructivas ni escrituras", () => {
    const recovery = buildRecoveryPlan(target);
    expect(recovery.writes).toBe(false);
    expect(recovery.destructiveOperations).toEqual([]);
    expect(recovery.steps.join(" ")).not.toMatch(/drop|truncate|wipe/i);
    const sequence = recovery.steps.join(" ").toLowerCase();
    expect(sequence.indexOf("ejecutar plan")).toBeLessThan(sequence.indexOf("ejecutar apply"));
    expect(sequence.indexOf("ejecutar apply")).toBeLessThan(sequence.indexOf("ejecutar verify"));
  });

  it("sanitiza errores CLI sin incluir secretos ni mensajes crudos", () => {
    const secret = "AstraCS:never-print-this";
    const known = formatSanitizedCliFailure(new BaselineContractError("TARGET_NOT_EMPTY"));
    const unknown = formatSanitizedCliFailure(new Error(secret));
    expect(known).toBe('{"ok":false,"code":"TARGET_NOT_EMPTY"}');
    expect(unknown).toBe('{"ok":false,"code":"UNEXPECTED_FAILURE"}');
    expect(`${known}${unknown}`).not.toContain(secret);
  });

  it("no usa conexiones externas durante las pruebas del contrato", async () => {
    const external = vi.fn(() => { throw new Error("network forbidden"); });
    vi.stubGlobal("fetch", external);
    const adapter = compatibleAdapter();
    await planBaseline(target, adapter);
    await applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter);
    await verifyBaseline(target, adapter);
    expect(external).not.toHaveBeenCalled();
  });

  it("bloquea apply cuando los permisos de escritura no están verificados", async () => {
    const adapter = compatibleAdapter();
    adapter.permissionsVerified = false;
    await expect(applyBaseline({ ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION }, adapter))
      .rejects.toMatchObject({ code: "WRITE_PERMISSIONS_NOT_VERIFIED" });
    expect(adapter.writeCalls()).toBe(0);
  });
});

const applyInput = { ...target, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION };

function physicalColumns(name: string) {
  const { columns, primaryKey } = TABLE_SCHEMAS[name];
  return Object.entries(columns).map(([column_name, type]) => {
    const partition = primaryKey.partitionBy.indexOf(column_name);
    const sort = Object.keys(primaryKey.partitionSort ?? {}).indexOf(column_name);
    return {
      column_name, type, position: Math.max(partition, sort),
      kind: partition >= 0 ? "partition_key" : sort >= 0 ? "clustering" : "regular",
      clustering_order: sort >= 0 ? "asc" : "none",
    };
  });
}

describe("SaaS V2", () => {
  it("vincula región, UUID y keyspace aun con huella autoconsistente", async () => {
    expect(expectedFingerprint).toBe(SAAS_TARGET.fingerprint);
    const other = endpoint.replace("east-2", "east-1");
    expect(() => assertTargetIdentity({ endpoint: other, keyspace, expectedFingerprint: computeTargetFingerprint(other, keyspace) }))
      .toThrow("TARGET_NOT_AUTHORIZED");
    expect(() => assertKeyspaces(["system_schema", "system", keyspace])).not.toThrow();
    expect(() => assertKeyspaces(["hotel_data", keyspace])).toThrow("APPLICATION_KEYSPACE_MISMATCH");
    await expect(applyBaseline({ ...applyInput, confirmation: "APPLY-DEMO-ASTRA-BASELINE-V1" }, compatibleAdapter()))
      .rejects.toThrow("APPLY_CONFIRMATION_REQUIRED");
  });

  it("reconcilia tablas físicas y colecciones y rechaza errores dentro de HTTP 200", async () => {
    const collections = DEMO_ASTRA_OBJECTS.filter(o => o.kind === "collection").map(o => o.name);
    expect(collections.sort()).toEqual(["baseline_control", "hotel_config", "system_playbook", "guests",
      "conversations", "messages", "conv_state", "hotel999_collection", "poi"].sort());
    const tables = Object.keys(TABLE_SCHEMAS);
    expect(tables.sort()).toEqual(["guest_aliases", "guest_aliases_by_guest", "demo_cm_reservations", "message_guards",
      "category_registry", "hotel_content", "hotel_version_index", "hotel_text_collection", "category_overrides"].sort());
    const { adapter, db } = await operationalFixture();
    const inventory = await adapter.inspectNamespace();
    expect([...inventory.collections].sort()).toEqual(collections);
    expect([...inventory.tables].sort()).toEqual(tables);
    const failure = { status: { collections: [] }, errors: [{ message: "sensitive" }] };
    db.command.mockResolvedValueOnce(failure);
    await expect(adapter.inspectNamespace()).rejects.toThrow("PROVIDER_RESPONSE_ERROR");
    expect(() => checkedResponse(failure)).toThrow("PROVIDER_RESPONSE_ERROR");
  });

  it.each(Object.keys(TABLE_SCHEMAS))("valida columnas CQL exactas, TTL y claves de %s", name => {
    const columns = physicalColumns(name);
    const ttl = name === "message_guards" ? 604800 : 0;
    expect(tableSchemaStatus(name, ttl, columns)).toBe("compatible");
    expect(tableSchemaStatus(name, undefined, columns)).toBe("unverified");
    expect(tableSchemaStatus(name, ttl + 1, columns)).toBe("incompatible");
    expect(tableSchemaStatus(name, ttl, columns.slice(1))).toBe("incompatible");
    for (const field of columns) {
      const changed = (delta: object) => tableSchemaStatus(name, ttl, columns.map(c => c === field ? { ...c, ...delta } : c));
      expect(changed({ column_name: field.column_name.toUpperCase() })).toBe("incompatible");
      expect(changed({ type: field.type.replace("text", "uuid") + "x" })).toBe("incompatible");
      if (field.kind === "regular") expect(changed({ kind: "static" })).toBe("incompatible");
      else expect(changed({ position: field.position + 1 })).toBe("incompatible");
      if (field.kind === "clustering") expect(changed({ clustering_order: "desc" })).toBe("incompatible");
    }
    expect(createTableCql(name)).toContain(`CREATE TABLE "default_keyspace"."${name}"`);
    expect(createTableCql(name)).toContain(`default_time_to_live = ${ttl}`);
  });

  it("preserva el orden físico y los tipos parametrizados", () => {
    expect(createTableCql("message_guards")).toContain('PRIMARY KEY (("hotel_id", "conversation_id"), "direction", "source_msg_id")');
    expect(createTableCql("hotel_text_collection")).toContain('PRIMARY KEY (("hotelId", "originalName", "version"), "chunkIndex")');
    expect(createTableCql("category_registry")).toContain('"templates" map<text,text>');
    const columns = physicalColumns("category_registry");
    columns.find(c => c.column_name === "templates")!.type = "map<text,int>";
    expect(tableSchemaStatus("category_registry", 0, columns)).toBe("incompatible");
  });

  it("contrasta dimensión, métrica, filtros y servicios con opciones físicas", () => {
    const name = "hotel999_collection";
    const options = collectionOptions(name);
    const vector = { dimension: 1536, metric: "cosine" };
    expect(collectionStatus(name, options, 0)).toBe("compatible");
    expect(collectionStatus(name, {}, 0)).toBe("unverified");
    for (const delta of [{ dimension: 768 }, { metric: "dot_product" }, { service: { provider: "auto" } }]) {
      expect(collectionStatus(name, { ...options, vector: { ...vector, ...delta } }, 0)).toBe("incompatible");
    }
    expect(collectionStatus(name, { ...options, indexing: { allow: ["category"] } }, 0)).toBe("incompatible");
    expect(collectionStatus("poi", options, 0)).toBe("incompatible");
    for (const key of ["lexical", "rerank"]) {
      expect(collectionStatus("poi", { ...collectionOptions("poi"), [key]: { enabled: true } }, 0)).toBe("incompatible");
    }
  });

  it("conserva 27 registros, mapas nativos, listas y configuración reservada", async () => {
    const docs = await loadSeedDocuments(expectedFingerprint);
    expect(docs).toHaveLength(33);
    const registry = docs.filter(d => d.objectName === "category_registry").map(d => d.value);
    expect(registry).toHaveLength(27);
    expect(registry.map(restoreRegistry)).toEqual(JSON.parse(readFileSync("seeds/category_registry.json", "utf8")));
    for (const row of registry) {
      expect(row.retrieverFilters).toBeTypeOf("object");
      expect(Array.isArray(row.intents)).toBe(true);
      expect((row.templates as Record<string, unknown>).es).toBeTypeOf("string");
    }
    const global = docs.find(d => d.value.hotelId === "system")!.value;
    expect(global).toEqual({ _id: "system", hotelId: "system", users: [], channelConfigs: {},
      iso3to1: { spa: "es", eng: "en", fra: "fr", por: "pt", ita: "it", deu: "de", rus: "ru", nld: "nl",
        zho: "zh", jpn: "ja", kor: "ko", cat: "ca", glg: "gl", eus: "eu" } });
  });

  it("envía mapas y listas por CQL preparado y normaliza lista vacía devuelta como null", async () => {
    const seed = (await loadSeedDocuments(expectedFingerprint)).find(d => d.objectName === "category_registry")!;
    const { adapter, execute, apply } = await operationalFixture();
    await apply();
    const insert = execute.mock.calls.find(([query]) => query.startsWith("INSERT"));
    expect(insert?.[0]).toContain('INSERT INTO "default_keyspace"."category_registry"');
    expect(insert?.[0]).toContain("IF NOT EXISTS");
    expect(insert?.[1]).toEqual(Object.values(seed.value));
    expect(insert?.[2]).toEqual({ prepare: true });
    expect(await adapter.getDocument(seed.objectName, seed.key)).toEqual(seed.value);
  });

  it("no marca una carga con contenido divergente ni lo sobrescribe en recovery", async () => {
    const adapter = compatibleAdapter();
    const insert = adapter.upsertDocument.bind(adapter);
    adapter.upsertDocument = async doc => {
      await insert(doc);
      if (adapter.calls.upsert === 32) adapter.objects.get("system_playbook")!.rows[0].text = "changed";
    };
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("SEEDED_DOCUMENT_MISMATCH");
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("SEEDED_DOCUMENT_MISMATCH");
    expect(adapter.objects.get("baseline_control")!.rows).toEqual([]);
    expect(adapter.writeCalls()).toBe(32);
  });

  it("recupera por promptKey e idioma con documentos directos y envueltos", async () => {
    const docs = (await loadSeedDocuments(expectedFingerprint)).filter(d => d.objectName === "system_playbook").map(d => d.value);
    const source = readFileSync("seeds/system_playbook.seed.jsonl", "utf8").split(/\r?\n/).filter(l => l.startsWith("{"));
    expect(docs).toEqual(source.map(line => ({ ...JSON.parse(line), langIso1: "es", uploadedAt: "2026-11-25T00:00:00.000Z" })));
    let wrapped = false;
    const find = (filter: Record<string, unknown>) => ({
      toArray: async () => docs.filter(d => Object.entries(filter).every(([k, v]) => d[k] === v))
        .map(document => wrapped ? { document } : document),
    });
    vi.doMock("@/lib/astra/connection", () => ({ getAstraDB: () => ({ collection: () => ({ find }) }) }));
    try {
      const { getLatestPlaybook } = await import("@/lib/astra/systemPlaybook");
      for (const doc of docs) {
        const params = { promptKey: String(doc.promptKey), langIso1: "es" };
        wrapped = false;
        expect(await find(params).toArray()).toEqual([doc]);
        expect(await getLatestPlaybook(params)).toEqual(doc);
        wrapped = true;
        expect(await getLatestPlaybook(params)).toEqual(doc);
        expect(await getLatestPlaybook({ ...params, langIso1: "en" })).toBeNull();
      }
    } finally {
      vi.doUnmock("@/lib/astra/connection");
    }
  });

  it.each([{ effectiveQuota: null }, { effectiveQuota: 89 }, { admitted: false }, { consistent: false },
    { physicalIndexes: 101 }])("bloquea evidencia de capacidad %j antes de escribir", async delta => {
    const adapter = compatibleAdapter();
    Object.assign(adapter.capacity, delta);
    expect((await planBaseline(target, adapter)).capacityAdmitted).toBe(false);
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("CAPACITY_NOT_ADMITTED");
    expect(adapter.writeCalls()).toBe(0);
  });

  it("detiene la creación al agotar capacidad sin omitir POI ni sembrar", async () => {
    const adapter = compatibleAdapter();
    for (const name of ["poi", "messages"]) adapter.objects.get(name)!.exists = false;
    const create = adapter.createObject.bind(adapter);
    adapter.createObject = async object => { await create(object); adapter.capacity.physicalIndexes = 99; };
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("CAPACITY_NOT_ADMITTED");
    expect(adapter.measurements).toBe(2);
    expect(adapter.calls.create).toBe(1);
    expect(adapter.objects.get("poi")!.exists).toBe(false);
    expect(adapter.calls.upsert).toBe(0);
  });

  it("crea 18 estructuras, recalcula tras cada creación y deja el marcador al final", async () => {
    const adapter = compatibleAdapter();
    for (const state of adapter.objects.values()) state.exists = false;
    adapter.capacity.physicalIndexes = 0;
    adapter.inspectCapacity = async missing => {
      adapter.measurements++;
      const physicalIndexes = (18 - missing.length) * 4;
      return { ...adapter.capacity, physicalIndexes, remaining: missing.length ? 90 - physicalIndexes : 0 };
    };
    const insert = vi.spyOn(adapter, "upsertDocument");
    const result = await applyBaseline({ ...applyInput, recoveryConfirmation: undefined }, adapter);
    expect(result).toMatchObject({ createdObjects: 18, upsertedDocuments: 33 });
    expect(adapter.measurements).toBe(19);
    expect(insert.mock.calls.at(-1)?.[0].objectName).toBe("baseline_control");
    expect(adapter.objects.get("poi")!.rows).toEqual([]);
  });

  it("recupera sólo faltantes compatibles con autorización independiente", async () => {
    const adapter = compatibleAdapter();
    const insert = adapter.upsertDocument.bind(adapter);
    adapter.upsertDocument = async doc => {
      if (adapter.calls.upsert === 4) throw new BaselineContractError("INTERRUPTED");
      await insert(doc);
    };
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("INTERRUPTED");
    expect(adapter.objects.get("baseline_control")!.rows).toHaveLength(0);
    adapter.upsertDocument = insert;
    await expect(applyBaseline({ ...applyInput, recoveryConfirmation: undefined }, adapter)).rejects.toThrow("PARTIAL_RECOVERY");
    expect(adapter.writeCalls()).toBe(4);
    expect((await applyBaseline(applyInput, adapter)).upsertedDocuments).toBe(29);
    expect(adapter.writeCalls()).toBe(33);
  });

  it("verifica instalación activa sin reseed ante actividad o pérdida de seeds", async () => {
    const adapter = compatibleAdapter();
    await applyBaseline(applyInput, adapter);
    adapter.objects.get("guests")!.rows.push({ guestId: "synthetic" });
    await expect(verifyBaseline(target, adapter)).rejects.toThrow("OPERATIONAL_STATE_NOT_EMPTY");
    await expect(verifyBaseline(target, adapter, "active")).resolves.toMatchObject({ verification: "active" });
    expect((await applyBaseline(applyInput, adapter)).idempotent).toBe(true);
    adapter.objects.get("category_registry")!.rows.pop();
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("SEEDED_DOCUMENT_MISMATCH");
    expect(adapter.writeCalls()).toBe(33);
  });
});

// Only this isolated module graph simulates the private files, claim and both transports.
async function operationalFixture({ conditional = false, omitPoi = false, quota = 100, empty = false } = {}) {
  const scope = { databaseId: SAAS_TARGET.databaseId, keyspace };
  const review = {
    target: { ...SAAS_TARGET, endpoint },
    verifiedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString(),
    token: { reference: "demo-test", sha256: sha256Text("synthetic") },
    bundle: { source: "Astra Portal", databaseId: scope.databaseId, region: SAAS_TARGET.region,
      downloadRef: "test-download", sha256: sha256Text("fixture-bundle") },
    role: { ...scope, id: "demo-role", reviewRef: "audit-test",
      permissions: ["metadata-read", "data-read", "schema-create", "seed-insert", "marker-insert"] },
    capacity: conditional ? { mode: "conditional", quota: null as number | null } :
      { mode: "confirmed", quota, confirmationRef: "quota-review" },
    execution: {
      authorizationRef: "test-execution", planFingerprint: "", operation: empty ? "initialize" : "recover",
      phases: ["schema", "seed", "marker"],
      conditionalAdmission: conditional ? { ...CONDITIONAL_CAPACITY, acceptanceRef: "test-risk" } : undefined,
    },
  };
  const claims = new Set<string>();
  const claim = vi.fn((path: string) => {
    if (claims.has(path)) throw new Error("already consumed");
    claims.add(path);
  });
  const mutations = vi.fn();
  const rows = new Map(DEMO_ASTRA_OBJECTS.map(o => [o.name, [] as Record<string, unknown>[]]));
  const settings = {
    bundle: "fixture-bundle", database: String(SAAS_TARGET.databaseId), missing: false, unsafe: false,
    cqlKeyspace: String(keyspace), ttl: new Map<string, number | undefined>(),
    createFailure: undefined as unknown, rejectAt: "", indexesAfter: 73, drift: false,
  };
  const present = new Set(empty ? [] : DEMO_ASTRA_OBJECTS.filter(o => !omitPoi || o.name !== "poi").map(o => o.name));
  const collections = () => DEMO_ASTRA_OBJECTS.filter(o => o.kind === "collection" && present.has(o.name));
  let measurements = 0;
  const db = {
    info: vi.fn(async () => ({ name: SAAS_TARGET.database, id: settings.database, apiEndpoint: endpoint, region: SAAS_TARGET.region, keyspaces: [keyspace] })),
    command: vi.fn(async (command: Record<string, unknown>): Promise<unknown> => {
      if (command.createCollection) {
        const name = (command.createCollection as { name: string }).name;
        if (name === settings.rejectAt) return settings.createFailure ?? { errors: [{ message: "forbidden" }] };
        mutations("schema");
        present.add(name);
        return { status: { ok: 1 } };
      }
      return { status: { collections: collections().map(({ name }) => ({ name, options: collectionOptions(name) })) } };
    }),
    collection: (name: string) => ({
      find: () => ({ toArray: async () => rows.get(name) }),
      findOne: async (key: Record<string, unknown>) => rows.get(name)!.find(r => Object.entries(key).every(([k,v]) => r[k] === v)) ?? null,
      insertOne: async (value: Record<string, unknown>) => {
        if (settings.rejectAt === name) return { errors: [{ message: "denied" }] };
        mutations(name);
        rows.get(name)!.push(value);
      },
    }),
  };
  const execute = vi.fn(async (query: string, params: unknown[], _options: { prepare: boolean }) => {
    if (query.includes("system_schema.keyspaces")) return { rows: [{ keyspace_name: keyspace }] };
    if (query.includes("system_schema.tables")) return { rows: [...collections().map(c => c.name), ...Object.keys(TABLE_SCHEMAS).filter(name => present.has(name))]
      .map(table_name => ({ table_name, default_time_to_live: settings.ttl.has(table_name)
        ? settings.ttl.get(table_name) : table_name === "message_guards" ? 604800 : 0 })) };
    if (query.includes("system_schema.columns")) return { rows: physicalColumns(String(params[1])) };
    if (query.includes("system_schema.indexes")) {
      measurements++;
      const names = collections().map(c => c.name);
      const count = empty ? names.length * 8 : present.has("poi") ? settings.indexesAfter : 65;
      return { rows: Array.from({ length: count + (settings.drift && measurements > 1 ? 1 : 0) },
        (_, i) => ({ index_name: String(i), table_name: names[i % names.length] })) };
    }
    if (query.startsWith("INSERT")) {
      mutations("category_registry");
      const fields = query.split("(")[1].split(")")[0].replaceAll('"', "").split(", ");
      rows.get("category_registry")!.push({ ...Object.fromEntries(fields.map((f,i) => [f,params[i]])),
        intents: null, createdAt: null, updatedAt: null });
      return { rows: [{ "[applied]": true }] };
    }
    if (query.startsWith("CREATE")) {
      const name = query.match(/CREATE TABLE "default_keyspace"\."([^"]+)"/)![1];
      if (name === settings.rejectAt) throw settings.createFailure ?? new Error("provider denied");
      mutations("schema");
      present.add(name);
    }
    const table = query.match(/FROM "default_keyspace"\."([^"]+)"/)?.[1];
    const records = rows.get(table ?? "") ?? [];
    return { rows: query.includes("WHERE") ? records.filter(r => r.categoryId === params[0]) : records };
  });
  const connect = vi.fn();
  vi.resetModules();
  vi.doMock("node:fs", async importOriginal => ({
    ...await importOriginal<typeof import("node:fs")>(),
    realpathSync: (path: string) => path,
    mkdirSync: claim,
    lstatSync: (path: string) => ({ uid: 1234, mode: settings.unsafe ? 0o644 : 0o600, nlink: 1,
      isDirectory: () => path.endsWith(".begasist-demo-astra"), isFile: () => /[.](json|zip)$/.test(path) }),
    readFileSync: (path: string) => {
      if (settings.missing) throw new Error("missing");
      return path.endsWith(".json") ? JSON.stringify(review) : settings.bundle;
    },
  }));
  vi.doMock("node:os", () => ({ userInfo: () => ({ uid: 1234, homedir: "/private-test" }) }));
  vi.doMock("cassandra-driver", () => ({
    policies: { retry: { FallthroughRetryPolicy: class {} } },
    Client: class { get keyspace() { return settings.cqlKeyspace; } connect = connect; execute = execute; shutdown = vi.fn(); },
    auth: { PlainTextAuthProvider: class {} },
  }));
  vi.doMock("@datastax/astra-db-ts", async importOriginal => ({
    ...await importOriginal<typeof import("@datastax/astra-db-ts")>(),
    DataAPIClient: class { db() { return db; } },
  }));
  try {
    const { AstraDataApiBaselineAdapter: Adapter } = await import("@/lib/demoAstraBaseline/astraAdapter");
    const contract = await import("@/lib/demoAstraBaseline/contract");
    const { formatSanitizedCliFailure: format } = await import("../../scripts/demo-astra-baseline");
    const input = { endpoint, keyspace, token: "synthetic" };
    const preview = new Adapter(input);
    const plan = await contract.planBaseline(target, preview);
    expect(plan.capacityAdmitted).toBe(false);
    review.execution.planFingerprint = plan.planFingerprint;
    measurements = 0;
    connect.mockClear();
    execute.mockClear();
    db.info.mockClear();
    const adapter = new Adapter(input);
    return { adapter, review, settings, db, mutations, execute, connect, Adapter, input, present, claim, rows, format,
      apply: (instance = adapter) => contract.applyBaseline(applyInput, instance),
      verify: () => contract.verifyBaseline(target, adapter),
      plan: () => contract.planBaseline(target, adapter) };
  } finally {
    vi.doUnmock("node:fs");
    vi.doUnmock("node:os");
    vi.doUnmock("cassandra-driver");
    vi.doUnmock("@datastax/astra-db-ts");
  }
}

describe("B01 — revisión administrativa y sesión", () => {
  it("rechaza clientes declarados y fixtures aunque afirmen la huella y permisos", async () => {
    const { Adapter, input, mutations, connect } = await operationalFixture();
    const cql = { fingerprint: expectedFingerprint, namespaceReadVerified: true, client: { execute: mutations } };
    for (const extra of [{ cql }, { db: {} }, { cql: compatibleAdapter() }]) {
      expect(() => new Adapter({ ...input, ...extra })).toThrow("EXTERNAL_SESSION_REJECTED");
    }
    expect(connect).not.toHaveBeenCalled();
    expect(mutations).not.toHaveBeenCalled();
  });

  it.each(["bundle", "database"] as const)("rechaza identidad divergente de %s antes de usar CQL", async field => {
    const { settings, apply, mutations, connect } = await operationalFixture();
    settings[field] = "foreign";
    await expect(apply()).rejects.toThrow(field === "bundle" ? "ADMINISTRATIVE_REVIEW_INVALID" : "DATABASE_IDENTITY_MISMATCH");
    expect(connect).not.toHaveBeenCalled();
    expect(mutations).not.toHaveBeenCalled();
  });

  it.each(["missing", "unsafe", "expired", "future", "token", "target", "bundle-source", "role-scope", "cqlKeyspace"])(
    "rechaza evidencia o sesión %s sin escrituras", async field => {
      const { settings, apply, mutations, review, claim } = await operationalFixture();
      if (field === "missing" || field === "unsafe") settings[field] = true;
      if (field === "expired") review.expiresAt = new Date(0).toISOString();
      if (field === "future") review.verifiedAt = new Date(Date.now() + 30000).toISOString();
      if (field === "token") review.token.sha256 = sha256Text("other");
      if (field === "target") review.target.endpoint = "https://foreign.invalid";
      if (field === "bundle-source") review.bundle.downloadRef = "";
      if (field === "role-scope") Object.assign(review.role, { keyspace: "hotel_data" });
      if (field === "cqlKeyspace") settings.cqlKeyspace = "other";
      await expect(apply()).rejects.toThrow(field === "cqlKeyspace" ? "CQL_TARGET_MISMATCH" : "ADMINISTRATIVE_REVIEW_INVALID");
      expect(mutations).not.toHaveBeenCalled();
      expect(claim).not.toHaveBeenCalled();
    });

  it("vincula la recuperación a los seeds exactos aunque la cardinalidad se mantenga", async () => {
    const { rows, plan, mutations, review, apply, Adapter, input } = await operationalFixture();
    const configs = (await loadSeedDocuments(expectedFingerprint)).filter(d => d.objectName === "hotel_config");
    rows.set("hotel_config", [configs[0].value]);
    review.execution.planFingerprint = (await plan()).planFingerprint;
    rows.set("hotel_config", [configs[1].value]);
    await expect(apply(new Adapter(input))).rejects.toThrow("CAPACITY_NOT_ADMITTED");
    expect(mutations).not.toHaveBeenCalled();
  });

  it("preserva la confidencialidad de la evidencia en plan", async () => {
    const { plan, review } = await operationalFixture();
    const output = JSON.stringify(await plan());
    for (const value of [review.token.sha256, review.bundle.sha256, review.token.reference, review.execution.authorizationRef]) {
      expect(output).not.toContain(value);
    }
  });

  it("rechaza sustitución de la revisión después de abrir las sesiones", async () => {
    const { adapter, review, apply, mutations } = await operationalFixture();
    await adapter.inspectNamespace();
    review.role.reviewRef = "another-audit";
    await expect(apply()).rejects.toThrow("SESSION_EVIDENCE_CHANGED");
    expect(mutations).not.toHaveBeenCalled();
  });

  it("rechaza credenciales distintas y autorización consumida tras un fallo", async () => {
    const { Adapter, input, settings, apply, mutations } = await operationalFixture({ omitPoi: true });
    await expect(apply(new Adapter({ ...input, token: "different" }))).rejects.toThrow("ADMINISTRATIVE_REVIEW_INVALID");
    settings.rejectAt = "poi";
    await expect(apply()).rejects.toThrow("TARGET_OBJECT_CREATE_FAILED");
    settings.rejectAt = "";
    await expect(apply(new Adapter(input))).rejects.toThrow("EXECUTION_CLAIM_FAILED");
    expect(mutations).not.toHaveBeenCalled();
  });

  it("rechaza metadata-only incluso con todos los booleanos afirmativos", async () => {
    const adapter = compatibleAdapter();
    const permissions = await adapter.inspectPermissions();
    adapter.inspectPermissions = async () => ({ ...permissions, method: "metadata-only" });
    await expect(applyBaseline(applyInput, adapter)).rejects.toThrow("WRITE_PERMISSIONS_NOT_VERIFIED");
    expect(adapter.writeCalls()).toBe(0);
  });

  it("bloquea invocaciones directas aun tras plan con evidencia sintética válida", async () => {
    const { plan, adapter, mutations } = await operationalFixture();
    await plan();
    for (const object of DEMO_ASTRA_OBJECTS) {
      await expect(adapter.createObject(object, {})).rejects.toThrow("MUTATION_NOT_AUTHORIZED");
    }
    for (const doc of await loadSeedDocuments(expectedFingerprint)) {
      await expect(adapter.upsertDocument(doc)).rejects.toThrow("MUTATION_NOT_AUTHORIZED");
    }
    expect(mutations).not.toHaveBeenCalled();
  });

  it.each(["schema", "seed", "marker", "role", "metadata-only", "plan", "operation"])(
    "rechaza autorización incompleta o contradictoria de %s antes de mutar", async scope => {
      const { review, apply, mutations, claim } = await operationalFixture();
      if (scope === "role") review.role.permissions.pop();
      if (scope === "metadata-only") review.role.permissions.push("metadata-only");
      if (scope === "plan") review.execution.planFingerprint = "a".repeat(64);
      if (scope === "operation") review.execution.operation = "initialize";
      review.execution.phases = review.execution.phases.filter(phase => phase !== scope);
      await expect(apply()).rejects.toThrow();
      expect(mutations).not.toHaveBeenCalled();
      expect(claim).not.toHaveBeenCalled();
    });

  it.each([89, 90, 100])("contrasta cuota confirmada %i con presupuesto conservador", async quota => {
    const { apply, mutations } = await operationalFixture({ quota });
    if (quota < 90) {
      await expect(apply()).rejects.toThrow("CAPACITY_NOT_ADMITTED");
      expect(mutations).not.toHaveBeenCalled();
    } else expect((await apply()).upsertedDocuments).toBe(33);
  });

  it.each(["absent", "quota", "risk", "budget", "reference", "plan", "acceptance"])(
    "UNKNOWN rechaza admisión %s sin escrituras", async field => {
      const { review, apply, mutations, claim } = await operationalFixture({ conditional: true });
      const approval = review.execution.conditionalAdmission!;
      if (field === "absent") review.execution.conditionalAdmission = undefined;
      if (field === "quota") review.capacity.quota = 100;
      if (field === "risk") Object.assign(approval, { risk: "ignore" });
      if (field === "budget") Object.assign(approval, { budget: 100 });
      if (field === "reference") Object.assign(approval, { reference: "" });
      if (field === "plan") review.execution.planFingerprint = "b".repeat(64);
      if (field === "acceptance") approval.acceptanceRef = review.execution.authorizationRef;
      await expect(apply()).rejects.toThrow("CAPACITY_NOT_ADMITTED");
      expect(mutations).not.toHaveBeenCalled();
      expect(claim).not.toHaveBeenCalled();
    });

  it("UNKNOWN admite sólo el plan condicionado y mide antes y después de cada creación", async () => {
    const { plan, apply, mutations, execute, claim } = await operationalFixture({ conditional: true, empty: true });
    expect(await plan()).toMatchObject({ capacityMode: "conditional", effectiveQuota: null, capacityAdmitted: true });
    execute.mockClear();
    expect(await apply()).toMatchObject({ createdObjects: 18, upsertedDocuments: 33 });
    expect(execute.mock.calls.filter(([q]) => q.includes("system_schema.indexes"))).toHaveLength(37);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(mutations.mock.calls.at(-1)).toEqual(["baseline_control"]);
  });

  it("detecta cambio del consumo antes de crear", async () => {
    const { settings, mutations, apply } = await operationalFixture({ conditional: true, omitPoi: true });
    settings.drift = true;
    await expect(apply()).rejects.toThrow("CAPACITY_CHANGED");
    expect(mutations).not.toHaveBeenCalled();
  });

  it("conserva POI y detiene el seed si se superan 90 índices", async () => {
    const { settings, apply, mutations, present } = await operationalFixture({ conditional: true, omitPoi: true });
    settings.indexesAfter = 91;
    await expect(apply()).rejects.toThrow("CAPACITY_NOT_ADMITTED");
    expect(mutations.mock.calls).toEqual([["schema"]]);
    expect(present.has("poi")).toBe(true);
  });

  it("detiene el seed ante un rechazo de Data API dentro de HTTP 200", async () => {
    const { settings, apply, mutations, rows } = await operationalFixture();
    settings.rejectAt = "system_playbook";
    await expect(apply()).rejects.toThrow("TARGET_DOCUMENT_INSERT_FAILED");
    expect(mutations).toHaveBeenCalledTimes(29);
    expect(rows.get("baseline_control")).toEqual([]);
  });

  it("revalida la autorización antes del marcador final", async () => {
    const { apply, mutations, review, rows } = await operationalFixture();
    mutations.mockImplementation(() => {
      if (mutations.mock.calls.length === 32) review.execution.phases.pop();
    });
    await expect(apply()).rejects.toThrow("SESSION_EVIDENCE_CHANGED");
    expect(mutations).toHaveBeenCalledTimes(32);
    expect(rows.get("baseline_control")).toEqual([]);
  });

  it("preserva inicialización parcial ante denegación CQL sin reintentos", async () => {
    const { settings, apply, present, execute, mutations } = await operationalFixture({ conditional: true, empty: true });
    settings.rejectAt = "category_registry";
    await expect(apply()).rejects.toThrow("TARGET_OBJECT_CREATE_FAILED");
    expect([...present]).toEqual(["baseline_control", "hotel_config"]);
    expect(mutations.mock.calls).toEqual([["schema"], ["schema"]]);
    expect(execute.mock.calls.filter(([q]) => q.startsWith("CREATE"))).toHaveLength(1);
  });
});

describe("B02 — TTL físico de colecciones", () => {
  it.each(["hotel_config", "baseline_control", "poi", "hotel999_collection"])("verifica %s antes y después", async name => {
    const { settings, plan, apply, verify, mutations } = await operationalFixture();
    for (const ttl of [60, undefined]) {
      settings.ttl.set(name, ttl);
      expect((await plan()).actions).toContainEqual({ object: name,
        action: ttl === 60 ? "blocked-schema-incompatible" : "blocked-schema-unverified" });
      await expect(apply()).rejects.toThrow("PHYSICAL_SCHEMA_");
    }
    expect(mutations).not.toHaveBeenCalled();
    settings.ttl.set(name, 0);
    await apply();
    settings.ttl.set(name, 60);
    await expect(verify()).rejects.toThrow("PHYSICAL_SCHEMA_MISMATCH");
    settings.ttl.set(name, undefined);
    await expect(verify()).rejects.toThrow("PHYSICAL_SCHEMA_UNVERIFIED");
  });

  it("interrumpe antes del seed si la colección recién creada expira", async () => {
    const { settings, apply, mutations } = await operationalFixture({ omitPoi: true });
    settings.ttl.set("poi", 60);
    await expect(apply()).rejects.toThrow("PHYSICAL_SCHEMA_MISMATCH");
    expect(mutations.mock.calls).toEqual([["schema"]]);
  });
});

describe("B03 — CLI inequívoca", () => {
  it.each(["endpoint", "keyspace", "expected-target-fingerprint", "confirm", "confirm-recovery"])("rechaza duplicados de %s antes de leer credenciales", async name => {
    const read = vi.fn();
    const env = new Proxy({}, { get: read });
    for (const other of ["a", "b"]) {
      for (const flags of [
        [`--${name}`, "a", `--${name}=${other}`], [`--${name}=${other}`, `--${name}`, "a"],
        [`--${name}=a`, `--${name}=${other}`], [`--${name}`, "a", `--${name}`, other],
      ]) {
        await expect(runDemoAstraBaselineCli(["node", "script", "apply", ...flags], env)).rejects.toThrow("CLI_OPTION_DUPLICATE");
      }
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("acepta una sola aparición y rechaza valores ambiguos", () => {
    expect(parseDemoAstraBaselineArgs(["node", "script", "apply", "--endpoint", endpoint, `--keyspace=${keyspace}`,
      "--expected-target-fingerprint", expectedFingerprint, `--confirm=${DEMO_ASTRA_APPLY_CONFIRMATION}`]))
      .toMatchObject({ endpoint, keyspace, expectedFingerprint, confirmation: DEMO_ASTRA_APPLY_CONFIRMATION });
    for (const flags of [["--endpoint", "--keyspace"], ["--confirm="], ["--unknown=1"], ["plan", "apply"]]) {
      expect(() => parseDemoAstraBaselineArgs(["node", "script", ...flags])).toThrow("CLI_OPTION");
    }
  });
});

describe("Diagnóstico sanitizado de creación V2", () => {
  const secret = "AstraCS:fixture-secret password=private CREATE TABLE private_data";
  const base = { ok: false, code: "TARGET_OBJECT_CREATE_FAILED", phase: "schema" };
  const table = { ...base, object: "hotel_content", kind: "table", interface: "cql" };
  const collection = { ...base, object: "poi", kind: "collection", interface: "data_api" };

  it("conserva el objeto CQL fallido, la reserva y el estado parcial sin reintentar", async () => {
    const { apply, format, settings, claim, execute, present, rows, mutations, review } =
      await operationalFixture({ conditional: true, empty: true });
    settings.rejectAt = "hotel_content";
    settings.createFailure = Object.assign(new Error(secret), {
      name: "ResponseError", code: 0x2200, query: secret, headers: { authorization: secret },
      object: "poi", phase: "seed", interface: "data_api", failureClass: secret,
    });
    const failure = await apply().catch(error => error);
    expect(failure.message).toBe(base.code);
    expect(format(failure)).toBe(JSON.stringify({ ...table, failureClass: "QUERY_INVALID", providerCode: 0x2200 }));
    expect(JSON.stringify(failure)).not.toContain(secret);
    expect(claim).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("used-" + sha256Text(review.execution.authorizationRef)), { mode: 0o700 });
    expect([...present]).toEqual(["baseline_control", "hotel_config", "category_registry", "system_playbook"]);
    expect(execute.mock.calls.filter(([q]) => q === createTableCql("hotel_content"))).toHaveLength(1);
    expect(mutations.mock.calls).toEqual(Array(4).fill(["schema"]));
    expect([...rows.values()].flat()).toEqual([]);
  });

  it("detecta errores de Data API dentro de HTTP 200 y conserva la reserva de recuperación", async () => {
    const { apply, format, settings, claim, db, mutations, Adapter, input, rows } = await operationalFixture({ omitPoi: true });
    settings.rejectAt = "poi";
    settings.createFailure = { status: 200, errors: [{ family: "SERVER", errorCode: "INTERNAL_SERVER_ERROR", message: secret }],
      headers: { authorization: secret }, data: { secret } };
    const failure = await apply().catch(error => error);
    expect(JSON.parse(format(failure))).toEqual({ ...collection, failureClass: "DATA_API_INTERNAL",
      providerCode: "INTERNAL_SERVER_ERROR", httpStatus: 200 });
    expect(claim).toHaveBeenCalledTimes(1);
    await expect(apply(new Adapter(input))).rejects.toThrow("EXECUTION_CLAIM_FAILED");
    expect(db.command.mock.calls.filter(([command]) => command.createCollection)).toHaveLength(1);
    expect(mutations).not.toHaveBeenCalled();
    expect(rows.get("baseline_control")).toEqual([]);
  });

  it.each([
    [{ code: 0x2000 }, "QUERY_INVALID", 0x2000],
    [{ code: 0x2100 }, "AUTHORIZATION_DENIED", 0x2100],
    [{ code: 0x1001 }, "PROVIDER_REJECTED", 0x1001],
    [{ code: 0x1100 }, "TIMEOUT", 0x1100],
    [{ name: "OperationTimedOutError" }, "TIMEOUT", null],
    [{ name: "AuthenticationError" }, "AUTHORIZATION_DENIED", null],
    [{ code: "ECONNRESET" }, "TRANSPORT", "ECONNRESET"],
    [{ code: 987654321, message: secret }, "UNKNOWN", null],
    [new Error("unauthorized timeout " + secret), "UNKNOWN", null],
  ] as const)("CQL %j admite sólo códigos conocidos", (cause, failureClass, providerCode) => {
    expect(JSON.parse(formatSanitizedCliFailure(objectCreationFailure("hotel_content", cause))))
      .toEqual({ ...table, failureClass, providerCode });
  });

  it.each([
    [{ status: 403, body: secret }, "AUTHORIZATION_DENIED", null, 403],
    [{ status: 429 }, "PROVIDER_REJECTED", null, 429],
    [{ name: "DataAPITimeoutError" }, "TIMEOUT", null, undefined],
    [{ cause: { code: "ENOTFOUND" } }, "TRANSPORT", "ENOTFOUND", undefined],
    [{ errorDescriptors: [{ family: "REQUEST", errorCode: "LIMIT_EXCEEDED" }] }, "PROVIDER_REJECTED", "LIMIT_EXCEEDED", undefined],
    [{ name: "DataAPIResponseError", rawResponse: { errors: [{ family: "SERVER", errorCode: "PRIVATE_TOKEN" }] } },
      "DATA_API_INTERNAL", null, undefined],
    [{ status: 600, errors: [{ errorCode: "UNTRUSTED_UPPERCASE" }] }, "UNKNOWN", null, undefined],
    [{ status: "403", error: { errorCode: secret } }, "UNKNOWN", null, undefined],
    [{ status: 200, errors: [{ message: secret }] }, "UNKNOWN", null, 200],
  ] as const)("Data API %j filtra los descriptores y el estado HTTP", (cause, failureClass, providerCode, httpStatus) => {
    const output = formatSanitizedCliFailure(objectCreationFailure("poi", cause));
    expect(JSON.parse(output)).toStrictEqual({ ...collection, failureClass, providerCode,
      ...(httpStatus === undefined ? {} : { httpStatus }) });
  });

  it("ignora diagnósticos inyectados, nombres ajenos al manifest y getters hostiles", () => {
    const fake = Object.assign(new BaselineContractError(base.code), { diagnostic: { ...table, providerCode: secret } });
    const plain = JSON.stringify({ ok: false, code: base.code });
    expect(formatSanitizedCliFailure(fake)).toBe(plain);
    expect(formatSanitizedCliFailure(objectCreationFailure(secret, { status: 403 }))).toBe(plain);
    const failure = objectCreationFailure("poi", { get errorDescriptors() { throw new Error(secret); } });
    Object.assign(failure, { diagnostic: { ...collection, object: secret }, headers: secret, stack: secret, toJSON: () => secret });
    expect(JSON.parse(formatSanitizedCliFailure(failure))).toStrictEqual({ ...collection, failureClass: "UNKNOWN", providerCode: null });
    expect(formatSanitizedCliFailure(new BaselineContractError("CQL_OPERATION_FAILED")))
      .toBe('{"ok":false,"code":"CQL_OPERATION_FAILED"}');
  });
});

describe("OBS-01 — identidad interna del código CLI", () => {
  it.each(["variable", "throwing", "coercible"] as const)("ignora code manipulado (%s)", mode => {
    const failure = objectCreationFailure("hotel_content", { code: 0x2200 });
    const hook = vi.fn(() => "PRIVATE_TOKEN");
    const getter = vi.fn()
      .mockImplementationOnce(() => {
        if (mode === "throwing") throw new Error("PRIVATE_TOKEN");
        return "TARGET_OBJECT_CREATE_FAILED";
      })
      .mockReturnValue("PRIVATE_TOKEN");
    Object.defineProperty(failure, "code", mode === "coercible"
      ? { value: { toString: hook, toJSON: hook } }
      : { get: getter });
    expect(JSON.parse(formatSanitizedCliFailure(failure))).toStrictEqual({
      ok: false, code: "TARGET_OBJECT_CREATE_FAILED", phase: "schema", object: "hotel_content",
      kind: "table", interface: "cql", failureClass: "QUERY_INVALID", providerCode: 0x2200,
    });
    expect(getter).not.toHaveBeenCalled();
    expect(hook).not.toHaveBeenCalled();
  });

  it("rechaza códigos no contractuales aunque sean mayúsculas", () => {
    expect(formatSanitizedCliFailure(new BaselineContractError("PRIVATE_TOKEN")))
      .toBe('{"ok":false,"code":"UNEXPECTED_FAILURE"}');
  });
});

describe("OBS-02 — evidencia de proveedor", () => {
  it("descarta el código CQL heredado", () => {
    const failure = objectCreationFailure("hotel_content", Object.create({ code: 0x2200 }));
    expect(JSON.parse(formatSanitizedCliFailure(failure))).toMatchObject({ failureClass: "UNKNOWN", providerCode: null });
  });

  it.each([["FORBIDDEN", "TIMEOUT"], ["TIMEOUT", "FORBIDDEN"]])(
    "rechaza descriptores contradictorios %s y %s", (first, second) => {
      const failure = objectCreationFailure("poi", {
        errorDescriptors: [{ errorCode: first }, { errorCode: second }],
      });
      expect(JSON.parse(formatSanitizedCliFailure(failure))).toMatchObject({ failureClass: "UNKNOWN", providerCode: null });
    });
});
