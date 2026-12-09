# Campus social: setting up Supabase and Cloudinary

Campus social (accounts, profiles, the inter-school feed, comments, likes, reports and blocks,
room chat, the link directory and in-app notifications) runs on **Supabase**. Feed photos go to
**Cloudinary**. Until the two Supabase variables below are set, campus social stays switched off
and the rest of the app works as before.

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

Steps 1 to 6 are one-time. They take about 30 minutes.

---

## 1. Create the Supabase project

1. Sign in at [supabase.com/dashboard](https://supabase.com/dashboard) and choose **New project**.
2. Give it a name (for example `examvault`), and choose a strong **database password**. Save the
   password in a password manager: backups need it (see [backups.md](backups.md)).
3. Choose the region closest to your students, then create the project and wait until it's ready.

## 2. Run the SQL

The whole schema is in one file: [`supabase/migrations/20261209120000_campus_social.sql`](../supabase/migrations/20261209120000_campus_social.sql).
It creates the tables, row level security policies, triggers, the `campus-files` Storage bucket
with its policies, the Realtime publication and seven starter chat rooms.

1. On GitHub, open that file, select **Raw**, select all the text and copy it.
2. In the Supabase dashboard, open **SQL Editor** and start a new query.
3. Paste the whole file and select **Run**. If the editor warns about destructive operations,
   choose to run it anyway: the file only drops and recreates its own policies and triggers.
4. It should end with "Success. No rows returned". To check:
   - **Table Editor** lists `profiles`, `posts`, `post_likes`, `post_comments`, `reports`,
     `blocks`, `chat_rooms` (with 7 rooms), `chat_messages`, `link_directory`, `notifications`
     and `push_tokens`.
   - **Storage** has a bucket named `campus-files`.
   - **Database → Publications → supabase_realtime** includes `chat_messages` and `notifications`.

The file is safe to run again. When a later migration file is added to `supabase/migrations/`,
run only the new file, the same way.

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

The app asks for the code from the email, because a link in an email can't open the app in Expo
Go. Open **Authentication → Emails → Templates** ([direct link](https://supabase.com/dashboard/project/_/auth/templates)):

- **Confirm signup:** keep the link and add the code. For example:

  ```html
  <h2>Confirm your ExamVault email</h2>
  <p>Your code is:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
  <p>Type it in ExamVault to finish creating your campus account.</p>
  <p>Or <a href="{{ .ConfirmationURL }}">confirm with this link</a>, then sign in in the app.</p>
  ```

- **Reset password:** replace the template with the code only:

  ```html
  <h2>Reset your ExamVault password</h2>
  <p>Your code is:</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
  <p>Type it in ExamVault, under Campus account → Forgot password, with your new password.</p>
  <p>If you didn't ask for this, ignore this email.</p>
  ```

Save each template.

### 3c. Other Auth settings

- **Site URL** (**Authentication → URL Configuration**): change `http://localhost:3000` to
  `https://www.examvault.com.ng`. A student who confirms with the link instead of the code lands
  there; their email is confirmed either way.
- Leave **CAPTCHA** protection off. The app doesn't send CAPTCHA answers, so turning it on would
  block every sign-up.
- Optional: in the Email provider's settings, set the minimum password length to 8, to match the
  app.

## 4. Add the keys to the app

Open your project's **Connect** dialog (top of the dashboard), or **Project Settings → API Keys**.
You need two values:

| Variable | Value |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | The project URL, like `https://abcdefghijklmnop.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | The **publishable** key (`sb_publishable_…`). The legacy `anon` key (a long `eyJ…` key) also works, but Supabase plans to turn legacy keys off in early 2027. |

### 4a. For Expo Go (the GitHub Action that publishes `main`)

The workflow `.github/workflows/eas-update.yml` builds each update with the variables saved in
the EAS **preview** environment, so the values go there, not in GitHub:

1. On expo.dev, open the project **exam-vault-app → Environment variables**
   ([direct link](https://expo.dev/accounts/ejayleycons-team/projects/exam-vault-app/environment-variables))
   and choose **Add Variables**.
2. Add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` with their values. Tick the
   **preview** environment (development and production too, for later builds), and choose
   **Plain text** visibility. Don't choose **Secret**: `eas update` can't read secret variables,
   and these values are public anyway.
3. Publish again: push to `main`, or open GitHub **Actions → EAS Update (main) → Run workflow**.

The values are built into each update, so an update published before you added them still has
campus social switched off.

With EAS CLI instead of the website (`npx eas-cli@latest login` first):

```sh
npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_URL --value https://YOUR-REF.supabase.co --environment preview --visibility plaintext
npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value sb_publishable_YOUR_KEY --environment preview --visibility plaintext
npx eas-cli@latest env:list --environment preview
```

### 4b. For local development

Copy `.env.example` to `.env`, fill in the two values, then restart `npx expo start`. `.env` is
git-ignored. Never commit it.

## 5. Create the Cloudinary preset for feed photos

The app uploads feed photos (compressed on the phone to at most 1600 px, as JPEG) to
`https://api.cloudinary.com/v1_1/uplyffq/auto/upload` with `upload_preset=exam-vault` and
`folder=campus_social`, and stores only the returned `secure_url` with `media_type: 'image'`.
It needs an **unsigned** preset with that name:

1. Sign in to the [Cloudinary Console](https://console.cloudinary.com) with the account whose
   cloud name is `uplyffq`.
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
- To bring something back, open its table (`posts`, `post_comments`, `chat_messages` or
  `link_directory`) in **Table Editor** and set `hidden` to `false`. To remove it, delete the row.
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
| "Campus social is coming" | The Supabase variables aren't in the EAS preview environment, or the update was published before you added them. Add them (step 4a) and publish again. |
| "This build was given a secret Supabase key" | Replace the key with the publishable (or anon) key, then publish again. |
| Sign-up or **Forgot password?** says "The email couldn't be sent" | Supabase's built-in email only reaches your team (the project's Auth logs say "Email address not authorized"). Set up custom SMTP (step 3a). |
| "Too many tries" | The email rate limit was reached. Raise it under **Authentication → Rate Limits** (custom SMTP needed). |
| The email has no code | Add `{{ .Token }}` to the templates (step 3b). |
| "Photo uploads aren't set up yet" | The `exam-vault` preset is missing, or isn't unsigned (step 5). |
| Room chat or the badge don't update live | Check **Database → Publications → supabase_realtime** includes `chat_messages` and `notifications`. Run the SQL again if not. |
| "permission denied" or "violates row-level security policy" | The SQL didn't finish. Run the whole file again and check it ends with "Success". |
