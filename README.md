# Adler Goals

Adler Goals is a static Next.js app with Supabase Auth, Postgres row-level security, and Edge Functions. It contains the weekly-goal workflow, team and meeting views, approval requests, daily logs, personal settings, delivery and audit views, and workbook preview and archive.

## Run locally

1. Use Node 24 and run `npm ci`.
2. Run `npm run dev` and open port 3000. The demo uses fictional data saved in this browser. Remove the `adler-goals-v1` and `adler-profile` site storage keys to reset it.
3. Run `npm test` for the supplied database assertions and app database checks, `npm run check:edge` for the Deno functions, and `npm run build` for the static export. Serve `out/` from port 3000 and run `npm run test:browser` with Linux Chromium, or set `CHROMIUM_PATH` to another installed Chromium. Set it to an empty string to use Playwright’s installed browser.

## Configure staging

1. Create a Supabase project and apply `supabase/migrations` in order with the Supabase CLI. The SQL auth stub is a test fixture and belongs outside Supabase.
2. Enable the Slack OIDC provider and add the site’s `/today/` URL to the allowed redirects. Create a separate Slack bot app for messages. For the bot, grant `chat:write` and `im:write`; invite it to the configured log and approval channels. Set the Slack action endpoint to `/functions/v1/slack-interactions` on the Supabase project.
3. Use `scripts/bootstrap.sql` to create the workspace and first invited admin. The allowed workspace ID, Slack user ID and verified email must all match the Slack OIDC identity. Sign in as the admin, then invite members and assign the company approver and teams. Use fictional accounts for the initial staging run.
4. Set the browser variables from `.env.example`. Only the Supabase publishable key goes in the static build. Run `npm run build` and deploy `out/` as Cloudflare static assets using `wrangler.toml`. The build writes Cloudflare headers with per-route CSP script hashes.
5. Configure Edge secrets and deploy `dispatch`, `slack-interactions`, `calendar-oauth`, and `calendar-sync`. Register the OAuth callback URL with Google. Enable the Calendar API. Use the Workspace Internal OAuth audience when available. Keep the encryption key stable for existing Calendar connections.
6. Record `adler_supabase_url` and `adler_dispatch_token` in Supabase Vault, then run `scripts/schedule.sql`. Verify a sent and a failed outbox row from Admin → Delivery. Set a weekly meeting time when its schedule is confirmed. Until then the final reminder has no deadline and stays off.

| Edge secret | Purpose |
| --- | --- |
| `ADLER_APP_URL` | HTTPS app origin |
| `ADLER_DISPATCH_TOKEN` | Random shared token for job endpoints, also in Vault |
| `SLACK_BOT_TOKEN` | Bot token for the configured test workspace |
| `SLACK_SIGNING_SECRET` | Slack interaction signature verification |
| `SLACK_LOG_CHANNEL`, `SLACK_APPROVAL_CHANNEL` | Channel IDs for the workspace |
| `RESEND_API_KEY`, `ADLER_EMAIL_FROM` | Optional fallback and preferred email delivery. Requires a verified sender domain |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google Calendar OAuth client |
| `ADLER_CALENDAR_KEY` | Base64-encoded random 32-byte AES-GCM key |

The Edge runtime supplies the project URL and service-role key. Keep each deployed app instance scoped to its configured Slack bot and channels.

## Current verification and release gates

- The SQL tests run in PGlite with a lightweight Supabase Auth fixture. Run the production migrations and repeat permission checks against an actual staging Supabase project before the pilot.
- Browser tests run against the fictional demo. Check Slack OAuth, interactive decisions, real outbox delivery, Resend fallback, Google out-of-office sync, and cron on staging. Use fictional Slack posts and verify that logs share only the plan or results, while exact times stay limited to the member and assigned reviewers.
- The workbook flow scans in a worker, reports basic XML repairs, preserves raw cells, skips duplicates on repeat, and supports sheet release and undo for unreleased batches. Released archive cells can be mapped individually or in bulk by sheet. Bulk mapping previews the content column, owner names, and target date before promoting in retry-safe transactions. Validate the source layouts and import report on private workbook copies before cutover.
- Set up encrypted backups outside Supabase and complete a restore drill on staging. For pilot rollback, unschedule `adler-dispatch` and `adler-calendar`, keep the old workbook official, and reconcile any records created during the pilot.
- Confirm the work-log script’s HR dependencies, ownership, retention, and privacy before retiring the old sheets. Performance and accessibility targets need production-like staging validation and pilot feedback.

The default week is Monday to Sunday in Asia/Seoul. It locks at Saturday 05:00 KST before the week. Initial status is due Sunday 05:00 KST within the week. Final is scheduled one hour before the configured meeting.
