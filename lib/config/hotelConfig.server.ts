// Path: /root/begasist/lib/config/hotelConfig.server.ts

import type { ChannelMode, HotelConfig } from "@/types/channel";
import { adminMutation, ConfigConflict, hotelView, type AdminPatchOptions } from "./hotelConfigAccess";
import { getAstraDB } from "@/lib/astra/connection";

// Tipado laxo del documento crudo en Astra (puede traer _id, metadata, etc.)
type HotelConfigDoc = Record<string, any>;

// ✅ Colección tipada a documento laxo
export function getHotelConfigCollection() {
  return getAstraDB().collection<HotelConfigDoc>("hotel_config");
}

export type HotelChannelConfig = {
  mode: ChannelMode;
  enabled: boolean;
  [key: string]: any;
};

// --- utils: merge profundo y sanitización ---
function isPlainObject(v: any): v is Record<string, any> {
  return v && typeof v === "object" && !Array.isArray(v);
}

function deepMerge<T extends Record<string, any>>(base: T, updates: Partial<T>): T {
  const out: any = Array.isArray(base) ? [...base] : { ...base };
  for (const key of Object.keys(updates || {})) {
    const uVal: any = (updates as any)[key];
    const bVal: any = (base as any)[key];

    if (Array.isArray(uVal)) {
      out[key] = [...uVal];
    } else if (isPlainObject(uVal) && isPlainObject(bVal)) {
      out[key] = deepMerge(bVal, uVal);
    } else {
      out[key] = uVal;
    }
  }
  return out;
}

/**
 * Normaliza un documento crudo de Astra a un HotelConfig estricto.
 * Evita casts peligrosos (WithSim<FoundDoc<...>> → HotelConfig).
 */
function sanitizeHotelConfig(doc: HotelConfigDoc): HotelConfig {
  const rawNearby = typeof doc.nearbyPointsMode === "string" ? doc.nearbyPointsMode.toLowerCase() : undefined;
  const nearbyPointsMode =
    rawNearby === "allwais" ? "always" :
    rawNearby === "always" ? "always" :
    rawNearby === "auto" ? "auto" :
    rawNearby === "text" ? "text" :
    rawNearby === "carousel" ? "carousel" :
    undefined;

  const cfg: HotelConfig = {
    hotelId: String(doc.hotelId),
    hotelName: doc.hotelName ?? "Unnamed Hotel",
    defaultLanguage: doc.defaultLanguage ?? "es",
    timezone: doc.timezone ?? "UTC",
    channelConfigs: doc.channelConfigs ?? {},
    users: doc.users ?? [],
    lastUpdated: doc.lastUpdated ?? new Date().toISOString(),
    iso3to1: doc.iso3to1 ?? undefined,
    verification: doc.verification ?? undefined,
    retrievalSettings: doc.retrievalSettings ?? undefined,
    assistantBranding: doc.assistantBranding
      ? {
        displayName: typeof doc.assistantBranding.displayName === "string"
          ? doc.assistantBranding.displayName
          : undefined,
        roleLabel: typeof doc.assistantBranding.roleLabel === "string"
          ? doc.assistantBranding.roleLabel
          : undefined,
        acknowledgementLabel:
          doc.assistantBranding.acknowledgementLabel === "Encantado" ||
          doc.assistantBranding.acknowledgementLabel === "Encantada" ||
          doc.assistantBranding.acknowledgementLabel === "Un gusto"
            ? doc.assistantBranding.acknowledgementLabel
            : undefined,
        avatarVariant:
          doc.assistantBranding.avatarVariant === "female" ||
          doc.assistantBranding.avatarVariant === "male"
            ? doc.assistantBranding.avatarVariant
            : undefined,
      }
      : undefined,
    country: doc.country,
    city: doc.city,
    address: doc.address,
    postalCode: doc.postalCode,
    phone: doc.phone,
    reservations: doc.reservations ?? {},
    semanticPolicy: doc.semanticPolicy ?? undefined,
    // Campos extendidos
    amenities: doc.amenities ?? undefined,
    billing: doc.billing ?? undefined,
    contacts: doc.contacts ?? undefined,
    payments: doc.payments ?? undefined,
    policies: doc.policies ?? undefined,
    rooms: doc.rooms ?? undefined,
    schedules: doc.schedules ?? undefined,
    airports: doc.airports ?? undefined,
    transport: doc.transport ?? undefined,
    attractions: doc.attractions ?? undefined,
    touristEvents: doc.touristEvents ?? undefined,
    arrivalInfo: doc.arrivalInfo ?? undefined,
    transportInfo: doc.transportInfo ?? undefined,
    attractionsInfo: doc.attractionsInfo ?? undefined,
    hotelProfile: doc.hotelProfile ?? undefined,
    nearbyPointsMode,
    eventsRegion: doc.eventsRegion ?? undefined,
    globalEventsProvider: doc.globalEventsProvider ?? undefined,
    // Puedes agregar aquí otros campos que quieras exponer
  };
  return cfg;
}

// Obtiene la configuración de un hotel por su ID (sanitizada).
export async function getHotelConfig(hotelId: string): Promise<HotelConfig | null> {
  const collection = getHotelConfigCollection();
  const raw = await collection.findOne({ hotelId }); // <- tipo laxo

  if (!raw) return null;

  // Fallback iso3to1 si es system
  if (hotelId === "system" && !raw.iso3to1) {
    raw.iso3to1 = {
      spa: "es", eng: "en", fra: "fr", por: "pt", ita: "it",
      deu: "de", rus: "ru", nld: "nl",
    };
  }
  if (!raw.channelConfigs) raw.channelConfigs = {};
  if (!("reservations" in raw)) raw.reservations = {};

  return sanitizeHotelConfig(raw);
}

// Lista completa de hoteles (sanitizada).
export async function getAllHotelConfigs(): Promise<HotelConfig[]> {
  const collection = getHotelConfigCollection();
  const result = await collection.find({}).toArray(); // HotelConfigDoc[]

  return result
    .filter(doc => doc.hotelId)
    .map((doc) => sanitizeHotelConfig(doc));
}

// Actualiza la configuración de un hotel por su ID (merge profundo).
export async function updateHotelConfig(hotelId: string, updates: Partial<HotelConfig>, options?: AdminPatchOptions) {
  const collection = getHotelConfigCollection();
  const current = await collection.findOne({ hotelId }); // HotelConfigDoc | null

  if (options?.existingOnly && !current) throw new ConfigConflict();

  // Base actual normalizada (asegurando estructuras)
  const base: HotelConfigDoc = {
    ...(current || {}),
    channelConfigs: current?.channelConfigs || {},
    reservations: current?.reservations || {},
  };

  // Merge profundo (incluye reservations y channelConfigs.*.reservations)
  const mergedDeep = deepMerge(base, updates as Record<string, any>);
  mergedDeep.lastUpdated = new Date().toISOString();

  // ❌ remover _id antes de hacer $set para evitar conflictos
  if (mergedDeep._id) delete mergedDeep._id;

  if (options?.existingOnly && current) {
    const { filter, set, unset } = adminMutation(current, hotelView.parse(sanitizeHotelConfig(current)), updates, options);
    if (Object.keys(set).length || Object.keys(unset).length) {
      const result = await collection.updateOne(filter, {
        $set: { ...set, lastUpdated: mergedDeep.lastUpdated },
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      }, { upsert: false });
      if (result.matchedCount !== 1) throw new ConfigConflict();
    }
  } else {
    await collection.updateOne({ hotelId }, { $set: mergedDeep }, { upsert: true });
  }

  // Devolvemos tipado estricto
  return sanitizeHotelConfig(mergedDeep);
}

export async function deleteHotelConfig(hotelId: string) {
  const collection = getHotelConfigCollection();
  await collection.deleteOne({ hotelId });
}

export async function createHotelConfig(hotelConfig: HotelConfig) {
  const collection = getHotelConfigCollection();

  const doc: HotelConfigDoc = {
    ...hotelConfig,
    channelConfigs: hotelConfig.channelConfigs || {},
    reservations: (hotelConfig as any).reservations || {},
    lastUpdated: hotelConfig.lastUpdated || new Date().toISOString(),
  };

  if (doc._id) delete doc._id;

  await collection.insertOne(doc);
  return sanitizeHotelConfig(doc);
}
