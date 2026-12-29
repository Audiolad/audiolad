-- Additive New Year sale campaign. Does not change practices.price.
-- Apply only after separate owner approval. Safe for production:
-- new table + helper functions, CREATE OR REPLACE of price resolve,
-- seed of one campaign, sync of calendar promotions for matching products.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.platform_sale_campaigns (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  discount_percent integer NOT NULL CHECK (discount_percent BETWEEN 1 AND 90),
  author_slugs text[] NOT NULL CHECK (cardinality(author_slugs) > 0),
  is_enabled boolean NOT NULL DEFAULT true,
  timezone text NOT NULL DEFAULT 'Europe/Moscow',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_sale_campaigns_window_check CHECK (end_at >= start_at)
);

COMMENT ON TABLE public.platform_sale_campaigns IS
  'Platform sale campaigns. Dates are stored as timestamptz; seed uses Europe/Moscow. Discount is applied server-side while the inclusive window is active.';

ALTER TABLE public.platform_sale_campaigns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_sale_campaigns FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.platform_sale_campaigns TO anon, authenticated;
GRANT ALL ON public.platform_sale_campaigns TO service_role;

CREATE POLICY platform_sale_campaigns_read
  ON public.platform_sale_campaigns
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE FUNCTION public.sale_campaign_discounted_price(
  p_base_price integer,
  p_discount_percent integer
)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw integer;
  v_price integer;
BEGIN
  IF p_base_price IS NULL
     OR p_discount_percent IS NULL
     OR p_discount_percent <= 0
     OR p_discount_percent >= 100
     OR p_base_price <= 0 THEN
    RETURN NULL;
  END IF;

  v_raw := round((p_base_price * (100 - p_discount_percent))::numeric / 100.0)::integer;
  v_price := GREATEST(v_raw, 49);

  IF v_price >= p_base_price THEN
    RETURN NULL;
  END IF;

  RETURN v_price;
END;
$$;

CREATE FUNCTION public.sale_campaign_is_active(
  p_campaign public.platform_sale_campaigns,
  p_now timestamptz
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_campaign.is_enabled
    AND p_now >= p_campaign.start_at
    AND p_now <= p_campaign.end_at;
$$;

CREATE FUNCTION public.ensure_sale_campaign_promotion(
  p_practice_id uuid,
  p_campaign public.platform_sale_campaigns,
  p_sale_price integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text := left('sale-campaign:' || p_campaign.slug, 80);
  v_token text := rpad(left('sc' || replace(p_campaign.slug || p_practice_id::text, '-', ''), 64), 16, '0');
  v_id uuid;
  v_ends timestamptz := p_campaign.end_at + interval '1 second';
BEGIN
  SELECT promo.id
  INTO v_id
  FROM public.practice_price_promotions AS promo
  WHERE promo.practice_id = p_practice_id
    AND promo.name = v_name
  ORDER BY promo.created_at ASC
  LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO public.practice_price_promotions (
      practice_id,
      name,
      promotion_type,
      sale_price,
      starts_at,
      ends_at,
      is_active,
      start_token
    )
    VALUES (
      p_practice_id,
      v_name,
      'calendar',
      p_sale_price,
      p_campaign.start_at,
      v_ends,
      p_campaign.is_enabled,
      v_token
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.practice_price_promotions
    SET sale_price = p_sale_price,
        starts_at = p_campaign.start_at,
        ends_at = v_ends,
        is_active = p_campaign.is_enabled,
        updated_at = now()
    WHERE id = v_id;
  END IF;

  RETURN v_id;
END;
$$;

CREATE FUNCTION public.sync_sale_campaign_promotions(p_slug text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_campaign public.platform_sale_campaigns%ROWTYPE;
  v_practice record;
  v_sale integer;
  v_count integer := 0;
BEGIN
  FOR v_campaign IN
    SELECT *
    FROM public.platform_sale_campaigns
    WHERE p_slug IS NULL OR slug = p_slug
  LOOP
    UPDATE public.practice_price_promotions AS promo
    SET is_active = false,
        updated_at = now()
    WHERE promo.name = left('sale-campaign:' || v_campaign.slug, 80)
      AND promo.practice_id NOT IN (
        SELECT p.id
        FROM public.practices AS p
        INNER JOIN public.authors AS a ON a.id = p.author_id
        WHERE a.slug = ANY (v_campaign.author_slugs)
          AND p.is_free IS NOT TRUE
          AND p.price IS NOT NULL
          AND p.price > 0
          AND coalesce(p.business_only, false) = false
      );

    FOR v_practice IN
      SELECT p.id, p.price
      FROM public.practices AS p
      INNER JOIN public.authors AS a ON a.id = p.author_id
      WHERE a.slug = ANY (v_campaign.author_slugs)
        AND p.is_free IS NOT TRUE
        AND p.price IS NOT NULL
        AND p.price > 0
        AND coalesce(p.business_only, false) = false
    LOOP
      v_sale := public.sale_campaign_discounted_price(
        v_practice.price,
        v_campaign.discount_percent
      );

      IF v_sale IS NULL THEN
        CONTINUE;
      END IF;

      PERFORM public.ensure_sale_campaign_promotion(
        v_practice.id,
        v_campaign,
        v_sale
      );
      v_count := v_count + 1;
    END LOOP;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE FUNCTION public.trg_sync_sale_campaign_promotions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.sync_sale_campaign_promotions(NEW.slug);
  RETURN NEW;
END;
$$;

CREATE TRIGGER platform_sale_campaigns_sync
AFTER INSERT OR UPDATE ON public.platform_sale_campaigns
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_sale_campaign_promotions();

CREATE FUNCTION public.trg_sync_practice_sale_campaign()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.sync_sale_campaign_promotions(NULL);
  RETURN NEW;
END;
$$;

CREATE TRIGGER practices_sale_campaign_sync
AFTER INSERT OR UPDATE OF price, is_free, author_id, status, business_only
ON public.practices
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_practice_sale_campaign();

INSERT INTO public.platform_sale_campaigns (
  slug,
  title,
  start_at,
  end_at,
  discount_percent,
  author_slugs,
  is_enabled,
  timezone
)
VALUES (
  'new-year-2026',
  'Новогодняя распродажа',
  '2026-12-29 00:00:00+03',
  '2026-12-31 23:59:59+03',
  50,
  ARRAY['sergey-petrov', 'zoya-petrova', 'sergey-and-zoya'],
  true,
  'Europe/Moscow'
)
ON CONFLICT (slug) DO UPDATE
SET title = EXCLUDED.title,
    start_at = EXCLUDED.start_at,
    end_at = EXCLUDED.end_at,
    discount_percent = EXCLUDED.discount_percent,
    author_slugs = EXCLUDED.author_slugs,
    is_enabled = EXCLUDED.is_enabled,
    timezone = EXCLUDED.timezone,
    updated_at = now();

-- Recreate resolve so checkout snapshots the campaign price even if a
-- product was published after the last sync. Lowest valid sale still wins.
CREATE OR REPLACE FUNCTION public.resolve_practice_effective_price(
  p_practice_id uuid,
  p_surface text,
  p_visitor_id text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_now timestamptz DEFAULT now()
)
RETURNS TABLE (
  is_free boolean,
  base_price integer,
  sale_price integer,
  final_price integer,
  promotion_id uuid,
  promotion_name text,
  promotion_type text,
  ends_at timestamptz,
  expires_at timestamptz,
  base_price_minor bigint,
  sale_price_minor bigint,
  final_price_minor bigint
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_practice public.practices%ROWTYPE;
  v_now timestamptz := coalesce(p_now, now());
  v_allow_personal boolean := coalesce(p_surface, 'product') IS DISTINCT FROM 'catalog';
  v_promo public.practice_price_promotions%ROWTYPE;
  v_expires timestamptz;
  v_effective integer;
  v_best public.practice_price_promotions%ROWTYPE;
  v_best_expires timestamptz;
  v_best_price integer;
  v_campaign public.platform_sale_campaigns%ROWTYPE;
  v_author_slug text;
  v_campaign_price integer;
  v_campaign_promo_id uuid;
BEGIN
  IF public.practice_is_business_only(p_practice_id) THEN
    RETURN;
  END IF;
  IF p_practice_id IS NULL THEN
    RETURN;
  END IF;

  IF p_user_id IS NOT NULL
     AND p_visitor_id IS NOT NULL
     AND btrim(p_visitor_id) <> '' THEN
    PERFORM public.bind_practice_price_promotion_starts(p_visitor_id, p_user_id);
  END IF;

  SELECT p.*
  INTO v_practice
  FROM public.practices AS p
  WHERE p.id = p_practice_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_practice.is_free IS TRUE
     OR v_practice.price IS NULL
     OR v_practice.price <= 0 THEN
    is_free := true;
    base_price := 0;
    sale_price := NULL;
    final_price := 0;
    promotion_id := NULL;
    promotion_name := NULL;
    promotion_type := NULL;
    ends_at := NULL;
    expires_at := NULL;
    base_price_minor := 0;
    sale_price_minor := NULL;
    final_price_minor := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  FOR v_promo IN
    SELECT *
    FROM public.practice_price_promotions AS promo
    WHERE promo.practice_id = p_practice_id
      AND promo.is_active IS TRUE
  LOOP
    v_expires := NULL;
    v_effective := NULL;

    IF v_promo.promotion_type = 'calendar'
       AND v_promo.starts_at IS NOT NULL
       AND v_promo.ends_at IS NOT NULL
       AND v_promo.ends_at > v_promo.starts_at
       AND v_now >= v_promo.starts_at
       AND v_now < v_promo.ends_at
       AND v_promo.sale_price > 0
       AND v_promo.sale_price < v_practice.price THEN
      v_expires := v_promo.ends_at;
      v_effective := v_promo.sale_price;
    ELSIF v_allow_personal
          AND v_promo.promotion_type = 'personal_countdown'
          AND v_promo.duration_seconds IS NOT NULL
          AND v_promo.duration_seconds > 0 THEN
      SELECT canonical.expires_at, canonical.sale_price_snapshot
      INTO v_expires, v_effective
      FROM (
        SELECT s.started_at, s.expires_at, s.sale_price_snapshot
        FROM public.practice_price_promotion_starts AS s
        WHERE s.promotion_id = v_promo.id
          AND (
            (
              p_visitor_id IS NOT NULL
              AND btrim(p_visitor_id) <> ''
              AND s.visitor_id = lower(btrim(p_visitor_id))
            )
            OR (
              p_user_id IS NOT NULL
              AND s.user_id = p_user_id
            )
          )
        ORDER BY s.started_at ASC, s.id ASC
        LIMIT 1
      ) AS canonical
      WHERE v_now >= canonical.started_at
        AND v_now < canonical.expires_at
        AND canonical.sale_price_snapshot > 0
        AND canonical.sale_price_snapshot < v_practice.price;
    END IF;

    IF v_expires IS NULL OR v_effective IS NULL THEN
      CONTINUE;
    END IF;

    IF v_best.id IS NULL OR v_effective < v_best_price THEN
      v_best := v_promo;
      v_best_expires := v_expires;
      v_best_price := v_effective;
    END IF;
  END LOOP;

  SELECT a.slug
  INTO v_author_slug
  FROM public.authors AS a
  WHERE a.id = v_practice.author_id;

  SELECT *
  INTO v_campaign
  FROM public.platform_sale_campaigns AS campaign
  WHERE campaign.is_enabled IS TRUE
    AND v_now >= campaign.start_at
    AND v_now <= campaign.end_at
    AND v_author_slug = ANY (campaign.author_slugs)
  ORDER BY campaign.start_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_campaign_price := public.sale_campaign_discounted_price(
      v_practice.price,
      v_campaign.discount_percent
    );

    IF v_campaign_price IS NOT NULL
       AND (v_best.id IS NULL OR v_campaign_price < v_best_price) THEN
      v_campaign_promo_id := public.ensure_sale_campaign_promotion(
        v_practice.id,
        v_campaign,
        v_campaign_price
      );
      SELECT *
      INTO v_best
      FROM public.practice_price_promotions
      WHERE id = v_campaign_promo_id;
      v_best_price := v_campaign_price;
      v_best_expires := v_campaign.end_at;
    END IF;
  END IF;

  is_free := false;
  base_price := v_practice.price;
  base_price_minor := v_practice.price::bigint * 100;

  IF v_best.id IS NULL THEN
    sale_price := NULL;
    final_price := v_practice.price;
    promotion_id := NULL;
    promotion_name := NULL;
    promotion_type := NULL;
    ends_at := NULL;
    expires_at := NULL;
    sale_price_minor := NULL;
    final_price_minor := base_price_minor;
  ELSE
    sale_price := v_best_price;
    final_price := v_best_price;
    promotion_id := v_best.id;
    promotion_name := v_best.name;
    promotion_type := v_best.promotion_type;
    ends_at := v_best.ends_at;
    expires_at := v_best_expires;
    sale_price_minor := v_best_price::bigint * 100;
    final_price_minor := sale_price_minor;
  END IF;

  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.sale_campaign_discounted_price(integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sale_campaign_is_active(public.platform_sale_campaigns, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_sale_campaign_promotion(uuid, public.platform_sale_campaigns, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_sale_campaign_promotions(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sale_campaign_discounted_price(integer, integer) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_practice_effective_price(uuid, text, text, uuid, timestamptz) TO anon, authenticated, service_role;

COMMIT;
