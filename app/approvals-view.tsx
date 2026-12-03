import { useState } from "react";
import { Check, ShieldCheck } from "lucide-react";
import {
  applyDemoAssignments,
  emptyGoal,
  type Change,
  type Goal,
} from "./model";
import { rpc, supabase } from "./store";
import { Badge, Card, Field, type Context, Heading } from "./components";
import { Diff } from "./weekly-goals";

export function Approvals({ c }: { c: Context }) {
  const [note, setNote] = useState<Record<string, string>>({});
  const [mode, setMode] = useState("pending");
  const rows = c.data.change_requests.filter(
    (r) =>
      (c.me.approver || c.me.delegate || r.requester_id === c.me.id) &&
      (mode === "pending" ? r.state === "pending" : r.state !== "pending"),
  );
  const decide = (r: Change, approve: boolean) =>
    void c.save(async () => {
      if (!approve && !note[r.id]?.trim()) throw new Error("NOTE_REQUIRED");
      if (supabase) {
        await rpc("decide_change", {
          req: r.id,
          approve,
          note: note[r.id] || null,
        });
        return;
      }
      c.demo((d) => {
        const request = d.change_requests.find((x) => x.id === r.id)!;
        if (request.state !== "pending") return;
        request.state = approve ? "approved" : "rejected";
        request.decision_note = note[r.id];
        request.self_approved = r.requester_id === c.me.id && !!c.me.approver;
        if (!approve) return;
        const g = d.goals.find((x) => x.id === r.goal_id);
        const { owner_id, collaborator_ids, ...proposed } = r.proposed;
        let after: Goal = g
          ? {
              ...g,
              ...proposed,
              ...(r.kind === "drop"
                ? { dropped_at: new Date().toISOString() }
                : {}),
            }
          : {
              ...emptyGoal,
              ...proposed,
              id: crypto.randomUUID(),
              owner_id: r.requester_id,
              plan_id: r.plan_id,
            };
        if (g && (owner_id || collaborator_ids)) {
          after = applyDemoAssignments(
            d,
            after,
            owner_id || g.owner_id,
            collaborator_ids ||
              d.goal_collaborators
                .filter((c) => c.goal_id === g.id)
                .map((c) => c.member_id),
          );
        }
        request.goal_id = after.id;
        d.goals = d.goals.filter((x) => x.id !== after.id).concat(after);
        d.goal_revisions.push({
          id: crypto.randomUUID(),
          goal_id: after.id,
          actor_id: c.me.id,
          before: g || null,
          after,
          created_at: new Date().toISOString(),
          change_request_id: r.id,
        });
      });
    });
  return (
    <>
      <Heading
        title="Approvals"
        subtitle="Review changes requested after the weekly lock."
      />
      <div className="tabbar">
        {["pending", "history"].map((value) => (
          <button
            key={value}
            className={mode === value ? "selected" : ""}
            onClick={() => setMode(value)}
          >
            {value === "pending" ? "Pending" : "History"}
          </button>
        ))}
      </div>
      <div className="stack">
        {rows.map((r) => {
          const g = c.data.goals.find((g) => g.id === r.goal_id);
          const canDecide =
            (c.me.approver || c.me.delegate) &&
            !(c.me.delegate && !c.me.approver && c.me.id === r.requester_id);
          return (
            <Card
              key={r.id}
              title={g?.title || r.proposed.title || "New goal"}
              caption={
                c.name(r.requester_id) +
                " · " +
                new Date(r.created_at).toLocaleDateString("en", {
                  timeZone: c.me.timezone,
                })
              }
              icon={<ShieldCheck size={21} />}
              action={
                <Badge
                  tone={
                    r.state === "pending"
                      ? "amber"
                      : r.state === "approved"
                        ? "green"
                        : "default"
                  }
                >
                  {r.state}
                </Badge>
              }
            >
              <p className="preserve">{r.reason}</p>
              <Diff
                before={r.before_values || g}
                after={r.proposed}
                kind={r.kind}
                name={c.name}
              />
              {r.self_approved && <Badge>Self-approved</Badge>}
              {r.decision_note && <p>{r.decision_note}</p>}
              {r.state === "pending" && (
                <>
                  <div className="card-footer">
                    {r.requester_id === c.me.id && (
                      <button
                        disabled={c.busy}
                        onClick={() =>
                          void c.save(async () => {
                            if (supabase)
                              await rpc("withdraw_change", { req: r.id });
                            else
                              c.demo((d) => {
                                d.change_requests.find(
                                  (x) => x.id === r.id,
                                )!.state = "withdrawn";
                              });
                          })
                        }
                      >
                        Withdraw request
                      </button>
                    )}
                  </div>
                  {canDecide && (
                    <>
                      <Field label="Decision note (required to reject)">
                        <input
                          value={note[r.id] || ""}
                          onChange={(e) =>
                            setNote({ ...note, [r.id]: e.target.value })
                          }
                        />
                      </Field>
                      <div className="actions">
                        <button
                          disabled={c.busy}
                          onClick={() => decide(r, false)}
                        >
                          Reject
                        </button>
                        <button
                          className="primary"
                          disabled={c.busy}
                          onClick={() => decide(r, true)}
                        >
                          <Check size={16} /> Approve
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </Card>
          );
        })}
        {!rows.length && (
          <Card
            title={
              mode === "pending" ? "No pending requests" : "No decisions yet"
            }
            icon={<ShieldCheck size={21} />}
          >
            <p className="muted">
              Change requests for this view will appear here.
            </p>
          </Card>
        )}
      </div>
    </>
  );
}
