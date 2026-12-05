import { supabase } from "./supabase";

export type AdminPermission = {
  module: string;
  action: "view" | "create" | "edit" | "delete" | "approve";
};

export type AdminAccess = {
  id: string;
  auth_user_id: string;
  full_name: string;
  email: string;
  role: string;
  is_active: boolean;
  permissions: AdminPermission[];
};

export async function getAdminAccess(authUserId: string): Promise<AdminAccess> {
  const { data: admin, error } = await supabase
    .from("admin_users")
    .select("id, auth_user_id, full_name, email, role, is_active")
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (error) throw error;
  if (!admin || admin.is_active === false) {
    throw new Error("This account is not an active Rivo administrator.");
  }

  if (admin.role === "super_admin") {
    return { ...admin, permissions: [] };
  }
  if (admin.role !== "sub_admin") {
    throw new Error("Access denied. This account is not assigned an administrator role.");
  }

  const { data: grants, error: grantsError } = await supabase
    .from("admin_user_permissions")
    .select("module, action")
    .eq("admin_user_id", admin.id)
    .eq("action", "view");

  if (grantsError) throw grantsError;
  return { ...admin, permissions: (grants || []) as AdminPermission[] };
}

export function canViewAdminModule(admin: AdminAccess, module: string): boolean {
  return admin.role === "super_admin" ||
    admin.permissions.some((permission) => permission.module === module && permission.action === "view");
}
