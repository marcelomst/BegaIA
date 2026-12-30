// Path: /lib/config/hotelConfigAccess.ts
import { z } from "zod";
import { ALL_CHANNELS } from "@/types/channel.core";
import { canAccessAdminRoute, canAccessHotelSection, isRoleLevelZeroAllowed, isSuper, resolveAuthorizedStaffHotelId } from "@/lib/auth/roles";
import { credentialFields } from "./hotelCredentials";

export function configAccess(actor: { hotelId: string; roleLevel: number }, requested: unknown) {
  if (typeof requested !== "string" || !requested.trim() || typeof actor.hotelId !== "string" ||
      !Number.isInteger(actor.roleLevel) || !isRoleLevelZeroAllowed(actor.hotelId, actor.roleLevel)) return null;
  const hotelId = resolveAuthorizedStaffHotelId(actor, requested);
  if (!hotelId || !canAccessAdminRoute(actor.roleLevel, "/admin/channels")) return null;
  return { hotelId, canEdit: isSuper(actor.roleLevel) || canAccessHotelSection(actor.roleLevel) };
}

const str = z.string(), num = z.number(), bool = z.boolean(), strings = z.array(str);
const reservations = z.object({ forceCanonicalQuestion: bool }).partial();
const channel = z.object({ enabled: bool, mode: str, reservations }).partial();
const panel = { ...channel.shape, preferredCurationModel: str.optional() };
const channels = Object.fromEntries(ALL_CHANNELS.map(id => [id, channel.optional()]));
export const panelChannels = z.object({ ...channels, email: z.object(panel).optional() });

const email = z.object({
  ...panel, dirEmail: str, smtpHost: str, smtpPort: num, imapHost: str, imapPort: num,
  secure: bool, credentialsStrategy: z.enum(["ref", "inline"]),
}).partial();
const whatsapp = channel.extend({
  provider: z.enum(["twilio", "legacy"]), twilioWhatsAppNumber: str, twilioFrom: str, celNumber: str,
}).partial();
// A WSDL endpoint can itself contain authentication data. Never echo userinfo,
// fragments or arbitrary query values. Keep the conventional ?wsdl suffix.
const endpointUrl = str.refine(value => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
      !url.hash && (!url.search || /^\?wsdl$/i.test(url.search));
  } catch {
    return false;
  }
});
const channelManager = channel.extend({ endpointUrl: endpointUrl.optional().catch(undefined) });
const editChannels = z.object({
  ...channels, email: email.optional(), whatsapp: whatsapp.optional(), channelManager: channelManager.optional(),
});
const cancellation = z.object({ flexible: str, nonRefundable: str,
  channels: z.union([strings, str.transform(value => value ? [value] : [])]), noShow: str }).partial();
const location = z.object({ name: str, distanceKm: num, driveTime: str }).partial();
const event = z.object({
  poiRefId: str, name: str, notes: str, startsAt: str, endsAt: str, venue: str, sourceUrl: str,
  priority: num, hidden: bool, images: z.array(z.object({ url: str, alt: str }).partial()),
}).partial();
const scheduleKey = str.regex(/^[\p{L}\p{N}_ -]+$/u).refine(k => !(k in Object.prototype) &&
  !/password|token|secret|api[_ -]?key|hash|credential/i.test(k));

export const hotelView = z.object({
  hotelId: str, hotelName: str, country: str, city: str, address: str, postalCode: str,
  phone: str, defaultLanguage: str, timezone: str, nearbyPointsMode: str, attractionsInfo: str,
  assistantBranding: z.object({ displayName: str, roleLabel: str, acknowledgementLabel: str, avatarVariant: str }).partial().nullable(),
  hotelProfile: z.object({ shortDescription: str, style: str, starRating: num, propertyType: str, brand: str }).partial(),
  contacts: z.object({ email: str, whatsapp: str, phone: str, website: str, supportHours: str, supportEscalation: str }).partial(),
  schedules: z.object({ checkIn: str, checkOut: str, breakfast: str, quietHours: str }).partial(),
  amenities: z.object({
    tags: strings, schedules: z.record(scheduleKey, str), notes: str, hasParking: bool, parkingNotes: str,
    hasPool: bool, poolSchedule: str, hasGym: bool, gymSchedule: str, hasSpa: bool, spaSchedule: str, other: strings,
  }).partial(),
  payments: z.object({ methods: strings, notes: str, notesTags: strings, requiresCardForBooking: bool, currency: str, currencies: strings }).partial(),
  billing: z.object({ issuesInvoices: bool, invoiceNotes: str, invoiceNotesTags: strings }).partial(),
  policies: z.object({ generalTags: strings, cancellation: z.union([str, cancellation]) }).partial(),
  rooms: z.array(z.object({
    name: str, sizeM2: num, capacity: num, beds: str, description: str, highlights: strings,
    images: strings, icon: str, accessible: bool,
  }).partial()),
  airports: z.array(location.extend({ code: str.optional() })),
  transport: z.object({ hasPrivateTransfer: bool, transferNotes: str, taxiNotes: str, busNotes: str }).partial(),
  attractions: z.array(location.extend({ notes: str.optional(), photoName: str.optional() })),
  touristEvents: z.array(event), eventsRegion: str, reservations, channelConfigs: editChannels,
}).partial();

// Only the three credential-bearing cards accept replacement fields.
const writableChannels = Object.fromEntries(ALL_CHANNELS.map(id => {
  const view = id === "channelManager" ? channel.extend({ endpointUrl: endpointUrl.optional() })
    : id === "email" ? email : id === "whatsapp" ? whatsapp : channel;
  const replacements = Object.fromEntries((credentialFields[id] ?? []).map(key => [key, str.nullish()]));
  return [id, view.extend(replacements).strict().optional()];
}));
export class ConfigConflict extends Error {}

// Null explicitly clears these optional form fields. Missing keys are untouched.
const editableAmenities = hotelView.shape.amenities.unwrap().extend({
  schedules: z.record(scheduleKey, str.nullable()).optional(),
});
export const hotelPatch = hotelView.omit({ hotelId: true, attractions: true }).extend({
  eventsRegion: str.nullish(),
  amenities: editableAmenities.optional(),
  hotelProfile: hotelView.shape.hotelProfile.unwrap().extend({ starRating: num.nullish() }).optional(),
  channelConfigs: z.strictObject(writableChannels).optional(),
}).strict();

export const panelPatch = z.strictObject({
  channelConfigs: z.partialRecord(z.enum(ALL_CHANNELS), z.strictObject({
    reservations: z.strictObject({ forceCanonicalQuestion: bool }),
  })).refine(map => Object.keys(map).length === 1),
});

export type AdminPatchOptions = {
  existingOnly: true;
  expected?: Record<string, any>;
  emailGuard?: Record<string, string | undefined>;
};

type Fields = Record<string, any>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Rows have no mandatory persistent ID. Keep unprojected metadata only when
// the same row is identifiable. Never transfer it to a different row by position.
function preserveRows(path: string, raw: any[], visible: any[], next: any[]) {
  const identity = path === "airports" ? "code" : path === "touristEvents" ? "poiRefId" : "name";
  const result = [...next];
  for (const [i, row] of raw.entries()) {
    if (!row || typeof row !== "object") continue;
    const hidden = Object.keys(row).filter(key => !Object.hasOwn(visible[i], key));
    const nestedHidden = row.images?.some?.((image: any) =>
      image && typeof image === "object" && Object.keys(image).some(key => !["url", "alt"].includes(key)));
    if (!hidden.length && !nestedHidden) continue;
    const id = row[identity];
    const matches = (item: Fields) => item[identity] === id;
    if (!id || raw.filter(matches).length !== 1 || next.filter(matches).length !== 1) throw new ConfigConflict();
    const j = next.findIndex(matches);
    if (nestedHidden && !same(visible[i].images, next[j].images)) throw new ConfigConflict();
    result[j] = { ...Object.fromEntries(hidden.map(key => [key, row[key]])), ...next[j] };
    if (nestedHidden) result[j].images = row.images;
  }
  return result;
}

// Projected expectations detect stale forms. The database filter independently
// guards the raw values read on the server, including unprojected array fields.
export function adminMutation(raw: Fields, view: Fields, patch: Fields, options: AdminPatchOptions) {
  const filter: Fields = { hotelId: raw.hotelId };
  const set: Fields = {};
  const unset: Record<string, ""> = {};
  const guard = (path: string, value: unknown) => {
    filter[path] = value === undefined ? { $exists: false } : { $eq: value };
  };
  function visit(path: string, value: any, stored: any, visible: any, expected: any) {
    if (value && typeof value === "object" && !Array.isArray(value) &&
        (stored == null || typeof stored === "object") && path !== "assistantBranding") {
      for (const [key, child] of Object.entries(value)) {
        visit(path + "." + key, child, stored?.[key], visible?.[key], expected?.[key]);
      }
      return;
    }
    if (Array.isArray(value) && !options.expected) throw new ConfigConflict();
    if (options.expected && !same(expected, visible) &&
        !(path === "touristEvents" && visible === undefined && same(expected, []))) throw new ConfigConflict();
    guard(path, stored);
    if (value === null && path !== "assistantBranding") {
      unset[path] = "";
    } else if (Array.isArray(value) && Array.isArray(stored)) {
      set[path] = preserveRows(path, stored, visible, value);
    } else if (path === "assistantBranding" && stored) {
      const extra = Object.fromEntries(Object.entries(stored).filter(([key]) =>
        !["displayName", "roleLabel", "avatarVariant", "acknowledgementLabel"].includes(key)));
      set[path] = Object.keys(extra).length ? { ...extra, ...value } : value;
    } else {
      set[path] = value;
    }
  }
  for (const [key, value] of Object.entries(patch)) {
    visit(key, value, raw[key], view[key], options.expected?.[key]);
  }
  // Bind the actual validation snapshot, never a later read or a client value.
  for (const [key, value] of Object.entries(options.emailGuard ?? {})) {
    guard("channelConfigs.email." + key, value);
  }
  return { filter, set, unset };
}
