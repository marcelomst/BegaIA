// Path: /lib/config/hotelCredentials.ts
export const credentialFields: Record<string, readonly string[]> = {
  whatsapp: ["twilioAccountSid", "twilioAuthToken", "apiKey"],
  email: ["password", "secretRef"],
  channelManager: ["username", "password"],
};

export type CredentialPresence = Record<string, Record<string, boolean>>;

export function isReplacement(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() &&
    !/(?:[*•●·]{3,}|^(?:x{4,}|true|false|configured|unchanged|masked|\[?redacted\]?|<redacted>|null|undefined)$)/i.test(value.trim());
}

export function credentialPresence(channels: Record<string, any>): CredentialPresence {
  return Object.fromEntries(Object.entries(credentialFields).map(([channel, fields]) => [
    channel, Object.fromEntries(fields.map(key => [key, isReplacement(channels[channel]?.[key])])),
  ]));
}
