import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const { shop_code, password } = await req.json();
    const code = String(shop_code || "").trim().toUpperCase();
    if (!/^RIVO-[A-Z0-9-]{3,20}$/.test(code) || typeof password !== "string" || !password) {
      return json({ error: "Invalid shop code or password." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    if (!url || !anonKey || !serviceKey) {
      console.error("Missing required Supabase function secrets.");
      return json({ error: "Login service is temporarily unavailable." }, 500);
    }

    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: vendor, error: lookupError } = await admin
      .from("vendors")
      .select("email,status")
      .eq("shop_code", code)
      .maybeSingle();

    if (lookupError || !vendor?.email) {
      return json({ error: "Invalid shop code or password." }, 401);
    }
    if (String(vendor.status || "").toLowerCase() !== "approved") {
      const status = String(vendor.status || "").toLowerCase();
      return json({
        error: status === "pending"
          ? "Your account application is currently pending approval."
          : status === "suspended"
            ? "Your vendor account has been suspended."
            : "Access denied. Please contact vendor support.",
      }, 403);
    }

    const auth = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await auth.auth.signInWithPassword({
      email: String(vendor.email).trim().toLowerCase(),
      password,
    });

    if (error || !data.session || !data.user) {
      return json({ error: "Invalid shop code or password." }, 401);
    }

    return json({
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at: data.session.expires_at,
        expires_in: data.session.expires_in,
        token_type: data.session.token_type,
      },
      user: { id: data.user.id, email: data.user.email },
    });
  } catch (error) {
    console.error("Shop-code login failed:", error);
    return json({ error: "Unable to sign in. Please try again." }, 500);
  }
});
