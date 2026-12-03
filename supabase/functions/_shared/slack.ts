const env = (key: string) => Deno.env.get(key) || "";

export async function verifySlack(
  raw: string,
  timestamp: string,
  signature: string,
  secret = env("SLACK_SIGNING_SECRET"),
  now = Date.now(),
) {
  if (
    !secret ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300 ||
    !/^v0=[a-f0-9]{64}$/.test(signature)
  )
    return false;
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encode.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(signature.slice(3).match(/../g)!, (value) =>
    parseInt(value, 16),
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    bytes,
    encode.encode(`v0:${timestamp}:${raw}`),
  );
}

export class DeliveryError extends Error {
  constructor(
    message: string,
    public readonly retryAfter = 0,
    public readonly uncertain = false,
  ) {
    super(message);
  }
}

export async function slack(method: string, body: Record<string, unknown>) {
  if (!env("SLACK_BOT_TOKEN"))
    throw new DeliveryError("Slack bot is not configured");
  let response: Response;
  try {
    response = await fetch("https://slack.com/api/" + method, {
      method: "POST",
      headers: {
        authorization: "Bearer " + env("SLACK_BOT_TOKEN"),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6500),
    });
  } catch {
    throw new DeliveryError(
      "Slack network error",
      0,
      method === "chat.postMessage",
    );
  }
  if (response.status === 429)
    throw new DeliveryError(
      "Slack rate limit",
      Math.max(1, Number(response.headers.get("retry-after")) || 60),
    );
  if (!response.ok)
    throw new DeliveryError(
      "Slack HTTP " + response.status,
      0,
      response.status >= 500 && method === "chat.postMessage",
    );
  const data = await response.json();
  if (!data.ok)
    throw new DeliveryError(String(data.error || "Slack API error"));
  return data;
}
