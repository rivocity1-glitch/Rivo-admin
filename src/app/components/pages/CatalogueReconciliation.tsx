import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, ChevronDown, Image as ImageIcon, Loader2, RefreshCw, Search, X } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type Master = {
  id: string;
  source_catalogue_id: string | null;
  name: string | null;
  brand: string | null;
  barcode: string | null;
  weight: string | null;
  image_url: string | null;
};
type VendorProduct = {
  id: string;
  name: string | null;
  brand: string | null;
  barcode: string | null;
  weight: string | null;
  universal_product_id: string | null;
  image_url: string | null;
  vendor_id: string | null;
  status: string | null;
};
type ReviewRow = VendorProduct & { currentMaster: Master | null };

const clean = (value: unknown) => String(value || "").normalize("NFKD").toLowerCase()
  .replace(/(\\d+(?:\\.\\d+)?)\\s*(grams?|gms?|gm|g)\\b/g, "$1g")
  .replace(/(\\d+(?:\\.\\d+)?)\\s*(kilograms?|kgs?|kg)\\b/g, "$1kg")
  .replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
const imageUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.find(v => typeof v === "string" && /^https?:\\/\\//i.test(v)) || null;
    if (typeof parsed === "string" && /^https?:\\/\\//i.test(parsed)) return parsed;
  } catch { /* plain URL */ }
  return /^https?:\\/\\//i.test(raw) ? raw : null;
};
const same = (a: unknown, b: unknown) => !!clean(a) && clean(a) === clean(b);
function scoreCandidate(product: VendorProduct, master: Master) {
  const pName = clean(product.name), mName = clean(master.name);
  if (!pName || !mName) return 0;
  const pBrand = clean(product.brand), mBrand = clean(master.brand);
  const pWeight = clean(product.weight), mWeight = clean(master.weight);
  const pBarcode = String(product.barcode || "").replace(/\\D/g, "");
  const mBarcode = String(master.barcode || "").replace(/\\D/g, "");
  if (pBarcode && mBarcode && pBarcode === mBarcode) return 100;
  if (pBarcode && mBarcode && pBarcode !== mBarcode) return 0;
  if (pBrand && mBrand && pBrand !== mBrand) return 0;
  if (pWeight && mWeight && pWeight !== mWeight) return 0;
  const nameExact = pName === mName;
  const pTokens = new Set(pName.split(" "));
  const mTokens = new Set(mName.split(" "));
  const overlap = [...pTokens].filter(token => mTokens.has(token)).length;
  const similarity = overlap / Math.max(pTokens.size, mTokens.size, 1);
  if (nameExact) return (pBrand && mBrand ? 92 : 84) + (pWeight && mWeight ? 3 : 0);
  if (similarity >= 0.8) return Math.round(similarity * 70) + (pBrand && mBrand ? 8 : 0) + (pWeight && mWeight ? 5 : 0);
  return 0;
}

export function CatalogueReconciliation() {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [masters, setMasters] = useState<Master[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [manualSearch, setManualSearch] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [showAllCandidates, setShowAllCandidates] = useState<Record<string, boolean>>({});
  const [hideResolved, setHideResolved] = useState(true);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setNotice("");
    try {
      const [productRows, masterRows] = await Promise.all([
        (async () => {
          const all: VendorProduct[] = [];
          for (let from = 0; ; from += 1000) {
            const { data, error } = await supabase.from("products")
              .select("id,name,brand,barcode,weight,universal_product_id,image_url,vendor_id,status")
              .range(from, from + 999);
            if (error) throw error;
            all.push(...(data || []) as VendorProduct[]);
            if (!data || data.length < 1000) break;
          }
          return all;
        })(),
        (async () => {
          const all: Master[] = [];
          for (let from = 0; ; from += 1000) {
            const { data, error } = await supabase.from("universal_products")
              .select("id,source_catalogue_id,name,brand,barcode,weight,image_url")
              .range(from, from + 999);
            if (error) throw error;
            all.push(...(data || []) as Master[]);
            if (!data || data.length < 1000) break;
          }
          return all;
        })()
      ]);
      const masterById = new Map(masterRows.map(master => [master.id, master]));
      const imageBearing = masterRows.filter(master => !!imageUrl(master.image_url));
      const needsReview = productRows
        .filter(product => !imageUrl(product.image_url))
        .map(product => ({ ...product, currentMaster: product.universal_product_id ? masterById.get(product.universal_product_id) || null : null }))
        .filter(product => !imageUrl(product.currentMaster?.image_url));
      setMasters(imageBearing);
      setRows(needsReview);
    } catch (error: any) {
      setNotice(error?.message || "Could not load catalogue reconciliation data.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const candidateMap = useMemo(() => {
    const result = new Map<string, { master: Master; score: number }[]>();
    rows.forEach(row => {
      const candidates = masters
        .filter(master => master.id !== row.universal_product_id)
        .map(master => ({ master, score: scoreCandidate(row, master) }))
        .filter(item => item.score >= 55)
        .sort((a, b) => b.score - a.score);
      result.set(row.id, candidates);
    });
    return result;
  }, [rows, masters]);

  const visibleRows = useMemo(() => rows.filter(row => {
    const text = query.trim().toLowerCase();
    if (!text) return true;
    return [row.name, row.brand, row.barcode, row.weight, row.id, row.currentMaster?.name, row.currentMaster?.source_catalogue_id]
      .some(value => String(value || "").toLowerCase().includes(text));
  }), [rows, query]);

  async function approve(row: ReviewRow, target: Master) {
    if (!imageUrl(target.image_url)) {
      setNotice("The selected master product does not have a usable canonical image.");
      return;
    }
    const mismatch = [
      row.brand && target.brand && !same(row.brand, target.brand) ? "brand differs" : "",
      row.weight && target.weight && !same(row.weight, target.weight) ? "pack size differs" : "",
      row.barcode && target.barcode && String(row.barcode).replace(/\\D/g, "") !== String(target.barcode).replace(/\\D/g, "") ? "barcode differs" : ""
    ].filter(Boolean);
    const detail = mismatch.length ? "\\n\\nWarning: " + mismatch.join(", ") + "." : "";
    const confirmed = window.confirm(
      `Link vendor listing "${row.name || "Unnamed product"}" to ${target.source_catalogue_id || "master product"} — "${target.name}" (${target.brand || "brand not set"})?\\n\\nThis changes only products.universal_product_id. Vendor name, price, stock, barcode and vendor image remain unchanged.${detail}\\n\\nConfirm only if these are the same exact product and pack variant.`
    );
    if (!confirmed) return;
    setBusyId(row.id); setNotice("");
    try {
      const { data, error } = await supabase.from("products")
        .update({ universal_product_id: target.id })
        .eq("id", row.id)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("No row was updated. Check the admin's database permissions and product ID.");

      // Save the vendor-entered name as a reusable alias when it differs from the canonical name.
      let aliasNote = "";
      if (row.name?.trim() && !same(row.name, target.name)) {
        const { data: existingAlias, error: aliasLookupError } = await supabase
          .from("universal_product_aliases")
          .select("id,universal_product_id")
          .ilike("alias", row.name.trim())
          .maybeSingle();
        if (aliasLookupError) {
          aliasNote = ` The link was saved, but the alias could not be checked: ${aliasLookupError.message}`;
        } else if (existingAlias && existingAlias.universal_product_id !== target.id) {
          aliasNote = " The link was saved, but this vendor name is already an alias for a different master product; it was not reassigned.";
        } else if (!existingAlias) {
          const { error: aliasInsertError } = await supabase.from("universal_product_aliases")
            .insert({ universal_product_id: target.id, alias: row.name.trim() });
          if (aliasInsertError) aliasNote = ` The link was saved, but the alias was not saved: ${aliasInsertError.message}`;
        }
      }
      setRows(current => current.filter(item => item.id !== row.id));
      setSelected(current => { const next = { ...current }; delete next[row.id]; return next; });
      setNotice(`Linked "${row.name}" to ${target.source_catalogue_id || target.name}.${aliasNote}`);
    } catch (error: any) {
      setNotice(error?.message || "Could not update the product link.");
    } finally {
      setBusyId(null);
    }
  }

  const totalWithCandidates = rows.filter(row => (candidateMap.get(row.id) || []).length > 0).length;

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Catalogue Reconciliation</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">Review vendor listings whose linked master product has no image. Match only identical products and pack variants; approval changes the master link, not vendor pricing, stock or name.</p>
      </div>
      <button onClick={() => void load(true)} disabled={loading || refreshing} className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-sm font-semibold"><RefreshCw size={16} className={refreshing ? "animate-spin" : ""}/> Refresh</button>
    </header>

    {notice && <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">{notice}</div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <div className="rounded-xl border bg-white p-4"><div className="text-xs text-slate-500">Listings needing image link review</div><div className="mt-1 text-2xl font-bold">{rows.length.toLocaleString()}</div></div>
      <div className="rounded-xl border bg-white p-4"><div className="text-xs text-slate-500">Listings with possible image-bearing matches</div><div className="mt-1 text-2xl font-bold">{totalWithCandidates.toLocaleString()}</div></div>
      <div className="rounded-xl border bg-white p-4"><div className="text-xs text-slate-500">Image-bearing master products searched</div><div className="mt-1 text-2xl font-bold">{masters.length.toLocaleString()}</div></div>
    </div>
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 flex gap-2"><AlertCircle size={18} className="mt-0.5 shrink-0"/><p>Suggestions are not automatic approvals. Generic products must not be linked to a branded product, and different barcodes or pack sizes require careful verification. No rows are changed until you approve an individual match.</p></div>
    <div className="rounded-xl border bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <div className="relative min-w-[220px] flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search vendor product, brand, barcode or current master" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div>
        <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={hideResolved} onChange={e => setHideResolved(e.target.checked)}/> Hide products with no candidates</label>
      </div>
      {loading ? <div className="p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 animate-spin"/>Loading catalogue records…</div> :
       visibleRows.filter(row => !hideResolved || (candidateMap.get(row.id) || []).length > 0).length === 0 ?
       <div className="p-10 text-center text-sm text-slate-500">No products need reconciliation with the current filters.</div> :
       <div className="divide-y">
        {visibleRows.filter(row => !hideResolved || (candidateMap.get(row.id) || []).length > 0).map(row => {
          const candidates = candidateMap.get(row.id) || [];
          const searchText = (manualSearch[row.id] || "").trim().toLowerCase();
          const searched = searchText ? masters.filter(master => [master.name, master.brand, master.source_catalogue_id, master.barcode, master.weight].some(value => String(value || "").toLowerCase().includes(searchText))) : [];
          const displayed = showAllCandidates[row.id] ? candidates : candidates.slice(0, 3);
          const target = masters.find(master => master.id === selected[row.id]);
          return <article key={row.id} className="grid gap-4 p-4 xl:grid-cols-[minmax(220px,1fr)_minmax(320px,1.4fr)]">
            <div className="min-w-0">
              <div className="flex items-start gap-3">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-slate-50">{imageUrl(row.image_url) ? <img src={imageUrl(row.image_url)!} className="h-full w-full object-contain" /> : <ImageIcon className="text-slate-300"/>}</div>
                <div className="min-w-0"><h3 className="font-semibold text-slate-900">{row.name || "Unnamed vendor product"}</h3><p className="text-xs text-slate-500">{row.brand || "Brand not set"} · {row.weight || "Pack size not set"}</p><p className="mt-1 break-all text-[11px] text-slate-400">Vendor ID: {row.id}</p></div>
              </div>
              <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs"><p className="font-semibold text-slate-600">Currently linked master</p><p className="mt-1">{row.currentMaster?.name || "No master product linked"}</p><p className="text-slate-500">{row.currentMaster?.source_catalogue_id || "No RC code"} · {row.currentMaster?.brand || "Brand not set"} · {row.currentMaster?.weight || "Pack size not set"}</p></div>
            </div>
            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Image-bearing master suggestions</p><span className="text-xs text-slate-400">{candidates.length} possible</span></div>
              {displayed.map(({ master, score }) => <div key={master.id} className="flex items-center gap-3 rounded-lg border p-2">
                <img src={imageUrl(master.image_url)!} alt="" className="h-14 w-14 shrink-0 rounded-md border bg-white object-contain"/>
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{master.name}</p><p className="text-xs text-slate-500">{master.source_catalogue_id || "No RC code"} · {master.brand || "Brand not set"} · {master.weight || "Pack size not set"}</p><p className="text-[11px] text-slate-400">Match score {score}/100 · {master.barcode ? `Barcode ${master.barcode}` : "No barcode"}</p></div>
                <button disabled={busyId === row.id} onClick={() => void approve(row, master)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Check size={14}/> Approve</button>
              </div>)}
              {candidates.length > 3 && <button onClick={() => setShowAllCandidates(current => ({ ...current, [row.id]: !current[row.id] }))} className="text-xs font-semibold text-emerald-700">{showAllCandidates[row.id] ? "Show fewer" : `Show all ${candidates.length} suggestions`}</button>}
              <div className="rounded-lg border border-dashed p-3">
                <p className="text-xs font-semibold text-slate-600">Search master catalogue manually</p>
                <input value={manualSearch[row.id] || ""} onChange={e => setManualSearch(current => ({ ...current, [row.id]: e.target.value }))} placeholder="Search name, brand or RC code…" className="mt-2 h-9 w-full rounded-md border px-3 text-xs"/>
                {searched.slice(0, 8).map(master => <button key={master.id} onClick={() => setSelected(current => ({ ...current, [row.id]: master.id }))} className={`mt-2 flex w-full items-center gap-2 rounded-md border p-2 text-left ${selected[row.id] === master.id ? "border-emerald-500 bg-emerald-50" : "hover:bg-slate-50"}`}>
                  <img src={imageUrl(master.image_url)!} alt="" className="h-9 w-9 rounded border bg-white object-contain"/><span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">{master.name}</span><span className="block text-[10px] text-slate-500">{master.source_catalogue_id || "No RC code"} · {master.brand || "No brand"} · {master.weight || "No pack size"}</span></span><ChevronDown size={14}/>
                </button>)}
                {target && <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-emerald-50 p-2 text-xs"><span className="truncate">Selected: {target.source_catalogue_id || target.name}</span><button onClick={() => void approve(row, target)} disabled={busyId === row.id} className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white">Confirm link</button></div>}
              </div>
            </div>
          </article>;
        })}
       </div>}
    </div>
  </section>;
}
