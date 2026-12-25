# Campus Website and entitlements: specification

**Status: not started.** Nothing in this document is built yet. It records the decisions for
the Campus Website phase so they're settled before work begins. Recorded on 25 December 2026,
after [Step 2 of the applicant packages](applicant-packages-step2.md).

**Until the phase begins:** don't change the production database for it, and don't deploy any
website changes.

**When it begins, inspect first.** Read the app, the schema, the Edge Functions, the Paystack
code and the verification and institution tables as they are then. Then present these for
review, before building anything:

- the full architecture;
- the migrations needed;
- the security and RLS changes;
- compliance notes (Google Play, and the JIPR link);
- the rollout and rollback plan.

## 1. Prices and what they open

| Plan | Price | Opens | Not included |
|---|---|---|---|
| Verified User Membership | ₦20,000 a month | Full access to the eligible paid and platform features | Bulk access codes, which are bought separately |
| Verified Institution Membership | ₦30,000 a month, only after an admin approves the institution's verification | Full institutional permissions and the Institution dashboard | Bulk access codes: institutions buy them separately |
| Complete Applicant Package | ₦2,500 (as now) | As now | Offline packs |
| Individual Exam Package | ₦1,150 (as now) | Verified papers only | IJMB, JUPEB and Direct Entry stay "Not available yet" for paid packs |

The applicant package rules stay as Step 2 built them.

## 2. Architecture

- **One system.** The existing Supabase project, Auth, RLS and Edge Functions, with Paystack,
  stay the only authority for what an account holds. No second database, sign-in or payment
  system.
- **A responsive website.** Not a PWA.
- **Fulfilment** is confirmed by the Paystack webhook, happens exactly once, and shows in the
  React Native app straight away.

## 3. Sign-up, one step at a time

A Netflix-inspired sequence, one step per screen, with original Campus branding: nothing is
copied from Netflix's name, logo, colours or artwork.

1. Landing page: enter your email.
2. Open the verification link sent to that email.
3. Choose an account type: Applicant, Undergraduate, Postgraduate, Lecturer or Institution.
4. Verification for that account type.
5. Compare the plans and see the order summary.
6. Pay with Paystack, through a checkout opened by an Edge Function.
7. The webhook confirms the payment, what was bought is granted once, and it shows in the app
   at once.

## 4. Bulk access codes

- Bought separately from the monthly memberships.
- Each code carries its package type and validity.
- No one's name by default. The buyer can keep a code for one student (`issued_to_user_id`).
- The student chooses the scope (exams, subjects and years) when redeeming, and it's locked then.
- One claim per code, made atomically: two people can't both redeem it.

## 5. Dashboards

- **User dashboard.**
- **Institution dashboard.**
- **Admin dashboard**, checked on the server, not only hidden on the page.

## 6. JIPR

- A JIPR section that links out to the independent journal website, for submissions, editorial
  and journal payments.
- It unlocks nothing in the Campus app. A journal payment never grants an app feature.
- The journal website's address: to be provided.

## 7. Google Play

- The Play Store app stays consumption-only: the `EXPO_PUBLIC_STORE_BUILD=true` rules apply.
- No prohibited payment links or checkout prompts in it.

## What's built now, and what this changes

As of Step 2 (`20261228120000_applicant_packages_step2.sql`):

| Area | Built now | This spec |
|---|---|---|
| Verified User | `verified_user`: ₦30,000, paid once. An admin approves it and it lasts 365 days from approval; renewing adds another 365 days. It gives a verified status, and the database lets a verified account submit sponsored ads (`sponsored_ads`), though the app has no ads screen yet. It opens no packages or paid features, and the badge isn't shown on profiles or posts yet. | A ₦20,000 monthly membership with full access to the eligible paid and platform features |
| Verified Institution | `verified_institution`: ₦50,000, on the same rules, with the institution's name and, if chosen, its school | ₦30,000 a month after admin-approved verification, with institutional permissions and a dashboard |
| Account types | Four workspaces, chosen in the app and kept on the phone: Applicant, Undergraduate, Postgraduate and Lecturer. "Institution" is only a verification tier (`account_verifications.tier`). | Five account types at sign-up, Institution included, each with its own verification |
| Payments | One-off Paystack payments: `paystack-init` (`quote`, `checkout` and `verify`) and `paystack-webhook` (signature check, fulfils once). No recurring billing anywhere in the repo. | Monthly memberships |
| Bulk codes | Already as in section 4: `product_key`, 365 days from redemption, `issued_to_user_id` empty unless kept for a student, the scope chosen at redemption and saved with the pack, one claim per code | No change expected |
| Store builds | `EXPO_PUBLIC_STORE_BUILD=true` leaves out prices, checkout, buying and redeeming codes, and their guides | Same rule |
| Admin | `app_admins` and `is_app_admin()`, with admin screens in the app (Settings → Question bank) | An admin dashboard on the website, behind the same server check |
| Website | None. The Expo app also builds for the web (Expo Router, single-page output), and that build is used for tests. | A responsive website, not a PWA |

**Before turning sales on.** The SQL in
[Turning sales on](applicant-packages-step2.md#turning-sales-on) puts `verified_user` and
`verified_institution` on sale on today's terms (₦30,000 and ₦50,000, a year from approval). To
keep them off sale until this phase, leave those two out of its first list. The Verify screen
then says "Verified accounts aren't on sale yet."

## Open questions for the plan

- Which features count as "eligible paid and platform features" for the Verified User
  Membership: for example, whether it covers the Complete package's papers and tools for every
  exam, and offline packs.
- Monthly billing: Paystack recurring payments, or a one-month membership bought again each
  month. What happens when a payment fails or a membership is cancelled.
- If verified accounts go on sale before this phase, what people who bought a yearly
  verification keep.
- What each account type's verification checks, and what an admin needs to see to approve an
  institution.
- What "full institutional permissions" covers: for example sponsored ads, buying and handing
  out bulk codes, and seeing how its students use them.
- How the app picks up a website purchase at once (Realtime, or a refresh when the app opens).
- The website's name and look: School Vault, or a Campus name.
- Where the website is hosted, and its domain.
- The JIPR website's address, and whether the store build shows the JIPR link at all.
