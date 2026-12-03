import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Clock3,
  History,
  ShieldCheck,
  Hash as Slack,
  Users,
} from "lucide-react";
import { monday, shift } from "./model";
import { rpc, supabase } from "./store";
import {
  err,
  Badge,
  Avatar,
  Card,
  Field,
  type Context,
  Heading,
} from "./components";

export function Admin({ c }: { c: Context }) {
  const [team, setTeam] = useState("");
  const [assignment, setAssignment] = useState({
    access_kind: "member",
    person: "",
    target: "",
    starts: "",
    ends: "",
  });
  const delivery = useQuery({
    queryKey: ["delivery", c.me.id],
    queryFn: () =>
      rpc<
        {
          kind: string;
          state: string;
          attempts: number;
          last_error: string | null;
          created_at: string;
        }[]
      >("admin_delivery"),
    enabled: !!supabase && !!c.me.is_admin,
  });
  const audit = useQuery({
    queryKey: ["audit", c.me.id],
    queryFn: async () => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from("audit_log")
        .select("id,actor_id,action,entity,created_at")
        .order("id", { ascending: false })
        .limit(30);
      if (error) throw error;
      return data;
    },
    enabled: false,
  });
  const [dri, setDri] = useState("");
  const [invite, setInvite] = useState({
    display_name: "",
    email: "",
    slack_user_id: "",
  });
  const [policy, setPolicy] = useState({
    effective: shift(monday(), 7),
    lock_time: "05:00",
    status_time: "05:00",
    week_day: 1,
    lock_day: -2,
    status_day: 6,
    meeting_day: "",
    meeting_time: "",
    meeting_link: "",
  });
  if (!c.me.is_admin)
    return (
      <Card title="Admin access required">
        <p>Ask your workspace admin for access.</p>
      </Card>
    );
  return (
    <>
      <Heading
        title="Admin"
        subtitle="Manage workspace people, teams, and deadlines."
        action={
          <a className="card-link" href="/admin/import/">
            Import history <ArrowRight size={16} />
          </a>
        }
      />
      <div className="stack">
        <Card title="People" icon={<Users size={20} />}>
          {c.data.members.map((m) => (
            <div className="section-line" key={m.id}>
              <div className="actions">
                <Avatar name={m.display_name} />
                <b>{m.display_name}</b>
              </div>
              <span className="muted">{m.timezone}</span>
              {m.id !== c.me.id && (
                <button
                  disabled={c.busy}
                  onClick={() =>
                    void c.save(async () => {
                      if (supabase)
                        await rpc("admin_member_access", {
                          person: m.id,
                          enabled: m.active === false,
                        });
                      else
                        c.demo((d) => {
                          d.members.find((x) => x.id === m.id)!.active =
                            m.active === false;
                        });
                    })
                  }
                >
                  {m.active === false ? "Reactivate" : "Deactivate"}
                </button>
              )}
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void c
                .save(async () => {
                  if (supabase)
                    await rpc("admin_add_member", { person: invite });
                  else
                    c.demo((d) =>
                      d.members.push({
                        id: crypto.randomUUID(),
                        org_id: c.me.org_id,
                        display_name: invite.display_name,
                        timezone: c.me.timezone,
                      }),
                    );
                })
                .then((ok) => {
                  if (ok)
                    setInvite({
                      display_name: "",
                      email: "",
                      slack_user_id: "",
                    });
                });
            }}
          >
            <div className="form-grid">
              <Field label="Display name">
                <input
                  required
                  value={invite.display_name}
                  onChange={(e) =>
                    setInvite({ ...invite, display_name: e.target.value })
                  }
                />
              </Field>
              <Field label="Email">
                <input
                  required
                  type="email"
                  value={invite.email}
                  onChange={(e) =>
                    setInvite({ ...invite, email: e.target.value })
                  }
                />
              </Field>
              <Field label="Slack user ID">
                <input
                  required
                  value={invite.slack_user_id}
                  onChange={(e) =>
                    setInvite({ ...invite, slack_user_id: e.target.value })
                  }
                />
              </Field>
            </div>
            <button disabled={c.busy}>Invite member</button>
          </form>
        </Card>
        <Card title="Teams" icon={<Users size={20} />}>
          {c.data.teams.map((t) => (
            <div className="section-line" key={t.id}>
              <b>{t.name}</b>
              <span>
                {t.dri_id ? "DRI · " + c.name(t.dri_id) : "No DRI assigned"}
              </span>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void c
                .save(async () => {
                  if (supabase)
                    await rpc("admin_add_team", {
                      team_name: team,
                      dri: dri || null,
                    });
                  else
                    c.demo((d) =>
                      d.teams.push({
                        id: crypto.randomUUID(),
                        name: team,
                        dri_id: dri || null,
                      }),
                    );
                })
                .then((ok) => {
                  if (ok) {
                    setTeam("");
                    setDri("");
                  }
                });
            }}
          >
            <div className="form-grid">
              <Field label="Team name">
                <input
                  required
                  value={team}
                  onChange={(e) => setTeam(e.target.value)}
                />
              </Field>
              <Field label="DRI">
                <select value={dri} onChange={(e) => setDri(e.target.value)}>
                  <option value="">Unassigned</option>
                  {c.data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display_name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <button disabled={c.busy}>Add team</button>
          </form>
        </Card>
        <Card
          title="Team and review access"
          caption="Assign team membership, DRI, reviewers, approver, or an approval delegate."
          icon={<ShieldCheck size={20} />}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void c.save(async () => {
                if (!supabase)
                  throw new Error("Role assignments require Supabase.");
                await rpc("admin_assign", {
                  access_kind: assignment.access_kind,
                  person: assignment.person,
                  target: assignment.target || null,
                  starts: assignment.starts
                    ? new Date(assignment.starts).toISOString()
                    : null,
                  ends: assignment.ends
                    ? new Date(assignment.ends).toISOString()
                    : null,
                });
              });
            }}
          >
            <div className="form-grid">
              <Field label="Assignment">
                <select
                  value={assignment.access_kind}
                  onChange={(e) =>
                    setAssignment({
                      ...assignment,
                      access_kind: e.target.value,
                      target: "",
                    })
                  }
                >
                  {Object.entries({
                    member: "Primary team",
                    dri: "Team DRI",
                    reviewer: "Reviewer",
                    remove_reviewer: "Remove reviewer",
                    approver: "Company approver",
                    delegate: "Approval delegate",
                  }).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Person">
                <select
                  required
                  value={assignment.person}
                  onChange={(e) =>
                    setAssignment({ ...assignment, person: e.target.value })
                  }
                >
                  <option value="">Choose a member</option>
                  {c.data.members
                    .filter((m) => m.active !== false)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name}
                      </option>
                    ))}
                </select>
              </Field>
              {["member", "dri", "reviewer", "remove_reviewer"].includes(
                assignment.access_kind,
              ) && (
                <Field
                  label={
                    assignment.access_kind.includes("reviewer")
                      ? "Employee"
                      : "Team"
                  }
                >
                  <select
                    required
                    value={assignment.target}
                    onChange={(e) =>
                      setAssignment({ ...assignment, target: e.target.value })
                    }
                  >
                    <option value="">Choose an assignment target</option>
                    {assignment.access_kind.includes("reviewer")
                      ? c.data.members
                          .filter((m) => m.id !== assignment.person)
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.display_name}
                            </option>
                          ))
                      : c.data.teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                  </select>
                </Field>
              )}
              {assignment.access_kind === "delegate" && (
                <>
                  <Field label="Delegation start">
                    <input
                      type="datetime-local"
                      required
                      value={assignment.starts}
                      onChange={(e) =>
                        setAssignment({ ...assignment, starts: e.target.value })
                      }
                    />
                  </Field>
                  <Field label="Delegation end">
                    <input
                      type="datetime-local"
                      required
                      value={assignment.ends}
                      onChange={(e) =>
                        setAssignment({ ...assignment, ends: e.target.value })
                      }
                    />
                  </Field>
                </>
              )}
            </div>
            <button disabled={c.busy || !supabase}>Save assignment</button>
          </form>
          {c.data.reviewer_assignments.map((r) => (
            <p key={r.reviewer_id + r.employee_id}>
              {c.name(r.reviewer_id)} reviews {c.name(r.employee_id)}
            </p>
          ))}
        </Card>
        <Card
          title="Weekly deadlines"
          caption="Times use Asia/Seoul. Set a meeting time to calculate the final deadline."
          icon={<Clock3 size={20} />}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void c.save(async () => {
                if (!supabase)
                  throw new Error(
                    "Saving a deadline policy requires Supabase.",
                  );
                await rpc("admin_set_policy", {
                  effective: policy.effective,
                  week_day: policy.week_day,
                  lock_day: policy.lock_day,
                  status_day: policy.status_day,
                  lock_time: policy.lock_time,
                  status_time: policy.status_time,
                  meeting_day:
                    policy.meeting_day === ""
                      ? null
                      : Number(policy.meeting_day),
                  meeting_time: policy.meeting_time || null,
                  meeting_link: policy.meeting_link || null,
                });
              });
            }}
          >
            <div className="form-grid">
              <Field label="Effective from">
                <input
                  type="date"
                  required
                  value={policy.effective}
                  onChange={(e) =>
                    setPolicy({ ...policy, effective: e.target.value })
                  }
                />
              </Field>
              <Field label="Week starts on">
                <select
                  value={policy.week_day}
                  onChange={(e) =>
                    setPolicy({ ...policy, week_day: Number(e.target.value) })
                  }
                >
                  {[
                    "Monday",
                    "Tuesday",
                    "Wednesday",
                    "Thursday",
                    "Friday",
                    "Saturday",
                    "Sunday",
                  ].map((d, i) => (
                    <option key={d} value={i + 1}>
                      {d}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Lock day offset from week start">
                <input
                  type="number"
                  min="-7"
                  max="0"
                  value={policy.lock_day}
                  onChange={(e) =>
                    setPolicy({ ...policy, lock_day: Number(e.target.value) })
                  }
                />
              </Field>
              <Field label="Status due day offset from week start">
                <input
                  type="number"
                  min="0"
                  max="6"
                  value={policy.status_day}
                  onChange={(e) =>
                    setPolicy({ ...policy, status_day: Number(e.target.value) })
                  }
                />
              </Field>
              <Field label="Goal lock time">
                <input
                  required
                  type="time"
                  value={policy.lock_time}
                  onChange={(e) =>
                    setPolicy({ ...policy, lock_time: e.target.value })
                  }
                />
              </Field>
              <Field label="Status due time">
                <input
                  required
                  type="time"
                  value={policy.status_time}
                  onChange={(e) =>
                    setPolicy({ ...policy, status_time: e.target.value })
                  }
                />
              </Field>
              <Field label="Meeting day">
                <select
                  value={policy.meeting_day}
                  onChange={(e) =>
                    setPolicy({ ...policy, meeting_day: e.target.value })
                  }
                >
                  <option value="">Unset</option>
                  {[
                    "Monday",
                    "Tuesday",
                    "Wednesday",
                    "Thursday",
                    "Friday",
                    "Saturday",
                    "Sunday",
                  ].map((v, i) => (
                    <option key={v} value={i}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Meeting time">
                <input
                  type="time"
                  value={policy.meeting_time}
                  onChange={(e) =>
                    setPolicy({ ...policy, meeting_time: e.target.value })
                  }
                />
              </Field>
              <Field label="Calendar event link">
                <input
                  type="url"
                  value={policy.meeting_link}
                  onChange={(e) =>
                    setPolicy({ ...policy, meeting_link: e.target.value })
                  }
                />
              </Field>
            </div>
            <button className="primary" disabled={c.busy}>
              Save deadline policy
            </button>
          </form>
        </Card>
        <Card
          title="Delivery"
          caption="Recent Slack and email outbox activity."
          icon={<Slack size={20} />}
          action={
            <button
              disabled={!supabase || delivery.isFetching}
              onClick={() => void delivery.refetch()}
            >
              Refresh delivery
            </button>
          }
        >
          {delivery.error && <p role="alert">{err(delivery.error)}</p>}
          {(delivery.data || []).map((d, i) => (
            <div className="goal-row" key={d.created_at + i}>
              <div>
                <b>{d.kind.replaceAll("_", " ")}</b>
                <p>{d.last_error || d.attempts + " attempts"}</p>
              </div>
              <Badge tone={d.state === "sent" ? "green" : "amber"}>
                {d.state}
              </Badge>
            </div>
          ))}
          {!delivery.data?.length && !delivery.error && (
            <p className="muted">No recent delivery activity.</p>
          )}
        </Card>
        <Card
          title="Audit history"
          icon={<History size={20} />}
          action={
            <button
              disabled={!supabase || audit.isFetching}
              onClick={() => void audit.refetch()}
            >
              Load audit history
            </button>
          }
        >
          {audit.error && <p role="alert">{err(audit.error)}</p>}
          {(audit.data || []).map((a) => (
            <div key={a.id} className="goal-row">
              <div>
                <b>{a.action.replaceAll("_", " ")}</b>
                <p>
                  {a.entity} · {c.name(a.actor_id)}
                </p>
              </div>
              <small>
                {new Date(a.created_at).toLocaleString("en", {
                  timeZone: c.me.timezone,
                })}
              </small>
            </div>
          ))}
        </Card>
      </div>
    </>
  );
}
