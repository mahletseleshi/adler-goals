-- Run as a Supabase owner after creating the project URL and dispatch token
-- secrets in Vault as adler_supabase_url and adler_dispatch_token.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('adler-dispatch', '* * * * *', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name='adler_supabase_url'),'/') || '/functions/v1/dispatch',
    headers := jsonb_build_object('Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='adler_dispatch_token')),
    timeout_milliseconds := 120000);
$job$);

select cron.schedule('adler-calendar', '*/10 * * * *', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name='adler_supabase_url'),'/') || '/functions/v1/calendar-sync',
    headers := jsonb_build_object('Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='adler_dispatch_token')),
    timeout_milliseconds := 120000);
$job$);
