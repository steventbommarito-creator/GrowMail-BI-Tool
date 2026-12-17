-- ============================================================================
-- AMP step 3: after the new code is live and AMP_SUPABASE_SECRET_KEY is set,
-- stop browser sessions from reading or changing the amp schema directly.
-- ----------------------------------------------------------------------------
-- DO NOT run this first: without the secret key, /amp stops working.
-- To undo: run the "access" section of 20261217120000_amp_order_builder.sql.
-- ============================================================================
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA amp FROM authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA amp FROM authenticated;
REVOKE USAGE ON SCHEMA amp FROM authenticated;
COMMIT;
