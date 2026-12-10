# Backing up campus social

Supabase backs up projects on paid plans every day, but **the free plan has no automatic
backups**. Supabase's advice for free projects is to export the database regularly with the
Supabase CLI and keep the copies somewhere else. This guide covers the three parts:

| Part | Where it is | How it's kept safe |
| --- | --- | --- |
| **Structure**: tables, policies, triggers, Storage rules | `supabase/migrations/` in this repository | Git and GitHub, with every change |
| **Data**: accounts, profiles, posts, comments, messages, links, notifications | The Supabase database | A weekly encrypted dump (GitHub Action), or the helper script |
| **Files**: avatars and small files; feed photos | Supabase Storage (`campus-files`); Cloudinary | Downloaded by hand now and then (see below) |

**This repository is public.** Never commit a backup, a `.env` file or a connection string to it.
Database dumps hold students' email addresses and password hashes. The `backups/` folder is
git-ignored for that reason, and the GitHub Action only keeps encrypted copies.

---

## 1. Keep the structure in GitHub

The SQL in `supabase/migrations/` can rebuild the whole structure in a new project. Keep it that
way:

- Make every change (a new table, column, policy or trigger) as a **new file** in
  `supabase/migrations/`, named with the date and time and what it does, for example
  `20270115090000_add_polls.sql`. Commit it, then run it in the Supabase **SQL Editor**.
- Don't change tables or policies only in the dashboard: those changes aren't saved anywhere
  else. If one slips through, write the same change into a new migration file.
- Never edit a migration file that has already been run. Add a new one instead.

## 2. Back up the data every week (GitHub Action)

`.github/workflows/supabase-backup.yml` runs every Sunday at 03:23 UTC, and whenever you start it
yourself. Each run:

1. dumps roles, schema and data with the Supabase CLI, the way Supabase's own backup guide does;
2. encrypts them into one file with your passphrase (GnuPG, AES-256);
3. keeps that file on the run's page for **30 days** (an Actions artifact);
4. checks that the backup restores into a throwaway database. If it doesn't, the run turns red,
   and the encrypted file is still kept.

It needs no computer: everything below can be done in a phone's browser.

### Turn it on (once)

1. **Get the connection string.** In the Supabase dashboard, open **Connect** at the top of your
   project and copy the **Session pooler** connection string. It looks like
   `postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-eu-west-2.pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with your database password. If you've forgotten it, reset it under
   **Project Settings → Database**. (GitHub's runners only use IPv4, which is why it must be the
   Session pooler string and not the direct `db.<ref>.supabase.co` one.)
2. **Choose a passphrase** of at least 16 characters, for example five random words. Save it in a
   password manager. Without it, the backups can't be opened, by you or anyone else.
3. On GitHub, open **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `SUPABASE_DB_URL`: the connection string with your password in it
   - `BACKUP_PASSPHRASE`: the passphrase
4. Open **Actions → Supabase backup → Run workflow** to make the first backup now. It takes a few
   minutes. Without the two secrets, the workflow does nothing and says so.

### Download a backup

1. Open **Actions → Supabase backup** and select a run.
2. Under **Artifacts**, download `examvault-db-<date-time>`. GitHub delivers it as a `.zip` that
   holds `examvault-db-<date-time>.tar.gz.gpg`.
3. Keep that `.gpg` file somewhere other than GitHub, such as a Google Drive or OneDrive folder or
   a USB drive. It's encrypted, so it's safe there. Keep the passphrase somewhere else.

Artifacts are deleted after 30 days, so download one at least once a month.

### Open a backup

On a computer with GnuPG installed (`gpg`: included in Git for Windows' Git Bash, `brew install
gnupg` on macOS, already on most Linux):

```sh
gpg --decrypt examvault-db-20270103-032301Z.tar.gz.gpg | tar -xzf -
```

It asks for the passphrase and creates a folder with `roles.sql`, `schema.sql` and `data.sql`.

## 3. Or back up from your own computer

`scripts/backup-supabase.sh` makes the same three files on your computer. It needs the
[Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and
Docker Desktop (running), and works on macOS, Linux, and Windows in WSL.

```sh
scripts/backup-supabase.sh
```

It asks for the Session pooler connection string (section 2, step 1) and a passphrase, without
showing either as you type. With a passphrase (and `gpg` installed) you get one encrypted
`backups/examvault-db-<date-time>.tar.gz.gpg` file; with none, plain SQL files in
`backups/examvault-db-<date-time>/`. The `backups/` folder is git-ignored.

## 4. Back up the files

Database dumps don't include files, only their details.

- **Avatars and small files (Supabase Storage).** For a few files, open **Storage →
  campus-files** in the dashboard and download them. For all of them, use the Supabase CLI
  (after `supabase login`):

  ```sh
  supabase storage cp -r ss:///campus-files ./campus-files-backup --remote=YOUR-PROJECT-REF --experimental
  ```

- **Feed photos (Cloudinary).** The database keeps only each photo's link. Cloudinary keeps the
  photos themselves. To keep your own copies, select the `campus_social` folder in the Cloudinary
  **Media Library** and download it.

## 5. Restore

To restore into a **new** Supabase project, for example after the old one was deleted:

1. Create the project (see [social-setup.md](social-setup.md), step 1). Copy its Session pooler
   connection string, with the password, as in section 2.
2. Decrypt the backup (section 2, "Open a backup") and, in that folder, run (with
   [psql](https://www.postgresql.org/download/) installed):

   ```sh
   psql \
     --single-transaction \
     --variable ON_ERROR_STOP=1 \
     --file roles.sql \
     --file schema.sql \
     --command 'SET session_replication_role = replica' \
     --file data.sql \
     --dbname 'postgresql://postgres.NEWREF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres'
   ```

   It either restores everything or nothing. If it stops with a `supabase_admin` or
   `cli_login_postgres` error, see Supabase's [troubleshooting notes](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore#troubleshooting-notes).
3. In the new project's **SQL Editor**, run every file in `supabase/migrations/` again, oldest
   first. They're safe to rerun, and they put back what a dump leaves out: the Storage policies,
   the `campus-files` bucket settings and the Realtime publication.
4. Copy files back: `supabase storage cp -r ./campus-files-backup ss:///campus-files --remote=NEWREF --experimental`.
5. Redo the Auth settings, which aren't in the database: custom SMTP, the email templates and the
   Site URL ([social-setup.md](social-setup.md), step 3).
6. Point the app at the new project: change the built-in URL and publishable key in
   `src/services/social/config.ts`, or set them in the EAS preview environment
   ([social-setup.md](social-setup.md), step 4a), then publish an update. Students sign in with
   the same email and password as before.

Supabase's full guide: [Backup and restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).

## Checklist

- [ ] Every schema change is a new file in `supabase/migrations/`, committed.
- [ ] `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE` secrets are set, and the last **Supabase backup**
      run is green.
- [ ] A backup is downloaded to somewhere other than GitHub at least once a month.
- [ ] The passphrase is in a password manager, apart from the backups.
- [ ] Once a term, restore a backup into a spare free project to be sure it works, then delete
      that project.
- [ ] If the database password changes, update the `SUPABASE_DB_URL` secret.
