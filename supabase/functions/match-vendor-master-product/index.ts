import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function norm(value: unknown): string {
  return String(value ?? "").normalize("NFKD").toLowerCase()
    .replace(/(\d+(?:\.\d+)?)\s*(millilit(?:er|re)s?|ml)\b/g, "$1ml")
    .replace(/(\d+(?:\.\d+)?)\s*(lit(?:er|re)s?|ltr|l)\b/g, (_, n) => `${Number(n) * 1000}ml`)
    .replace(/(\d+(?:\.\d+)?)\s*(kilograms?|kgs?|kg)\b/g, (_, n) => `${Number(n) * 1000}g`)
    .replace(/(\d+(?:\.\d+)?)\s*(grams?|gms?|gm|g)\b/g, "$1g")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}
function packNorm(value: unknown): string {
  const raw = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");
  const match = raw.match(/^([0-9]+(?:\.[0-9]+)?)(ml|milliliter|milliliters|millilitre|millilitres|l|ltr|liter|litre|g|gm|gms|gram|grams|kg|kgs|kilogram|kilograms)$/);
  if (!match) return raw;
  let amount = Number(match[1]);
  let unit = match[2];
  if (["l", "ltr", "liter", "litre"].includes(unit)) { amount *= 1000; unit = "ml"; }
  if (["kg", "kgs", "kilogram", "kilograms"].includes(unit)) { amount *= 1000; unit = "g"; }
  if (["gm", "gms", "gram", "grams"].includes(unit)) unit = "g";
  return `${amount}${unit}`;
}
function same(a: unknown, b: unknown): boolean {
  return !!norm(a) && norm(a) === norm(b);
}
function cleanImage(value: unknown): string | null {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Authentication required" }, 401);
    const { data: auth, error: authError } = await authClient.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Invalid or expired session" }, 401);

    const { data: vendor, error: vendorError } = await db.from("vendors")
      .select("id").eq("auth_user_id", auth.user.id).maybeSingle();
    if (vendorError || !vendor) return json({ error: "Vendor account not found" }, 403);

    const body = await req.json();
    const name = String(body?.name ?? "").trim();
    const brand = String(body?.brand ?? "").trim();
    const packSize = String(body?.pack_size ?? body?.weight ?? "").trim();
    const unit = String(body?.unit ?? "").trim();
    const packagingType = String(body?.packaging_type ?? body?.product_variant ?? "").trim();
    const barcode = String(body?.barcode ?? "").replace(/\s+/g, "");
    if (name.length < 3) return json({ status: "unmatched", candidates: [], reason: "Enter a longer product name." });
    if (!brand || !packSize || !packagingType) {
      return json({ status: "review", candidates: [], reason: "Add brand, pack size and packaging type to verify an exact SKU." });
    }

    let masters: any[] = [];
    const searchTerm = name.replace(/[%_,]/g, " ").slice(0, 80);
    const { data: direct, error: directError } = await db.from("universal_products")
      .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,image_url,status")
      .ilike("name", `%${searchTerm}%`).eq("status", "active").limit(60);
    if (directError) throw directError;
    masters = direct || [];

    const { data: aliasRows, error: aliasError } = await db.from("universal_product_aliases")
      .select("universal_product_id").eq("normalized_alias", norm(name)).limit(20);
    if (aliasError) throw aliasError;
    const aliasIds = [...new Set((aliasRows || []).map((row: any) => row.universal_product_id).filter(Boolean))];
    if (aliasIds.length) {
      const { data: aliasMasters, error: aliasMasterError } = await db.from("universal_products")
        .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,image_url,status")
        .in("id", aliasIds).eq("status", "active");
      if (aliasMasterError) throw aliasMasterError;
      masters = [...masters, ...(aliasMasters || [])];
    }

    const unique = [...new Map(masters.map((m) => [m.id, m])).values()];
    const candidates = unique.map((m) => {
      const masterPack = m.pack_size || m.weight || "";
      const nameMatch = same(name, m.name) || aliasIds.includes(m.id);
      const brandMatch = same(brand, m.brand);
      const packMatch = packNorm(packSize) === packNorm(masterPack);
      const unitMatch = !m.unit || !unit || same(unit, m.unit);
      const packagingMatch = same(packagingType, m.packaging_type || m.product_variant);
      const barcodeMatch = !!barcode && !!m.barcode && barcode === String(m.barcode).replace(/\s+/g, "");
      const identityCompatible = brandMatch && packMatch && unitMatch && packagingMatch;
      const exact = identityCompatible && (nameMatch || barcodeMatch);
      const score = [nameMatch, brandMatch, packMatch, unitMatch, packagingMatch].filter(Boolean).length;
      return {
        id: m.id, name: m.name, brand: m.brand, pack_size: masterPack,
        unit: m.unit, packaging_type: m.packaging_type || m.product_variant,
        image_url: cleanImage(m.image_url), exact, score, barcode_match: barcodeMatch,
      };
    }).filter((m) => m.score >= 3 || m.barcode_match)
      .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score)
      .slice(0, 8);

    const exact = candidates.filter((candidate) => candidate.exact);
    if (exact.length === 1) return json({ status: "exact", match: exact[0], candidates });
    if (exact.length > 1) return json({ status: "review", candidates, reason: "More than one catalogue record matches. Select manually." });
    return json({ status: candidates.length ? "review" : "unmatched", candidates,
      reason: candidates.length ? "Similar catalogue products found, but SKU identity is not exact." : "No matching master product found." });
  } catch (error) {
    console.error("match-vendor-master-product failed", error);
    return json({ error: error instanceof Error ? error.message : "Product matching failed" }, 500);
  }
});
