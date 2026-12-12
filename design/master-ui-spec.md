# School Vault — Master UI, Motion & Sharing System (v3)

I'm attaching UI reference screenshots (filenames 1001299856 to 1001299908, plus 1001300325). First, save them to `design/refs/` in the repo with their original filenames. Then inspect the Exam-vault-app codebase and deliver two things:

- **Part A:** one shared design system and motion system, applied to every screen.
- **Part B:** one unified sharing system for map locations, live location, timetables, tasks/study plans and PDFs.

---

## 0. Guardrails (apply to everything below)

- **Runtime:** Expo Go only. Allowed: `react-native-reanimated`, `react-native-svg`, `expo-image`, `expo-blur`, `expo-linear-gradient`, `react-native-maps`, `expo-location`, `expo-calendar`, `expo-linking`, `expo-sharing`, `expo-file-system`, `react-native-webview` and `lucide-react-native`. Add nothing that needs a custom dev client. Wherever Expo Go limits a feature, say so in the PR (for example background location or universal links).
- **Keep these exactly as they are:** offline caches, Supabase, Cloudinary, Brevo, Jina, Pollinations and Gemini integrations, route slugs, AsyncStorage/SecureStore keys, and the auth logic. Part B extends the data layer through new tables and modules only and doesn't rewrite existing ones.
- **Performance:** 60 fps on a mid-range Android phone. Run animations on the UI thread. Don't put animated blur on lists. Use `FlatList`/`FlashList` with memoised rows.
- **Accessibility:** support `useReducedMotion()`. Touch targets must be at least 44×44. Every icon-only button needs a label. Every text/background pair must meet WCAG AA.
- **No copying:** don't use any brand logo, wordmark or mascot from the references. Don't use photos of real people, names or headlines. Don't use the personal email shown in `1001299856`.

---

# PART A — Master UI & Motion

## 1. Principles: calm, minimal, colourful with purpose

1. **The screenshots are a guide to layout and interaction only.** Copy their structure, spacing, hierarchy and motion, not their content.
2. **Keep it quiet.** Use generous spacing, one focal point per screen, at most 2 badges per card, and no busy overlays.
3. **Colour carries meaning; it isn't decoration.** The base stays dark navy with electric blue and white, and restrained accents tell modules and statuses apart (section 3). The app must not look "blue all over".
4. **No empty boxes.** Every card, bar or banner that would otherwise be a plain rectangle gets either a real image with a scrim or a minimal SVG emblem (section 5).
5. **Motion is subtle.** Every tappable gets a press-scale, lists get entrance staggers, sheets get springs. At most one ambient looping animation per visible screen.

## 2. Base tokens (`src/theme/tokens.ts`, the single source of truth)

| Token | Value | Use |
|---|---|---|
| `bg` | `#060B14` | App canvas |
| `surface` | `#0B1324` | Headers, tab bar, sheets |
| `card` | `#111D35` | Cards, inputs |
| `border` | `#1E2A44` | 1 px hairlines |
| `text` | `#F1F5F9` | Primary text |
| `textMuted` | `#94A3B8` | Secondary text |
| `textFaint` | `#64748B` | Metadata |
| `primary` | `#2563EB` | Filled CTAs only, with white text (contrast 5.2:1) |
| `accent` | `#38BDF8` | Links, focus rings, brand glow |

**Type:** system sans; `tabular-nums` on every timer, OTP, score, GPA, distance, ETA and timestamp.

| Style | Size / line height / weight |
|---|---|
| display | 32/38/700 |
| title | 24/30/700 |
| headline | 18/24/600 |
| body | 15/22/400 |
| label | 13/18/600 |
| caption | 12/16/400 |

**Spacing:** 4-pt scale (4–40). Screen gutter 20.

**Radius:** chip 999, button 14, CTA pill 999, card 20, sheet 28.

**Elevation:** shown by the surface steps plus the border hairline, never by drop shadows.

## 3. Multi-colour accent palette

The accents sit around the brand blue on the colour wheel (violet, indigo, sky and teal next to it; amber, coral, pink and green as warm and fresh contrasts). Every accent's `fg` was checked at **at least 5.6:1 on `card` and at least 6.6:1 on `bg`**.

| Accent | `fg` (text, icons) | `solid` (thin bars, dots) | Tint bg | Meaning in School Vault |
|---|---|---|---|---|
| Blue (brand) | `#60A5FA` | `#2563EB` | `rgba(37,99,235,.14)` | Lectures, primary, Home |
| Violet | `#A78BFA` | `#7C3AED` | `rgba(124,58,237,.14)` | AI Study Hub, AI results |
| Teal | `#2DD4BF` | `#0D9488` | `rgba(13,148,136,.14)` | Study Notebook, Books, Study blocks |
| Amber | `#FBBF24` | `#D97706` | `rgba(217,119,6,.14)` | CBT, Exam Packs, Exams, streaks, "Paused" |
| Green | `#4ADE80` | `#16A34A` | `rgba(22,163,74,.14)` | Campus Map, live location, success, "Going" |
| Pink | `#F472B6` | `#DB2777` | `rgba(219,39,119,.14)` | Social Feed, events, promos |
| Sky | `#38BDF8` | `#0284C7` | `rgba(2,132,199,.14)` | Chat, Study Rooms, info |
| Indigo | `#818CF8` | `#4F46E5` | `rgba(79,70,229,.14)` | Directory, ProfReady research |
| Coral | `#FB7185` | `#E11D48` | `rgba(225,29,72,.14)` | Errors, deadlines, "Skip" |

**Rules for using accents**

- **60 / 30 / 10.** Navy surfaces make up about 60% of each screen, white and grey text and lines about 30%, and blue plus accents at most 10%.
- **One accent per card.** It appears as: the icon tile (tint bg + `fg` icon), one chip, a 3 px left edge or progress bar, or the emblem tint. Never as a full card fill.
- **Promo and hero cards** (refs 900, 905) may use a gradient from the accent tint at about 28% opacity down to `card`, with white text. This turns ClassPass's bright plum, blue and light-blue cards into dark, rich versions.
- **Filled buttons stay brand blue.** Accent-coloured filled buttons are allowed only on the light `fg` with `bg`-coloured text (for example the green "Map" pill from ref 886).
- **Category colours for calendar and timetable blocks** (refs 906–908): Lecture = blue, Study = teal, Exam = amber, Task = violet, Deadline = coral, Event = pink. Draw each as a tint fill with a solid 3 px left edge and `fg` text.
- **Chips** (refs 881, 902): neutral `card` + `border` by default. When selected, use the accent of the section the chip filters.
- **Status** (ref 888): success = green, warning/paused = amber, error = coral, info = sky. The `StatusBanner` uses a tint background with an `fg` icon and text, never a solid yellow bar.

## 4. Motion (`src/theme/motion.ts`)

| Preset | Value |
|---|---|
| `press` | scale 0.97, spring `{damping: 18, stiffness: 260}`, on every tappable |
| `enter` | `FadeInDown.duration(280)`, 40 ms stagger, first 8 items only |
| `sheet` | spring `{damping: 22, stiffness: 200}` |
| `indicator` | spring `{damping: 20, stiffness: 240}` for chip and tab underlines |
| `shimmer` | 1200 ms skeletons instead of spinners |
| `glow` | 2400 ms opacity 0.55 ↔ 0.9 (AI entry point and splash only) |
| `float` | 4 s, translateY ±2 px (one hero emblem per screen only) |
| `pulse` | 1600 ms ring (live-location marker only) |

When reduced motion is on, everything becomes a 150 ms fade and no looping animation runs.

## 5. Card imagery: replacing empty boxes

**Real images** (with `expo-image`, cached, blurhash placeholder)

- **School Bar / "YOUR SCHOOL" card** (`1001300325`): the selected school's crest on the left in a 40 px rounded tile, and an optional campus landmark photo as the card background. Add a left-to-right scrim (`bg` 95% → 40%) so the name and badges stay sharp.
- **Campus, map and place cards** (refs 901, 899, 888, 887, 886): a photo thumbnail or static map snapshot, with a mini-map badge in the corner (ref 886), and the same scrim rule wherever text overlaps the image.
- **Role Cover banners:** the school image with a scrim. If there is no image, use the emblem fallback below.

**Fallback: minimal SVG emblems** (`src/ui/emblems/`, one 2-colour line-art set in the School Vault style)

| Emblem | Used on | Accent |
|---|---|---|
| Open book | Books, Study Notebook cards (refs 897–892) | teal |
| Stacked papers + check | CBT, Exam Packs | amber |
| Four-point spark (an original shape, not Luma's) | AI Study Hub (ref 885) | violet |
| Pin + path | Map, location shares | green |
| Twin speech bubbles | Chat, Study Rooms | sky |
| Document + magnifier | ProfReady Research, PDFs | indigo |
| Calendar page | Timetable shares | blue |
| Monogram (school initials on an accent gradient) | School Bar when there's no crest | blue |

Each emblem sits at the top-right or right side of its card, at 48–72 px, over a soft radial tint of its accent at 12% opacity. Emblems are static by default. Only the screen's hero card gets `float`, and only the AI card gets `glow`.

## 6. Shared components (`src/ui/`): build these first, with a `/dev/ui-gallery` route

`PressableScale`, `Button`, `Chip`/`ChipBar`, `SearchBar`, `Card`, `PromoCard`, `MediaCard` (image + scrim, or emblem fallback), `IconTile`, `MetaRow`, `SegmentedPills`, `AvatarCluster`, `StatusPill`, `StatusBanner`, `BottomSheet`, `FloatingTabBar`, `FloatingComposer`, `ChatBubble`, `VoiceNoteBubble`, `MetricGrid` + `Sparkline`, `CalendarMonthGrid`, `DayStrip`, `Checklist`, `GlowMark`, `ThinkingIndicator`, `OtpInput`, `Skeleton`, `ShareCard` (Part B), `LiveLocationBanner` (Part B).

## 7. Screen → reference matrix

| Screen | References | Accent | What to take |
|---|---|---|---|
| Splash | 890, 885, 889 | brand | Centred mark with `glow`, then fade to the next route |
| Welcome | 880, 884, 905 | brand | Navy atmospheric gradient, centred mark, bottom pill CTA |
| Email entry, OTP | 891, 856 | brand | Clean auth card; 6-cell OTP, "Not you?", Resend countdown; keep `verifyOtp` signup/recovery logic unchanged |
| Home | 900, 905, 902 | multi | School Bar (`1001300325`), AI prompt box, 2–3 promo cards each in a different accent, "Continue studying" shelf |
| AI Study Hub | 902, 896, 885, 889 | violet | Prompt box, 3-column topic grid using emblem tiles (not photos), floating composer, thinking indicator |
| Study Notebook | 897, 894, 893 | teal | Space home with recent-doc previews, collapsible checklist doc, focused editor and toolbar |
| Timetable / Planner | 906, 907, 908, 901 | category colours | Colour-coded month grid, create sheet with type chips, detail sheet with Going/Maybe/Skip, day strip |
| CBT session | 888, 903 | amber | Tinted status banner, metric grid, sparkline, session controls, result card |
| Campus Map | 898, 899, 887, 901 | green | Floating search, pins with badges, docked route sheet, place preview card |
| Social Feed | 881, 900, 886 | pink | Chip bar, cards with avatar clusters, share cards, floating "+ Create post" |
| Chat, Study Rooms | 883, 882 | sky | Bubbles, voice notes, share cards in the thread, live room dock |
| Directory, ProfReady | 904, 903, 886 | indigo | Search + filters, profile with trust badges, full-width CTA |

**Duplicates:** 892/895/896 show one pattern, and 880/884 show one pattern.

---

# PART B — Unified Sharing, Link Previews & Live Location

You decide the final schema and file layout. Fit it to the existing Supabase, offline and storage patterns, and explain your choices in the PR. Use the following as the contract.

## 8. One share model for every content type

- **Types:** `location`, `live_location`, `schedule` (calendar/timetable), `task_list` (tasks or study plan), `pdf`.
- **Envelope:** `{ v, type, id, title, summary, owner_id, payload, created_at, expires_at?, visibility }`. Version it so old links keep working after changes.
- **Storage:** a `shares` table with RLS (owner always; recipients as allowed by `visibility`: chat participants, feed audience, or anyone with the link). Chat messages and feed posts reference `share_id`. They also cache a small preview snapshot so cards render offline.
- **PDFs:** use the app's existing file storage (Cloudinary or Supabase Storage, whichever is already used for documents). Share a signed or expiring URL, not a raw public bucket path.
- **Offline:** shares created while offline go into the existing sync queue and show a "Sending…" state.

## 9. Sending a share: the same flow everywhere

Every share starts from the same **Share sheet** (`BottomSheet`) with three destinations:

1. **Chats:** pick one or more friends or rooms.
2. **Social Feed:** post with an optional caption.
3. **Other apps:** the native share sheet with a text summary + link.

Entry points: long-press or the ⋯ menu on map pins, timetable blocks, task lists/study plans and PDFs, plus a "Share" item in each detail screen.

## 10. Share cards: one `ShareCard`, five variants

One card layout throughout (icon tile in the type's accent, title, one meta line, one primary action, a ⋯ menu), with no extra badges:

| Type | Card shows | Primary action | Secondary actions |
|---|---|---|---|
| Location | Static map thumbnail + place name + distance from me | View on map | Directions, Save place |
| Live location | Pulsing green dot + "Live · until 3:40 PM" + distance/ETA | Trace route | Open in Google/Apple Maps |
| Schedule | Calendar emblem + range + up to 3 category-coloured blocks | Add to my timetable | Add to device calendar (`expo-calendar`), View |
| Task list / study plan | Checklist emblem + "8 tasks · 3 days" + progress bar | Copy to my planner | View |
| PDF | Document emblem + title + pages/size | View | Save to Notebook, Download |

**Rules for share actions**
- Copying creates the recipient's own items with new IDs and a `source_share_id`. It never links live to the sender's data.
- Running a copy twice must not create duplicates.

## 11. Opening incoming links and previews

- **Links:** `Linking.createURL('/s/{id}')` for in-app and Expo Go testing, plus an `https://…/s/{id}` fallback page if the project has a web domain. Universal/app links need a dev build; leave TODO notes for that and don't fake it.
- **Opening a link:** one `ShareRouter` handles every route into a share: a chat card tap, a feed card tap, or a cold or warm deep link. It fetches the share (cache first), shows a **preview sheet**, then routes the action into the matching feature screen.
- **States to handle:** loading skeleton, not signed in (go to auth, then come back to the link), expired, deleted, no permission, and offline with a cached snapshot. Each state gets a calm message and a single action.

## 12. Live location & route tracing

- **Consent first:** the user explicitly chooses "Share live location" in a specific chat, with a duration of 15 min, 1 h or 8 h. It is never on by default.
- **Updates:** `expo-location` in the foreground. Throttle to about every 15 s or 25 m of movement, publish over Supabase Realtime, and allow only the chat's participants to read it (RLS). Sharing expires automatically at the end of the chosen duration.
- **Expo Go limit:** background updates need a dev build. In Expo Go, sharing pauses when the app is backgrounded, and the card says so.
- **Controls:** a persistent `LiveLocationBanner` ("Sharing live location · 42 min left · Pause · Stop") on every screen while sharing is active. Stop deletes the live point immediately.
- **Recipient view:** a map with both positions, a polyline from the recipient to the sender, and distance/ETA in tabular nums. Use the project's existing routing provider if it has one. Otherwise show the straight-line distance with a walking ETA estimate (about 1.3 m/s), clearly labelled "approx.", plus "Open in Google/Apple Maps" for turn-by-turn directions.
- **Static location shares** use the same route-trace view without live updates.

---

## 13. Delivery plan

Work on the branch `feat/master-ui-sharing`, with one commit per phase:

1. Tokens + accent palette + motion + emblems + `src/ui/` + `/dev/ui-gallery`.
2. Splash, welcome, auth, OTP.
3. Home (School Bar), AI Study Hub, Study Notebook.
4. Timetable, CBT.
5. Map, Feed, Chat, Rooms, Directory.
6. Share model + Share sheet + `ShareCard` + `ShareRouter`.
7. Live location + route tracing.
8. Sweep: remove hard-coded colours and spinners.

**Acceptance gates (all must pass before merging):**
- `npx tsc --noEmit` passes with 0 errors, and lint has 0 errors.
- No hex colours outside `src/theme/`.
- Every screen renders in Expo Go on Android without warnings.
- Each of the 5 share types round-trips chat → card → preview → action, and also works from a cold deep link.
- Live location starts, pauses and stops, and expires on schedule.
- Signup OTP, recovery OTP, offline mode and AI generation still work.

When everything passes, push, open a PR summarising the changes per screen and per share type, and merge it into `main`.
