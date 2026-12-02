# Preview-only schema bootstrap

`20261127000000_freecvresume_legacy_schema_baseline.sql` creates the legacy application tables and private PDF bucket for an empty isolated Preview database. It is intentionally outside `supabase/migrations/` so production migration tooling never applies it.

Run this bootstrap only when creating a fresh, isolated Preview database that lacks these legacy objects. Never run it against Production or any database containing customer data. Existing Preview projects that already applied this baseline need no reapplication.

After bootstrap, apply the canonical migrations from `supabase/migrations/` in order. Preview's existing migration ledger may need reconciliation before using Supabase CLI; do not use `db push` until local and remote migration histories match.
