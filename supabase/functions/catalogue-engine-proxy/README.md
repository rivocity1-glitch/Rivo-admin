# Catalogue Engine Proxy

This Supabase Edge Function is the trusted bridge between Rivo apps and the standalone Rivo Catalogue Engine. It keeps Engine API keys out of the Vendor Portal, Customer App, and browser bundles.

## Actions

| Action | Required account | Engine route |
|---|---|---|
| `vendor_match` | Authenticated vendor | `POST /api/v1/matches` |
| `vendor_match_batch` | Authenticated vendor | `POST /api/v1/matches/batch` |
| `vendor_csv_import` | Authenticated vendor | `POST /api/v1/imports/csv` |
| `customer_search` | Authenticated customer | `POST /api/v1/search` |
| `admin_match` | Authenticated super admin | `POST /api/v1/matches` |
| `admin_diagnostics` | Authenticated admin | `GET /api/v1/diagnostics` |
| `admin_cache_clear` | Authenticated admin | `POST /api/v1/cache/clear` |
| `admin_candidate_list` | Authenticated admin | `GET /api/v1/images/candidates` |
| `admin_candidate_file` | Authenticated admin | `GET /api/v1/images/candidates/{id}/file` |
| `admin_suggest_match` | Authenticated admin | `POST /api/v1/images/candidates/{id}/suggest-match` |
| `admin_review` | Authenticated admin | `POST /api/v1/images/candidates/{id}/review` (approve, reject, or mark published) |
| `admin_export` | Authenticated admin | `GET /api/v1/images/export` |
| `admin_collect_url(s)` | Authenticated admin | `POST /api/v1/images/collect-url(s)` |
| `admin_upload_image(s)` | Authenticated admin | `POST /api/v1/images/candidates(/batch)` |
| `admin_archive_inspect/import` | Authenticated admin | `POST /api/v1/images/archives/inspect` or `/import` |

The function verifies the caller's Supabase access token and checks the caller against the corresponding `vendors`, `customers`, or `admin_users` table before forwarding the request. Admin actions require `admin_users.role = super_admin`. It does not accept arbitrary upstream URLs or arbitrary Engine paths. Candidate IDs are validated before dynamic paths are built. Image files and ZIP exports are streamed through the proxy without converting them to text. The Admin catalogue page uses `admin_review` to approve rights, publish an approved image to Supabase Storage, and then mark the queue record as `published`.

## Required Supabase secrets

Set these in the Supabase project used by Rivo apps:

- `RIVO_CATALOGUE_ENGINE_URL`: HTTPS base URL of the deployed Engine, without a trailing slash.
- `RIVO_ENGINE_VENDOR_KEY`: Engine vendor key.
- `RIVO_ENGINE_CUSTOMER_KEY`: Engine customer key.
- `RIVO_ENGINE_ADMIN_KEY`: Engine admin key.
- `RIVO_ALLOWED_ORIGINS`: comma-separated exact web origins for Rivo Admin and Vendor Portal. Native mobile calls may omit Origin.

The standard `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` secrets must also exist. Never expose the service-role key or Engine keys in app environment variables.

## Database migration prerequisite

Apply these migrations in timestamp order before enabling the new image workflow:

1. `supabase/migrations/20261201000000_vendor_master_image_isolation.sql` removes exact master-image URL copies from vendor listing image fields while preserving other vendor-owned image URLs, removes the public SELECT policy on `universal_product_images`, adds restrictive customer/Admin-only read policies to both `universal_product_images` and `universal_products`, and blocks vendor accounts from querying master product/image URLs. It also defensively removes the legacy vendor-to-master image sync trigger.
2. `supabase/migrations/20261201001000_vendor_import_image_ownership.sql` updates the vendor import RPC so future imports write only vendor-supplied image URLs and never copy the master image URL into `products.image_url`.

The `product-images` Storage bucket remains public in the existing image-manager migration. The isolation enforced here is that vendor application accounts cannot query master-image metadata and vendor product rows do not contain copied master-image URLs; anyone who already knows a public object URL can still retrieve that object. If strict object-level confidentiality is required, the bucket and Customer App delivery flow must be migrated to private objects and customer-authorized signed URLs.

## Deploy

After the Engine has been deployed and its role keys generated:

```bash
supabase secrets set \
  RIVO_CATALOGUE_ENGINE_URL="https://YOUR-ENGINE-HOST" \
  RIVO_ENGINE_VENDOR_KEY="YOUR-VENDOR-KEY" \
  RIVO_ENGINE_CUSTOMER_KEY="YOUR-CUSTOMER-KEY" \
  RIVO_ENGINE_ADMIN_KEY="YOUR-ADMIN-KEY" \
  RIVO_ALLOWED_ORIGINS="https://admin.rivo.city,https://vendor.rivo.city"

supabase functions deploy catalogue-engine-proxy
```

Replace the example origins with the actual Rivo web app origins before deployment.

## Client invocation

Vendor Portal JSON action:

```ts
const { data, error } = await supabase.functions.invoke("catalogue-engine-proxy", {
  body: {
    action: "vendor_match",
    payload: {
      name: "Tata Salt 1 kg",
      brand: "Tata",
      barcode: "8901234567890",
      weight: "1 kg"
    }
  }
});
```

For multipart actions, append `proxy_action` (for example `vendor_csv_import` or `admin_review`) to the FormData object; the proxy removes that field before forwarding it. For Admin review, include the Engine's expected `action`, `candidate_id`, `product_id`, `rights_status`, and `rights_note` form fields. For Admin image upload, use `proxy_action=admin_upload_image` and append `file`, `source`, and `rights_status`.

Do not add Engine keys to `VITE_*` or `EXPO_PUBLIC_*` variables. The Supabase client session is used to authenticate the caller; the Edge Function adds the Engine key server-side.
