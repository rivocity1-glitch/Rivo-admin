-- RivoCity shared catalogue image ownership.
-- Shared/default images are managed by RivoCity Admin. A vendor-uploaded image
-- remains an override on that vendor's products row and must never become a
-- shared image for other vendors.

DROP TRIGGER IF EXISTS products_sync_shared_catalogue_images ON public.products;
DROP FUNCTION IF EXISTS public.sync_vendor_product_shared_images();

-- Vendors may upload images to their own product storage folder, but may not
-- write to the shared universal-product gallery.
DROP POLICY IF EXISTS "Vendors can add images for their own linked products"
  ON public.universal_product_images;

-- Remove legacy vendor-sourced gallery references. Preserve the image on the
-- original vendor listing; clear only listings that inherited another vendor's
-- image as their fallback.
UPDATE public.products AS listing
SET image_url = NULL,
    updated_at = now()
FROM public.universal_product_images AS shared_image
WHERE shared_image.source = 'vendor'
  AND listing.universal_product_id = shared_image.universal_product_id
  AND listing.image_url = shared_image.image_url
  AND position(
    '/vendor-products/' || listing.vendor_id::text || '/' || listing.id::text || '/'
    IN shared_image.image_url
  ) = 0;

-- A vendor image must not remain as the universal product's default image.
-- Keep an identical Admin-managed image if one also exists.
UPDATE public.universal_products AS master
SET image_url = NULL,
    updated_at = now()
WHERE EXISTS (
  SELECT 1
  FROM public.universal_product_images AS vendor_image
  WHERE vendor_image.universal_product_id = master.id
    AND vendor_image.source = 'vendor'
    AND vendor_image.image_url = master.image_url
)
AND NOT EXISTS (
  SELECT 1
  FROM public.universal_product_images AS admin_image
  WHERE admin_image.universal_product_id = master.id
    AND admin_image.source <> 'vendor'
    AND admin_image.image_url = master.image_url
);

DELETE FROM public.universal_product_images
WHERE source = 'vendor';

-- Restore universal defaults only from the remaining shared/Admin gallery.
UPDATE public.universal_products AS master
SET image_url = (
  SELECT image.image_url
  FROM public.universal_product_images AS image
  WHERE image.universal_product_id = master.id
  ORDER BY image.is_primary DESC, image.created_at ASC
  LIMIT 1
),
updated_at = now()
WHERE nullif(trim(master.image_url), '') IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.universal_product_images AS image
    WHERE image.universal_product_id = master.id
  );

-- Existing vendor listings without a private override inherit the shared
-- default URL. The image file itself remains stored only once.
UPDATE public.products AS listing
SET image_url = master.image_url,
    updated_at = now()
FROM public.universal_products AS master
WHERE listing.universal_product_id = master.id
  AND nullif(trim(listing.image_url), '') IS NULL
  AND nullif(trim(master.image_url), '') IS NOT NULL;
