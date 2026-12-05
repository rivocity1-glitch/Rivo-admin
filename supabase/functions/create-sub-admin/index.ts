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
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });

async function addEmailToCloudflareAccess(email: string) {
  if (!cfToken || !cfAccountId || !cfPolicyId) {
    throw new Error("Cloudflare Access sync is not configured. Set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ACCESS_POLICY_ID in Supabase Edge Function secrets.");
  }
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/access/policies/${cfPolicyId}`;
  const headers = { Authorization: `Bearer ${cfToken}`, "Content-Type": "application/json" };
  const getResponse = await fetch(endpoint, { headers });
  const currentPayload = await getResponse.json();
  if (!getResponse.ok || !currentPayload.success || !currentPayload.result) {
    throw new Error(`Unable to read Cloudflare Access policy: ${JSON.stringify(currentPayload.errors ?? getResponse.status)}`);
  }
  const current = currentPayload.result;
  if (current.name !== "RivoCity Admin Access" || current.decision !== "allow") {
    throw new Error("Cloudflare policy identity check failed; refusing to modify an unexpected policy.");
  }
  const include = Array.isArray(current.include) ? current.include : [];
  const alreadyAllowed = include.some((rule: any) =>
    rule?.email?.email?.toLowerCase() === email || rule?.email_domain?.domain?.toLowerCase() === email.split("@")[1]
  );
  if (alreadyAllowed) return { synced: true, alreadyAllowed: true };

  const updatedInclude = [...include, { email: { email } }];
  const updateResponse = await fetch(endpoint, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      name: current.name,
      decision: current.decision,
      include: updatedInclude,
      exclude: current.exclude ?? [],
      require: current.require ?? [],
    }),
  });
  const updatedPayload = await updateResponse.json();
  if (!updateResponse.ok || !updatedPayload.success) {
    throw new Error(`Unable to update Cloudflare Access policy: ${JSON.stringify(updatedPayload.errors ?? updateResponse.status)}`);
  }
  return { synced: true, alreadyAllowed: false };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST requests are allowed." }, 405);
  let invitedAuthUserId: string | null = null;
  let insertedAdminId: string | null = null;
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
    if (password.length < 12 || password.length > 72) return json({ error: "Initial password must be between 12 and 72 characters." }, 400);
    if (!permissions.length || permissions.some((grant: any) => !grant || typeof grant.module !== "string" || !allowedModules.includes(grant.module) || !Array.isArray(grant.actions) || !grant.actions.length || grant.actions.some((action: string) => !["view","create","edit","delete","approve"].includes(action)))) {
      return json({ error: "Select at least one valid module and action permission." }, 400);
    }
    if (!cfToken || !cfAccountId || !cfPolicyId) {
      return json({ error: "Cloudflare Access sync is not configured. Ask the project owner to add the three Cloudflare secrets in Supabase." }, 503);
    }

    const { data: existing, error: existingError } = await adminClient.from("admin_users")
      .select("id").eq("email", email).maybeSingle();
    if (existingError) throw existingError;
    if (existing) return json({ error: "An admin profile already exists for this email." }, 409);

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { full_name: fullName, account_type: "sub_admin" },
    });
    if (createError) throw createError;
    if (!created.user) throw new Error("Supabase Auth did not return the created user.");
    invitedAuthUserId = created.user.id;

    const { data: admin, error: insertError } = await adminClient.from("admin_users").insert({
      auth_user_id: invitedAuthUserId, full_name: fullName, email, role: "sub_admin", is_active: true,
    }).select("id,auth_user_id,full_name,email,role,is_active,created_at").single();
    if (insertError) throw insertError;
    insertedAdminId = admin.id;

    const grants = permissions.flatMap((grant: any) => [...new Set(grant.actions as string[])].map((action: string) => ({
      admin_user_id: admin.id, module: grant.module, action,
    })));
    const { error: grantError } = await adminClient.from("admin_user_permissions").insert(grants);
    if (grantError) throw grantError;

    const cloudflare = await addEmailToCloudflareAccess(email);
    return json({
      success: true,
      message: "Sub Admin created, initial password set, and Cloudflare access granted.",
      admin,
      permissions: grants,
      cloudflare,
    }, 201);
  } catch (error) {
    console.error("create-sub-admin failed:", error);
    if (insertedAdminId) await adminClient.from("admin_users").delete().eq("id", insertedAdminId);
    if (invitedAuthUserId) await adminClient.auth.admin.deleteUser(invitedAuthUserId);
    return json({ error: error instanceof Error ? error.message : "Unable to create Sub Admin." }, 500);
  }
});