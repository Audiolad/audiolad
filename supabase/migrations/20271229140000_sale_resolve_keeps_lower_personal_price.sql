-- Catalog teases a never-started personal countdown, but resolve ignored it
-- unless a start row already existed. The New Year campaign then became the
-- only eligible offer, so checkout charged 50% of the base price even when
-- the personal sale was lower. Keep the lowest valid price: an active
-- personal countdown that has not expired, including one that has not
-- started yet, wins over the campaign price.

BEGIN;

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
  v_start_found boolean;
  v_start_started timestamptz;
  v_start_expires timestamptz;
  v_start_snapshot integer;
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
    v_start_found := false;
    v_start_started := NULL;
    v_start_expires := NULL;
    v_start_snapshot := NULL;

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
    ELSIF v_promo.promotion_type = 'personal_countdown'
          AND v_promo.duration_seconds IS NOT NULL
          AND v_promo.duration_seconds > 0 THEN
      SELECT true, canonical.started_at, canonical.expires_at, canonical.sale_price_snapshot
      INTO v_start_found, v_start_started, v_start_expires, v_start_snapshot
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
      ) AS canonical;

      IF v_start_found IS TRUE THEN
        IF v_now >= v_start_started
           AND v_now < v_start_expires
           AND v_start_snapshot > 0
           AND v_start_snapshot < v_practice.price THEN
          v_expires := v_start_expires;
          v_effective := v_start_snapshot;
        END IF;
      ELSIF v_promo.sale_price > 0
            AND v_promo.sale_price < v_practice.price THEN
        -- Never started: same live sale the catalog card already shows.
        v_effective := v_promo.sale_price;
      END IF;
    END IF;

    IF v_effective IS NULL THEN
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

COMMIT;
