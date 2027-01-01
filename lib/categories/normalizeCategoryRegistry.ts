// Path: lib/categories/normalizeCategoryRegistry.ts
import { getAstraDB, getCassandraClient } from "@/lib/astra/connection";
import type { NextRequest } from "next/server";
import type { NextApiRequest } from "next";
import { isManager, isTechnical, isSuper, resolveAuthorizedStaffHotelId } from "@/lib/auth/roles";
import type { CategoryRegistry } from "@/types/categoryRegistry";
import seed from "@/seeds/category_registry.json";

type Row = Record<string, any>;
export class InvalidRegistry extends Error {
  constructor() { super("Invalid KB registry"); }
}

function map(value: unknown): Row {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { throw new InvalidRegistry(); }
  }
  if (value instanceof Map) {
    if ([...value.keys()].some(k => typeof k !== "string")) throw new InvalidRegistry();
    value = Object.fromEntries(value);
  }
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Object.keys(value).some(k => ["__proto__", "constructor", "prototype"].includes(k))) throw new InvalidRegistry();
  return value as Row;
}

export function normalizeFilters(value: unknown): Record<string, string> | undefined {
  if (value == null) return undefined;
  const filters = map(value);
  if (Object.values(filters).some(v => typeof v !== "string")) throw new InvalidRegistry();
  return filters;
}

export function normalizeCategoryRegistry(row: Row): CategoryRegistry {
  const { categoryId } = row;
  if (typeof categoryId !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(categoryId)) throw new InvalidRegistry();
  if (row.enabled != null && typeof row.enabled !== "boolean") throw new InvalidRegistry();
  const templates: Row = {};
  const audiences = new Set<string>();
  const add = (a: unknown) => {
    if (a !== "internal" && a !== "public") throw new InvalidRegistry();
    audiences.add(a);
  };
  if (Object.hasOwn(row, "audience")) add(row.audience);
  const canonical = seed.find(c => c.categoryId === categoryId);
  if (canonical?.audience) add(canonical.audience);
  for (const [lang, value] of Object.entries(row.templates == null ? {} : map(row.templates))) {
    if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(lang)) throw new InvalidRegistry();
    const tpl = map(value);
    if (typeof tpl.body !== "string" || (tpl.title !== undefined && typeof tpl.title !== "string")) throw new InvalidRegistry();
    if ("audience" in tpl) add(tpl.audience);
    for (const meta of [tpl.meta, tpl.metadata]) {
      if (meta != null) {
        const parsed = map(meta);
        if ("audience" in parsed) add(parsed.audience);
      }
    }
    templates[lang] = tpl;
  }
  if (row.templates != null && !Object.keys(templates).length) throw new InvalidRegistry();
  if (audiences.size > 1 || (row.intents != null && (!Array.isArray(row.intents) ||
      row.intents.some((i: unknown) => typeof i !== "string")))) throw new InvalidRegistry();
  const flat = normalizeFilters(row.retrieverFilters);
  const nested = normalizeFilters(row.retriever?.filters);
  if (flat && nested && (Object.keys(flat).length !== Object.keys(nested).length ||
      Object.keys(flat).some(k => flat[k] !== nested[k]))) throw new InvalidRegistry();
  const filters = flat ?? nested;
  const category = row.routerCategory ?? row.router?.category;
  const promptKey = row.routerPromptKey ?? row.router?.promptKey;
  const topK = row.retrieverTopK ?? row.retriever?.topK;
  if ((row.router?.category != null && row.router.category !== category) ||
      (row.router?.promptKey != null && row.router.promptKey !== promptKey) ||
      (row.retriever?.topK != null && row.retriever.topK !== topK)) throw new InvalidRegistry();
  return {
    ...row, categoryId, templates, intents: row.intents ?? [],
    router: { ...row.router, category, promptKey }, retriever: { ...row.retriever, filters, topK },
    retrieverFilters: filters, audience: audiences.has("internal") ? "internal" :
      audiences.has("public") || canonical ? "public" : undefined,
  };
}

export function publicCategory(id: string, registry?: CategoryRegistry | null): boolean {
  const base = seed.find(c => c.categoryId === id);
  return (!registry || registry.categoryId === id) && base?.audience !== "internal" &&
    registry?.enabled !== false && (registry?.audience === "public" ||
      (registry?.audience === undefined && !!base && base.enabled));
}

export function pickTemplate(templates: Row | undefined, requested: string) {
  if (!templates) return null;
  const availableLangs = Object.keys(templates);
  const lang = [requested, requested.toLowerCase(), "es", "en", "pt", ...availableLangs]
    .find(k => Object.hasOwn(templates, k));
  return lang ? { lang, tpl: templates[lang], availableLangs } : null;
}

export function absentCollection(error: unknown) {
  return error instanceof Error && /collection does not exist|collection not found|COLLECTION_NOT_EXIST|only columns defined|unknown columns/i.test(error.message);
}

export function cqlRecord(row: Row, fields: string[]): Row {
  return Object.fromEntries(fields.map(k => [k, typeof row.get === "function" ? row.get(k) : row[k]]));
}

export async function readRegistry(categoryId: string): Promise<CategoryRegistry | null> {

  if (typeof categoryId !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(categoryId)) throw new InvalidRegistry();
  let row: Row | null;
  try {
    row = await (await getAstraDB()).collection("category_registry").findOne({ categoryId });
  } catch (error) {
    if (!absentCollection(error)) throw error;
    const result = await queryKB(
      `SELECT * FROM "${process.env.ASTRA_DB_KEYSPACE}"."category_registry" WHERE "categoryId"=? LIMIT 1`,
      [categoryId]);
    const first = result[0];
    row = first && cqlRecord(first, ["categoryId", "name", "enabled", "routerCategory", "routerPromptKey",
      "retrieverTopK", "retrieverFilters", "intents", "templates", "fallback", "version", "createdAt", "updatedAt"]);
  }
  if (!row) return null;
  if (row.categoryId !== categoryId) throw new InvalidRegistry();
  return normalizeCategoryRegistry(row);
}

// KB handlers share the existing JWT and role policy. A service key has no tenant grant.
export async function kbAccess(req: NextRequest | NextApiRequest, requested?: string | null) {
  const app = "nextUrl" in req;
  const header = (name: string) => app ? req.headers.get(name) : req.headers[name];
  const cookie = app ? req.cookies.get("token")?.value : req.cookies?.token;
  const bearer = header("authorization");
  const token = typeof bearer === "string" ? /^Bearer\s+(\S+)$/i.exec(bearer)?.[1] : undefined;
  if ((!cookie && !token) || (bearer && (!token || (cookie && token !== cookie)))) return { status: 401 } as const;

  const { verifyJWT } = await import("@/lib/auth/jwt");
  const actor = await verifyJWT((cookie || token)!);
  if (!actor || typeof actor.email !== "string" || !actor.email.trim() ||
      typeof actor.hotelId !== "string" || !Number.isInteger(actor.roleLevel)) return { status: 401 } as const;
  const role = actor.roleLevel;
  if (requested != null && typeof requested !== "string") return { status: 403 } as const;
  const hotelId = resolveAuthorizedStaffHotelId(actor, requested);
  const hint = header("x-hotel-id");
  const query = new URL(req.url ?? "/", "http://localhost").searchParams;
  if (!hotelId || !/^[a-zA-Z0-9_-]+$/.test(hotelId) || (requested != null && hotelId !== requested) ||
      (!isSuper(role) && (hotelId === "system" || !(isTechnical(role) || isManager(role)))) ||
      (hint != null && hint !== hotelId) || query.getAll("hotelId").some(id => id !== hotelId)) {
    return { status: 403 } as const;
  }
  return { status: 200, hotelId, email: actor.email, role } as const;
}

export function denied(status: number) {
  return Response.json({ error: status === 401 ? "Unauthorized" : "Forbidden" }, { status });
}

export async function queryKB(query: string, params: unknown[]) {

  const client = getCassandraClient();
  try {
    const result = await client.execute(query, params, { prepare: true });
    const rows = [];
    for await (const row of result.pageState ? result : result.rows) rows.push(row);
    return rows;
  } finally { await client.shutdown(); }
}
