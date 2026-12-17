-- ============================================================================
-- AMP: direct mail order builder prototype (tools.growmail.com/amp)
-- ----------------------------------------------------------------------------
-- Everything lives in its own "amp" schema. Nothing in "public" is touched.
-- To undo: DROP SCHEMA amp CASCADE;
--
-- After running this, add "amp" to the exposed schemas in Supabase:
-- Project Settings > Data API > Exposed schemas.
--
-- Access: signed-in @growmail.com users only. anon gets nothing.
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS amp;

CREATE TABLE amp.platform_config (
  id          integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version     integer NOT NULL DEFAULT 1,
  config      jsonb   NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE amp.partners (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  name        text NOT NULL,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  version     integer NOT NULL DEFAULT 1,
  config      jsonb NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- LDP is always platform-made with its floor on.
  CONSTRAINT ldp_locked CHECK (
    config #>> '{products,LDP,fulfillment}' IS NOT DISTINCT FROM 'platform'
    AND config #>> '{products,LDP,enforce_floor}' IS NOT DISTINCT FROM 'true'),
  -- Anything the platform makes keeps its floor on.
  CONSTRAINT eddm_floor_locked CHECK (
    config #>> '{products,EDDM,fulfillment}' IS DISTINCT FROM 'platform'
    OR config #>> '{products,EDDM,enforce_floor}' IS NOT DISTINCT FROM 'true'),
  CONSTRAINT saturation_floor_locked CHECK (
    config #>> '{products,SATURATION,fulfillment}' IS DISTINCT FROM 'platform'
    OR config #>> '{products,SATURATION,enforce_floor}' IS NOT DISTINCT FROM 'true')
);

-- Quotes are never updated. A change makes a new one.
CREATE TABLE amp.quotes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id  text NOT NULL REFERENCES amp.partners(id),
  snapshot    jsonb NOT NULL,
  total_cents bigint NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quotes_partner_idx ON amp.quotes (partner_id, created_at DESC);

CREATE TABLE amp.orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id         text NOT NULL REFERENCES amp.partners(id),
  quote_id           uuid NOT NULL UNIQUE REFERENCES amp.quotes(id),
  status             text NOT NULL DEFAULT 'handed_off' CHECK (status IN
                       ('handed_off','customer_paid','in_fulfillment','completed','expired','cancelled','action_required')),
  portions           jsonb NOT NULL,
  total_cents        bigint NOT NULL,
  wholesale_cents    bigint NOT NULL,
  handoff_hash       text NOT NULL UNIQUE,
  handoff_expires_at timestamptz NOT NULL,
  history            jsonb NOT NULL DEFAULT '[]',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_created_idx ON amp.orders (created_at DESC);

-- No route may appear in two portions of one order.
CREATE TABLE amp.portion_routes (
  order_id uuid NOT NULL REFERENCES amp.orders(id) ON DELETE CASCADE,
  portion  text NOT NULL,
  zipcrid  text NOT NULL CHECK (zipcrid ~ '^[0-9]{5}[A-Z][0-9]{3}$'),
  PRIMARY KEY (order_id, zipcrid)
);

CREATE TABLE amp.ldp_holds (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   uuid NOT NULL REFERENCES amp.orders(id) ON DELETE CASCADE,
  geocode    text NOT NULL,
  week_of    date NOT NULL,
  status     text NOT NULL DEFAULT 'held' CHECK (status IN ('held','booked','expired','released')),
  expires_at timestamptz,            -- null once the customer has paid
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One active hold or booking per ATZ and week, across every partner.
CREATE UNIQUE INDEX ldp_holds_active_idx ON amp.ldp_holds (geocode, week_of) WHERE status IN ('held','booked');
CREATE INDEX ldp_holds_order_idx ON amp.ldp_holds (order_id);

CREATE TABLE amp.audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor      text,
  action     text NOT NULL,
  target     text,
  before     jsonb,
  after      jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Creates (or re-opens) the order for a quote and places its LDP holds in one
-- transaction. If another order holds any ATZ/week, the unique index raises
-- 23505 and nothing is saved.
CREATE FUNCTION amp.place_order(
  p_quote uuid, p_hash text, p_portions jsonb, p_wholesale bigint, p_holds jsonb, p_routes jsonb, p_minutes integer
) RETURNS amp.orders LANGUAGE plpgsql SECURITY INVOKER SET search_path = amp, pg_temp AS $$
DECLARE
  q amp.quotes;
  o amp.orders;
  until_ts timestamptz := now() + make_interval(mins => p_minutes);
BEGIN
  SELECT * INTO q FROM amp.quotes WHERE id = p_quote;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF q.expires_at < now() THEN RAISE EXCEPTION 'quote_expired'; END IF;

  INSERT INTO amp.orders (partner_id, quote_id, portions, total_cents, wholesale_cents, handoff_hash, handoff_expires_at, history)
  VALUES (q.partner_id, q.id, p_portions, q.total_cents, p_wholesale, p_hash, until_ts,
          jsonb_build_array(jsonb_build_object('at', now(), 'to', 'handed_off')))
  ON CONFLICT (quote_id) DO UPDATE
    SET handoff_hash = excluded.handoff_hash, handoff_expires_at = excluded.handoff_expires_at, updated_at = now()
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
REVOKE ALL ON SCHEMA amp FROM PUBLIC;
GRANT USAGE ON SCHEMA amp TO authenticated;
GRANT SELECT, INSERT, UPDATE ON amp.platform_config, amp.partners, amp.orders, amp.ldp_holds TO authenticated;
GRANT SELECT, INSERT ON amp.quotes, amp.audit_log TO authenticated;   -- append-only
GRANT SELECT, INSERT, DELETE ON amp.portion_routes TO authenticated;
REVOKE ALL ON FUNCTION amp.place_order FROM PUBLIC;
GRANT EXECUTE ON FUNCTION amp.place_order TO authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_config','partners','quotes','orders','portion_routes','ldp_holds','audit_log'] LOOP
    EXECUTE format('ALTER TABLE amp.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY growmail_staff ON amp.%I FOR ALL TO authenticated
      USING (auth.jwt() ->> 'email' LIKE '%%@growmail.com')
      WITH CHECK (auth.jwt() ->> 'email' LIKE '%%@growmail.com')$p$, t);
  END LOOP;
END $$;
