import { appUrl, backend, call, env } from "../_shared/client.ts";
import { DeliveryError, slack } from "../_shared/slack.ts";

type Recipient = {
  email: string;
  slack_user_id: string | null;
  display_name: string;
};
type Message = {
  id: number;
  org_id: string;
  recipient: string;
  channel: string;
  kind: string;
  attempts: number;
  payload: {
    log_id?: string;
    member?: string;
    objectives?: string;
    improvement?: string;
    tasks?: { body: string; result?: string; note?: string }[];
    request_id?: string;
    goal_id?: string;
    excerpt?: string;
    state?: string;
    kind?: string;
    deadline?: string;
    timezone?: string;
    period?: string;
  };
};
const reminder: Record<string, string> = {
  plan: "Submit your weekly plan",
  status: "Submit your weekly status",
  final: "Mark your week final",
  log_start: "Start your daily log",
  log_end: "End your open work log",
};
const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

async function email(row: Message, target: Recipient, text: string) {
  if (!env("RESEND_API_KEY") || !env("ADLER_EMAIL_FROM"))
    throw new DeliveryError("Email sender is not configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: "Bearer " + env("RESEND_API_KEY"),
      "content-type": "application/json",
      "Idempotency-Key": "adler-" + row.id,
    },
    body: JSON.stringify({
      from: env("ADLER_EMAIL_FROM"),
      to: [target.email],
      subject: "Adler Goals",
      text,
    }),
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok)
    throw new DeliveryError(
      "Email HTTP " + response.status,
      response.status === 429 ? 60 : 0,
    );
  return (await response.json()).id as string;
}

async function deliver(row: Message) {
  const p = row.payload;
  let target: Recipient | undefined;
  let channel = "";
  let text = "Adler Goals";
  let blocks: unknown[] | undefined;
  if (row.kind === "start_work" || row.kind === "end_work") {
    channel = env("SLACK_LOG_CHANNEL");
    if (!channel)
      throw new DeliveryError("Slack log channel is not configured");
    text = [
      p.member +
        " " +
        (row.kind === "start_work" ? "started work" : "ended work"),
      p.objectives,
      ...(p.tasks || []).map(
        (t) =>
          "• " +
          t.body +
          (t.result ? " · " + t.result : "") +
          (t.note ? " · " + t.note : ""),
      ),
      p.improvement,
      appUrl + "/logs/",
    ]
      .filter(Boolean)
      .join("\n");
  } else if (row.kind === "change_request") {
    const { data: r, error } = await backend
      .from("change_requests")
      .select("kind,reason,state,proposed,goal_id,requester_id")
      .eq("id", p.request_id!)
      .single();
    if (error) throw new Error(error.message);
    if (r.state !== "pending") return { state: "cancelled" };
    const [requester] = await call<Recipient[]>("delivery_member", {
      o: row.org_id,
      person: r.requester_id,
    });
    const { data: g } = r.goal_id
      ? await backend
          .from("goals")
          .select("title,details,priority,project,due_date,effort_hours")
          .eq("id", r.goal_id)
          .single()
      : { data: null };
    const diff = Object.entries(r.proposed || {}).map(
      ([k, v]) =>
        k.replaceAll("_", " ") +
        ": " +
        String(g?.[k as keyof typeof g] ?? "—") +
        " → " +
        String(v ?? "—"),
    );
    [target] = await call<Recipient[]>("delivery_approver", {
      request_uuid: p.request_id,
    });
    text = [
      (requester?.display_name || "A member") +
        " asked to " +
        r.kind +
        " a goal",
      r.reason,
      ...diff,
      appUrl + "/approvals/",
    ].join("\n");
    blocks = [
      {
        type: "section",
        text: { type: "plain_text", text: text.slice(0, 2800) },
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "Approve" },
            style: "primary",
            action_id: "approve_change",
            value: p.request_id,
          },
          {
            type: "button",
            text: { type: "plain_text", text: "Reject" },
            action_id: "reject_change",
            value: p.request_id,
          },
          {
            type: "button",
            text: { type: "plain_text", text: "View in Adler Goals" },
            url: appUrl + "/approvals/",
          },
        ],
      },
    ];
    channel = env("SLACK_APPROVAL_CHANNEL");
  } else {
    [target] = await call<Recipient[]>("delivery_member", {
      o: row.org_id,
      person: row.recipient,
    });
    if (!target) return { state: "cancelled" };
    if (row.kind === "reminder") {
      const needed = await call<boolean>("reminder_still_needed", {
        person: row.recipient,
        rule: p.kind,
        period: p.period,
      });
      if (!needed) return { state: "cancelled" };

      text = reminder[p.kind || ""] || "Update your work record";
      const weekly = ["plan", "status", "final"].includes(p.kind || "");
      if (weekly && p.deadline)
        text +=
          " by " +
          new Date(p.deadline).toLocaleString("en", {
            timeZone: p.timezone,
            timeZoneName: "short",
          });
      text += ".\n" + appUrl + (weekly ? "/week/?w=" + p.period : "/today/");
    }
    if (row.kind === "decision") {
      const { data: original } = await backend
        .from("notification_outbox")
        .select("provider_receipts")
        .eq("org_id", row.org_id)
        .eq("dedupe_key", "change:" + p.request_id)
        .maybeSingle();
      for (const receipt of (original?.provider_receipts || []) as {
        channel: string;
        ts: string;
      }[]) {
        try {
          const status = "Change request " + p.state;
          await slack("chat.update", {
            channel: receipt.channel,
            ts: receipt.ts,
            text: status,
            blocks: [
              {
                type: "section",
                text: {
                  type: "plain_text",
                  text: status + " · " + appUrl + "/approvals/",
                },
              },
            ],
          });
        } catch {
          console.error("A Slack approval message could not be updated");
        }
      }
      text =
        "Your change request was " + p.state + ".\n" + appUrl + "/approvals/";
    }
    if (row.kind === "comment")
      text =
        "New comment on your goal\n" +
        p.excerpt +
        "\n" +
        appUrl +
        "/goal/?id=" +
        p.goal_id;
  }
  if (row.channel === "email" && target)
    return {
      state: "sent",
      provider_message_id: await email(row, target, text),
    };
  try {
    const dm = target?.slack_user_id
      ? (await slack("conversations.open", { users: target.slack_user_id }))
          .channel.id
      : "";
    const channels = [...new Set([dm, channel].filter(Boolean))];
    if (!channels.length)
      throw new DeliveryError("Slack destination is unavailable");
    const receipts = [];
    for (const to of channels) {
      try {
        const message = await slack("chat.postMessage", {
          channel: to,
          text: escape(text).slice(0, 3900),
          blocks,
          unfurl_links: false,
          unfurl_media: false,
        });
        receipts.push({ channel: to, ts: String(message.ts) });
      } catch (error) {
        if (receipts.length)
          throw new DeliveryError("Partial Slack delivery", 0, true);
        throw error;
      }
      if (channels.length > 1)
        await new Promise((resolve) => setTimeout(resolve, 1050));
    }
    return {
      state: "sent",
      provider_message_id: receipts.map((receipt) => receipt.ts).join(","),
      provider_receipts: receipts,
    };
  } catch (error) {
    if (
      target &&
      env("RESEND_API_KEY") &&
      row.attempts >= 3 &&
      error instanceof DeliveryError &&
      !error.uncertain &&
      !error.retryAfter
    )
      return {
        state: "sent",
        provider_message_id: await email(row, target, text),
        last_error: "Sent by email after Slack failed",
      };
    throw error;
  }
}
Deno.serve(async (request) => {
  if (
    request.method !== "POST" ||
    !env("ADLER_DISPATCH_TOKEN") ||
    request.headers.get("authorization") !==
      "Bearer " + env("ADLER_DISPATCH_TOKEN")
  )
    return new Response("Unauthorized", { status: 401 });
  await call("queue_due_reminders");
  const batch = await call<Message[]>("claim_delivery", { batch_size: 6 });
  for (const row of batch) {
    let patch;
    try {
      patch = await deliver(row);
    } catch (error) {
      const e =
        error instanceof DeliveryError
          ? error
          : new DeliveryError("Provider or integration error");
      patch = {
        state: e.uncertain
          ? "uncertain"
          : row.attempts >= 5
            ? "failed"
            : "queued",
        last_error: e.message,
        next_attempt_at: new Date(
          Date.now() + 1000 * Math.max(e.retryAfter, 30 * 2 ** row.attempts),
        ).toISOString(),
      };
    }
    await backend
      .from("notification_outbox")
      .update(patch)
      .eq("id", row.id)
      .eq("state", "sending")
      .throwOnError();
    if (row.channel === "slack")
      await new Promise((resolve) => setTimeout(resolve, 1050));
  }
  return Response.json({ processed: batch.length });
});
