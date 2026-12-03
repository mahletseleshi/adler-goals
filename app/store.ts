import { createClient } from "@supabase/supabase-js";
import { type Data, type Member, seedDemo } from "./model";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createClient(url, key) : null;
export const demoKey = "adler-goals-v1";
export const tableNames = Object.keys(seedDemo()) as (keyof Data)[];
export async function loadData(): Promise<{ data: Data; away: string[] }> {
  const client = supabase;
  if (!client) {
    const cached = localStorage.getItem(demoKey);
    const data: Data = cached
      ? { ...seedDemo(), ...JSON.parse(cached) }
      : seedDemo();
    const now = new Date().toISOString();
    return {
      data,
      away: data.away_periods
        .filter((a) => a.starts_at <= now && a.ends_at > now)
        .map((a) => a.member_id),
    };
  }
  const pairs = await Promise.all(
    tableNames.map(async (table) => {
      const rows: unknown[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client
          .from(table)
          .select(
            table === "members"
              ? "id,org_id,display_name,timezone,active"
              : "*",
          )
          .order(
            (
              {
                team_members: "team_id",
                team_weeks: "team_id",
                goal_collaborators: "goal_id",
                work_sessions: "log_id",
                reviewer_assignments: "reviewer_id",
              } as Record<string, string>
            )[table] || "id",
          )
          .range(offset, offset + 499);
        if (error) throw error;
        rows.push(...(data || []));
        if ((data?.length || 0) < 500) break;
      }
      return [table, rows];
    }),
  );
  const { data: away, error } = await client.rpc("away_now");
  if (error) throw error;
  return {
    data: Object.fromEntries(pairs) as Data,
    away: (away || []).map((a: { member_id: string }) => a.member_id),
  };
}
export async function rpc<T = unknown>(
  name: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!supabase) throw new Error("This action requires Supabase.");
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data as T;
}
export async function write(
  table: keyof Data,
  action: "insert" | "update" | "delete" | "upsert",
  values: Record<string, unknown>,
  id?: string,
) {
  if (!supabase) throw new Error("This action requires Supabase.");
  const query = supabase.from(table);
  const result =
    action === "insert"
      ? await query.insert(values)
      : action === "upsert"
        ? await query.upsert(values)
        : action === "delete"
          ? await query.delete().eq("id", id!)
          : await query.update(values).eq("id", id!);
  if (result.error) throw result.error;
}
export async function getProfile(): Promise<Member | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return null;
  await rpc("link_slack_invitation");
  return rpc<Member | null>("app_profile");
}
