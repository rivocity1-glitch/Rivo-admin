import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const url = Deno.env.get("SUPABASE_URL")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cfToken = Deno.env.get("CLOUDFLARE_API_TOKEN");
const cfAccount = Deno.env.get("CLOUDFLARE_ACCOUNT_ID");
const cfPolicy = Deno.env.get("CLOUDFLARE_ACCESS_POLICY_ID");
const auth = createClient(url, anon, { auth: { autoRefreshToken: false, persistSession: false } });
const db = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
const modules = ["dashboard","vendors","riders","pickers","customers","orders","settlements","refunds","support","feedback","sos","requests","subscriptions","notifications","analytics","product-import"];
const actions = ["view","create","edit","delete","approve"];
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });

async function syncCloudflare(email: string, allow: boolean) {
  if (!cfToken || !cfAccount || !cfPolicy) throw new Error("Cloudflare Access secrets are not configured.");
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/access/policies/${cfPolicy}`;
  const headers = { Authorization: `Bearer ${cfToken}`, "Content-Type": "application/json" };
  const get = await fetch(endpoint, { headers });
  const payload = await get.json();
  if (!get.ok || !payload.success || payload.result?.name !== "RivoCity Admin Access") throw new Error("Unable to verify the RivoCity Cloudflare Access policy.");
  const current = payload.result;
  const include = (current.include ?? []).filter((rule: any) => rule?.email?.email?.toLowerCase() !== email.toLowerCase());
  if (allow) include.push({ email: { email } });
  const put = await fetch(endpoint, { method: "PUT", headers, body: JSON.stringify({
    name: current.name, decision: current.decision, include,
    exclude: current.exclude ?? [], require: current.require ?? [], precedence: current.precedence ?? 1,
  }) });
  const updated = await put.json();
  if (!put.ok || !updated.success) throw new Error("Cloudflare Access policy update failed.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST is allowed." }, 405);
  try {
    const bearer = req.headers.get("Authorization") ?? "";
    if (!bearer.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
    const { data: { user }, error: authError } = await auth.auth.getUser(bearer.slice(7));
    if (authError || !user) return json({ error: "Invalid session." }, 401);
    const { data: caller, error: callerError } = await db.from("admin_users")
      .select("id,role,is_active").eq("auth_user_id", user.id).maybeSingle();
    if (callerError) throw callerError;
    if (!caller || caller.role !== "super_admin" || caller.is_active === false) return json({ error: "Only an active Super Admin can manage Sub Admins." }, 403);

    const body = await req.json();
    const operation = String(body.operation ?? "");
    const id = String(body.admin_id ?? "");
    if (!id) return json({ error: "admin_id is required." }, 400);
    const { data: target, error: targetError } = await db.from("admin_users")
      .select("id,auth_user_id,email,role,is_active").eq("id", id).maybeSingle();
    if (targetError) throw targetError;
    if (!target || target.role !== "sub_admin") return json({ error: "Sub Admin profile not found." }, 404);

    if (operation === "status") {
      const active = Boolean(body.is_active);
      if (active && !target.auth_user_id) return json({ error: "This Sub Admin has no linked Supabase Auth account. Delete the stale profile and recreate the account." }, 409);
      const { error } = await db.from("admin_users").update({ is_active: active, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      await syncCloudflare(target.email, active);
      return json({ success: true, is_active: active, message: active ? "Sub Admin activated." : "Sub Admin suspended." });
    }

    if (operation === "permissions") {
      const grants = Array.isArray(body.permissions) ? body.permissions : [];
      if (!grants.length) return json({ error: "At least one permission is required." }, 400);
      const normalized: { admin_user_id: string; module: string; action: string }[] = [];
      for (const grant of grants) {
        const module = String(grant?.module ?? "");
        const selected = Array.isArray(grant?.actions) ? grant.actions : [];
        if (!modules.includes(module) || selected.some((a: string) => !actions.includes(a))) return json({ error: "Invalid module or action permission." }, 400);
        for (const action of [...new Set(selected)]) normalized.push({ admin_user_id: id, module, action });
      }
      if (!normalized.length) return json({ error: "Select at least one action." }, 400);
      const { error: deleteError } = await db.from("admin_user_permissions").delete().eq("admin_user_id", id);
      if (deleteError) throw deleteError;
      const { error: insertError } = await db.from("admin_user_permissions").insert(normalized);
      if (insertError) throw insertError;
      return json({ success: true, permissions: normalized });
    }

    if (operation === "profile") {
      const fullName = String(body.full_name ?? "").trim();
      if (fullName.length < 2 || fullName.length > 100) return json({ error: "Name must be between 2 and 100 characters." }, 400);
      const { error } = await db.from("admin_users").update({ full_name: fullName, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      return json({ success: true });
    }

    if (operation === "delete") {
      // Remove the email from the portal gate first so a partially completed deletion cannot retain portal access.
      await syncCloudflare(target.email, false);
      const { error: permissionError } = await db.from("admin_user_permissions").delete().eq("admin_user_id", id);
      if (permissionError) throw permissionError;
      const { error: profileError, count } = await db.from("admin_users").delete({ count: "exact" }).eq("id", id);
      if (profileError) throw profileError;
      if (count === 0) throw new Error("Admin profile was not deleted; the Auth account was left untouched.");
      if (target.auth_user_id) {
        const { data: authUser, error: lookupError } = await db.auth.admin.getUserById(target.auth_user_id);
        if (lookupError && !/not found|user not found/i.test(lookupError.message)) {
          throw new Error(`Admin profile was deleted and portal access revoked, but Auth lookup failed: ${lookupError.message}`);
        }
        if (authUser?.user) {
          const { error } = await db.auth.admin.deleteUser(target.auth_user_id);
          if (error) throw new Error(`Admin profile was deleted and portal access revoked, but Supabase Auth deletion failed: ${error.message}`);
        }
      }
      return json({ success: true, message: "Sub Admin profile, permissions and Supabase Auth account deleted; Cloudflare access revoked." });
    }

    if (operation === "password") {
      const password = String(body.password ?? "");
      if (password.length < 12) return json({ error: "Password must be at least 12 characters." }, 400);
      if (!target.auth_user_id) return json({ error: "This Sub Admin has no linked Auth account." }, 409);
      const { error } = await db.auth.admin.updateUserById(target.auth_user_id, { password });
      if (error) throw error;
      return json({ success: true, message: "Password updated." });
    }

    return json({ error: "Unsupported operation." }, 400);
  } catch (error) {
    console.error("manage-sub-admin failed:", error);
    return json({ error: error instanceof Error ? error.message : "Unable to manage Sub Admin." }, 500);
  }
});