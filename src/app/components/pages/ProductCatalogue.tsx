import React, { useCallback, useEffect, useState } from "react";
import { Search, Plus, Pencil, ExternalLink, Save, RefreshCw, X, Image as ImageIcon } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type MasterProduct = {
  id: string; name: string; brand: string | null; barcode: string | null;
  pack_size: string | null; product_variant: string | null; unit: string | null;
  weight: string | null; manufacturer: string | null; description: string | null;
  image_url: string | null; status: string | null;
};
type Form = Omit<MasterProduct, "id">;
const emptyForm: Form = { name:"", brand:"", barcode:"", pack_size:"", product_variant:"", unit:"", weight:"", manufacturer:"", description:"", image_url:"", status:"active" };
const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100";

export default function ProductCatalogue() {
  const [products,setProducts] = useState<MasterProduct[]>([]);
  const [query,setQuery] = useState("");
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [editing,setEditing] = useState<MasterProduct|null>(null);
  const [modalOpen,setModalOpen] = useState(false);
  const [form,setForm] = useState<Form>(emptyForm);
  const [saving,setSaving] = useState(false);
  const [page,setPage] = useState(0);
  const [total,setTotal] = useState(0);
  const pageSize = 50;

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      let request = supabase.from("universal_products")
        .select("id,name,brand,barcode,pack_size,product_variant,unit,weight,manufacturer,description,image_url,status",{count:"exact"})
        .order("name").range(page*pageSize,(page+1)*pageSize-1);
      if(query.trim()) request = request.or(`name.ilike.%${query.trim()}%,brand.ilike.%${query.trim()}%,barcode.ilike.%${query.trim()}%`);
      const {data,error,count} = await request;
      if(error) throw error;
      setProducts((data||[]) as MasterProduct[]); setTotal(count||0);
    } catch(e:any) { setError(e?.message||"Could not load master products."); }
    finally { setLoading(false); }
  },[query,page]);
  useEffect(()=>{void load();},[load]);

  const startEdit = (product:MasterProduct) => {
    setEditing(product);
    setModalOpen(true);
    setForm({...emptyForm,...product});
    setError(""); setNotice("");
  };
  const startNew = () => { setEditing(null); setModalOpen(true); setForm({...emptyForm}); setError(""); setNotice(""); };
  const closeModal = () => { if(saving)return; setModalOpen(false); setEditing(null); setForm({...emptyForm}); setError(""); };
  const setField = (key:keyof Form,value:string) => setForm(current=>({...current,[key]:value}));
  const save = async () => {
    if(!form.name.trim()){setError("Product name is required.");return;}
    if(form.image_url?.trim()&&!/^https?:\/\//i.test(form.image_url.trim())){setError("Image address must start with http:// or https://.");return;}
    setSaving(true);setError("");setNotice("");
    try {
      const payload = {
        name:form.name.trim(), brand:form.brand?.trim()||null, barcode:form.barcode?.trim()||null,
        pack_size:form.pack_size?.trim()||null, product_variant:form.product_variant?.trim()||null,
        unit:form.unit?.trim()||null, weight:form.weight?.trim()||form.pack_size?.trim()||null,
        manufacturer:form.manufacturer?.trim()||null, description:form.description?.trim()||null,
        image_url:form.image_url?.trim()||null, status:form.status||"active",
        verification_status:form.image_url?.trim()?"approved":"pending",
        data_review_status:form.image_url?.trim()?"approved":"pending"
      };
      if(editing){
        const {error}=await supabase.from("universal_products").update(payload).eq("id",editing.id);
        if(error)throw error;
        setNotice("Master product updated. Existing vendor-specific image overrides were not changed.");
      } else {
        const {error}=await supabase.from("universal_products").insert(payload);
        if(error)throw error;
        setNotice("Master product created.");
      }
      setModalOpen(false); setEditing(null); setForm({...emptyForm}); await load();
    } catch(e:any){setError(e?.message||"Could not save product.");}
    finally{setSaving(false);}
  };

  const imageSearch = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent([form.name,form.brand,form.pack_size,form.product_variant,"product packaging"].filter(Boolean).join(" "))}`;

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Master Product Catalogue</h1><p className="mt-1 text-sm text-slate-500">Find, edit and maintain shared products and their default images.</p></div>
      <button onClick={startNew} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus size={16}/> Add product</button>
    </div>
    <div className="flex gap-2"><div className="relative flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>{setPage(0);setQuery(e.target.value);}} placeholder="Search product name, brand or barcode…" className={inputClass+" pl-9"}/></div><button onClick={()=>void load()} className="rounded-lg border bg-white px-3 text-slate-600" title="Refresh"><RefreshCw size={16}/></button></div>
    {error&&<div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {notice&&<div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b px-4 py-3 text-xs text-slate-500"><span>{total.toLocaleString()} master products</span><span>Page {page+1} · {pageSize} per page</span></div>
      {loading?<div className="p-10 text-center text-sm text-slate-500">Loading products…</div>:products.length===0?<div className="p-10 text-center text-sm text-slate-500">No products found.</div>:
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Product</th><th className="p-3">Brand</th><th className="p-3">Pack / variant</th><th className="p-3">Barcode</th><th className="p-3">Image</th><th className="p-3">Action</th></tr></thead><tbody className="divide-y">
      {products.map(p=><tr key={p.id} className="hover:bg-slate-50"><td className="p-3 font-medium text-slate-800">{p.name}</td><td className="p-3">{p.brand||"—"}</td><td className="p-3">{[p.pack_size||p.weight,p.product_variant,p.unit].filter(Boolean).join(" · ")||"—"}</td><td className="p-3">{p.barcode||"—"}</td><td className="p-3">{p.image_url?<img src={p.image_url} alt="" className="h-10 w-10 rounded border object-contain"/>:<span className="inline-flex items-center gap-1 text-xs text-amber-700"><ImageIcon size={14}/> Missing</span>}</td><td className="p-3"><button onClick={()=>startEdit(p)} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-semibold hover:bg-slate-100"><Pencil size={13}/> Edit</button></td></tr>)}
      </tbody></table></div>}
      <div className="flex justify-between border-t p-3"><button disabled={page===0} onClick={()=>setPage(p=>Math.max(0,p-1))} className="rounded-md border px-3 py-1.5 text-xs disabled:opacity-40">Previous</button><button disabled={(page+1)*pageSize>=total} onClick={()=>setPage(p=>p+1)} className="rounded-md border px-3 py-1.5 text-xs disabled:opacity-40">Next</button></div>
    </div>
    {modalOpen&&<div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/40 p-4" onMouseDown={e=>{if(e.target===e.currentTarget)closeModal();}}><div className="mx-auto my-8 max-w-3xl rounded-2xl bg-white shadow-xl">
      <div className="flex items-center justify-between border-b p-5"><div><h2 className="text-lg font-bold">{editing?"Edit master product":"Add master product"}</h2><p className="text-xs text-slate-500">Changes apply to the shared catalogue, not vendor-owned image overrides.</p></div><button onClick={closeModal} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close product editor"><X size={18}/></button></div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {([["name","Product name"],["brand","Brand"],["pack_size","Pack size"],["product_variant","Variant"],["unit","Unit"],["weight","Weight"],["barcode","Barcode"],["manufacturer","Manufacturer"]] as [keyof Form,string][]).map(([key,label])=><label key={key} className="space-y-1 text-xs font-semibold text-slate-600">{label}<input value={String(form[key]||"")} onChange={e=>setField(key,e.target.value)} className={inputClass}/></label>)}
        <label className="space-y-1 text-xs font-semibold text-slate-600 sm:col-span-2">Description<textarea value={form.description||""} onChange={e=>setField("description",e.target.value)} className={inputClass} rows={2}/></label>
        <div className="space-y-2 sm:col-span-2"><label className="block text-xs font-semibold text-slate-700">Shared product image URL</label><div className="flex flex-wrap gap-2"><a href={imageSearch} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700"><Search size={14}/> Search Google Images <ExternalLink size={12}/></a></div><input value={form.image_url||""} onChange={e=>setField("image_url",e.target.value)} placeholder="Paste direct image address here (https://…)" className={inputClass}/>{form.image_url&&<img src={form.image_url} alt="Product preview" className="h-28 w-28 rounded-lg border bg-white object-contain"/>}<p className="text-[11px] text-slate-500">Copy the image address from the exact product image. Saving it updates the shared master image only.</p></div>
      </div>
      <div className="flex justify-end gap-2 border-t p-5"><button onClick={closeModal} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={saving} onClick={()=>void save()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Save size={15}/>{saving?"Saving…":"Save product"}</button></div>
    </div></div>}
  </div>;
}
