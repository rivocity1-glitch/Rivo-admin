-- Shared product image gallery and vendor-owned image upload access.
-- Vendor photos are shared only after the vendor listing is linked to the same
-- master product. Catalogue-only products remain invisible to customers.

CREATE TABLE IF NOT EXISTS public.universal_product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  universal_product_id uuid NOT NULL REFERENCES public.universal_products(id) ON DELETE CASCADE,
  image_url text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'admin',
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.universal_product_images
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'admin',
  ADD COLUMN IF NOT EXISTS created_by uuid NULL,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS universal_product_images_product_order_idx
  ON public.universal_product_images (universal_product_id, is_primary DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS universal_product_images_product_url_idx
  ON public.universal_product_images (universal_product_id, image_url);

ALTER TABLE public.universal_product_images ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.universal_product_images TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.universal_product_images TO authenticated;

DROP POLICY IF EXISTS "Public can view shared product images" ON public.universal_product_images;
CREATE POLICY "Public can view shared product images"
ON public.universal_product_images FOR SELECT
TO public USING (true);

DROP POLICY IF EXISTS "Admins can insert shared product images" ON public.universal_product_images;
CREATE POLICY "Admins can insert shared product images"
ON public.universal_product_images FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid())
);

DROP POLICY IF EXISTS "Admins can update shared product images" ON public.universal_product_images;
CREATE POLICY "Admins can update shared product images"
ON public.universal_product_images FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()))
WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()));

DROP POLICY IF EXISTS "Admins can delete shared product images" ON public.universal_product_images;
CREATE POLICY "Admins can delete shared product images"
ON public.universal_product_images FOR DELETE TO authenticated
USING (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()));

DROP POLICY IF EXISTS "Vendors can add images for their own linked products" ON public.universal_product_images;
CREATE POLICY "Vendors can add images for their own linked products"
ON public.universal_product_images FOR INSERT TO authenticated
WITH CHECK (
  source = 'vendor'
  AND created_by = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.products p
    JOIN public.vendors v ON v.id = p.vendor_id
    WHERE p.universal_product_id = universal_product_images.universal_product_id
      AND v.auth_user_id = auth.uid()
      AND position(
        '/object/public/product-images/vendor-products/' || v.id::text || '/' || p.id::text || '/'
        IN universal_product_images.image_url
      ) > 0
      AND position(universal_product_images.image_url IN coalesce(p.image_url, '')) > 0
  )
);

-- The Admin image manager remains admin-only. Vendor uploads are restricted
-- to the vendor's own product folder and a product row owned by that vendor.
DROP POLICY IF EXISTS "Vendors can upload their own product images" ON storage.objects;
CREATE POLICY "Vendors can upload their own product images"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'product-images'
  AND EXISTS (
    SELECT 1
    FROM public.vendors v
    JOIN public.products p ON p.vendor_id = v.id
    WHERE v.auth_user_id = auth.uid()
      AND storage.objects.name LIKE 'vendor-products/' || v.id::text || '/' || p.id::text || '/%'
  )
);
