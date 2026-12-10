# School Vault — Master UI & Motion System (v2)

I'm attaching 30 UI reference screenshots (filenames 1001299856 to 1001299908). First, save them to `design/refs/` in the repo with their original filenames, so this spec and later sessions can refer to them. Then inspect the Exam-vault-app codebase and build **one shared design system and motion system** for School Vault. Apply it to every screen.

---

## 0. Guardrails (do not break)

- **Runtime:** Expo Go only. Use `react-native-reanimated`, `react-native-svg`, `expo-blur`, `expo-linear-gradient`, `react-native-maps` and `lucide-react-native`. Add no package that needs a custom dev client.
- **Keep these exactly as they are:** offline caches, Supabase, Cloudinary, Brevo, Jina, Pollinations and Gemini integrations, route slugs, AsyncStorage/SecureStore keys, and the auth logic. This task changes presentation only.
- **Performance:** 60 fps on a mid-range Android phone. Run animations on the UI thread (worklets). Don't put animated blur on long lists. Use `FlatList`/`FlashList` with stable keys and memoised rows.
- **Accessibility:** respect `useReducedMotion()`: when reduced motion is on, entrances become simple fades and springs become 150 ms timings. Touch targets must be at least 44×44. Every icon-only button needs an accessibility label.

## 1. How to use the references

- **Copy the patterns, not the brands.** Don't reproduce any logo, wordmark, mascot or brand glyph: no Clubhouse hand or wordmark, no Luma sparkle, no Mapbox mark, no Craft/Thumbtack icons. Use School Vault's own mark and vector icons.
- **Use no content from the screenshots.** That means no photos of people, names, emails or headlines. In particular, never hard-code the email address shown in `1001299856`.
- **Convert to dark.** Map every light reference onto the dark navy tokens below. Don't build light-mode copies.
- **Fallback rule:** if a reference shows a feature School Vault doesn't have yet, still use its layout pattern wherever it fits a School Vault feature (section 4). Don't build the missing feature.
- **Duplicates:** `1001299892`, `1001299895` and `1001299896` show the same quick-capture composer. `1001299880` and `1001299884` show the same welcome screen. Build each pattern once.

## 2. Design tokens (`src/theme/tokens.ts`, the single source of truth)

**Colour**

| Token | Value | Use |
|---|---|---|
| `bg` | `#060B14` | App canvas |
| `surface` | `#0B1324` | Headers, tab bar, sheets |
| `card` | `#111D35` | Cards, inputs |
| `border` | `#1E2A44` | 1 px hairlines |
| `text` | `#F1F5F9` | Primary text |
| `textMuted` | `#94A3B8` | Secondary text |
| `textFaint` | `#64748B` | Metadata, placeholders |
| `primary` | `#2563EB` | Filled CTAs, active chips (always with white text) |
| `accent` | `#38BDF8` | Links, focus rings, glow, active icons |
| `success` / `warning` / `danger` | `#22C55E` / `#F59E0B` / `#EF4444` | Status |

**Contrast rule:** blue `#2563EB` text on `bg` fails WCAG AA, so text links and inline highlights use `accent`. `primary` is for filled surfaces only.

**Type** (system sans; `fontVariant: ['tabular-nums']` on every timer, OTP, score, GPA, distance and timestamp)

| Style | Size / line height / weight |
|---|---|
| display | 32/38/700 |
| title | 24/30/700 |
| headline | 18/24/600 |
| body | 15/22/400 |
| label | 13/18/600 |
| caption | 12/16/400 |

**Spacing:** 4-pt scale (4, 8, 12, 16, 20, 24, 32, 40). Screen gutter 20.

**Radius:** chip 999, button 14 (CTA pill 999), input 14, card 20, sheet 28.

**Elevation:** no drop shadows on dark backgrounds. Show depth through the bg → surface → card steps plus the `border` hairline. Use the `accent` glow only on focal elements (splash, AI, primary hero).

**Motion** (`src/theme/motion.ts`)

| Preset | Value |
|---|---|
| `press` | scale 0.97, spring `{damping: 18, stiffness: 260}` |
| `enter` | `FadeInDown.duration(280)`, stagger 40 ms, cap at the first 8 items |
| `sheet` | spring `{damping: 22, stiffness: 200}` |
| `indicator` | spring `{damping: 20, stiffness: 240}` (sliding tab/chip underline) |
| `shimmer` | 1200 ms linear loop. Skeletons replace spinners everywhere except the AI "thinking" state |
| `glow` | 2400 ms breathing opacity, 0.55 ↔ 0.9 |

## 3. Shared components (`src/ui/`): build these before any screen

| Component | Reference |
|---|---|
| `PressableScale` (wraps every tappable) | all |
| `Button` (primary / secondary-outline / ghost) | 891, 903, 856 |
| `Chip` + `ChipBar` (scrollable, sliding indicator) | 881, 886, 901, 907 |
| `SearchBar` (floating variant over maps) | 897, 898, 886 |
| `Card`, `PromoCard` (text + action pill + side art) | 900, 905 |
| `MetaRow` (icon + primary + secondary line + trailing action) | 908, 907 |
| `SegmentedPills` (Yes/No/Maybe style) | 908 |
| `AvatarCluster` (+N overflow) | 881, 882 |
| `TrustBadge` / `StatusPill` | 903, 904, 887 |
| `BottomSheet` (snap points, drag handle) | 899, 887, 882, 907 |
| `FloatingTabBar` (pill bar + detached + FAB) | 897, 902, 886 |
| `FloatingComposer` (keyboard-aware card + icon pills) | 896 |
| `ChatBubble`, `VoiceNoteBubble` (waveform + tabular duration), `Composer` | 883 |
| `MetricGrid` (2×3) + `Sparkline` (SVG) + `SessionControls` | 888 |
| `StatusBanner` (paused / offline / syncing) | 888 |
| `CalendarMonthGrid`, `DayStrip` | 906, 901 |
| `Checklist` (collapsible, animated check + strike) | 894 |
| `GlowMark` (blurred accent aura behind the School Vault mark) | 885 |
| `ThinkingIndicator` (centred, pulsing mark) | 889 |
| `OtpInput` (6 cells, autofill `oneTimeCode`, paste support) | 856 |
| `Skeleton` | all list screens |

## 4. Screen → reference matrix

| School Vault screen | References | What to take |
|---|---|---|
| Splash | 890, 885, 889 | Centred mark on `bg` with `GlowMark` (accent and white edge light), then fade to the next route |
| Welcome / onboarding | 880, 884, 905 | Full-bleed atmospheric backdrop (navy gradient + soft blur, no photos), centred mark and title, bottom pill CTA "Get started →" |
| Email entry | 891 | Bold headline, one line of helper text ("We'll email you a 6-digit code"), card with email input + primary CTA. Social buttons only if they already exist |
| OTP (signup and recovery) | 856 | Mark, heading, the user's real email with a "Not you?" link, `OtpInput`, CTA, legal links, a "Resend code" countdown in tabular nums. Keep the `verifyOtp` `type: 'signup'` / `'recovery'` logic unchanged |
| Home / dashboard | 900, 905, 902 | Greeting, AI prompt box, promo cards (streak, exam pack, campus update), horizontal "Continue studying" shelf |
| AI Study Hub | 902, 896, 885, 889 | Prompt box + 3-column topic grid with "Show more", floating composer above the keyboard, `GlowMark` on the AI entry point, `ThinkingIndicator` while generating |
| Study Notebook — home | 897 | Space search, horizontal recent-doc previews, rows for All docs / Shared / Starred / Tags, floating tab bar + FAB |
| Study Notebook — document | 894, 893 | Title + metadata line, collapsible checklists, focused editor with formatting toolbar (Aa, block, +, media) above the keyboard, top-right ✓ to confirm |
| Timetable / Planner | 906, 907, 908, 901 | Month grid with colour-coded blocks (Lecture / Study / Exam / Task) + FAB; create sheet with segmented type chips, date/time/repeat rows and Save; detail sheet with meta rows and Going / Maybe / Skip pills; `DayStrip` for the week view |
| CBT / exam session | 888, 903 | `StatusBanner` (Paused), `MetricGrid` (time left, answered, remaining, accuracy, pace, score), `Sparkline` of per-question time, play/pause/stop controls; results as a highlighted card with ✓ list items |
| Campus Map | 898, 899, 887, 901 | Floating search over the map, location pins with count badges, dismissible callout card, bottom sheet with route telemetry (walk time, distance) + "Navigate" CTA, place preview card with tag, rating and save |
| Campus Feed | 881, 900, 886 | Category chip bar, post cards with `AvatarCluster` (+N), floating "+ Create post" pill, filter row with count and sort |
| Chat | 883 | Header with privacy tag and time, bubbles with timestamps, voice-note bubble, image message, composer with mic, gallery and camera |
| Study Rooms (live) | 882 | Collapsible header with a "Leave" pill, pinned topic card, participant tiles with active ring, "Others in the room" list, bottom dock (mic, react, chat) + join toast |
| Directory (lecturers, courses, resources) | 904, 903, 886 | List with search, filters and rich cards; profile with avatar, trust badges (Verified, rating), full-width CTA, About + Overview rows |

## 5. Per-file checklist (all 30, so none is skipped)

- **856:** OTP layout (primary auth pattern)
- **880, 884:** welcome screen (same pattern)
- **881:** chip bar, avatar-cluster cards, floating action pill
- **882:** live room
- **883:** chat with voice note and image
- **885:** glow emblem
- **886:** search, filters, count/sort, photo cards with mini-map badge
- **887:** map distance badges and bottom preview card
- **888:** status banner, metric grid, sparkline, session controls
- **889:** centred loader
- **890:** centred splash
- **891:** email-for-code card
- **892, 895, 896:** floating quick-capture composer (same pattern)
- **893:** focused editor and toolbar
- **894:** document with collapsible checklist
- **897:** space home with floating tab bar
- **898:** map search, Scan/action row, dismissible promo
- **899:** route radius, telemetry, docked sheet
- **900:** "For you" callout cards
- **901:** map pins, filter dropdowns, day strip, compact result cards
- **902:** prompt box and 3-column grid
- **903:** match/recommendation card
- **904:** profile/detail header and Overview rows
- **905:** dark hero, "Continue" row, shelves
- **906:** month grid and FAB
- **907:** create sheet with segmented chips
- **908:** event detail with RSVP pills

## 6. Delivery plan

Work on one branch, `feat/master-ui`, and commit after each phase:

1. Tokens + motion presets + `src/ui/` components, plus a hidden `/dev/ui-gallery` route that renders every component.
2. Splash, welcome, email and OTP.
3. Home, AI Study Hub, Study Notebook.
4. Timetable, CBT session.
5. Campus Map, Feed, Chat, Study Rooms, Directory.
6. Sweep: replace every hard-coded colour, font size or spacing value outside `tokens.ts`, and every leftover spinner.

**Acceptance gates (all must pass before merging):**
- `npx tsc --noEmit` passes with 0 errors, and lint has 0 errors.
- `grep` finds no hex colours outside `src/theme/`.
- The app opens in Expo Go on Android, and every screen in section 4 renders without warnings.
- Lists scroll without dropped frames.
- Signup OTP, recovery OTP, offline mode and AI generation still work end to end.

When everything passes, push, open a PR summarising the changes per screen, and merge it into `main`.
