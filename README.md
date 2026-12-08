# ExamVault

The mobile app for [examvault.com.ng](https://www.examvault.com.ng/), built with [Expo](https://expo.dev) SDK 58 and Expo Router.

- **Past Questions**: browse every course on ExamVault by institution, faculty, department and level. Free key points and practice quizzes are bundled in the app. Papers and marking schemes open on the website, where payments and access codes already work.
- **School Hub**: every Nigerian university, polytechnic and college of education (799 schools), with instant search by acronym, name, town or state, and filters for each kind of school. Your school's student login, course registration, results, news and website each open with one tap in the in-app browser, which has a bar to switch between them, a loading bar, back and forward, reload, data saver, save-this-page and Open in browser.
- **Campus Feed**: lecturer, course and class pages with 6-character invite codes, posts and online-class links.
- **My Vault**: quiz history, saved courses, a CGPA calculator (5-point and 4-point) and a timetable.
- **ExamVault AI**: a study assistant on every screen. It knows what the student is looking at and what is saved in the app, explains and quizzes, and makes changes when asked, each with Undo.

## Run it

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go, or press `w` for the web.

```bash
npm run lint
npm run typecheck
```

Screens live in `src/app/` (each file is a route). Shared components are in `src/components`, app data in `src/data`, and on-device storage in `src/store`.

## Phone previews (no computer needed)

The app is linked to the Expo project [@ejayleycons-team/exam-vault-app](https://expo.dev/accounts/ejayleycons-team/projects/exam-vault-app). `app.json` holds its `owner`, `extra.eas.projectId` and `updates.url`, and this GitHub repository is connected to the project on expo.dev.

`.eas/workflows/preview.yml` publishes an EAS Update that Expo Go can open:
- **On every pull request.** Each push publishes again and posts a QR code on the PR. If publishing fails, the comment links to the run log.
- **On every push to `main`**, to the update branch `main`.

To open a preview, install the SDK 58 version of Expo Go, then:
- Scan the QR code in the PR comment with Expo Go (Android) or the Camera app (iPhone).
- Or open the project's **Updates** page on expo.dev. Each update has a **Preview** button that shows its QR code.

Previews use the `sdkVersion` runtime policy (`exposdk:58.0.0`), because Expo Go only loads updates made for its own SDK. When you start making store builds, switch `runtimeVersion` to the `appVersion` or `fingerprint` policy and publish to those builds' channels.

To skip the preview for a commit, put `[eas skip]` in its message.

## Light and dark mode, animations

- The app follows the phone's light or dark mode. **Settings → Appearance** can force Light or Dark. Colours come from the two palettes in `src/constants/theme.ts`, through `useColors()` and `createStyles()` in `src/theme`.
- Brand surfaces stay navy in both modes: the tab bar, the hero cards and the current class. To keep a surface navy, wrap it in `<SchemeProvider scheme="dark">`.
- The app icon and splash screen have light and dark versions. iOS uses the Icon Composer file `assets/app.icon`. Android has a themed (monochrome) icon.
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
- universities from NUC's lists,
- polytechnics from NBTE's register of approved institutions,
- colleges of education from NCCE's list of accredited colleges.

Each line has `id`, `name`, `acronym`, `category`, `ownership`, `state` and `baseDomain`, and may have `city`, `websiteUrl`, `aliases` (former names and acronyms, which search also matches) and direct links: `loginUrl`, `courseRegUrl`, `resultsUrl`, `newsUrl`.

- **Only add a website you have opened.** Keep a domain only when its homepage loads and names the school. An address can come from the official lists, Wikidata or a school's usual pattern (like `fce<town>.edu.ng`), but it doesn't count until the homepage checks out. A wrong address could send a student's password to someone else's site. If nobody can confirm a school's website, leave `baseDomain` empty: the app then searches for the school by name. A few addresses from the first version of the list stay although their sites wouldn't open for the check (they were down or blocked automated visits).
- **Take direct links from the school's own homepage** and open each one first. Leave a link out when it is the homepage again, a news story, a page for applicants or staff, or a page of placeholder text or spam.
- **Never change a shipped `id`**: it is saved in students' profiles. If a school is renamed, keep the id and add the old name to `aliases`. If an id has to go (for example when two lines turn out to be one school), add it to `MOVED_IDS` in `src/data/institutions.ts`. The app then moves the student's school and saved pages to the new id when it starts.

`src/utils/portalResolver.ts` decides where each button opens. The browser tries these in order and moves on when a page doesn't exist:
1. a page the student saved for that button (the bookmark in the browser's toolbar),
2. the school's direct link (course registration and results also try the student portal),
3. common addresses on the school's own domain: `portal.`, `eportal.` and `studentportal.<domain>`, or `<website>/news`,
4. a Google search of the school's site (`site:<domain> …`).

## Campus map

The campus map (`src/app/campus.tsx`) follows the active school. Students pin the places they use (faculties, departments, exam halls and ICT/CBT centres, libraries, hostels, admin offices), and the pins are saved on the phone with the rest of the app's data, so search, filters, distances and walking directions work offline. Only the map's background (streets, satellite) needs data.

- **Expo Go:** works as it is. iOS uses Apple Maps; Android uses Google Maps with Expo Go's own key.
- **App builds (`eas build`) on Android need your own Google Maps key.** Create an Android key for the Maps SDK for Android in Google Cloud, restrict it to the app's package name and signing certificate, and save it as an EAS environment variable named `GOOGLE_MAPS_API_KEY` (in every environment you build or publish updates from). `app.config.js` passes it to the `react-native-maps` config plugin at build time. Never commit the key. Without it, Android builds show the offline plan of the campus instead of the map, so nothing crashes.
- **Location** is asked for only when the student taps **Allow**. It is used on the phone only: the app shows the student's position, the straight-line distance, the compass direction and the walking time (at about 4.7 km/h), and buzzes on arrival.
- **Empty maps** open in the school's town: the phone's own place search looks up the school's name once (Android asks for location first) and the result is saved in `campusCenters`.
- **Sharing:** **Share this map** sends an `examvault-campus/1` JSON file (school id, school name and places) through the share sheet; **Import** adds a classmate's places, skipping any with the same name within 25 m.

## Course storefront

Lecturers and students publish course pages, lecture notes, study guides and question packs in the course storefront (`src/app/storefront/`). Everything is saved on the phone and read offline.

- **Pages** are plain text with light formatting: `#` for a heading, `##` for a smaller one, `-` for a point and `1.` for steps. Course pages and study guides start from a template.
- **Question packs** are one of the student's own packs, or questions typed or pasted into the form: each numbered, options as `A.` to `E.` (on separate lines or one line), then `Answer: B` or a `*` after the right option, and an optional `Explanation:` line (`src/utils/question-text.ts`). Written packs are saved with the other packs, so they work in CBT practice and the UTME simulator.
- **Sharing** works without a server: **Share with classmates** sends an `examvault-share/1` JSON file through the share sheet (WhatsApp, Telegram, Bluetooth, email), and classmates add it with **Import a file**. A pack's file carries its questions. Importing a newer copy of the same page (same author, kind and publish time) replaces the old one. Pages from other people can be removed but not edited.
- **Paid past papers** stay on examvault.com.ng: the storefront links to them in the in-app browser.

## ExamVault AI

A study assistant and agent across the app (`src/app/ai.tsx`, `src/services/ai/`). The sparkle button in each header opens it, and it knows the screen it was opened from and what is on it: the practice question (and the student's answer, once given), the course quiz question, the school news story, the note, the storefront page, the course or the school. **Explain it with ExamVault AI** under a checked answer, **Summarise with ExamVault AI** under a story and the Home row open it too. It is hidden during timed UTME mock exams and on the portal password screen.

- **It runs on Claude with the student's own Claude API key**, made in the Claude Console (platform.claude.com, Settings, API keys). The key is kept in the phone's secure storage (on the web, only until the page closes) and is sent only to Anthropic: there is no ExamVault server in between. Each question uses a little credit on the student's Anthropic account.
- **What it reads**, through tools that run on the phone (`src/services/ai/tools.ts`): the profile and school, registered courses and quiz scores, timetable, calendar, CGPA, reading goal and streak, CBT packs and scores, notes, storefront pages, saved school news and campus places. It never sees saved portal passwords.
- **What it does, when asked:** saves notes, adds calendar items and timetable classes, records CGPA results, sets the reading goal and target CGPA, writes practice packs for the CBT engine, publishes storefront pages, and shows buttons that open a screen. It never deletes anything. Every change appears as a card with **Undo**, and the next message tells the assistant what was undone.
- **Paid past papers stay on examvault.com.ng.** The assistant sends students to the website for them, and labels the questions it writes as practice questions, not real past questions.
- **Chats** are saved on the phone and carry on when the assistant is opened again; **New chat** starts over. If you change the instructions or tools (`src/services/ai/prompt.ts`, `tools.ts`), raise `CHAT_VERSION` so saved chats start afresh.
- Answers stream in, with adaptive thinking and prompt caching. If the model declines a request, the API retries it on the recommended fallback model, which carries on from where it stopped.
- The Anthropic SDK is loaded from its CommonJS build (`src/services/ai/sdk.ts`): its ES module build has import cycles that stop development builds (Expo Go) at launch.

## Not built yet

- **ExamVault AI without a key.** Students bring their own Claude API key for now. Offering the assistant to every student, or as part of an ExamVault plan, needs a small server on examvault.com.ng that keeps ExamVault's key, checks the student's plan and passes their requests on to Claude.
- **Campus network server.** Pages, posts and invite codes are saved on the phone for now, and the app says so. Sharing them between phones needs a backend, for example an API on the website. Until then, storefront pages and question packs travel as files.
- **App sign-in.** Unlocking papers, payments and access codes stay on the website, inside the in-app browser.
- **Store builds.** Before running `eas build`, choose the app's `ios.bundleIdentifier` and `android.package` (for example `ng.com.examvault.app`). A few school sites only work over plain `http`. Expo Go opens them, but store builds block plain `http` unless the app allows it. Until then, those pages show an error with **Open in browser**.
