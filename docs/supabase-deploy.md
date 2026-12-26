# Deploying the database and the payment functions

The **Supabase deploy** workflow ([`.github/workflows/supabase-deploy.yml`](../.github/workflows/supabase-deploy.yml))
updates the SchoolVault Supabase project (`awfcawylfjctjnlclpzh`) from this repository. It does two things:

1. **Database:** it runs the files in [`supabase/migrations/`](../supabase/migrations) that the
   database doesn't have yet, oldest first, and leaves alone the ones it already has.
2. **Edge Functions:** it deploys the payment functions `paystack-init`, `paystack-webhook` and
   `redeem-access-code`, with "Verify JWT" off.

It runs only when someone starts it, and it works from a phone: no computer or terminal needed.

## Once: add the access token

1. Sign in at <https://supabase.com/dashboard/account/tokens> and tap **Generate new token**.
   Name it `GitHub deploy` and copy it. Supabase shows it only once.
2. On GitHub, open the repository, then **Settings → Secrets and variables → Actions → New
   repository secret**. Name it `SUPABASE_ACCESS_TOKEN`, paste the token, then **Add secret**.

That's the only secret the workflow needs. The Supabase CLI uses the token to make itself a
temporary database login, so you don't need the database password.

The token can change every project in your Supabase account. Keep it only as a GitHub secret.
If it ever leaks, delete it on the same page and make a new one.

**If you'd rather use the database password** (optional): in the Supabase dashboard, tap
**Connect**, choose the **Session pooler** string, put your database password in it, and save it as
a second secret named `SUPABASE_DB_URL`. Don't use the "Direct connection" string, because GitHub's
servers can't reach it. Don't use the Transaction pooler (port 6543) either. The workflow checks
both and stops with a message if the string is wrong.

## Run it

1. On GitHub, open **Actions → Supabase deploy → Run workflow**.
2. The first time, leave **Apply the changes** off and tap **Run workflow**. This preview changes
   nothing. When it finishes, open the run: its summary page shows
   - which migration files the database already has and which are still to run;
   - any objects that are missing;
   - the Edge Functions deployed now, with their "Verify JWT" setting;
   - whether `PAYSTACK_SECRET_KEY` is set (its name only, never its value).
3. If the preview looks right, run it again with **Apply the changes** on.

Untick **Database migrations** or **Edge Functions** to do only one of the two.

This repository is public, so anyone can read its Actions logs. The workflow never prints a key,
a password or a row of data.

## What it does

### Migrations

Files run in the SQL Editor leave no record, so the Supabase CLI would try to run them again, and
some can't run twice: a later file widens the `feed_posts` view that an earlier one makes. So the
workflow:

1. Checks, read-only, which of the objects each file creates are already in the database:
   tables, views, functions, added columns, indexes, policies, triggers and named constraints.
   [`scripts/supabase-migrations.mjs`](../scripts/supabase-migrations.mjs) does this. A file
   counts as applied only when everything it creates is there.
2. Marks the files that are fully there as applied in the CLI's history
   (`supabase migration repair --status applied`). Nothing in them runs again.
3. Checks the CLI would run exactly the remaining files (`supabase db push --dry-run`), then runs
   them, oldest first (`supabase db push --include-all`). Each file runs in a single transaction:
   if one fails, nothing from it stays and it isn't recorded.
4. Checks every file is now there and recorded, lists the tables, and checks the Suggestions &
   App Reports room.

It stops before changing anything in two cases:
- A file still to run is older than one the database already has. Running it could put older
  definitions back.
- The history names a file this repository doesn't have.

`20261216120000_applicant_workspace.sql` keeps the `payment_transactions`, `access_codes` and
`user_entitlements` tables a project may already have, with their rows, and only adds columns.
`20261224120000_payment_status_and_isolation.sql` then makes those tables fit the app:
- `payment_transactions_status_check` allows every status the payment functions write:
  `pending`, `init_failed`, `failed`, `abandoned`, `reversed`, `success`, `amount_mismatch` and
  `paid_unknown_product`. An older rule that allowed only `pending`, `success` and `failed`
  stopped the functions' deploy. It would also have made fulfilment fail whenever Paystack took
  the wrong amount or the product was unknown.
- Each table gets an owner-only policy that every other policy must also pass. A student reads
  only their own payments and passes, and only the codes they bought or redeemed. Older policies
  that let everyone, anon or authenticated users in are removed, and students can only read the
  tables.
- A view over these tables that students can read runs with the reader's rights.

`20261225120000_keep_payments_on_account_delete.sql` makes deleting an account keep its payment
records, with the student removed (`ON DELETE SET NULL`). An older `ON DELETE CASCADE` link
deleted them with the account, and the delete failed for a student who had bought bulk codes,
since each code points at its payment. The new link has its own name,
`payment_transactions_user_fkey`, so the workflow sees the file still to run until it has run.

`20261226120000_applicant_orders_and_packs.sql` and `20261226130000_read_receipts_and_sponsored_ads.sql`
are Step 1 of the applicant packages: prices, verified past papers, orders, packs that stack,
codes that carry a package (each student chooses their exams when redeeming one), and tables for
verified accounts and ads. The new packages go in switched off, so students see no change until
they're put on sale. Old passes, codes and payments aren't touched. Before running them, run
[`supabase/checks/step1-before-deploy.sql`](../supabase/checks/step1-before-deploy.sql) in the SQL
Editor (it only reads). [docs/applicant-packages.md](applicant-packages.md) has the details, the
old-pass mapping and how to undo them.

`20261228120000_applicant_packages_step2.sql` is Step 2. It closes the question bank to direct
reads and writes, adds the jobs that copy ALOC papers into the bank once, adds the server reads
that check each student's packages, and adds checkout for packages and verified accounts. Nothing
goes on sale until the SQL in
[docs/applicant-packages-step2.md](applicant-packages-step2.md#turning-sales-on) is run. Deploy it
straight after merging: the app published from `main` reads questions through the `question-bank`
function, which the same run deploys.

`20261228130000_study_mode.sql` keeps each student's Study Mode with their account and has the
server refuse their campus posts, comments, likes, chats and friend requests while it's on (not
on a 5- or 10-minute break). It deletes nothing. `20261228140000_relationship_status.sql` adds an
optional relationship status to profiles; existing profiles start empty. Neither touches the
payment tables or the applicant packages.

Before it deploys the functions, the workflow checks again that no rule on those tables refuses
what the functions write. The summary of the migrations step, written before anything runs, lists
each older policy with what it allowed, so there's a record of what the file removes. It also
lists any function that runs with its owner's rights, reads these tables and can be called by
students, for you to check.

### Edge Functions

In the preview it only reports what's there now. With **Apply the changes** on, it does four things:

1. Checks that the database has every migration and that the payment tables are ready.
2. Deploys the three functions with `--no-verify-jwt`. [`supabase/config.toml`](../supabase/config.toml)
   says the same, so a deploy from a computer keeps it too.
3. Checks each function is active with "Verify JWT" off.
4. Sends four requests that change nothing (no sign-in, no Paystack signature). Each function has
   to turn them away with its own answer, which shows the new code is live.

## Left to do by hand

The workflow's summary page repeats these, and it marks the first one done when the secret is set.

1. **Add `PAYSTACK_SECRET_KEY`.** Supabase dashboard → **Edge Functions → Secrets** → add
   `PAYSTACK_SECRET_KEY` with your Paystack secret key: `sk_test_…` while testing, `sk_live_…` for
   real payments. Until it's there, the functions answer "Payments are still being set up" and
   take no payment. The webhook also uses this key to check that each call really comes from
   Paystack.
2. **Set the Paystack webhook.** Paystack dashboard → **Settings → API Keys & Webhooks** →
   **Webhook URL**. Set it for Test mode and for Live mode:
   `https://awfcawylfjctjnlclpzh.supabase.co/functions/v1/paystack-webhook`. Leave the Callback
   URL as it is, because each payment sends its own, back to the same function.
3. **Verify JWT: nothing to do.** It's off for these three functions, and the summary shows it.
   If you ever redeploy one from the dashboard, keep **Enforce JWT verification** off. Paystack
   doesn't send a Supabase token. `paystack-init` and `redeem-access-code` check the student's
   sign-in themselves, which also works with the project's new API keys.

The deploy replaces whatever versions of these three functions were there before. The new webhook
only fulfils payments that the new `paystack-init` started (their references begin with `sv_`).
It answers anything else with "ignored", so Paystack doesn't retry.

## Suggestions and bug reports

There's no `suggestions` table. Suggestions and bug reports are messages in `chat_messages` with
`room_id = 'suggestions'`. The `tag` column marks a feature suggestion or a bug report, and the
`area` column says which part of the app it's about. To read them in the SQL Editor:

```sql
select created_at, tag, area, body from public.chat_messages
where room_id = 'suggestions' and not hidden order by created_at desc;
```

## Campus maps

`20261220120000_campus_mapping.sql` turns on **PostGIS** and **pgRouting** (Supabase has both) in
the `extensions` schema; the workflow runs it like any other file. Missing or wrong places and paths
that students report are posted in the same room with `tag = 'map'`, and their details are in
`map_reports`. Places and paths students rated wrong wait for an admin: add yourself to
`app_admins` once (see [file 5 in the setup guide](social-setup.md)), then open
**Settings → Review campus maps** in the app.

## Links

`20261221120000_link_safety.sql` keeps payment, checkout and shortened links out of **Links &
directories**, `20261222120000_post_and_chat_link_rules.sql` keeps them out of feed posts,
comments, chat rooms and private chats too, and `20261223120000_profile_link_rules.sql` out of
campus profiles (name, About you, school name, faculty, department and level). The app refuses
them as the student types, and the database refuses them again on save. Only web addresses are
checked, so account numbers, prices, phone numbers and pickup spots always pass, and so do Google
Maps and WhatsApp links. Posts, messages and profiles saved before those files run are left as
they are; a profile's older link is checked only when the student changes that text.

Links still show as soon as they're added; nothing waits for approval. A link that 3 students
report is hidden, the student who shared it is told, and admins get a notification. Open
**Settings → Review links** in the app (as an admin, see above) to keep it or remove it.

To refuse another site, add it in the SQL Editor (its subdomains are covered too):

```sql
insert into public.link_rules (host, kind) values ('example.com', 'checkout');
```

Use `'shortener'` for a link shortener. Add the same site to `LINK_RULE_HOSTS` in
`src/services/social/validate.ts`, so the app warns before sending. The database checks new posts,
comments, messages, links and profiles, and edits to them.

## From a computer instead

The same steps with the Supabase CLI 3.x. `--remote` replaces 2.x's `--db-url` and
`--project-ref`. `--db-url` still works, but it's on its way out.

```sh
npx supabase@3.7.0 login
node scripts/supabase-migrations.mjs status --psql "$SUPABASE_DB_URL"   # what's applied, what's still to run
npx supabase@3.7.0 migration repair --status applied <versions it lists> --remote="$SUPABASE_DB_URL"
npx supabase@3.7.0 db push --include-all --remote="$SUPABASE_DB_URL"
node scripts/supabase-migrations.mjs verify --psql "$SUPABASE_DB_URL"
npx supabase@3.7.0 functions deploy paystack-init paystack-webhook redeem-access-code \
  --remote=awfcawylfjctjnlclpzh --use-api --no-verify-jwt
```
