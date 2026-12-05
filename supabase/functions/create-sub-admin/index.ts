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
const brevoKey = Deno.env.get("BREVO_API_KEY");
const brevoSender = Deno.env.get("BREVO_SENDER");
const appUrl = (Deno.env.get("ADMIN_APP_URL") || "https://admin.rivocity.com").replace(/\/$/, "");

const authClient = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
const allowedModules = ["dashboard","vendors","riders","pickers","customers","orders","settlements","refunds","support","feedback","sos","requests","subscriptions","notifications","analytics","product-import"];
const allowedActions = ["view","create","edit","delete","approve"];
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });

function randomPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("") + "aA1!";
}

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

async function sendSetupEmail(to: string, fullName: string, actionLink: string) {
  if (!brevoKey || !brevoSender) throw new Error("Brevo email is not configured. Set BREVO_API_KEY and BREVO_SENDER in Supabase Edge Function secrets.");
  const safeName = fullName.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const safeLink = actionLink.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": brevoKey },
    body: JSON.stringify({
      sender: { email: brevoSender, name: "Rivo City" },
      to: [{ email: to, name: fullName }],
      subject: "Set up your RivoCity Admin account",
      htmlContent: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:32px;color:#0f172a;border:1px solid #e2e8f0;border-radius:14px">
          <div style="font-size:24px;font-weight:700;color:#16a34a">RivoCity Admin</div>
          <h2>Set up your administrator account</h2>
          <p>Hello ${safeName},</p>
          <p>You have been invited to access the RivoCity Admin Panel. Use the secure button below to create your own password.</p>
          <p style="margin:28px 0"><a href="${safeLink}" style="background:#16a34a;color:#fff;text-decoration:none;padding:13px 22px;border-radius:8px;font-weight:700">Set my password</a></p>
          <p>This is a single-use secure link. Do not forward it. If you did not expect this invitation, you can ignore this email.</p>
          <p style="font-size:12px;color:#64748b">RivoCity Admin Team</p>
        </div>`,
    }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Brevo rejected the invitation email (${response.status}): ${body.slice(0, 500)}`);
}

async function issueSetupLink(email: string, fullName: string) {
  const { data, error } = await adminClient.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${appUrl}/?flow=admin-invite` },
  });
  if (error) throw new Error(`Could not generate password setup link: ${error.message}`);
  const actionLink = data?.properties?.action_link;
  if (!actionLink) throw new Error("Supabase did not return a password setup link.");
  await sendSetupEmail(email, fullName, actionLink);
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
    const permissions = Array.isArray(body.permissions) ? body.permissions : [];
    if (fullName.length < 2 || fullName.length > 100) return json({ error: "Full name must be between 2 and 100 characters." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid email address." }, 400);
    if (!permissions.length || permissions.some((grant: any) =>
      !grant || typeof grant.module !== "string" || !allowedModules.includes(grant.module) ||
      !Array.isArray(grant.actions) || !grant.actions.length ||
      grant.actions.some((action: string) => !allowedActions.includes(action))
    )) return json({ error: "Select at least one valid module and action permission." }, 400);

    const normalizedPermissions = permissions.flatMap((grant: any) =>
      [...new Set(grant.actions as string[])].map((action: string) => ({ module: grant.module, action }))
    );

    // Existing Sub Admins are treated as an invitation resend/update, not as duplicate accounts.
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
    } else {
      const { data: created, error: createError } = await adminClient.auth.admin.createUser({
        email, password: randomPassword(), email_confirm: true,
        user_metadata: { full_name: fullName, account_type: "sub_admin", invitation_pending: true },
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
    await issueSetupLink(email, fullName);

    const { data: adminResult, error: resultError } = await adminClient.from("admin_users")
      .select("id,auth_user_id,full_name,email,role,is_active,created_at").eq("id", adminId).single();
    if (resultError) throw resultError;

    return json({
      success: true,
      resent: Boolean(existing),
      message: existing ? "Existing Sub Admin updated; a fresh password setup email was sent." : "Sub Admin created; password setup email sent.",
      admin: adminResult,
    }, existing ? 200 : 201);
  } catch (error) {
    console.error("create-sub-admin failed:", error);
    if (createdNewAccount && newAdminId) await adminClient.from("admin_users").delete().eq("id", newAdminId);
    if (createdNewAccount && newAuthUserId) await adminClient.auth.admin.deleteUser(newAuthUserId);
    return json({ error: error instanceof Error ? error.message : "Unable to create Sub Admin." }, 500);
  }
});