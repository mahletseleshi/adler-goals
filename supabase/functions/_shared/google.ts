import { env } from "./client.ts";

const encode = new TextEncoder();
const decode = new TextDecoder();
export const scope =
  "https://www.googleapis.com/auth/calendar.events.owned.readonly";
export const callback = env("SUPABASE_URL") + "/functions/v1/calendar-oauth";
const bytes = (b64: string) =>
  Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const base64 = (array: Uint8Array) => btoa(String.fromCharCode(...array));
async function key() {
  const material = bytes(env("ADLER_CALENDAR_KEY"));
  if (material.length !== 32)
    throw new Error("Calendar encryption requires a 32-byte key");
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
export async function hash(value: string) {
  const result = await crypto.subtle.digest("SHA-256", encode.encode(value));
  return Array.from(new Uint8Array(result), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function encrypt(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await key(),
      encode.encode(value),
    ),
  );
  const result = new Uint8Array(iv.length + ciphertext.length);
  result.set(iv);
  result.set(ciphertext, iv.length);
  return base64(result);
}
export async function decrypt(value: string) {
  const raw = bytes(value);
  return decode.decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: raw.slice(0, 12) },
      await key(),
      raw.slice(12),
    ),
  );
}
export async function exchange(params: Record<string, string>) {
  const body = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    client_secret: env("GOOGLE_CLIENT_SECRET"),
    ...params,
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(7500),
  });
  if (!response.ok) throw new Error("Google authorization failed");
  return response.json();
}
