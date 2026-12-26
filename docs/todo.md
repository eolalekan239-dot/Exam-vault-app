# School Vault: the to-do list

Everything we've talked about that isn't built or finished yet, in one place. Last checked
against `main` on 26 December 2026, after pull requests #31 and #25 were merged, and updated the
same day with your decisions.

How the list works:

- **The Admission tab comes first.** It's the Applicant workspace's second tab, labelled
  "Admission" (the Admission Hub). Everything for applicants goes under that heading and isn't
  mixed in with the rest.
- When an item is built, it comes off the list. When something new is asked for and isn't built
  straight away, it goes on.
- "Your side" items are things only you can do, such as dashboard settings, keys and decisions.
  Everything else is something to build.
- **Parked** items stay on the list, marked Parked, until you say to build them.
- Decisions you've made are under "Decided", so they aren't asked again.

## Admission tab

### What's on the tab today

These are built and working, so you can find them:

- At the top: **Admission portal** and **Change school**, or **Pick a target school**.
- **Practice today**: the free 10-question drill, and practice for JAMB UTME, WAEC, NECO and
  Post-UTME. **Pre-degree packs** opens the IJMB, JUPEB, NCE and Pre-Degree packs.
- **Practise and check**: Exam practice, the IJMB, JUPEB, NCE and Pre-Degree packs, Mistake Vault,
  Points calculator, UTME simulator and Direct Entry checker.
- **Getting into (your school)**: the admission steps, with **School news** and **JAMB**.
- **Cut-off marks**: Aggregate calculator, Subject combination and Points calculator.
- **More for applicants**: Search past questions, Question packs, Study Notebook, and Packages &
  access codes (called My packages in store builds).

### Still to build

1. **Post-UTME packages.** They're switched off until verified Post-UTME papers are added and
   checked by hand. This needs a way to add them school by school, in the app's Question bank
   screen or the website's admin, and then switching Post-UTME on.
2. **Parked: IJMB, JUPEB and Direct Entry packages.** They show "Not available yet"
   because there are no verified past questions for them. Their drills, packs and calculators
   keep working.
3. **Parked: more question sources besides ALOC.**
4. **A screen to review questions sent in.** Questions and AI explanations from students' drills
   wait in the database as "pending" (`applicant_question_submissions`). The database can approve
   or reject them, but no screen does it yet, so they stay pending.
5. **Paystack refunds.** Refunds don't come in from Paystack yet. Until they do, you record one
   with one line of SQL (see [applicant-packages.md](applicant-packages.md), "How a purchase
   works").
6. **Each school's cut-off marks and Post-UTME dates.** Not shown, because there's no source we
   can check for every school and course. The tab sends students to the school's news and
   admission pages instead.

### On the School Vault website (Step 4, waits for your go-ahead)

- Buying packages and bulk codes on the website, because the Play Store app doesn't sell. A
  purchase shows up in the app on the same account.
- Each student's dashboard: active packages, end dates and payment history.
- A bulk code console for tutorial centres: make a batch, keep a code for one student, cancel
  unused codes and see who redeemed them.
- Admin tools: which papers the bank has, switching each package on or off, and reported
  question errors.

### Your side, to start selling packages

Skip any you've already done:

1. In the app: Settings → **Question bank** → **Read ALOC's list** for JAMB, WAEC and NECO.
2. Once they show verified papers, run the "Turning sales on" SQL
   ([applicant-packages-step2.md](applicant-packages-step2.md), "Turning sales on").
3. Check the prices.
4. Buy a package with a Paystack test card: Settings → **Packages & access codes**. If it's paid
   but no package appears, check the webhook URL in Paystack's **Test mode** field.
5. For real sales: put your live key (`sk_live_…`) in Supabase → Edge Functions → Secrets, and
   set the webhook URL in Paystack's **Live mode** too.

## Your side (other things only you can do)

1. **Step 3 deploy (Study Mode and relationship status).** Actions → **Supabase deploy** from
   `main`, with **Apply the changes** off, then again with it on. It should run exactly two
   files: `20261228130000_study_mode.sql` and `20261228140000_relationship_status.sql`.
2. **Turn on the weekly backup.** It runs every Sunday and shows green, but it hasn't saved
   anything yet. It skips the backup because two GitHub secrets are missing: `SUPABASE_DB_URL` and
   `BACKUP_PASSPHRASE`. The steps are in [backups.md](backups.md), "Turn it on (once)".
3. **Email code length.** Supabase → Authentication → Sign In / Providers → Email → **Email OTP
   Length**: set it to 6. I can't see from here whether it's done. Until it is, the codes have 8
   digits, and the app accepts them.
4. **School photos (optional).** Actions → **School photos** has never run. It collects
   free-licence photos of schools' gates and main buildings for you to approve in Settings →
   **Review school photos**. To send them to that screen, it needs the `SUPABASE_SERVICE_ROLE_KEY`
   GitHub secret. Sources that need a key of their own (Flickr, Mapillary and Openverse) are
   skipped without it. Details: `scripts/school-images/README.md`.

## Decided

You made these decisions on 26 December 2026. They aren't asked again.

1. **Verified memberships:** the website plan's monthly model. A Verified User pays ₦20,000 a
   month, with 7 personal points a month as the opening proposal. A Verified Institution pays
   ₦30,000 a month, only after it's approved. Both stay off sale until Step 4.
2. **School-fee payment pages** such as Remita stay allowed in links, posts, chats and profiles.
3. **Text that's shortened on purpose stays shortened** for now: message previews, web addresses
   and file names, and long numbers on the exam calculator.
4. **The website plan's open questions** each have a default now, to confirm at the start of
   Step 4 (the last section of [school-vault-website-spec.md](school-vault-website-spec.md)).

## Step 4: the School Vault website

Nothing is built. It waits for your go-ahead after Steps 2 and 3 are deployed. The full plan is
in [school-vault-website-spec.md](school-vault-website-spec.md).

- Sign-up one step at a time: email, verification link, account type, that type's verification,
  a plan, Paystack, then the webhook grants it.
- Verified User and Verified Institution memberships, and a screen for an admin to review each
  request. Today an admin reviews one in Supabase, and the verified badge isn't shown on profiles
  or posts.
- The entitlement engine: six kinds of access kept apart, and a feature catalogue admins edit.
- Personal points for Verified Users, kept in a ledger.
- Dashboards for students and for institutions.
- The `/admin` portal: Overview, People & Institutions, Commerce & Content, Communications Centre,
  and System & Security.
- The institutional email directory, with published addresses only.
- The Communications Centre for writing to schools, under the NDPA rules; emails to School Vault
  users; and one support inbox for in-app reports and emails.
- Sponsored ads. The database table and its review rules exist, but nothing shows, creates or
  reviews ads yet.
- One account, phase 3: saving the account type on the account, not just on the phone.
- A JIPR page that links to the journal's own website.

## Campus Social and chat

1. **Photos and videos in room and private chats.** Not built. This needs a database change (so
   another deploy), private storage for private chats, photos in the message bubbles with tap to
   view, and report and hide. Video also needs a size limit, because Expo Go can't shrink videos.
2. **Link cards in chats.** A web page is sent as a PDF card today. A link card needs a database
   change.
3. **Lock-screen notifications.** In-app alerts and the red badge work. Alerts on the phone's lock
   screen need a development or store build, `EXPO_PUBLIC_REMOTE_PUSH=on`, and a sender on
   Supabase, which isn't built.
4. **A room opened from a link** is titled "Chat room" instead of its own name.

## Other workspaces

- **Parked: Undergraduate SIWES Logbook, Technical Report Studio and Final Year Project
  Studio.** The Help Center says they aren't built and points to the thesis templates.
- **Parked: more Postgraduate and Lecturer tools** beyond the ones already in their hubs.
- **Undergraduate:** syncing courses from the partner website (examvault.com.ng) waits for its API
  address and key. No build has them, so that section stays hidden.
- **Lecturer:** questions that lecturers send to the bank wait as "pending". No screen approves
  them. Today each one takes a line of SQL (see [social-setup.md](social-setup.md)).

## SchoolVault AI

1. **The AI without a key of your own.** Each student adds their own Gemini key (free tier) or a
   Pollinations key. To offer the AI to everyone, a small server (an Edge Function) would hold one
   key, with a limit for each student.
2. **Claude as a third choice**, next to Gemini and Pollinations. It was taken out earlier and can
   come back.

## Things that need a development build

Expo Go can't run these:

- A real home-screen icon for a portal page. **Add to School Hub** is the stand-in.
- MapLibre for the campus map. The map stays on its current library.
- Lock-screen notifications (see Campus Social above).

## Before a Play Store or App Store release

1. **No store build has been made.** An EAS production build uses your Expo plan, so it waits
   for your OK.
2. The store build sets `EXPO_PUBLIC_STORE_BUILD=true`. That hides prices, checkout and code
   redemption.
3. Android store builds need a Google Maps key (`GOOGLE_MAPS_API_KEY` in EAS). Expo Go doesn't.
4. Saving passwords on iPhone in the store app needs the app linked to the website's domain
   ([PASSWORD_AUTOFILL.md](PASSWORD_AUTOFILL.md)), so it waits for the domain.

## Small fixes held for a polish pass

You asked to hold the first three:

1. **Contact support** and **Fix a link** do nothing when no email app opens.
2. The share buttons on Feed posts, page invites and AI results do nothing when the share screen
   fails.
3. When Paystack's page doesn't open, the payment panel still says "Finish paying on Paystack's
   page".
4. In the web version, choice chips don't tell screen readers that they're picked.
5. Small optional Expo package updates (`npx expo install --check`).

## Help Center: guides still missing

Every new feature gets its guide in the same task (see `CLAUDE.md`). These were built earlier
and still have no step-by-step guide of their own:

- School news and the news reader
- Notes
- Pages: **New page** and **Join a page**
- **Course storefront**
- The **My Vault** tab
- Sharing a place, timetable, tasks or reading plan to a chat. Live location is one step in the
  campus map guide.
- **Suggest a photo** of your school
- Postgraduate: **Thesis studio**, **Concept note and proposal**, **Defence practice**, **Journal
  checker**, **PG readiness** and **Citation helper**. The Research Hub guide only lists them.
- Lecturer: **NRF concept note**, **Reviewer response**, **Course outline**, **Supervision** and
  **Lecturer card**. The Faculty Hub guide only lists them.
- The admin screens in Settings: **Question bank**, **Review links**, **Review campus maps** and
  **Review school photos**.

## Check on your phone

These couldn't be tested here:

- The camera, gallery and video recording (Study Notebook, and the AI's + button)
- The microphone: voice notes, and speaking a question
- Real Gemini answers, in SchoolVault AI and in the map search
- Switching schools a few times (the old School Hub crash)
- A real sign-up email, and Google Password Manager saving the login
- Printing or saving a PDF on your real school portal
- Study Mode and relationship status, after the Step 3 deploy
