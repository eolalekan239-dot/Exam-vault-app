# School photos

These scripts find good, bright photos of each school: its main gate, entrance signboard, senate or
main building, convocation arena, library, clock tower, chapel or mosque, faculty buildings or an
aerial view. The best one shows on the school card in School Hub and the welcome card on Home. An
admin reviews every photo in the app (Settings → **Review school photos**), and students see nothing
until it's approved.

Without an approved photo, or with Data saver on, the cards show the school's badge: its initials
and a drawing of a gate. If you turn on the [Google Maps fallback](#google-maps-fallback-off-by-default),
a school with no approved photo can show a live Google Maps photo instead.

## Setup, once

1. Run these in the Supabase SQL Editor, in this order:
   1. `supabase/migrations/20261214120000_school_photos.sql` adds the `school_photos` and
      `school_photo_candidates` tables, the `app_admins` list and a starter set of 14 checked,
      freely licensed photos.
   2. `supabase/migrations/20261215120000_school_media.sql` adds the photo checks, the
      `school_media` view (each school's top 3) and the tables that keep the Google Maps fallback
      within its monthly cap.
2. Make yourself an admin in the SQL Editor:

   ```sql
   insert into public.app_admins (user_id, note)
   select id, 'owner' from auth.users where email = 'you@example.com';
   ```

3. Optional keys go in **GitHub secrets**, or in your shell for a run on a computer. Never put them
   in the app or in a file in this repository.

   | Key | What for | Where to get it |
   |---|---|---|
   | `SUPABASE_SERVICE_ROLE_KEY` | Storing candidates (`--upload`), reading students' suggestions, the full coverage report, `publish.mjs` | Supabase → Project Settings → API keys (the secret key) |
   | `COLLECTOR_CONTACT` | An email or web page Wikimedia can reach you at; it slows down tools that give none | Your own |
   | `FLICKR_API_KEY` | The Flickr source | flickr.com/services/apps/create |
   | `MAPILLARY_TOKEN` | The Mapillary source | mapillary.com/dashboard/developers |
   | `OPENVERSE_TOKEN` | More Openverse searches a day (optional) | api.openverse.org/v1/#tag/auth |

   `SUPABASE_URL` defaults to the app's project. Set it only for another project.

## Running it from your phone

On GitHub, open **Actions → School photos → Run workflow**. Then either:

- enter school ids (`admiralty-university-ibusa,ui`) or short names (`ADUN,UI`); or
- pick a category (`university`, `polytechnic` or `college`) with a limit and an offset, to go
  through the list in batches.

Tick **upload** to store each school's shortlist in Supabase for the review screen. Every run ends
with a coverage report on its page, and keeps its results for 7 days as an artifact: the candidates,
the coverage report and any permission-request emails. This repository is public, so anyone signed
in to GitHub can download that artifact. It only holds public photo links, credits and the schools'
public contact addresses.

## Running it on a computer

Node 22 or later. Run `npm ci` once in the repository: the photo checks read images with
`jimp-compact`, which comes with the app's tools. Without it the collector still runs, but skips the
brightness and sharpness checks.

```sh
node scripts/school-images/collect.mjs --schools ADUN,UI                  # writes out/candidates-<date>.json
node scripts/school-images/collect.mjs --category university --limit 25 --offset 0 --upload
node scripts/school-images/coverage.mjs                                    # writes out/coverage-<date>.md and .csv
node scripts/school-images/permission-emails.mjs --from "Your name"        # writes out/permission-requests/
node scripts/school-images/publish.mjs                                     # copies approved photos to your bucket
node scripts/school-images/publish.mjs --export                            # also rewrites src/data/school-photos.json
```

- `--sources wikimedia,openverse` limits a run to some sources.
- `--keep 3`, the default, uploads each school's top 3 photos and its best crest or logo.
  `--keep all` uploads every candidate.
- `out/` is never committed.

## Where candidates come from

They're collected in this order of preference, and every candidate keeps its source, author,
licence and link.

| Source | What it looks for | Licence | Shown after |
|---|---|---|---|
| `wikimedia` | The school's Wikidata main image (P18), its Commons category and the gate, entrance, building and library categories under it | CC0, CC BY, CC BY-SA, public domain | An admin approves it |
| `openverse` | Creative Commons search (Flickr and other sites) by school name and town | CC0, CC BY, CC BY-SA only (they allow commercial use) | An admin approves it |
| `flickr` | Flickr search by school name and town | Flickr's CC0, public domain, CC BY and CC BY-SA licences only | An admin approves it |
| `mapillary` | Street-level photos near the school's pin: good for gates and signboards | CC BY-SA 4.0 | An admin approves it |
| `official` | The school's own site: the homepage banner or slider, `og:image`, and up to 6 of its Gallery, Campus life, About, Faculty, News and Contact pages. Also its crest or logo. | Usually copyrighted, so always `needs_permission` | An admin records who gave permission and when |
| `user` | "Suggest a photo of your campus" in the app | CC BY 4.0 (students agree when they send) | An admin approves it |

Google Maps photos are never collected or stored: see the fallback below.

## How candidates are scored

- **What it shows:** the main gate first, then the entrance signboard or arch, senate or main
  building, convocation arena or great hall, library or clock tower, chapel or mosque, faculty
  buildings and aerial views. A crest or logo is the last fallback.
- **Size and shape:** landscape photos 1200 px wide or more score higher. The app never stretches a
  smaller one to fill a card.
- **Brightness and sharpness:** the collector reads each school's best 8 photos and marks down any
  that are too dark, washed out, flat or blurry. The review screen shows these notes.
- **Marked down:** people-focused shots and close-up faces, watermarks, stock photos and posters.

Each school's best 3 photos and its best crest or logo are its shortlist. The `school_media` view
lists them with their rank, source, author, licence and status.

The review screen opens on **Top 3**. It groups candidates by school and then by licence: **Free**,
**User** and **Needs permission**.

## Coverage report

`coverage.mjs` counts how many schools have:

- an approved photo, live in the app;
- a free-licence photo waiting for review;
- only website photos, which need the school's permission;
- only a crest or logo;
- nothing found, or haven't been searched yet.

It lists every school with nothing found, to follow up by hand, and every school that needs a
permission email. It reads the saved runs in `out/` and, with `SUPABASE_SERVICE_ROLE_KEY` set,
everything stored in Supabase.

## Photos from schools' own websites

Website photos and logos belong to the school.

1. The collector marks them `needs_permission`, and nothing publishes them on its own.
2. For each school that only has website photos, `permission-emails.mjs` drafts a short email to
   the school's press, ICT or registry address, taken from its site. It asks to use one campus photo
   in School Vault, with credit. The script sends nothing: read and edit each one, then send it
   yourself. `out/permission-requests/index.csv` lists them all.
3. When a school says yes, open the photo in the review screen and tap **Approve with permission**.
   Record who gave permission, the date and a reference (for example "Email of 14 Dec 2026"). The
   photo is then stored as `approved_with_permission`, and the permission shows in its credit.

Logos are collected for later and aren't shown in the app yet. The badge uses the school's initials
instead.

## Google Maps fallback (off by default)

Google's terms don't allow keeping copies of Google Maps photos, so nothing here downloads or
stores them. Instead, while a school has no approved photo, the app can show one live:

- The `places-photo` function finds the school on Google Maps and returns one of its photos, 1200
  px wide or more and landscape.
- The card shows "Google Maps" with the photographer's name. Its (i) sheet links to the
  photographer, the place on Google Maps and Google's page for reporting a photo.
- The app keeps the photo in memory only. Once an admin approves a photo for that school, Google
  isn't asked again.

**Cost:** every photo shown is one "Place Details Photos" request. Google gives 1,000 a month free,
then charges $7 per 1,000. Finding the place and its list of photos use Google's free "IDs only"
requests. The function counts every request in `places_photo_usage` and stops for the month at your
cap, so the cards go back to the badge.

To turn it on:

1. In Google Cloud, enable **Places API (New)**, create an API key and restrict it to that API.
2. In Supabase, open Edge Functions → **Deploy a new function**. Name it `places-photo`, paste
   `supabase/functions/places-photo/index.ts`, and turn **Verify JWT** off. The function checks the
   app's publishable key itself.
3. In Supabase → Edge Functions → **Secrets**, add:

   | Secret | Value |
   |---|---|
   | `GOOGLE_PLACES_API_KEY` | The key from step 1 |
   | `PLACES_PHOTOS_ENABLED` | `true` |
   | `PLACES_MONTHLY_BUDGET_USD` | What you'll spend a month beyond the free 1,000 photos. `0`, the default, stays within the free tier. |
   | `PLACES_MAX_PHOTO_LOADS` | Optional: a fixed number of photos a month instead |

4. On expo.dev, open your project → Environment variables and add
   `EXPO_PUBLIC_PLACES_PHOTO_FALLBACK` with the value `on` to the **preview** environment. The next
   update to main includes it.

To turn it off, set `PLACES_PHOTOS_ENABLED` to `false`.

## Photos the team picks

A photo the School Vault team chooses for a school can be bundled with the app instead: put the
file in `assets/images/schools/` (at least 1200 px wide) and add it to `TEAM_PHOTOS` in
`src/services/schoolPhotos.ts`. For that school it always wins over the starter set and Supabase,
works offline from the first launch, and shows even with Data saver on, since it costs no data.
Its credit says "The School Vault team". Federal University Lokoja's main gate is the first.

## What these scripts never do

- Take images from Google Images, Google Maps or Places, Instagram, Facebook, Bing or Pinterest:
  their terms don't allow it. Those hosts are blocked in `lib/common.mjs`.
- Read pages a school's `robots.txt` disallows.
- Publish a website photo without a recorded permission.
- Use a photo whose licence doesn't allow commercial use, or that has no licence.

## Hosting

The starter set loads from Wikimedia's servers. `publish.mjs` copies every approved photo into a
public `school-photos` bucket in your Supabase project, and points the app at it. Two reasons:

- Mapillary's image links expire.
- Wikimedia slows down busy apps.

The credit and licence stay with each photo.
