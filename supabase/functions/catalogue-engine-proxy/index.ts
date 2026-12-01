import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const ENGINE_URL = Deno.env.get("RIVO_CATALOGUE_ENGINE_URL")?.replace(/\/+$/, "");
const VENDOR_ENGINE_KEY = Deno.env.get("RIVO_ENGINE_VENDOR_KEY");
const CUSTOMER_ENGINE_KEY = Deno.env.get("RIVO_ENGINE_CUSTOMER_KEY");
const ADMIN_ENGINE_KEY = Deno.env.get("RIVO_ENGINE_ADMIN_KEY");
const ALLOWED_ORIGINS = (Deno.env.get("RIVO_ALLOWED_ORIGINS") || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Supabase environment variables are missing.");
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const supabaseAuth = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type CallerRole = "vendor" | "customer" | "admin";
type Action =
  | "vendor_match"
  | "vendor_match_batch"
  | "vendor_csv_import"
  | "customer_search"
  | "admin_diagnostics"
  | "admin_cache_clear";

const ACTIONS: Record<Action, { role: CallerRole; method: "GET" | "POST"; path: string; key?: string }> = {
  vendor_match: {
    role: "vendor",
    method: "POST",
    path: "/api/v1/matches",
    key: VENDOR_ENGINE_KEY,
  },
  vendor_match_batch: {
    role: "vendor",
    method: "POST",
    path: "/api/v1/matches/batch",
    key: VENDOR_ENGINE_KEY,
  },
  vendor_csv_import: {
    role: "vendor",
    method: "POST",
    path: "/api/v1/imports/csv",
    key: VENDOR_ENGINE_KEY,
  },
  customer_search: {
    role: "customer",
    method: "POST",
    path: "/api/v1/search",
    key: CUSTOMER_ENGINE_KEY,
  },
  admin_diagnostics: {
    role: "admin",
    method: "GET",
    path: "/api/v1/diagnostics",
    key: ADMIN_ENGINE_KEY,
  },
  admin_cache_clear: {
    role: "admin",
    method: "POST",
    path: "/api/v1/cache/clear",
    key: ADMIN_ENGINE_KEY,
  },
};

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  originHeader = "",
) {
  const origin = originHeader && (!ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(originHeader))
    ? originHeader
    : ALLOWED_ORIGINS.length
      ? ALLOWED_ORIGINS[0]
      : "*";
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
    },
  });
}

async function authenticate(req: Request) {
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.toLowerCase().startsWith("bearer ")) {
    return { error: "A valid Supabase Bearer token is required.", status: 401 as const };
  }

  const token = authorization.slice(7).trim();
  if (!token) return { error: "A valid Supabase Bearer token is required.", status: 401 as const };

  const { data, error } = await supabaseAuth.auth.getUser(token);
  if (error || !data.user) {
    return { error: "Supabase session is invalid or expired.", status: 401 as const };
  }
  return { user: data.user };
}

async function authorizeRole(role: CallerRole, authUserId: string) {
  if (role === "vendor") {
    const { data, error } = await supabaseAdmin
      .from("vendors")
      .select("id")
      .eq("auth_user_id", authUserId)
      .maybeSingle();
    if (error) throw new Error("Unable to verify vendor account.");
    return Boolean(data);
  }

  if (role === "customer") {
    const { data, error } = await supabaseAdmin
      .from("customers")
      .select("id")
      .eq("auth_user_id", authUserId)
      .maybeSingle();
    if (error) throw new Error("Unable to verify customer account.");
    return Boolean(data);
  }

  const { data, error } = await supabaseAdmin
    .from("admin_users")
    .select("id, role")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  if (error) throw new Error("Unable to verify administrator account.");
  return Boolean(data);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin") || "";
  if (req.method === "OPTIONS") {
    if (origin && ALLOWED_ORIGINS.length && !ALLOWED_ORIGINS.includes(origin)) {
      return jsonResponse({ success: false, error: "Origin is not allowed." }, 403, origin);
    }
    return new Response("ok", {
      status: 200,
      headers: {
        ...corsHeaders,
        "Access-Control-Allow-Origin": origin || (ALLOWED_ORIGINS[0] || "*"),
        "Vary": "Origin",
      },
    });
  }

  if (req.method !== "POST") {
    return jsonResponse({ success: false, error: "Only POST requests are allowed." }, 405, origin);
  }
  if (origin && ALLOWED_ORIGINS.length && !ALLOWED_ORIGINS.includes(origin)) {
    return jsonResponse({ success: false, error: "Origin is not allowed." }, 403, origin);
  }
  if (!ENGINE_URL || !/^https:\/\//i.test(ENGINE_URL)) {
    return jsonResponse({ success: false, error: "Catalogue Engine HTTPS URL is not configured." }, 503, origin);
  }

  try {
    const auth = await authenticate(req);
    if ("error" in auth) return jsonResponse({ success: false, error: auth.error }, auth.status, origin);

    const contentType = req.headers.get("Content-Type") || "";
    let action: Action;
    let payload: Record<string, unknown> | FormData;

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await req.formData();
      action = String(form.get("action") || "") as Action;
      payload = form;
    } else {
      const body = await req.json();
      action = String(body?.action || "") as Action;
      payload = body?.payload && typeof body.payload === "object" ? body.payload : {};
    }

    const config = ACTIONS[action];
    if (!config) return jsonResponse({ success: false, error: "Unsupported catalogue engine action." }, 400, origin);
    const allowed = await authorizeRole(config.role, auth.user.id);
    if (!allowed) return jsonResponse({ success: false, error: "Your account is not authorized for this action." }, 403, origin);
    if (!config.key) return jsonResponse({ success: false, error: "Catalogue Engine role key is not configured." }, 503, origin);

    let upstreamBody: BodyInit | undefined;
    const headers = new Headers({ "X-Rivo-Engine-Key": config.key });

    if (payload instanceof FormData) {
      payload.delete("action");
      upstreamBody = payload;
    } else {
      headers.set("Content-Type", "application/json");
      upstreamBody = JSON.stringify(payload);
    }

    const upstream = await fetch(ENGINE_URL + config.path, {
      method: config.method,
      headers,
      body: config.method === "GET" ? undefined : upstreamBody,
      signal: AbortSignal.timeout(25_000),
    });
    const responseText = await upstream.text();
    return new Response(responseText, {
      status: upstream.status,
      headers: {
        ...corsHeaders,
        "Access-Control-Allow-Origin": origin || (ALLOWED_ORIGINS[0] || "*"),
        "Vary": "Origin",
        "Content-Type": upstream.headers.get("Content-Type") || "application/json",
      },
    });
  } catch (error) {
    console.error("Catalogue Engine proxy error:", error);
    return jsonResponse(
      { success: false, error: error instanceof Error ? error.message : "Unexpected proxy error." },
      502,
      origin,
    );
  }
});
