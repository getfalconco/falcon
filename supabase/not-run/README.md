# Not run

SQL that is ready and has not been run on the real database. It is not in `migrations`, so that nobody runs it by
accident with the others.

## close_old_tables.sql

- **What it does:** takes every right on the old app's tables, views, counters and functions in `public` from the two
  roles that the public key can act as: `anon` (signed out) and `authenticated` (every account). It also closes the
  counters `demo_usage_id_seq` and `demo_feedback_id_seq` of the new app, and makes new tables, counters and functions in
  `public` closed from the start: their own migration must grant what the app needs. Nothing is deleted or changed, and
  `postgres`, `service_role` and the jobs keep their rights.
- **When:** after all migrations of 29 December (`20261229200000` to `20261229230000`), and after the new version is live.
  The old site's Today page reads `feed_items` with the visitor's own sign-in and would stay empty.
- **Before:** it names every table. If an old table was dropped in the meantime, it stops with an error and changes
  nothing: take that name out of both files.
- **After:** sign in, save a workflow, open the Portfolio, send feedback. If something is refused, run
  `close_old_tables.rollback.sql`, which gives back exactly the rights of 29 December 2026.
- **Checked on 29 December 2026** on a local copy of the real database's rights, with the new migrations on top: nothing
  old can be read or changed any more, the new tables and functions work, and the rollback gives back every right.

Once it has run, move both files to `migrations` and `rollbacks` with the day in their names.
