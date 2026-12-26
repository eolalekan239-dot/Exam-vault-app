# Applicant packages: Step 2 (server checks, the shared bank and checkout)

Step 2 finishes the applicant packages that [Step 1](applicant-packages.md) added to the
database. It moves every past-question read to the server, copies real ALOC papers into the
shared bank once for everyone, and adds the checkout, codes and redemption screens.

- Migration: [`20261228120000_applicant_packages_step2.sql`](../supabase/migrations/20261228120000_applicant_packages_step2.sql)
- Edge Functions: `question-bank` (new), `paystack-init`, `paystack-webhook` and
  `redeem-access-code` (rewritten), with shared code in `supabase/functions/_shared/`
- App: the drill, practice, Mistake Vault and Points Calculator screens read through
  `question-bank`; new screens to choose a package, buy codes, keep a code for a student and
  request a verified account; an admin screen, **Settings → Question bank**.

**Nothing goes on sale by itself.** Packages and verified accounts stay off sale until you run
the SQL in [Turning sales on](#turning-sales-on). Until then the app keeps selling the older
passes, exactly as now.

## What the server checks

Every paid read is decided in the database from the student's sign-in, never from the app:

- **Sign-in.** Each function checks the token itself with Supabase Auth (`verify_jwt` is off in
  `supabase/config.toml` so a refusal comes back in words the app can show). No token, a bad
  one or an expired one gets nothing.
- **What they hold.** A set is served only from an active, unexpired pack or an older pass.
- **Exact scope.** Exam, subject and year must all be in the pack. A missing year means "only
  the years I bought", never every year. A year, subject or exam they didn't buy is refused
  (`not_covered`); so is the UTME mock without the Complete package (`needs_complete`) or with a
  subject it doesn't cover (`subject_not_owned`).
- **What each package opens.** An exam package opens questions and worked solutions for its
  chosen subjects and years only. The timed CBT, the 180-question UTME mock, the Mistake Vault
  and the Points Calculator need the Complete Applicant Package (or an older pass that had them).
- **The free drill.** One 10-question drill a day across all subjects. The server picks the
  questions (the app can no longer name them) and shows worked solutions on the first two.
- **`x-sv-client`.** The app sends it with every call (`app/1.0.0 android`, `store/…`, `web/…`).
  It is only recorded with orders, for reports. Nothing is allowed or refused because of it.

**The bank is closed to direct access.** Students can no longer select from
`applicant_questions` or call the old RPCs that returned answers. The only ways in are
`applicant_pack` (a pack's exact scope), `applicant_free_drill` (the server's pick) and
`applicant_utme_mock` (Complete package only). Students can't insert, change or delete bank
questions either: questions SchoolVault AI writes in a drill, and lecturer uploads, go to
`applicant_question_submissions` as `pending` for a reviewer to approve or reject.

Hiding a button in the app isn't what protects any of this. The checks above run in the
database whatever app, version or tool sends the request.

## The ALOC key

The app no longer contains an ALOC key, and students no longer add their own. ALOC is called
only by the Edge Functions, with the secret `ALOC_ACCESS_TOKEN`. Errors and logs never include
it.

**If `EXPO_PUBLIC_ALOC_TOKEN` was ever set** (in `.env`, in EAS environment variables, or in a
build or Expo Go update you published), anyone with that build can read it. Change the token on
aloc.com.ng, put the new one only in the Edge Function secrets, and delete
`EXPO_PUBLIC_ALOC_TOKEN` from EAS (expo.dev → your project → Environment variables).

## Verified papers and the shared bank

**Which papers are real.** `applicant_papers` lists every exam, subject and year that is a genuine
past paper. Packages and codes can only be bought or redeemed for those years. To fill it:

1. In the app, open **Settings → Question bank** (shown to admins only).
2. Tap **Read ALOC's list** for JAMB/UTME, WAEC and NECO. The function reads ALOC's subject
   list and the question count for each year, and records every paper with at least 20
   questions (`verified_by = 'aloc'`). Smaller ones are left out.
3. Post-UTME is listed but never recorded by itself. Check each paper, then add the genuine ones
   in the Supabase Table Editor (`applicant_papers`, `verified_by = 'admin'`). Then set
   `available` to true for `POST_UTME` in `applicant_package_exams`. A rule refuses that while it
   has no verified papers.

IJMB, JUPEB and Direct Entry stay "Not available yet" for paid packages: there are no genuine
dated papers for them. Their AI drills and points calculators keep working.

**One copy for everyone.** The first time a student needs a paper (after paying, after redeeming
a code, or when opening a set), the function claims a lease on it in `aloc_fetch_jobs`. It then
copies the paper from ALOC page by page into `applicant_questions` and marks each question
checked (`verified_at`). Others asking at the same moment are told it's being prepared. Everyone
afterwards reads the bank's copy: ALOC isn't asked again.

- A copy that stops part-way (a timeout, a lost lease) carries on from its last page.
- A failure waits and is tried again, longer each time (`next_attempt_at`).
- A paper ALOC turns out to have no questions for is withdrawn (`withdrawn_at`), so nobody else
  can buy it. Packs already sold show it as withdrawn: contact the student and refund or swap.
- After payment and after redemption, the functions start preparing the pack's papers in the
  background. **Get my papers ready** in the app does the same.

Questions copied before Step 2 have no `verified_at` and are served to nobody. They're checked
when their paper is next copied from ALOC. Older pass holders get checked questions of any exam,
subject and year.

[`supabase/checks/step2-coverage.sql`](../supabase/checks/step2-coverage.sql) shows, read-only,
what the bank holds: exams and whether they're open, verified papers by subject and year, checked
and unchecked questions, copy jobs and their errors, the review queue, and what's on sale. Paste
it into Supabase → SQL Editor and press Run. Run it there, not in GitHub Actions: this
repository's Actions logs are public.

## Checkout, codes and redemption

**Prices** (worked out on the server; the app only shows them):

| Product | Price | Bulk codes: 10+ / 20+ / 50+ each |
|---|---|---|
| Complete Applicant Package (`applicant_complete`) | ₦2,500 | ₦2,400 / ₦2,300 / ₦2,250 |
| Exam Packages: JAMB, WAEC, NECO, Post-UTME (`exam_package_*`) | ₦1,150 | ₦1,050 / ₦950 / ₦900 |
| Verified User (`verified_user`) | ₦30,000 | – |
| Verified Institution (`verified_institution`) | ₦50,000 | – |

The Complete package covers up to 3 years a subject and includes CBT, the UTME mock, the Mistake
Vault and the Points Calculator, but not offline packs. An exam package covers up to 4 years a
subject. JAMB is 4 subjects with Use of English, checked against the course. WAEC and NECO are
up to 9 subjects from one track (Science, Arts or Commercial).

**Buying.** `paystack-init` takes three actions:
- `quote` gives the server's price;
- `checkout` opens the order with a one-time key, so a double tap never charges twice;
- `verify` asks Paystack about a payment and hands over what was bought once it's paid.

A pack for yourself carries your exams, subjects and years, checked before Paystack opens.
Codes carry only the package.

**Paystack's confirmation.** `paystack-webhook` checks the `x-paystack-signature` header
(HMAC SHA-512 of the raw body with `PAYSTACK_SECRET_KEY`) before reading anything. It then
fulfils the order exactly once, whatever the number of times Paystack reports it, and only if
the amount paid matches.

**Codes.** Each code carries a package and nothing else: nobody's name (`issued_to_user_id` is
empty unless the buyer keeps it for one student), and no subjects. A code doesn't expire before
it's redeemed. The student who redeems it chooses their exams, subjects and years, and the pack
runs 365 days from then. That choice is saved with the pack and can't be changed later. Each
code can be claimed once: two people redeeming at the same time can't both get it.

**Verified accounts** are paid for, then reviewed by an admin, and last a year from approval.
The verified badge isn't shown on profiles and posts yet. The
[School Vault website plan](school-vault-website-spec.md) turns them into monthly memberships
(₦20,000 and ₦30,000 a month) once that phase is built.

## Store builds

A build with `EXPO_PUBLIC_STORE_BUILD=true` leaves out prices, Paystack checkout, buying codes,
redeeming codes and their Help Center guides. It calls no payment function. Packages already on
an account still work. The server doesn't rely on the flag: it is only a way to keep payment
screens out of store builds. Before submitting to the App Store or Google Play, check their
current rules on digital goods sold outside the store. Hiding the screens may not be all they
ask.

A store build also leaves out the partner ExamVault website (`SHOW_PARTNER_WEBSITE` in
`src/utils/website.ts`), since that site sells its papers and codes with its own payments: its
prices and Unlock buttons, the "ExamVault website (partner)" section in Settings, every link and
shortcut to it (School Hub, CBT practice, the course storefront, course pages, the Help Center and
the browser's website shortcuts), the "Free" and paper-count labels that only apply there, its two
official Feed posts, and SchoolVault AI's two website screens. Full past papers can't be opened in
a store build, so the words that promise them (Home's Past questions card, the Undergraduate
workspace and its Past questions shortcut, and the welcome screen) describe key points and practice
quizzes there instead; key points, Quiz Mode and the other study tools work as before.

## Before you turn sales on

1. **Make yourself an admin.** In Supabase → SQL Editor, with the email you sign in to
   SchoolVault with:

   ```sql
   insert into public.app_admins (user_id, note)
   select id, 'owner' from auth.users where email = 'YOUR-SIGN-IN-EMAIL'
   on conflict (user_id) do nothing;
   ```

2. **Edge Function secrets.** Supabase → Edge Functions → Secrets:
   - `PAYSTACK_SECRET_KEY`: your Paystack secret key (the test key first, then the live one).
   - `ALOC_ACCESS_TOKEN`: SchoolVault's ALOC token.
   - `ALOC_BASE_URL`: optional; leave it unset to use `https://dev.aloc.com.ng/api/v1`.

   `SUPABASE_URL` and the project keys are provided to the functions by Supabase.
3. **Paystack webhook.** Paystack Dashboard → Settings → API Keys & Webhooks → Webhook URL:

   ```
   https://awfcawylfjctjnlclpzh.supabase.co/functions/v1/paystack-webhook
   ```

4. **Deploy** (see below), then open **Settings → Question bank** and read ALOC's list for JAMB,
   WAEC and NECO.
5. **Check** with `supabase/checks/step2-coverage.sql`: each exam you'll sell shows verified
   papers.

## Deploying

The old app reads the bank directly, which Step 2 closes. So the order matters:

1. Merge the pull request into `main`. The app update publishes to Expo Go on its own.
2. Straight after: GitHub → **Actions** → **Supabase deploy** → **Run workflow**, first with
   **Apply the changes** off (the preview), then on. It runs the migration and deploys the four
   functions, `question-bank` included, and says whether `ALOC_ACCESS_TOKEN` is set.

Until `question-bank` is deployed, the new app says the questions are being updated and to try
again in a few minutes.

**Pull request #25 (Study Mode).** Its migrations are dated 20261227, before this one. If this
one is deployed first, rename that PR's two files to a date after 20261228120000 before it's
merged, so they still run.

## Turning sales on

When the checklist above is done, in Supabase → SQL Editor:

```sql
begin;
alter table public.sv_products drop constraint if exists sv_products_new_plans_off_sale;
update public.sv_products set active = true
 where product_key in ('applicant_complete', 'exam_package_jamb', 'exam_package_waec',
                       'exam_package_neco');
update public.sv_products set active = false
 where product_key in ('applicant_all_access', 'aloc_full_access', 'mistake_de_bundle',
                       'applicant_bulk_5', 'applicant_bulk_10', 'applicant_bulk_25', 'applicant_bulk_50');
commit;
```

Older passes keep working until their end dates, and unused older codes still redeem. Add
`exam_package_post_utme` to the first list only once Post-UTME is open (see above). Leave the
IJMB, JUPEB and Direct Entry packages off. The app shows packages as soon as the server lists
one on sale.

`verified_user` and `verified_institution` stay off sale: the
[School Vault website plan](school-vault-website-spec.md) turns them into monthly memberships.
The Verify screen says "Verified accounts aren't on sale yet."

**To stop sales again**, swap the two `active` values in the same statements. Orders already
paid are fulfilled as normal.

## Tests

- [`scripts/sql-tests/step2-packages.sh`](../scripts/sql-tests/step2-packages.sh): on a local
  Postgres 16, every migration on an empty project and on payment tables shaped like the live
  ones, run twice. It covers:
  - the bank's closed doors and every read path;
  - scope checks: missing years, unowned subjects and years, course and track rules;
  - copy leases, retries and withdrawn papers;
  - orders, prices and bulk tiers, idempotency;
  - one-time fulfilment, refunds;
  - codes, reservation and single-claim redemption;
  - verification.
- The Edge Functions were run against that database with fake ALOC and Paystack servers (no real
  keys or calls): signatures, amounts, retries, scope refusals, ALOC down or slow, the catalogue.
- The SQL in [Turning sales on](#turning-sales-on) was run on a copy of a test database in the
  state a deploy leaves. Afterwards exactly the six products were on sale, 10 Complete codes cost
  ₦2,400 each, the older passes could no longer be bought, and an unused older code still
  redeemed into its pass.
