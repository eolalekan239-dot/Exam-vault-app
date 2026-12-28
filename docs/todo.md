# School Vault: the to-do list

Everything we've talked about that isn't built or finished yet, in one place. Last checked
against `main` on 26 December 2026, after pull requests #31 and #25 were merged, and updated the
same day with your decisions and with the chat photos, review screens and Help Center pull
request. Updated on 27 December 2026 with the Course & subjects picker, then with the Share sheet,
keyboard and Home "For you" fixes. Updated on 28 December 2026 with the Admission tab, Question
packs and Pre-degree packs clean-up, and what the WAEC and NECO package check found. Updated again
on 28 December 2026 with the campus routing pull request (Phase 1: directions along real roads and
paths, walls and water, the GPS dropout fix and the admins' drawing tools).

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
- **Course & subjects**, the row under the top card: your course, with its UTME subjects and the
  swaps it allows, and your WAEC and NECO class (Science, Arts or Commercial) with its subjects.
  Exam practice, the UTME simulator, packages, the Direct Entry checker and the calculators fill
  in your subjects from it. It's saved on the phone for now.
- **Practice today**: today's free 10-question drill and when the next one opens, with
  **Start today's free drill**, or **Unlock unlimited CBT** once it's used (store builds show no
  Unlock button). Paid students see what their package covers. Exam practice and the IJMB,
  JUPEB, NCE and Pre-Degree packs are in the rows below, so the card doesn't repeat them.
- **Practise and check**: Exam practice, the IJMB, JUPEB, NCE and Pre-Degree packs, Mistake Vault,
  Points calculator, UTME simulator and Direct Entry checker.
- **Getting into (your school)**: the admission steps, with **School news** and **JAMB**.
- **Cut-off marks**: Aggregate calculator and Subject combination (the Points calculator is in
  Practise and check).
- **More for applicants**: Search past questions, Question packs (the packs you added from a link
  or a file; the starter pack is in the UTME simulator), Study Notebook, and Packages & access
  codes (called My packages in store builds).

### Still to build

1. **Post-UTME packages.** They're switched off until verified Post-UTME papers are added and
   checked by hand. This needs a way to add them school by school, in the app's Question bank
   screen or the website's admin, and then switching Post-UTME on.
2. **Parked: IJMB, JUPEB and Direct Entry packages.** They show "Not available yet"
   because there are no verified past questions for them. Their drills, packs and calculators
   keep working.
3. **Parked: more question sources besides ALOC.**
4. **Paystack refunds.** Refunds don't come in from Paystack yet. Until they do, you record one
   with one line of SQL (see [applicant-packages.md](applicant-packages.md), "How a purchase
   works").
5. **Each school's cut-off marks and Post-UTME dates.** Not shown, because there's no source we
   can check for every school and course. The tab sends students to the school's news and
   admission pages instead.
6. **Unlock sheet on the parked exams (needs your decision).** From a JUPEB (or IJMB, NCE,
   Pre-Degree) drill, the Unlock full solutions sheet offers only the JAMB, WAEC and NECO
   packages, and Unlock unlimited CBT on Pre-degree packs offers the Complete package. None of
   them covers those exams yet, so a student could pay and still not get them. Decide what the
   sheet should say there instead, for example "Not available yet".
7. **Exam practice and Pre-degree packs say "Unlock unlimited CBT" twice** once the free drill is
   used: in the status box and on the button. The Admission tab was fixed on 28 December 2026;
   the same one-line fix can go on these two screens.
8. **Store builds: the status box still says "Unlock unlimited CBT"** once the free drill is used
   (it opens the "can't be bought in this version" note), while the buttons say "Today's free
   drill is done". It should say the same as the buttons.
9. **WAEC and NECO packages: 9 subjects × 4 years (36 papers) for ₦1,150.** The app and the
   server already allow it. Follow-ups, each only with your go-ahead: say the subject limit on
   the package card; make sure a first buyer's 36 papers are all copied from ALOC (nothing
   retries on a schedule yet); and decide what "full worked solutions" promises when a question
   has no saved solution and the student hasn't set up SchoolVault AI.
10. **Small wording fixes.** CBT practice still counts the starter pack in "N packs", while
    Question packs now lists only the packs you added. The drill says an AI worked solution is
    "shared with other students", but it's shared only after an admin approves it in Question
    review.

### On the School Vault website (Step 4, waits for your go-ahead)

- Buying packages and bulk codes on the website, because the Play Store app doesn't sell. A
  purchase shows up in the app on the same account.
- Each student's dashboard: active packages, end dates and payment history.
- A bulk code console for tutorial centres: make a batch, keep a code for one student, cancel
  unused codes and see who redeemed them.
- Admin tools: which papers the bank has, switching each package on or off, and reported
  question errors.
- **The Subject, Course & Stream Picker on the website**, in sign-up and on the student
  dashboard, matching the app's Course & subjects screen. The choice is saved on the School Vault
  account, so a pick on the website shows in the app's Admission tab and calculators, and the
  other way round. Until then the app keeps it on the phone. The plan is section 14 of
  [school-vault-website-spec.md](school-vault-website-spec.md).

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

### Check on your phone

- **Course & subjects:** pick a course, swap a subject and pick a class. Then check that Exam
  practice, the UTME simulator and a package's course start from them, and that the course list
  in a package scrolls to the last course.

## Your side (other things only you can do)

1. **Step 3 deploy (Study Mode, relationship status, review screens and chat photos).** Actions →
   **Supabase deploy** from `main`, with **Apply the changes** off, then again with it on. It runs
   four files: `20261228130000_study_mode.sql`, `20261228140000_relationship_status.sql`,
   `20261229120000_question_review.sql` (the review screens) and `20261229130000_chat_media.sql`
   (photos, videos and link cards in chats). Until they have run, **Review questions** says it
   needs the latest database update, and the Share sheet says photos, videos and link cards
   can't be sent to chats yet, with Other apps still working. Everything else keeps working.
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
5. **Campus routing deploy (after the Step 3 deploy, once the campus routing pull request is
   merged).** Actions → **Supabase deploy** from `main`, Apply off, then on. It runs
   `20261230120000_campus_routing_barriers.sql`. Until it has run, directions still follow real
   roads and paths on the phone and go around OpenStreetMap's walls and water, but the admins'
   **Draw a path** and **Draw a wall or area** buttons say they arrive with the server's campus
   routing update, and the server doesn't check walls on the way to and from its paths (the
   phone still does).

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
- Moving the verified memberships to the monthly prices you decided. The database still has them
  as yearly (Verified User ₦30,000 and Verified Institution ₦50,000, for 365 days), both off sale.
  At Step 4 they change to ₦20,000 and ₦30,000 for 30 days. The app's Verify screen already
  shows whatever price and length the database has, and the Help Center guide already gives the
  monthly prices.

## Campus Social and chat

1. **Lock-screen notifications.** In-app alerts and the red badge work. Alerts on the phone's lock
   screen need a development or store build, `EXPO_PUBLIC_REMOTE_PUSH=on`, and a sender on
   Supabase, which isn't built.
2. **Reporting one private message.** In room chats a message can be reported. In a private chat
   you can report or block the person, but not one message, because admins can't read private
   chats. Reporting a message would need it copied into the report, with the sender told.
3. **A preview frame for videos.** A video in a chat shows a play tile with its length and size,
   not a frame from it. A frame needs `expo-video-thumbnails`, which isn't installed.
4. **Clearing files left behind.** Deleting a photo or video share deletes its file. A file whose
   message never sent stays in the `chat-media` storage bucket. A weekly clean-up of files that no
   share points to would keep Supabase's free 1 GB from filling.

## Campus map and directions

Phase 1 of the routing plan is built: one network of OpenStreetMap roads, students' paths and
admins' paths; walls, fences and water checked on the phone and the server; walks split where the
GPS lost the student; and the admins' drawing tools. Still to do:

1. **A monthly OpenStreetMap download for each campus**, kept in Supabase Storage, so phones
   don't each ask OpenStreetMap, and so the server knows OpenStreetMap's walls and water too.
   Today the server only knows the walls admins draw, so its route is used only when the phone
   finds the walk to and from its paths clear.
2. **OpenStreetMap's buildings as barriers.** Directions go around buildings an admin draws, and
   OpenStreetMap's walls, fences and water, but not OpenStreetMap's buildings yet.
3. **Lakes drawn as several pieces in OpenStreetMap** (multipolygons) aren't read yet: only water
   drawn as one closed line, and rivers, streams and canals.
4. **Drains and hedges** as barriers an admin can turn on for a campus.
5. **Showing walls and areas to students.** Only admins see them now; students' directions just go
   around them.
6. **Editing a drawn path, wall or area.** An admin removes it and draws it again.
7. Roads drawn in OpenStreetMap with few points show as straight stretches between those points:
   directions follow OpenStreetMap as it is. Admins can draw the real path where it matters.
8. **Parked: a routing server (Valhalla)**, only if campuses outgrow the phone and pgRouting. It
   costs a server; Phase 1 costs nothing.

## Other workspaces

- **Parked: Undergraduate SIWES Logbook, Technical Report Studio and Final Year Project
  Studio.** The Help Center says they aren't built and points to the thesis templates.
- **Parked: more Postgraduate and Lecturer tools** beyond the ones already in their hubs.
- **Undergraduate:** syncing courses from the partner website (examvault.com.ng) waits for its API
  address and key. No build has them, so that section stays hidden.
- **Lecturer:** lecturers aren't told when an admin approves or turns down a question they sent.
  They see it in Exam papers, under **Sent to the question bank**, with the reviewer's note.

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

1. **Expo package patch updates.** `npx expo install --check` lists nine small updates within SDK
   58: `@expo/ui` 58.2.1, `expo` 58.1.5, `expo-background-task` 58.0.16, `expo-linking` 58.0.18,
   `expo-router` 58.1.2, `expo-sharing` 58.0.25, `expo-splash-screen` 58.0.16,
   `expo-task-manager` 58.0.17 and `expo-updates` 58.0.25. None is needed for a feature. They go
   in a pull request of their own (`npx expo install --fix`), then a check in Expo Go, so a
   problem with one can't hide among other changes.

## Help Center: guides still missing

Every new feature gets its guide in the same task (see `CLAUDE.md`). None are missing right now.
The admin screens' guides are in a **For admins** section that only admin accounts see, and
SchoolVault AI isn't given them.

## Check on your phone

These couldn't be tested here:

- The camera, gallery and video recording (Study Notebook, and the AI's + button)
- The microphone: voice notes, and speaking a question
- Real Gemini answers, in SchoolVault AI and in the map search
- Switching schools a few times (the old School Hub crash)
- A real sign-up email, and Google Password Manager saving the login
- Printing or saving a PDF on your real school portal
- Study Mode and relationship status, after the Step 3 deploy
- After the deploy: sending a photo from the gallery and the camera, a video (up to 20 MB) and a
  recorded video, opening them full size, **Save to phone**, and **Delete share**, in a room
  chat and in a private chat
- After the deploy: Settings → **Review questions**, approving one drill question and one
  lecturer question, and the lecturer seeing the reviewer's note
- The Share sheet with the keyboard up: in a room, tap +, pick A place and a place, then type in
  **Add a message (optional)**. The sheet should sit just above the keyboard with no blank gap,
  the message box in view and Send at the bottom. The same for the other sheets with a text box:
  Report, Send a link, Keep for a student, and the Access code box in a package or pass sheet
- Before the deploy, + → Photo in a room (or Link, then type a web address and tap Next): the
  Share sheet says it can't be sent to chats yet and offers Other apps, without showing the rooms
  first. After the deploy, the rooms and Send show and it sends
- Home → **For you**: each card whole (none cut off at the edge or the bottom), a swipe moves
  one card and the dots follow
- The + button in the middle of the tab bar (a note, a task or a question for the AI): its box
  sits just above the keyboard, with no gap
- Campus map directions on your real campus (OpenStreetMap couldn't be reached from here): the
  route follows the roads and paths, a thin grey dotted line joins you to the first path and the
  last path to the place, routes along OpenStreetMap say © OpenStreetMap contributors, and a
  place with no mapped path offers **Directions in Google Maps**
- Recording a path where the GPS drops (walk through a covered walkway or a building): the
  stretch shows dotted, and the button says **Add 2 paths to the map**
- After the campus routing deploy, with your admin account: Map your campus → **Admin tools** →
  **Draw a path** and **Draw a wall or area** on the satellite map, then directions to a place
  behind the wall go round it, and tapping the wall → **Remove** takes it away
