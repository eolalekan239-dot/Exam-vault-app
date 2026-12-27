# School Vault website: the Step 4 plan

**Status: plan only. Nothing in this document is built.** Earlier prompts called this the
"Campus Website". It is the **School Vault website**: one website for School Vault, on the same
backend and the same account as the app. ("Campus Social" stays the name of the app's social
section.)

First saved on 25 December 2026, after [Step 2 of the applicant packages](applicant-packages-step2.md).
Updated the same day with the institutional email directory, the communications centre, emails
to users, the full `/admin` portal, the support inbox and the entitlement engine. Updated on
26 December 2026 with the decision on verified memberships, and a default for each open
question (see the last two sections). Updated on 27 December 2026 with the Subject, Course &
Stream Picker (section 14).

## 0. Rules for Step 4

- **Not started yet.** Step 4 begins only when the owner says so, after Step 2 (applicant
  packages) is deployed and Step 3 (Study Mode, pull request #25) is merged and deployed.
- **Until then:** no production database changes, no website deploys, and no emails sent.
- **Don't invent** final feature lists, prices or point costs. Don't make every feature payable
  with points. Don't change the applicant package prices, or what they open, without approval.
- **Inspect first, read-only**, as the code and database are at that time: the app; the schema
  (the schools list, `account_verifications`, `app_admins`, `sv_products`, `access_codes`, the
  payment and entitlement tables, `aloc_fetch_jobs`); the Edge Functions; the Paystack code; and
  the ALOC credit model.
- **Then present these for approval, before building anything:**
  1. a read-only audit of the schools: totals by category, state and ownership; how many have a
     working official website; any contact emails already held;
  2. the feature classification model and its precedence rules;
  3. the additive SQL migrations, each with a rollback script;
  4. the permanent unlock flow, the consumable purchase flow and the Verified User points flow;
  5. how later Undergraduate, Postgraduate and Lecturer features plug in;
  6. the email collection pipeline, the email provider (Resend or Brevo) and its DNS set-up;
  7. the Edge Function plan, and the security and RLS rules;
  8. the website's page map and the `/admin` layout;
  9. a Google Play compliance review;
  10. the rollout and rollback plan.

## 1. Architecture

- **One backend.** The existing Supabase project, Auth, RLS, `app_admins`, Edge Functions, and
  the Paystack and entitlement tables. No second database, sign-in or payment system.
- **One account.** The website signs in with the same School Vault account as the app, so
  anything bought on the website is in the app at once.
- **A responsive website** that works on phones and desktops. Not a PWA.
- **Keys stay on the server.** The Paystack, email provider and ALOC keys live only in Edge
  Function secrets, never in the website's or the app's code.
- **The Play Store app is for using what's bought, not buying.** With
  `EXPO_PUBLIC_STORE_BUILD=true` it shows no checkout buttons, payment links or purchase prompts
  for digital features.
- **JIPR.** An information page that links out to the independent *Journal of
  Interdisciplinary Postgraduate Research* website, for submissions, editorial work and journal
  payments. Nothing there unlocks a School Vault feature.

## 2. Sign-up, one step at a time

Inspired by Netflix's sign-up, with one step per screen and original School Vault branding.
Nothing is copied from Netflix's name, logo, colours or artwork.

1. Landing page: enter your email.
2. Open the verification link sent to that email.
3. Choose an account type: Applicant, Undergraduate, Postgraduate, Lecturer or Institution.
4. The verification for that account type.
5. Choose a plan or a feature, and see the order summary.
6. Pay with Paystack, through a checkout that an Edge Function starts and prices on the server.
7. The Paystack webhook confirms the payment. The purchase is granted exactly once, and it's
   active in the app straight away.

Free access stays for the tiers that have it: no account type has to buy a plan.

An Applicant picks their course and subjects right after choosing the account type, with the
Subject, Course & Stream Picker (section 14). It can be skipped and done later from the
dashboard.

## 3. Plans and prices (set on the server)

| Plan | Price | Opens | Not included |
|---|---|---|---|
| Verified User membership | ₦20,000 a month (decided) | Full access to the eligible paid and platform features, and 7 personal points a month (the opening proposal, see section 5) | Bulk access codes |
| Verified Institution membership | ₦30,000 a month (decided), only after an admin approves the institution's verification | Full institutional permissions and the Institution dashboard | Bulk access codes, which institutions buy separately |
| Complete Applicant Package | ₦2,500, as now | As now | Offline packs |
| Individual Exam Package | ₦1,150, as now | Verified papers only | IJMB, JUPEB and Direct Entry stay "Not available yet" for paid packs |

The applicant package rules stay as Step 2 built them. Both memberships stay off sale until
Step 4 builds them.

## 4. Six kinds of entitlement, kept apart

The engine covers every account type (Applicant, Undergraduate, Postgraduate, Lecturer, Verified
User and Institution). It isn't built around the Applicant workspace alone.

1. **Permanent one-time unlock.** Paid for or unlocked once: for example, Applicant workspace →
   Aggregate Calculator. It's kept for good, with no renewal, no recurring payment and no
   recurring point deduction, and it's never taken away when a membership ends. Everyone can buy
   it at the price shown. Verified Users get it included only where the catalogue says so.
2. **Purchased consumable resources.** Things bought per unit or per item: exam papers, extra
   question sets, ALOC-backed resources, and later services that cost money to run. Buying or
   redeeming one opens that resource on its own rules, never everything else. What was bought
   stays when a membership ends.
3. **Membership privileges.** Perks that last while a Verified User or Verified Institution
   membership is current.
4. **Personal points** (`user_point_ledger`). One person's points, mainly for eligible
   consumable resources, not for permanent unlocks.
5. **Monthly memberships**, billed through Paystack: Verified User at ₦20,000 a month, and
   Verified Institution at ₦30,000 a month after the required admin verification.
6. **Institutional bulk access codes** (`access_codes`). Bought separately (see section 7). They
   aren't part of any membership, and they can never be bought with personal points.

### The feature catalogue

Admins set up every current and future feature on the server with these fields:

| Field | What it holds |
|---|---|
| `feature_key`, `feature_category` | Which feature, and its group |
| `eligible_account_types[]` | Which account types can have it |
| `access_classification` | `permanent_unlock`, `consumable_resource`, `membership_privilege` or `free` |
| `price_ngn` | Its price in naira |
| `point_eligible`, `point_cost` | Whether points can buy it, and how many (or none) |
| `consumable_or_permanent_behaviour`, `expiry_behaviour` | Whether it's used up or kept, and what happens when time runs out |
| `subscription_required` | Whether it needs a membership |
| `availability_status` | `available`, `coming_soon` or `disabled` |

## 5. Verified User points (opening proposal)

- **7 personal points** for each eligible monthly membership period. This is a proposal, and
  the number is a server setting.
- **An append-only ledger.** Every grant (+7 for each period, and promotional or admin
  bonuses) and every spend (−N for a redemption) is a new row. Each row has a server-side
  idempotency key, can carry an `expires_at` or rollover detail, and is written under a lock so
  two spends can't race. The balance is always worked out on the server, never taken from the
  app.
- **Guards.** Points belong to one person. They can't be transferred, cashed out or turned into
  bulk access codes, and they only buy features marked `point_eligible = true`.
- **Settings for later:** the monthly grant, each resource's point price, which features take
  points, expiry and rollover, and promotional bonuses.

## 6. ALOC and other providers' costs

- Inspect the ALOC integration and its credit model before extending them.
- A provider's credits are kept apart from users' points: 7 points are not 7 ALOC credits.
- Record what each resource cost to get. Reuse papers already copied into the question bank.
  Never fetch the same thing twice at the same time (`aloc_fetch_jobs`). Check each user's
  entitlement on its own, and retry failures safely.

## 7. Dashboards and bulk codes

- **User dashboard:** account type, verification status, active memberships and packages, end
  dates, and payment history. Applicants also see their course and subjects there, with the
  picker to change them (section 14).
- **Institution dashboard**, after verification and the ₦30,000 monthly payment: the
  institution's profile, authorised staff, members, announcements, renewal, and buying and
  tracking bulk access codes.
- **Bulk access codes**, as Step 2 built them:
  - each code carries its package type and runs 365 days;
  - no one's name is on it by default, and `issued_to_user_id` can keep it for one student;
  - the student chooses the scope when redeeming, and it's locked then;
  - one claim per code, made atomically, so two people can't both redeem it.

## 8. The `/admin` portal

Checked on the server with `app_admins` and RLS, not only hidden on the page. Designed for phones
first, and works on desktops. Its sections are **Overview**, **People & Institutions**,
**Commerce & Content**, **Communications Centre** and **System & Security**.

- **Overview:** KPI cards and a "Needs attention" queue.
- **People & Institutions:**
  - user verification review, and institution verification (approve or reject);
  - suspensions;
  - an inline editor for the schools' details and links;
  - the institutional email directory (section 9).
- **Commerce & Content:**
  - the feature catalogue editor (section 4);
  - payments and memberships: search `payment_transactions` by reference, user or plan, filter
    by status, and re-check a payment with Paystack safely, without granting anything twice;
  - question bank and coverage: `aloc_fetch_jobs` and the papers already copied; on/off switches
    for `sv_products`, with IJMB, JUPEB and Direct Entry kept off until their papers are verified;
    and reported question errors to review and fix;
  - the bulk code console: make a batch, edit the optional reservation, cancel unused codes, and
    track redemptions;
  - approving `sponsored_ads`.
- **Communications Centre:** institution outreach (section 10), emails to users (section 11) and
  the support inbox (section 12).
- **System & Security:** admin roles (`owner`, `reviewer` and `support`), and an audit log of
  every admin action that can't be edited or deleted.

## 9. Institutional email directory

- **Built on the existing schools list**, linked by a foreign key, with no duplicate school
  rows and no second directory. Today the list is in the app's code, not in Supabase: see
  "What exists today".
- **Where addresses come from, in this order:** the school's own official website first, then
  the official regulators' directories (NUC, NBTE and NCCE). Only addresses published there.
- **Never** guess an address from the domain's usual pattern, never make one up, and never call
  an address deliverable just because it looks right.
- **Categories, most wanted first:** `general`, `admissions`, `registrar`,
  `information_contact` and `communications`. A school can have several contacts.
- **`institution_contacts`:**
  - the school (foreign key), `email`, `contact_category` and `official_website`;
  - `source_url` (the exact page the address was found on);
  - `discovered_at`, `last_verified_at` and `notes`;
  - `verification_status`: `found_official_website`, `found_regulator_directory`,
    `independently_confirmed`, `unverified` or `invalid_or_bounced`.
- **In `/admin`:**
  - see every school, search by name, and filter by state, category, ownership or "no email
    yet";
  - open a school's contacts and the pages they came from;
  - edit them, mark a contact verified, and export CSV.
- **The report after collecting:**
  - exact counts of schools in total, with published emails, without, verified, unverified and
    invalid;
  - the sources used;
  - the SQL, Edge Function and admin changes;
  - the tests run, and the deploy and rollback steps.

## 10. Institutional Communications Centre (NDPA)

- **Admins only.** Write to all eligible schools, or filter by category (universities,
  polytechnics, colleges of education), ownership, state, or single schools.
- **Before anything is sent:** the exact number of recipients with duplicates removed, and a
  preview.
- Scheduling (if switched on), and delivery reports.
- **Every email has a purpose:** `operational_notice`, `partnership_invitation` or
  `promotional`.
- **Consent:**
  - every email has an unsubscribe link, and opt-outs are honoured;
  - a school can be suppressed for everything or for one purpose
    (`institution_email_suppressions`);
  - a published school address is not permission for repeated promotional emails.
- **Tables:** `institution_contacts`, `institution_announcements`,
  `institution_announcement_recipients`, `email_delivery_logs` and
  `institution_email_suppressions`. They're linked to the schools, and only admins can read or
  change them (RLS with `app_admins`).

## 11. Emails to School Vault users

- **Segments:** account type, verification status, school, and an active or ending plan. Plus
  automatic lifecycle emails.
- **Purposes:** `transactional`, `product_update` and `promotional`. Promotional emails go only
  to people who opted in to marketing.
- One-click unsubscribe, and the same suppression rules as section 10.

## 12. Support & Reports inbox

One ticket queue for the app's Suggestions room and for support email. A ticket's status is
`open`, `in_review`, `resolved` or `closed`.

- **From the app:**
  - every message, bug report, feature suggestion, and safety or content report;
  - with the sender's profile and account type, the category, the time, and any attachments and
    context;
  - an admin's reply or status change shows in the student's thread in the app, optionally with
    an email.
- **By email:** mail to the `support@` and `reports@` addresses on the School Vault domain comes
  in through the email provider's inbound routing to an `inbound-support-email` Edge Function,
  which:
  - checks the webhook's signature;
  - cleans the HTML and text;
  - links the message to the account with the same email address;
  - files it in the ticket's thread (`source = 'email'`).

  Admins reply from `/admin`. The reply carries `Message-ID` and `In-Reply-To` headers, so it
  threads in the sender's mail app.
- Every admin action here goes into the audit log.

## 13. Sending email

- Resend or Brevo, called only from Edge Functions, with rate limits, batching and no duplicate
  recipients, plus webhooks for bounces and unsubscribes.
- Sent from the School Vault domain, with SPF, DKIM and DMARC set up. Step 4 gives the DNS
  records.
- Never sent from a personal Gmail account, and no keys in the website's or the app's code.

## 14. Subject, Course & Stream Picker

The website gets the same picker as the app's **Course & subjects** screen (on the Admission
tab), so a student's choice is the same everywhere.

**Where it shows**

- **Sign-up**, for Applicants, right after the account type (section 2). It can be skipped.
- **The student dashboard:** a Course & subjects card that shows the course and the class, and
  opens the picker.
- **Anywhere the website asks for subjects:** choosing a package's exams, subjects and years,
  redeeming a package code, and the calculators start from the saved choice, as the app does.
  The student can still change them there.

**What it offers (the app's model)**

- **Course:** search the courses by name or field, or pick **Another course** for any three
  subjects. Picking one fills in Use of English and the course's usual three UTME subjects. The
  student can swap in any subject the course accepts, and the picker says whether the three fit
  the course. The rules are the ones in `applicant_jamb_courses`, which match `COURSES` in
  `src/utils/utme.ts`.
- **Post-UTME** uses the course's UTME subjects, with a reminder to check the school's
  screening brief.
- **Class (stream) for WAEC and NECO:** Science, Arts or Commercial (Business). Each fills in
  its usual subjects: English Language, Mathematics and Civic Education, with the class's main
  subjects. The student adds or takes out any of that class's subjects (from
  `applicant_track_subjects`), up to 9.
- **Course-linked defaults:** the Direct Entry checker and the calculators label their A-Level
  and O'Level rows with the subjects the course usually needs, as the app does.

**Saved on the account, not the phone**

- **Today** the app keeps the choice on the phone only, under
  `examvault:workspace:admission-choice:v1`, as `courseId`, `utme` (the three subjects besides
  Use of English), `stream`, `ssce` (up to 9) and `updatedAt`. A new phone starts without it.
- **Step 4** saves it on the School Vault account, so a pick on the website shows in the app's
  Admission tab and calculators, and a pick in the app shows on the website.
- **Proposed storage, for approval with the other migrations:** an `admission_choice` jsonb
  column on `profiles`, holding `{ course_id, utme_subjects, stream, ssce_subjects,
  updated_at }`. Only its owner can read or change it (RLS). A server check refuses an unknown
  course, a subject the course or class doesn't allow, or more than 9 WAEC/NECO subjects, with
  the same rules as `readAdmissionChoice` in `src/utils/admissionChoice.ts`. Rollback: drop the
  column; the app falls back to its phone copy.
- **Proposed sync rule:** the newest `updated_at` wins. When a signed-in student opens the app
  after Step 4, it sends its phone copy up if the account has none or the phone's is newer.
  Otherwise it takes the account's copy. It checks again on sign-in and when the app comes back
  to the front. A signed-out student keeps the phone copy.
- **It is a preference, not an entitlement.** It never opens a paper or changes a price. A
  package keeps the subjects and years fixed when it was paid for.

**Not part of this:** IJMB, JUPEB and Direct Entry packages, more question sources besides
ALOC, and the heavy paid workspaces stay parked.

## What exists today

Checked on 25 December 2026, on `main` after Step 2:

| Area | Today | This plan |
|---|---|---|
| Schools list | 800 schools in the app's code (`src/data/nigerianInstitutions.json`), not in a Supabase table. Each has a text id, name, acronym, category, ownership, state, city, website domain and news page. Supabase tables (campus map places and paths, school photos and others) store a school's text id (`school_id`) without a foreign key. A few ids have changed, and the app maps the old ids to the new ones. | One `institutions` table, seeded from that list, becomes the single record the new tables point to. Step 4 decides how the app's copy stays in step with it. |
| Schools in numbers | 355 universities, 202 polytechnics and 243 colleges of education; 147 federal, 173 state and 480 private; every state and the FCT. A website domain is recorded for 551 (301 universities, 166 polytechnics, 84 colleges of education) and none for 249. No email addresses at all. Whether each website still loads wasn't checked. | The full audit at the start of Step 4 |
| Finding addresses | The school-photo script (`scripts/school-images/lib/official.mjs`) already reads addresses published on a school's official site, for photo permission requests. Nothing it finds is kept in the repo or the database. | A starting point for the collection pipeline in section 9 |
| Verified User | `verified_user`: ₦30,000 paid once, approved by an admin, and lasting 365 days from approval (renewing adds 365 days). It gives a verified status, and the database lets a verified account submit `sponsored_ads`, though the app has no ads screen yet. It opens no packages or paid features, and the badge isn't shown on profiles or posts yet. | A ₦20,000 monthly membership with full access to the eligible features, and points |
| Verified Institution | `verified_institution`: ₦50,000 on the same rules, with the institution's name and, optionally, its school | ₦30,000 a month after verification, with institutional permissions and a dashboard |
| Account types | Four workspaces, chosen in the app and kept on the phone: Applicant, Undergraduate, Postgraduate and Lecturer. "Institution" is only a verification tier (`account_verifications.tier`). | Five account types at sign-up, Institution included, each with its own verification |
| Account | One Supabase account for packages, codes and Campus Social, titled "School Vault account" in the app. Setup ends with an optional step to sign in, and Settings has Sign out. | The same account on the website |
| Course & subjects | Built in the app on 27 December 2026: the Admission tab's Course & subjects screen, with the course (UTME subjects and allowed swaps) and the WAEC/NECO class. Exam practice, the UTME simulator, packages, the Direct Entry checker and the calculators fill in subjects from it. Saved on the phone only. | Saved on the account and shared with the website (section 14) |
| Payments | One-off Paystack payments: `paystack-init` (`quote`, `checkout` and `verify`) and `paystack-webhook` (signature check, fulfils once). No recurring billing anywhere in the repo. | Monthly memberships, and everything in section 4 |
| Bulk codes | As in section 7 | No change expected |
| Points | None. The app's Points Calculator works out admission points, which is something else. | `user_point_ledger` |
| Admins | `app_admins` (the account, a note, the date added) and `is_app_admin()`, with admin screens in the app (for example Settings → Question bank). No roles. | Roles `owner`, `reviewer` and `support`; `/admin` behind the same server check; an audit log |
| Suggestions room | A chat room, `suggestions`, whose messages can carry a tag: `feature`, `bug`, `portal` or `study`. No ticket status, and no `suggestions_and_reports` table. | Tickets on top of the room (section 12) |
| Email | The app sends none itself. Supabase Auth sends the sign-up and reset codes, through a custom SMTP provider when one is set in the dashboard. No Edge Function sends email. The app's support address is a personal Gmail address. | Sections 11 to 13 |
| Edge Functions | `paystack-init`, `paystack-webhook`, `redeem-access-code`, `question-bank` and `places-photo` | New ones for memberships, points, email and the inbox |
| Tables this plan names | Already there: `account_verifications`, `sponsored_ads`, `sv_products`, `access_codes`, `payment_transactions`, `user_entitlements`, `applicant_orders` and `aloc_fetch_jobs`. Not there yet: `user_point_ledger`, `institution_contacts`, `institution_announcements`, `institution_announcement_recipients`, `email_delivery_logs`, `institution_email_suppressions`, and a table for support tickets. | Added by Step 4's migrations |
| Store builds | `EXPO_PUBLIC_STORE_BUILD=true` leaves out prices, checkout, buying and redeeming codes, and their guides | Same rule |
| Website | None. The Expo app also builds for the web, and that build is used for tests. | The School Vault website |

**Turning sales on.** The SQL in
[Turning sales on](applicant-packages-step2.md#turning-sales-on) puts only the applicant
packages on sale. `verified_user` and `verified_institution` stay off sale until this plan's
memberships replace them, and the Verify screen says "Verified accounts aren't on sale yet."

## Decided

- **Verified memberships (26 December 2026).** The monthly model in section 3: a Verified User
  pays ₦20,000 a month and gets 7 personal points a month (the opening proposal in section 5);
  a Verified Institution pays ₦30,000 a month, only after an admin approves it. Both stay off
  sale until Step 4 builds them. Until then the yearly `verified_user` (₦30,000) and
  `verified_institution` (₦50,000) rows in `sv_products` stay off sale, and Step 4 replaces
  them.

## Defaults to confirm at the start of Step 4

Each question that was open has a default. Step 4 builds the default unless the owner changes it
when Step 4 starts.

1. **What the Verified User membership covers.** While it's current: every exam that's on sale,
   with its verified papers, in every subject and year, with worked explanations, the
   180-question UTME mock, Mistake Vault and the Points Calculator, and no scope to choose first.
   Not included: offline packs (as with the Complete package), bulk codes, and anything the
   feature catalogue marks as a separate purchase. Packages bought separately stay when a
   membership ends.
2. **Monthly billing.** One month at a time, paid through the existing Paystack checkout and
   renewed by paying again. No saved cards and no automatic charges at launch.
   - A month is 30 days from payment. An institution pays only after it's approved.
   - Paying before the end adds 30 days to the end date.
   - A reminder email 3 days before the end. If nobody pays, the membership ends and nothing is
     charged. A failed payment grants nothing.
   - Cancelling means not paying again. Refunds work as they do for packages.
   - Paystack subscriptions (automatic renewal) can be added later, as an option.
3. **What each verification checks.**
   - **Verified User:** a confirmed email and the person's name. A reviewer may ask for one proof
     that fits the account type, such as a JAMB slip, an admission letter, a student ID or a
     staff ID, as a photo with any ID number covered. The photo is deleted once it's reviewed;
     only the decision, its date and the reviewer are kept.
   - **Verified Institution:** a request from an email address on the school's official website
     domain (from `institutions`), the name and role of the person asking, and a letter on the
     institution's letterhead or an official page that names them.
   - **What the admin sees:** the request, the account's email and type, the school's record and
     website, and the proof, with **Approve** and **Reject** and a note.
4. **What "full institutional permissions" covers.** The institution's profile page with its
   verified badge; up to 5 authorised staff accounts; announcements to its own members (students
   who chose that school); sponsored ads after review (section 8); and its dashboard. The
   dashboard shows counts for the bulk codes it bought (made, redeemed, unused), never a
   student's answers or scores. Bulk codes are bought separately.
5. **How the app picks up a website purchase.** It's the same account, so nothing needs linking.
   The app already updates passes live when `user_entitlements` changes (Realtime), and reloads
   packages when **Packages & access codes** opens. Step 4 adds the same live update for packages
   and memberships, and a reload when the app comes back to the front.
6. **Keeping the app's schools list and `institutions` in step.** The app's list
   (`src/data/nigerianInstitutions.json`) stays the source. A script builds the `institutions`
   rows from it with the same text ids, as a new migration each time the list changes. The app
   keeps its own copy for offline use, and its map of old ids.
7. **Domain, hosting and email.**
   - **Domain:** the owner registers a School Vault domain. Until then, the website runs on
     EAS Hosting's free address, and no email is sent, because SPF and DKIM need the domain.
   - **Hosting:** the website is the Expo Router web build of this repository, deployed with EAS
     Hosting, so it shares the app's code and Supabase client. Its costs are checked before the
     first deploy.
   - **Email:** Resend, called only from Edge Functions, sending from a subdomain of the School
     Vault domain with SPF, DKIM and DMARC. Brevo is the fallback.
8. **The JIPR link.** The owner gives the journal's address. Other builds show the JIPR page
   with a button to the journal's website. Store builds show the same page with the address as
   text and no button, so nothing in the store app leads to a payment.
9. **The "ExamVault website (partner)" section in Settings.** Builds outside the stores keep it,
   as now. Store builds leave it out, with every other link to that site (`SHOW_PARTNER_WEBSITE`
   in `src/utils/website.ts`). It's a separate site with its own login, not this website.
