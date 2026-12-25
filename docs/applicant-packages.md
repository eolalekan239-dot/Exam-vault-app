# Applicant packages: Step 1 (database)

Step 1 of the packages upgrade adds the database side of the new applicant packages: prices,
orders, packs that stack, codes that carry a package, verified past papers, and room for verified
accounts and ads. It's two migration files:

- [`20261226120000_applicant_orders_and_packs.sql`](../supabase/migrations/20261226120000_applicant_orders_and_packs.sql)
- [`20261226130000_read_receipts_and_sponsored_ads.sql`](../supabase/migrations/20261226130000_read_receipts_and_sponsored_ads.sql)

**Students see no change yet.** The new packages are added switched off, and a rule keeps them
off sale until they're turned on by hand. The app, the Paystack Edge Functions and the old
passes work as before. [Step 2](applicant-packages-step2.md) copies past papers into the bank on
the server, checks access there, and adds the checkout, the screens and the store-build rules;
it also says how to turn sales on.

## Prices

Stored in `sv_products` (prices in kobo) and `sv_bulk_tiers`. The database works out every price;
the app never sends one.

| Product | Key | Price | Years per subject | Unlocks |
|---|---|---|---|---|
| Complete Applicant Package | `applicant_complete` | ₦2,500 | up to 3 | past questions and solutions for the chosen exams (JAMB/UTME, WAEC, NECO, and Post-UTME once it opens), timed CBT, the UTME mock, Mistake Vault, the Direct Entry & Foundation Points calculator |
| JAMB/UTME, WAEC, NECO, Post-UTME, IJMB, JUPEB, Direct Entry Exam Package | `exam_package_<exam>` | ₦1,150 each | up to 4, one exam | past questions and solutions for that exam |
| Verified User | `verified_user` | ₦30,000 | | verification for 365 days from approval; needed to place ads |
| Verified Institution | `verified_institution` | ₦50,000 | | verification for 365 days from approval; needed to place ads |

Each package lasts 365 days from the day it starts: the day it's paid for, or the day its code is
redeemed. That's separate from how many years of questions it covers. No new package includes
offline packs.

Money off each code when codes are bought together (packages only):

| Codes in one order | Off each code | Complete | Exam package |
|---|---|---|---|
| 1–9 | ₦0 | ₦2,500 | ₦1,150 |
| 10–19 | ₦100 | ₦2,400 | ₦1,050 |
| 20–49 | ₦200 | ₦2,300 | ₦950 |
| 50 or more | ₦250 (the floor) | ₦2,250 | ₦900 |

At most 200 codes in one order. A paid order keeps the price it was paid at, even if a price
changes later.

## Exams and verified past papers

**Which exams can be chosen.** JAMB/UTME, WAEC and NECO. Post-UTME, IJMB, JUPEB and Direct Entry
show as "Not available yet". Post-UTME is included in the Complete package and has its own
₦1,150 package, but it opens only once its past papers are verified. IJMB, JUPEB and Direct Entry
stay closed until there are genuine dated papers for them. Their drills and points calculators
keep working as before.

An exam opens when an admin sets `available` to true in `applicant_package_exams`. A rule refuses
that until at least one of the exam's papers is in `applicant_papers`.

**Verified papers.** `applicant_papers` lists the exam, subject and year combinations that are
real past papers, one row each. A purchase or a redeemed code can only choose years listed there.
The table starts empty, so nothing can be bought or redeemed until papers are added. A row comes
from one of two places:
- Step 2's server copy from ALOC (`verified_by = 'aloc'`, with ALOC's question count);
- an admin in the Table Editor (`verified_by = 'admin'`).

To take a paper out of sale, set `withdrawn_at`. Packs already sold keep their years.

**One copy at a time.** When Step 2 copies a paper from ALOC into the shared bank, it first takes
a short lease with `sv_paper_fill_claim`, and finishes with `sv_paper_fill_done`:
- the first request copies the paper;
- requests arriving at the same time are told to wait;
- every request afterwards reads the bank's copy;
- a lease that runs out is taken over, and a failed copy can be tried again.

Students share the bank's copy. Each read still checks that student's own pack.

**Each exam's subject rules:**
- JAMB: 4 subjects, Use of English included, and the course the student is applying for.
- WAEC and NECO: 1 to 9 subjects, and Science, Arts or Commercial.
- Post-UTME: 1 to 4 subjects.

Step 1 checks every choice:
- the exams are known and open;
- the number of subjects and years is within the package's limits;
- each year is a real calendar year, with no repeats;
- each chosen year is a verified paper.

Step 2 also checks that the course fits the subjects and the subjects fit the track.

## How a purchase works (once sales are on)

1. The app asks the payment function to open an order: the product, how many, and a one-time key
   for that tap. `sv_open_order` works out the price and makes the order and its Paystack payment
   row together. Asking again with the same key returns the same order, so a double tap or a
   retry never charges twice.
   - **A pack for yourself:** the order also carries your choice of exams, subjects and years,
     checked as above.
   - **Codes to hand out:** the order carries only the package. A choice of exams is refused
     (`scope_chosen_at_redemption`): each student chooses their own when they redeem a code.
2. From then on, what was bought and its price can't change (`purchase_config`, the order's
   snapshot of the package's terms, and of the choice for a pack). An order's status only moves
   along its path: `pending_payment` → `paid` → `fulfilment_pending` → `active`. It can also
   become `payment_failed`, `fulfilment_failed`, `partially_fulfilled`, `refunded` or
   `cancelled`. Orders that went to payment are never deleted.
3. When Paystack confirms the amount, `sv_fulfill_payment` fulfils the order exactly once, however
   many times Paystack reports it:
   - a pack for the buyer, with the exams, subjects and years it covers;
   - or codes for the buyer to hand out, each carrying the package and nobody's choice yet.

   If code making stops partway, a retry makes only the missing codes.
4. The student can use a pack from the moment it's paid. Its order waits in `fulfilment_pending`
   while Step 2 prepares the question sets, then becomes `active`. Partly ready orders are tried
   again.
5. Packs stack: a second purchase adds a pack and never changes one already there. Each pack ends
   on its own date.
6. A full refund ends only the refunded order's pack, or revokes its codes nobody has used yet.
   Students who already redeemed a code keep their pack. A part refund of a codes order revokes
   that many unused codes, rounded up; a part refund of a pack leaves the pack. Paystack's refund
   events aren't connected yet. Until they are, a refund can be recorded in the SQL Editor:
   `select public.sv_refund_order('<payment reference>', null, '<Paystack refund id>');`.

The order's channel (app, web, store, admin) is only recorded, for reports. Access is decided by
the payment and the student's account, never by what the app says it is (the `x-sv-client`
header included).

## Redeeming a code

`redeem_access_code(code, choice)`:

1. **The code alone.** For a package code, nothing is claimed yet. The answer is
   `choose_scope`, with the package's terms as the buyer paid for them (years per subject,
   features, 365 days) and its exams, each marked open or "Not available yet" with its subject
   rules. A wrong choice doesn't count towards the 10-tries-an-hour limit; a wrong code does.
2. **The code and the student's choice.** The choice is checked against the terms the buyer paid
   for, the exams open today and the verified papers. If it's refused, the answer says why
   (for example `too_many_years` or `year_not_verified`) and the code stays unused.
3. **Claimed.** The code is claimed in one step that only one student can win. Its
   `purchase_config` becomes the student's choice, which can't change afterwards. The student
   gets a pack for 365 days from that moment.

An old code ignores any choice and gives the pass it was sold as, as before.

## Reserving a code for one student

Codes name nobody by default: any one student can redeem each. The buyer can reserve an unused,
unexpired package code for a particular student before it's redeemed:
- `reserve_access_code(code_id, student_id)` reserves it; `reserve_access_code(code_id, null)`
  frees it again. Only the code's buyer can do either.
- Only that student can redeem it. Anyone else is told it's reserved for someone else, and isn't
  shown what it is.
- The student sees it in `my_reserved_codes()`.
- If the reservation and someone else's redemption happen at the same moment, the first one wins
  and the other is told.
- Old codes can't be reserved (`not_a_package_code`). An old code that was already named before
  Step 1 can only be redeemed by that student.

Students can't write to `access_codes` themselves: reserving goes through the function only.

## Reading the bank on a pack

`applicant_pack()` and `applicant_explanations()` serve a pack holder only:
- questions in the exact exams, subjects and years of their active, unexpired packs;
- rows the bank can vouch for: from a lecturer or an import, or copied and checked on the server
  (`verified_at`, set by Step 2);
- never AI questions, or rows a student's phone added.

A year outside their packs is refused. The same goes for `fill_applicant_explanation`. Old passes
and the free drill work exactly as before.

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
- Old products stay on sale until the new packages are put on sale ([Step 2](applicant-packages-step2.md#turning-sales-on) takes them off sale at the same time).
- Old payments keep their rows and statuses.

The new Complete Applicant Package doesn't include offline packs. Old Complete Applicant Pass and
Exam & CBT Pack holders keep theirs.

## Verified accounts, ads and read receipts

- `account_verifications` holds a Verified User or Verified Institution request and its review.
  Nothing in the app asks for one yet. An admin approves one in the Table Editor by setting
  `status` to `approved`. Approval fills in the dates: `approved_at` is now, and `expires_at` is
  365 days later, whatever packages the account has. Support can move `expires_at` afterwards,
  but never to before the approval.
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
- the bank's past questions by exam, subject and year, Post-UTME included, and where they came
  from.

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
- a pack, or a package code (reserved or not);
- a payment for a new product;
- a verification request or an ad;
- a verified past paper, or a question marked as checked: undoing would lose that work, so export
  those rows first.

**What it puts back.** Word for word from 20261216, with the same rights:
- `sv_fulfill_payment()`;
- `redeem_access_code(text)` (Step 1's version takes the choice as a second argument);
- `applicant_pack()`, `applicant_explanations()` and `fill_applicant_explanation()`.

It removes everything else Step 1 added, `applicant_papers` and `applicant_questions.verified_at`
included. It also deletes the two files from the deploy history, so a later deploy runs them
again.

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
- every refusal reason for a choice, unverified and withdrawn years included;
- Post-UTME staying closed until a paper is verified;
- order keys and two taps at once;
- the payment webhook and the app confirming at the same moment;
- amount mismatches;
- codes orders that carry only the package, and codes made in full after a partial run;
- redeeming with the student's own choice, and two students claiming one code at once;
- reserving a code, and a reservation racing a redemption;
- packs that stack, and what each student can use;
- one ALOC copy of a paper at a time;
- bank reads limited to a pack's exact exams, subjects and years;
- refunds and deleting an account;
- the old products;
- verified accounts (365 days from approval) and ads.

[`scripts/sql-tests/step1-rollback.sh`](../scripts/sql-tests/step1-rollback.sh) tests the undo in the
same two kinds of database. It compares a schema dump from after 20261225 with one taken after
Step 1 and the undo, rights included. Then it applies Step 1 again, and checks each case where
the undo has to refuse.

```sh
PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres bash scripts/sql-tests/step1-packages.sh
PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres bash scripts/sql-tests/step1-rollback.sh
```
