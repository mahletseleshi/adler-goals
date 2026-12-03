import { createClient } from "npm:@supabase/supabase-js@2";

export const env = (key: string) => Deno.env.get(key) || "";
export const backend = createClient(
  env("SUPABASE_URL"),
  env("SUPABASE_SERVICE_ROLE_KEY"),
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);
export const appUrl = env("ADLER_APP_URL").replace(/\/$/, "");

export async function call<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await backend.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
