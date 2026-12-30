// Path: /root/begasist/app/api/config/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getHotelConfig } from "@/lib/config/hotelConfig.server";

import { getCurrentUser } from "@/lib/auth/getCurrentUser";
import { configAccess, hotelView, panelChannels } from "@/lib/config/hotelConfigAccess";
import { credentialPresence } from "@/lib/config/hotelCredentials";

export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const actor = await getCurrentUser();
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
    const ids = req.nextUrl.searchParams.getAll("hotelId");
    if (ids.length !== 1 || !ids[0].trim()) return NextResponse.json({ error: "Invalid hotelId" }, { status: 400, headers });
    const access = configAccess(actor, ids[0]);
    if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
    const config = await getHotelConfig(access.hotelId);
    if (config?.hotelId !== access.hotelId) return NextResponse.json({ error: "Not found" }, { status: 404, headers });
    const channels = config.channelConfigs ?? {};
    if (!access.canEdit) {
      return NextResponse.json({ hotel: { channelConfigs: panelChannels.parse(channels) } }, { headers });
    }
    return NextResponse.json({
      hotel: hotelView.parse(config),
      credentialPresence: credentialPresence(channels),
    }, { headers });
  } catch {
    return NextResponse.json({ error: "Configuration unavailable" }, { status: 500, headers });
  }
}
