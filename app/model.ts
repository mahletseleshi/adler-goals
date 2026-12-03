export const statuses = {
  not_started: "Not started",
  in_progress: "In progress",
  will_o: "Will be O",
  will_x: "Will be X",
  o: "O · Achieved",
  x: "X · Not achieved",
};
export const results = {
  pending: "Pending",
  ing: "Ing",
  o: "O · Achieved",
  x: "X · Not achieved",
};
export type Goal = {
  id: string;
  owner_id: string;
  plan_id: string;
  title: string;
  details: string | null;
  priority: number;
  project: string | null;
  due_date: string | null;
  effort_hours: number | null;
  status: keyof typeof statuses;
  health: string | null;
  progress_note: string | null;
  success_factors: string | null;
  miss_reason: string | null;
  corrective_action: string | null;
  agenda_note: string | null;
  dropped_at: string | null;
  position: number;
  carried_from_id?: string | null;
  collaborator_ids?: string[];
  updated_at?: string;
  edited_after_final?: boolean;
};
export type Member = {
  id: string;
  org_id: string;
  display_name: string;
  timezone: string;
  is_admin?: boolean;
  approver?: boolean;
  delegate?: boolean;
  reminder_channel?: string;
  usual_start?: string;
  workdays?: number[];
  quiet_from?: string | null;
  quiet_to?: string | null;
  active?: boolean;
  long_term_goals?: string | null;
};
export type Week = {
  id: string;
  week_start: string;
  lock_at: string;
  status_due_at: string;
  final_due_at: string | null;
  timezone: string;
  meeting_link?: string | null;
  meeting_at?: string | null;
};
export type CyclePolicy = {
  id: string;
  effective_from: string;
  week_start_isodow: number;
  lock_offset_days: number;
  lock_time: string;
  status_offset_days: number;
  status_time: string;
  meeting_offset_days: number | null;
  meeting_time: string | null;
  meeting_link: string | null;
  final_lead_minutes: number;
};
export type Plan = {
  id: string;
  week_id: string;
  member_id: string;
  submitted: boolean;
  status_submitted: boolean;
  final: boolean;
};
export type Task = {
  id: string;
  log_id: string;
  body: string;
  goal_id: string | null;
  result: keyof typeof results;
  result_note: string | null;
  position: number;
  carried_from_id?: string | null;
};
export type Log = {
  id: string;
  member_id: string;
  work_date: string;
  timezone?: string;
  state: "draft" | "open" | "closed";
  objectives: string | null;
  improvement: string | null;
  notes: string | null;
  long_term_goals: string | null;
};
export type Change = {
  id: string;
  goal_id: string | null;
  plan_id: string;
  requester_id: string;
  kind: string;
  reason: string;
  proposed: Partial<Goal>;
  state: string;
  created_at: string;
  decision_note?: string | null;
  before_values?: Partial<Goal> | null;
  self_approved?: boolean;
};
export type Data = {
  cycle_policies: CyclePolicy[];
  members: Member[];
  weeks: Week[];
  weekly_plans: Plan[];
  goals: Goal[];
  daily_logs: Log[];
  log_tasks: Task[];
  change_requests: Change[];
  teams: { id: string; name: string; dri_id: string | null }[];
  team_members: { team_id: string; member_id: string; is_primary: boolean }[];
  team_weeks: {
    team_id: string;
    week_id: string;
    health: string | null;
    agenda: string | null;
  }[];
  goal_comments: {
    id: string;
    goal_id: string;
    author_id: string;
    body: string;
    created_at: string;
  }[];
  goal_revisions: {
    id: string;
    goal_id: string;
    actor_id: string;
    before: Partial<Goal> | null;
    after: Partial<Goal>;
    created_at: string;
    change_request_id?: string | null;
  }[];
  goal_evidence: {
    id: string;
    goal_id: string;
    url: string;
    label: string | null;
  }[];
  goal_collaborators: { goal_id: string; member_id: string }[];
  away_periods: {
    id: string;
    member_id: string;
    starts_at: string;
    ends_at: string;
    source: string;
  }[];
  work_sessions: {
    log_id: string;
    started_at: string;
    ended_at: string | null;
    edited: boolean;
  }[];
  reviewer_assignments: { reviewer_id: string; employee_id: string }[];
};
export const myDemo: Member = {
  id: "maya",
  org_id: "adler",
  display_name: "Maya Chen",
  timezone: "Africa/Addis_Ababa",
  approver: true,
  is_admin: true,
  reminder_channel: "slack",
};
export function day(zone: string, value = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}
export function shift(date: string, days: number) {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function monday() {
  const date = day("Asia/Seoul");
  return shift(date, -((new Date(date).getUTCDay() + 6) % 7));
}
export function dateLabel(
  value: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
) {
  return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(
    new Date(value + "T12:00:00Z"),
  );
}
export function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}
export const emptyGoal = {
  title: "",
  details: null,
  priority: 1,
  project: null,
  due_date: null,
  effort_hours: null,
  status: "not_started",
  health: null,
  progress_note: null,
  success_factors: null,
  miss_reason: null,
  corrective_action: null,
  agenda_note: null,
  dropped_at: null,
  position: 0,
} satisfies Omit<Goal, "id" | "owner_id" | "plan_id">;
export const lockedFields = [
  "title",
  "details",
  "priority",
  "project",
  "due_date",
  "effort_hours",
] as const;
export function policyFor(policies: CyclePolicy[], date: string) {
  return policies
    .filter((p) => p.effective_from <= date)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
}
export function isWeekStart(policies: CyclePolicy[], date: string) {
  const day = new Date(date + "T12:00:00Z").getUTCDay() || 7;
  return day === (policyFor(policies, date)?.week_start_isodow || 1);
}
export function adjacentWeek(
  policies: CyclePolicy[],
  week: string,
  direction: number,
) {
  for (let i = 1; i <= 14; i++) {
    const candidate = shift(week, i * direction);
    if (isWeekStart(policies, candidate)) return candidate;
  }
  return shift(week, 7 * direction);
}
export function currentWeek(policies: CyclePolicy[]) {
  const today = day("Asia/Seoul");
  return isWeekStart(policies, today)
    ? today
    : adjacentWeek(policies, today, -1);
}
export function demoWeek(w: string, policy?: CyclePolicy): Week {
  const asKst = (offset: number, time: string) =>
    new Date(
      shift(w, offset) + "T" + time.slice(0, 5) + ":00+09:00",
    ).toISOString();
  if (policy) {
    const meeting =
      policy.meeting_offset_days !== null && policy.meeting_time
        ? asKst(policy.meeting_offset_days, policy.meeting_time)
        : null;
    return {
      id: w,
      week_start: w,
      timezone: "Asia/Seoul",
      lock_at: asKst(policy.lock_offset_days, policy.lock_time),
      status_due_at: asKst(policy.status_offset_days, policy.status_time),
      meeting_at: meeting,
      meeting_link: policy.meeting_link,
      final_due_at: meeting
        ? new Date(
            Date.parse(meeting) - policy.final_lead_minutes * 60000,
          ).toISOString()
        : null,
    };
  }
  return {
    id: w,
    week_start: w,
    timezone: "Asia/Seoul",
    lock_at: shift(w, -3) + "T20:00:00Z",
    status_due_at: shift(w, 5) + "T20:00:00Z",
    final_due_at: null,
  };
}
export function seedDemo(): Data {
  const w = monday(),
    today = day(myDemo.timezone);
  const members = [
    myDemo,
    ...[
      ["jun", "Jun Park"],
      ["leah", "Leah Morgan"],
      ["dan", "Daniel Kim"],
    ].map(([id, display_name]) => ({
      ...myDemo,
      id,
      display_name,
      is_admin: false,
      approver: false,
    })),
  ];
  const weeks = [demoWeek(shift(w, -7)), demoWeek(w), demoWeek(shift(w, 7))];
  const weekly_plans = weeks.flatMap((week) =>
    members.map((m) => ({
      id: week.id + m.id,
      week_id: week.id,
      member_id: m.id,
      submitted: week.id === w,
      status_submitted: false,
      final: false,
    })),
  );
  const goals: Goal[] = [
    {
      ...emptyGoal,
      id: "g1",
      plan_id: w + "maya",
      owner_id: "maya",
      title: "Finalize onboarding designs",
      project: "Product design",
      priority: 0,
      status: "in_progress",
      health: "green",
      details: "Finalize the first-run flow and prepare design handoff.",
    },
    {
      ...emptyGoal,
      id: "g2",
      plan_id: w + "maya",
      owner_id: "maya",
      title: "Run 3 usability sessions",
      project: "Research",
      status: "not_started",
      health: "yellow",
      position: 1,
    },
    {
      ...emptyGoal,
      id: "g3",
      plan_id: w + "maya",
      owner_id: "maya",
      title: "Update component documentation",
      project: "Design systems",
      priority: 2,
      status: "o",
      success_factors: "Reviewed with engineering.",
      health: "green",
      position: 2,
    },
    {
      ...emptyGoal,
      id: "g4",
      plan_id: w + "jun",
      owner_id: "jun",
      title: "Ship navigation accessibility fixes",
      project: "Product design",
      priority: 0,
      status: "will_x",
      miss_reason: "Waiting on keyboard QA.",
      health: "yellow",
      agenda_note: "Confirm keyboard QA coverage",
    },
    {
      ...emptyGoal,
      id: "g5",
      plan_id: w + "leah",
      owner_id: "leah",
      title: "Prepare interview discussion guide",
      project: "Research",
      status: "in_progress",
      health: "green",
    },
    {
      ...emptyGoal,
      id: "g6",
      plan_id: w + "dan",
      owner_id: "dan",
      title: "Review release readiness",
      project: "Operations",
      status: "in_progress",
    },
    {
      ...emptyGoal,
      id: "g7",
      plan_id: shift(w, -7) + "maya",
      owner_id: "maya",
      title: "Audit handoff templates",
      status: "x",
      miss_reason: "Release took priority.",
      corrective_action: "Reserve a review slot.",
    },
  ];
  return {
    cycle_policies: [],
    members,
    weeks,
    weekly_plans,
    goals,
    daily_logs: [
      {
        id: "demo-today",
        member_id: "maya",
        work_date: today,
        state: "draft",
        objectives: "",
        improvement: "",
        notes: "",
        long_term_goals: "",
      },
      {
        id: "demo-prev",
        member_id: "maya",
        work_date: shift(today, -1),
        state: "closed",
        objectives: "Prepare the design handoff",
        improvement: "",
        notes: "",
        long_term_goals: "",
      },
    ],
    log_tasks: [
      {
        id: "t1",
        log_id: "demo-today",
        body: "Review onboarding flow with engineering",
        goal_id: "g1",
        result: "pending",
        result_note: null,
        position: 0,
      },
      {
        id: "t2",
        log_id: "demo-today",
        body: "Prepare interview prompts",
        goal_id: "g2",
        result: "pending",
        result_note: null,
        position: 1,
      },
      {
        id: "t3",
        log_id: "demo-prev",
        body: "Collect handoff feedback",
        goal_id: null,
        result: "ing",
        result_note: null,
        position: 0,
      },
    ],
    teams: [
      { id: "design", name: "Product Design", dri_id: "maya" },
      { id: "ops", name: "Operations", dri_id: "dan" },
    ],
    team_members: members.map((m) => ({
      team_id: m.id === "dan" ? "ops" : "design",
      member_id: m.id,
      is_primary: true,
    })),
    team_weeks: [],
    change_requests: [
      {
        id: "r1",
        goal_id: "g4",
        plan_id: w + "jun",
        requester_id: "jun",
        kind: "edit",
        reason: "The release depends on keyboard QA completing first.",
        proposed: { title: "Complete navigation fixes and keyboard QA" },
        state: "pending",
        created_at: new Date().toISOString(),
      },
    ],
    goal_comments: [],
    goal_revisions: [],
    goal_evidence: [],
    goal_collaborators: [],
    away_periods: [],
    work_sessions: [],
    reviewer_assignments: [],
  };
}

export function applyDemoAssignments(
  data: Data,
  goal: Goal,
  owner: string,
  collaborators: string[],
) {
  const current = data.weekly_plans.find((p) => p.id === goal.plan_id);
  if (!current) throw new Error("The goal's week is unavailable.");
  let target = data.weekly_plans.find(
    (p) => p.week_id === current.week_id && p.member_id === owner,
  );
  if (!target) {
    target = {
      id: crypto.randomUUID(),
      week_id: current.week_id,
      member_id: owner,
      submitted: false,
      status_submitted: false,
      final: false,
    };
    data.weekly_plans.push(target);
  }
  const next = { ...goal, owner_id: owner, plan_id: target.id };
  data.goals = data.goals.filter((g) => g.id !== goal.id).concat(next);
  data.goal_collaborators = data.goal_collaborators
    .filter((row) => row.goal_id !== goal.id)
    .concat(
      collaborators
        .filter((member) => member !== owner)
        .map((member_id) => ({ goal_id: goal.id, member_id })),
    );
  return next;
}
