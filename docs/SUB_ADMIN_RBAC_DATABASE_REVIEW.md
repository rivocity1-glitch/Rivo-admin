# Sub-Admin RBAC — Implementation Status

Updated: 2026-12-05

## Completed: database foundation

Applied migration `add_admin_sub_admin_permissions` to Supabase project `rivodatabase`.

- Added `admin_users.is_active boolean not null default true`.
- Added `admin_users.updated_at timestamptz not null default now()`.
- Created `admin_user_permissions` with UUID primary key, FK to `admin_users` (cascade delete), module/action values, timestamp, and unique grant constraint.
- Allowed actions: `view`, `create`, `edit`, `delete`, `approve`.
- Allowed modules: dashboard, vendors, riders, pickers, customers, orders, settlements, refunds, support, feedback, sos, requests, subscriptions, notifications, analytics, product-import.
- Verified the columns and table exist. No permission grants were inserted; no existing admin rows or Auth users were changed.

## Completed: Admin Portal branch foundation

Branch: `work/admin-next-phase`

- Added `src/lib/adminAccess.ts` to load the administrator profile and active state from `admin_users`, and view grants from `admin_user_permissions`.
- Super Admin remains full-access when `role='super_admin'`.
- Sub Admin sign-in requires `role='sub_admin'`, an active profile, and a successful permission lookup.
- Updated Login and session restoration to use the shared authorization lookup.
- Sidebar modules are filtered by view grants; Settings remains Super Admin-only.

## Important limitations — intentionally deferred

- RLS is still disabled on the new table and existing tables, per the current instruction to defer RLS. This is not production-safe: grants and administrator records may be accessible according to existing database grants. Do not treat client-side checks as a security boundary.
- The current branch update provides sign-in validation and navigation-level visibility only. It does NOT yet enforce create/edit/delete/approve permissions on database writes or individual data operations.
- Settings > Admin Users still has its original create-admin placeholder and does not yet provide a permission matrix or active/suspended controls.
- Auth identities must still be created through Supabase Dashboard or another trusted server-side process. No Edge Function was added, and no service-role key was exposed.
- No test account was created and no end-to-end or build test was run.

## Next implementation step

Build the Super Admin-only permission editor and account status controls in Settings, then enforce action-level permissions at each data operation. Before production use, implement and test RLS policies across the admin tables and all data tables accessed by sub-admins.
