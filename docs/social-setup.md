# Campus social: setting up Supabase and Cloudinary

Campus social (accounts, profiles, the inter-school feed, comments, likes, reports and blocks,
room chat, the link directory and in-app notifications) runs on **Supabase**. Feed photos go to
**Cloudinary**. The app is already connected to the SchoolVault Supabase project
(`https://awfcawylfjctjnlclpzh.supabase.co`): its URL and publishable key are built in
(`src/services/social/config.ts`), so every build and every Expo Go update connects without any
settings. Until the SQL below has been run, the app shows "Campus social is almost ready" and
the rest of the app works as before.

**Status of the SchoolVault project (10 Dec 2026):** the SQL in step 2 has been run (through the
Supabase Management API), custom SMTP is on, and both email templates send `{{ .Token }}` codes.
One setting is left: the email code length (step 3c).

| What | Where it lives |
| --- | --- |
| Accounts (email and password) | Supabase Auth |
| Profiles, posts, likes, comments and replies, reports, blocks, rooms and messages, links, notifications | Supabase database, with row level security on every table |
| Live room chat and the notification badge | Supabase Realtime |
| Avatars and small files (10 MB each) | Supabase Storage, bucket `campus-files` |
| Feed photos | Cloudinary, unsigned preset `exam-vault`, folder `campus_social` |
| Videos and other heavy resources | Never uploaded: shared as checked `http(s)://` links |

**Keys rule.** The app only ever holds public values: the Supabase project URL, the publishable
(or legacy anon) key, the Cloudinary cloud name and the unsigned preset name. Never put a Supabase
secret key (`sb_secret_…`), the `service_role` key, the database password or a Cloudinary API
secret in the app, in `.env`, or in an `EXPO_PUBLIC_` variable. If the app is given a Supabase
secret key, it refuses it and keeps campus social off.

Steps 1 to 6 are one-time. They take about 30 minutes. The SchoolVault project already exists,
so start at step 2.

---

## 1. Create the Supabase project

1. Sign in at [supabase.com/dashboard](https://supabase.com/dashboard) and choose **New project**.
2. Give it a name (for example `schoolvault`), and choose a strong **database password**. Save the
   password in a password manager: backups need it (see [backups.md](backups.md)).
3. Choose the region closest to your students, then create the project and wait until it's ready.

## 2. Run the SQL

**Easiest:** the **Supabase deploy** workflow runs every file in `supabase/migrations/` that the
database doesn't have yet, in order, from GitHub: see [Deploying the database and the payment
functions](supabase-deploy.md). It also deploys the payment Edge Functions. The steps below do the
same by hand in the SQL Editor.

The whole schema is in one file: [`supabase/migrations/20261209120000_campus_social.sql`](../supabase/migrations/20261209120000_campus_social.sql).
It creates the tables, row level security policies, triggers, the `campus-files` Storage bucket
with its policies, the Realtime publication and seven starter chat rooms.

1. Open the raw file: <https://raw.githubusercontent.com/eolalekan239-dot/Exam-vault-app/main/supabase/migrations/20261209120000_campus_social.sql>
   (or open the file on GitHub and select **Raw**), select all the text and copy it.
2. In the Supabase dashboard, open **SQL Editor** and start a new query.
3. Paste the whole file and select **Run**. If the editor warns about destructive operations,
   choose to run it anyway. The file drops and recreates only its own policies and triggers,
   and deletes no table (see "Tables from an older setup" below).
4. It should end with "Success. No rows returned". To check:
   - **Table Editor** lists `profiles`, `posts`, `post_likes`, `post_comments`, `reports`,
     `blocks`, `chat_rooms` (with 7 rooms), `chat_messages`, `link_directory`, `notifications`
     and `push_tokens`.
   - **Storage** has a bucket named `campus-files`.
   - **Database → Publications → supabase_realtime** includes `chat_messages` and `notifications`.

The file is safe to run again. When a later migration file is added to `supabase/migrations/`,
run only the new file, the same way.

**The later files, in this order** (each is safe to run again):

1. [`20261210120000_friends_and_private_chat.sql`](../supabase/migrations/20261210120000_friends_and_private_chat.sql):
   friend requests, the friends list and private chats between friends. Adds the `friendships`
   and `direct_messages` tables, and both to the Realtime publication.
2. [`20261211120000_sharing.sql`](../supabase/migrations/20261211120000_sharing.sql): sharing a
   place, a timetable, a task list or a PDF into chats, rooms and the feed. Adds the `shares`
   table, a `share_id` and `share_preview` column to `chat_messages`, `direct_messages` and
   `posts`, and the `open_share` and `delete_share` functions. It needs the friends file first.
3. [`20261212120000_live_location.sql`](../supabase/migrations/20261212120000_live_location.sql):
   live location in a chat, for 15 minutes, 1 hour or 8 hours. Adds the `live_locations`
   table (one point per share, readable only by the chat it was shared in) and the
   `put_live_location` and `stop_live_location` functions, and adds the table to the Realtime
   publication. It needs the sharing file first.
4. [`20261213120000_roles_and_suggestions.sql`](../supabase/migrations/20261213120000_roles_and_suggestions.sql):
   the four workspaces. Adds the **Suggestions** room (ideas, feature requests, bug reports and
   feedback, with optional Feature, Bug, Portal and Study tags on room messages), the
   `question_bank` table (IJMB, JUPEB, NCE, Pre-Degree and PG entrance questions in ALOC's
   shape, and exam papers lecturers send for undergraduates) and the `lecturer_cards` table
   (office hours, research interests, Google Scholar and ORCID on a lecturer's campus
   profile). It needs the live location file first. Questions lecturers send wait as
   `pending`; approve one in the SQL Editor with
   `update public.question_bank set status = 'approved' where id = '<question id>';`.
5. [`20261214120000_school_photos.sql`](../supabase/migrations/20261214120000_school_photos.sql):
   school photos behind the School Hub card and the Home welcome card. It adds:
   - `school_photos`: one approved photo per school, with its credit;
   - `school_photo_candidates`: photos waiting for review;
   - `app_admins`: who may review them;
   - a starter set of 14 freely licensed gate and building photos.

   Make yourself an admin once, then **Review school photos** shows in Settings:
   `insert into public.app_admins (user_id, note) select id, 'owner' from auth.users where email = 'you@example.com';`.
   Finding more photos: [`scripts/school-images/README.md`](../scripts/school-images/README.md).
   It needs the roles file first.
6. [`20261215120000_school_media.sql`](../supabase/migrations/20261215120000_school_media.sql):
   the photo checks, the `school_media` view (each school's top 3 photos) and the tables that keep
   the Google Maps photo fallback within its monthly cap. It needs the school photos file first.
7. [`20261216120000_applicant_workspace.sql`](../supabase/migrations/20261216120000_applicant_workspace.sql):
   the Applicant workspace. It adds the question bank, the daily free drill, the Mistake Vault,
   passes, Paystack payments and `SV-XXXX-XXXX` access codes, and the `sv_products` price list. It
   keeps the `payment_transactions`, `access_codes` and `user_entitlements` tables a project may
   already have, with their rows, and adds columns. The payment Edge Functions need this file:
   see [Deploying the database and the payment functions](supabase-deploy.md).
8. [`20261218120000_suggestions_and_reports.sql`](../supabase/migrations/20261218120000_suggestions_and_reports.sql):
   renames the Suggestions room to **Suggestions & App Reports**. It also adds the optional
   `area` badge (which part of the app a message is about) to room messages. Suggestions and bug
   reports are messages in `chat_messages` with `room_id = 'suggestions'`; there's no separate
   table.
9. [`20261220120000_campus_mapping.sql`](../supabase/migrations/20261220120000_campus_mapping.sql):
   campus maps students build together (**Map your campus** in the app). It turns on the
   **PostGIS** and **pgRouting** extensions in the `extensions` schema, and adds
   `campus_places` (pins students drop), `campus_nodes` and `campus_paths` (walking paths
   recorded on foot, with their length and whether they're restricted), `map_reviews` (accurate
   or not) and `map_reports` (missing or wrong places and paths, posted in the Suggestions &
   App Reports room with a **map** tag). Walking directions use `pgr_dijkstra` over the open
   paths only and never fall back to a straight line. Admins (`app_admins`, from file 5) get
   **Review campus maps** in Settings for places and paths students rated wrong. It needs the
   suggestions file first.
10. [`20261221120000_link_safety.sql`](../supabase/migrations/20261221120000_link_safety.sql):
   rules for **Links & directories**. Payment and checkout links (Paystack, Flutterwave, Stripe,
   PayPal, Selar and similar) and shortened links (bit.ly, TinyURL and similar) are refused when a
   link is added or its address changed; the list is the `link_rules` table. Links still go live
   straight away. One that 3 students report is hidden as before, and now the student who shared
   it gets a notification and still sees it, marked hidden. Admins (`app_admins`, from file 5) get
   a notification and **Review links** in Settings: **Keep it** shows the link again and clears
   its reports, **Remove** deletes it, and the student is told either way. Links already in the
   directory that break a rule are hidden when the file runs, for an admin to remove.
11. [`20261222120000_post_and_chat_link_rules.sql`](../supabase/migrations/20261222120000_post_and_chat_link_rules.sql):
   the same rules for **feed posts** (the text, the link and its title), **comments**, **chat
   rooms** and **private chats**. Only web addresses are checked: account numbers, bank names,
   prices, phone numbers, pickup spots, Google Maps (`maps.app.goo.gl`) and WhatsApp (`wa.me`)
   links always pass, and so does a site's bare name ("I paid on paystack.com"). A page on a listed
   site is refused whether or not it starts with `https://` ("paystack.com/pay/…",
   "www.paystack.com"). Posts and messages sent before the file runs aren't changed, and likes,
   comments and read receipts on them still work. In **Links & directories** the title and
   description are now checked too, and existing links with such a link in either are hidden for
   an admin to remove. It also takes `goo.gl` off the shortener list, because Google Maps share
   links use it. It needs file 10 first.
12. [`20261223120000_profile_link_rules.sql`](../supabase/migrations/20261223120000_profile_link_rules.sql):
   the same rules for **campus profiles**: the name, About you, school name, faculty, department
   and level. A new profile is checked whole; a change is checked only in the text that changed,
   so a profile saved before the file runs can still change its photo or level. Those older
   profiles aren't changed; the app asks the student to take an old link out the next time they
   edit their profile. It needs file 11 first.
13. [`20261224120000_payment_status_and_isolation.sql`](../supabase/migrations/20261224120000_payment_status_and_isolation.sql):
   the payment tables fit the payment functions and keep each student to their own rows.
   `payment_transactions_status_check` allows every status the functions write (`pending`,
   `init_failed`, `failed`, `abandoned`, `reversed`, `success`, `amount_mismatch`,
   `paid_unknown_product`) and replaces an older rule that allowed only `pending`, `success` and
   `failed`. Each of `payment_transactions`, `access_codes` and `user_entitlements` gets an
   owner-only policy, older policies that let everyone, anon or authenticated users in are
   removed, and students can only read the tables. A view over them that students can read runs
   with the reader's rights. It needs file 7 first.
14. [`20261225120000_keep_payments_on_account_delete.sql`](../supabase/migrations/20261225120000_keep_payments_on_account_delete.sql):
   deleting an account keeps its payment records. `payment_transactions.user_id` gets one link to
   `auth.users`, `ON DELETE SET NULL` (`payment_transactions_user_fkey`), in place of any other.
   An older setup's `ON DELETE CASCADE` link deleted a student's payments with their account,
   and **Delete campus account** (now **Delete School Vault account**) failed for a student who had bought codes in bulk, because each
   code points at its payment. Columns that deleting an account empties allow null, so the delete
   can't fail on them. Passes still end with the account; codes the student bought keep working.
   It needs file 13 first.
15. [`20261226120000_applicant_orders_and_packs.sql`](../supabase/migrations/20261226120000_applicant_orders_and_packs.sql):
   Step 1 of the applicant packages. It adds:
   - prices: the Complete Applicant Package (₦2,500, up to 3 years a subject), one ₦1,150
     package per exam (up to 4 years) and the two verification tiers, all off sale until Step 3;
   - bulk discounts per code;
   - `applicant_papers`, the verified past papers: only those years can be chosen, and an exam
     opens only once it has one (Post-UTME, IJMB, JUPEB and Direct Entry start closed);
   - orders that keep what was bought and its price;
   - packs that stack, each with its own end date;
   - codes that carry only the package: each student chooses their own exams, subjects and years
     when they redeem one, and a buyer can reserve a code for one student;
   - bank reads that serve a pack holder only their own exams, subjects and years.

   Old passes, codes and payments aren't touched; `sv_legacy_pass_features` says what each old
   pass unlocks. See [applicant-packages.md](applicant-packages.md). It needs file 14 first.
16. [`20261226130000_read_receipts_and_sponsored_ads.sql`](../supabase/migrations/20261226130000_read_receipts_and_sponsored_ads.sql):
   - makes sure private messages keep `read_at` and their live updates;
   - adds `account_verifications` (Verified User and Verified Institution requests; an approval
     lasts 365 days from the day it's approved);
   - adds `sponsored_ads`: ads from verified accounts, approved by an admin, with the same link
     rules as posts and chats.

   It needs file 15 first.
17. [`20261228130000_study_mode.sql`](../supabase/migrations/20261228130000_study_mode.sql):
   Study Mode, kept with the student's account.
   - `study_mode_states` holds one row per account. Students read only their own row and write
     it only through `study_mode_set`; `study_mode_get` reads it back with the server's clock.
   - A break is 5 or 10 minutes, counted by the server's clock, so a phone can't make it longer.
     A change older than the one saved doesn't undo it.
   - While Study Mode is on, and not on a break, the server refuses the student's new posts, post
     edits, comments, likes, room and private messages, friend requests and accepting one (hint
     `study_mode`). Live location in a chat, reports, blocks, deletes, profile edits, Links &
     directories and everything academic still work.
   - Nothing is deleted: what others send the student is stored and shows when Study Mode ends.

   It needs file 16 first.
18. [`20261228140000_relationship_status.sql`](../supabase/migrations/20261228140000_relationship_status.sql):
   adds the optional `profiles.relationship_status` (`single`, `in_relationship`,
   `prefer_not_to_say`, or empty). Existing profiles start empty. Students set and clear their
   own, and it's read like the rest of About you (signed-in students only). It needs file 17 first.

**Tables from an older setup.** If the project already has a table with one of these names
that came from another setup (in the SchoolVault project: `profiles`, `posts` and `chat_messages`,
with columns such as `full_name`, `content` and `message`), the file renames it instead of
deleting it, for example to `profiles_old_20261210_0915`, rows included. It also removes a
trigger on `auth.users` that copies new sign-ups into `profiles`, because the app creates each
profile itself and that trigger would make sign-ups fail. The **Results** panel lists what was
renamed or removed. Delete the `_old_` tables in the Table Editor once you no longer need them.

## 3. Set up sign-in emails

Students sign up with an email address and a password. Supabase's built-in email service is for
testing only: **it only sends to members of your Supabase organization, and at most 2 emails an
hour.** Students outside your team would never get their confirmation or reset emails.

### 3a. Email delivery (choose one)

- **Recommended: custom SMTP.** Create an account with an email provider that supports SMTP, for
  example Resend, Brevo, Postmark, Twilio SendGrid, AWS SES or ZeptoMail, and verify a sender
  address or domain with them. Then in Supabase open **Authentication → Emails → SMTP Settings**
  ([direct link](https://supabase.com/dashboard/project/_/auth/smtp)), turn on custom SMTP and
  enter the provider's host, port, username, password and your sender address. Afterwards, raise
  the email limit under **Authentication → Rate Limits** to suit your number of students.
- **For a quick test only:** open **Authentication → Sign In / Providers → Email** and turn
  **Confirm email** off. New students are signed in straight away, but **Forgot password?** still
  needs custom SMTP.

### 3b. Put the code in the emails

Students type a code from the email inside the app: a link in an email would open a browser, and
can't open the app in Expo Go. So both templates show the code, `{{ .Token }}`, and no link. Open
**Authentication → Emails → Templates** ([direct link](https://supabase.com/dashboard/project/_/auth/templates)):

- **Confirm signup** (subject, for example: `Your SchoolVault verification code`):

  ```html
  <h2>Confirm your SchoolVault email</h2>
  <p>Your verification code is:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
  <p>Type it in SchoolVault to finish creating your School Vault account.</p>
  <p>If you didn't sign up, ignore this email.</p>
  ```

- **Reset password** (subject, for example: `Your SchoolVault password reset code`):

  ```html
  <h2>Reset your SchoolVault password</h2>
  <p>Your password reset code is:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
  <p>Type it in SchoolVault, under School Vault account → Forgot password?, then choose a new password.</p>
  <p>If you didn't ask for this, ignore this email.</p>
  ```

Save each template.

What students see in the app:

- **Sign-up:** after **Create account**, "Check your email" with a box for each digit. Pasting the
  code, or the keyboard's suggestion from Mail, fills it in and confirms at once. The code is
  checked with `verifyOtp` type `signup`, which signs the student in; next is their profile.
- **Signing in before confirming:** instead of an error, the same code screen, with **Resend code**.
- **Forgot password?:** a code screen first (checked with `verifyOtp` type `recovery`, which signs
  the student in), then **Choose a new password**, with **Skip for now**.
- **Resend code** counts down from 60 seconds, because Supabase sends at most one email a minute to
  an address. A new code replaces the old one. Wrong or expired codes, waits and email limits each
  get a clear message, and successes are confirmed on screen before the app moves on.

### 3c. Other Auth settings

- **Email code length: set it to 6.** Open **Authentication → Sign In / Providers → Email**
  ([direct link](https://supabase.com/dashboard/project/_/auth/providers)) and set **Email OTP
  Length** to `6`, then save. The SchoolVault project is set to 8 today, so its emails carry
  8-digit codes. The app accepts those too (6 to 10 digits), but its screens say "6-digit code".
  **Email OTP Expiration** is 3600 seconds (an hour), which suits students switching to their email
  app and back.
- **Site URL** (**Authentication → URL Configuration**): with code-only emails nothing links to
  it, so it can stay as it is. If you ever put a link back in a template, set it to your website.
- Leave **CAPTCHA** protection off. The app doesn't send CAPTCHA answers, so turning it on would
  block every sign-up.
- Optional: in the Email provider's settings, set the minimum password length to 8, to match the
  app.

## 4. The keys: already in the app

The app has the SchoolVault project's two public values built in (`src/services/social/config.ts`),
so there is nothing to set for Expo Go, `eas update` or new builds:

| Value | Built in |
| --- | --- |
| Project URL | `https://awfcawylfjctjnlclpzh.supabase.co` (no `/rest/v1`) |
| Publishable key | `sb_publishable_YBib72nVUG0hV81xkbN3Wg_jMYKWd1C` |

Supabase describes publishable keys as safe to expose in web pages, mobile apps, GitHub Actions
and source code: they reach only what row level security allows
([API keys](https://supabase.com/docs/guides/api/api-keys)). The secret key (`sb_secret_…`) and the
`service_role` key never go in the app.

### 4a. Pointing a build at another project (optional)

To use a different Supabase project, for example a test copy, set both of these. They replace the
built-in values, and a URL set this way is never paired with the built-in key:

| Variable | Value |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | That project's URL, like `https://abcdefghijklmnop.supabase.co`. A pasted `/rest/v1/` is removed. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | That project's publishable key (`sb_publishable_…`). The legacy `anon` key (a long `eyJ…` key) also works, but Supabase plans to turn legacy keys off in early 2027. |

- **For Expo Go (the GitHub Action that publishes every branch):** the workflow
  `.github/workflows/eas-update.yml` builds each update with the variables in the EAS **preview**
  environment. On expo.dev, open **exam-vault-app → Environment variables**
  ([direct link](https://expo.dev/accounts/ejayleycons-team/projects/exam-vault-app/environment-variables)),
  choose **Add Variables**, tick **preview** and choose **Plain text** visibility (`eas update`
  can't read secret variables). Then publish again: push to `main`, or open GitHub **Actions →
  EAS Update → Run workflow**. With EAS CLI instead (`npx eas-cli@latest login` first):

  ```sh
  npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_URL --value https://YOUR-REF.supabase.co --environment preview --visibility plaintext
  npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value sb_publishable_YOUR_KEY --environment preview --visibility plaintext
  ```

  Delete both variables to go back to the built-in project.
- **For local development:** copy `.env.example` to `.env`, fill in the two values, then restart
  `npx expo start`. `.env` is git-ignored. Never commit it.

## 5. Create the Cloudinary preset for feed photos

The app uploads feed photos (compressed on the phone to at most 1600 px, as JPEG) to
`https://api.cloudinary.com/v1_1/uplyffq/auto/upload` with `upload_preset=exam-vault` and
`folder=campus_social`, and stores only the returned `secure_url` with `media_type: 'image'`.
It needs an **unsigned** preset with that name:

1. Sign in to the [Cloudinary Console](https://console.cloudinary.com) and check the **Cloud
   name** on the dashboard. The app uses `uplyffq`. If yours is different, the app must use
   yours: set `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME` in the EAS preview environment (as in step 4a)
   or change the default in `src/services/social/config.ts`. Cloudinary answers "Unknown API
   key" for a cloud name it doesn't know, and the app then says photo posts aren't switched on.
2. Open **Settings → Upload → Upload presets** ([direct link](https://console.cloudinary.com/app/settings/upload/presets))
   and choose **Add Upload Preset**.
3. Set:
   - **Upload preset name:** `exam-vault`
   - **Signing mode:** Unsigned
   - **Asset folder:** `campus_social`
   - **Allowed formats:** `jpg,png,webp` (the app always sends JPEG; this stops anything else,
     video included)
   - **Disallow public ID:** on, if your Console shows it
   - Optional, under the transformations settings, an **incoming transformation** of
     `c_limit,w_2000,h_2000`, which caps the size of anything stored with this preset
4. Select **Save**.

To check, post a photo in the app: it appears in the Media Library under `campus_social`.

Good to know:
- An unsigned preset's name is public. Anyone who finds it can upload images to your account, so
  keep the format limit on and check usage on the Cloudinary dashboard now and then. If the
  preset is abused, create a preset with a new name, set `EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET` to
  it in the EAS preview environment, publish again and delete the old preset.
- Presets can't limit file size, which is why the app compresses photos before uploading.
- Deleting a post doesn't delete its photo from Cloudinary (an unsigned app isn't allowed to).
  Remove photos in the Media Library when needed.
- The app falls back to cloud `uplyffq` and preset `exam-vault`, so the two Cloudinary variables
  only need setting if you change them.

## 6. Storage for avatars and small files

Nothing to do: the SQL created the `campus-files` bucket. Each file can be up to 10 MB. Allowed
types are images, PDF, Word, PowerPoint, Excel, text, Markdown, CSV, JSON, RTF, EPUB and ZIP.
Video is not allowed. Students can only upload, replace and delete files in their own folder
(named after their user id).

The bucket is public: anyone with a file's link can open it, as on most social apps. Students
shouldn't share private documents there. You can browse and delete files under **Storage →
campus-files**.

---

## Looking after campus social

### Moderation

- Any post, comment, chat message or link that **3 different students** report is hidden
  automatically. Each report is in the `reports` table (who, what, why).
- Payment, checkout and shortened links are refused in posts, comments, rooms, private chats and
  Links (files 10 and 11). The sites are in the `link_rules` table: see
  [Links](supabase-deploy.md#links) to add one.
- Links have their own screen: **Settings → Review links** (admins only, from file 10) lists
  hidden and reported links with **Keep it** and **Remove**.
- To bring back a post, comment or message, open its table (`posts`, `post_comments` or
  `chat_messages`) in **Table Editor** and set `hidden` to `false`. To remove it, delete the row.
- To remove a student completely, open **Authentication → Users**, select them and delete the
  user. Their profile, posts, comments, messages and links go with them.
- Each student's blocks are in the `blocks` table. Blocking works both ways: neither sees the other.
- Rooms: edit the `chat_rooms` table to add, rename or reorder rooms. Each school also gets its
  own room automatically, open to students who chose that school in their profile.

### The free plan

- Supabase's free plan has **no automatic backups**. Follow [backups.md](backups.md).
- Supabase pauses free projects that get no traffic for about a week. If that happens, restore
  the project from the dashboard.
- Usage limits (database size, Storage, bandwidth, monthly active users) are on the project's
  **Usage** page.

### Remote push, later

In-app notifications (likes, comments and replies, the red badge on the bell) already work in
Expo Go, through Realtime. Notifications on the phone's lock screen need three more things:

1. A development or store build (`npx eas-cli@latest build --profile development`). Expo Go
   can't receive this app's remote pushes.
2. `EXPO_PUBLIC_REMOTE_PUSH=on` in that build's environment. The app then saves each phone's
   Expo push token in the `push_tokens` table (`src/services/social/push.ts`).
3. A sender on the server: for example a Supabase Database Webhook on inserts into
   `notifications` that calls an Edge Function, which looks up the recipient's tokens in
   `push_tokens` and sends them to Expo's push service. The function runs on Supabase's servers,
   so it may use the secret key; the app never does.

## Checking it works

With two test accounts (on two phones, or one after the other):

1. Open the **Feed** tab, then **Campus**, then **Sign in or create account**, and choose
   **Create account**. Type the code from the email.
2. Create a profile: name, @username (a taken one is flagged as you type), About you, school,
   department, level and photo.
3. Post with a photo and a tag. On the other account, like it and comment. The first account's
   bell shows a red badge, and **Alerts** lists both.
4. Tap the author's name or photo on a post or comment to see their profile.
5. Try **Rooms** (messages arrive live), **Links** (add a YouTube link), **Report** and **Block**.
6. Turn on airplane mode: the feed, rooms and notifications you've loaded stay readable, and the
   app says you're offline.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "Campus social is almost ready" | The SQL hasn't been run yet, or it stopped with an error. Run the whole file (step 2) and check it ends with "Success". Then tap **Check again**. |
| "Campus social is coming" | This build has no Supabase settings: an `EXPO_PUBLIC_SUPABASE_URL` was set without its key (step 4a). Set both, or delete both to use the built-in project. |
| "This build was given a secret Supabase key" | Replace the key with the publishable (or anon) key, then publish again. |
| Sign-up or **Forgot password?** says "The email couldn't be sent" | Supabase's built-in email only reaches your team (the project's Auth logs say "Email address not authorized"). Set up custom SMTP (step 3a). |
| "Too many emails were sent just now" | The project's hourly email limit was reached. Raise it under **Authentication → Rate Limits** (custom SMTP needed). |
| "Wait 42 seconds, then ask for a new code" | Supabase sends one email a minute to an address. **Resend code** counts down and works again after that. |
| The email has an 8-digit code, the app says 6 | Set **Email OTP Length** to 6 (step 3c). Until then, type all 8 digits: the app accepts them. |
| The email has no code | Add `{{ .Token }}` to the templates (step 3b). |
| "Photo posts aren't switched on yet" (with **Post without the photo**) | Cloudinary doesn't know the cloud name, or the `exam-vault` preset is missing or isn't unsigned (step 5). |
| Room chat or the badge don't update live | Check **Database → Publications → supabase_realtime** includes `chat_messages` and `notifications`. Run the SQL again if not. |
| "permission denied" or "violates row-level security policy" | The SQL didn't finish. Run the whole file again and check it ends with "Success". |
