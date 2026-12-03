import { createContext, useContext, useEffect, type ReactNode } from "react";
import {
  Activity,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  LockKeyhole,
  X,
} from "lucide-react";
import {
  adjacentWeek,
  dateLabel,
  initials,
  shift,
  statuses,
  type Data,
  type Goal,
  type Member,
  type Plan,
  type Week,
} from "./model";

const messages: Record<string, string> = {
  PLAN_LOCKED:
    "This week locked. Reopen the editor to request a change. Your edits are still here.",
  EMPTY_PLAN: "Add at least one goal before submitting.",
  REVIEW_INCOMPLETE:
    "Update each active goal to an eligible status before submitting.",
  SUBMIT_PLAN_FIRST: "Submit the plan before submitting its review.",
  NOTE_REQUIRED: "Enter a note to reject this request.",
  SELF_APPROVAL: "An eligible delegate must decide this request.",
  FORBIDDEN: "Your account does not have permission for this action.",
};

export const ActionFeedback = createContext<{
  text: string;
  bad: boolean;
} | null>(null);

export function err(error: unknown) {
  const value =
    (error as { message?: string })?.message ||
    "The action could not be saved.";
  return messages[value] || value;
}

export function Brand() {
  return (
    <div className="brand">
      <div className="brandmark">
        <Activity size={22} strokeWidth={2.5} />
      </div>
      <div>
        Adler Goals<small>WORKSPACE</small>
      </div>
    </div>
  );
}

export function Badge({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}

export function Avatar({ name }: { name: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function Card({
  title,
  caption,
  icon,
  action,
  children,
}: {
  title: string;
  caption?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="card-heading">
          {icon && <span className="section-icon">{icon}</span>}
          <div>
            <h2>{title}</h2>
            {caption && <p>{caption}</p>}
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Status({ value }: { value: Goal["status"] }) {
  return (
    <Badge
      tone={
        value === "o"
          ? "green"
          : value === "x" || value === "will_x"
            ? "amber"
            : value === "in_progress"
              ? "purple"
              : "default"
      }
    >
      {statuses[value]}
    </Badge>
  );
}

export function Deadline({ week, zone }: { week: Week; zone: string }) {
  const date = new Date(week.lock_at);
  const remaining = date.getTime() - Date.now();
  const closed = remaining <= 0;
  const hours = Math.floor(remaining / 3600000),
    minutes = Math.max(1, Math.floor((remaining % 3600000) / 60000));
  const stamp = (timeZone: string) =>
    new Intl.DateTimeFormat("en", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
      hourCycle: "h23",
    }).format(date);
  return (
    <div className="deadline">
      <LockKeyhole size={19} />
      <div>
        <strong>{closed ? "Plan locked" : "Plan lock deadline"}</strong>
        <p>
          {stamp(zone)}
          {zone !== week.timezone && " · " + stamp(week.timezone)}
          {!closed &&
            " · " + (hours ? hours + "h " : "") + minutes + "m remaining"}
        </p>
      </div>
    </div>
  );
}

export type Context = {
  data: Data;
  me: Member;
  week: Week;
  plan: Plan | undefined;
  own: Goal[];
  name: (id: string) => string;
  save: (fn: () => Promise<void>) => Promise<boolean>;
  demo: (fn: (d: Data) => void) => void;
  busy: boolean;
  ensure: () => Promise<string>;
  selectedDay: string;
  away: string[];
  profileChanged: (p: Member) => void;
};

export function WeekPicker({ c, route }: { c: Context; route: string }) {
  const w = c.week.week_start;
  const previous = adjacentWeek(c.data.cycle_policies, w, -1),
    next = adjacentWeek(c.data.cycle_policies, w, 1);
  return (
    <div className="date-nav">
      <a
        className="icon"
        aria-label="Previous week"
        href={`/${route}/?w=${previous}`}
      >
        <ChevronLeft size={18} />
      </a>
      <span>
        <CalendarDays size={16} />
        {dateLabel(w)} – {dateLabel(shift(next, -1))}
      </span>
      <a className="icon" aria-label="Next week" href={`/${route}/?w=${next}`}>
        <ChevronRight size={18} />
      </a>
    </div>
  );
}

export function Heading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const feedback = useContext(ActionFeedback);
  useEffect(() => {
    const dialog = document.getElementById(
      "editor-dialog",
    ) as HTMLDialogElement;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      id="editor-dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="modal-inner">
        <div className="section-line">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close dialog" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {feedback?.bad && (
          <p className="inline-error" role="alert">
            {feedback.text}
          </p>
        )}
        {children}
      </div>
    </dialog>
  );
}
