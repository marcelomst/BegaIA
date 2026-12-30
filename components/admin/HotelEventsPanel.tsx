"use client";

import React, { useEffect, useState } from "react";
import { fetchHotelConfig } from "@/lib/config/hotelConfig.client";
import { useCurrentUser } from "@/lib/context/UserContext";

type TouristEvent = {
  poiRefId?: string;
  name?: string;
  notes?: string;
  startsAt?: string;
  endsAt?: string;
  venue?: string;
  sourceUrl?: string;
  priority?: number;
  hidden?: boolean;
  images?: Array<{ url?: string; alt?: string }>;
};

export function HotelEventsPanel() {
  const { user, loading: userLoading } = useCurrentUser();
  const hotelId = user?.hotelId || "";
  const isSystemHotel = hotelId === "system";

  const [eventsBusy, setEventsBusy] = useState(false);
  const [eventsMsg, setEventsMsg] = useState<string | null>(null);
  const [eventsStats, setEventsStats] = useState<any>(null);
  const [eventsPreview, setEventsPreview] = useState<TouristEvent[] | null>(null);
  const [eventsDraft, setEventsDraft] = useState<TouristEvent[]>([]);
  const [originalRegion, setOriginalRegion] = useState<string>();
  const [eventsRegion, setEventsRegion] = useState("");
  const [adminKey, setAdminKey] = useState("");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("bg_admin_key");
      if (saved) setAdminKey(saved);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("bg_admin_key", adminKey);
    } catch {}
  }, [adminKey]);

  function loadSnapshot(hotel: { touristEvents?: TouristEvent[]; eventsRegion?: string }) {
    const list = Array.isArray(hotel.touristEvents) ? hotel.touristEvents : [];
    setEventsPreview(list);
    setEventsDraft(list);
    setOriginalRegion(hotel.eventsRegion);
    setEventsRegion(hotel.eventsRegion ?? "");
  }

  useEffect(() => {
    let active = true;
    setEventsMsg(null);
    setEventsPreview(null);
    setEventsDraft([]);
    setEventsRegion("");
    setOriginalRegion(undefined);
    if (!hotelId) return;
    fetchHotelConfig(hotelId)
      .then(({ hotel }) => { if (active) loadSnapshot(hotel); })
      .catch(() => { if (active) setEventsMsg("Error cargando eventos locales."); });
    return () => { active = false; };
  }, [hotelId]);

  if (userLoading) {
    return <div className="text-sm text-muted-foreground">Cargando sesión...</div>;
  }

  if (!user) {
    return <div className="text-sm text-muted-foreground">Sin sesión</div>;
  }

  const runEnrich = async (regenerate: boolean) => {
    setEventsBusy(true);
    setEventsMsg(null);
    setEventsStats(null);
    try {
      if (isSystemHotel) {
        setEventsMsg("System opera POI global. Este flujo aplica solo a hoteles no-system.");
        return;
      }
      if (!adminKey) {
        setEventsMsg("Admin key requerida para continuar.");
        return;
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      headers["x-admin-key"] = adminKey;
      headers["x-hotel-id"] = hotelId;
      const res = await fetch("/api/admin/hotel-config/enrich-events", {
        method: "POST",
        headers,
        body: JSON.stringify({ hotelId, maxItems: 12, maxImagesPerItem: 3, force: regenerate, regenerate }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error enriqueciendo eventos");
      setEventsStats(json);
      const mode = String(json?.mode || (regenerate ? "regenerate" : "enrich"));
      const source = String(json?.source || "unknown");
      const poiCount = Number(json?.poiCount || 0);
      const savedCount = Number(json?.savedCount || json?.count || 0);
      if (mode === "regenerate") {
        setEventsMsg(`Eventos regenerados: guardados=${savedCount}, fuente=${source}, poi=${poiCount}.`);
      } else {
        setEventsMsg(`Eventos enriquecidos: guardados=${savedCount}, fuente=${source}.`);
      }
      const refreshed = await fetchHotelConfig(hotelId);
      loadSnapshot(refreshed.hotel);
    } catch (e: any) {
      setEventsMsg(e?.message || "Error enriqueciendo eventos");
    } finally {
      setEventsBusy(false);
    }
  };

  const updateDraftField = (idx: number, field: keyof TouristEvent, value: string) => {
    setEventsDraft((prev) =>
      prev.map((ev, i) => {
        if (i !== idx) return ev;
        const next = { ...ev };
        if (!value) delete next[field];
        else if (field === "priority") next.priority = Number(value);
        else Object.assign(next, { [field]: value });
        return next;
      })
    );
  };
  const updateDraftBoolean = (idx: number, field: keyof TouristEvent, value: boolean) => {
    setEventsDraft((prev) =>
      prev.map((ev, i) => (i === idx ? { ...ev, [field]: value } : ev))
    );
  };

  const addDraftEvent = () => {
    setEventsDraft((prev) => [
      ...prev,
      { name: "", notes: "", startsAt: "", endsAt: "", venue: "", sourceUrl: "", images: [] },
    ]);
  };

  const removeDraftEvent = (idx: number) => {
    setEventsDraft((prev) => prev.filter((_, i) => i !== idx));
  };

  const saveDraftEvents = async () => {
    if (!hotelId || !eventsPreview || eventsBusy) return;
    setEventsMsg(null);
    const region = eventsRegion.trim();
    const regionChanged = isSystemHotel && region !== (originalRegion ?? "").trim();
    const updates: { touristEvents?: TouristEvent[]; eventsRegion?: string | null } = {};
    const expected: { touristEvents?: TouristEvent[]; eventsRegion?: string } = {};
    if (regionChanged) {
      updates.eventsRegion = region || null;
      expected.eventsRegion = originalRegion;
    }
    if (JSON.stringify(eventsDraft) !== JSON.stringify(eventsPreview)) {
      if (eventsDraft.some(ev => !ev.name?.trim() && !ev.poiRefId?.trim())) {
        setEventsMsg("Completá el nombre o la referencia POI, o eliminá el evento explícitamente.");
        return;
      }
      updates.touristEvents = eventsDraft;
      expected.touristEvents = eventsPreview;
    }
    if (!Object.keys(updates).length) return;
    setEventsBusy(true);
    setEventsStats(null);
    try {
      const res = await fetch("/api/hotels/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hotelId, expected, updates }),
      });
      const json = await res.json();
      if (!res.ok || json.ok !== true) throw new Error(json.error || "Error guardando eventos locales");
      if (regionChanged) {
        setOriginalRegion(region || undefined);
        setEventsRegion(region);
      }
      if (updates.touristEvents) setEventsPreview(updates.touristEvents);
      setEventsMsg(regionChanged && !updates.touristEvents
        ? "Región actualizada." : `Eventos locales guardados (${eventsDraft.length}).`);
    } catch (e: any) {
      setEventsMsg(e?.message || "Error guardando eventos locales");
    } finally {
      setEventsBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {isSystemHotel
          ? "System opera POI global. Los eventos del hotel aplican a hoteles no-system."
          : "Eventos locales del hotel (`hotel_config.touristEvents`): ABM manual para cualquier hotel."}
      </div>
      {isSystemHotel && (
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground">eventsRegion</label>
          <input
            className="border px-2 py-1 rounded text-xs"
            placeholder="maldonado_uy"
            value={eventsRegion}
            onChange={(e) => setEventsRegion(e.target.value)}
          />
        </div>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="border px-3 py-1 rounded text-xs bg-white"
          disabled={eventsBusy}
          onClick={addDraftEvent}
        >
          {isSystemHotel ? "Agregar evento global (system)" : "Agregar evento del hotel"}
        </button>
        <button
          type="button"
          className="border px-3 py-1 rounded text-xs bg-white"
          disabled={eventsBusy || !eventsPreview}
          onClick={saveDraftEvents}
        >
          {eventsBusy ? "Guardando…" : "Guardar eventos locales"}
        </button>
      </div>
      {eventsDraft.length > 0 ? (
        <div className="space-y-2 border rounded p-3">
          <div className="text-xs font-medium">
            {isSystemHotel ? "ABM eventos globales (system)" : "ABM eventos del hotel"}
          </div>
          {eventsDraft.map((ev, idx) => (
            <div key={idx} className="grid gap-2 border rounded p-2 md:grid-cols-6">
              <input
                className="border rounded px-2 py-1 text-xs md:col-span-2"
                placeholder="Nombre"
                value={ev.name || ""}
                onChange={(e) => updateDraftField(idx, "name", e.target.value)}
              />
              <input
                className="border rounded px-2 py-1 text-xs"
                placeholder="POI Ref ID (_id)"
                value={ev.poiRefId || ""}
                onChange={(e) => updateDraftField(idx, "poiRefId", e.target.value)}
              />
              <input
                className="border rounded px-2 py-1 text-xs"
                type="number"
                placeholder="Prioridad"
                value={ev.priority ?? ""}
                onChange={(e) => updateDraftField(idx, "priority", e.target.value)}
              />
              <input
                className="border rounded px-2 py-1 text-xs"
                placeholder="Inicio (YYYY-MM-DD)"
                value={ev.startsAt || ""}
                onChange={(e) => updateDraftField(idx, "startsAt", e.target.value)}
              />
              <input
                className="border rounded px-2 py-1 text-xs"
                placeholder="Fin (YYYY-MM-DD)"
                value={ev.endsAt || ""}
                onChange={(e) => updateDraftField(idx, "endsAt", e.target.value)}
              />
              <input
                className="border rounded px-2 py-1 text-xs"
                placeholder="Venue"
                value={ev.venue || ""}
                onChange={(e) => updateDraftField(idx, "venue", e.target.value)}
              />
              <button
                type="button"
                className="border rounded px-2 py-1 text-xs"
                onClick={() => removeDraftEvent(idx)}
                disabled={eventsBusy}
              >
                Eliminar
              </button>
              <label className="text-xs flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={Boolean(ev.hidden)}
                  onChange={(e) => updateDraftBoolean(idx, "hidden", e.target.checked)}
                />
                Oculto
              </label>
              <input
                className="border rounded px-2 py-1 text-xs md:col-span-2"
                placeholder="Source URL"
                value={ev.sourceUrl || ""}
                onChange={(e) => updateDraftField(idx, "sourceUrl", e.target.value)}
              />
              <input
                className="border rounded px-2 py-1 text-xs md:col-span-4"
                placeholder="Notas"
                value={ev.notes || ""}
                onChange={(e) => updateDraftField(idx, "notes", e.target.value)}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">Sin eventos locales en borrador.</div>
      )}
      <div className="flex items-center gap-3">
        <input
          className="border px-2 py-1 rounded text-xs"
          placeholder="Admin key"
          value={adminKey}
          onChange={(e) => setAdminKey(e.target.value)}
        />
        <button
          type="button"
          className="border px-3 py-1 rounded text-xs bg-white"
          disabled={eventsBusy || isSystemHotel}
          onClick={() => runEnrich(false)}
        >
          {eventsBusy ? "Enriqueciendo…" : "Enriquecer eventos"}
        </button>
        {isSystemHotel && <span className="text-xs text-muted-foreground">Solo hoteles no-system</span>}
        {eventsMsg && <span className="text-xs">{eventsMsg}</span>}
        {eventsStats?.stats && (
          <span className="text-xs text-gray-600">
            Enrich: {eventsStats.stats.enrichedImages ?? 0} img, {eventsStats.stats.enrichedNotes ?? 0} notes, {eventsStats.stats.skippedImages ?? 0} skip
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="border px-3 py-1 rounded text-xs bg-white"
          disabled={eventsBusy || isSystemHotel}
          onClick={() => runEnrich(true)}
        >
          {eventsBusy ? "Regenerando…" : "Regenerar eventos (limpia y crea)"}
        </button>
        {isSystemHotel && <span className="text-xs text-muted-foreground">Solo hoteles no-system</span>}
      </div>
      {eventsPreview && eventsPreview.length > 0 ? (
        <div className="mt-2 border rounded bg-white/70 dark:bg-zinc-900/40 p-2">
          <div className="text-xs font-medium mb-1">Vista previa (eventos)</div>
          <ul className="text-xs list-disc list-inside space-y-1">
            {eventsPreview.map((ev, i) => {
              const name = ev.name || "Evento";
              const notes = ev.notes ? ` — ${ev.notes}` : "";
              const when = ev.startsAt ? ` — ${ev.startsAt}${ev.endsAt ? ` → ${ev.endsAt}` : ""}` : "";
              const where = ev.venue ? ` — ${ev.venue}` : "";
              const source = ev.sourceUrl ? ` — ${ev.sourceUrl}` : "";
              return (
                <li key={i}>
                  <span className="font-medium">{name}</span>
                  {when}{where}{notes}{source}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">Sin eventos cargados.</div>
      )}
    </div>
  );
}
