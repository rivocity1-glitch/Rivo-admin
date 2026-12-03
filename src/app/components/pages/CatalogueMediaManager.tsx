import React,{useEffect,useMemo,useRef,useState} from "react";
import {Search,Upload,Image as ImageIcon,Loader2,Save,Plus,Trash2,CheckCircle2,ArrowLeft,ExternalLink,PackageSearch} from "lucide-react";
import {supabase} from "../../../lib/supabase";

type Master={id:string;name:string;brand:string|null;source_catalogue_id:string|null;barcode:string|null;weight:string|null;image_url:string|null;candidate_image_url?:string|null};
type Media={id?:string;image_url:string;is_primary:boolean;source?:string};
type Result={name:string;image:string;source:string;sourceUrl:string;license:string;barcode?:string;exactBarcode?:boolean};
const validUrl=(s:string)=>{
 try{const parsed=new URL(s.trim());return parsed.protocol==="http:"||parsed.protocol==="https:";}
 catch{return false;}
};
async function verifyImageUrl(url:string):Promise<void>{
 await new Promise<void>((resolve,reject)=>{
  const image=new Image();
  const timeout=window.setTimeout(()=>{image.src="";reject(new Error("Image URL timed out. Use a direct, publicly accessible image URL."));},10000);
  image.onload=()=>{window.clearTimeout(timeout);resolve();};
  image.onerror=()=>{window.clearTimeout(timeout);reject(new Error("The selected URL did not load as an image. Use a direct JPG, PNG or WebP image URL."));};
  image.src=url;
 });
}
async function compress(file:File):Promise<Blob>{
 const bitmap=await createImageBitmap(file);
 try{const scale=Math.min(1,1400/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext("2d");if(!ctx)throw new Error("Could not prepare image.");ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Image conversion failed.")),"image/webp",.82));}finally{bitmap.close();}
}
export default function CatalogueMediaManager(){
 const [products,setProducts]=useState<Master[]>([]),[query,setQuery]=useState(""),[loading,setLoading]=useState(true),[selected,setSelected]=useState<Master|null>(null);
 const [media,setMedia]=useState<Media[]>([]),[aliases,setAliases]=useState<string[]>(["","","",""]),[files,setFiles]=useState<File[]>([]),[previews,setPreviews]=useState<string[]>([]);
 const [sharedQuery,setSharedQuery]=useState(""),[sharedResults,setSharedResults]=useState<Master[]>([]),[externalQuery,setExternalQuery]=useState(""),[results,setResults]=useState<Result[]>([]);
 const [url,setUrl]=useState(""),[busy,setBusy]=useState(false),[searching,setSearching]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const fileRef=useRef<HTMLInputElement>(null);
 const load=async()=>{
  setLoading(true);setError("");
  try{const all:Master[]=[];for(let from=0;;from+=1000){const {data,error}=await supabase.from("universal_products").select("id,name,brand,source_catalogue_id,barcode,weight,image_url,candidate_image_url").order("name").range(from,from+999);if(error)throw error;all.push(...(data||[]) as Master[]);if(!data||data.length<1000)break;}setProducts(all);}
  catch(e:any){setError(e.message||"Could not load shared catalogue.");}finally{setLoading(false);}
 };
 useEffect(()=>{void load();},[]);
 const filtered=useMemo(()=>{const q=query.trim().toLowerCase();return (q?products.filter(p=>[p.name,p.brand,p.source_catalogue_id,p.barcode].some(v=>String(v||"").toLowerCase().includes(q))):products).slice(0,150);},[products,query]);
 const open=async(p:Master)=>{
  setSelected(p);setError("");setMessage("");setFiles([]);setPreviews([]);setResults([]);setUrl(p.candidate_image_url||"");
  try{
   const [{data:gallery,error:gError},{data:aliasRows,error:aError}]=await Promise.all([
    supabase.from("universal_product_images").select("id,image_url,is_primary,source").eq("universal_product_id",p.id).order("is_primary",{ascending:false}).order("created_at"),
    supabase.from("universal_product_aliases").select("alias").eq("universal_product_id",p.id)
   ]);
   if(gError)throw gError;if(aError)throw aError;
   const entries:Media[]=(gallery||[]).map((x:any)=>({id:x.id,image_url:x.image_url,is_primary:!!x.is_primary,source:x.source}));
   if(p.image_url&&!entries.some((x:any)=>x.image_url===p.image_url))entries.unshift({image_url:p.image_url,is_primary:true,source:"catalogue"}); 
   if(!p.image_url&&p.candidate_image_url)setMessage("A candidate image is available from the product import. Verify the exact pack before approving it.");
   setMedia(entries.slice(0,5));setAliases([...((aliasRows||[]).map((x:any)=>x.alias).slice(0,4)),...Array(4).fill("")].slice(0,4));
  }catch(e:any){setError(e.message||"Could not load product media and aliases.");}
 };
 const chooseFiles=(list:FileList|null)=>{
  if(!list)return;const selectedFiles=Array.from(list).slice(0,5);
  if(selectedFiles.some(f=>!["image/jpeg","image/png","image/webp"].includes(f.type)||f.size>5*1024*1024)){setError("Use JPG, JPEG or WEBP images, maximum 5MB each.");return;}
  previews.forEach(URL.revokeObjectURL);setFiles(selectedFiles);setPreviews(selectedFiles.map(URL.createObjectURL));setError("");setMessage("");
 };
 const searchShared=async()=>{
  const q=sharedQuery.trim();if(!q)return;setSearching(true);setError("");
  try{const safe=q.replace(/[%_,]/g," ");const {data,error}=await supabase.from("universal_products").select("id,name,brand,source_catalogue_id,barcode,weight,image_url").or(`name.ilike.%${safe}%,brand.ilike.%${safe}%,source_catalogue_id.ilike.%${safe}%`).not("image_url","is",null).limit(24);if(error)throw error;setSharedResults((data||[]).filter((p:any)=>validUrl(p.image_url)) as Master[]);if(!data?.length)setMessage("No image-bearing shared catalogue matches.");}catch(e:any){setError(e.message);}finally{setSearching(false);}
 };
 const searchExternal=async()=>{
  const q=externalQuery.trim()||selected?.name||"";if(!q||!selected)return;
  setSearching(true);setResults([]);setMessage("Searching product databases and image sourcesΓÇª");setError("");
  const fields="product_name,product_name_en,brands,code,image_front_url,image_url";
  const catalogs=[
   {name:"Open Food Facts",base:"https://world.openfoodfacts.org"},
   {name:"Open Products Facts",base:"https://world.openproductsfacts.org"},
   {name:"Open Beauty Facts",base:"https://world.openbeautyfacts.org"},
   {name:"Open Pet Food Facts",base:"https://world.openpetfoodfacts.org"}
  ];
  const searchCatalog=async(catalog:{name:string;base:string}):Promise<Result[]>=>{
   const endpoints:string[]=[];
   if(selected.barcode)endpoints.push(`${catalog.base}/api/v2/product/${encodeURIComponent(selected.barcode)}.json?fields=${fields}`);
   endpoints.push(`${catalog.base}/api/v2/search?${new URLSearchParams({search_terms:q,page_size:"12",fields}).toString()}`);
   for(const endpoint of endpoints){
    try{
     const response=await fetch(endpoint,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(8000)});
     if(!response.ok)continue;
     const data=await response.json();
     const products=data.product?[data.product]:(Array.isArray(data.products)?data.products:[]);
     const mapped=products.map((item:any)=>{
      const barcode=String(item.code||"").trim();
      const name=String(item.product_name||item.product_name_en||"").trim();
      const image=String(item.image_front_url||item.image_url||"").trim();
      return{name,image,source:catalog.name,sourceUrl:barcode?`${catalog.base}/product/${encodeURIComponent(barcode)}`:catalog.base,license:"Review source licence",barcode,exactBarcode:!!selected.barcode&&barcode===selected.barcode};
     }).filter((item:Result)=>item.name&&validUrl(item.image));
     if(mapped.length)return mapped;
    }catch{/* Continue with the next public product database. */}
   }
   return[];
  };
  const commons=async():Promise<Result[]>=>{try{const params=new URLSearchParams({action:"query",generator:"search",gsrsearch:q+" product packaging",gsrnamespace:"6",gsrlimit:"12",prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"500",format:"json",origin:"*"});const r=await fetch("https://commons.wikimedia.org/w/api.php?"+params,{signal:AbortSignal.timeout(9000)});if(!r.ok)return[];const d=await r.json();return Object.values(d.query?.pages||{}).map((page:any)=>{const info=page.imageinfo?.[0],meta=info?.extmetadata||{},plain=(x:any)=>String(x?.value||"").replace(/<[^>]*>/g,"").trim();return{name:String(page.title||"").replace(/^File:/,"").replace(/_/g," "),image:String(info?.thumburl||info?.url||""),source:"Wikimedia Commons",sourceUrl:String(info?.descriptionurl||""),license:[plain(meta.LicenseShortName),plain(meta.Artist)].filter(Boolean).join(" ┬╖ ")};}).filter(x=>validUrl(x.image));}catch{return[];}};
  const openverse=async():Promise<Result[]>=>{try{const params=new URLSearchParams({q,page_size:"12",mature:"false",fields:"title,creator,license,license_version,foreign_landing_url,thumbnail,url"});const r=await fetch("https://api.openverse.org/v1/images/?"+params,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(9000)});if(!r.ok)return[];const d=await r.json();return(d.results||[]).map((x:any)=>({name:String(x.title||q),image:String(x.thumbnail||x.url||""),source:"Openverse",sourceUrl:String(x.foreign_landing_url||x.url||""),license:[x.license,x.license_version].filter(Boolean).join(" ")})).filter((x:any)=>validUrl(x.image));}catch{return[];}};
  try{
   const groups=await Promise.all([...catalogs.map(searchCatalog),commons(),openverse()]);
   const seen=new Set<string>();
   const combined=groups.flat().filter(x=>{const key=x.image.split("?")[0];if(seen.has(key))return false;seen.add(key);return true;}).slice(0,24);
   const exact=combined.find(x=>x.exactBarcode);
   if(exact){setUrl(exact.image);setMessage("Exact barcode match found in "+exact.source+". Review the packaging, then save to approve it.");}
   else setMessage(combined.length?`Found ${combined.length} candidates. Verify brand, variant and pack size before approving a default image.`:"No results. Try a shorter query or paste a direct image URL.");
   setResults(combined);
  }catch(e:any){setError(e?.message||"Image search failed.");}
  finally{setSearching(false);}
 };
 useEffect(()=>{
  if(!selected||selected.image_url||media.some(item=>validUrl(item.image_url)))return;
  setExternalQuery(selected.name);
  void searchExternal();
 },[selected?.id,selected?.image_url,media.length]);
 const save=async()=>{
  if(!selected)return;setBusy(true);setError("");setMessage("");
  try{
   const uploaded:string[]=[];
   for(const file of files){const blob=await compress(file);const path=`admin-catalogue/${selected.id}/${crypto.randomUUID()}.webp`;const {error}=await supabase.storage.from("product-images").upload(path,blob,{upsert:false,contentType:"image/webp",cacheControl:"31536000"});if(error)throw error;uploaded.push(supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl);}
   const current=media.map(x=>x.image_url).filter(validUrl);
   const manual=url.trim();
   if(manual&&!validUrl(manual))throw new Error("Enter a valid http or https image URL.");
   if(manual)await verifyImageUrl(manual);
   const combined=[...(manual?[manual]:[]),...uploaded,...current].filter((v,i,a)=>a.indexOf(v)===i).slice(0,5);
   const primary=manual||combined[0]||null;
   const {data:existing,error:readError}=await supabase.from("universal_product_images").select("image_url").eq("universal_product_id",selected.id);
   if(readError)throw readError;
   const existingUrls=new Set((existing||[]).map((x:any)=>x.image_url));
   const additions=combined.filter(x=>!existingUrls.has(x));
   if(additions.length){
    const {data:authData}=await supabase.auth.getUser();
    const {error}=await supabase.from("universal_product_images").insert(additions.map(image_url=>({universal_product_id:selected.id,image_url,is_primary:false,source:"admin",created_by:authData.user?.id||null})));
    if(error)throw error;
   }
   if(primary){const {error}=await supabase.from("universal_product_images").update({is_primary:false}).eq("universal_product_id",selected.id);if(error)throw error;const {error:primaryError}=await supabase.from("universal_product_images").update({is_primary:true}).eq("universal_product_id",selected.id).eq("image_url",primary);if(primaryError)throw primaryError;}
   const previousDefault=selected.image_url||media.find(x=>x.is_primary)?.image_url||null;
   const {error:masterError}=await supabase.from("universal_products").update({image_url:primary,candidate_image_url:null,verification_status:primary?"approved":"pending",data_review_status:primary?"approved":"pending"}).eq("id",selected.id);if(masterError)throw masterError;
   // Refresh listings that inherited the old shared default, without touching
   // vendor-owned overrides (which have a different URL or a JSON image array).
   if(previousDefault&&previousDefault!==primary){
    const {error:refreshError}=await supabase.from("products").update({image_url:primary}).eq("universal_product_id",selected.id).eq("image_url",previousDefault);
    if(refreshError)throw refreshError;
   }
   if(primary){
    const {error:fillMissingError}=await supabase.from("products").update({image_url:primary}).eq("universal_product_id",selected.id).is("image_url",null);
    if(fillMissingError)throw fillMissingError;
   }
   const {data:allAliases,error:aliasReadError}=await supabase.from("universal_product_aliases").select("universal_product_id,alias");
   if(aliasReadError)throw aliasReadError;
   const wanted=[...new Set(aliases.map(x=>x.trim()).filter(Boolean))].slice(0,4);
   const conflicts=wanted.filter(alias=>(allAliases||[]).some((row:any)=>row.universal_product_id!==selected.id&&String(row.alias||"").trim().toLowerCase()===alias.toLowerCase()));
   if(conflicts.length)throw new Error(`These aliases already belong to another master product: ${conflicts.join(", ")}. Remove or rename them before saving.`);
   const existingForProduct=new Set((allAliases||[]).filter((row:any)=>row.universal_product_id===selected.id).map((row:any)=>String(row.alias||"").trim().toLowerCase()));
   const aliasAdditions=wanted.filter(alias=>!existingForProduct.has(alias.toLowerCase()));
   if(aliasAdditions.length){
    const clean=(value:string)=>value.trim().toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
    const {error:insertAliasError}=await supabase.from("universal_product_aliases").insert(aliasAdditions.map(alias=>({universal_product_id:selected.id,alias,alias_name:alias,normalized_alias:clean(alias),brand_normalized:clean(selected.brand||""),pack_normalized:clean(selected.weight||""),unit_normalized:"",variant_normalized:"",source:"admin"})));
    if(insertAliasError)throw insertAliasError;
   }
   const next={...selected,image_url:primary,candidate_image_url:null};setSelected(next);setProducts(prev=>prev.map(p=>p.id===selected.id?next:p));setMedia(combined.map(image_url=>({image_url,is_primary:image_url===primary})));setFiles([]);previews.forEach(URL.revokeObjectURL);setPreviews([]);setUrl("");setMessage("Product media and aliases saved to the shared catalogue.");
  }catch(e:any){setError(e.message||"Could not save product media.");}finally{setBusy(false);}
 };
 const selectShared=(p:Master)=>{setUrl(p.image_url||"");setMessage(`Selected the existing Rivo catalogue image from ${p.name}. Save to attach it to this product.`);};
 const googleUrl=selected?`https://www.google.com/search?tbm=isch&q=${encodeURIComponent((externalQuery||selected.name)+" product packaging")}`:"#";
 return <div className="space-y-5">
  <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="text-xs font-bold uppercase tracking-[.16em] text-emerald-700">Shared product image review</div><h1 className="mt-1 text-2xl font-bold text-slate-900">Default Product Images & Aliases</h1><p className="mt-1 text-sm text-slate-500">Review default product images, verify API suggestions and maintain alternate vendor-name aliases.</p></div><button onClick={()=>void load()} className="rounded-lg border bg-white px-3 py-2 text-sm">Refresh catalogue</button></div>
  {error&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
  {message&&<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
  <div className="grid gap-5 xl:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
   <section className="rounded-2xl border bg-white p-4 shadow-sm space-y-3"><div className="flex items-center justify-between"><h2 className="font-semibold">Shared products</h2><span className="text-xs text-slate-500">{products.length} total</span></div><div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search name, brand, RC code, barcode" className="w-full rounded-xl border py-2.5 pl-9 pr-3 text-sm outline-none focus:border-emerald-500"/></div><div className="max-h-[680px] overflow-y-auto divide-y">{loading?<div className="p-6 text-center"><Loader2 className="mx-auto animate-spin"/></div>:filtered.map(p=><button key={p.id} onClick={()=>void open(p)} className={`flex w-full items-center gap-3 p-3 text-left hover:bg-emerald-50 ${selected?.id===p.id?"bg-emerald-50 ring-1 ring-inset ring-emerald-200":""}`}><div className="h-12 w-12 shrink-0 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden">{p.image_url&&validUrl(p.image_url)?<img src={p.image_url} className="h-full w-full object-contain" alt=""/>:<PackageSearch size={20} className="text-slate-300"/>}</div><div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{p.name}</div><div className="truncate text-xs text-slate-500">{p.brand||"No brand"} ┬╖ {p.source_catalogue_id||"No RC code"}</div></div>{selected?.id===p.id&&<CheckCircle2 size={17} className="text-emerald-600"/>}</button>)}{!loading&&!filtered.length&&<div className="p-6 text-center text-sm text-slate-500">No products match this search.</div>}</div></section>
   <section className="min-w-0 rounded-2xl border bg-white p-4 sm:p-5 shadow-sm space-y-5">
    {!selected?<div className="flex min-h-[420px] flex-col items-center justify-center text-center"><ImageIcon size={42} className="text-slate-300"/><h2 className="mt-3 font-semibold text-slate-800">Select a catalogue product</h2><p className="mt-1 max-w-sm text-sm text-slate-500">Choose a product from the list to upload images, reuse an existing Rivo image or search for packaged product images.</p></div>:<>
     <div className="flex flex-wrap items-center gap-3 border-b pb-4"><div className="h-14 w-14 rounded-xl border bg-slate-50 flex items-center justify-center overflow-hidden">{selected.image_url?<img src={selected.image_url} alt="" className="h-full w-full object-contain"/>:<ImageIcon className="text-slate-300"/>}</div><div className="min-w-0 flex-1"><h2 className="font-bold text-slate-900">{selected.name}</h2><p className="text-xs text-slate-500">{selected.brand||"No brand"} ┬╖ {selected.weight||"No pack size"} ┬╖ {selected.source_catalogue_id||selected.id}</p></div><button onClick={()=>setSelected(null)} className="rounded-lg border px-3 py-2 text-xs">Close</button></div>
     <div className="space-y-3"><div className="text-xs font-bold uppercase tracking-wider text-slate-600">01 ┬╖ Product media</div><input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" multiple className="hidden" onChange={e=>chooseFiles(e.target.files)}/><button onClick={()=>fileRef.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();chooseFiles(e.dataTransfer.files);}} className="flex min-h-32 w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center hover:border-emerald-400 hover:bg-emerald-50"><Upload size={24} className="text-emerald-600"/><span className="mt-2 text-sm font-semibold">Click to upload or drop up to 5 images</span><span className="mt-1 text-xs text-slate-500">JPG, JPEG, PNG, WEBP ┬╖ Max 5MB each</span></button>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{media.map((m,i)=><div key={m.id||m.image_url} className="relative rounded-xl border bg-slate-50 p-2"><div className="flex h-28 items-center justify-center"><img src={m.image_url} alt="" className="max-h-full max-w-full object-contain"/></div>{m.is_primary&&<span className="absolute left-2 top-2 rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white">PRIMARY</span>}<div className="mt-2 truncate text-[10px] text-slate-500">{m.source||"Shared image"}</div></div>)}{previews.map((src,i)=><div key={src} className="relative rounded-xl border border-emerald-200 bg-emerald-50 p-2"><div className="flex h-28 items-center justify-center"><img src={src} alt="" className="max-h-full max-w-full object-contain"/></div><span className="mt-2 block text-[10px] font-semibold text-emerald-700">NEW IMAGE {i+1}</span></div>)}</div>
     </div>
     <div className="space-y-3 border-t pt-4"><div className="text-xs font-bold uppercase tracking-wider text-emerald-700">02 ┬╖ Choose from Rivo shared catalogue</div><div className="flex gap-2"><input value={sharedQuery} onChange={e=>setSharedQuery(e.target.value)} onKeyDown={e=>e.key==="Enter"&&void searchShared()} placeholder="Search product name, brand or RC code" className="min-w-0 flex-1 rounded-xl border px-3 py-2.5 text-sm"/><button onClick={()=>void searchShared()} disabled={searching} className="rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white">{searching?<Loader2 className="animate-spin"/>:<Search size={16}/>} Search</button></div><p className="text-xs text-slate-500">Searches existing image-bearing master products. Choosing one previews its image; Save attaches it to this product.</p>{sharedResults.length>0&&<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{sharedResults.map(p=><button key={p.id} onClick={()=>selectShared(p)} className="rounded-xl border p-2 text-left hover:border-emerald-500"><img src={p.image_url||""} alt="" className="h-24 w-full object-contain"/><span className="mt-1 block line-clamp-2 text-xs font-medium">{p.name}</span><span className="text-[10px] text-slate-500">{p.source_catalogue_id}</span></button>)}</div>}</div>
     <div className="space-y-3 border-t pt-4"><div className="text-xs font-bold uppercase tracking-wider text-emerald-700">03 ┬╖ Find a packaged product image</div><div className="flex gap-2"><input value={externalQuery} onChange={e=>setExternalQuery(e.target.value)} onKeyDown={e=>e.key==="Enter"&&void searchExternal()} placeholder="Search product name or brand" className="min-w-0 flex-1 rounded-xl border px-3 py-2.5 text-sm"/><button onClick={()=>void searchExternal()} disabled={searching} className="rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white">{searching?<Loader2 className="animate-spin"/>:<Search size={16}/>} Search</button></div><p className="text-xs text-slate-500">Searches public product databases first, then open image sources. Exact barcode matches are highlighted; verify the packaging and usage rights before approving.</p><a href={googleUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold">Google Images <ExternalLink size={13}/></a>{results.length>0&&<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{results.map((r,i)=><button key={r.image+i} onClick={()=>setUrl(r.image)} className={`rounded-xl border p-2 text-left hover:border-emerald-500 ${url===r.image?"border-emerald-500 bg-emerald-50":""}`}><img src={r.image} alt="" className="h-28 w-full rounded-lg bg-slate-50 object-contain"/><span className="mt-1 block line-clamp-2 text-xs font-semibold">{r.name}</span><span className="text-[10px] text-slate-500">{r.exactBarcode?"Exact barcode match ┬╖ ":""}{r.source} ┬╖ {r.license}</span></button>)}</div>}<div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px]"><div className="min-w-0"><label className="mb-1.5 block text-xs font-semibold text-slate-600">Selected image URL</label><input value={url} onChange={e=>setUrl(e.target.value)} placeholder="Paste direct image URL (https://ΓÇª)" className="w-full rounded-xl border px-3 py-3 text-sm focus:border-emerald-500 focus:outline-none"/><p className="mt-1.5 text-xs text-slate-500">The preview updates when you select a search result or paste an image URL.</p></div><div className="overflow-hidden rounded-xl border bg-slate-50"><div className="flex h-[260px] items-center justify-center p-3">{validUrl(url)?<img src={url} alt="Large selected product image preview" className="max-h-full max-w-full object-contain" onError={e=>{e.currentTarget.style.display="none";}}/>:<div className="text-center text-xs text-slate-400"><ImageIcon size={34} className="mx-auto mb-2 opacity-60"/>Image preview will appear here</div>}</div><div className="border-t bg-white px-3 py-2 text-center text-xs font-medium text-slate-500">Selected image preview</div></div></div></div>
     <div className="space-y-3 border-t pt-4"><div className="text-xs font-bold uppercase tracking-wider text-emerald-700">04 ┬╖ Aliases / alternate vendor names</div><p className="text-xs text-slate-500">Add up to four names vendors may use for this exact product and pack size. These help Smart Import match listings to the shared master.</p><div className="grid gap-2 sm:grid-cols-2">{aliases.map((a,i)=><input key={i} value={a} onChange={e=>setAliases(old=>old.map((v,j)=>j===i?e.target.value:v))} placeholder={`Alternate name ${i+1}`} className="rounded-xl border px-3 py-2.5 text-sm"/>)}</div></div>
     <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"><p className="text-xs text-slate-500">Existing images are retained. New uploads are added to the shared gallery (maximum 5).</p><button disabled={busy} onClick={()=>void save()} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{busy?<Loader2 className="animate-spin"/>:<Save size={16}/>} Save media & aliases</button></div>
    </>}
   </section>
  </div>
 </div>;
}
