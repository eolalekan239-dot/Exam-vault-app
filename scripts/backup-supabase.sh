#!/usr/bin/env bash
# Backs up the SchoolVault campus social database from your own computer: roles, schema and data
# as three SQL files, made with the Supabase CLI the way Supabase's backup guide does it.
# See docs/backups.md.
#
#   scripts/backup-supabase.sh               asks for the connection string and a passphrase
#   scripts/backup-supabase.sh my-folder     saves the backup there instead of backups/
#
# Needs the Supabase CLI and Docker (the CLI runs pg_dump in a container), and gpg to encrypt.
# Neither the connection string nor the passphrase is shown as you type, and both can be given
# as SUPABASE_DB_URL and BACKUP_PASSPHRASE instead. With a passphrase, the three files are packed
# into one encrypted .tar.gz.gpg file and the plain copies are deleted. Without one, they stay as
# plain SQL, which holds students' emails and password hashes: keep them private.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
stamp="$(date -u +%Y%m%d-%H%M%SZ)"
out="${1:-$root/backups/examvault-db-$stamp}"

fail() {
  echo "error: $*" >&2
  exit 1
}

command -v supabase > /dev/null 2>&1 ||
  fail "the Supabase CLI isn't installed: https://supabase.com/docs/guides/local-development/cli/getting-started"
command -v docker > /dev/null 2>&1 || fail "Docker isn't installed. The Supabase CLI runs pg_dump in Docker."
docker info > /dev/null 2>&1 || fail "Docker isn't running. Start Docker Desktop and try again."

# The connection string holds the database password, so it is read without echoing it and is
# never passed on the command line of this script.
if [ -z "${SUPABASE_DB_URL:-}" ] && [ -t 0 ]; then
  printf 'Paste the Session pooler connection string, with your database password in it: ' >&2
  IFS= read -rs SUPABASE_DB_URL
  echo >&2
fi
case "${SUPABASE_DB_URL:-}" in
  postgres://* | postgresql://*) ;;
  *) fail "set SUPABASE_DB_URL to the connection string from Supabase (Connect, Session pooler)." ;;
esac
case "$SUPABASE_DB_URL" in
  *'[YOUR-PASSWORD]'* | *'[YOUR-DATABASE-PASSWORD]'*) fail "replace [YOUR-PASSWORD] in the connection string with your database password." ;;
esac

if [ -z "${BACKUP_PASSPHRASE:-}" ] && [ -t 0 ]; then
  printf 'Passphrase to encrypt the backup (16 characters or more; leave empty for plain files): ' >&2
  IFS= read -rs BACKUP_PASSPHRASE
  echo >&2
  if [ -n "$BACKUP_PASSPHRASE" ]; then
    printf 'Type the passphrase again: ' >&2
    IFS= read -rs again
    echo >&2
    [ "$again" = "$BACKUP_PASSPHRASE" ] || fail "the two passphrases don't match."
  fi
fi
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  command -v gpg > /dev/null 2>&1 || fail "gpg isn't installed, so the backup can't be encrypted. Install GnuPG first."
  [ "${#BACKUP_PASSPHRASE}" -ge 16 ] || fail "the passphrase is too short: use at least 16 characters, for example five random words."
fi

# Supabase CLI v3 takes --remote=<url>; older versions take --db-url <url>.
if supabase db dump --help 2> /dev/null | grep -q -- '--remote'; then
  target=(--remote="$SUPABASE_DB_URL")
else
  target=(--db-url "$SUPABASE_DB_URL")
fi

umask 077
mkdir -p "$out"
echo "Backing up to $out" >&2
supabase db dump "${target[@]}" -f "$out/roles.sql" --role-only
supabase db dump "${target[@]}" -f "$out/schema.sql"
supabase db dump "${target[@]}" -f "$out/data.sql" --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
[ -s "$out/schema.sql" ] || fail "schema.sql is empty, so the backup didn't work."
[ -s "$out/data.sql" ] || fail "data.sql is empty, so the backup didn't work."

cat > "$out/RESTORE.txt" << 'EOF'
Restore into a new Supabase project (see docs/backups.md for every step):

  psql --single-transaction --variable ON_ERROR_STOP=1 \
    --file roles.sql --file schema.sql \
    --command 'SET session_replication_role = replica' \
    --file data.sql --dbname "$NEW_SUPABASE_DB_URL"

Then run supabase/migrations/*.sql again in the new project's SQL Editor, to restore the
Storage policies, the Realtime publication and the campus-files bucket settings.
EOF

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  parent="$(dirname "$out")"
  name="$(basename "$out")"
  tar -C "$parent" -czf - "$name" |
    gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 \
      --output "$out.tar.gz.gpg" 3< <(printf '%s\n' "$BACKUP_PASSPHRASE")
  rm -rf "$out"
  echo "Encrypted backup: $out.tar.gz.gpg" >&2
  echo "Decrypt it with: gpg --decrypt '$name.tar.gz.gpg' | tar -xzf -" >&2
else
  echo "Backup saved in $out" >&2
  echo "warning: these files are not encrypted and hold students' emails and password hashes." >&2
  echo "Give a passphrase next time to encrypt them, and never commit them." >&2
fi
