# Backups and restore drills

What a Fantasmai environment needs back after losing its database, and how to check a restore before relying on it.

## What holds the data

| Part | Where (staging) | Backed up by |
| --- | --- | --- |
| App database: accounts, credits, jobs, files' rows, stories, sync rows, keys | Postgres at `DATABASE_URL` (Fly Managed Postgres) | The provider's backups, plus logical dumps (below) |
| Stored files: uploads, results, renders, synced files | The bucket (`S3_*`, or Fly's `BUCKET_NAME`/`AWS_*`) | **Nothing yet.** The database backups don't include it |
| Sign-ins | Supabase Auth (its own Postgres) | Supabase's backups. `users.external_id` names the Supabase user, so the two must come from the same time |
| Settings and secrets | Fly secrets, `deploy/fly/*.toml` | The secrets only in the team's password manager |

Check what the database provider keeps (daily snapshots or point-in-time recovery, and for how long) in its dashboard or
CLI (`fly mpg --help`) before relying on it. A provider restore usually makes a new cluster: point `DATABASE_URL` at it.

## Taking a logical dump

From a machine that can reach the database (Postgres 15+ client tools; the local Supabase container has them):

```bash
pg_dump --format=custom --file=fantasmai-$(date +%Y%m%d).dump "$DATABASE_URL"
```

The dump holds personal data (emails, prompts): keep it encrypted and delete it when the drill is over.

## Restoring

Never restore over the live database. Make an empty one, restore into it, check it, and only then point an API at it:

```bash
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$RESTORED_URL" fantasmai-20261215.dump
```

```bash
pnpm --filter @fantasmai/api restore-check "$RESTORED_URL" --source "$DATABASE_URL" --files 500
```

`restore-check` only reads. It prints the schema version (an older backup is fine: the API applies newer migrations when it
starts), every table's rows and whether row-level security is on, compares row counts with `--source` (only meaningful
while the source hasn't changed since the dump), and with `--files [N]` checks that N of the files the rows name are in
storage (the bucket in the `S3_*` settings, else `DATA_DIR/files`; every file without N). It exits 1 on any problem.

### Don't start a full API on a drill copy

An API process runs the job runner and the file sweep. Against a copy of live data it would resume queued jobs (paying
providers and sending push notifications to real phones) and could remove files the live database still uses: a write
noted in the copy may have been saved in the live database after the dump. Read a drill copy with `restore-check`. If a
running API is needed, give it no provider keys (`MOCK_PROVIDERS=0`), no push, `CLEANUP_SWEEP_SEC=0` and a copy of the
bucket, not the bucket itself.

After a real loss, the restored database becomes the live one and the API is started on it as usual.

### Files after a restore

A database restored from before a deletion names files the cleanup sweep has already removed (`CLEANUP_DELETE_DELAY_SEC`
after the delete). `restore-check --files` lists them. Until the bucket has its own backup (versioning, replication or a
periodic copy, which needs an approved infrastructure cost), such files are gone. Files written after the backup stay in
the bucket unnamed; the sweep doesn't remove them, because the restored database has no record of them.

## Drill log

| Date | Where | Data | Dump | Restore | Check |
| --- | --- | --- | --- | --- | --- |
| 2026-12-15 | Local Supabase Postgres, scratch databases | Seeded through the app: 3 users, 5 files, a finished image job, a story, 3 synced files (68 KB dump) | 0.12 s | 0.15 s | Schema 23 of 23, all 24 tables equal to the source with row-level security on, 8 of 8 files present. The restored API served the account, its files and story. With one file moved away the check listed it and exited 1. |

Still to do: a drill on staging, which needs a scratch database next to it and the time it takes at real size. Then
agree how much data may be lost (the backup interval) and how long a restore may take, and decide on bucket backups.
