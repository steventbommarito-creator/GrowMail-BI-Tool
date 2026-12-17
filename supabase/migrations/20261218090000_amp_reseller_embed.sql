-- ============================================================================
-- AMP step 2: reseller embed keys, private API keys, order numbers, campaign
-- names, payment reports and rate limits.
-- ----------------------------------------------------------------------------
-- Only adds to the "amp" schema, so the version already live keeps working.
-- Run this BEFORE deploying the code that uses it.
-- ============================================================================
BEGIN;

-- Public. It only says which reseller an embedded builder belongs to.
ALTER TABLE amp.partners ADD COLUMN embed_key text NOT NULL UNIQUE
  DEFAULT 'pk_live_' || replace(gen_random_uuid()::text, '-', '');

-- Private keys are stored as a SHA-256 hash. The key itself is shown once.
CREATE TABLE amp.api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   text NOT NULL REFERENCES amp.partners(id),
  label        text NOT NULL,
  prefix       text NOT NULL,
  key_hash     text NOT NULL UNIQUE,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX api_keys_partner_idx ON amp.api_keys (partner_id);

ALTER TABLE amp.orders
  ADD COLUMN order_number  bigint GENERATED ALWAYS AS IDENTITY (START WITH 10001) UNIQUE,
  ADD COLUMN campaign_name text CHECK (char_length(campaign_name) <= 80),
  ADD COLUMN payment       jsonb;

CREATE TABLE amp.rate_limits (
  key          text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits         integer NOT NULL DEFAULT 1
);

-- True while the caller is within its limit.
CREATE FUNCTION amp.rate_ok(p_key text, p_seconds integer, p_max integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = amp, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO amp.rate_limits AS r (key) VALUES (p_key)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start < now() - make_interval(secs => p_seconds) THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_seconds) THEN now() ELSE r.window_start END
  RETURNING hits INTO n;
  IF random() < 0.01 THEN DELETE FROM amp.rate_limits WHERE window_start < now() - interval '1 day'; END IF;
  RETURN n <= p_max;
END $$;

-- Same as before, plus the campaign name. The default keeps older calls working.
DROP FUNCTION amp.place_order(uuid, text, jsonb, bigint, jsonb, jsonb, integer);
CREATE FUNCTION amp.place_order(
  p_quote uuid, p_hash text, p_portions jsonb, p_wholesale bigint, p_holds jsonb, p_routes jsonb, p_minutes integer,
  p_campaign text DEFAULT NULL
) RETURNS amp.orders LANGUAGE plpgsql SECURITY INVOKER SET search_path = amp, pg_temp AS $$
DECLARE
  q amp.quotes;
  o amp.orders;
  until_ts timestamptz := now() + make_interval(mins => p_minutes);
BEGIN
  SELECT * INTO q FROM amp.quotes WHERE id = p_quote;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF q.expires_at < now() THEN RAISE EXCEPTION 'quote_expired'; END IF;

  INSERT INTO amp.orders (partner_id, quote_id, portions, total_cents, wholesale_cents, handoff_hash, handoff_expires_at, campaign_name, history)
  VALUES (q.partner_id, q.id, p_portions, q.total_cents, p_wholesale, p_hash, until_ts, p_campaign,
          jsonb_build_array(jsonb_build_object('at', now(), 'to', 'handed_off')))
  ON CONFLICT (quote_id) DO UPDATE
    SET handoff_hash = excluded.handoff_hash, handoff_expires_at = excluded.handoff_expires_at,
        campaign_name = excluded.campaign_name, updated_at = now()
    WHERE orders.status = 'handed_off'
  RETURNING * INTO o;
  IF o.id IS NULL THEN RAISE EXCEPTION 'order_already_paid'; END IF;

  UPDATE amp.ldp_holds h SET status = 'expired'
    FROM jsonb_to_recordset(p_holds) AS x(geocode text, week_of date)
    WHERE h.geocode = x.geocode AND h.week_of = x.week_of AND h.status = 'held' AND h.expires_at < now();
  UPDATE amp.ldp_holds SET status = 'released' WHERE order_id = o.id AND status = 'held';
  INSERT INTO amp.ldp_holds (order_id, geocode, week_of, expires_at)
    SELECT o.id, x.geocode, x.week_of, until_ts FROM jsonb_to_recordset(p_holds) AS x(geocode text, week_of date);

  DELETE FROM amp.portion_routes WHERE order_id = o.id;
  INSERT INTO amp.portion_routes (order_id, portion, zipcrid)
    SELECT o.id, x.portion, x.zipcrid FROM jsonb_to_recordset(p_routes) AS x(portion text, zipcrid text);
  RETURN o;
END $$;

-- ─── access ─────────────────────────────────────────────────────────────────
-- Keys and rate limits are for the server only: no browser session can read them.
ALTER TABLE amp.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE amp.rate_limits ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA amp TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA amp TO service_role;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA amp TO service_role;
REVOKE ALL ON FUNCTION amp.place_order FROM PUBLIC;
REVOKE ALL ON FUNCTION amp.rate_ok FROM PUBLIC;
GRANT EXECUTE ON FUNCTION amp.place_order TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION amp.rate_ok TO service_role;

COMMIT;
