import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cfToken = Deno.env.get("CLOUDFLARE_API_TOKEN");
const cfAccountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID");
const cfPolicyId = Deno.env.get("CLOUDFLARE_ACCESS_POLICY_ID");

const authClient = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
const allowedModules = ["dashboard","vendors","riders","pickers","customers","orders","settlements","refunds","support","feedback","sos","requests","subscriptions","notifications","analytics","product-import"];
const allowedActions = ["view","create","edit","delete","approve"];
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });

async function syncCloudflareAccess(email: string) {
  if (!cfToken || !cfAccountId || !cfPolicyId) throw new Error("Cloudflare Access is not configured. Add its three secrets to Supabase Edge Function secrets.");
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/access/policies/${cfPolicyId}`;
  const headers = { Authorization: `Bearer ${cfToken}`, "Content-Type": "application/json" };
  const get = await fetch(endpoint, { headers });
  const payload = await get.json();
  if (!get.ok || !payload.success || payload.result?.name !== "RivoCity Admin Access" || payload.result?.decision !== "allow") {
    throw new Error("Unable to verify the RivoCity Admin Access Cloudflare policy.");
  }
  const current = payload.result;
  const include = Array.isArray(current.include) ? current.include : [];
  const alreadyAllowed = include.some((rule: any) =>
    rule?.email?.email?.toLowerCase() === email ||
    rule?.email_domain?.domain?.toLowerCase() === email.split("@")[1]
  );
  if (alreadyAllowed) return;
  const put = await fetch(endpoint, {
    method: "PUT", headers,
    body: JSON.stringify({
      name: current.name, decision: current.decision,
      include: [...include, { email: { email } }],
      exclude: current.exclude ?? [], require: current.require ?? [],
      precedence: current.precedence ?? 1,
    }),
  });
  const updated = await put.json();
  if (!put.ok || !updated.success) throw new Error("Could not grant Cloudflare Access to this Sub Admin.");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST requests are allowed." }, 405);
  let newAuthUserId: string | null = null;
  let newAdminId: string | null = null;
  let createdNewAccount = false;
  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "A valid admin session is required." }, 401);
    const { data: { user }, error: authError } = await authClient.auth.getUser(authorization.slice(7));
    if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

    const { data: caller, error: callerError } = await adminClient.from("admin_users")
      .select("id,role,is_active").eq("auth_user_id", user.id).maybeSingle();
    if (callerError) throw callerError;
    if (!caller || caller.role !== "super_admin" || caller.is_active === false) {
      return json({ error: "Only an active Super Admin can create Sub Admins." }, 403);
    }

    const body = await req.json();
    const fullName = String(body.full_name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const permissions = Array.isArray(body.permissions) ? body.permissions : [];
    if (fullName.length < 2 || fullName.length > 100) return json({ error: "Full name must be between 2 and 100 characters." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid email address." }, 400);
    if (password.length < 8 || password.length > 72) return json({ error: "Password must be between 8 and 72 characters." }, 400);
    if (!permissions.length || permissions.some((grant: any) =>
      !grant || typeof grant.module !== "string" || !allowedModules.includes(grant.module) ||
      !Array.isArray(grant.actions) || !grant.actions.length ||
      grant.actions.some((action: string) => !allowedActions.includes(action))
    )) return json({ error: "Select at least one valid module and action permission." }, 400);

    const normalizedPermissions = permissions.flatMap((grant: any) =>
      [...new Set(grant.actions as string[])].map((action: string) => ({ module: grant.module, action }))
    );

    // Existing Sub Admins are updated in place, including their permanent password.
    const { data: existing, error: existingError } = await adminClient.from("admin_users")
      .select("id,auth_user_id,role,is_active").eq("email", email).maybeSingle();
    if (existingError) throw existingError;
    if (existing && (existing.role !== "sub_admin" || existing.is_active === false || !existing.auth_user_id)) {
      return json({ error: "This email already belongs to an existing or inactive admin account. Review that account instead of creating another." }, 409);
    }

    let adminId: string;
    if (existing) {
      adminId = existing.id;
      const { error: profileError } = await adminClient.from("admin_users")
        .update({ full_name: fullName, updated_at: new Date().toISOString() }).eq("id", adminId);
      if (profileError) throw profileError;
      const { error: deletePermissionsError } = await adminClient.from("admin_user_permissions")
        .delete().eq("admin_user_id", adminId);
      if (deletePermissionsError) throw deletePermissionsError;
      const grants = normalizedPermissions.map((grant: any) => ({ admin_user_id: adminId, ...grant }));
      const { error: grantError } = await adminClient.from("admin_user_permissions").insert(grants);
      if (grantError) throw grantError;
      const { error: passwordError } = await adminClient.auth.admin.updateUserById(existing.auth_user_id, { password });
      if (passwordError) throw passwordError;
    } else {
      const { data: created, error: createError } = await adminClient.auth.admin.createUser({
        email, password, email_confirm: true,
        user_metadata: { full_name: fullName, account_type: "sub_admin" },
      });
      if (createError) throw createError;
      if (!created.user) throw new Error("Supabase Auth did not return the created user.");
      newAuthUserId = created.user.id;
      createdNewAccount = true;

      const { data: admin, error: insertError } = await adminClient.from("admin_users").insert({
        auth_user_id: newAuthUserId, full_name: fullName, email, role: "sub_admin", is_active: true,
      }).select("id").single();
      if (insertError) throw insertError;
      newAdminId = admin.id;
      adminId = admin.id;

      const grants = normalizedPermissions.map((grant: any) => ({ admin_user_id: adminId, ...grant }));
      const { error: grantError } = await adminClient.from("admin_user_permissions").insert(grants);
      if (grantError) throw grantError;
    }

    await syncCloudflareAccess(email);

    const { data: adminResult, error: resultError } = await adminClient.from("admin_users")
      .select("id,auth_user_id,full_name,email,role,is_active,created_at").eq("id", adminId).single();
    if (resultError) throw resultError;

    return json({
      success: true,
      updated: Boolean(existing),
      message: existing ? "Existing Sub Admin updated with the supplied permanent password." : "Sub Admin created with the supplied permanent password.",
      admin: adminResult,
    }, existing ? 200 : 201);
  } catch (error) {
    console.error("create-sub-admin failed:", error);
    if (createdNewAccount && newAdminId) await adminClient.from("admin_users").delete().eq("id", newAdminId);
    if (createdNewAccount && newAuthUserId) await adminClient.auth.admin.deleteUser(newAuthUserId);
    return json({ error: error instanceof Error ? error.message : "Unable to create Sub Admin." }, 500);
  }
});