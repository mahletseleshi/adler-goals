import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { ArrowDownToLine, CalendarDays, Plus, Settings } from "lucide-react";
import { day, results, shift, statuses } from "./model";
import { rpc, supabase, write } from "./store";
import { Card, Field, type Context, Heading } from "./components";

function exportCsv(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) throw new Error("No records in this date range.");
  const headers = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const text = String(v ?? "");
    return (
      '"' +
      (/^[\s\uFEFF]*[=+\-@\t\r]/.test(text) ? "'" + text : text).replaceAll(
        '"',
        '""',
      ) +
      '"'
    );
  };
  const file = new Blob(
    [
      "\uFEFF" +
        [
          headers.map(cell).join(","),
          ...rows.map((r) => headers.map((h) => cell(r[h])).join(",")),
        ].join("\r\n"),
    ],
    { type: "text/csv;charset=utf-8" },
  );
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Preferences({ c }: { c: Context }) {
  const [prefs, setPrefs] = useState({
    timezone: c.me.timezone,
    usual_start: c.me.usual_start || "09:00",
    reminder_channel: c.me.reminder_channel || "slack",
    workdays: c.me.workdays || [1, 2, 3, 4, 5],
    quiet_from: c.me.quiet_from || "",
    quiet_to: c.me.quiet_to || "",
  });
  const [away, setAway] = useState({ start: "", end: "" });
  const calendar = useQuery({
    queryKey: ["calendar", c.me.id],
    queryFn: () => rpc<boolean>("calendar_status"),
    enabled: !!supabase,
  });
  const calendarResult =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(location.search).get("calendar");
  const connectCalendar = () =>
    void c.save(async () => {
      if (!supabase) throw new Error("Calendar connection requires Supabase.");
      const { data, error } = await supabase.functions.invoke(
        "calendar-oauth",
        { body: {} },
      );
      if (error) throw error;
      const url = new URL(data.url);
      if (url.origin !== "https://accounts.google.com")
        throw new Error("Unexpected calendar authorization address.");
      location.assign(url.href);
    });
  const [range, setRange] = useState({
    start: shift(day(c.me.timezone), -30),
    end: day(c.me.timezone),
    kind: "goals",
  });
  const exportRows = (format: "csv" | "xlsx") =>
    void c.save(async () => {
      if (range.start > range.end)
        throw new Error("Choose a valid date range.");
      const rows =
        range.kind === "goals"
          ? c.data.goals.flatMap((g) => {
              const p = c.data.weekly_plans.find((p) => p.id === g.plan_id);
              const w = c.data.weeks.find(
                (w) => w.id === p?.week_id,
              )?.week_start;
              return w && w >= range.start && w <= range.end
                ? [
                    {
                      week: w,
                      owner: c.name(g.owner_id),
                      title: g.title,
                      details: g.details,
                      priority: "P" + g.priority,
                      status: statuses[g.status],
                      project: g.project,
                      health: g.health,
                    },
                  ]
                : [];
            })
          : c.data.daily_logs
              .filter(
                (l) =>
                  l.work_date >= range.start &&
                  l.work_date <= range.end &&
                  l.state !== "draft",
              )
              .map((l) => ({
                date: l.work_date,
                member: c.name(l.member_id),
                objectives: l.objectives,
                tasks: c.data.log_tasks
                  .filter((t) => t.log_id === l.id)
                  .map((t) => t.body + " · " + results[t.result])
                  .join("\n"),
                improvement: l.improvement,
                notes: l.notes,
              }));
      if (!rows.length) throw new Error("No records in this date range.");
      if (supabase)
        await rpc("audit_export", {
          kind: range.kind,
          from_date: range.start,
          to_date: range.end,
        });
      if (format === "csv") {
        exportCsv("adler-" + range.kind, rows);
        return;
      }
      const xlsx = await import("xlsx");
      const book = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(
        book,
        xlsx.utils.json_to_sheet(rows),
        range.kind,
      );
      xlsx.writeFile(book, "adler-" + range.kind + ".xlsx");
    });
  return (
    <>
      <Heading
        action={
          <a className="card-link" href="/records/">
            Historical archive
          </a>
        }
        title="Settings"
        subtitle="Manage your time zone, reminders, and availability."
      />
      <div className="stack">
        <Card title="Work preferences" icon={<Settings size={20} />}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void c.save(async () => {
                new Intl.DateTimeFormat("en", { timeZone: prefs.timezone });
                const patch = {
                  ...prefs,
                  quiet_from: prefs.quiet_from || null,
                  quiet_to: prefs.quiet_to || null,
                };
                if (supabase) {
                  const { error } = await supabase
                    .from("members")
                    .update(patch)
                    .eq("id", c.me.id);
                  if (error) throw error;
                }
                c.profileChanged({ ...c.me, ...patch });
              });
            }}
          >
            <div className="form-grid">
              <Field label="Time zone">
                <input
                  required
                  list="time-zones"
                  value={prefs.timezone}
                  onChange={(e) =>
                    setPrefs({ ...prefs, timezone: e.target.value })
                  }
                />
                <datalist id="time-zones">
                  {[
                    "Africa/Addis_Ababa",
                    "Asia/Seoul",
                    "UTC",
                    "America/New_York",
                    "Europe/London",
                    ...Intl.supportedValuesOf("timeZone"),
                  ]
                    .filter((v, i, a) => a.indexOf(v) === i)
                    .map((z) => (
                      <option key={z}>{z}</option>
                    ))}
                </datalist>
              </Field>
              <Field label="Usual start">
                <input
                  type="time"
                  required
                  value={prefs.usual_start.slice(0, 5)}
                  onChange={(e) =>
                    setPrefs({ ...prefs, usual_start: e.target.value })
                  }
                />
              </Field>
              <Field label="Reminder channel">
                <select
                  value={prefs.reminder_channel}
                  onChange={(e) =>
                    setPrefs({ ...prefs, reminder_channel: e.target.value })
                  }
                >
                  <option value="slack">Slack</option>
                  <option value="email">Email</option>
                </select>
              </Field>
              <Field label="Quiet hours start">
                <input
                  type="time"
                  value={prefs.quiet_from.slice(0, 5)}
                  onChange={(e) =>
                    setPrefs({ ...prefs, quiet_from: e.target.value })
                  }
                />
              </Field>
              <Field label="Quiet hours end">
                <input
                  type="time"
                  value={prefs.quiet_to.slice(0, 5)}
                  onChange={(e) =>
                    setPrefs({ ...prefs, quiet_to: e.target.value })
                  }
                />
              </Field>
            </div>
            <fieldset>
              <legend>Workdays</legend>
              <div className="actions">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                  (label, i) => (
                    <label className="check-label" key={label}>
                      <input
                        type="checkbox"
                        checked={prefs.workdays.includes(i + 1)}
                        onChange={(e) =>
                          setPrefs({
                            ...prefs,
                            workdays: e.target.checked
                              ? [...prefs.workdays, i + 1]
                              : prefs.workdays.filter((v) => v !== i + 1),
                          })
                        }
                      />
                      {label}
                    </label>
                  ),
                )}
              </div>
            </fieldset>
            <button className="primary" disabled={c.busy}>
              Save preferences
            </button>
          </form>
        </Card>
        <Card
          title="Away periods"
          caption="Teammates see your Away status. Routine reminders are paused while you’re away."
          icon={<CalendarDays size={20} />}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void c
                .save(async () => {
                  if (away.end < away.start)
                    throw new Error(
                      "The end date must be on or after the start date.",
                    );
                  const args = { starts: away.start, ends: shift(away.end, 1) };
                  if (supabase) await rpc("add_away_dates", args);
                  else
                    c.demo((d) =>
                      d.away_periods.push({
                        id: crypto.randomUUID(),
                        member_id: c.me.id,
                        starts_at: args.starts + "T00:00:00Z",
                        ends_at: args.ends + "T00:00:00Z",
                        source: "manual",
                      }),
                    );
                })
                .then((ok) => {
                  if (ok) setAway({ start: "", end: "" });
                });
            }}
          >
            <div className="form-grid">
              <Field label="First day away">
                <input
                  required
                  type="date"
                  value={away.start}
                  onChange={(e) => setAway({ ...away, start: e.target.value })}
                />
              </Field>
              <Field label="Last day away">
                <input
                  required
                  type="date"
                  value={away.end}
                  onChange={(e) => setAway({ ...away, end: e.target.value })}
                />
              </Field>
            </div>
            <button disabled={c.busy}>
              <Plus size={16} /> Add away period
            </button>
          </form>
          {c.data.away_periods
            .filter((a) => a.member_id === c.me.id)
            .map((a) => (
              <div className="section-line" key={a.id}>
                <p>
                  {new Date(a.starts_at).toLocaleDateString("en", {
                    timeZone: c.me.timezone,
                  })}{" "}
                  –{" "}
                  {new Date(Date.parse(a.ends_at) - 1).toLocaleDateString(
                    "en",
                    { timeZone: c.me.timezone },
                  )}
                </p>
                {a.source === "manual" && (
                  <button
                    disabled={c.busy}
                    onClick={() =>
                      void c.save(async () => {
                        if (supabase)
                          await write("away_periods", "delete", {}, a.id);
                        else
                          c.demo((d) => {
                            d.away_periods = d.away_periods.filter(
                              (x) => x.id !== a.id,
                            );
                          });
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
        </Card>
        <Card
          title="Google Calendar"
          caption="Sync only out-of-office dates and times from your primary calendar."
          icon={<CalendarDays size={20} />}
        >
          {calendarResult === "error" && (
            <p role="alert">Google Calendar could not be connected.</p>
          )}
          {calendar.data ? (
            <button
              onClick={() =>
                void c.save(async () => {
                  await rpc("disconnect_calendar");
                  await calendar.refetch();
                })
              }
              disabled={c.busy}
            >
              Disconnect Calendar
            </button>
          ) : (
            <button
              onClick={connectCalendar}
              disabled={c.busy || calendar.isLoading || !supabase}
            >
              Connect Google Calendar
            </button>
          )}
          {!supabase && (
            <p className="muted">Calendar is unavailable in the demo.</p>
          )}
        </Card>
        <Card title="Export records" icon={<ArrowDownToLine size={20} />}>
          <div className="form-grid">
            <Field label="Records">
              <select
                value={range.kind}
                onChange={(e) => setRange({ ...range, kind: e.target.value })}
              >
                <option value="goals">Goals</option>
                <option value="logs">Daily logs</option>
              </select>
            </Field>
            <Field label="From">
              <input
                type="date"
                value={range.start}
                onChange={(e) => setRange({ ...range, start: e.target.value })}
              />
            </Field>
            <Field label="Through">
              <input
                type="date"
                value={range.end}
                onChange={(e) => setRange({ ...range, end: e.target.value })}
              />
            </Field>
          </div>
          <div className="actions">
            <button disabled={c.busy} onClick={() => exportRows("csv")}>
              <ArrowDownToLine size={16} /> Download CSV
            </button>
            <button disabled={c.busy} onClick={() => exportRows("xlsx")}>
              <ArrowDownToLine size={16} /> Download XLSX
            </button>
          </div>
        </Card>
      </div>
    </>
  );
}
