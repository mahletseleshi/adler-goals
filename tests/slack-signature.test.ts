import { verifySlack } from "../supabase/functions/_shared/slack.ts";

Deno.test(
  "Slack signatures bind the raw body and reject replay timestamps",
  async () => {
    const secret = "adler-test-only";
    const now = 1796313600000;
    const timestamp = String(now / 1000);
    const body = "payload=%7B%22test%22%3Atrue%7D";
    const encode = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encode.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signed = await crypto.subtle.sign(
      "HMAC",
      key,
      encode.encode(`v0:${timestamp}:${body}`),
    );
    const header =
      "v0=" +
      Array.from(new Uint8Array(signed), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    if (!(await verifySlack(body, timestamp, header, secret, now)))
      throw new Error("Valid request was rejected");
    if (await verifySlack(body + "x", timestamp, header, secret, now))
      throw new Error("Modified body was accepted");
    if (await verifySlack(body, timestamp, header, secret, now + 301000))
      throw new Error("Stale timestamp was accepted");
  },
);
