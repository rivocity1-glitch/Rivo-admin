# Catalogue Engine Proxy

This Supabase Edge Function is the trusted bridge between Rivo apps and the standalone Rivo Catalogue Engine. It keeps Engine API keys out of the Vendor Portal, Customer App, and browser bundles.

## Actions

| Action | Required account | Engine route |
|---|---|---|
| `vendor_match` | Authenticated vendor | `POST /api/v1/matches` |
| `vendor_match_batch` | Authenticated vendor | `POST /api/v1/matches/batch` |
| `vendor_csv_import` | Authenticated vendor | `POST /api/v1/imports/csv` |
| `customer_search` | Authenticated customer | `POST /api/v1/search` |
| `admin_diagnostics` | Authenticated admin | `GET /api/v1/diagnostics` |
| `admin_cache_clear` | Authenticated admin | `POST /api/v1/cache/clear` |

The function verifies the caller's Supabase access token and checks the caller against the corresponding `vendors`, `customers`, or `admin_users` table before forwarding the request. It does not accept arbitrary upstream URLs or arbitrary Engine paths.

## Required Supabase secrets

Set these in the Supabase project used by Rivo apps:

- `RIVO_CATALOGUE_ENGINE_URL`: HTTPS base URL of the deployed Engine, without a trailing slash.
- `RIVO_ENGINE_VENDOR_KEY`: Engine vendor key.
- `RIVO_ENGINE_CUSTOMER_KEY`: Engine customer key.
- `RIVO_ENGINE_ADMIN_KEY`: Engine admin key.
- `RIVO_ALLOWED_ORIGINS`: comma-separated exact web origins for Rivo Admin and Vendor Portal. Native mobile calls may omit Origin.

The standard `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` secrets must also exist. Never expose the service-role key or Engine keys in app environment variables.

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

Vendor Portal:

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

Do not add Engine keys to `VITE_*` or `EXPO_PUBLIC_*` variables. The Supabase client session is used to authenticate the caller; the Edge Function adds the Engine key server-side.
