# School photos

These scripts find one photo of each school's main gate, main building or landmark. It shows behind
the school card in School Hub and the welcome card on Home. An admin reviews every photo in the app
(Settings → **Review school photos**), and students see nothing until it's approved.

Without an approved photo, or with Data saver on, the cards show the school's badge: its initials
and a drawing of a gate.

## Setup, once

1. Run `supabase/migrations/20261214120000_school_photos.sql` in the Supabase SQL Editor. It adds:
   - the `school_photos` and `school_photo_candidates` tables and the `app_admins` list;
   - a starter set of 14 checked, freely licensed photos.
2. Make yourself an admin in the SQL Editor:

   ```sql
   insert into public.app_admins (user_id, note)
   select id, 'owner' from auth.users where email = 'you@example.com';
   ```

3. Optional keys go in **GitHub secrets**, or in your shell for a run on a computer. Never put them
   in the app or in a file in this repository.

   | Key | What for | Where to get it |
   |---|---|---|
   | `SUPABASE_SERVICE_ROLE_KEY` | Storing candidates (`--upload`), reading students' suggestions, `publish.mjs` | Supabase → Project Settings → API keys (the secret key) |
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

Tick **upload** to store the candidates in Supabase for the review screen. The run keeps its
results for 7 days as an artifact: the candidates file and any permission-request emails. This
repository is public, so anyone signed in to GitHub can download that artifact. It only holds public
photo links, credits and the schools' public contact addresses.

## Running it on a computer

Node 22 or later; nothing to install.

```sh
node scripts/school-images/collect.mjs --schools ADUN,UI                  # writes out/candidates-<date>.json
node scripts/school-images/collect.mjs --category university --limit 25 --offset 0 --upload
node scripts/school-images/permission-emails.mjs --from "Your name"        # writes out/permission-requests/
node scripts/school-images/publish.mjs                                     # copies approved photos to your bucket
node scripts/school-images/publish.mjs --export                            # also rewrites src/data/school-photos.json
```

`--sources wikimedia,openverse` limits a run to some sources. `out/` is never committed.

## Where candidates come from

They're collected in this order of preference, and every candidate keeps its source, author,
licence and link.

| Source | What it looks for | Licence | Shown after |
|---|---|---|---|
| `wikimedia` | The school's Wikidata main image (P18), its Commons category and the gate, entrance, building and library categories under it | CC0, CC BY, CC BY-SA, public domain | An admin approves it |
| `openverse` | Creative Commons search (Flickr and other sites) by school name and town | CC0, CC BY, CC BY-SA only (they allow commercial use) | An admin approves it |
| `flickr` | Flickr search by school name and town | Flickr's CC0, public domain, CC BY and CC BY-SA licences only | An admin approves it |
| `mapillary` | Street-level photos near the school's pin | CC BY-SA 4.0 | An admin approves it |
| `official` | The school's own site: the homepage banner, `og:image`, and its About, Campus, Gallery, Tour, History and Contact pages. Also its crest or logo. | Usually copyrighted, so always `needs_permission` | An admin records who gave permission and when |
| `user` | "Suggest a photo of your campus" in the app | CC BY 4.0 (students agree when they send) | An admin approves it |

Each candidate gets a score:

- **Subject:** main gate first, then entrance arch, senate or main building, library or clock tower,
  then campus views.
- **Shape and size:** landscape photos, 1200 px wide or more, score higher.
- **Marked down:** people-focused, blurry, watermarked and poster shots.

The review screen groups candidates by school and then by licence: **Free**, **User** and
**Needs permission**.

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
