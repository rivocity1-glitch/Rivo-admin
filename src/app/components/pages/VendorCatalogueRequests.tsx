import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, Search, X } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type RequestRow = {
  request_id: string;
  vendor_id: string;
  vendor_product_name: string;
  brand: string | null;
  barcode: string | null;
  sku: string | null;
  pack_size: string | null;
  unit: string | null;
  product_variant: string | null;
  packaging_type: string | null;
  imported_payload: Record<string, any>;
  status: string;
  created_at: string;
};
type Master = {
  id: string;
  name: string | null;
  brand: string | null;
  barcode: string | null;
  weight: string | null;
  pack_size: string | null;
  unit: string | null;
  product_variant: string | null;
  packaging_type: string | null;
  source_catalogue_id: string | null;
};

const norm = (value: unknown) => String(value ?? "").normalize("NFKD").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
const pack = (row: {pack_size?: string | null; weight?: string | null}) => norm(row.pack_size || row.weight);
const same = (a: unknown,b: unknown) => norm(a) === norm(b);

function exactCandidate(row: RequestRow, master: Master): boolean {
  const rowBarcode = String(row.barcode || "").replace(/\D/g, "");
  const masterBarcode = String(master.barcode || "").replace(/\D/g, "");
  if (rowBarcode && masterBarcode) {
    if (rowBarcode !== masterBarcode) return false;
    if (row.brand && master.brand && !same(row.brand, master.brand)) return false;
    if (pack(row) && pack(master) && pack(row) !== pack(master)) return false;
    if (row.unit && master.unit && !same(row.unit, master.unit)) return false;
    if (row.product_variant && master.product_variant && !same(row.product_variant, master.product_variant)) return false;
    if (row.packaging_type && master.packaging_type && !same(row.packaging_type, master.packaging_type)) return false;
    return true;
  }
  return same(row.vendor_product_name, master.name)
    && !!row.brand && !!master.brand && same(row.brand, master.brand)
    && !!pack(row) && !!pack(master) && pack(row) === pack(master)
    && same(row.unit, master.unit)
    && same(row.product_variant, master.product_variant)
    && same(row.packaging_type, master.packaging_type);
}

export default function VendorCatalogueRequests() {
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [masters, setMasters] = useState<Master[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Record<string,string>>({});
  const [manual, setManual] = useState<Record<string,string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setNotice("");
    try {
      const [requestResult, masterResult] = await Promise.all([
        supabase.rpc("admin_list_vendor_catalogue_match_requests"),
        supabase.from("universal_products")
          .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,source_catalogue_id")
          .order("name").limit(5000)
      ]);
      if (requestResult.error) throw requestResult.error;
      if (masterResult.error) throw masterResult.error;
      setRequests((requestResult.data || []) as RequestRow[]);
      setMasters((masterResult.data || []) as Master[]);
    } catch (error: any) {
      setNotice(error?.message || "Could not load vendor catalogue requests. Apply the vendor catalogue review migration first.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => requests.filter(row =>
    [row.vendor_product_name,row.brand,row.barcode,row.sku,row.vendor_id]
      .some(value => String(value || "").toLowerCase().includes(query.trim().toLowerCase()))
  ), [requests,query]);

  async function decide(row: RequestRow, decision: "approve" | "reject") {
    const masterId = selected[row.request_id];
    if (decision === "approve" && !masterId) {
      setNotice("Select the correct master product before approving this request.");
      return;
    }
    const master = masters.find(item => item.id === masterId);
    if (decision === "approve" && master && !exactCandidate(row, master)) {
      const confirmed = window.confirm("The selected master does not pass the exact identity checks. Continue only if you have manually verified the product and pack. The database will still block populated brand, barcode, pack, unit, variant or packaging conflicts.");
      if (!confirmed) return;
    }
    if (decision === "reject" && !window.confirm(`Reject vendor request for "${row.vendor_product_name}"?`)) return;
    if (decision === "approve" && !window.confirm(`Approve "${row.vendor_product_name}" and create its vendor listing linked to "${master?.name}"? Vendor name, price and stock will be preserved.`)) return;

    setBusyId(row.request_id); setNotice("");
    try {
      const { data, error } = await supabase.rpc("admin_decide_vendor_catalogue_match_request", {
        p_request_id: row.request_id,
        p_decision: decision,
        p_universal_product_id: decision === "approve" ? masterId : null,
        p_review_note: null
      });
      if (error) throw error;
      setRequests(current => current.filter(item => item.request_id !== row.request_id));
      setNotice(decision === "approve"
        ? `Approved. Vendor listing ${data?.product_id || ""} is now linked to the shared catalogue.`
        : "Request rejected.");
    } catch (error: any) {
      setNotice(error?.message || "Could not process this vendor request.");
    } finally { setBusyId(null); }
  }

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p>
        <h2 className="mt-1 text-2xl font-bold text-slate-900">Vendor Catalogue Requests</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">New vendor-uploaded products stay outside the shared master catalogue until reviewed. Approving a request links the vendor's original listing name and creates its listing with the submitted price and stock.</p>
      </div>
      <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-sm font-semibold"><RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh</button>
    </header>
    {notice && <div className="rounded-xl border bg-white p-3 text-sm text-slate-700">{notice}</div>}
    <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><AlertCircle size={18} className="shrink-0"/><p>Do not approve based on name similarity alone. Verify brand, barcode, pack size, unit, product variant and packaging. If the master product does not exist, create it in Master Products first, then return here.</p></div>
    <div className="rounded-xl border bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-3">
        <div className="text-sm font-semibold">{requests.length} pending request{requests.length===1?"":"s"}</div>
        <div className="relative w-full max-w-md"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product, brand, barcode or vendor ID" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div>
      </div>
      {loading ? <div className="p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 animate-spin"/>Loading requests…</div> :
       filtered.length===0 ? <div className="p-10 text-center text-sm text-slate-500">No pending vendor catalogue requests.</div> :
       <div className="divide-y">{filtered.map(row=>{
         const auto = masters.filter(master=>exactCandidate(row,master)).slice(0,4);
         const term=(manual[row.request_id]||"").trim().toLowerCase();
         const manualResults=term?masters.filter(master=>[master.name,master.brand,master.barcode,master.source_catalogue_id].some(value=>String(value||"").toLowerCase().includes(term))).slice(0,8):[];
         const chosen=masters.find(master=>master.id===selected[row.request_id]);
         const p=row.imported_payload||{};
         return <article key={row.request_id} className="grid gap-4 p-4 xl:grid-cols-[minmax(220px,0.9fr)_minmax(320px,1.2fr)]">
           <div className="min-w-0">
             <h3 className="font-semibold text-slate-900">{row.vendor_product_name}</h3>
             <p className="mt-1 text-xs text-slate-500">{row.brand||"Brand not supplied"} · {row.pack_size||"Pack not supplied"} {row.unit||""} · {row.packaging_type||"Packaging not supplied"} · {row.product_variant||"Variant not supplied"}</p>
             <p className="mt-1 text-[11px] text-slate-400">Barcode: {row.barcode||"—"} · SKU: {row.sku||"—"} · Vendor: {row.vendor_id}</p>
             <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs">
               <span>Cost: ₹{p.costPrice??"—"}</span><span>MRP: ₹{p.mrp??"—"}</span>
               <span>Selling: ₹{p.sellingPrice??"—"}</span><span>Stock: {p.stock??0}</span>
             </div>
             <p className="mt-2 text-[11px] text-slate-400">Submitted {new Date(row.created_at).toLocaleString()}</p>
           </div>
           <div className="space-y-3">
             <div className="flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Exact candidates</p><span className="text-xs text-slate-400">{auto.length} found</span></div>
             {auto.length===0 && <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">No exact candidate. Create a master product or manually search the catalogue.</p>}
             {auto.map(master=><div key={master.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
               <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{master.name}</p><p className="text-xs text-slate-500">{master.source_catalogue_id||master.id} · {master.brand||"No brand"} · {master.pack_size||master.weight||"No pack size"} {master.unit||""} · {master.packaging_type||"No packaging"} · {master.product_variant||"No variant"}</p></div>
               <button onClick={()=>setSelected(current=>({...current,[row.request_id]:master.id}))} className="rounded-lg border px-3 py-2 text-xs font-semibold">Select</button>
             </div>)}
             <div className="rounded-lg border border-dashed p-3">
               <p className="text-xs font-semibold text-slate-600">Search master catalogue</p>
               <input value={manual[row.request_id]||""} onChange={e=>setManual(current=>({...current,[row.request_id]:e.target.value}))} placeholder="Canonical name, brand, barcode or RC code" className="mt-2 h-9 w-full rounded-md border px-3 text-xs"/>
               {manualResults.map(master=><button key={master.id} onClick={()=>setSelected(current=>({...current,[row.request_id]:master.id}))} className={`mt-2 block w-full rounded-md border p-2 text-left text-xs ${selected[row.request_id]===master.id?"border-emerald-500 bg-emerald-50":"hover:bg-slate-50"}`}><span className="font-semibold">{master.name}</span><span className="ml-2 text-slate-500">{master.brand||"No brand"} · {master.pack_size||master.weight||"No pack"} · {master.packaging_type||"No packaging"}</span></button>)}
               {chosen&&<p className="mt-2 rounded-md bg-emerald-50 p-2 text-xs text-emerald-800">Selected: {chosen.name} · {chosen.source_catalogue_id||chosen.id}</p>}
             </div>
             <div className="flex flex-wrap justify-end gap-2">
               <button disabled={busyId===row.request_id} onClick={()=>void decide(row,"reject")} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50"><X size={14}/> Reject</button>
               <button disabled={busyId===row.request_id||!chosen} onClick={()=>void decide(row,"approve")} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Check size={14}/> Approve & link</button>
             </div>
           </div>
         </article>;
       })}</div>}
    </div>
  </section>;
}
