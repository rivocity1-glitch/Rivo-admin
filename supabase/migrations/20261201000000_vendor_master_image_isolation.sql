-- Enforce vendor/master image separation in the live shared catalogue contract.
-- Vendor listings may store vendor-owned image URLs only. Customer and Admin
-- sessions can read approved master-image metadata; vendor sessions cannot.

CREATE OR REPLACE FUNCTION public.rivo_strip_shared_master_image_urls(
  p_image_value text,
  p_shared_urls text[]
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_json jsonb;
  v_images text[];
  v_image text;
BEGIN
  IF p_image_value IS NULL OR btrim(p_image_value) = '' THEN
    RETURN NULL;
  END IF;

  IF left(btrim(p_image_value), 1) = '[' THEN
    BEGIN
      v_json := p_image_value::jsonb;
    EXCEPTION WHEN OTHERS THEN
      -- Unknown legacy format: preserve rather than destroy vendor data.
      RETURN p_image_value;
    END;

    IF jsonb_typeof(v_json) <> 'array' THEN
      RETURN CASE WHEN p_image_value = ANY(coalesce(p_shared_urls, ARRAY[]::text[])) THEN NULL ELSE p_image_value END;
    END IF;

    SELECT coalesce(array_agg(image_url ORDER BY ordinal), ARRAY[]::text[])
      INTO v_images
    FROM (
      SELECT value AS image_url, ordinality AS ordinal
      FROM jsonb_array_elements_text(v_json) WITH ORDINALITY AS item(value, ordinality)
    ) AS parsed
    WHERE value <> ALL(coalesce(p_shared_urls, ARRAY[]::text[]));

    IF cardinality(v_images) = 0 THEN
      RETURN NULL;
    ELSIF cardinality(v_images) = 1 THEN
      RETURN v_images[1];
    END IF;
    RETURN to_jsonb(v_images)::text;
  END IF;

  IF p_image_value = ANY(coalesce(p_shared_urls, ARRAY[]::text[])) THEN
    RETURN NULL;
  END IF;
  RETURN p_image_value;
END;
$$;

-- Remove only exact copies of master image URLs from vendor listing rows.
-- Any other vendor-owned URL in a gallery is retained.
WITH shared_urls AS (
  SELECT array_agg(DISTINCT image_url) AS urls
  FROM (
    SELECT nullif(btrim(image_url), '') AS image_url
    FROM public.universal_products
    UNION
    SELECT nullif(btrim(image_url), '')
    FROM public.universal_product_images
  ) AS all_master_urls
  WHERE image_url IS NOT NULL
)
UPDATE public.products AS listing
SET image_url = public.rivo_strip_shared_master_image_urls(
  listing.image_url,
  coalesce(shared_urls.urls, ARRAY[]::text[])
),
updated_at = now()
FROM shared_urls
WHERE listing.image_url IS NOT NULL
  AND public.rivo_strip_shared_master_image_urls(
    listing.image_url,
    coalesce(shared_urls.urls, ARRAY[]::text[])
  ) IS DISTINCT FROM listing.image_url;

-- Remove legacy vendor-uploaded URLs that an older import RPC may have
-- placed into the master candidate field. Keep unrelated Admin/wholesaler
-- candidate URLs intact.
UPDATE public.universal_products AS master
SET candidate_image_url = NULL,
    updated_at = now()
WHERE nullif(trim(master.candidate_image_url), '') IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM public.products AS listing
    WHERE listing.universal_product_id = master.id
      AND position(master.candidate_image_url IN coalesce(listing.image_url, '')) > 0
  );

-- Vendors must not be able to query the master image URL table. Customer
-- sessions and Admin sessions retain read access for storefront rendering
-- and catalogue management respectively.
DROP POLICY IF EXISTS "Public can view shared product images"
  ON public.universal_product_images;
DROP POLICY IF EXISTS "Customers and admins can view shared product images"
  ON public.universal_product_images;
CREATE POLICY "Customers and admins can view shared product images"
ON public.universal_product_images
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.customers c
    WHERE c.auth_user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1
    FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid()
  )
);

REVOKE SELECT ON public.universal_product_images FROM anon;
GRANT SELECT ON public.universal_product_images TO authenticated;

-- Restrict direct master-catalogue reads to customer and Admin accounts.
-- Vendor matching is performed by the server-side Catalogue Engine, so the
-- Vendor Portal does not need direct SELECT access to master rows or image URLs.
ALTER TABLE public.universal_products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers and admins can read master products"
  ON public.universal_products;
CREATE POLICY "Customers and admins can read master products"
ON public.universal_products
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.customers c
    WHERE c.auth_user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Only customers and admins can read master products"
  ON public.universal_products;
CREATE POLICY "Only customers and admins can read master products"
ON public.universal_products
AS RESTRICTIVE
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.customers c
    WHERE c.auth_user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid()
  )
);

-- Apply the same restrictive condition even if an older permissive policy
-- remains from a previous catalogue migration.
DROP POLICY IF EXISTS "Only customers and admins can read shared product images"
  ON public.universal_product_images;
CREATE POLICY "Only customers and admins can read shared product images"
ON public.universal_product_images
AS RESTRICTIVE
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.customers c
    WHERE c.auth_user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid()
  )
);

-- The later Admin migration already removes the old vendor-image sync trigger.
-- Repeat defensively so this migration is safe when applied after older
-- Vendor Portal migration histories.
DROP TRIGGER IF EXISTS products_sync_shared_catalogue_images ON public.products;
DROP FUNCTION IF EXISTS public.sync_vendor_product_shared_images();
