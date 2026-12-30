// @vitest-environment jsdom
// Path: /test/frontend/hotelEventsPanel.save.spec.tsx
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HotelEventsPanel } from "@/components/admin/HotelEventsPanel";
import { POST } from "@/app/api/hotels/update/route";
import type { NextRequest } from "next/server";

const db = vi.hoisted(() => ({ findOne: vi.fn(), updateOne: vi.fn() }));
vi.unmock("@/lib/config/hotelConfig.server");
vi.mock("@/lib/astra/connection", () => ({ getAstraDB: () => ({ collection: () => db }) }));
vi.mock("@/lib/context/UserContext", () => ({ useCurrentUser: () => ({ user: actor, loading: false }) }));
vi.mock("@/lib/auth/getCurrentUser", () => ({ getCurrentUser: async () => actor }));
vi.mock("@/lib/config/hotelConfig.client", () => ({
  fetchHotelConfig: async () => ({ hotel: structuredClone(doc) }),
}));

const initial = [{ name: "Fair" }, { poiRefId: "P1" }];
let actor: { hotelId: string; roleLevel: number };
let doc: Record<string, any>;
const requests: any[] = [];
const save = () => fireEvent.click(screen.getByRole("button", { name: "Guardar eventos locales" }));
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const region = () => screen.getByPlaceholderText("maldonado_uy");
const name = () => screen.getAllByPlaceholderText("Nombre")[0];
async function mount() {
  render(<HotelEventsPanel />);
  await screen.findByDisplayValue("P1");
}

beforeEach(() => {
  vi.clearAllMocks();
  actor = { hotelId: "system", roleLevel: 0 };
  doc = { hotelId: actor.hotelId, eventsRegion: "old", touristEvents: structuredClone(initial) };
  requests.length = 0;
  db.findOne.mockImplementation(async () => structuredClone(doc));
  db.updateOne.mockImplementation(async (filter, update, options) => {
    expect(options.upsert).toBe(false);
    expect(filter.hotelId).toBe(doc.hotelId);
    for (const [key, check] of Object.entries<any>(filter)) {
      if (key === "hotelId") continue;
      if ("$exists" in check ? (key in doc) !== check.$exists :
        JSON.stringify(doc[key]) !== JSON.stringify(check.$eq)) return { matchedCount: 0 };
    }
    Object.assign(doc, update.$set);
    for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
    return { matchedCount: 1 };
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/enrich-events")) {
      doc.touristEvents = [{ name: "Enriched" }, { poiRefId: "P1" }];
      return Response.json({ savedCount: 2 });
    }
    expect(url).toBe("/api/hotels/update");
    const body = JSON.parse(String(init.body));
    requests.push(body);
    return POST(new Request("http://localhost" + url, init) as NextRequest);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("B3.1 HotelEventsPanel with real update handler", () => {
  it("does not post an untouched draft or a reverted edit", async () => {
    await mount();
    save();
    change(name(), "Other");
    change(name(), "Fair");
    save();
    expect(fetch).not.toHaveBeenCalled();
    expect(doc.touristEvents).toEqual(initial);
    expect(screen.queryByText(/guardados/)).toBeNull();
  });

  it("updates only the region, clears it with $unset and refreshes each precondition", async () => {
    await mount();
    change(region(), "new");
    save();
    await screen.findByText("Región actualizada.");
    expect(requests[0]).toEqual({ hotelId: "system", updates: { eventsRegion: "new" }, expected: { eventsRegion: "old" } });
    expect(doc.eventsRegion).toBe("new");
    expect(doc.touristEvents).toEqual(initial);
    save();
    expect(requests).toHaveLength(1);
    change(region(), "");
    save();
    await screen.findByText("Región actualizada.");
    expect(requests[1].updates).toEqual({ eventsRegion: null });
    expect(requests[1].expected).toEqual({ eventsRegion: "new" });
    expect(db.updateOne.mock.calls[1][1].$unset).toEqual({ eventsRegion: "" });
    expect(doc).not.toHaveProperty("eventsRegion");
    expect(doc.touristEvents).toEqual(initial);
    save();
    expect(requests).toHaveLength(2);
    change(region(), "restored");
    save();
    await screen.findByText("Región actualizada.");
    expect(doc.eventsRegion).toBe("restored");
  });

  it("clears the original region directly without touching either event", async () => {
    await mount();
    change(region(), "  ");
    save();
    await screen.findByText("Región actualizada.");
    expect(requests[0].expected).toEqual({ eventsRegion: "old" });
    expect(requests[0].updates).toEqual({ eventsRegion: null });
    expect(doc).not.toHaveProperty("eventsRegion");
    expect(doc.touristEvents).toEqual(initial);
  });

  it("keeps the unnamed POI, preserves an independent region edit and deletes only the selected row", async () => {
    await mount();
    doc.eventsRegion = "concurrent";
    change(name(), "Fair 2");
    save();
    await screen.findByText("Eventos locales guardados (2).");
    const edited = [{ name: "Fair 2" }, { poiRefId: "P1" }];
    expect(requests[0].expected).toEqual({ touristEvents: initial });
    expect(requests[0].updates).toEqual({ touristEvents: edited });
    expect(doc.touristEvents).toEqual(edited);
    expect(doc.eventsRegion).toBe("concurrent");
    save();
    expect(requests).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Eliminar" })[0]);
    save();
    await screen.findByText("Eventos locales guardados (1).");
    expect(requests[1].expected).toEqual({ touristEvents: edited });
    expect(doc.touristEvents).toEqual([{ poiRefId: "P1" }]);
    expect(doc.eventsRegion).toBe("concurrent");
  });

  it("never treats a cleared name as an explicit deletion", async () => {
    await mount();
    change(name(), "");
    save();
    await screen.findByText(/eliminá el evento explícitamente/);
    expect(fetch).not.toHaveBeenCalled();
    expect(doc.touristEvents).toEqual(initial);
  });

  it("rejects conflicting changes without partial updates or success messages", async () => {
    await mount();
    doc.touristEvents[0].name = "Concurrent";
    change(name(), "Local");
    change(region(), "new");
    save();
    await screen.findByText(/Recargá antes de guardar/);
    expect(doc.eventsRegion).toBe("old");
    expect(doc.touristEvents[0].name).toBe("Concurrent");
    expect(screen.queryByText(/guardados/)).toBeNull();
    expect(db.updateOne).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].expected).toEqual(requests[0].expected);
  });

  it("uses the refreshed draft after enrichment", async () => {
    actor = { hotelId: "A", roleLevel: 10 };
    doc.hotelId = "A";
    await mount();
    change(screen.getByPlaceholderText("Admin key"), "synthetic");
    fireEvent.click(screen.getByRole("button", { name: "Enriquecer eventos" }));
    await screen.findByDisplayValue("Enriched");
    save();
    expect(requests).toHaveLength(0);
    change(name(), "Edited");
    save();
    await screen.findByText("Eventos locales guardados (2).");
    expect(requests[0].expected).toEqual({ touristEvents: [{ name: "Enriched" }, { poiRefId: "P1" }] });
    expect(doc.touristEvents).toEqual([{ name: "Edited" }, { poiRefId: "P1" }]);
  });
});
