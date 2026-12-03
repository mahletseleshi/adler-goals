import { useState } from "react";
import { ArrowRight, ChevronDown, Flag, ListChecks, Users } from "lucide-react";
import { statuses, type Goal } from "./model";
import { supabase, write } from "./store";
import {
  Badge,
  Avatar,
  Card,
  Field,
  Status,
  type Context,
  WeekPicker,
  Heading,
  Modal,
} from "./components";

export function Team({ c }: { c: Context }) {
  const [filters, setFilters] = useState({
    owner_id: "",
    priority: "",
    status: "",
    health: "",
    project: "",
  });
  const [meeting, setMeeting] = useState(false);
  const [item, setItem] = useState(0);
  const [closed, setClosed] = useState<string[]>([]);
  const [detail, setDetail] = useState<Goal>();
  const [teamEdit, setTeamEdit] = useState<{
    id: string;
    health: string;
    agenda: string;
  } | null>(null);
  const plans = c.data.weekly_plans.filter((p) => p.week_id === c.week.id);
  const goals = c.data.goals.filter(
    (g) => plans.some((p) => p.id === g.plan_id) && !g.dropped_at,
  );
  const visible = goals.filter((g) =>
    Object.entries(filters).every(
      ([k, v]) => !v || String(g[k as keyof Goal]) === v,
    ),
  );
  const agendas = [
    ...c.data.team_weeks
      .filter((t) => t.week_id === c.week.id && t.agenda)
      .map((t) => ({
        title: t.agenda!,
        by: c.data.teams.find((x) => x.id === t.team_id)?.name,
      })),
    ...visible
      .filter((g) => g.agenda_note)
      .map((g) => ({ title: g.agenda_note!, by: c.name(g.owner_id) })),
  ];
  const blockers = visible.filter((g) =>
    ["red", "yellow"].includes(g.health || ""),
  );
  const groups = [
    ...c.data.teams,
    { id: "unassigned", name: "Unassigned", dri_id: null },
  ];
  const primaryTeam = (id: string) =>
    c.data.team_members.find((t) => t.member_id === id && t.is_primary)
      ?.team_id || "unassigned";
  return (
    <>
      <Heading
        title={meeting ? "Weekly meeting" : "Team Dashboard"}
        subtitle={
          meeting
            ? "Review agenda items and blockers together."
            : "Scan goals, submissions, and blockers across the workspace."
        }
        action={<WeekPicker c={c} route="team" />}
      />
      <div className="toolbar">
        <div className="actions">
          <Badge tone="purple">{goals.length} goals</Badge>
          <Badge tone="green">
            {plans.filter((p) => p.submitted).length} submitted
          </Badge>
          <Badge tone="amber">{blockers.length} red or yellow</Badge>
        </div>
        <button
          className={meeting ? "" : "primary"}
          onClick={() => setMeeting(!meeting)}
        >
          {meeting ? "Dashboard view" : "Meeting view"}
        </button>
      </div>
      {!meeting && (
        <div className="filters card">
          {(
            [
              [
                "owner_id",
                "Person",
                c.data.members.map((m) => [m.id, m.display_name]),
              ],
              [
                "priority",
                "Priority",
                [
                  ["0", "P0"],
                  ["1", "P1"],
                  ["2", "P2"],
                ],
              ],
              ["status", "Status", Object.entries(statuses)],
              [
                "health",
                "Health",
                [
                  ["green", "Green"],
                  ["yellow", "Yellow"],
                  ["red", "Red"],
                ],
              ],
              [
                "project",
                "Project",
                [
                  ...new Set(
                    goals.flatMap((g) => (g.project ? [g.project] : [])),
                  ),
                ].map((p) => [p, p]),
              ],
            ] as [keyof typeof filters, string, string[][]][]
          ).map(([key, label, options]) => (
            <Field key={key} label={label}>
              <select
                value={filters[key]}
                onChange={(e) =>
                  setFilters({ ...filters, [key]: e.target.value })
                }
              >
                <option value="">All</option>
                {options.map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      )}
      {meeting && (
        <div className="stack">
          <Card
            title="Agenda"
            icon={<ListChecks size={19} />}
            action={
              agendas.length > 0 && (
                <button
                  disabled={agendas.length === 1}
                  onClick={() => setItem((item + 1) % agendas.length)}
                >
                  Next item
                </button>
              )
            }
          >
            {agendas.length ? (
              <div className="meeting-item">
                <h3>{agendas[item % agendas.length].title}</h3>
                <p>{agendas[item % agendas.length].by}</p>
              </div>
            ) : (
              <p className="muted">No agenda items for this week.</p>
            )}
          </Card>
          <Card title="Blockers" icon={<Flag size={19} />}>
            {blockers.length ? (
              blockers.map((g) => (
                <button
                  className="carry"
                  key={g.id}
                  onClick={() => setDetail(g)}
                >
                  {g.title} · {g.health}
                </button>
              ))
            ) : (
              <p className="muted">No red or yellow goals.</p>
            )}
          </Card>
        </div>
      )}
      <div className="stack team-stack">
        {groups.map((t) => {
          const rows = visible.filter((g) => primaryTeam(g.owner_id) === t.id);
          const members = c.data.members.filter(
            (m) =>
              primaryTeam(m.id) === t.id &&
              (!filters.owner_id || m.id === filters.owner_id),
          );
          if (t.id === "unassigned" && !members.length) return null;
          const summary = c.data.team_weeks.find(
            (s) => s.team_id === t.id && s.week_id === c.week.id,
          );
          return (
            <Card
              key={t.id}
              title={t.name}
              caption={summary?.agenda || undefined}
              icon={<Users size={19} />}
              action={
                <div className="actions">
                  {summary?.health && (
                    <Badge
                      tone={summary.health === "green" ? "green" : "amber"}
                    >
                      {summary.health}
                    </Badge>
                  )}
                  {t.dri_id === c.me.id && (
                    <button
                      onClick={() =>
                        setTeamEdit({
                          id: t.id,
                          health: summary?.health || "",
                          agenda: summary?.agenda || "",
                        })
                      }
                    >
                      Edit team update
                    </button>
                  )}
                  <button
                    className="icon"
                    aria-label={
                      closed.includes(t.id) ? "Expand team" : "Collapse team"
                    }
                    aria-expanded={!closed.includes(t.id)}
                    onClick={() =>
                      setClosed(
                        closed.includes(t.id)
                          ? closed.filter((id) => id !== t.id)
                          : [...closed, t.id],
                      )
                    }
                  >
                    <ChevronDown size={18} />
                  </button>
                </div>
              }
            >
              {!closed.includes(t.id) && (
                <>
                  <div className="members-row">
                    {members.map((m) => (
                      <span key={m.id}>
                        <Avatar name={m.display_name} />
                        {m.display_name}{" "}
                        <Badge>
                          {plans.find((p) => p.member_id === m.id)?.submitted
                            ? "Submitted"
                            : "Draft"}
                        </Badge>
                        {c.away.includes(m.id) && (
                          <Badge tone="amber">Away</Badge>
                        )}
                      </span>
                    ))}
                  </div>
                  <div className="goal-list">
                    {rows.map((g) => (
                      <div className="goal-row" key={g.id}>
                        <Badge>P{g.priority}</Badge>
                        <div>
                          <button
                            className="text-link"
                            onClick={() => setDetail(g)}
                          >
                            {g.title}
                          </button>
                          <p>
                            {c.name(g.owner_id)}
                            {g.project ? " · " + g.project : ""}
                          </p>
                        </div>
                        <Status value={g.status} />
                        {g.health && (
                          <Badge
                            tone={g.health === "green" ? "green" : "amber"}
                          >
                            {g.health}
                          </Badge>
                        )}
                      </div>
                    ))}
                  </div>
                  {!rows.length && <p className="muted">No matching goals.</p>}
                </>
              )}
            </Card>
          );
        })}
      </div>
      {detail && (
        <Modal title={detail.title} close={() => setDetail(undefined)}>
          <p>{detail.details || "No details added."}</p>
          <p>
            {c.name(detail.owner_id)} · P{detail.priority} ·{" "}
            {statuses[detail.status]}
          </p>
          {detail.progress_note && <p>{detail.progress_note}</p>}
          <a className="card-link" href={"/goal/?id=" + detail.id}>
            Open goal details <ArrowRight size={15} />
          </a>
        </Modal>
      )}
      {teamEdit && (
        <Modal title="Team health and agenda" close={() => setTeamEdit(null)}>
          <Field label="Health">
            <select
              value={teamEdit.health}
              onChange={(e) =>
                setTeamEdit({ ...teamEdit, health: e.target.value })
              }
            >
              <option value="">No health set</option>
              {["green", "yellow", "red"].map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
          </Field>
          <Field label="Agenda">
            <textarea
              value={teamEdit.agenda}
              onChange={(e) =>
                setTeamEdit({ ...teamEdit, agenda: e.target.value })
              }
            />
          </Field>
          <button
            className="primary"
            disabled={c.busy}
            onClick={() =>
              void c
                .save(async () => {
                  const health = teamEdit.health || null,
                    agenda = teamEdit.agenda || null;
                  if (supabase) {
                    await c.ensure();
                    const { data, error } = await supabase
                      .from("weeks")
                      .select("id")
                      .eq("week_start", c.week.week_start)
                      .single();
                    if (error) throw error;
                    await write("team_weeks", "upsert", {
                      team_id: teamEdit.id,
                      week_id: data.id,
                      health,
                      agenda,
                    });
                  } else
                    c.demo((d) => {
                      d.team_weeks = d.team_weeks.filter(
                        (t) =>
                          t.team_id !== teamEdit.id || t.week_id !== c.week.id,
                      );
                      d.team_weeks.push({
                        team_id: teamEdit.id,
                        week_id: c.week.id,
                        health,
                        agenda,
                      });
                    });
                })
                .then((ok) => {
                  if (ok) setTeamEdit(null);
                })
            }
          >
            Save team update
          </button>
        </Modal>
      )}
    </>
  );
}
