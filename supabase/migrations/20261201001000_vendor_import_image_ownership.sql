-- Vendor import must never copy the shared master image URL into products.image_url.
-- Only the image URL supplied by the vendor is written to the vendor listing.
CREATE OR REPLACE FUNCTION public.import_vendor_product(p_product jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor_id uuid;
  v_universal_id uuid;
  v_catalogue_id uuid;
  v_product_id uuid;
  v_category_id uuid;
  v_name text;
  v_brand text;
  v_barcode text;
  v_weight text;
  v_unit text;
  v_sku text;
  v_price numeric;
  v_stock numeric;
  v_mrp numeric;
  v_image text;
  v_status text;
  v_existing public.products%ROWTYPE;
  v_created_catalogue boolean := false;
  v_created_listing boolean := false;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  v_name := nullif(trim(p_product->>'name'),'');
  IF v_name IS NULL THEN RAISE EXCEPTION 'Product name is required'; END IF;
  v_brand := nullif(trim(p_product->>'brand'),'');
  v_barcode := nullif(trim(p_product->>'barcode'),'');
  v_weight := nullif(trim(coalesce(p_product->>'weight', p_product->>'packSize')), '');
  v_unit := nullif(trim(p_product->>'unit'), '');
  IF coalesce(p_product->>'catalogProductId','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_catalogue_id := (p_product->>'catalogProductId')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.universal_products WHERE id = v_catalogue_id) THEN
      RAISE EXCEPTION 'Selected shared catalogue product does not exist';
    END IF;
  END IF;
  v_sku := nullif(trim(p_product->>'sku'),'');
  v_price := nullif(p_product->>'sellingPrice','')::numeric;
  v_stock := coalesce(nullif(p_product->>'stock','')::numeric, 0);
  v_mrp := nullif(p_product->>'mrp','')::numeric;
  v_image := CASE WHEN coalesce(p_product->>'imageUrl','') ~* '^https?://' THEN p_product->>'imageUrl' ELSE NULL END;

  v_category_id := null;
  IF coalesce(p_product->>'categoryId','') ~* '^[0-9a-f-]{36}$' THEN
    SELECT id INTO v_category_id FROM public.product_categories
    WHERE id = (p_product->>'categoryId')::uuid;
  END IF;

  -- Match by barcode first, then exact normalized name + brand.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    coalesce(v_barcode, lower(v_name) || '|' || lower(coalesce(v_brand,''))), 0
  ));
  IF v_catalogue_id IS NOT NULL THEN
    v_universal_id := v_catalogue_id;
  END IF;
  IF v_universal_id IS NULL AND v_barcode IS NOT NULL THEN
    SELECT id INTO v_universal_id FROM public.universal_products up
    WHERE up.barcode = v_barcode
      AND lower(trim(coalesce(up.brand,''))) = lower(coalesce(v_brand,''))
      AND ((v_weight IS NULL AND nullif(trim(coalesce(up.weight, up.pack_size, '')), '') IS NULL)
        OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
      AND (v_unit IS NULL OR lower(trim(coalesce(up.unit,''))) = lower(trim(v_unit)))
    ORDER BY up.created_at LIMIT 1;
  END IF;
  IF v_universal_id IS NULL AND v_barcode IS NULL THEN
    SELECT id INTO v_universal_id FROM public.universal_products up
    WHERE lower(trim(up.name)) = lower(v_name)
      AND lower(trim(coalesce(up.brand,''))) = lower(coalesce(v_brand,''))
      AND ((v_weight IS NULL AND nullif(trim(coalesce(up.weight, up.pack_size, '')), '') IS NULL)
        OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
      AND (v_unit IS NULL OR lower(trim(coalesce(up.unit,''))) = lower(trim(v_unit)))
    ORDER BY up.created_at LIMIT 1;
  END IF;

  IF v_universal_id IS NULL THEN
    INSERT INTO public.universal_products (
      name, brand, description, category_id, barcode, manufacturer, unit,
      weight, image_url, candidate_image_url, status, product_variant, pack_size, source_catalogue_id
    ) VALUES (
      v_name, v_brand, nullif(trim(p_product->>'description'),''), v_category_id,
      v_barcode, nullif(trim(p_product->>'manufacturer'),''), nullif(trim(p_product->>'unit'),''),
      coalesce(v_weight, nullif(trim(p_product->>'weight'),'')), NULL, v_image, 'active',
      nullif(trim(p_product->>'productVariant'),''), nullif(trim(p_product->>'packSize'),''),
      'RC-P' || lpad(nextval('public.rivocity_product_code_seq')::text, 5, '0')
    ) RETURNING id INTO v_universal_id;
    v_created_catalogue := true;
  ELSE
    UPDATE public.universal_products
    SET
      category_id = coalesce(category_id, v_category_id),
      manufacturer = coalesce(nullif(trim(manufacturer),''), nullif(trim(p_product->>'manufacturer'),'')),
      description = coalesce(nullif(trim(description),''), nullif(trim(p_product->>'description'),'')),
      candidate_image_url = coalesce(nullif(trim(candidate_image_url),''), v_image),
      product_variant = coalesce(nullif(trim(product_variant),''), nullif(trim(p_product->>'productVariant'),'')),
      pack_size = coalesce(nullif(trim(pack_size),''), nullif(trim(p_product->>'packSize'),'')),
      weight = coalesce(nullif(trim(weight),''), v_weight),
      unit = coalesce(nullif(trim(unit),''), v_unit),
      updated_at = now()
    WHERE id = v_universal_id;
  END IF;

  -- Vendor-supplied image remains on the vendor listing. It is not promoted
  -- into the shared image gallery without catalogue image review.


  -- Find this vendor's existing offer to make repeat imports idempotent.
  SELECT * INTO v_existing FROM public.products
  WHERE vendor_id = v_vendor_id
    AND (
      (v_barcode IS NOT NULL AND barcode = v_barcode
        AND lower(trim(coalesce(brand,''))) = lower(coalesce(v_brand,''))
        AND ((v_weight IS NULL AND nullif(trim(coalesce(weight,'')), '') IS NULL)
          OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(weight,''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
        AND (v_unit IS NULL OR lower(trim(coalesce(unit,''))) = lower(trim(v_unit))))
      OR (v_sku IS NOT NULL AND sku = v_sku)
      OR (v_barcode IS NULL AND v_sku IS NULL
          AND lower(trim(name)) = lower(v_name)
          AND lower(trim(coalesce(brand,''))) = lower(coalesce(v_brand,''))
          AND ((v_weight IS NULL AND nullif(trim(coalesce(weight,'')), '') IS NULL)
            OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(weight,''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
          AND (v_unit IS NULL OR lower(trim(coalesce(unit,''))) = lower(trim(v_unit))))
    )
  ORDER BY created_at
  LIMIT 1;

  v_status := CASE
    WHEN coalesce(v_price, v_existing.price) IS NOT NULL
      AND coalesce(v_price, v_existing.price) > 0
      AND v_stock > 0 THEN 'active'
    ELSE 'inactive'
  END;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.products (
      vendor_id, universal_product_id, name, brand, description, category_id,
      price, cost_price, mrp, stock, image_url, status, barcode, sku,
      manufacturer, weight, unit, purchase_rate, selling_rate, low_stock_threshold
    ) VALUES (
      v_vendor_id, v_universal_id, v_name, v_brand,
      nullif(trim(p_product->>'description'),''), v_category_id,
      v_price, nullif(p_product->>'costPrice','')::numeric, v_mrp, v_stock,
      v_image,
      v_status, v_barcode, v_sku, nullif(trim(p_product->>'manufacturer'),''),
      v_weight, v_unit,
      nullif(p_product->>'purchaseRate','')::numeric, v_price,
      coalesce(nullif(p_product->>'lowStockThreshold','')::integer,5)
    ) RETURNING id INTO v_product_id;
    v_created_listing := true;
  ELSE
    UPDATE public.products
    SET universal_product_id = v_universal_id,
        name = v_name,
        brand = coalesce(v_brand, brand),
        description = coalesce(nullif(trim(p_product->>'description'),''), description),
        category_id = coalesce(v_category_id, category_id),
        price = coalesce(v_price, price),
        cost_price = coalesce(nullif(p_product->>'costPrice','')::numeric, cost_price),
        mrp = coalesce(v_mrp, mrp),
        stock = v_stock,
        image_url = coalesce(image_url, v_image),
        status = v_status,
        barcode = coalesce(v_barcode, barcode),
        sku = coalesce(v_sku, sku),
        manufacturer = coalesce(nullif(trim(p_product->>'manufacturer'),''), manufacturer),
        weight = coalesce(v_weight, weight),
        unit = coalesce(v_unit, unit),
        purchase_rate = coalesce(nullif(p_product->>'purchaseRate','')::numeric, purchase_rate),
        selling_rate = coalesce(v_price, selling_rate),
        updated_at = now()
    WHERE id = v_existing.id AND vendor_id = v_vendor_id
    RETURNING id INTO v_product_id;
  END IF;

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'universal_product_id', v_universal_id,
    'created_catalogue_product', v_created_catalogue,
    'created_vendor_listing', v_created_listing,
    'status', v_status
  );
END;
$$;



REVOKE ALL ON FUNCTION public.import_vendor_product(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_vendor_product(jsonb) TO authenticated;
