# Sub-Admin RBAC — Database Review and Implementation Plan

Status: planning only. This document records a read-only review of the connected Supabase project and the current Admin Portal branch. No database schema, data, policies, Auth users, or Edge Functions were changed.

## 1. Existing database objects found

### `public.admin_users` — existing administrator directory
Columns:
- `id uuid` primary key
- `auth_user_id uuid` nullable
- `full_name text` not null
- `email text` not null
- `role text` nullable, default `admin`
- `created_at timestamptz`

Current role distribution from a read-only aggregate query:
- `super_admin`: 1 row

There are no permission, module-access, active/disabled, invited-by, or last-updated columns in this table.

### `public.audit_logs` — existing audit log
Columns:
- `id uuid` primary key
- `auth_user_id uuid`
- `action text`
- `entity_type text`
- `entity_id text`
- `metadata jsonb`
- `created_at timestamptz`

This can be reused for administrator activity events, subject to reviewing its current writers and access controls before relying on it.

### `public.platform_settings` — existing general settings store
Columns include:
- `id uuid`
- `setting_key text`
- `setting_value jsonb`
- `updated_at timestamptz`
- `subscription_upi_id text`
- `subscription_qr_url text`

It has a public SELECT policy for `anon` and `authenticated`. It must NOT be used to store authorization grants or private admin permissions.

### No dedicated RBAC tables found
The following tables were not present in `public`:
- `admin_permissions`
- `admin_user_permissions`
- `admin_activity_logs`
- `roles`
- `permissions`
- `user_roles`

Supabase Auth already has `auth.users`; it is the identity/authentication store and should remain separate from application authorization records.

## 2. Existing Admin Portal behavior

- `Settings.tsx` already contains an Admin Users tab and list/edit/delete UI.
- Its create-admin action is currently a placeholder that reports that a trusted backend authorization endpoint is required.
- The existing Admin Users form stores only `full_name`, `email`, and `role`; it does not persist module/action permissions.
- `Login.tsx` rejects every account whose `admin_users.role` is not exactly `super_admin`.
- `App.tsx` repeats the same super-admin-only check when restoring a session.
- Therefore, merely adding a `sub_admin` role to the existing table would not currently allow that user to sign in.

## 3. Recommended RBAC data model

Keep `admin_users` as the administrator identity/profile table and `audit_logs` as the activity log. Add a dedicated permission mapping table in a later, separately reviewed database migration, for example:

### `public.admin_user_permissions`
- `id uuid primary key`
- `admin_user_id uuid references public.admin_users(id)`
- `module text`
- `action text` (view, create, edit, delete, approve)
- `created_at timestamptz`
- unique constraint on (`admin_user_id`, `module`, `action`)

Also add an explicit active/suspended state to `admin_users` in that migration. A permission catalogue can initially be a typed application constant; it does not need a separate table unless admins must manage the catalogue itself.

Super Admin must be identified by a trusted database-side rule and must not be able to grant or remove its own super-admin status through ordinary client operations.

## 4. No Edge Function constraint

No Supabase Edge Function will be created.

Creating/inviting Auth users with administrative privileges requires a trusted server-side environment because the Auth Admin API requires a service-role credential. That credential must never be placed in the browser.

Without an Edge Function, the safe initial operational option is:
1. Create/invite the identity through the Supabase Dashboard (or another trusted server-side process).
2. Link the existing Auth user to an `admin_users` row through a protected, reviewed admin workflow.
3. Assign granular permissions through the dedicated permission table.
4. The user signs into the same Admin Portal.

Do not implement browser-side Auth Admin API calls, do not expose a service-role key, and do not use public-readable `platform_settings` JSON as a permission store.

## 5. Security findings requiring attention

The Supabase table inventory reported RLS disabled on 28 public tables, including:
- `public.admin_users`
- `public.audit_logs`
- `public.universal_products`
- `public.vendor_catalogue_match_requests`

A direct read-only catalog query confirmed RLS is disabled on `admin_users` and `audit_logs`. The Supabase inventory warned that these tables are exposed to the `anon` and `authenticated` roles according to their grants. Do not simply enable RLS without policies: that can break existing application access. A table-by-table RLS and policy review is required before enabling granular admin permissions.

## 6. Implementation sequence after review

1. Agree the permission modules and actions.
2. Review and approve a database migration for `admin_user_permissions`, admin active state, constraints, indexes, and RLS policies.
3. Implement a trusted authorization check for each module/action; sidebar hiding alone is insufficient.
4. Update Login and session restoration to allow active `super_admin` and `sub_admin` accounts with server/database-verified grants.
5. Update Settings > Admin Users to manage permissions and suspension, while preventing sub-admins from managing administrators.
6. Add audit events for permission changes and sensitive admin actions.
7. Test positive and negative access paths with separate test accounts before production rollout.

## 7. Scope of this branch update

This is documentation only. No frontend behavior has been changed, no migrations have been added or applied, no Supabase data has been written, no Auth user has been created, and no Edge Function has been added.
