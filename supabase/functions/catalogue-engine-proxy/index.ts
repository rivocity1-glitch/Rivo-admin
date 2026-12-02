import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const ENGINE_URL = Deno.env.get("RIVO_CATALOGUE_ENGINE_URL")?.replace(/\/+$/, "");
const ENGINE_KEYS = {
  vendor: Deno.env.get("RIVO_ENGINE_VENDOR_KEY"),
  customer: Deno.env.get("RIVO_ENGINE_CUSTOMER_KEY"),
  admin: Deno.env.get("RIVO_ENGINE_ADMIN_KEY"),
};
const ALLOWED_ORIGINS = (Deno.env.get("RIVO_ALLOWED_ORIGINS") || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Supabase environment variables are missing.");
}
if (!ALLOWED_ORIGINS.length) {
  throw new Error("RIVO_ALLOWED_ORIGINS must contain the exact Rivo web app origins.");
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
  | "admin_match"
  | "admin_diagnostics"
  | "admin_cache_clear"
  | "admin_candidate_list"
  | "admin_candidate_file"
  | "admin_suggest_match"
  | "admin_review"
  | "admin_export"
  | "admin_collect_url"
  | "admin_collect_urls"
  | "admin_discover_product_images"
  | "admin_discover_product_images_batch"
  | "admin_upload_image"
  | "admin_upload_images"
  | "admin_archive_inspect"
  | "admin_archive_import";

interface ProxyConfig {
  role: CallerRole;
  method: "GET" | "POST";
  path: string;
  bodyMode?: "json" | "multipart" | "none";
}

function corsOrigin(origin: string) {
  if (origin && (!ALLOWED_ORIGINS.length || ALLOWED_ORIGINS.includes(origin))) return origin;
  return ALLOWED_ORIGINS[0] || "*";
}

function jsonResponse(body: Record<string, unknown>, status = 200, origin = "") {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Access-Control-Allow-Origin": corsOrigin(origin),
      "Content-Type": "application/json",
      "Vary": "Origin",
    },
  });
}

function validCandidateId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}

function resolveAction(action: Action, payload: Record<string, unknown>): ProxyConfig | null {
  const fixed: Partial<Record<Action, ProxyConfig>> = {
    vendor_match: { role: "vendor", method: "POST", path: "/api/v1/matches", bodyMode: "json" },
    vendor_match_batch: { role: "vendor", method: "POST", path: "/api/v1/matches/batch", bodyMode: "json" },
    vendor_csv_import: { role: "vendor", method: "POST", path: "/api/v1/imports/csv", bodyMode: "multipart" },
    customer_search: { role: "customer", method: "POST", path: "/api/v1/search", bodyMode: "json" },
    admin_match: { role: "admin", method: "POST", path: "/api/v1/matches", bodyMode: "json" },
    admin_diagnostics: { role: "admin", method: "GET", path: "/api/v1/diagnostics", bodyMode: "none" },
    admin_cache_clear: { role: "admin", method: "POST", path: "/api/v1/cache/clear", bodyMode: "none" },
    admin_candidate_list: { role: "admin", method: "GET", path: "/api/v1/images/candidates", bodyMode: "none" },
    admin_export: { role: "admin", method: "GET", path: "/api/v1/images/export", bodyMode: "none" },
    admin_collect_urls: { role: "admin", method: "POST", path: "/api/v1/images/collect-urls", bodyMode: "json" },
    admin_discover_product_images: { role: "admin", method: "POST", path: "/api/v1/images/discover", bodyMode: "json" },
    admin_discover_product_images_batch: { role: "admin", method: "POST", path: "/api/v1/images/discover/batch", bodyMode: "json" },
    admin_upload_image: { role: "admin", method: "POST", path: "/api/v1/images/candidates", bodyMode: "multipart" },
    admin_upload_images: { role: "admin", method: "POST", path: "/api/v1/images/candidates/batch", bodyMode: "multipart" },
    admin_archive_inspect: { role: "admin", method: "POST", path: "/api/v1/images/archives/inspect", bodyMode: "multipart" },
    admin_archive_import: { role: "admin", method: "POST", path: "/api/v1/images/archives/import", bodyMode: "multipart" },
    admin_collect_url: { role: "admin", method: "POST", path: "/api/v1/images/collect-url", bodyMode: "multipart" },
  };
  if (action === "admin_candidate_file" || action === "admin_suggest_match" || action === "admin_review") {
    const candidateId = payload.candidate_id;
    if (!validCandidateId(candidateId)) return null;
    const suffix = action === "admin_candidate_file"
      ? "/file"
      : action === "admin_suggest_match"
        ? "/suggest-match"
        : "/review";
    return {
      role: "admin",
      method: action === "admin_candidate_file" ? "GET" : "POST",
      path: `/api/v1/images/candidates/${candidateId}${suffix}`,
      bodyMode: action === "admin_review" ? "multipart" : "none",
    };
  }
  return fixed[action] || null;
}

function buildQuery(action: Action, payload: Record<string, unknown>) {
  if (action !== "admin_candidate_list") return "";
  const params = new URLSearchParams();
  const status = payload.status;
  const allowedStatuses = ["pending", "approved_for_export", "rejected", "published"];
  if (typeof status === "string" && allowedStatuses.includes(status)) params.set("status", status);
  const limit = Number(payload.limit || 100);
  params.set("limit", String(Number.isInteger(limit) ? Math.max(1, Math.min(500, limit)) : 100));
  return "?" + params.toString();
}

async function authenticate(req: Request) {
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.toLowerCase().startsWith("bearer ")) {
    return { error: "A valid Supabase Bearer token is required.", status: 401 as const };
  }
  const token = authorization.slice(7).trim();
  if (!token) return { error: "A valid Supabase Bearer token is required.", status: 401 as const };
  const { data, error } = await supabaseAuth.auth.getUser(token);
  if (error || !data.user) return { error: "Supabase session is invalid or expired.", status: 401 as const };
  return { user: data.user };
}

async function authorizeRole(role: CallerRole, authUserId: string) {
  const table = role === "vendor" ? "vendors" : role === "customer" ? "customers" : "admin_users";
  const { data, error } = await supabaseAdmin
    .from(table)
    .select(role === "admin" ? "id, role" : "id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  if (error) throw new Error(`Unable to verify ${role} account.`);
  if (role === "admin") return data?.role === "super_admin";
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
      headers: { ...CORS_HEADERS, "Access-Control-Allow-Origin": corsOrigin(origin), "Vary": "Origin" },
    });
  }
  if (req.method !== "POST") return jsonResponse({ success: false, error: "Only POST requests are allowed." }, 405, origin);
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
    let payload: Record<string, unknown>;
    let form: FormData | null = null;

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      form = await req.formData();
      action = String(form.get("proxy_action") || "") as Action;
      payload = { candidate_id: String(form.get("candidate_id") || "") };
    } else {
      const body = await req.json();
      action = String(body?.action || "") as Action;
      payload = body?.payload && typeof body.payload === "object" ? body.payload : {};
    }

    const config = resolveAction(action, payload);
    if (!config) return jsonResponse({ success: false, error: "Unsupported action or invalid candidate ID." }, 400, origin);
    if (!await authorizeRole(config.role, auth.user.id)) {
      return jsonResponse({ success: false, error: "Your account is not authorized for this action." }, 403, origin);
    }

    const engineKey = ENGINE_KEYS[config.role];
    if (!engineKey) return jsonResponse({ success: false, error: "Catalogue Engine role key is not configured." }, 503, origin);

    const query = buildQuery(action, payload);
    const headers = new Headers({ "X-Rivo-Engine-Key": engineKey });
    let upstreamBody: BodyInit | undefined;

    if (config.bodyMode === "multipart") {
      if (!form) return jsonResponse({ success: false, error: "This action requires multipart form data." }, 400, origin);
      form.delete("proxy_action");
      if (action === "admin_review") form.delete("candidate_id");
      upstreamBody = form;
    } else if (config.bodyMode === "json") {
      headers.set("Content-Type", "application/json");
      upstreamBody = JSON.stringify(payload);
    }

    const upstream = await fetch(ENGINE_URL + config.path + query, {
      method: config.method,
      headers,
      body: config.method === "GET" ? undefined : upstreamBody,
      signal: AbortSignal.timeout(action === "admin_discover_product_images" || action === "admin_discover_product_images_batch" ? 120_000 : 25_000),
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        ...CORS_HEADERS,
        "Access-Control-Allow-Origin": corsOrigin(origin),
        "Content-Type": upstream.headers.get("Content-Type") || "application/json",
        "Content-Disposition": upstream.headers.get("Content-Disposition") || "",
        "Vary": "Origin",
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
