import { call } from "../_shared/client.ts";
import { slack, verifySlack } from "../_shared/slack.ts";

Deno.serve(async (request) => {
  if (request.method !== "POST")
    return new Response("Method not allowed", { status: 405 });
  const body = await request.text();
  if (
    !(await verifySlack(
      body,
      request.headers.get("x-slack-request-timestamp") || "",
      request.headers.get("x-slack-signature") || "",
    ))
  ) {
    return new Response("Invalid signature", { status: 401 });
  }
  let submission = false;
  try {
    const payload = JSON.parse(
      new URLSearchParams(body).get("payload") || "{}",
    );
    const action = payload.actions?.[0];
    const approve = action?.action_id === "approve_change";
    const reject = action?.action_id === "reject_change";
    submission =
      payload.type === "view_submission" &&
      payload.view?.callback_id === "reject_change";
    const req = submission ? payload.view.private_metadata : action?.value;
    if (
      !(approve || reject || submission) ||
      typeof req !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(req)
    )
      return new Response("Unknown action", { status: 400 });
    const actor = await call<string | null>("slack_actor", {
      workspace: payload.team?.id,
      slack_id: payload.user?.id,
    });
    if (!actor) return new Response("Access denied", { status: 403 });
    if (reject) {
      await slack("views.open", {
        trigger_id: payload.trigger_id,
        view: {
          type: "modal",
          callback_id: "reject_change",
          private_metadata: req,
          title: { type: "plain_text", text: "Reject change" },
          submit: { type: "plain_text", text: "Reject" },
          blocks: [
            {
              type: "input",
              block_id: "rejection",
              label: { type: "plain_text", text: "Reason" },
              element: {
                type: "plain_text_input",
                action_id: "note",
                multiline: true,
              },
            },
          ],
        },
      });
      return new Response();
    }
    const note = submission
      ? payload.view.state?.values?.rejection?.note?.value
      : null;
    if (submission && !note?.trim())
      return Response.json({
        response_action: "errors",
        errors: { rejection: "Enter a reason." },
      });
    const state = await call<string>("slack_decide", {
      req,
      approve,
      note,
      actor,
    });
    if (submission) return new Response();
    return Response.json({
      replace_original: true,
      text: "Change request " + state,
    });
  } catch {
    if (submission)
      return Response.json({
        response_action: "errors",
        errors: {
          rejection:
            "The decision could not be saved. Check the request in Adler Goals.",
        },
      });
    return Response.json({
      response_type: "ephemeral",
      text: "This request could not be decided. Open Adler Goals to review it.",
    });
  }
});
