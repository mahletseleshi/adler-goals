"use client";
import Archive from "./archive";
import ArchiveSearch from "./archive-search";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  LayoutGrid,
  LockKeyhole,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Hash as Slack,
  Users,
  X,
} from "lucide-react";
import {
  day,
  demoWeek,
  currentWeek,
  policyFor,
  myDemo,
  seedDemo,
  type Data,
  type Member,
} from "./model";
import { demoKey, getProfile, loadData, rpc, supabase } from "./store";
import {
  ActionFeedback,
  err,
  Brand,
  Avatar,
  Card,
  type Context,
  Heading,
} from "./components";
import { Today, Logs } from "./daily-logs";
import { MyWeek, GoalDetail } from "./weekly-goals";
import { Team } from "./team-dashboard";
import { Approvals } from "./approvals-view";
import { Preferences } from "./preferences";
import { Admin } from "./admin-view";

const links = [
  ["today", "Today", LayoutGrid],
  ["week", "My Week", CalendarDays],
  ["team", "Team Dashboard", Users],
  ["logs", "Daily Logs", ClipboardList],
  ["approvals", "Approvals", ShieldCheck],
  ["settings", "Settings", Settings],
  ["admin", "Admin", LockKeyhole],
] as const;

function useClient() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
      }),
  );
  return client;
}

export default function Workspace({ screen }: { screen: string }) {
  const client = useClient();
  return (
    <QueryClientProvider client={client}>
      <App screen={screen} />
    </QueryClientProvider>
  );
}

function App({ screen }: { screen: string }) {
  const [profile, setProfile] = useState<Member | null | undefined>(undefined);
  const [params, setParams] = useState<URLSearchParams | null>(null);
  const [mobile, setMobile] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    bad: boolean;
  } | null>(null);
  useEffect(() => {
    setParams(new URLSearchParams(location.search));
    if (!supabase) {
      const saved = localStorage.getItem("adler-profile");
      setProfile(saved ? JSON.parse(saved) : myDemo);
      return;
    }
    const refresh = () =>
      void getProfile()
        .then(setProfile)
        .catch((e) => {
          setFeedback({ text: err(e), bad: true });
          setProfile(null);
        });
    refresh();
    const { data } = supabase.auth.onAuthStateChange(() =>
      setTimeout(refresh, 0),
    );
    return () => data.subscription.unsubscribe();
  }, []);
  const query = useQuery({
    queryKey: ["workspace", profile?.id],
    queryFn: loadData,
    enabled: !!profile && screen !== "signin",
  });
  const reload = query.refetch;
  const save = useCallback(
    async (fn: () => Promise<void>) => {
      if (saving.current) return false;
      saving.current = true;
      setBusy(true);
      setFeedback(null);
      try {
        await fn();
        await reload({ throwOnError: true });
        setFeedback({ text: "Saved", bad: false });
        return true;
      } catch (e) {
        setFeedback({ text: err(e), bad: true });
        return false;
      } finally {
        saving.current = false;
        setBusy(false);
      }
    },
    [reload],
  );
  const demo = (fn: (d: Data) => void) => {
    const raw = localStorage.getItem(demoKey);
    const draft = raw ? (JSON.parse(raw) as Data) : seedDemo();
    fn(draft);
    localStorage.setItem(demoKey, JSON.stringify(draft));
  };
  const signin = async () => {
    if (!supabase) {
      location.href = "/today/";
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "slack_oidc",
      options: { redirectTo: location.origin + "/today/" },
    });
    if (error) setFeedback({ text: error.message, bad: true });
  };
  if (profile === undefined || !params)
    return (
      <div className="center">
        <Brand />
        <p role="status">Loading workspace…</p>
      </div>
    );
  if (screen === "signin" || !profile)
    return (
      <div className="center">
        <div className="signin card">
          <Brand />
          <h1>Sign in to Adler Goals</h1>
          <p>
            {profile
              ? "Open your workspace."
              : "Use your invited Adler Slack account to continue. Ask your admin for access if your account is missing."}
          </p>
          <button className="primary" onClick={() => void signin()}>
            <Slack size={17} />{" "}
            {supabase ? "Continue with Slack" : "Open demo workspace"}
          </button>
          {feedback && <p role="alert">{feedback.text}</p>}
        </div>
      </div>
    );
  const selected = params.get("w");
  const w =
    selected &&
    /^\d{4}-\d{2}-\d{2}$/.test(selected) &&
    !Number.isNaN(Date.parse(selected))
      ? selected
      : null;
  const requestedDay = params.get("d");
  const selectedDay =
    requestedDay &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) &&
    !Number.isNaN(Date.parse(requestedDay))
      ? requestedDay
      : day(profile.timezone);
  const loaded = query.data;
  let body: ReactNode = (
    <div className="card placeholder" role="status">
      Loading workspace…
    </div>
  );
  if (query.error && !loaded)
    body = (
      <div className="card placeholder" role="alert">
        {err(query.error)} <button onClick={() => void reload()}>Retry</button>
      </div>
    );
  if (loaded) {
    const { data, away } = loaded;
    const weekStart = w || currentWeek(data.cycle_policies);
    const week =
      data.weeks.find((x) => x.week_start === weekStart) ||
      demoWeek(weekStart, policyFor(data.cycle_policies, weekStart));
    const plan = data.weekly_plans.find(
      (x) => x.week_id === week.id && x.member_id === profile.id,
    );
    const own = data.goals
      .filter((g) => g.plan_id === plan?.id)
      .sort((a, b) => a.priority - b.priority || a.position - b.position);
    const ctx: Context = {
      data,
      me: profile,
      week,
      plan,
      own,
      selectedDay,
      away,
      busy,
      save,
      demo,
      name: (id) =>
        data.members.find((x) => x.id === id)?.display_name || "Former member",
      profileChanged: (p) => {
        setProfile(p);
        if (!supabase) localStorage.setItem("adler-profile", JSON.stringify(p));
      },
      ensure: async () => {
        if (plan) return plan.id;
        if (supabase) return rpc<string>("ensure_plan", { w: weekStart });
        const id = weekStart + profile.id;
        demo((d) => {
          if (!d.weeks.some((x) => x.id === week.id)) d.weeks.push(week);
          if (!d.weekly_plans.some((x) => x.id === id))
            d.weekly_plans.push({
              id,
              week_id: week.id,
              member_id: profile.id,
              submitted: false,
              status_submitted: false,
              final: false,
            });
        });
        return id;
      },
    };
    if (screen === "today") body = <Today key={selectedDay} c={ctx} />;
    if (screen === "week") body = <MyWeek c={ctx} />;
    if (screen === "team") body = <Team c={ctx} />;
    if (screen === "logs") body = <Logs c={ctx} />;
    if (screen === "approvals") body = <Approvals c={ctx} />;
    if (screen === "settings") body = <Preferences c={ctx} />;
    if (screen === "admin") body = <Admin c={ctx} />;
    if (screen === "import")
      body = profile.is_admin ? (
        <>
          <a className="back" href="/admin/">
            <ArrowLeft size={16} /> Admin
          </a>
          <Heading
            title="Import history"
            subtitle="Preview and archive historical workbooks."
          />
          <Archive save={save} busy={busy} members={data.members} />
        </>
      ) : (
        <Card title="Admin access required">
          <p>Ask your workspace admin for access.</p>
        </Card>
      );
    if (screen === "records")
      body = (
        <>
          <Heading
            title="Historical archive"
            subtitle="Search released weekly goal and work log records."
          />
          <ArchiveSearch />
        </>
      );
    if (screen === "goal")
      body = (
        <GoalDetail
          c={ctx}
          goal={data.goals.find((g) => g.id === params.get("id"))}
        />
      );
  }
  const title =
    links.find((link) => link[0] === screen)?.[1] ||
    (screen === "import"
      ? "Import history"
      : screen === "records"
        ? "Historical archive"
        : "Goal details");
  const pending =
    loaded?.data.change_requests.filter(
      (r) =>
        r.state === "pending" &&
        (profile.approver || profile.delegate || r.requester_id === profile.id),
    ).length || 0;
  return (
    <div className="shell">
      <a className="sr-only focus:not-sr-only skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className={"sidebar " + (mobile ? "mobile-open" : "")}>
        <Brand />
        <div className="workspace-name">
          <span className="workspace-icon">A</span>
          <div>
            <b>Adler</b>
            <small>Company workspace</small>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {links
            .filter(([id]) => id !== "admin" || profile.is_admin)
            .map(([id, label, Icon]) => (
              <a
                key={id}
                className={screen === id ? "active" : ""}
                aria-current={screen === id ? "page" : undefined}
                href={"/" + id + "/"}
              >
                <Icon size={19} />
                <span>{label}</span>
                {id === "approvals" && pending > 0 && (
                  <small className="count">{pending}</small>
                )}
              </a>
            ))}
        </nav>
        <div className="side-bottom">
          {!supabase && (
            <div className="demo-label">
              <span /> Demo workspace
            </div>
          )}
          <div className="profile">
            <Avatar name={profile.display_name} />
            <div>
              <b>{profile.display_name}</b>
              <small>
                {profile.is_admin ? "Workspace admin" : "Team member"}
              </small>
            </div>
            {supabase && (
              <button
                className="icon"
                aria-label="Sign out"
                onClick={() =>
                  void supabase?.auth.signOut().then(() => {
                    location.href = "/signin/";
                  })
                }
              >
                <LogOut size={17} />
              </button>
            )}
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div>
            <button
              className="icon mobile-menu"
              aria-label="Toggle navigation"
              onClick={() => setMobile(!mobile)}
            >
              <Menu size={21} />
            </button>
            <span className="crumb">Workspace</span>
            <ChevronRight size={14} />
            <strong>{title}</strong>
          </div>
          <div>
            <a
              className="icon help"
              aria-label="Settings and workspace preferences"
              href="/settings/"
            >
              <CircleHelp size={20} />
            </a>
            <Avatar name={profile.display_name} />
          </div>
        </header>
        <main id="main-content">
          <ActionFeedback.Provider value={feedback}>
            {body}
          </ActionFeedback.Provider>
        </main>
      </div>
      {feedback && (
        <div
          role={feedback.bad ? "alert" : "status"}
          className={"toast " + (feedback.bad ? "error" : "")}
        >
          <span>{feedback.text}</span>
          <button
            className="icon"
            aria-label="Dismiss message"
            onClick={() => setFeedback(null)}
          >
            <X size={17} />
          </button>
        </div>
      )}
    </div>
  );
}
