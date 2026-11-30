# Legacy migration source

The SQL in this directory was tracked under migration versions that were not present in the connected database migration history. It is retained for audit purposes and must not be applied by Supabase CLI.

The canonical files in ../migrations/ are restored from the exact statements recorded in the connected project's supabase_migrations.schema_migrations table. The private PDF bucket configuration that was appended to the legacy secure storage file is now recorded separately as secure_paid_note_bucket_configuration.
