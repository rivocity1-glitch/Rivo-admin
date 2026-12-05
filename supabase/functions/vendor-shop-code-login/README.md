# Vendor Shop Code Login

Public Edge Function used by the Vendor Portal before a user has an authenticated session.

- Accepts a shop code and password.
- Resolves the vendor email server-side using the service-role client.
- Requires the vendor status to be `approved`.
- Delegates password verification and session issuance to Supabase Auth using the anon client.
- Returns the standard Supabase access and refresh tokens; never returns the vendor email as part of a lookup response.
- Uses generic invalid-credentials errors to avoid shop-code enumeration.

Required Supabase secrets (normally already configured for Edge Functions):
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

JWT verification is disabled for this function because it is called before login. The function performs input validation and relies on Supabase Auth to verify the password. Do not expose the service-role key to clients.
