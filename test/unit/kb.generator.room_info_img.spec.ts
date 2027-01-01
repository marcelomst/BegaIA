import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateKbFilesFromTemplates } from "@/lib/kb/generator";
import { SYNTHETIC_HOTEL_CONFIG as demo } from "@/lib/demoAstraBaseline/manifest";
import { POST } from "@/app/api/kb/generate/route";

const forbidden = vi.hoisted(() => vi.fn(() => { throw new Error("Preview must stay local"); }));
vi.mock("@/lib/config/hotelConfig.server", () => ({ getHotelConfig: async (id: string) => id === demo.hotelId ? structuredClone(demo) : null }));
vi.mock("@/lib/auth/jwt", () => ({ verifyJWT: async (token: string) => token === "preview" ? { hotelId: demo.hotelId, roleLevel: 10, email: "staff@example.test" } : null }));
vi.mock("@/lib/astra/connection", () => ({ getAstraDB: forbidden, getCassandraClient: forbidden }));
vi.mock("@/lib/astra/bootstrap", () => ({ assertAstraCollectionsExist: forbidden }));
vi.mock("@/lib/astra/hotelContent", () => ({ upsertHotelContent: forbidden }));
vi.mock("@/lib/astra/hotelVersionIndex", () => ({ setCurrentVersionInIndex: forbidden }));
vi.mock("@/lib/retrieval", () => ({ loadDocumentFileForHotel: forbidden, getCollectionName: forbidden }));
vi.mock("@langchain/openai", () => ({ ChatOpenAI: forbidden }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("generateKbFilesFromTemplates room_info_img", () => {
  it("publishes renderable Images from room image objects", () => {
    const files = generateKbFilesFromTemplates({
      defaultLanguage: "es",
      hotelConfig: {
        hotelId: "hotel999",
        defaultLanguage: "es",
        rooms: [
          {
            name: "Doble",
            type: "double",
            capacity: 2,
            bed: "Queen",
            view: "mar",
            images: [
              { url: "https://cdn.example.com/doble-1.jpg", alt: "Doble" },
              "https://cdn.example.com/doble-2.jpg",
              "/home/marcelo/begasist/public/hotel999/rooms/double/double.jpg",
              { url: "/local-only.jpg" },
            ],
          },
        ],
      },
    });

    const body = files["retrieval_based/room_info_img.es.txt"];
    expect(body).toContain("Tipo: Doble");
    expect(body).toContain("Images:");
    expect(body).toContain("https://cdn.example.com/doble-1.jpg");
    expect(body).toContain("https://cdn.example.com/doble-2.jpg");
    expect(body).toContain("/hotel999/rooms/double/double.jpg");
    expect(body).not.toContain("[object Object]");
    expect(body).not.toContain("/local-only.jpg");
  });
});

it("genera la vista previa ES de hotel999 con el contexto normalizado de la ruta", async () => {
  vi.stubGlobal("fetch", forbidden);
  vi.stubEnv("ADMIN_API_KEY", "synthetic-preview-only");
  const response = await POST(new NextRequest("http://localhost/api/kb/generate", {
    method: "POST",
    headers: { "x-hotel-id": demo.hotelId, authorization: "Bearer preview" },
    body: JSON.stringify({ hotelId: demo.hotelId, upload: false, autoEnrich: false }),
  }));
  expect(response.status).toBe(200);
  expect(forbidden).not.toHaveBeenCalled();
  const { files } = await response.json() as { files: Record<string, string> };
  expect(Object.keys(files)).toHaveLength(25);
  for (const [key, body] of Object.entries(files)) {
    expect(body.trim()).not.toBe("");
    expect(body, key).not.toMatch(/\[\[|\{\{|\[object Object\]|\bundefined\b/);
  }

  const cards = files["retrieval_based/room_info_img.es.txt"].split(/^Tipo: /m).slice(1);
  const rooms = files["retrieval_based/room_info.es.txt"].split(/^- /m).slice(1);
  expect(cards).toHaveLength(demo.rooms.length);
  expect(rooms).toHaveLength(demo.rooms.length);
  demo.rooms.forEach((room, index) => {
    expect(cards[index].split("\n")[0]).toBe(room.name);
    expect(cards[index]).toContain(room.description);
    expect(cards[index]).toContain("Images:");
    expect(cards[index]).toContain(room.images[0]);
    expect(rooms[index].split("\n")[0]).toBe(room.name);
    expect(rooms[index]).toContain(`Capacidad: ${room.capacity} huéspedes`);
    expect(rooms[index]).toContain(`Camas: ${room.beds}`);
    expect(rooms[index]).toContain(`!img(${room.images[0]})`);
  });

  const general = files["retrieval_based/kb_general.es.txt"];
  expect(general).toContain(`Nombre: ${demo.hotelName}`);
  expect(general).toContain(`Ubicación: ${demo.address}, ${demo.city}, ${demo.country}`);
  expect(general).toContain(`Sitio web: ${demo.contacts.website}`);
  expect(general).toContain(`Zona horaria: ${demo.timezone}`);
  expect(general.match(/^Check-in: .*$/gm)).toEqual(["Check-in: 15:00"]);
  expect(general).toContain(`Check-out: ${demo.schedules.checkOut}`);
  expect(general).toContain(`Desayuno: ${demo.schedules.breakfast}`);
  expect(general).toContain(`Horas de silencio: ${demo.schedules.quietHours}`);

  const amenities = files["amenities/amenities_list.es.txt"];
  expect(amenities).toMatch(/- Wi[- ]Fi/i);
  for (const label of ["Desayuno", "Piscina", "Gimnasio"]) {
    expect(amenities).toContain(`- ${label}\n`);
  }
  expect(amenities).toContain(`Desayuno: ${demo.schedules.breakfast}`);
  expect(amenities).toContain(`Piscina: ${demo.amenities.schedules.pool}`);
  expect(amenities).toContain(`Gimnasio: ${demo.amenities.schedules.gym}`);

  const policy = files["cancel_reservation/cancellation_policy.es.txt"];
  const { flexible, nonRefundable, noShow, channels } = demo.policies.cancellation;
  for (const clause of [flexible, nonRefundable, noShow]) expect(policy).toContain(clause);
  for (const channel of channels) expect(policy).toContain(`- ${channel}`);
});
