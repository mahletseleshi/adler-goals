import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  Flag,
  History,
  ListChecks,
  Plus,
  Hash as Slack,
  X,
} from "lucide-react";
import {
  dateLabel,
  day,
  results,
  shift,
  type Data,
  type Goal,
  type Task,
} from "./model";
import { rpc, supabase } from "./store";
import {
  Badge,
  Avatar,
  Card,
  Field,
  Status,
  type Context,
  Heading,
  Modal,
} from "./components";

export function Today({ c }: { c: Context }) {
  const today = day(c.me.timezone);
  const open = c.data.daily_logs.find(
    (l) => l.member_id === c.me.id && l.state === "open",
  );
  const saved =
    open ||
    c.data.daily_logs.find(
      (l) => l.member_id === c.me.id && l.work_date === today,
    );
  const [id] = useState(() => saved?.id || crypto.randomUUID());
  const [fields, setFields] = useState({
    objectives: saved?.objectives || "",
    improvement: saved?.improvement || "",
    notes: saved?.notes || "",
    long_term_goals: saved?.long_term_goals || "",
  });
  const [tasks, setTasks] = useState(() =>
    c.data.log_tasks
      .filter((t) => t.log_id === id)
      .sort((a, b) => a.position - b.position),
  );
  const [deleted, setDeleted] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [timeEdit, setTimeEdit] = useState(false);
  const previous = c.data.daily_logs
    .filter(
      (l) =>
        l.member_id === c.me.id &&
        l.work_date < (saved?.work_date || today) &&
        l.state === "closed",
    )
    .sort((a, b) => b.work_date.localeCompare(a.work_date))[0];
  const carry = c.data.log_tasks.filter(
    (t) =>
      t.log_id === previous?.id &&
      t.result !== "o" &&
      !tasks.some((x) => x.carried_from_id === t.id),
  );
  const session = c.data.work_sessions.find((s) => s.log_id === id);
  const state = saved?.state || "draft";
  const goals = c.own.filter((g) => !g.dropped_at);
  const collaborators = c.data.goal_collaborators.filter(
    (row) => row.member_id === c.me.id,
  );
  const currentPlans = c.data.weekly_plans.filter(
    (p) => p.week_id === c.week.id,
  );
  const linkable = [
    ...goals,
    ...c.data.goals.filter(
      (g) =>
        g.owner_id !== c.me.id &&
        !g.dropped_at &&
        currentPlans.some((p) => p.id === g.plan_id) &&
        collaborators.some((row) => row.goal_id === g.id),
    ),
  ];
  const updateTask = (id: string, patch: Partial<Task>) => {
    setTasks((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    setDirty(true);
  };
  const addTask = (goal?: Goal, from?: Task) => {
    setTasks((list) => [
      ...list,
      {
        id: crypto.randomUUID(),
        log_id: id,
        body: from?.body || goal?.title || "",
        goal_id:
          goal?.id ||
          (linkable.some((g) => g.id === from?.goal_id)
            ? from?.goal_id
            : null) ||
          null,
        result: "pending",
        result_note: null,
        position: list.length,
        carried_from_id: from?.id || null,
      },
    ]);
    setDirty(true);
  };
  const writeLog = (action?: "start" | "end") =>
    void c.save(async () => {
      if (tasks.some((t) => !t.body.trim()))
        throw new Error("Enter a description for each task.");
      const work_date = saved?.work_date || today;
      const member_id = c.me.id;
      if (supabase) {
        await rpc("save_daily_log", {
          log_id: id,
          planned_date: work_date,
          fields,
          task_rows: tasks,
          removed: deleted,
          action: action || null,
        });
      } else
        c.demo((d) => {
          let row = d.daily_logs.find((l) => l.id === id);
          if (!row) {
            row = { id, member_id, work_date, state: "draft", ...fields };
            d.daily_logs.push(row);
          }
          Object.assign(row, fields);
          d.log_tasks = d.log_tasks
            .filter((t) => t.log_id !== id)
            .concat(tasks);
          if (action === "start" && row.state === "draft") {
            row.state = "open";
            d.work_sessions.push({
              log_id: id,
              started_at: new Date().toISOString(),
              ended_at: null,
              edited: false,
            });
          }
          if (action === "end" && row.state === "open") {
            row.state = "closed";
            const s = d.work_sessions.find((s) => s.log_id === id);
            if (s) s.ended_at = new Date().toISOString();
          }
        });
      setDirty(false);
      setDeleted([]);
    });
  const previewText = [
    `${c.me.display_name} ${state === "draft" ? "started work" : "ended work"}`,
    state === "draft" ? fields.objectives : "",
    ...tasks
      .filter((t) => t.body.trim())
      .map(
        (t) =>
          "• " +
          t.body +
          (state === "draft"
            ? ""
            : " — " +
              results[t.result] +
              (t.result_note ? " · " + t.result_note : "")),
      ),
    state === "draft" ? "" : fields.improvement,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <>
      <Heading
        title="Today"
        subtitle="Plan your work, track progress, and close out your day."
        action={
          <div className="date-pill">
            <CalendarDays size={17} />
            {dateLabel(today, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </div>
        }
      />
      <section className="hero">
        <div className="orbit one" />
        <div className="orbit two" />
        <div className="orbit three" />
        <div className="hero-content">
          <div className="hero-kicker">
            <Clock3 size={15} /> DAILY WORK LOG
          </div>
          <h2>
            {state === "draft"
              ? "Ready to start your day?"
              : state === "open"
                ? "Work session in progress"
                : "You’ve closed your workday"}
          </h2>
          <p>
            {state === "draft"
              ? "Add your objectives and tasks, then start work to share your plan with the team."
              : state === "open"
                ? "Update your task results and add a reflection before you end work."
                : "Your tasks and reflections are saved in Daily Logs."}
          </p>
        </div>
        {state !== "closed" && (
          <button
            className="primary"
            disabled={c.busy}
            onClick={() => writeLog(state === "open" ? "end" : "start")}
          >
            {state === "draft" ? <ArrowRight size={17} /> : <Check size={17} />}{" "}
            {state === "draft" ? "Start Work" : "End Work"}
          </button>
        )}
      </section>
      {open && open.work_date !== today && (
        <p className="deadline">
          Your log from {dateLabel(open.work_date)} is still open. Close it
          before starting today.
        </p>
      )}
      {session && (
        <p className="session-time">
          <Clock3 size={16} /> Started{" "}
          {new Date(session.started_at).toLocaleTimeString("en", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: c.me.timezone,
          })}
          {session.ended_at &&
            " · Ended " +
              new Date(session.ended_at).toLocaleTimeString("en", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: c.me.timezone,
              })}{" "}
          · {c.me.timezone}
          {session.edited ? " · Edited" : ""}{" "}
          <button className="link-button" onClick={() => setTimeEdit(true)}>
            Correct times
          </button>
        </p>
      )}
      {session && timeEdit && (
        <TimeCorrection
          c={c}
          log={id}
          session={session}
          zone={saved?.timezone || c.me.timezone}
          close={() => setTimeEdit(false)}
        />
      )}
      <div className="today-grid">
        <div className="stack">
          <Card
            title="Daily plan"
            caption="Capture what you want to accomplish today."
            icon={<ClipboardList size={20} />}
            action={
              <Badge
                tone={dirty ? "amber" : state === "open" ? "green" : "default"}
              >
                {dirty
                  ? "Unsaved"
                  : state === "draft"
                    ? "Draft"
                    : state === "open"
                      ? "In progress"
                      : "Closed"}
              </Badge>
            }
          >
            <Field label="Key objectives">
              <textarea
                value={fields.objectives}
                placeholder="What are your main objectives today?"
                onChange={(e) => {
                  setFields({ ...fields, objectives: e.target.value });
                  setDirty(true);
                }}
                rows={3}
              />
            </Field>
            <div className="section-line">
              <h3>
                Tasks <span>{tasks.length}</span>
              </h3>
              <button className="link-button" onClick={() => addTask()}>
                <Plus size={16} /> Add task
              </button>
            </div>
            {!tasks.length && (
              <p className="muted">
                Add a task or choose one of your weekly goals.
              </p>
            )}
            <div className="task-list">
              {tasks.map((t, i) => (
                <div className="task" key={t.id}>
                  <span className="task-dot" />
                  <div>
                    <input
                      aria-label={`Task ${i + 1} description`}
                      placeholder="Describe the task"
                      value={t.body}
                      onChange={(e) =>
                        updateTask(t.id, { body: e.target.value })
                      }
                    />
                    <select
                      aria-label={`Task ${i + 1} linked goal`}
                      value={t.goal_id || ""}
                      onChange={(e) =>
                        updateTask(t.id, { goal_id: e.target.value || null })
                      }
                    >
                      <option value="">No linked goal</option>
                      {t.goal_id &&
                        !linkable.some((g) => g.id === t.goal_id) && (
                          <option value={t.goal_id}>
                            {c.data.goals.find((g) => g.id === t.goal_id)
                              ?.title || "Linked goal"}
                          </option>
                        )}
                      {linkable.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.title}
                        </option>
                      ))}
                    </select>
                    {t.carried_from_id && <small>Carried over</small>}
                    {state !== "draft" && (
                      <input
                        aria-label={`Task ${i + 1} result note`}
                        placeholder="Result note"
                        value={t.result_note || ""}
                        onChange={(e) =>
                          updateTask(t.id, { result_note: e.target.value })
                        }
                      />
                    )}
                  </div>
                  <select
                    aria-label={`Task ${i + 1} result`}
                    value={t.result}
                    onChange={(e) =>
                      updateTask(t.id, {
                        result: e.target.value as Task["result"],
                      })
                    }
                  >
                    {Object.entries(results).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <button
                    className="icon"
                    aria-label={`Remove task ${i + 1}`}
                    onClick={() => {
                      setTasks(tasks.filter((x) => x.id !== t.id));
                      setDeleted([...deleted, t.id]);
                      setDirty(true);
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </div>
            <div className="card-footer">
              <button onClick={() => setPreview(!preview)}>
                <Slack size={16} />{" "}
                {preview ? "Hide Slack preview" : "Slack preview"}
              </button>
              <button disabled={c.busy || !dirty} onClick={() => writeLog()}>
                Save {state === "draft" ? "draft" : "log"}
              </button>
            </div>
            {preview && (
              <div className="preview">
                <strong>Work log channel</strong>
                <pre>{previewText}</pre>
              </div>
            )}
          </Card>
          <Card title="Reflection" icon={<ListChecks size={20} />}>
            {(
              [
                ["improvement", "Improvement"],
                ["notes", "Notes"],
                ["long_term_goals", "Long-term goals"],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={label}>
                <textarea
                  rows={2}
                  value={fields[key]}
                  onChange={(e) => {
                    setFields({ ...fields, [key]: e.target.value });
                    setDirty(true);
                  }}
                />
              </Field>
            ))}
          </Card>
        </div>
        <div className="stack">
          <Card
            title="This week’s goals"
            caption="Link a goal to today’s work."
            icon={<Flag size={19} />}
          >
            <div className="mini-goals">
              {goals.map((g) => (
                <div className="mini-goal" key={g.id}>
                  <div>
                    <a href={"/goal/?id=" + g.id}>{g.title}</a>
                    <div className="mini-meta">
                      <Badge tone={g.priority === 0 ? "purple" : "default"}>
                        P{g.priority}
                      </Badge>
                      <Status value={g.status} />
                    </div>
                  </div>
                  <button
                    className="icon add-goal-task"
                    title="Add as task"
                    aria-label={"Add task for " + g.title}
                    onClick={() => addTask(g)}
                  >
                    <Plus size={17} />
                  </button>
                </div>
              ))}
              {!goals.length && (
                <p className="muted">No goals for this week yet.</p>
              )}
            </div>
            <a className="card-link" href="/week/">
              View My Week <ArrowRight size={15} />
            </a>
          </Card>
          <Card
            title="Carry over"
            caption="Unfinished tasks from your last log."
            icon={<History size={20} />}
          >
            {carry.length ? (
              carry.map((t) => (
                <button
                  className="carry"
                  key={t.id}
                  onClick={() => addTask(undefined, t)}
                >
                  <span className="check-box">
                    <Plus size={14} />
                  </span>
                  {t.body}
                </button>
              ))
            ) : (
              <p className="muted">No unfinished tasks to carry over.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

export function Logs({ c }: { c: Context }) {
  const today = day(c.me.timezone);
  const selected = c.selectedDay;
  const rows = c.data.daily_logs.filter(
    (l) =>
      l.work_date === selected &&
      (l.state !== "draft" || l.member_id === c.me.id),
  );
  return (
    <>
      <Heading
        title="Daily Logs"
        subtitle="Read daily objectives, tasks, and reflections across the team."
        action={
          <div className="date-nav">
            <a
              className="icon"
              aria-label="Previous date"
              href={"/logs/?d=" + shift(selected, -1)}
            >
              <ChevronLeft size={18} />
            </a>
            <input
              aria-label="Log date"
              type="date"
              value={selected || today}
              onChange={(e) => {
                if (e.target.value)
                  location.href = "/logs/?d=" + e.target.value;
              }}
            />
            <a
              className="icon"
              aria-label="Next date"
              href={"/logs/?d=" + shift(selected, 1)}
            >
              <ChevronRight size={18} />
            </a>
          </div>
        }
      />
      <div className="stack">
        {rows.map((l) => (
          <Card
            key={l.id}
            title={c.name(l.member_id)}
            icon={<Avatar name={c.name(l.member_id)} />}
            action={<Badge>{l.state}</Badge>}
          >
            {l.objectives && <p className="preserve">{l.objectives}</p>}
            {c.data.log_tasks
              .filter((t) => t.log_id === l.id)
              .sort((a, b) => a.position - b.position)
              .map((t) => (
                <div key={t.id} className="goal-row">
                  <div>
                    {t.body}
                    {t.result_note && <p>{t.result_note}</p>}
                  </div>
                  <Badge>{results[t.result]}</Badge>
                </div>
              ))}
            {l.improvement && (
              <p>
                <b>Improvement</b> {l.improvement}
              </p>
            )}
            {l.notes && (
              <p>
                <b>Notes</b> {l.notes}
              </p>
            )}
            {c.data.work_sessions
              .filter((s) => s.log_id === l.id)
              .map((s) => (
                <p className="muted" key={s.log_id}>
                  {new Date(s.started_at).toLocaleString("en", {
                    timeZone: c.me.timezone,
                  })}
                  {s.ended_at &&
                    " – " +
                      new Date(s.ended_at).toLocaleString("en", {
                        timeZone: c.me.timezone,
                      })}{" "}
                  · {c.me.timezone}
                  {s.edited ? " · Edited" : ""}
                </p>
              ))}
          </Card>
        ))}
        {!rows.length && (
          <Card
            title="No logs for this date"
            icon={<ClipboardList size={20} />}
          >
            <p className="muted">
              Choose another date or open Today to write your log.
            </p>
          </Card>
        )}
      </div>
    </>
  );
}

function TimeCorrection({
  c,
  log,
  session,
  zone,
  close,
}: {
  c: Context;
  log: string;
  session: Data["work_sessions"][number];
  zone: string;
  close: () => void;
}) {
  const local = (value: string) => {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(value));
    const fields = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
  };
  const [start, setStart] = useState(local(session.started_at));
  const [end, setEnd] = useState(
    session.ended_at ? local(session.ended_at) : "",
  );
  return (
    <Modal title="Correct work times" close={close}>
      <p>Enter actual times in {zone}.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void c
            .save(async () => {
              if (end && end < start)
                throw new Error("End time must be after start time.");
              if (supabase) {
                await rpc("correct_local_work_times", {
                  log,
                  start_at: start,
                  end_at: end || null,
                });
                return;
              }
              c.demo((d) => {
                const s = d.work_sessions.find((x) => x.log_id === log)!;
                const l = d.daily_logs.find((x) => x.id === log)!;
                const convert = (v: string) => {
                  const t = new Date(v + "Z");
                  const zoned = local(t.toISOString());
                  return new Date(
                    t.getTime() +
                      (Date.parse(v + "Z") - Date.parse(zoned + "Z")),
                  ).toISOString();
                };
                s.started_at = convert(start);
                s.ended_at = end ? convert(end) : null;
                s.edited = true;
                if (end) l.state = "closed";
              });
            })
            .then((ok) => {
              if (ok) close();
            });
        }}
      >
        <Field label="Start time">
          <input
            type="datetime-local"
            required
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label="End time">
          <input
            type="datetime-local"
            required={!!session.ended_at}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
        <button className="primary" disabled={c.busy}>
          Save corrected times
        </button>
      </form>
    </Modal>
  );
}
