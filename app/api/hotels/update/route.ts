// /app/api/hotels/update/route.ts
/**
 * Endpoint para modificar datos de un hotel existente.
 * Solo permite cambiar campos no críticos.
 * Restricción: no se puede cambiar hotelId ni el nombre del hotel system.
 */
import { NextRequest, NextResponse } from "next/server";
import { getHotelConfig, updateHotelConfig } from "@/lib/config/hotelConfig.server";
import { normalizeAssistantBrandingInput } from "@/lib/config/assistantBranding";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { ConfigConflict, configAccess, hotelPatch, hotelView, panelPatch } from "@/lib/config/hotelConfigAccess";
import { credentialFields, isReplacement } from "@/lib/config/hotelCredentials";
import type { ChannelId } from "@/types/channel";

function normalizeText(v: string) {
  return String(v || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function airportCodeWarnings(airports: Array<{ code?: string; name?: string }> | undefined): string[] {
  if (!Array.isArray(airports)) return [];
  const out: string[] = [];
  for (const a of airports) {
    const code = String(a?.code || "").trim().toUpperCase();
    const name = normalizeText(String(a?.name || ""));
    if (!code || !name) continue;
    if (/laguna del sauce|punta del este/.test(name) && code !== "PDP") {
      out.push("airport_code_mismatch:PDP");
    }
    if (/carrasco/.test(name) && code !== "MVD") {
      out.push("airport_code_mismatch:MVD");
    }
    if (/jaguel|jaguel/.test(name) && code !== "MDO") {
      out.push("airport_code_mismatch:MDO");
    }
  }
  return out;
}

export async function POST(req: NextRequest) {
  const invalid = () => NextResponse.json({ error: "Invalid configuration" }, { status: 400 });
  const denied = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const actor = await getCurrentUser();
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = await req.json().catch(() => null);
    if (!body?.updates || typeof body.hotelId !== "string" || !body.hotelId.trim()) return invalid();
    const access = configAccess(actor, body.hotelId);
    if (!access) return denied();
    const { hotelId, canEdit } = access;
    const parsed = (canEdit ? hotelPatch : panelPatch).safeParse(body.updates);
    if (!parsed.success) return canEdit ? invalid() : denied();
    const updates = parsed.data as Record<string, any>;
    if (hotelId === "system" && "hotelName" in updates) return invalid();
    if ("assistantBranding" in updates) {
      const branding = normalizeAssistantBrandingInput(updates.assistantBranding);
      if (branding.error) return NextResponse.json({ error: branding.error }, { status: 400 });
      updates.assistantBranding = branding.value ?? null;
    }

    const original = await getHotelConfig(hotelId);
    if (original?.hotelId !== hotelId) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const channels = updates.channelConfigs;
    if (!canEdit) {
      const [id] = Object.keys(channels) as ChannelId[];
      if (!original.channelConfigs?.[id]) return denied();
    }
    for (const [id, fields] of Object.entries(credentialFields)) {
      const patch = channels?.[id];
      if (!patch) continue;
      for (const key of fields) {
        if (!isReplacement(patch[key])) delete patch[key];
      }
    }

    const email = channels?.email;
    // Reference provisioning requires independently verified ownership. Never probe the environment.
    if (email?.secretRef) return invalid();
    const current = original.channelConfigs?.email;
    const changesEmailAuth = !!(email?.password || email?.credentialsStrategy);
    if (changesEmailAuth) {
      if (current?.secretRef || current?.credentialsStrategy === "ref" ||
          email.credentialsStrategy === "ref" || !(email.password || current?.password)) return invalid();
    }
    if (channels) {
      for (const id of Object.keys(channels)) {
        if (!Object.keys(channels[id]).length) delete channels[id];
      }
      if (!Object.keys(channels).length) delete updates.channelConfigs;
    }
    if (!Object.keys(updates).length) return NextResponse.json({ ok: true, warnings: [] });
    const warnings = airportCodeWarnings(updates.airports);
    const expected = body.expected === undefined ? undefined : hotelView.safeParse(body.expected);
    if (expected && !expected.success) return invalid();
    await updateHotelConfig(hotelId, updates, {
      existingOnly: true,
      expected: expected?.data,
      emailGuard: changesEmailAuth ? {
        credentialsStrategy: current?.credentialsStrategy, secretRef: current?.secretRef, password: current?.password,
      } : undefined,
    });
    return NextResponse.json({ ok: true, warnings });
  } catch (error) {
    if (error instanceof ConfigConflict) {
      return NextResponse.json({ error: "Configuración modificada. Recargá antes de guardar." }, { status: 409 });
    }
    return NextResponse.json({ error: "Configuration update failed" }, { status: 500 });
  }
}
