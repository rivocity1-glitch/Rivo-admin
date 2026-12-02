import React, { useCallback, useEffect, useRef, useState } from "react";
import { Search, Plus, Pencil, Save, RefreshCw, X, Image as ImageIcon, Trash2, CheckSquare, Square, Filter } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type Category = { id: string; name: string };
type MasterProduct = {
  id: string; name: string; brand: string | null; barcode: string | null;
  category_id: string | null; pack_size: string | null; product_variant: string | null;
  unit: string | null; weight: string | null; manufacturer: string | null;
  description: string | null; image_url: string | null; status: string | null;
};
type Form = Omit<MasterProduct, "id">;
const emptyForm: Form = { name:"", brand:"", barcode:"", category_id:"", pack_size:"", product_variant:"", unit:"", weight:"", manufacturer:"", description:"", image_url:"", status:"active" };
const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100";

export default function ProductCatalogue() {
  const [products,setProducts] = useState<MasterProduct[]>([]);
  const [categories,setCategories] = useState<Category[]>([]);
  const [query,setQuery] = useState("");
  const [categoryFilter,setCategoryFilter] = useState("");
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [editing,setEditing] = useState<MasterProduct|null>(null);
  const editingIdRef = useRef<string|null>(null);
  const [modalOpen,setModalOpen] = useState(false);
  const [form,setForm] = useState<Form>({...emptyForm});
  const [saving,setSaving] = useState(false);
  const [page,setPage] = useState(0);
  const [total,setTotal] = useState(0);
  const [selected,setSelected] = useState<string[]>([]);
  const [bulkOpen,setBulkOpen] = useState(false);
  const [bulk,setBulk] = useState({brand:"",category_id:"",manufacturer:"",unit:"",status:"",image_url:""});
  const [bulkSaving,setBulkSaving] = useState(false);
  const [discovering,setDiscovering] = useState(false);
  const pageSize = 50;

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      let request = supabase.from("universal_products")
        .select("id,name,brand,barcode,category_id,pack_size,product_variant,unit,weight,manufacturer,description,image_url,status",{count:"exact"})
        .order("name").range(page*pageSize,(page+1)*pageSize-1);
      if(query.trim()) request = request.or(`name.ilike.%${query.trim()}%,brand.ilike.%${query.trim()}%,barcode.ilike.%${query.trim()}%`);
      if(categoryFilter) request = request.eq("category_id",categoryFilter);
      const {data,error,count} = await request;
      if(error) throw error;
      setProducts((data||[]) as MasterProduct[]); setTotal(count||0);
      setSelected([]);
    } catch(e:any) { setError(e?.message||"Could not load master products."); }
    finally { setLoading(false); }
  },[query,categoryFilter,page]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{(async()=>{const {data,error}=await supabase.from("product_categories").select("id,name").order("name");if(error){setError(error.message);return;}setCategories(data||[]);})();},[]);

  const startEdit = (product:MasterProduct) => {
    editingIdRef.current=product.id;
    setEditing(product); setModalOpen(true); setForm({...emptyForm,...product});
    setError(""); setNotice("");
  };
  const startNew = () => {
    editingIdRef.current=null; setEditing(null); setModalOpen(true);
    setForm({...emptyForm}); setError(""); setNotice("");
  };
  const closeModal = () => { if(saving)return; setModalOpen(false); editingIdRef.current=null; setEditing(null); setForm({...emptyForm}); setError(""); };
  const setField = (key:keyof Form,value:string) => setForm(current=>({...current,[key]:value}));
  const save = async () => {
    if(!form.name.trim()){setError("Product name is required.");return;}
    if(form.image_url?.trim()&&!/^https?:\/\//i.test(form.image_url.trim())){setError("Image address must start with http:// or https://.");return;}
    const targetId=editingIdRef.current;
    setSaving(true);setError("");setNotice("");
    try {
      const payload = {
        name:form.name.trim(), brand:form.brand?.trim()||null, barcode:form.barcode?.trim()||null,
        category_id:form.category_id||null, pack_size:form.pack_size?.trim()||null,
        product_variant:form.product_variant?.trim()||null, unit:form.unit?.trim()||null,
        weight:form.weight?.trim()||form.pack_size?.trim()||null,
        manufacturer:form.manufacturer?.trim()||null, description:form.description?.trim()||null,
        image_url:form.image_url?.trim()||null, status:form.status||"active",
        verification_status:form.image_url?.trim()?"approved":"pending",
        data_review_status:form.image_url?.trim()?"approved":"pending"
      };
      if(targetId){
        const {data,error}=await supabase.from("universal_products").update(payload).eq("id",targetId).select("id,image_url").single();
        if(error)throw error;
        if(!data?.id)throw new Error("Update did not return the edited product. Check admin permissions and product ID.");
        if((data.image_url||null)!==(payload.image_url||null))throw new Error("Product details saved, but Supabase did not confirm the image URL. Refresh and check database permissions.");
        setNotice("Master product updated. Image URL verified in the database; vendor-specific image overrides were left unchanged.");
      } else {
        const {data:created,error}=await supabase.from("universal_products").insert(payload).select("id").single();
        if(error)throw error;
        if(!created?.id)throw new Error("Product was saved but Supabase did not return its master product ID.");
        if(!payload.image_url){
          setNotice("Master product created. Searching for image options…");
          const {data:discovery,error:discoveryError}=await supabase.functions.invoke("catalogue-engine-proxy",{
            body:{action:"admin_discover_product_images",payload:{product_id:created.id,limit:6}}
          });
          if(discoveryError){
            setNotice("Master product created, but automatic image discovery could not start: "+discoveryError.message);
          }else if(discovery?.success===false){
            setNotice("Master product created, but image discovery failed: "+String(discovery.error||"Unknown error"));
          }else{
            const count=Number(discovery?.staged||0);
            setNotice("Master product created. "+count+" image candidate(s) found and sent to the Admin review queue. Check Catalogue Engine Queue before publishing.");
          }
        }else{
          setNotice("Master product created with the image URL you supplied.");
        }
      }
      setModalOpen(false); editingIdRef.current=null; setEditing(null); setForm({...emptyForm}); await load();
    } catch(e:any){setError(e?.message||"Could not save product.");}
    finally{setSaving(false);}
  };

  const deleteProducts = async (ids:string[]) => {
    if (!ids.length) return;
    const label = ids.length === 1 ? "this master product" : ids.length + " selected master products";
    const confirmed = window.confirm("Delete " + label + "? Vendor listings will be preserved but disconnected from the shared master catalogue. Their prices, stock, images and order records will remain unchanged. This action cannot be undone.");
    if (!confirmed) return;
    setError("");
    setNotice("");
    try {
      // Detach linked vendor listings first; universal_product_id is nullable.
      const { data: detached, error: detachError } = await supabase
        .from("products")
        .update({ universal_product_id: null })
        .in("universal_product_id", ids)
        .select("id");
      if (detachError) throw new Error("Could not detach linked vendor listings: " + detachError.message);

      const { error: deleteError } = await supabase
        .from("universal_products")
        .delete()
        .in("id", ids);
      if (deleteError) {
        const count = detached ? detached.length : 0;
        throw new Error("Master product deletion was blocked: " + deleteError.message + (count ? " Vendor listings were safely detached first (" + count + "); their data was preserved." : ""));
      }
      setSelected([]);
      setNotice("Deleted " + ids.length + " master product(s). Preserved and detached " + (detached ? detached.length : 0) + " vendor listing(s).");
      await load();
    } catch (e: any) {
      setError(e?.message || "Could not delete product(s).");
      await load();
    }
  };
  const toggleSelected = (id:string) => setSelected(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id]);
  const allVisibleSelected=products.length>0&&products.every(p=>selected.includes(p.id));
  const toggleAllVisible=()=>setSelected(current=>allVisibleSelected?current.filter(id=>!products.some(p=>p.id===id)):[...new Set([...current,...products.map(p=>p.id)])]);
  const selectAllMatching=async()=>{
    setLoading(true);setError("");
    try{
      const ids:string[]=[];let from=0;const batchSize=1000;
      while(true){
        let request=supabase.from("universal_products").select("id").order("name").range(from,from+batchSize-1);
        if(query.trim())request=request.or(`name.ilike.%${query.trim()}%,brand.ilike.%${query.trim()}%,barcode.ilike.%${query.trim()}%`);
        if(categoryFilter)request=request.eq("category_id",categoryFilter);
        const {data,error}=await request;if(error)throw error;
        ids.push(...(data||[]).map((item:any)=>item.id));
        if(!data||data.length<batchSize)break;
        from+=batchSize;
      }
      setSelected(ids);setNotice(`Selected all ${ids.length} products matching the current search and category filter.`);
    }catch(e:any){setError(e?.message||"Could not select all matching products.");}
    finally{setLoading(false);}
  };

  const discoverSelectedImages=async()=>{
    if(!selected.length||discovering)return;
    setDiscovering(true);setError("");setNotice("");
    let staged=0,duplicates=0,failed=0,processed=0;
    try{
      for(let offset=0;offset<selected.length;offset+=100){
        const batch=selected.slice(offset,offset+100);
        const {data,error}=await supabase.functions.invoke("catalogue-engine-proxy",{
          body:{action:"admin_discover_product_images_batch",payload:{product_ids:batch,limit_per_product:3}}
        });
        if(error)throw new Error(error.message||"Bulk image discovery request failed.");
        if(data?.success===false)throw new Error(String(data.error||"Bulk image discovery failed."));
        staged+=Number(data?.staged||0);duplicates+=Number(data?.duplicates||0);
        failed+=Number(data?.failed||0);processed+=Number(data?.processed||batch.length);
        setNotice("Image discovery running: "+processed+" / "+selected.length+" products processed; "+staged+" candidates staged.");
      }
      setNotice("Image discovery finished for "+processed+" products: "+staged+" candidates staged, "+duplicates+" duplicates, "+failed+" products/images failed or unavailable. Review candidates in Catalogue Engine Queue; nothing was auto-published.");
    }catch(e:any){setError(e?.message||"Bulk image discovery failed.");}
    finally{setDiscovering(false);}
  };

  const applyBulkEdit=async()=>{
    if(!selected.length)return;
    const payload:Record<string,string|null>={};
    if(bulk.brand.trim())payload.brand=bulk.brand.trim();
    if(bulk.category_id)payload.category_id=bulk.category_id;
    if(bulk.manufacturer.trim())payload.manufacturer=bulk.manufacturer.trim();
    if(bulk.unit.trim())payload.unit=bulk.unit.trim();
    if(bulk.status)payload.status=bulk.status;
    if(bulk.image_url.trim()){
      if(!/^https?:\/\//i.test(bulk.image_url.trim())){setError("Image address must start with http:// or https://.");return;}
      payload.image_url=bulk.image_url.trim();payload.verification_status="approved";payload.data_review_status="approved";
    }
    if(!Object.keys(payload).length){setError("Enter at least one field to update. Blank fields are left unchanged.");return;}
    setBulkSaving(true);setError("");setNotice("");
    const {data,error}=await supabase.from("universal_products").update(payload).in("id",selected).select("id");
    setBulkSaving(false);
    if(error){setError(error.message);return;}
    setBulkOpen(false);setNotice(`Updated ${data?.length??selected.length} selected master product(s).`);setBulk({brand:"",category_id:"",manufacturer:"",unit:"",status:"",image_url:""});await load();
  };

  const categoryName=(id:string|null)=>categories.find(c=>c.id===id)?.name||"—";

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Master Product Catalogue</h1><p className="mt-1 text-sm text-slate-500">Search, filter, add, edit and manage shared products and images.</p></div>
      <button onClick={startNew} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus size={16}/> Add product</button>
    </div>
    <div className="flex flex-wrap gap-2">
      <div className="relative min-w-[220px] flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>{setPage(0);setQuery(e.target.value);}} placeholder="Search product name, brand or barcode…" className={inputClass+" pl-9"}/></div>
      <div className="relative min-w-[200px]"><Filter size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><select value={categoryFilter} onChange={e=>{setPage(0);setCategoryFilter(e.target.value);}} className={inputClass+" pl-9"}><option value="">All categories</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <button onClick={()=>void load()} className="rounded-lg border bg-white px-3 text-slate-600" title="Refresh"><RefreshCw size={16}/></button>
    </div>
    {error&&<div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {notice&&<div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {selected.length>0&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3"><span className="text-sm font-semibold text-emerald-900">{selected.length} product(s) selected</span><div className="flex flex-wrap gap-2"><button disabled={discovering} onClick={()=>void discoverSelectedImages()} className="rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 disabled:opacity-50"><ImageIcon size={13} className="mr-1 inline"/>{discovering?"Discovering…":"Find missing images"}</button><button onClick={()=>setBulkOpen(true)} className="rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-800"><Pencil size={13} className="mr-1 inline"/> Bulk edit</button><button onClick={()=>void deleteProducts(selected)} className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700"><Trash2 size={13} className="mr-1 inline"/> Delete selected</button><button onClick={()=>setSelected([])} className="rounded-lg border bg-white px-3 py-2 text-xs">Clear selection</button></div></div>}
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b px-4 py-3 text-xs text-slate-500"><span>{total.toLocaleString()} master products</span><span>Page {page+1} · {pageSize} per page</span></div>
      {loading?<div className="p-10 text-center text-sm text-slate-500">Loading products…</div>:products.length===0?<div className="p-10 text-center text-sm text-slate-500">No products found.</div>:
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3"><button onClick={()=>void selectAllMatching()} title="Select every product matching the current filters"><CheckSquare size={17}/><span className="sr-only">Select all matching products</span></button></th><th className="p-3">Product</th><th className="p-3">Brand</th><th className="p-3">Category</th><th className="p-3">Pack / variant</th><th className="p-3">Barcode</th><th className="p-3">Image</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y">
      {products.map(p=><tr key={p.id} className="hover:bg-slate-50"><td className="p-3"><input type="checkbox" checked={selected.includes(p.id)} onChange={()=>toggleSelected(p.id)}/></td><td className="p-3 font-medium text-slate-800">{p.name}</td><td className="p-3">{p.brand||"—"}</td><td className="p-3">{categoryName(p.category_id)}</td><td className="p-3">{[p.pack_size||p.weight,p.product_variant,p.unit].filter(Boolean).join(" · ")||"—"}</td><td className="p-3">{p.barcode||"—"}</td><td className="p-3">{p.image_url?<img src={p.image_url} alt="" className="h-10 w-10 rounded border object-contain"/>:<span className="inline-flex items-center gap-1 text-xs text-amber-700"><ImageIcon size={14}/> Missing</span>}</td><td className="p-3"><div className="flex gap-2"><button onClick={()=>startEdit(p)} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-semibold hover:bg-slate-100"><Pencil size={13}/> Edit</button><button onClick={()=>void deleteProducts([p.id])} className="rounded-md border border-red-200 px-2 py-1.5 text-red-600 hover:bg-red-50" title="Delete product"><Trash2 size={14}/></button></div></td></tr>)}
      </tbody></table></div>}
      <div className="flex justify-between border-t p-3"><button disabled={page===0} onClick={()=>setPage(p=>Math.max(0,p-1))} className="rounded-md border px-3 py-1.5 text-xs disabled:opacity-40">Previous</button><button disabled={(page+1)*pageSize>=total} onClick={()=>setPage(p=>p+1)} className="rounded-md border px-3 py-1.5 text-xs disabled:opacity-40">Next</button></div>
    </div>
    {modalOpen&&<div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/40 p-4" onMouseDown={e=>{if(e.target===e.currentTarget)closeModal();}}><div className="mx-auto my-8 max-w-3xl rounded-2xl bg-white shadow-xl">
      <div className="flex items-center justify-between border-b p-5"><div><h2 className="text-lg font-bold">{editingIdRef.current?"Edit master product":"Add master product"}</h2><p className="text-xs text-slate-500">Changes apply to the shared catalogue, not vendor-owned image overrides.</p></div><button onClick={closeModal} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close product editor"><X size={18}/></button></div>
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {([[ "name","Product name"],["brand","Brand"],["pack_size","Pack size"],["product_variant","Variant"],["unit","Unit"],["weight","Weight"],["barcode","Barcode"],["manufacturer","Manufacturer"]] as [keyof Form,string][]).map(([key,label])=><label key={key} className="space-y-1 text-xs font-semibold text-slate-600">{label}<input value={String(form[key]||"")} onChange={e=>setField(key,e.target.value)} className={inputClass}/></label>)}
        <label className="space-y-1 text-xs font-semibold text-slate-600">Category<select value={form.category_id||""} onChange={e=>setField("category_id",e.target.value)} className={inputClass}><option value="">Uncategorised</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="space-y-1 text-xs font-semibold text-slate-600">Status<select value={form.status||"active"} onChange={e=>setField("status",e.target.value)} className={inputClass}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <label className="space-y-1 text-xs font-semibold text-slate-600 sm:col-span-2">Description<textarea value={form.description||""} onChange={e=>setField("description",e.target.value)} className={inputClass} rows={2}/></label>
        <div className="space-y-2 sm:col-span-2"><label className="block text-xs font-semibold text-slate-700">Optional image URL override</label><input value={form.image_url||""} onChange={e=>setField("image_url",e.target.value)} placeholder="Leave empty to discover image options automatically" className={inputClass}/>{form.image_url&&<img src={form.image_url} alt="Product preview" className="h-28 w-28 rounded-lg border bg-white object-contain"/>}<p className="text-[11px] text-slate-500">Leave this blank to automatically discover image options after creating the product. Images remain pending until you review and finish approval.</p></div>
      </div>
      <div className="flex justify-end gap-2 border-t p-5"><button onClick={closeModal} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={saving} onClick={()=>void save()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Save size={15}/>{saving?"Saving…":editingIdRef.current?"Update product":"Save product"}</button></div>
    </div></div>}
    {bulkOpen&&<div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/40 p-4"><div className="mx-auto my-8 max-w-xl rounded-2xl bg-white shadow-xl"><div className="flex items-center justify-between border-b p-5"><div><h2 className="text-lg font-bold">Bulk edit products</h2><p className="text-xs text-slate-500">Only non-empty fields below will be changed on {selected.length} selected products.</p></div><button onClick={()=>setBulkOpen(false)} className="rounded-lg p-2"><X size={18}/></button></div><div className="grid gap-3 p-5 sm:grid-cols-2"><label className="space-y-1 text-xs font-semibold text-slate-600">Brand<input value={bulk.brand} onChange={e=>setBulk(v=>({...v,brand:e.target.value}))} className={inputClass}/></label><label className="space-y-1 text-xs font-semibold text-slate-600">Category<select value={bulk.category_id} onChange={e=>setBulk(v=>({...v,category_id:e.target.value}))} className={inputClass}><option value="">No change</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label className="space-y-1 text-xs font-semibold text-slate-600">Manufacturer<input value={bulk.manufacturer} onChange={e=>setBulk(v=>({...v,manufacturer:e.target.value}))} className={inputClass}/></label><label className="space-y-1 text-xs font-semibold text-slate-600">Unit<input value={bulk.unit} onChange={e=>setBulk(v=>({...v,unit:e.target.value}))} className={inputClass}/></label><label className="space-y-1 text-xs font-semibold text-slate-600">Status<select value={bulk.status} onChange={e=>setBulk(v=>({...v,status:e.target.value}))} className={inputClass}><option value="">No change</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label><label className="space-y-1 text-xs font-semibold text-slate-600 sm:col-span-2">Shared image URL<input value={bulk.image_url} onChange={e=>setBulk(v=>({...v,image_url:e.target.value}))} placeholder="Optional — applies same URL to all selected products" className={inputClass}/></label></div><div className="flex justify-end gap-2 border-t p-5"><button onClick={()=>setBulkOpen(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={bulkSaving} onClick={()=>void applyBulkEdit()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{bulkSaving?"Updating…":"Apply changes"}</button></div></div></div>}
  </div>;
}
