import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
const url = Deno.env.get("SUPABASE_URL")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const authClient = createClient(url, anon, { auth: { autoRefreshToken: false, persistSession: false } });
const adminClient = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
const allowed = ["dashboard","vendors","riders","pickers","customers","orders","settlements","refunds","support","feedback","sos","requests","subscriptions","notifications","analytics","product-import"];
const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST requests are allowed." }, 405);
  try {
    const header = req.headers.get("Authorization");
    if (!header?.startsWith("Bearer ")) return json({ error: "A valid admin session is required." }, 401);
    const { data: { user }, error: authError } = await authClient.auth.getUser(header.slice(7));
    if (authError || !user) return json({ error: "Invalid or expired session." }, 401);
    const { data: caller, error: callerError } = await adminClient.from("admin_users").select("id,role,is_active").eq("auth_user_id", user.id).maybeSingle();
    if (callerError) throw callerError;
    if (!caller || caller.role !== "super_admin" || caller.is_active === false) return json({ error: "Only an active Super Admin can create Sub Admins." }, 403);
    const body = await req.json();
    const full_name = String(body.full_name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const permissions = Array.isArray(body.permissions) ? body.permissions : [];
    if (full_name.length < 2 || full_name.length > 100) return json({ error: "Full name must be between 2 and 100 characters." }, 400);
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return json({ error: "Enter a valid email address." }, 400);
    if (!permissions.length || permissions.some((m: unknown) => typeof m !== "string" || !allowed.includes(m))) return json({ error: "Select at least one valid module permission." }, 400);
    const { data: existing, error: existingError } = await adminClient.from("admin_users").select("id").eq("email", email).maybeSingle();
    if (existingError) throw existingError;
    if (existing) return json({ error: "An admin profile already exists for this email." }, 409);
    const { data: invited, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email, { data: { full_name, account_type: "sub_admin" } });
    if (inviteError) throw inviteError;
    if (!invited.user) throw new Error("Supabase Auth did not return the invited user.");
    const authUserId = invited.user.id;
    const { data: admin, error: insertError } = await adminClient.from("admin_users").insert({ auth_user_id: authUserId, full_name, email, role: "sub_admin", is_active: true }).select("id,auth_user_id,full_name,email,role,is_active,created_at").single();
    if (insertError) { await adminClient.auth.admin.deleteUser(authUserId); throw insertError; }
    const grants = [...new Set(permissions as string[])].map(module => ({ admin_user_id: admin.id, module, action: "view" }));
    const { error: grantError } = await adminClient.from("admin_user_permissions").insert(grants);
    if (grantError) { await adminClient.from("admin_users").delete().eq("id", admin.id); await adminClient.auth.admin.deleteUser(authUserId); throw grantError; }
    return json({ success: true, message: "Sub Admin created and invitation email sent.", admin, permissions: grants }, 201);
  } catch (error) {
    console.error("create-sub-admin failed:", error);
    return json({ error: error instanceof Error ? error.message : "Unable to create Sub Admin." }, 500);
  }
});