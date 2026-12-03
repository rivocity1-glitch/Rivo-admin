ALTER TABLE public.universal_products
  ADD COLUMN IF NOT EXISTS packaging_type text;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS pack_size text,
  ADD COLUMN IF NOT EXISTS product_variant text,
  ADD COLUMN IF NOT EXISTS packaging_type text;

ALTER TABLE public.rivocity_catalogue_staging
  ADD COLUMN IF NOT EXISTS packaging_type text;

ALTER TABLE public.universal_product_aliases
  ADD COLUMN IF NOT EXISTS packaging_normalized text NOT NULL DEFAULT '';
