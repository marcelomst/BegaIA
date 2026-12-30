// Path: /test/unit/hotelConfig.access.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/config/route";
import { POST } from "@/app/api/hotels/update/route";

const db = vi.hoisted(() => ({ findOne: vi.fn(), updateOne: vi.fn() }));
const identity = vi.hoisted(() => vi.fn());
vi.unmock("@/lib/config/hotelConfig.server");
vi.mock("@/lib/auth/getCurrentUser", () => ({ getCurrentUser: identity }));
vi.mock("@/lib/astra/connection", () => ({ getAstraDB: () => ({ collection: () => db }) }));
vi.mock("@/lib/email/resolveEmailCredentials", () => ({
  resolveEmailCredentials: vi.fn(() => { throw new Error("Unexpected lookup"); }),
}));

function fixture(hotelId: string) {
  return {
    hotelId, hotelName: "Hotel " + hotelId, users: [{ passwordHash: "PRIVATE-hash" }],
    verification: { token: "PRIVATE-token" }, contacts: { email: "contact", password: "PRIVATE" },
    rooms: [{ name: "Suite", apiKey: "PRIVATE" }], schedules: { breakfast: "09:00" },
    touristEvents: [{ name: "Feria", images: [{ url: "/photo", token: "PRIVATE" }] }],
    channelConfigs: {
      web: { enabled: true, mode: "automatic", reservations: { forceCanonicalQuestion: false, token: "PRIVATE" } },
      email: { dirEmail: "staff", preferredCurationModel: "model", password: "PRIVATE-email",
        ...(hotelId === "B" ? { secretRef: "PRIVATE-ref", credentialsStrategy: "ref" } : {}) },
      whatsapp: { provider: "twilio", apiKey: "PRIVATE-key", twilioAccountSid: "PRIVATE-sid", twilioAuthToken: "PRIVATE-token" },
      channelManager: { endpointUrl: "https://user:PRIVATE@example.org/service?wsdl", username: "PRIVATE-user", password: "PRIVATE-password" },
      telegram: { token: "PRIVATE" }, unknown: { enabled: true },
    },
  };
}
const read = (id: string) => GET(new NextRequest("http://localhost/api/config?hotelId=" + id));
const write = (hotelId: string, updates: unknown, expected?: unknown) => POST(new NextRequest("http://localhost/api/hotels/update", {
  method: "POST", body: JSON.stringify({ hotelId, updates, expected }),
}));
const change = (key: string, value: unknown, channel = "whatsapp") => ({ channelConfigs: { [channel]: { [key]: value } } });
const replace = change("twilioAuthToken", "PRIVATE-new");
const toggle = change("reservations", { forceCanonicalQuestion: true }, "web");
const actor = (roleLevel: unknown, hotelId = "A") => identity.mockResolvedValue({ roleLevel, hotelId });
let hotels: Record<string, any>;
let beforeCommit: (() => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  actor(1);
  hotels = { A: fixture("A"), B: fixture("B") };
  db.findOne.mockImplementation(({ hotelId }) => structuredClone(hotels[hotelId] ?? null));
  beforeCommit = undefined;
  db.updateOne.mockImplementation((filter, { $set, $unset }, options) => {
    expect(options.upsert).toBe(false);
    beforeCommit?.();
    const { hotelId } = filter;
    const doc = hotels[hotelId];
    if (!doc) return { matchedCount: 0 };
    for (const [key, condition] of Object.entries<any>(filter)) {
      if (key === "hotelId") continue;
      const value = key.split(".").reduce((obj, part) => obj?.[part], doc);
      if ("$exists" in condition ? (value !== undefined) !== condition.$exists :
        JSON.stringify(value) !== JSON.stringify(condition.$eq)) return { matchedCount: 0 };
    }
    for (const path of Object.keys($unset ?? {})) {
      const keys = path.split(".");
      const leaf = keys.pop()!;
      delete keys.reduce((obj, key) => obj[key], doc)[leaf];
    }
    for (const [path, value] of Object.entries($set)) {
      const keys = path.split(".");
      const leaf = keys.pop()!;
      keys.reduce((obj, key) => obj[key] ??= {}, hotels[hotelId])[leaf] = value;
    }
    return { matchedCount: 1 };
  });
});
afterEach(() => vi.restoreAllMocks());

describe("hotel_config authorization", () => {
  it.each([null, 0, 30, -1, 1.5, "1", "0", undefined, 100])("denies invalid or unauthenticated actor %s", async role => {
    if (role === null) identity.mockResolvedValue(null);
    else actor(role, role === "0" ? "system" : "A");
    const status = role === null ? 401 : 403;
    expect((await read("A")).status).toBe(status);
    for (const patch of [{ hotelName: "X" }, replace, toggle]) expect((await write("A", patch)).status).toBe(status);
    expect(db.findOne).not.toHaveBeenCalled();
    expect(db.updateOne).not.toHaveBeenCalled();
  });

  it.each([1, 9, 10, 19, 20, 21, 29])("isolates both tenants for role %i", async role => {
    for (const [own, other] of [["A", "B"], ["B", "A"]]) {
      actor(role, own);
      expect((await read(other)).status).toBe(403);
      for (const patch of [replace, toggle, { hotelName: "X" }]) expect((await write(other, patch)).status).toBe(403);
    }
    expect(db.findOne).not.toHaveBeenCalled();
    expect(db.updateOne).not.toHaveBeenCalled();
  });

  it.each([0, 1, 9, 10, 19])("reads, edits and rotates as role %i", async role => {
    for (const id of ["A", "B"]) {
      actor(role, role === 0 ? "system" : id);
      const res = await read(id);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");
      const body = await res.json();
      expect(JSON.stringify(body)).not.toContain("PRIVATE");
      expect(body.hotel).toMatchObject({ hotelId: id, rooms: [{ name: "Suite" }], contacts: { email: "contact" },
        touristEvents: [{ name: "Feria", images: [{ url: "/photo" }] }] });
      expect(body.hotel.users).toBeUndefined();
      expect(body.hotel.channelConfigs.unknown).toBeUndefined();
      expect(body.credentialPresence.whatsapp.twilioAuthToken).toBe(true);
      expect((await write(id, { hotelName: "Changed" })).status).toBe(200);
      expect(hotels[id].hotelName).toBe("Changed");
      expect((await write(id, replace)).status).toBe(200);
      expect(hotels[id].channelConfigs.whatsapp.twilioAuthToken).toBe("PRIVATE-new");
    }
  });

  it.each([20, 21, 29])("limits panel access for role %i", async role => {
    actor(role);
    const view = await (await read("A")).json();
    expect(view).toEqual({ hotel: { channelConfigs: {
      web: { enabled: true, mode: "automatic", reservations: { forceCanonicalQuestion: false } },
      whatsapp: {}, email: { preferredCurationModel: "model" }, channelManager: {}, telegram: {},
    } } });
    for (const patch of [replace, { hotelName: "X" }, change("enabled", false), { ...toggle, users: [] },
      change("reservations", { forceCanonicalQuestion: true, token: "x" }), change("reservations", { forceCanonicalQuestion: true }, "x")]) {
      expect((await write("A", patch)).status).toBe(403);
    }
    expect(db.updateOne).not.toHaveBeenCalled();
    expect((await write("A", toggle)).status).toBe(200);
    expect(hotels.A.channelConfigs.web.reservations).toEqual({ forceCanonicalQuestion: true, token: "PRIVATE" });
  });

  it("rejects missing hotels and invalid patches without upsert", async () => {
    actor(0, "system");
    expect((await read("missing")).status).toBe(404);
    expect((await write("missing", replace)).status).toBe(404);
    expect((await read("A&hotelId=B")).status).toBe(400);
    for (const patch of [{ hotelId: "B" }, { users: [] }, { channelConfigs: null }, { channelConfigs: { email: null } },
      change("password", true, "email"), { "channelConfigs.email.password": "X" }, { credentialPresence: {} }]) {
      expect((await write("A", patch)).status).toBe(400);
    }
    expect(db.updateOne).not.toHaveBeenCalled();
  });
});

describe("credential preservation", () => {
  it("keeps unrelated changes separate from stored credentials", async () => {
    for (const patch of [{ hotelName: "New" }, { schedules: { breakfast: "08:00" } },
      change("enabled", true), change("smtpHost", "mail", "email")]) {
      expect((await write("A", patch)).status).toBe(200);
    }
    expect(JSON.stringify(db.updateOne.mock.calls)).not.toContain("PRIVATE");
    expect(hotels.A.channelConfigs).toEqual({ ...fixture("A").channelConfigs,
      whatsapp: { ...fixture("A").channelConfigs.whatsapp, enabled: true },
      email: { ...fixture("A").channelConfigs.email, smtpHost: "mail" } });
    expect(hotels.B).toEqual(fixture("B"));
  });

  it.each([["whatsapp", "twilioAuthToken"], ["whatsapp", "twilioAccountSid"], ["whatsapp", "apiKey"],
    ["channelManager", "password"], ["channelManager", "username"], ["email", "password"]])(
    "preserves empty and masked values and replaces only %s.%s", async (channel, key) => {
      const id = "A";
      actor(10, id);
      const previous = structuredClone(hotels[id].channelConfigs);
      for (const val of ["", "  ", null, "********", "••••1234", "[REDACTED]", "configured"]) {
        expect((await write(id, change(key, val, channel))).status).toBe(200);
        expect(hotels[id].channelConfigs).toEqual(previous);
      }
      expect(db.updateOne).not.toHaveBeenCalled();
      const res = await write(id, change(key, "PRIVATE-new", channel));
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain("PRIVATE");
      previous[channel][key] = "PRIVATE-new";
      expect(hotels[id].channelConfigs).toEqual(previous);
    });

  it("keeps public WSDL endpoints and omits query credentials", async () => {
    for (const suffix of ["?wsdl", "?token=PRIVATE"]) {
      const url = "https://example.org/service" + suffix;
      hotels.A.channelConfigs.channelManager.endpointUrl = url;
      const { hotel } = await (await read("A")).json();
      expect(hotel.channelConfigs.channelManager.endpointUrl).toBe(suffix === "?wsdl" ? url : undefined);
    }
  });

  it("does not replay a concurrent credential rotation on a channel edit", async () => {
    db.findOne.mockImplementationOnce(() => {
      const snapshot = structuredClone(hotels.A);
      hotels.A.channelConfigs.whatsapp.apiKey = "PRIVATE-rotated";
      return snapshot;
    });
    expect((await write("A", change("enabled", false))).status).toBe(200);
    expect(hotels.A.channelConfigs.whatsapp.apiKey).toBe("PRIVATE-rotated");
    expect(Object.keys(db.updateOne.mock.calls[0][1].$set).sort()).toEqual(["channelConfigs.whatsapp.enabled", "lastUpdated"]);
  });

  it("requires explicit email strategy changes and sanitizes failures and logs", async () => {
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    actor(0, "system");
    for (const [id, patch] of [["A", change("secretRef", "PRIVATE-new", "email")],
      ["B", change("password", "PRIVATE-new", "email")], ["B", change("secretRef", "PRIVATE-invalid", "email")]] as const) {
      const res = await write(id, patch);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain("PRIVATE");
    }
    expect(db.updateOne).not.toHaveBeenCalled();
    expect((await write("A", { channelConfigs: { email: { credentialsStrategy: "ref", secretRef: "PRIVATE-new" } } })).status).toBe(400);
    expect(db.updateOne).not.toHaveBeenCalled();
    db.findOne.mockRejectedValueOnce(new Error("PRIVATE-get"));
    db.updateOne.mockRejectedValueOnce(new Error("PRIVATE-save"));
    for (const res of [await read("A"), await write("A", replace)]) {
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain("PRIVATE");
    }
    expect(JSON.stringify(logs.map(log => log.mock.calls))).not.toContain("PRIVATE");
  });
});

describe("Guardian B1–B4", () => {
  it.each([0, 1, 10])("B1 denies reference assignment and rotation without an existence oracle, role %i", async role => {
    hotels.A.channelConfigs.email = { credentialsStrategy: "ref", secretRef: "PRIVATE-A" };
    actor(role, role === 0 ? "system" : "A");
    expect((await write("A", change("smtpPort", 587, "email"))).status).toBe(200);
    expect(hotels.A.channelConfigs.email.secretRef).toBe("PRIVATE-A");
    db.updateOne.mockClear();
    const responses = [];
    for (const secretRef of ["PRIVATE-ref", "PRIVATE-unknown", "PRIVATE-A"]) {
      const res = await write("A", { hotelName: "unexpected", channelConfigs: { email: { credentialsStrategy: "ref", secretRef } } });
      expect(res.status).toBe(400);
      responses.push(await res.text());
    }
    expect(new Set(responses).size).toBe(1);
    expect(responses.join("")).not.toContain("PRIVATE");
    expect(db.updateOne).not.toHaveBeenCalled();
    expect(hotels.A.hotelName).toBe("Hotel A");
    expect((await import("@/lib/email/resolveEmailCredentials")).resolveEmailCredentials).not.toHaveBeenCalled();
  });

  it.each(["secretRef", "credentialsStrategy", "password"])("B2 checks %s at commit without retry or partial changes", async field => {
    beforeCommit = () => { hotels.A.channelConfigs.email[field] = field === "credentialsStrategy" ? "ref" : "PRIVATE-race"; };
    const res = await write("A", { hotelName: "unexpected", channelConfigs: { email: { credentialsStrategy: "inline", password: "PRIVATE-new" } } });
    expect(res.status).toBe(409);
    expect(await res.text()).not.toContain("PRIVATE");
    expect(db.updateOne).toHaveBeenCalledTimes(1);
    expect(hotels.A.hotelName).toBe("Hotel A");
    expect(hotels.A.channelConfigs.email.credentialsStrategy).not.toBe("inline");
    expect(hotels.A.channelConfigs.email.password).not.toBe("PRIVATE-new");
  });

  it("B2 preserves a concurrent non-credential email edit", async () => {
    beforeCommit = () => { hotels.A.channelConfigs.email.smtpPort = 465; };
    expect((await write("A", change("password", "PRIVATE-new", "email"))).status).toBe(200);
    expect(hotels.A.channelConfigs.email).toMatchObject({ smtpPort: 465, password: "PRIVATE-new" });
  });

  it("B3 preserves concurrent rooms, unprojected attributes and independent sibling edits", async () => {
    beforeCommit = () => {
      hotels.A.rooms[0].capacity = 7;
      hotels.A.contacts.phone = "concurrent";
    };
    const res = await write("A", { contacts: { email: "new" } }, { contacts: { email: "contact" } });
    expect(res.status).toBe(200);
    expect(hotels.A.rooms[0].capacity).toBe(7);
    expect(hotels.A.contacts).toEqual({ email: "new", phone: "concurrent", password: "PRIVATE" });
    expect(Object.keys(db.updateOne.mock.calls[0][1].$set).sort()).toEqual(["contacts.email", "lastUpdated"]);
  });

  it("B3 rejects a stale scalar before writing and checks the same leaf at commit", async () => {
    const updates = { contacts: { email: "ours" } };
    expect((await write("A", updates, { contacts: { email: "obsolete" } })).status).toBe(409);
    expect(db.updateOne).not.toHaveBeenCalled();
    beforeCommit = () => { hotels.A.contacts.email = "theirs"; };
    expect((await write("A", updates, { contacts: { email: "contact" } })).status).toBe(409);
    expect(hotels.A.contacts.email).toBe("theirs");
  });

  it("B3 keeps the events panel compatible with conditional array edits", async () => {
    hotels.A.touristEvents = [{ poiRefId: "P1", name: "Feria", internal: "preserved" }];
    const original = (await (await read("A")).json()).hotel.touristEvents;
    expect(original).toEqual([{ poiRefId: "P1", name: "Feria" }]);
    const res = await write("A", { touristEvents: [{ ...original[0], priority: 3 }] }, { touristEvents: original });
    expect(res.status).toBe(200);
    expect(hotels.A.touristEvents[0]).toMatchObject({ internal: "preserved", priority: 3 });
  });

  it("B3 edits rooms preserving hidden fields, rejects stale and ambiguous replacements", async () => {
    const expected = { rooms: [{ name: "Suite" }] };
    const updated = { rooms: [{ name: "Suite", capacity: 2 }] };
    expect((await write("A", updated, expected)).status).toBe(200);
    expect(hotels.A.rooms[0]).toEqual({ ...updated.rooms[0], apiKey: "PRIVATE" });
    expect((await write("A", { rooms: [] }, expected)).status).toBe(409);
    expect((await write("A", { rooms: [{ name: "Different" }] }, updated)).status).toBe(409);
    expect((await write("A", { rooms: [] })).status).toBe(409);
    expect(db.updateOne).toHaveBeenCalledTimes(1);
  });

  it("B3 rejects an array race between validation and write, allows explicit removal on fresh data", async () => {
    hotels.A.rooms = [{ name: "Suite" }];
    beforeCommit = () => hotels.A.rooms.push({ name: "Double" });
    expect((await write("A", { rooms: [], hotelName: "Lost" }, { rooms: [{ name: "Suite" }], hotelName: "Hotel A" })).status).toBe(409);
    expect(hotels.A.hotelName).toBe("Hotel A");
    beforeCommit = undefined;
    expect((await write("A", { rooms: [] }, { rooms: hotels.A.rooms })).status).toBe(200);
    expect(hotels.A.rooms).toEqual([]);
  });

  it("B3 preserves explicit removal of an amenity schedule", async () => {
    hotels.A.amenities = { schedules: { pool: "10:00", gym: "09:00" } };
    const res = await write("A", { amenities: { schedules: { pool: null } } }, { amenities: hotels.A.amenities });
    expect(res.status).toBe(200);
    expect(hotels.A.amenities.schedules).toEqual({ gym: "09:00" });
  });

  it.each([
    { input: "Web", expected: ["Web"] }, { input: ["Web", "Email"], expected: ["Web", "Email"] },
    { input: undefined, expected: undefined },
  ])("B4 normalizes cancellation channels $input without migration", async ({ input, expected }) => {
    hotels.A.policies = { cancellation: { channels: input } };
    const res = await read("A");
    expect(res.status).toBe(200);
    expect((await res.json()).hotel.policies.cancellation.channels).toEqual(expected);
    expect(hotels.A.policies.cancellation.channels).toEqual(input);
    expect(db.updateOne).not.toHaveBeenCalled();
  });
});

it("B2/B3 serializes one conditional collection update with the installed Astra SDK and an offline transport", async () => {
  const { DataAPIClient } = await import("@datastax/astra-db-ts");
  const commands: any[] = [];
  const client = new DataAPIClient("synthetic-token", {
    httpOptions: { client: "custom", fetcher: {
      async fetch({ body, url }) {
        commands.push(JSON.parse(body!));
        return { url, status: 200, statusText: "OK", headers: {}, httpVersion: 1, body: JSON.stringify({ status: { matchedCount: 0, modifiedCount: 0 } }) };
      },
    } },
  });
  try {
    const collection = client.db("https://00000000-0000-0000-0000-000000000000-us-east1.apps.astra.datastax.com").collection("hotel_config");
    db.updateOne.mockImplementationOnce(collection.updateOne.bind(collection));
    const res = await write("A", {
      channelConfigs: { email: { credentialsStrategy: "inline", password: "PRIVATE-new" } },
      rooms: [{ name: "Suite", capacity: 4 }],
    }, { rooms: [{ name: "Suite" }] });
    expect(res.status).toBe(409);
    expect(commands).toHaveLength(1);
    expect(commands[0].updateOne).toMatchObject({
      filter: { hotelId: "A", "channelConfigs.email.secretRef": { $exists: false },
        "channelConfigs.email.credentialsStrategy": { $exists: false },
        "channelConfigs.email.password": { $eq: "PRIVATE-email" }, rooms: { $eq: hotels.A.rooms } },
      update: { $set: { "channelConfigs.email.password": "PRIVATE-new", rooms: [{ name: "Suite", capacity: 4, apiKey: "PRIVATE" }] } },
      options: { upsert: false },
    });
  } finally {
    await client.close();
  }
});
