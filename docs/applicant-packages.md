# Applicant packages: Step 1 (database)

Step 1 of the packages upgrade adds the database side of the new applicant packages: prices,
orders, packs that stack, codes that carry a pack, and room for verified accounts and ads. It's
two migration files:

- [`20261226120000_applicant_orders_and_packs.sql`](../supabase/migrations/20261226120000_applicant_orders_and_packs.sql)
- [`20261226130000_read_receipts_and_sponsored_ads.sql`](../supabase/migrations/20261226130000_read_receipts_and_sponsored_ads.sql)

**Students see no change yet.** The new packages are added switched off, and a rule keeps them
off sale until Step 3 deploys their checkout. The app, the Paystack Edge Functions and the old
passes work exactly as before. Step 2 checks access on the server and prepares each pack's
question sets; Step 3 adds the checkout, the screens and the store-build rules.

## Prices

Stored in `sv_products` (prices in kobo) and `sv_bulk_tiers`. The database works out every price;
the app never sends one.

| Product | Key | Price | Years per subject | Unlocks |
|---|---|---|---|---|
| Complete Applicant Package | `applicant_complete` | ₦2,500 | up to 3 | past questions and solutions for the chosen exams, timed CBT, the UTME mock, Mistake Vault, the Direct Entry & Foundation Points calculator |
| JAMB/UTME, WAEC, NECO, Post-UTME, IJMB, JUPEB, Direct Entry Exam Package | `exam_package_<exam>` | ₦1,150 each | up to 4, one exam | past questions and solutions for that exam |
| Verified User | `verified_user` | ₦30,000 | | verification for a year; needed to place ads |
| Verified Institution | `verified_institution` | ₦50,000 | | verification for a year; needed to place ads |

Each package lasts 365 days from the day it starts. That's separate from how many years of
questions it covers.

Money off each code when codes are bought together (packages only):

| Codes in one order | Off each code | Complete | Exam package |
|---|---|---|---|
| 1–9 | ₦0 | ₦2,500 | ₦1,150 |
| 10–19 | ₦100 | ₦2,400 | ₦1,050 |
| 20–49 | ₦200 | ₦2,300 | ₦950 |
| 50 or more | ₦250 (the floor) | ₦2,250 | ₦900 |

At most 200 codes in one order. A paid order keeps the price it was paid at, even if a price
changes later.

**Exams.** JAMB/UTME, WAEC, NECO and Post-UTME can be chosen. IJMB, JUPEB and Direct Entry show
as "Not available yet": the bank has no dated past questions for them. Their drills and points
calculators keep working as before. Their packages are on the list, so they can open later by
flipping `available` in `applicant_package_exams`. Each exam's subject rules:
- JAMB: 4 subjects, Use of English included, and the course the student is applying for.
- WAEC and NECO: 1 to 9 subjects, and Science, Arts or Commercial.
- Post-UTME: 1 to 4 subjects.

Step 1 checks the shape of a choice: known exams, the number of subjects and years, real
calendar years, no repeats. Step 2 will also check that the course fits the subjects, the subjects
fit the track, and each chosen year has past questions in the bank.

## How a purchase works (once Step 3 is live)

1. The app asks the payment function to open an order: the product, how many, what was chosen
   (exams, subjects, years) and a one-time key for that tap. `sv_open_order` checks the choice,
   works out the price and makes the order and its Paystack payment row together. Asking again
   with the same key returns the same order, so a double tap or a retry never charges twice.
2. From then on, what was bought and its price can't change (`purchase_config`, the order's
   snapshot). An order's status only moves along its path: `pending_payment` → `paid` →
   `fulfilment_pending` → `active`. It can also become `payment_failed`, `fulfilment_failed`,
   `partially_fulfilled`, `refunded` or `cancelled`. Orders that went to payment are never
   deleted.
3. When Paystack confirms the amount, `sv_fulfill_payment` fulfils the order exactly once, however
   many times Paystack reports it:
   - a pack for the buyer, with the exams, subjects and years it covers;
   - or codes for the buyer to hand out, each carrying the same snapshot.

   If code making stops partway, a retry makes only the missing codes.
4. The student can use a pack from the moment it's paid. Its order waits in `fulfilment_pending`
   while Step 2 prepares the question sets, then becomes `active`. Partly ready orders are tried
   again.
5. Packs stack: a second purchase adds a pack and never changes one already there. Each pack ends
   on its own date.
6. Codes bought together name nobody until a student redeems one. Each code can be claimed once:
   when two students try the same code at the same moment, one gets it and the other is told
   it's been used.
7. A full refund ends only the refunded order's pack, or revokes its codes nobody has used yet.
   Students who already redeemed a code keep their pack. A part refund of a codes order revokes
   that many unused codes, rounded up; a part refund of a pack leaves the pack. Paystack's refund
   events aren't connected yet (Step 3). Until then a refund can be recorded in the SQL Editor:
   `select public.sv_refund_order('<payment reference>', null, '<Paystack refund id>');`.

The order's channel (app, web, store, admin) is only recorded, for reports. Access is decided by
the payment and the student's account, never by what the app says it is.

## Old passes and codes

Nothing old is copied, converted, ended or moved onto a new package. `sv_legacy_pass_features`
says what each old pass unlocks, so Step 2's checks honour it as the app does today:

| Old pass | Sold as | Unlocks, for any exam, subject and year |
|---|---|---|
| `applicant_all_access` | Complete Applicant Pass (₦2,500) | everything: questions, solutions, timed CBT, UTME mock, offline packs, Mistake Vault, Points calculator |
| `aloc_full_access` | Exam & CBT Pack (₦2,000) | questions, solutions, timed CBT, UTME mock, offline packs |
| `mistake_de_bundle` | Mistake Vault & Direct Entry Points Pack (₦1,300) | Mistake Vault, Points calculator |

- Old passes keep their end dates and stay in `user_entitlements`, untouched.
- Unused old codes still redeem into the pass they were sold as, as before.
- Old products stay on sale until the new packages go on sale in Step 3.
- Old payments keep their rows and statuses.

The new Complete Applicant Package doesn't include offline packs. Old Complete Applicant Pass
holders keep theirs.

## Verified accounts, ads and read receipts

- `account_verifications` holds a Verified User or Verified Institution request and its review.
  Nothing in the app asks for one yet. An admin approves one in the Table Editor: set `status`
  to `approved`, and fill in `approved_at` and `expires_at`.
- `sponsored_ads` holds ads from verified accounts:
  - Only an account with an approved, unexpired verification can add or edit one.
  - Owners write drafts and send them for review.
  - Only an admin approves (`review_sponsored_ad`).
  - Students see approved ads while they run.
  - An owner can't change an approved ad and keep it approved: an edit has to send it back for
    review, or pause or end it.
  - Links follow the same rules as posts and chats.
- Private messages are `direct_messages` (there is no `messages` table). `read_at` and their live
  updates were added on 10 Dec; Step 1 only makes sure they're there.

## Before you deploy: the counts

[`supabase/checks/step1-before-deploy.sql`](../supabase/checks/step1-before-deploy.sql) only reads.
Paste it into Supabase → **SQL Editor** and press **Run**. It shows:
- that the tables and functions Step 1 builds on are there, and none of its new names is taken;
- the products on sale, with their prices;
- old passes, codes and payments, by kind and status;
- the bank's past questions by exam, subject and year, Post-UTME included.

It shows counts only: no names, emails or ids. Run it in the SQL Editor, not in GitHub Actions,
because this repository's Actions logs are public.

## Deploying

After the pull request is reviewed and merged: GitHub → **Actions** → **Supabase deploy** →
**Run workflow**.
1. Run it once with **Apply the changes** off. That's the preview: it lists the files still to
   run (20261223, 20261224, 20261225, then these two) and changes nothing.
2. Then run it again with it on.

Each file runs in its own transaction: if one fails, nothing from it stays.

## Undoing it

[`supabase/rollback/20261226_applicant_packages_step1.sql`](../supabase/rollback/20261226_applicant_packages_step1.sql)
puts the database back as it was after 20261225. It's for an emergency, before anything has been
sold with Step 1.

**When it refuses.** It checks first and stops, changing nothing, if any of these exist:
- an order that went to payment;
- a pack, or a code that carries a pack;
- a payment for a new product;
- a verification request or an ad.

**What it puts back.** It restores `sv_fulfill_payment()` and `redeem_access_code()` word for word
from 20261216 and removes everything else Step 1 added. It also deletes the two files from the
deploy history, so a later deploy runs them again.

**What it keeps.** Old passes, codes, payments and products. Also `access_codes.batch_label` and
`issued_to_user_id`: the live project had both before Step 1. And private messages' `read_at`.

To run it: paste the whole file into the SQL Editor and press **Run**. It runs as one
transaction.

## Tests

[`scripts/sql-tests/step1-packages.sh`](../scripts/sql-tests/step1-packages.sh) runs on a local
Postgres 16 with PostGIS and pgRouting. It builds two databases and prints PASS or FAIL for each
check:

- `sv_step1_fresh`: every migration on an empty project.
- `sv_step1_live`: payment tables shaped like the live project's
  ([`live-payment-tables.sql`](../scripts/sql-tests/live-payment-tables.sql), taken from its
  schema export) with old passes, codes and payments in them. It checks that every old row is
  exactly as it was and still works.

Both files run twice before the checks and once more after them. The checks cover:
- prices and bulk tiers;
- who can call what;
- every refusal reason for a purchase choice;
- order keys and two taps at once;
- the payment webhook and the app confirming at the same moment;
- amount mismatches;
- codes made in full after a partial run;
- two students claiming one code at once;
- packs that stack;
- what each student can use;
- refunds;
- deleting an account;
- the old products;
- verified accounts and ads.

```sh
PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres bash scripts/sql-tests/step1-packages.sh
```
