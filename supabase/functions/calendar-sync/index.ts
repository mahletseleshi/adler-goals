import { call, env } from "../_shared/client.ts";
import { decrypt, exchange } from "../_shared/google.ts";

Deno.serve(async (request) => {
  const key = env("ADLER_DISPATCH_TOKEN");
  if (
    request.method !== "POST" ||
    !key ||
    request.headers.get("authorization") !== "Bearer " + key
  )
    return new Response("Unauthorized", { status: 401 });
  const members =
    await call<{ member_id: string; encrypted: string }[]>("due_calendars");
  let synced = 0;
  for (const member of members) {
    try {
      const token = await exchange({
        grant_type: "refresh_token",
        refresh_token: await decrypt(member.encrypted),
      });
      const from_at = new Date(Date.now() - 86400000).toISOString(),
        until_at = new Date(Date.now() + 45 * 86400000).toISOString();
      const query = new URLSearchParams({
        eventTypes: "outOfOffice",
        singleEvents: "true",
        timeMin: from_at,
        timeMax: until_at,
        maxResults: "250",
        fields:
          "nextPageToken,items(id,eventType,start(dateTime),end(dateTime))",
      });
      const events = [];
      for (let page = 0; page < 10; page++) {
        const res = await fetch(
          "https://www.googleapis.com/calendar/v3/calendars/primary/events?" +
            query,
          {
            headers: { authorization: "Bearer " + token.access_token },
            signal: AbortSignal.timeout(7500),
          },
        );
        if (!res.ok) throw new Error("Calendar query failed");
        const data = await res.json();
        for (const event of data.items || []) {
          if (
            event.eventType === "outOfOffice" &&
            event.start?.dateTime &&
            event.end?.dateTime
          )
            events.push({
              external_id: event.id,
              starts_at: event.start.dateTime,
              ends_at: event.end.dateTime,
            });
        }
        if (!data.nextPageToken) break;
        if (page === 9) throw new Error("Calendar page limit reached");
        query.set("pageToken", data.nextPageToken);
      }
      await call("replace_calendar_periods", {
        person: member.member_id,
        from_at,
        until_at,
        events,
      });
      synced++;
    } catch {
      console.error("Calendar synchronization failed for an account");
    }
  }
  return Response.json({ synced, failed: members.length - synced });
});
