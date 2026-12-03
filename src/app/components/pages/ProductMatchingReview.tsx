import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, Search, X } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type VendorProduct = {
  id: string; name: string | null; brand: string | null; barcode: string | null;
  weight: string | null; pack_size?: string | null; unit?: string | null;
  product_variant?: string | null; packaging_type?: string | null; universal_product_id: string | null;
  vendor_id: string | null; status: string | null;
};
type MasterProduct = {
  id: string; name: string | null; brand: string | null; barcode: string | null;
  weight: string | null; pack_size?: string | null; unit?: string | null;
  product_variant?: string | null; packaging_type?: string | null; source_catalogue_id?: string | null;
};
type Candidate = { product: MasterProduct; reason: string; exact: boolean };

const norm = (value: unknown) => String(value ?? "").normalize("NFKD").toLowerCase()
  .replace(/(\\d+(?:\\.\\d+)?)\\s*(grams?|gms?|gm|g)\\b/g, "$1g")
  .replace(/(\\d+(?:\\.\\d+)?)\\s*(kilograms?|kgs?|kg)\\b/g, "$1kg")
  .replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
const same = (a: unknown, b: unknown) => !!norm(a) && norm(a) === norm(b);
const pack = (p: { pack_size?: string | null; weight?: string | null }) => norm(p.pack_size || p.weight);
const variant = (p: { product_variant?: string | null }) => norm(p.product_variant);

function candidateFor(row: VendorProduct, master: MasterProduct, aliasMatch = false): Candidate | null {
  const rowBarcode = String(row.barcode || "").replace(/\\D/g, "");
  const masterBarcode = String(master.barcode || "").replace(/\\D/g, "");
  if (rowBarcode && masterBarcode && rowBarcode !== masterBarcode) return null;
  if (row.brand && master.brand && !same(row.brand, master.brand)) return null;
  if (pack(row) && pack(master) && pack(row) !== pack(master)) return null;
  if (row.unit && master.unit && !same(row.unit, master.unit)) return null;
  if (variant(row) && variant(master) && variant(row) !== variant(master)) return null;
  if (row.packaging_type && master.packaging_type && !same(row.packaging_type, master.packaging_type)) return null;

  const barcodeMatch = !!rowBarcode && rowBarcode === masterBarcode;
  const nameMatch = same(row.name, master.name);
  if (barcodeMatch) return { product: master, reason: "Barcode + compatible identity", exact: true };

  // Without a barcode, missing brand or pack size is not evidence of SKU identity.
  // Packaging and product variants must also match exactly (including both being blank).
  if (!nameMatch || !row.brand || !master.brand || !same(row.brand, master.brand)) return null;
  if (!pack(row) || !pack(master) || pack(row) !== pack(master)) return null;
  if (norm(row.unit) !== norm(master.unit)) return null;
  if (variant(row) !== variant(master)) return null;
  if (norm(row.packaging_type) !== norm(master.packaging_type)) return null;
  return { product: master, reason: "Canonical name + complete SKU attributes", exact: true };
}

export default function ProductMatchingReview() {
  const [vendors, setVendors] = useState<VendorProduct[]>([]);
  const [masters, setMasters] = useState<MasterProduct[]>([]);
  const [aliases, setAliases] = useState<Array<{ alias: string; universal_product_id: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [dismissed, setDismissed] = useState<string[]>([]);

  const load = useCallback(async (quiet = false) => {
    quiet ? setRefreshing(true) : setLoading(true);
    setNotice("");
    try {
      const [vendorResult, masterResult, aliasResult] = await Promise.all([
        supabase.from("products")
          .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,universal_product_id,vendor_id,status")
          .is("universal_product_id", null).order("name").limit(1000),
        supabase.from("universal_products")
          .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,source_catalogue_id")
          .order("name").limit(5000),
        supabase.from("universal_product_aliases")
          .select("alias,universal_product_id").limit(10000)
      ]);
      if (vendorResult.error) throw vendorResult.error;
      if (masterResult.error) throw masterResult.error;
      if (aliasResult.error) throw aliasResult.error;
      setVendors((vendorResult.data || []) as VendorProduct[]);
      setMasters((masterResult.data || []) as MasterProduct[]);
      setAliases((aliasResult.data || []) as Array<{ alias: string; universal_product_id: string }>);
    } catch (error: any) {
      setNotice(error?.message || "Could not load product matching queue.");
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const aliasMap = useMemo(() => {
    const map = new Map<string, string>();
    aliases.forEach(item => map.set(norm(item.alias), item.universal_product_id));
    return map;
  }, [aliases]);

  const candidates = useMemo(() => {
    const result = new Map<string, Candidate[]>();
    vendors.forEach(row => {
      const aliasTarget = aliasMap.get(norm(row.name));
      const aliasMaster = aliasTarget ? masters.find(master => master.id === aliasTarget) : undefined;
      const aliasCandidate = aliasMaster ? candidateFor(row, aliasMaster, true) : null;
      const found = masters.map(master => candidateFor(row, master)).filter((x): x is Candidate => !!x);
      if (aliasCandidate && !found.some(item => item.product.id === aliasCandidate.product.id)) found.unshift({ ...aliasCandidate, reason: "Verified alias + compatible attributes" });
      result.set(row.id, found.sort((a, b) => Number(b.exact) - Number(a.exact)));
    });
    return result;
  }, [vendors, masters, aliasMap]);

  const visible = vendors.filter(row => !dismissed.includes(row.id) &&
    [row.name, row.brand, row.barcode, row.weight, row.pack_size, row.vendor_id].some(value =>
      String(value || "").toLowerCase().includes(query.trim().toLowerCase())));

  async function approve(row: VendorProduct, target: MasterProduct) {
    const barcodeMatch = !!row.barcode && !!target.barcode &&
      String(row.barcode).replace(/\\D/g, "") === String(target.barcode).replace(/\\D/g, "");
    const mismatch = [
      row.brand && target.brand && !same(row.brand, target.brand) ? "brand mismatch" : "",
      pack(row) && pack(target) && pack(row) !== pack(target) ? "pack-size mismatch" : "",
      !barcodeMatch && norm(row.unit) !== norm(target.unit) ? "unit missing or mismatch" : "",
      barcodeMatch ? (variant(row) && variant(target) && variant(row) !== variant(target) ? "variant mismatch" : "") : (variant(row) !== variant(target) ? "variant missing or mismatch" : ""),
      barcodeMatch ? (norm(row.packaging_type) && norm(target.packaging_type) && norm(row.packaging_type) !== norm(target.packaging_type) ? "packaging type mismatch" : "") : (norm(row.packaging_type) !== norm(target.packaging_type) ? "packaging type missing or mismatch" : ""),
      row.barcode && target.barcode && !barcodeMatch ? "barcode mismatch" : "",
      !barcodeMatch && (!row.brand || !target.brand) ? "brand missing" : "",
      !barcodeMatch && (!pack(row) || !pack(target)) ? "pack size missing" : ""
    ].filter(Boolean);
    if (mismatch.length) {
      setNotice("Cannot approve this match: " + mismatch.join(", ") + ". Different product identities must remain separate.");
      return;
    }
    if (!window.confirm(`Link "${row.name}" to "${target.name}" (${target.source_catalogue_id || target.id})? This updates only the vendor listing's master-product link. Vendor name, price and stock remain unchanged.`)) return;
    setBusyId(row.id); setNotice("");
    try {
      const { data, error } = await supabase.from("products")
        .update({ universal_product_id: target.id }).eq("id", row.id).is("universal_product_id", null)
        .select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Listing was not updated. It may have been linked already or access was denied.");

      let aliasMessage = "";
      const alias = String(row.name || "").trim();
      if (alias && !same(alias, target.name)) {
        const existing = aliases.find(item => norm(item.alias) === norm(alias));
        if (existing && existing.universal_product_id !== target.id) {
          aliasMessage = " The alias already belongs to another master product and was not changed.";
        } else if (!existing) {
          const { error: aliasError } = await supabase.from("universal_product_aliases")
            .insert({ universal_product_id: target.id, alias });
          if (aliasError && aliasError.code !== "23505") aliasMessage = " Link saved, but alias save failed: " + aliasError.message;
          else setAliases(current => [...current, { alias, universal_product_id: target.id }]);
        }
      }
      setVendors(current => current.filter(item => item.id !== row.id));
      setNotice(`Linked "${row.name}" to "${target.name}".${aliasMessage}`);
    } catch (error: any) {
      setNotice(error?.message || "Could not approve product match.");
    } finally { setBusyId(null); }
  }

  const withMatches = vendors.filter(row => (candidates.get(row.id) || []).length > 0).length;
  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Product Matching Review</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">Review unlinked vendor listings against the shared master catalogue. Only exact identity matches are suggested; approval links the listing and safely learns a new alias.</p>
      </div>
      <button onClick={() => void load(true)} disabled={loading || refreshing} className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-sm font-semibold"><RefreshCw size={16} className={refreshing ? "animate-spin" : ""}/> Refresh</button>
    </header>
    {notice && <div className="rounded-xl border bg-white p-3 text-sm text-slate-700">{notice}</div>}
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Unlinked vendor listings loaded</p><p className="mt-1 text-2xl font-bold">{vendors.length.toLocaleString()}</p></div>
      <div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Listings with exact candidates</p><p className="mt-1 text-2xl font-bold">{withMatches.toLocaleString()}</p></div>
      <div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Master products searched</p><p className="mt-1 text-2xl font-bold">{masters.length.toLocaleString()}</p></div>
    </div>
    <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><AlertCircle size={18} className="shrink-0"/><p>Fuzzy name similarity is intentionally not used to auto-suggest matches. Missing identity fields are not treated as proof. Different pack sizes, units, brands, variants or conflicting barcodes block approval.</p></div>
    <div className="rounded-xl border bg-white">
      <div className="border-b p-3"><div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search unlinked vendor product, brand, barcode or vendor ID" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div></div>
      {loading ? <div className="p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 animate-spin"/>Loading matching queue…</div> :
        visible.length === 0 ? <div className="p-10 text-center text-sm text-slate-500">No unlinked vendor listings match this search.</div> :
        <div className="divide-y">{visible.map(row => {
          const found = candidates.get(row.id) || [];
          const manualQuery = (manual[row.id] || "").trim().toLowerCase();
          const manualResults = manualQuery ? masters.filter(master => [master.name, master.brand, master.barcode, master.source_catalogue_id].some(value => String(value || "").toLowerCase().includes(manualQuery))).slice(0, 6) : [];
          const target = masters.find(master => master.id === selected[row.id]);
          return <article key={row.id} className="grid gap-4 p-4 xl:grid-cols-[minmax(220px,1fr)_minmax(320px,1.4fr)]">
            <div className="min-w-0"><h3 className="font-semibold text-slate-900">{row.name || "Unnamed vendor product"}</h3>
              <p className="text-xs text-slate-500">{row.brand || "Brand not set"} · {row.pack_size || row.weight || "Pack size not set"} {row.unit || ""} · {row.packaging_type || "Packaging not set"} · {row.product_variant || "No product variant"}</p>
              <p className="mt-1 text-[11px] text-slate-400">Barcode: {row.barcode || "Not supplied"} · Vendor: {row.vendor_id || "Unknown"}</p>
              <p className="mt-1 break-all text-[11px] text-slate-400">Listing ID: {row.id}</p>
              {aliasMap.has(norm(row.name)) && <p className="mt-2 inline-block rounded bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">Alias already recognized</p>}
              <button onClick={() => setDismissed(current => [...current, row.id])} className="mt-3 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"><X size={13}/> Hide for this session</button>
            </div>
            <div className="space-y-3">
              <div className="flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Exact master matches</p><span className="text-xs text-slate-400">{found.length} found</span></div>
              {found.length === 0 && <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">No safe exact match. Keep this listing unlinked until the master catalogue is reviewed or completed.</p>}
              {found.slice(0, 5).map(candidate => <div key={candidate.product.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{candidate.product.name}</p><p className="text-xs text-slate-500">{candidate.product.source_catalogue_id || candidate.product.id} · {candidate.product.brand || "No brand"} · {candidate.product.pack_size || candidate.product.weight || "No pack size"} {candidate.product.unit || ""} · {candidate.product.packaging_type || "Packaging not set"} · {candidate.product.product_variant || "No product variant"}</p><p className="text-[11px] text-emerald-700">{candidate.reason}</p></div>
                <button disabled={busyId === row.id} onClick={() => void approve(row, candidate.product)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Check size={14}/> Approve link</button>
              </div>)}
              <div className="rounded-lg border border-dashed p-3"><p className="text-xs font-semibold text-slate-600">Manual master search</p>
                <input value={manual[row.id] || ""} onChange={e => setManual(current => ({ ...current, [row.id]: e.target.value }))} placeholder="Search canonical name, brand, barcode or RC code" className="mt-2 h-9 w-full rounded-md border px-3 text-xs"/>
                {manualResults.map(master => <button key={master.id} onClick={() => setSelected(current => ({ ...current, [row.id]: master.id }))} className={`mt-2 block w-full rounded-md border p-2 text-left text-xs ${selected[row.id] === master.id ? "border-emerald-500 bg-emerald-50" : "hover:bg-slate-50"}`}><span className="font-semibold">{master.name}</span><span className="ml-2 text-slate-500">{master.brand || "No brand"} · {master.pack_size || master.weight || "No pack size"} · {master.packaging_type || "Packaging not set"}</span></button>)}
                {target && <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-emerald-50 p-2 text-xs"><span className="truncate">Selected: {target.name}</span><button disabled={busyId === row.id} onClick={() => void approve(row, target)} className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white">Confirm link</button></div>}
              </div>
            </div>
          </article>;
        })}</div>}
    </div>
  </section>;
}
