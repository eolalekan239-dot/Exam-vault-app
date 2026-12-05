# ExamVault

The mobile app for [examvault.com.ng](https://www.examvault.com.ng/), built with [Expo](https://expo.dev) SDK 58 and Expo Router.

- **Past Questions**: browse every course on ExamVault by institution, faculty, department and level. Free key points and practice quizzes are bundled in the app. Papers and marking schemes open on the website, where payments and access codes already work.
- **School Hub**: quick links to your school's portals (login, course registration, results, website) in an in-app browser with a loading bar, back and forward, refresh and Close Portal.
- **Campus Feed**: lecturer, course and class pages with 6-character invite codes, posts and online-class links.
- **My Vault**: quiz history, saved courses, a CGPA calculator (5-point and 4-point) and a timetable.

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

## Phone previews (no computer needed after setup)

`.eas/workflows/preview.yml` publishes an EAS Update preview:
- on every pull request, then posts a QR code on the PR; each push to the PR publishes again.
- on every push to `main`.

Open Expo Go on your phone and scan the code.

One-time setup, because the project has to be linked to Expo first:

1. **Create the Expo project.** On a computer, run `npx eas-cli@latest init`. It adds `extra.eas.projectId` to `app.json`. Without a computer, create the project on expo.dev and copy its project ID into `app.json` under `expo.extra.eas.projectId`.
2. **Configure EAS Update.** Run `npx eas-cli@latest update:configure`. It adds `updates.url` (`https://u.expo.dev/<project-id>`) and a `runtimeVersion` to `app.json`. Without a computer, add `"updates": { "url": "https://u.expo.dev/<project-id>" }` yourself, then do step 3.
3. **Let Expo Go open the previews.** Set `"runtimeVersion": { "policy": "sdkVersion" }` in `app.json`. Expo Go only loads updates made for its own SDK (`exposdk:58.0.0`). Release builds would normally use the `appVersion` or `fingerprint` policy; switch when you start making store builds.
4. **Connect the GitHub repository.** In the project's settings on expo.dev, connect this GitHub repository. Workflows then run on pushes and pull requests.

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

## Not built yet

- **Campus network server.** Pages, posts and invite codes are saved on the phone for now, and the app says so. Sharing them between phones needs a backend, for example an API on the website.
- **App sign-in.** Unlocking papers, payments and access codes stay on the website, inside the in-app browser.
- **Store builds.** Before running `eas build`, choose the app's `ios.bundleIdentifier` and `android.package` (for example `ng.com.examvault.app`).
