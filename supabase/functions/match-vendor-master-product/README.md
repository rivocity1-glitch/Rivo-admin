# Match Vendor Master Product

Authenticated, read-only Edge Function used by Vendor Portal while a vendor creates or edits a product.

## Request

POST JSON:
- `name`
- `brand`
- `pack_size` (for example `1 L`, `500 ml`)
- `unit` (optional comparison hint)
- `packaging_type` (for example `Pouch`, `Bottle`, `Jar`)
- `barcode` (optional)

The function validates the Supabase JWT, resolves the caller's vendor record, and searches active `universal_products` plus normalized aliases. It returns an exact match only when brand, pack size and packaging type agree; a populated master unit must also agree. A barcode never overrides a known identity conflict.

Response status is `exact`, `review`, or `unmatched`. An exact response includes the master product ID and its shared `image_url`. The function does not write to products, aliases, master catalogue records, or images.

## Deploy

Deploy from the Rivo Admin repository with JWT verification enabled. Required standard Supabase secrets are `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. Do not expose the service-role key in either app.
