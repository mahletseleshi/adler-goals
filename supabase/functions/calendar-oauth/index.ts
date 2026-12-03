import { createClient } from "npm:@supabase/supabase-js@2";
import { appUrl, call, env } from "../_shared/client.ts";
import { callback, encrypt, exchange, hash, scope } from "../_shared/google.ts";

Deno.serve(async (request) => {
  const headers = {
    "Access-Control-Allow-Origin": appUrl,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization,apikey,content-type,x-client-info",
  };
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  if (request.method === "POST") {
    const auth = request.headers.get("authorization");
    if (!auth?.startsWith("Bearer ") || !env("GOOGLE_CLIENT_ID"))
      return Response.json(
        { error: "Calendar is unavailable" },
        { status: 403, headers },
      );
    const user = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const state = crypto.randomUUID() + crypto.randomUUID();
    const { error } = await user.rpc("begin_calendar_oauth", {
      state_hash: await hash(state),
    });
    if (error)
      return Response.json(
        { error: "Could not start Calendar connection" },
        { status: 403, headers },
      );
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      redirect_uri: callback,
      response_type: "code",
      scope,
      access_type: "offline",
      prompt: "consent",
      state,
    }).toString();
    return Response.json({ url: url.href }, { headers });
  }
  if (request.method !== "GET")
    return new Response("Method not allowed", { status: 405 });
  try {
    const url = new URL(request.url);
    const state = url.searchParams.get("state"),
      code = url.searchParams.get("code");
    if (!state || !code) throw new Error("Missing authorization response");
    const member = await call<string | null>("redeem_calendar_oauth", {
      state_hash: await hash(state),
    });
    if (!member) throw new Error("Invalid authorization state");
    const token = await exchange({
      grant_type: "authorization_code",
      redirect_uri: callback,
      code,
    });
    if (!token.refresh_token || !String(token.scope).split(" ").includes(scope))
      throw new Error("Calendar permission is missing");
    await call("save_calendar_token", {
      person: member,
      encrypted: await encrypt(token.refresh_token),
      granted_scope: scope,
    });
    return Response.redirect(appUrl + "/settings/?calendar=connected", 303);
  } catch {
    return Response.redirect(appUrl + "/settings/?calendar=error", 303);
  }
});
