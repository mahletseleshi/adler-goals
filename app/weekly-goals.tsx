import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Flag,
  History,
  LockKeyhole,
  MessageSquare,
  Plus,
} from "lucide-react";
import {
  applyDemoAssignments,
  emptyGoal,
  lockedFields,
  statuses,
  type Goal,
} from "./model";
import { rpc, supabase, write } from "./store";
import {
  Badge,
  Avatar,
  Card,
  Field,
  Status,
  Deadline,
  type Context,
  WeekPicker,
  Heading,
  Modal,
} from "./components";

const goalTitle = z.string().trim().min(1, "Enter a goal title.").max(300);

export function MyWeek({ c }: { c: Context }) {
  const [editor, setEditor] = useState<Goal | null | undefined>(undefined);
  const [carry, setCarry] = useState(false);
  const locked = Date.now() >= Date.parse(c.week.lock_at);
  const live = c.own.filter((g) => !g.dropped_at);
  const move = (g: Goal, direction: number) =>
    void c.save(async () => {
      const same = live.filter((x) => x.priority === g.priority);
      const sorted = same[same.findIndex((x) => x.id === g.id) + direction];
      if (!sorted) return;
      const first = direction < 0 ? sorted : g,
        second = direction < 0 ? g : sorted;
      if (supabase)
        await rpc("reorder_goals", {
          p: g.plan_id,
          first_goal: first.id,
          second_goal: second.id,
        });
      else
        c.demo((d) => {
          const ids = same.map((x) => x.id);
          const i = ids.indexOf(first.id);
          [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
          ids.forEach((id, i) => {
            d.goals.find((x) => x.id === id)!.position = i;
          });
        });
    });
  const planAction = (action: "submit_plan" | "status" | "final") =>
    void c.save(async () => {
      if (!live.length) throw new Error("EMPTY_PLAN");
      const p = await c.ensure();
      if (supabase) {
        if (action === "submit_plan") await rpc("submit_plan", { p });
        else await rpc("submit_review", { p, finish: action === "final" });
      } else
        c.demo((d) => {
          const plan = d.weekly_plans.find((x) => x.id === p)!;
          if (action === "submit_plan") {
            plan.submitted = true;
            return;
          }
          if (!plan.submitted) throw new Error("SUBMIT_PLAN_FIRST");
          if (
            live.some(
              (g) =>
                g.status === "not_started" ||
                (action === "final" && g.status === "in_progress"),
            )
          )
            throw new Error("REVIEW_INCOMPLETE");
          plan.status_submitted = true;
          if (action === "final") plan.final = true;
        });
    });
  const carryGoal = (g: Goal) =>
    void c.save(async () => {
      const p = await c.ensure();
      if (supabase) {
        await rpc("carry_goal", { source: g.id, target: p });
        return;
      }
      if (locked) throw new Error("PLAN_LOCKED");
      c.demo((d) => {
        if (!d.goals.some((x) => x.plan_id === p && x.carried_from_id === g.id))
          d.goals.push({
            ...emptyGoal,
            id: crypto.randomUUID(),
            plan_id: p,
            owner_id: c.me.id,
            title: g.title,
            details: g.details,
            priority: g.priority,
            project: g.project,
            effort_hours: g.effort_hours,
            carried_from_id: g.id,
          });
      });
    });
  return (
    <>
      <Heading
        title="My Week"
        subtitle="Plan your priorities and review your progress."
        action={<WeekPicker c={c} route="week" />}
      />
      <Deadline week={c.week} zone={c.me.timezone} />
      <div className="week-due">
        <span>
          Status due{" "}
          {new Date(c.week.status_due_at).toLocaleString("en", {
            timeZone: c.me.timezone,
            timeZoneName: "short",
          })}
        </span>
        {c.week.final_due_at && (
          <span>
            Final due{" "}
            {new Date(c.week.final_due_at).toLocaleString("en", {
              timeZone: c.me.timezone,
              timeZoneName: "short",
            })}
          </span>
        )}
        {c.week.meeting_link && (
          <a
            className="card-link"
            href={c.week.meeting_link}
            target="_blank"
            rel="noreferrer"
          >
            Calendar event
          </a>
        )}
      </div>
      <Card
        title="Weekly goals"
        caption={
          c.plan?.final
            ? "Week final"
            : c.plan?.status_submitted
              ? "Status submitted"
              : c.plan?.submitted
                ? "Plan submitted"
                : "Draft plan"
        }
        icon={<Flag size={20} />}
        action={
          <button className="primary" onClick={() => setEditor(null)}>
            <Plus size={17} /> Add goal
          </button>
        }
      >
        <div className="goal-list">
          {c.own.map((g) => (
            <div className="goal-row" key={g.id}>
              <Badge tone={g.priority === 0 ? "purple" : "default"}>
                P{g.priority}
              </Badge>
              <div>
                <a href={"/goal/?id=" + g.id}>{g.title}</a>
                {g.project && <p>{g.project}</p>}
              </div>
              {g.dropped_at ? (
                <Badge>Dropped</Badge>
              ) : (
                <Status value={g.status} />
              )}
              {g.carried_from_id && <Badge>Carried</Badge>}
              {c.data.change_requests.some(
                (r) => r.goal_id === g.id && r.state === "pending",
              ) && <Badge tone="amber">Pending request</Badge>}
              {!g.dropped_at && (
                <div className="row-actions">
                  {live.filter((x) => x.priority === g.priority).length > 1 && (
                    <>
                      <button
                        className="icon"
                        disabled={
                          c.busy ||
                          live.find((x) => x.priority === g.priority)?.id ===
                            g.id
                        }
                        aria-label={"Move " + g.title + " up"}
                        onClick={() => move(g, -1)}
                      >
                        <ChevronUp size={17} />
                      </button>
                      <button
                        className="icon"
                        disabled={
                          c.busy ||
                          live.findLast((x) => x.priority === g.priority)
                            ?.id === g.id
                        }
                        aria-label={"Move " + g.title + " down"}
                        onClick={() => move(g, 1)}
                      >
                        <ChevronDown size={17} />
                      </button>
                    </>
                  )}
                  <button onClick={() => setEditor(g)}>Edit</button>
                </div>
              )}
            </div>
          ))}
        </div>
        {!c.own.length && (
          <div className="empty">
            <Flag size={26} />
            <h3>Plan your week</h3>
            <p>Add a goal or bring forward unfinished work.</p>
          </div>
        )}
        <div className="card-footer">
          <button onClick={() => setCarry(!carry)}>
            <History size={16} /> Carry over
          </button>
          <div className="actions">
            {!c.plan?.submitted && (
              <button
                className="primary"
                disabled={!live.length || c.busy}
                onClick={() => planAction("submit_plan")}
              >
                Submit plan
              </button>
            )}
            {c.plan?.submitted && !c.plan.status_submitted && (
              <button disabled={c.busy} onClick={() => planAction("status")}>
                Submit status
              </button>
            )}
            {c.plan?.submitted && !c.plan.final && (
              <button
                className="primary"
                disabled={c.busy}
                onClick={() => planAction("final")}
              >
                Mark week final
              </button>
            )}
          </div>
        </div>
        {carry && (
          <div className="preview">
            {c.data.goals
              .filter(
                (g) =>
                  g.owner_id === c.me.id &&
                  g.plan_id !== c.plan?.id &&
                  (g.status === "x" || g.dropped_at),
              )
              .map((g) => (
                <button
                  key={g.id}
                  className="carry"
                  disabled={c.busy || locked}
                  onClick={() => carryGoal(g)}
                >
                  <Plus size={16} />
                  {g.title}
                </button>
              ))}
            {locked && (
              <p>This week is locked. Choose an open week for carry-over.</p>
            )}
          </div>
        )}
      </Card>
      {editor !== undefined && (
        <GoalEditor c={c} goal={editor} close={() => setEditor(undefined)} />
      )}
    </>
  );
}

function GoalEditor({
  c,
  goal: initialGoal,
  close,
}: {
  c: Context;
  goal: Goal | null;
  close: () => void;
}) {
  const [goal, setGoal] = useState(initialGoal);
  const [edited, setEdited] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [form, setForm] = useState<Goal>({
    ...emptyGoal,
    position: Math.max(-1, ...c.own.map((g) => g.position)) + 1,
    ...goal,
    id: goal?.id || "",
    plan_id: goal?.plan_id || "",
    owner_id: c.me.id,
  });
  const [why, setWhy] = useState("");
  const [drop, setDrop] = useState(false);
  const locked = Date.now() >= Date.parse(c.week.lock_at);
  const lockedPatch = Object.fromEntries(
    lockedFields
      .filter((k) => !goal || form[k] !== goal[k])
      .map((k) => [k, form[k]]),
  );
  const request =
    locked && (!goal || drop || Object.keys(lockedPatch).length > 0);
  const pending = c.data.change_requests.some(
    (r) => r.goal_id === goal?.id && r.state === "pending",
  );
  const set = <K extends keyof Goal>(k: K, v: Goal[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setEdited(true);
    setDraftSaved(false);
  };
  const submit = (autosave = false) => {
    let savedGoal: Goal | undefined;
    void c
      .save(async () => {
        const title = drop ? form.title : goalTitle.parse(form.title);
        if (request && !why.trim())
          throw new Error("Enter a reason for this change request.");
        const p = goal?.plan_id || (await c.ensure());
        const {
          id,
          plan_id,
          owner_id,
          updated_at,
          carried_from_id,
          edited_after_final,
          collaborator_ids,
          ...fields
        } = form;
        fields.title = title;
        if (request) {
          const kind = drop ? "drop" : goal ? "edit" : "add";
          const patch = drop
            ? {}
            : { ...lockedPatch, ...("title" in lockedPatch ? { title } : {}) };
          if (supabase)
            await rpc("request_change", {
              p,
              g: goal?.id || null,
              k: kind,
              patch,
              why,
            });
          else
            c.demo((d) => {
              if (
                goal &&
                d.change_requests.some(
                  (r) => r.goal_id === goal.id && r.state === "pending",
                )
              )
                throw new Error("This goal already has a pending request.");
              d.change_requests.push({
                id: crypto.randomUUID(),
                goal_id: goal?.id || null,
                plan_id: p,
                requester_id: c.me.id,
                kind,
                reason: why,
                before_values: goal,
                proposed: patch,
                state: "pending",
                created_at: new Date().toISOString(),
              });
            });
          return;
        }
        if (fields.status === "o" && !fields.success_factors?.trim())
          throw new Error("Enter the success factors for an achieved goal.");
        if (
          (fields.status === "x" || fields.status === "will_x") &&
          !fields.miss_reason?.trim()
        )
          throw new Error("Enter a reason for this outcome.");
        if (fields.status === "x" && !fields.corrective_action?.trim())
          throw new Error("Enter a corrective action.");
        if (drop) fields.dropped_at = new Date().toISOString();
        const nextId = goal?.id || crypto.randomUUID();
        savedGoal = {
          ...form,
          ...fields,
          id: nextId,
          plan_id: p,
          updated_at: new Date().toISOString(),
        };
        if (supabase) {
          if (goal) await write("goals", "update", fields, goal.id);
          else
            await write("goals", "insert", {
              ...fields,
              id: nextId,
              plan_id: p,
              owner_id,
              org_id: c.me.org_id,
              team_id:
                c.data.team_members.find(
                  (t) => t.member_id === c.me.id && t.is_primary,
                )?.team_id || null,
            });
        } else
          c.demo((d) => {
            const after = savedGoal!;
            d.goals = d.goals.filter((g) => g.id !== after.id).concat(after);
            d.goal_revisions.push({
              id: crypto.randomUUID(),
              goal_id: after.id,
              actor_id: c.me.id,
              before: goal,
              after,
              created_at: new Date().toISOString(),
            });
          });
      })
      .then((ok) => {
        if (!ok) return;
        if (!autosave) {
          close();
          return;
        }
        if (savedGoal) setGoal(savedGoal);
        setDraftSaved(true);
        setEdited(false);
      });
  };
  const latest = useRef(submit);
  latest.current = submit;
  const eligible =
    edited &&
    !drop &&
    !locked &&
    !c.plan?.submitted &&
    form.status === "not_started" &&
    goalTitle.safeParse(form.title).success;
  useEffect(() => {
    if (!eligible) return;
    const timer = setTimeout(() => latest.current(true), 1400);
    return () => clearTimeout(timer);
  }, [form, eligible]);
  return (
    <Modal
      title={drop ? "Drop goal" : initialGoal ? "Edit goal" : "Add goal"}
      close={close}
    >
      {locked && (
        <p className="deadline">
          <LockKeyhole size={16} /> Plan fields require an approved change
          request.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {draftSaved && (
          <p className="muted" role="status">
            Draft saved
          </p>
        )}
        <fieldset className="goal-fields" disabled={c.busy}>
          {!drop && (
            <>
              <Field label="Goal title">
                <input
                  required
                  maxLength={300}
                  value={form.title}
                  onChange={(e) => set("title", e.target.value)}
                />
              </Field>
              <Field label="Details">
                <textarea
                  value={form.details || ""}
                  onChange={(e) => set("details", e.target.value)}
                />
              </Field>
              <div className="form-grid">
                <Field label="Priority">
                  <select
                    value={form.priority}
                    onChange={(e) => set("priority", Number(e.target.value))}
                  >
                    {[0, 1, 2].map((n) => (
                      <option key={n} value={n}>
                        P{n}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Project">
                  <input
                    value={form.project || ""}
                    onChange={(e) => set("project", e.target.value || null)}
                  />
                </Field>
                <Field label="Due date">
                  <input
                    type="date"
                    value={form.due_date || ""}
                    onChange={(e) => set("due_date", e.target.value || null)}
                  />
                </Field>
                <Field label="Effort hours">
                  <input
                    type="number"
                    min="0"
                    max="9999.9"
                    step=".1"
                    value={form.effort_hours ?? ""}
                    onChange={(e) =>
                      set(
                        "effort_hours",
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                  />
                </Field>
              </div>
              {goal && !request && (
                <>
                  <div className="form-grid">
                    <Field label="Status">
                      <select
                        value={form.status}
                        onChange={(e) =>
                          set("status", e.target.value as Goal["status"])
                        }
                      >
                        {Object.entries(statuses).map(([key, value]) => (
                          <option key={key} value={key}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Health">
                      <select
                        value={form.health || ""}
                        onChange={(e) => set("health", e.target.value || null)}
                      >
                        <option value="">No health set</option>
                        <option value="green">Green</option>
                        <option value="yellow">Yellow</option>
                        <option value="red">Red</option>
                      </select>
                    </Field>
                  </div>
                  {(
                    [
                      ["progress_note", "Progress note"],
                      ["agenda_note", "Agenda item"],
                      ...(form.status === "o"
                        ? [["success_factors", "Success factors"]]
                        : []),
                      ...(["will_x", "x"].includes(form.status)
                        ? [["miss_reason", "Reason"]]
                        : []),
                      ...(form.status === "x"
                        ? [["corrective_action", "Corrective action"]]
                        : []),
                    ] as [
                      keyof Pick<
                        Goal,
                        | "progress_note"
                        | "agenda_note"
                        | "success_factors"
                        | "miss_reason"
                        | "corrective_action"
                      >,
                      string,
                    ][]
                  ).map(([k, label]) => (
                    <Field key={k} label={label}>
                      <textarea
                        value={form[k] || ""}
                        onChange={(e) => set(k, e.target.value)}
                      />
                    </Field>
                  ))}
                </>
              )}
            </>
          )}
          {request && (
            <>
              <Diff
                before={goal}
                after={drop ? {} : lockedPatch}
                kind={drop ? "drop" : goal ? "edit" : "add"}
              />
              <Field label="Reason for change">
                <textarea
                  required
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                />
              </Field>
              {pending && <p>A request for this goal is already pending.</p>}
            </>
          )}
        </fieldset>
        <div className="card-footer">
          {goal && (
            <button type="button" onClick={() => setDrop(!drop)}>
              {drop ? "Keep goal" : "Drop goal"}
            </button>
          )}
          <button className="primary" disabled={c.busy || (request && pending)}>
            {request ? "Request change" : drop ? "Confirm drop" : "Save goal"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Diff({
  before,
  after,
  kind,
  name = (id: string) => id,
}: {
  before: Partial<Goal> | null | undefined;
  after: Partial<Goal>;
  kind: string;
  name?: (id: string) => string;
}) {
  const display = (key: string, value: unknown) =>
    key === "owner_id" && typeof value === "string"
      ? name(value)
      : Array.isArray(value)
        ? value.map(name).join(", ") || "None"
        : String(value ?? "—");
  const entries = Object.entries(after).filter(
    ([k, v]) =>
      ![
        "id",
        "created_at",
        "updated_at",
        "version",
        "org_id",
        "plan_id",
        "position",
        "team_id",
      ].includes(k) &&
      JSON.stringify(v) !== JSON.stringify(before?.[k as keyof Goal]),
  );
  if (kind === "drop")
    return (
      <div className="diff">
        <div>
          <b>Current goal</b>
          <p>{before?.title}</p>
        </div>
        <div>
          <b>Proposed change</b>
          <p>Drop this goal</p>
        </div>
      </div>
    );
  return (
    <div className="diff">
      <div>
        <b>Before</b>
        {entries.map(([k]) => (
          <p key={k}>
            <small>
              {k === "owner_id"
                ? "Owner"
                : k === "collaborator_ids"
                  ? "Collaborators"
                  : k.replaceAll("_", " ")}
            </small>
            {display(k, before?.[k as keyof Goal])}
          </p>
        ))}
      </div>
      <div>
        <b>After</b>
        {entries.map(([k, v]) => (
          <p key={k}>
            <small>
              {k === "owner_id"
                ? "Owner"
                : k === "collaborator_ids"
                  ? "Collaborators"
                  : k.replaceAll("_", " ")}
            </small>
            {display(k, v)}
          </p>
        ))}
      </div>
    </div>
  );
}

export function GoalDetail({
  c,
  goal,
}: {
  c: Context;
  goal: Goal | undefined;
}) {
  const [tab, setTab] = useState("Details");
  const [comment, setComment] = useState("");
  const [evidence, setEvidence] = useState("");
  const [editPeople, setEditPeople] = useState(false);
  const [edit, setEdit] = useState(false);
  if (!goal)
    return (
      <Card title="Goal unavailable">
        <p>Choose a goal from My Week or Team Dashboard.</p>
      </Card>
    );
  const plan = c.data.weekly_plans.find((p) => p.id === goal.plan_id);
  const week = c.data.weeks.find((w) => w.id === plan?.week_id) || c.week;
  const isOwner = goal.owner_id === c.me.id;
  const pending = c.data.change_requests.find(
    (r) => r.goal_id === goal.id && r.state === "pending",
  );
  const locked = Date.now() >= Date.parse(week.lock_at);
  return (
    <>
      <a className="back" href={"/team/?w=" + week.week_start}>
        <ArrowLeft size={16} /> Team Dashboard
      </a>
      <Heading
        title={goal.title}
        subtitle={[`P${goal.priority}`, c.name(goal.owner_id), goal.project]
          .filter(Boolean)
          .join(" · ")}
        action={
          isOwner &&
          !goal.dropped_at && (
            <button className="primary" onClick={() => setEdit(true)}>
              Edit goal
            </button>
          )
        }
      />
      <Deadline week={week} zone={c.me.timezone} />
      <Card
        title="Goal details"
        icon={<Flag size={20} />}
        action={
          <div className="actions">
            <Status value={goal.status} />
            {pending && <Badge tone="amber">Pending request</Badge>}
            {goal.dropped_at && <Badge>Dropped</Badge>}
            {goal.edited_after_final && <Badge>Edited after final</Badge>}
          </div>
        }
      >
        <div className="tabbar">
          {["Details", "History", "Comments"].map((label) => (
            <button
              aria-pressed={tab === label}
              key={label}
              className={tab === label ? "selected" : ""}
              onClick={() => setTab(label)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "Details" && (
          <div className="stack">
            <p className="preserve">{goal.details || "No details added."}</p>
            {(
              [
                ["progress_note", "Progress"],
                ["agenda_note", "Agenda"],
                ["success_factors", "Success factors"],
                ["miss_reason", "Outcome reason"],
                ["corrective_action", "Corrective action"],
                ["due_date", "Due date"],
                ["effort_hours", "Effort hours"],
              ] as const
            ).map(
              ([k, label]) =>
                goal[k] != null && (
                  <div key={k}>
                    <h3>{label}</h3>
                    <p className="preserve">{goal[k]}</p>
                  </div>
                ),
            )}
            {goal.carried_from_id && (
              <a
                className="card-link"
                href={"/goal/?id=" + goal.carried_from_id}
              >
                Original goal
              </a>
            )}
            <div>
              <h3>Evidence</h3>
              {c.data.goal_evidence
                .filter((e) => e.goal_id === goal.id)
                .map((e) => (
                  <p key={e.id}>
                    <a
                      className="card-link"
                      href={e.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {e.label || e.url}
                    </a>
                  </p>
                ))}
              {isOwner && (
                <form
                  className="actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void c
                      .save(async () => {
                        const url = new URL(evidence);
                        if (url.protocol !== "https:")
                          throw new Error("Use an HTTPS evidence link.");
                        const row = {
                          id: crypto.randomUUID(),
                          goal_id: goal.id,
                          label: null,
                          url: url.href,
                        };
                        if (supabase)
                          await write("goal_evidence", "insert", row);
                        else c.demo((d) => d.goal_evidence.push(row));
                      })
                      .then((ok) => {
                        if (ok) setEvidence("");
                      });
                  }}
                >
                  <Field label="Evidence URL">
                    <input
                      type="url"
                      required
                      value={evidence}
                      onChange={(e) => setEvidence(e.target.value)}
                    />
                  </Field>
                  <button disabled={c.busy}>Add evidence</button>
                </form>
              )}
            </div>
            <div>
              <h3>Collaborators</h3>
              {c.data.goal_collaborators
                .filter((x) => x.goal_id === goal.id)
                .map((x) => (
                  <p key={x.member_id}>{c.name(x.member_id)}</p>
                ))}
              {isOwner && !goal.dropped_at && (
                <button
                  className="link-button"
                  onClick={() => setEditPeople(true)}
                >
                  Edit ownership and collaborators
                </button>
              )}
            </div>
          </div>
        )}
        {tab === "History" && (
          <div className="stack">
            {c.data.goal_revisions
              .filter((r) => r.goal_id === goal.id)
              .slice()
              .reverse()
              .map((r) => (
                <article key={r.id}>
                  <b>{c.name(r.actor_id)}</b> ·{" "}
                  {new Date(r.created_at).toLocaleString("en", {
                    timeZone: c.me.timezone,
                  })}
                  {r.change_request_id && " · Approved change"}
                  <Diff
                    before={r.before}
                    after={r.after}
                    kind="edit"
                    name={c.name}
                  />
                </article>
              ))}
            {!c.data.goal_revisions.some((r) => r.goal_id === goal.id) && (
              <p className="muted">No revisions recorded yet.</p>
            )}
          </div>
        )}
        {tab === "Comments" && (
          <>
            <div className="stack">
              {c.data.goal_comments
                .filter((x) => x.goal_id === goal.id)
                .map((x) => (
                  <article key={x.id} className="comment">
                    <Avatar name={c.name(x.author_id)} />
                    <div>
                      <b>{c.name(x.author_id)}</b>
                      <p className="preserve">{x.body}</p>
                    </div>
                  </article>
                ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void c
                  .save(async () => {
                    if (!comment.trim()) throw new Error("Enter a comment.");
                    const row = {
                      id: crypto.randomUUID(),
                      goal_id: goal.id,
                      author_id: c.me.id,
                      body: comment.trim(),
                      created_at: new Date().toISOString(),
                    };
                    if (supabase) await write("goal_comments", "insert", row);
                    else c.demo((d) => d.goal_comments.push(row));
                  })
                  .then((ok) => {
                    if (ok) setComment("");
                  });
              }}
            >
              <Field label="Comment">
                <textarea
                  required
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
              </Field>
              <button className="primary" disabled={c.busy}>
                <MessageSquare size={16} /> Post comment
              </button>
            </form>
          </>
        )}
      </Card>
      {editPeople && (
        <GoalAssignments
          c={c}
          goal={goal}
          locked={locked}
          pending={!!pending}
          close={() => setEditPeople(false)}
        />
      )}
      {edit && (
        <GoalEditor
          c={{ ...c, week, plan }}
          goal={goal}
          close={() => setEdit(false)}
        />
      )}
    </>
  );
}

function GoalAssignments({
  c,
  goal,
  locked,
  pending,
  close,
}: {
  c: Context;
  goal: Goal;
  locked: boolean;
  pending: boolean;
  close: () => void;
}) {
  const original = c.data.goal_collaborators
    .filter((row) => row.goal_id === goal.id)
    .map((row) => row.member_id);
  const [owner, setOwner] = useState(goal.owner_id);
  const [collaborators, setCollaborators] = useState(original);
  const [reason, setReason] = useState("");
  const people = c.data.members.filter((m) => m.active !== false);
  const selected = collaborators.filter((id) => id !== owner).sort();
  const changed =
    owner !== goal.owner_id ||
    JSON.stringify(selected) !== JSON.stringify(original.slice().sort());
  const patch = { owner_id: owner, collaborator_ids: selected };
  return (
    <Modal title="Ownership and collaborators" close={close}>
      {locked && (
        <p className="deadline">
          <LockKeyhole size={16} /> These changes require approval.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void c
            .save(async () => {
              if (locked) {
                if (!reason.trim())
                  throw new Error("Enter a reason for the change.");
                if (supabase)
                  await rpc("request_change", {
                    p: goal.plan_id,
                    g: goal.id,
                    k: "edit",
                    patch,
                    why: reason,
                  });
                else
                  c.demo((d) =>
                    d.change_requests.push({
                      id: crypto.randomUUID(),
                      goal_id: goal.id,
                      plan_id: goal.plan_id,
                      kind: "edit",
                      requester_id: c.me.id,
                      reason,
                      proposed: patch,
                      before_values: {
                        owner_id: goal.owner_id,
                        collaborator_ids: original,
                      },
                      state: "pending",
                      created_at: new Date().toISOString(),
                    }),
                  );
              } else if (supabase)
                await rpc("set_goal_assignees", { g: goal.id, patch });
              else
                c.demo((d) => {
                  const after = applyDemoAssignments(d, goal, owner, selected);
                  d.goal_revisions.push({
                    id: crypto.randomUUID(),
                    goal_id: goal.id,
                    actor_id: c.me.id,
                    created_at: new Date().toISOString(),
                    before: { ...goal, collaborator_ids: original },
                    after: { ...after, collaborator_ids: selected },
                  });
                });
            })
            .then((ok) => {
              if (ok) close();
            });
        }}
      >
        <Field label="Owner">
          <select
            aria-label="Owner"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            {people.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </Field>
        <fieldset>
          <legend>Collaborators</legend>
          <div className="actions">
            {people
              .filter((m) => m.id !== owner)
              .map((m) => (
                <label className="check-label" key={m.id}>
                  <input
                    type="checkbox"
                    checked={collaborators.includes(m.id)}
                    onChange={(e) =>
                      setCollaborators(
                        e.target.checked
                          ? [...collaborators, m.id]
                          : collaborators.filter((id) => id !== m.id),
                      )
                    }
                  />
                  {m.display_name}
                </label>
              ))}
          </div>
        </fieldset>
        {locked && (
          <>
            <Diff
              before={{ owner_id: goal.owner_id, collaborator_ids: original }}
              after={patch}
              kind="edit"
              name={c.name}
            />
            <Field label="Reason for change">
              <textarea
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {pending && <p>A request for this goal is already pending.</p>}
          </>
        )}
        <button
          className="primary"
          disabled={!changed || c.busy || (locked && pending)}
        >
          {locked ? "Request change" : "Save assignments"}
        </button>
      </form>
    </Modal>
  );
}
