# SchoolVault

The mobile app for [examvault.com.ng](https://www.examvault.com.ng/), built with [Expo](https://expo.dev) SDK 58 and Expo Router.

- **Past Questions**: browse every course on SchoolVault by institution, faculty, department and level. Free key points and practice quizzes are bundled in the app. Papers and marking schemes open on the website, where payments and access codes already work.
- **School Hub**: every Nigerian university, polytechnic and college of education (800 schools), with instant search by acronym, name, town or state, and filters for each kind of school. Your school's student login, course registration, results, news and website each open with one tap in the in-app browser, which has a bar to switch between them, a loading bar, back and forward, reload, data saver, save-this-page and Open in browser.
- **Campus social**: an inter-school feed (My school or All schools, topics, #tags and search) with photos, links and small files, likes, comments and replies, report and block, room chat, a link directory for videos and resources, profiles with a unique @username, and in-app notifications with a badge. It runs on Supabase and Cloudinary once they're set up ([docs/social-setup.md](docs/social-setup.md)).
- **Class pages**: lecturer, course and class pages with 6-character invite codes, posts and online-class links, saved on the phone.
- **My Vault**: quiz history, saved courses, a CGPA calculator (5-point and 4-point) and a timetable.
- **SchoolVault AI**: a study assistant and in-app agent on every screen, on Google Gemini's free tier or Pollinations. It knows what the student is looking at and what is saved in the app, explains and quizzes, and opens and drives the app's features when asked: campus directions, the reading timer, CBT practice, the Study Notebook, school switching, notes and reminders. Students can type or speak their questions, and attach photos, videos, documents, website links and saved notebooks with the + button.
- **Voice notes**: record a lecture or an idea into a note, play it back, and have AI write it out.
- **Study Notebook**: notebooks of the student's own photos of the board, lecture videos, PDFs, Word files, slides, spreadsheets, text and web pages, each opened in Notebook Mode with one-tap complete breakdowns, exam key points, practice quizzes and questions answered only from that notebook.
- **Campus map**: search every building, hall, hostel and office on the student's campus, with the walking route drawn from where they are, the distance and the walking time, and a full-screen mode for walking.

## Run it

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go, or press `w` for the web.

```bash
npm run lint
npm run typecheck
npm run check:design   # colours come from src/theme/, loading uses skeletons
```

Screens live in `src/app/` (each file is a route). Shared components are in `src/components`, app data in `src/data`, and on-device storage in `src/store`.

## Phone previews (no computer needed)

The app is linked to the Expo project [@ejayleycons-team/exam-vault-app](https://expo.dev/accounts/ejayleycons-team/projects/exam-vault-app) (ID `4ff97942-6878-4b5a-9197-3294ddf1d988`). It belongs to the Expo team account **ejayleycons-team**, of which the personal account **ejayleycon** is a member, so on expo.dev pick **ejayleycons-team** in the account switcher to see it. `app.json` holds its `owner`, `extra.eas.projectId` and `updates.url`, and this GitHub repository is connected to the project on expo.dev. `eas init` reports it as already linked. To move it under a personal account instead, use **Project settings → Advanced → Transfer project** on expo.dev (it needs the Owner role on ejayleycons-team, and Owner or Admin on the account it moves to). Then `owner` in `app.json` must name the new account, and the `EXPO_TOKEN` secret below must be a token that can reach it.

`.github/workflows/eas-update.yml` publishes an EAS Update on every push to any branch, to the EAS update branch with the same name: `main` publishes to `main`, `feature/x` to `feature/x`. Expo Go can open it a minute or two later. It runs on GitHub's own runners, so it never waits in the EAS worker queue.

- **It needs a repository secret named `EXPO_TOKEN`.** Create an access token on expo.dev (account settings, **Access tokens**), then add it on GitHub under **Settings → Secrets and variables → Actions → New repository secret**. Never commit it or paste it anywhere else. Without it, the workflow stops at its first step and says so. The current token belongs to a robot of ejayleycons-team.
- **What it runs:** `eas update --branch <git branch> --auto --environment preview --non-interactive`, after `npm ci` on Node 22. `--auto` takes the update's message from the commit. `expo/expo-github-action@v8` installs the latest EAS CLI (cached between runs) and checks the token first; it needs `eas-version` set, as it fails when given only a token. `--environment preview` loads the variables saved in the EAS `preview` environment (like `GOOGLE_MAPS_API_KEY`), and `eas update` requires an environment from SDK 55 on.
- **One publish per branch at a time.** On `main`, a newer push waits for the update being published. On other branches it cancels the older run, as only the newest commit matters there.
- **To publish again without a new commit,** open the repository's **Actions** tab, pick **EAS Update**, select **Run workflow** and choose the branch. To skip publishing for a commit, put `[skip ci]` in its message.

To open an update, install the SDK 58 version of Expo Go, then open the workflow run on GitHub (Actions tab). The notes at the top of the run and its summary have two Expo Go links, and the summary has a QR code for each:
- **Newest update on the branch:** `exp://u.expo.dev/<project id>/branch/<branch id>`. It stays the same for every later push to that branch, so save it once.
- **This update only:** `exp://u.expo.dev/<project id>/group/<update group id>`.

Scan a QR code with Expo Go (Android) or the Camera app (iPhone), or, on the phone itself, copy a link and paste it into Expo Go's **Enter URL manually**. The project's **Updates** page on expo.dev also lists every update; select one, then **Preview**, for its QR code.

`eas.json` was written by `eas build:configure`, and `eas update:configure` gave each profile its update channel. It has three build profiles: `development` (a development build; it needs `expo-dev-client`, which this app doesn't use, as it runs in Expo Go), `preview` (internal distribution, channel `preview`) and `production` (store builds, channel `production`, build numbers kept by EAS). They only matter for app builds; Expo Go previews don't use them.

Previews use the `sdkVersion` runtime policy (`exposdk:58.0.0`), because Expo Go only loads updates made for its own SDK. When you start making store builds, switch `runtimeVersion` to the `appVersion` or `fingerprint` policy and publish to those builds' channels.

## Light and dark mode, animations

- The look is navy with a clean gray accent (`accent`, `accentFill`, `onAccent` and `accentSoft` in `src/constants/theme.ts`) on active chips, selected options and main buttons. Saturated ocean blue and white (`electric`, `electricLight`) are kept for live moments.
- **Opening screen** (`src/components/splash-overlay.tsx`): the large **SCV** logo (`src/components/scv-logo.tsx`), in the style of Google AI Studio's rounded logo. The S, C and V are rounded, solid shapes more than letters: the S is two curled pieces split by a diagonal gap, the C a disc with a round-ended slot, and the V a rounded triangle. They are flat and dark, and lit from behind in blue only. The light spills out around every edge and through the gaps, brightest right at the edge and fading out evenly. It brightens and dims while a brighter blue runs across behind the letters, for as long as start-up and the update check take. "SCHOOL VAULT" fades in under the logo, with the update status near the bottom (`src/hooks/use-startup-update.ts`). Only opacity animates, on the UI thread. Reduce Motion holds the light still, and phones that ask for lighter motion keep only the breathing.
  - `node scripts/render-scv-logo.mjs` works out the letters from rounded shapes (`scripts/logo-geometry.mjs`) and writes their outline to `src/constants/scv-logo.json`. It also pre-draws the light as small images in `assets/images/scv/`: a wide soft glow, a bright glow at the edges, and one image for each step of the brighter blue's run. It writes the phone's splash image (`assets/images/splash-icon.png`) too. The design (sizes, gaps, blue, glow strength) is at the top of the script; add `--preview <file.png>` to see the result without writing anything. The script needs Playwright and its Chromium; the app doesn't.
  - The phone's own splash shows the same logo. On iPhone it is the same size, so the hand-over doesn't show; Android keeps it inside a smaller circle, so the logo grows into place. Expo Go shows its own loading screen instead, so the phone's splash only appears in app builds.
- **Edge lightning** (`src/components/edge-lightning.tsx`) is an electric blue and white glow as a reusable frame, with `intensity` and `speed` props. It runs on the UI thread with Reanimated, stops when its screen loses focus, and shows a still glow with Reduce Motion. It's used sparingly: Home's AI card, SchoolVault AI while it answers, Study Notebook runs, photo uploads and the profile photo while it uploads.
- The app follows the phone's light or dark mode. **Settings → Appearance** can force Light or Dark. Colours come from the two palettes in `src/constants/theme.ts`, through `useColors()` and `createStyles()` in `src/theme`.
- Brand surfaces stay navy in both modes: the tab bar, the hero cards and the current class. To keep a surface navy, wrap it in `<SchemeProvider scheme="dark">`.
- The app icon has light and dark versions. iOS uses the Icon Composer file `assets/app.icon`. Android has a themed (monochrome) icon. The splash screen is the same near-black navy in both modes.
- Motion has three levels, chosen by `useMotion()`:
  - **Full:** staggered fade-ups, sections that slide open and push content down, and ambient ripples.
  - **Lite:** short fades. Used on phones with less memory, or when chosen in Settings → Animations.
  - **Reduced:** used when the phone's Reduce Motion setting is on.

  The shared animations are in `src/components/motion.tsx`.

## Data

`src/data/generated/*.json` is generated from the website's source code by `scripts/generate-catalog.py`:
- the course catalogue
- free key points
- quiz questions

To regenerate it:

```bash
python3 -I scripts/generate-catalog.py <website-source> <bank-manifest.json> src/data/generated
```

## School directory and portal links

`src/data/nigerianInstitutions.json` lists the schools, one per line:
- universities from NUC's lists, plus the Federal University of Agriculture and Entrepreneurship, Bama (created by law in 2025; in October 2026 the Federal Government took over the Bama college of education as its permanent campus), which those lists didn't have yet,
- polytechnics from NBTE's register of approved institutions,
- colleges of education from NCCE's list of accredited colleges.

Each line has `id`, `name`, `acronym`, `category`, `ownership`, `state` and `baseDomain`, and may have `city`, `websiteUrl`, `aliases` (former names and acronyms, which search also matches) and direct links: `loginUrl`, `courseRegUrl`, `resultsUrl`, `newsUrl`.

- **Only add a website you have opened.** Keep a domain only when its homepage loads and names the school. An address can come from the official lists, Wikidata or a school's usual pattern (like `fce<town>.edu.ng`), but it doesn't count until the homepage checks out. A wrong address could send a student's password to someone else's site. If nobody can confirm a school's website, leave `baseDomain` empty: the app then searches for the school by name. A few addresses from the first version of the list stay although their sites wouldn't open for the check (they were down or blocked automated visits).
- **Take direct links from the school's own homepage** and open each one first. Leave a link out when it is the homepage again, a news story, a page for applicants or staff, or a page of placeholder text or spam.
- **Never change a shipped `id`**: it is saved in students' profiles. If a school is renamed, keep the id and add the old name to `aliases`. If an id has to go (for example when two lines turn out to be one school), add it to `MOVED_IDS` in `src/data/institutions.ts`. The app then moves the student's school and saved pages to the new id when it starts.

**School photos.** One approved photo of each school (its main gate, main building or a landmark) shows behind the School Hub card and the Home welcome card. Each photo has its credit behind the (i) button. Without one, or with Data saver on, the cards show the school's badge: its initials and a gate drawing. 14 checked, freely licensed photos come with the app (`src/data/school-photos.json`). Admins approve more in Settings → Review school photos, and `scripts/school-images/` collects candidates from Wikimedia, Openverse, Flickr, Mapillary, schools' own websites (only with the school's permission) and students' suggestions. See [its README](scripts/school-images/README.md).

`src/utils/portalResolver.ts` decides where each button opens. The browser tries these in order and moves on when a page doesn't exist:
1. a page the student saved for that button (the bookmark in the browser's toolbar),
2. the school's direct link (course registration and results also try the student portal),
3. common addresses on the school's own domain: `portal.`, `eportal.` and `studentportal.<domain>`, or `<website>/news`,
4. a Google search of the school's site (`site:<domain> …`).

## Campus map

The campus map (`src/app/campus.tsx`, pieces in `src/components/campus/`) follows the active school.

- **Search** at the top finds the campus's buildings, faculties, departments, lecture theatres and exam/ICT halls, libraries, hostels and offices, and the student's own places, as they type. It matches names, short names (LT1), initials (FSS), kinds of place (hostel, bank, clinic) and notes, nearest first among equally good matches. The chips under it pick a kind of place and show those places on the map.
- **Directions:** choosing a place draws the way there from the student's live GPS position, along the campus's footpaths and roads where they're mapped (a solid electric-blue line), else as a straight dashed line, with the walking distance and time (at about 4.7 km/h) updated as they move, an arrow towards the next turn (it turns with the phone's compass) and a buzz on arrival. **Start walking** keeps the student in the middle of the map; moving the map stops that until they tap the follow button.
- **Full screen:** **Full screen** on the map (or **Start walking**) hides the header, chips and cards. A compact search bar and an **Exit** button float at the top, and the distance, time and **Start/Stop** sit at the bottom. Android's back button and **Exit** leave full screen; the iOS swipe back is off while it's on.
- **Campus places and walkways come from [OpenStreetMap](https://www.openstreetmap.org/copyright)**, through the public Overpass API (`src/services/campusData.ts`; four public servers are tried in turn). They are loaded once around the middle of the student's places, or the campus found from the school's name, and saved on the phone (`<documents>/campus/<school>.json`, usually well under a megabyte), so search and directions work offline. They are refreshed after 30 days, or with **Refresh**; **Load around map centre** (**Load around me** on the plan view) loads another part of town. The data is © OpenStreetMap contributors under the Open Database Licence, and the map credits it wherever it shows it. How much of a campus is mapped varies from school to school: where it has no walkways, directions are straight lines, and students can pin anything that's missing.
- **The student's own places** (pins) are saved with the rest of the app's data. Any place from the map can be kept with **Save to my places**, and pins can be added where the student stands, picked on the map, or typed as coordinates.
- **Expo Go:** works as it is. iOS uses Apple Maps; Android uses Google Maps with Expo Go's own key. On the web, and in Android builds without a key, an offline plan of the campus (to scale, north up) stands in, with the same search and routes.
- **App builds (`eas build`) on Android need your own Google Maps key.** Create an Android key for the Maps SDK for Android in Google Cloud, restrict it to the app's package name and signing certificate, and save it as an EAS environment variable named `GOOGLE_MAPS_API_KEY` (in every environment you build or publish updates from). `app.config.js` passes it to the `react-native-maps` config plugin at build time. Never commit the key. Without it, Android builds show the offline plan of the campus instead of the map, so nothing crashes.
- **Location** is asked for only when the student taps **Allow**, and is used on the phone only.
- **Empty maps** open in the school's town: the phone's own place search looks up the school's name once (Android asks for location first) and the result is saved in `campusCenters`.
- **Sharing:** **Share my places** sends an `examvault-campus/1` JSON file (school id, school name and places) through the share sheet; **Import** adds a classmate's places, skipping any with the same name within 25 m.

## Course storefront

Lecturers and students publish course pages, lecture notes, study guides and question packs in the course storefront (`src/app/storefront/`). Everything is saved on the phone and read offline.

- **Pages** are plain text with light formatting: `#` for a heading, `##` for a smaller one, `-` for a point and `1.` for steps. Course pages and study guides start from a template.
- **Question packs** are one of the student's own packs, or questions typed or pasted into the form: each numbered, options as `A.` to `E.` (on separate lines or one line), then `Answer: B` or a `*` after the right option, and an optional `Explanation:` line (`src/utils/question-text.ts`). Written packs are saved with the other packs, so they work in CBT practice and the UTME simulator.
- **Sharing** works without a server: **Share with classmates** sends an `examvault-share/1` JSON file through the share sheet (WhatsApp, Telegram, Bluetooth, email), and classmates add it with **Import a file**. A pack's file carries its questions. Importing a newer copy of the same page (same author, kind and publish time) replaces the old one. Pages from other people can be removed but not edited.
- **Paid past papers** stay on examvault.com.ng: the storefront links to them in the in-app browser.

## SchoolVault AI

A study assistant and agent across the app (`src/app/ai.tsx`, `src/services/ai/`). The sparkle button in each header opens it, and it knows the screen it was opened from and what is on it: the practice question (and the student's answer, once given), the course quiz question, the school news story, the note, the Study Notebook source or write-up, the storefront page, the course or the school. **Explain it with SchoolVault AI** under a checked answer, **Summarise with SchoolVault AI** under a story and the Home row open it too. It is hidden during timed UTME mock exams and on the portal password screen.

- **Two AI services, chosen in AI settings** (`src/app/ai-settings.tsx`), each with the student's own key:
  - **Google Gemini** (the default): a free key from Google AI Studio (aistudio.google.com/apikey). Models: Gemini 4 Hydrogen (the default, which also reads PDFs, slides and pictures), Gemini 3.8 Flash, Gemini 3.6 Flash and Gemini 3.5 Flash-Lite. The free tier has daily limits: when a model reaches its limit the app moves to the next one and tells the student, and goes back after Google's daily reset. On the free tier Google may use what is sent to improve its products, so students shouldn't send anything private.
  - **Pollinations** (gen.pollinations.ai): a key from enter.pollinations.ai (an `sk_` key), paid for with Pollinations' pollen credits. Models include GPT-5.4 nano (the default), GPT-6 Luna, DeepSeek V4.1 Flash and GPT-5.4 mini.
- **Keys** are kept in the phone's secure storage (`expo-secure-store`; on the web, only until the page closes) and sent only to the service they belong to: there is no SchoolVault server in between. **Save key** checks a key with the service before keeping it.
- **What it reads**, through tools that run on the phone (`src/services/ai/tools.ts`): the profile and school, registered courses and quiz scores, timetable, calendar, CGPA, reading goal and streak, CBT packs and scores, notes, the Study Notebook (its notebooks, what's in each, ticked sources and saved write-ups), storefront pages, saved school news, and campus places (the student's own, and the campus buildings from OpenStreetMap once the map has loaded them). It never sees saved portal passwords.
- **Attachments (the + button beside the message box).** Photos from the gallery or the camera (snapshots of the board, notes or slides), videos from the gallery or recorded on the spot (up to 15 minutes), documents of any type (PDF, Word, PowerPoint, Excel, text, Markdown, CSV, JSON and more), website links (the page's readable text is fetched), and saved notebooks or notes. Each shows as a chip above the message box and goes with the next message in an `<attachments>` block (`src/services/ai/attachments.ts`): up to 10 a message, within about 40,000 characters on Gemini and 16,000 on Pollinations (`read_item` reads the rest of anything longer). New photos, videos, files and links are kept in that day's **From AI chat** notebook, so they can be studied again in Notebook Mode; Gemini reads photos and writes out short videos as soon as they're attached, and Send waits until it has. Tapping a sent notebook chip, or **Open in Notebook Mode** under the message, opens it.
- **An in-app agent** (`src/services/ai/aiActionExecutor.ts`). When the student asks it to open, start or take them somewhere ("open the campus map", "take me to the Faculty of Science", "start a 45-minute reading timer", "practise JAMB Use of English", "open my Study Notebook"), the model calls an action tool and the app does it as soon as the answer is written:
  - `open_screen`: any screen of the app, from Home, Past Questions, School Hub and the Campus Feed to the calendar, notes, CGPA, PG & research, profile and AI settings.
  - `select_school`: switches the school the app follows (for news, the campus map and portal links) by name or acronym, then opens its campus map, portal login, course registration, results, news or website.
  - `navigate_campus_location`: opens the campus map at a building, faculty, hall or saved place, with the walking route from the student's location; "take me there" starts walking directions in full screen.
  - `start_reading_timer`: starts a focus session or a marathon for a course or topic.
  - `start_practice`: starts CBT practice in JAMB UTME subjects or a question pack, or the full UTME simulator.
  - `open_notebook_mode`: opens a notebook in Notebook Mode ("study my notebook"), ticks sources in it, and can start a complete breakdown, exam key points, a practice quiz or a question on them, or open the gallery, the camera, the file picker or the link box to add to it.
  - `create_note_or_task`: saves a note, or a calendar item (exam, test, deadline, class, reading plan) with a reminder.
- **Action buttons in replies.** Every action shows as a button inside the answer: one the student asked for runs by itself and is ticked when done; one the assistant suggests waits for a tap. The chat's start has one-tap buttons for the reading timer, Use of English practice, the Study Notebook and the campus map that work without asking the AI. Screens open on top of the chat, so Back returns to it; tabs (Home, Past Questions, My Vault, School Hub, Feed) close the chat.
- **Other changes it makes, when asked:** adds timetable classes, records CGPA results, sets the reading goal and target CGPA, writes practice packs for the CBT engine and publishes storefront pages. It never deletes anything. Every change appears as a card with **Open** and **Undo**, and the next message tells the assistant what was undone and which buttons the student tapped.
- **Speaking instead of typing:** the microphone in the message box records the question (up to 2 minutes) and Gemini writes it out into the box, where the student can check it before sending. It needs a Gemini key, whichever service answers.
- **Saving answers:** **Save** under any answer keeps it in the Study Notebook, to read offline later.
- **Paid past papers stay on examvault.com.ng.** The assistant sends students to the website for them, and labels the questions it writes as practice questions, not real past questions.
- **Chats** are saved on the phone and carry on when the assistant is opened again; **New chat** starts over. If you change the instructions or tools (`src/services/ai/prompt.ts`, `tools.ts`), raise `CHAT_VERSION` so saved chats start afresh.
- Answers stream in. Busy or rate-limited models are retried, then the next model is tried.
- **Claude was removed** in this version. It can come back as a third service in `src/services/ai/providers.ts` next to Gemini and Pollinations.

## Voice notes

Notes (`src/app/notes/`) can hold a voice recording (`expo-audio`, kept in the app's files on the phone, up to 45 minutes): the microphone on the Notes screen, or asking SchoolVault AI to record a voice note, opens a new note that starts recording. The note plays it back, and **Write it out with AI** has Gemini turn the recording into text in the note, which the assistant can then read. Recordings are deleted with their note. Voice works on phones, in Expo Go and in builds; the web version doesn't record.

## Study Notebook

A NotebookLM-style study hub (`src/app/notebook/`, `src/services/notebook/`), saved on the phone and read offline.

- **Notebooks**: one per course or topic (`src/app/notebook/index.tsx`), each with its own sources and write-ups. Sources added before notebooks existed are in **My notebook**. Deleting a notebook deletes its sources from the phone; write-ups made from it stay, under **Saved from SchoolVault AI**.
- **Notebook Mode** (`src/app/notebook/[id].tsx`) shows one notebook's photos, videos, documents, website links and text, grouped, with one-tap AI study tools: **Complete breakdown**, **Exam key points**, **Practice quiz** (15 questions, saved as a pack for the CBT engine) and **Ask about this notebook** (answers only from it, naming the sources). They use the ticked sources, or everything that has been read when none are ticked. Write-ups and answers are saved in the notebook. It opens from the notebook list, from a notebook chip in SchoolVault AI, or when the student asks the assistant to study their notebook.
- **Photos and videos** (`expo-image-picker`, `src/services/notebook/media.ts`): from the gallery (up to 10 photos at once) or the camera. Gemini reads photos, with their text, handwriting and diagrams, as soon as they're added. Videos (up to 500 MB) play in the notebook (`expo-video`); Gemini writes out what's said and shown in them (`src/services/notebook/video.ts`): videos up to 25 MB as soon as they're added, longer ones when the student asks, since they're uploaded over their data to Google's Files API (kept there 48 hours). Students can also type their own notes or paste a transcript for a video. Watching video needs a Gemini key; in the browser, AI writes out videos up to 14 MB.
- **Documents** of any type: PDF, Word (DOCX), PowerPoint (PPTX), Excel (XLSX), OpenDocument, EPUB, RTF, plain text, Markdown, CSV, JSON, HTML, code and pictures (up to 60 MB). Their text is read on the phone. Scanned PDFs, which have no text to read, are read by Gemini (up to 14 MB).
- **Website links**: the page is fetched and its readable text kept (headings, paragraphs, lists and tables, without menus, adverts and scripts). Pages that need scripts or turn apps away are read through the r.jina.ai reader service instead, which then sees the link, and the source says so. **Paste text** adds typed or copied notes.

## Workspaces

The profile side panel (tap your photo in the header) switches between four workspaces: **Applicant**, **Undergraduate**, **Postgraduate** and **Lecturer**. The school, campus social (feed, friends, private chat and rooms, including Suggestions), the Study Notebook and SchoolVault AI, the timetable and calendar, and the campus map are in all four. The rest follows the workspace (`src/services/roles.ts`, `src/hooks/use-workspace.ts`):

- **Applicant** (Admission Hub, `src/app/admission/`): the UTME simulator, WAEC, NECO and Post-UTME practice (ALOC), the Direct Entry checker, IJMB, JUPEB, NCE and Pre-Degree packs (the Supabase `question_bank` plus AI syllabus drills) and the target school's admission portal.
- **Undergraduate**: SchoolVault's courses and past questions, CBT practice, the CGPA calculator and the student portal. Course pages show departmental past questions, marking schemes and key points from the examvault.com.ng backend once `EXPO_PUBLIC_EXAMVAULT_API_URL` and a read-only `EXPO_PUBLIC_EXAMVAULT_API_KEY` are set (`src/services/examvaultApi.ts`, kept on the phone for offline use).
- **Postgraduate** (Research Hub, `src/app/pg/`): the thesis studio (APA 7, Harvard or IEEE), the concept note and proposal builder, journal and galley proof checks, AI defence practice, a readiness checklist with PG entrance practice, and scholarships, fellowships and research internships.
- **Lecturer** (Faculty Hub, `src/app/faculty/`): a TETFund NRF concept note builder, peer-review replies, promotion and APER points, NUC CCMAS course outlines and lecture notes, exam papers with marking schemes (PDF export, and sending questions to the undergraduate bank for approval), supervision, and a lecturer card on the campus profile.

Each school has four portal links where known (`src/data/rolePortals.json`): admission, returning students, the postgraduate school and staff. The SQL for the Suggestions room, the question bank and lecturer cards is `supabase/migrations/20261213120000_roles_and_suggestions.sql` ([docs/social-setup.md](docs/social-setup.md)).

## Campus social

Accounts, profiles, the inter-school feed, comments, rooms, links and notifications (`src/app/social/`, `src/app/user/[id].tsx`, `src/components/campus-feed.tsx` and `src/components/social.tsx`), on Supabase (`src/services/social/`, state in `src/store/social-store.tsx`).

- **Setup:** [docs/social-setup.md](docs/social-setup.md) covers every manual step: running the SQL, sign-in emails and the Cloudinary `exam-vault` preset. The app is already connected to the SchoolVault Supabase project: its URL and publishable key (public values, safe in an app) are built into `src/services/social/config.ts`, so `eas update` needs no settings. `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` point a build at another project (see `.env.example`). Until the SQL has been run, campus social shows "almost ready" and the rest of the app works as usual.
- **Schema:** `supabase/migrations/20261209120000_campus_social.sql` has the tables (`profiles`, `posts`, `post_likes`, `post_comments`, `reports`, `blocks`, `chat_rooms`, `chat_messages`, `link_directory`, `notifications`, `push_tokens`), row level security on every one, triggers for counters, notifications, rate limits and auto-hiding reported content, the `campus-files` Storage bucket with its `storage.objects` policies, and the Realtime publication. Counters, `hidden` flags and notifications are only ever set by the database.
- **Keys:** the app only holds public values. It refuses a Supabase secret or `service_role` key.
- **Deploy from GitHub:** the **Supabase deploy** workflow (`.github/workflows/supabase-deploy.yml`, run from the Actions tab) checks which SQL files the database already has, runs the missing ones in order (`scripts/supabase-migrations.mjs` checks every table, column and policy) and deploys the Paystack Edge Functions in `supabase/functions/`. It needs a `SUPABASE_ACCESS_TOKEN` repository secret and only previews unless **apply** is ticked. Steps and the settings left to do by hand: [docs/supabase-deploy.md](docs/supabase-deploy.md).
- **Media:** feed photos are compressed on the phone (`expo-image-manipulator`) and uploaded to Cloudinary through the unsigned `exam-vault` preset (folder `campus_social`); posts keep only the `secure_url`. Avatars and small files (10 MB at most, checked before upload) go to Supabase Storage. Nothing uploads video: videos are shared as links and show as link cards. **Save** downloads a photo into the phone's gallery (`expo-media-library`) and **Download** opens a file in the share sheet.
- **Offline:** the last feed, posts, comments, rooms, messages, links, notifications and profiles are kept on the phone and shown with an offline note.
- **Notifications:** in-app, with a live badge on the bell (Supabase Realtime). Remote push is ready in `src/services/social/push.ts` but stays off until a development or store build and a sender exist (`EXPO_PUBLIC_REMOTE_PUSH`).
- **Backups:** the free Supabase plan has none. [docs/backups.md](docs/backups.md) covers keeping the schema in Git, the weekly encrypted backup in `.github/workflows/supabase-backup.yml` (needs the `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE` secrets), `scripts/backup-supabase.sh` and restoring.

## Not built yet

- **SchoolVault AI without a key.** Students bring their own Gemini or Pollinations key for now. Offering the assistant to every student, or as part of an SchoolVault plan, needs a small server on examvault.com.ng that keeps SchoolVault's key, checks the student's plan and passes their requests on.
- **Turn-by-turn directions.** The campus map draws the way along mapped paths with distance, time and the next direction, but doesn't speak or give street-by-street instructions.
- **Class pages and the storefront online.** Campus social is online (Supabase), but class pages, their posts and invite codes, storefront pages and question packs are still saved on the phone and travel as files.
- **Lock-screen notifications.** In-app notifications work. Remote push needs a development or store build and a sender on the server ([docs/social-setup.md](docs/social-setup.md), "Remote push, later").
- **App sign-in.** Unlocking papers, payments and access codes stay on the website, inside the in-app browser.
- **Store builds.** Before running `eas build`, choose the app's `ios.bundleIdentifier` and `android.package` (for example `ng.com.examvault.app`). A few school sites only work over plain `http`. Expo Go opens them, but store builds block plain `http` unless the app allows it. Until then, those pages show an error with **Open in browser**.
