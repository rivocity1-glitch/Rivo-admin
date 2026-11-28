import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PackageSearch, RefreshCw, Search, Save, X, FileSpreadsheet } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type MasterProduct = { id:string; source_catalogue_id:string|null; name:string|null; brand:string|null; category_id:string|null; barcode:string|null; manufacturer:string|null; unit:string|null; weight:string|null; description?:string|null; status:string|null; image_url:string|null };
type Category = {id:string;name:string};
type Alias = { id:string; universal_product_id:string; alias:string };
const errorText=(e:any)=>e?.message||"Something went wrong.";
const csvRows=(text:string)=>{
 const source=text.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
 if(!source.trim())throw new Error("The selected CSV file is empty.");
 // Detect comma, semicolon or tab separators from the first non-empty record.
 const firstLine=source.split(/\r?\n/).find(line=>line.trim())||"";
 const counts=[",",";","\t"].map(delimiter=>{
  let quoted=false,count=0;
  for(let i=0;i<firstLine.length;i++){const ch=firstLine[i];if(ch==='"'&&firstLine[i+1]==='"'&&quoted){i++;continue;}if(ch==='"')quoted=!quoted;else if(ch===delimiter&&!quoted)count++;}
  return count;
 });
 const delimiter=[",",";","\t"][counts.indexOf(Math.max(...counts))];
 const rows:string[][]=[];let row:string[]=[];let cell="";let quoted=false;
 for(let i=0;i<source.length;i++){
  const ch=source[i],next=source[i+1];
  if(ch==='"'&&quoted&&next==='"'){cell+='"';i++;}
  else if(ch==='"'){quoted=!quoted;}
  else if(ch===delimiter&&!quoted){row.push(cell.trim());cell="";}
  else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&next==="\n")i++;row.push(cell.trim());if(row.some(v=>v.trim()))rows.push(row);row=[];cell="";}
  else cell+=ch;
 }
 if(quoted)throw new Error("CSV contains an unclosed quotation mark. Re-save it as CSV UTF-8 and try again.");
 row.push(cell.trim());if(row.some(v=>v.trim()))rows.push(row);
 if(rows.length<2)throw new Error("CSV must contain a header row and at least one product row.");
 const normalize=(value:string)=>value.replace(/^\uFEFF/,"").trim().toLowerCase().replace(/\([^)]*\)/g,"").replace(/[＊*]/g,"").replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"");
 const headers=rows[0].map(normalize);
 const hasDirectName=headers.some(h=>["name","product_name","productname","product_title","item","item_name","itemname","item_description","name_of_product"].includes(h));
 const isVendorPortalLegacyLayout=!hasDirectName&&headers.includes("vendor_category")&&headers.includes("product_category")&&headers.includes("subcategory")&&headers.includes("variant");
 const aliases:Record<string,string>={"product":"name","product_name":"name","productname":"name","product_title":"name","item":"name","item_name":"name","itemname":"name","item_description":"name","name_of_product":"name","product_name_required":"name","category":"category_id","category_name":"category_id","product_category":"product_category_label","vendor_category":"category_id","pack_size":"weight","size":"weight","barcode_ean":"barcode","ean":"barcode","brand_name":"brand","manufacturer_name":"manufacturer","unit_of_measure":"unit","hsn":"hsn_code","batch_no":"batch_number"};
 const keys=headers.map(h=>isVendorPortalLegacyLayout&&h==="subcategory"?"name":aliases[h]||h);
 if(!keys.includes("name"))throw new Error("Could not identify the product-name column. This file must contain Product Name / Item Name, or the Vendor Portal legacy columns Vendor Category, Product Category, Subcategory and Variant. Detected: "+(headers.filter(Boolean).join(", ")||"(none)")+".");
 return rows.slice(1).map((values,index)=>{
  const record:Record<string,string>={};
  keys.forEach((key,i)=>{if(key)record[key]=(values[i]||"").trim();});
  if(!Object.values(record).some(v=>v))return null;
  (record as any).__row=index+2;
  return record;
 }).filter(Boolean) as (Record<string,string>&{__row:number})[];
};

export function ProductCatalogue(){
 const [masters,setMasters]=useState<MasterProduct[]>([]);
 const [aliases,setAliases]=useState<Alias[]>([]);
 const [query,setQuery]=useState("");
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [editing,setEditing]=useState<MasterProduct|null>(null);
 const [isCreating,setIsCreating]=useState(false);
 const [csvImageStep,setCsvImageStep]=useState(false);
 const [aliasText,setAliasText]=useState("");
 const [bulkFile,setBulkFile]=useState<File|null>(null);
 const [showBulk,setShowBulk]=useState(false);
 const [categories,setCategories]=useState<Category[]>([]);
 const [masterForm,setMasterForm]=useState({name:"",brand:"",category_id:"",barcode:"",manufacturer:"",weight:"",unit:"",description:""});
 const [imageQuery,setImageQuery]=useState("");
 const [imageResults,setImageResults]=useState<Array<{name:string;image:string;source:string;sourceUrl:string;license:string}>>([]);
 const [imageBusy,setImageBusy]=useState(false);
 const [directImageUrl,setDirectImageUrl]=useState("");
 const [imageNotice,setImageNotice]=useState("");

 const load=useCallback(async()=>{
  setLoading(true);setNotice("");
  try{
   const [m,a,cat]=await Promise.all([
    supabase.from("universal_products").select("id,source_catalogue_id,name,brand,category_id,barcode,manufacturer,unit,weight,description,status,image_url").order("name"),
    supabase.from("universal_product_aliases").select("id,universal_product_id,alias").order("alias"),
    supabase.from("product_categories").select("id,name").order("name")
   ]);
   if(m.error)throw m.error;if(cat.error)throw cat.error;
   const aliasTableMissing=!!a.error&&(a.error.code==="42P01"||a.error.code==="PGRST205"||a.error.message?.toLowerCase().includes("not found"));
   if(a.error&&!aliasTableMissing)throw a.error;
   if(aliasTableMissing)setNotice("Catalogue loaded, but aliases are unavailable: apply supabase/migrations/202611170001_universal_product_aliases.sql in Supabase SQL Editor.");
   setMasters(m.data||[]);setAliases(a.error?[]:a.data||[]);setCategories(cat.data||[]);
  }catch(e){setNotice(errorText(e));}finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load();},[load]);

 const filteredMasters=useMemo(()=>masters.filter(p=>[p.source_catalogue_id,p.name,p.brand,p.barcode,p.manufacturer,p.weight].some(v=>(v||"").toLowerCase().includes(query.toLowerCase().trim()))),[masters,query]);
 const currentAliases=editing?aliases.filter(a=>a.universal_product_id===editing.id):[];

 function openEdit(p:MasterProduct){setIsCreating(false);setEditing(p);setMasterForm({name:p.name||"",brand:p.brand||"",category_id:p.category_id||"",barcode:p.barcode||"",manufacturer:p.manufacturer||"",weight:p.weight||"",unit:p.unit||"",description:p.description||""});setAliasText(aliases.filter(a=>a.universal_product_id===p.id).map(a=>a.alias).join("\n"));setImageQuery(p.name||"");setImageResults([]);setDirectImageUrl(p.image_url||"");setImageNotice("");setNotice("");}

 function openCreate(){
  setIsCreating(true);
  setEditing({id:"",source_catalogue_id:null,name:"",brand:null,category_id:null,barcode:null,manufacturer:null,unit:null,weight:null,description:"",status:"active",image_url:null});
  setMasterForm({name:"",brand:"",category_id:"",barcode:"",manufacturer:"",weight:"",unit:"",description:""});
  setAliasText("");setImageQuery("");setImageResults([]);setDirectImageUrl("");setImageNotice("");setNotice("");
 }
 async function importBulk(){
  if(!bulkFile)return;setBusy(true);setNotice("");
  try{
   if(!/\.csv$/i.test(bulkFile.name)&&bulkFile.type!=="text/csv"&&bulkFile.type!=="application/vnd.ms-excel")throw new Error("Please select a .csv file.");
   const records=csvRows(await bulkFile.text());
   const missing=records.filter(r=>!String(r.name||"").trim());
   if(missing.length)throw new Error(`Missing product name in CSV row(s): ${missing.slice(0,10).map(r=>r.__row).join(", ")}${missing.length>10?"…":""}.`);
   // Vendor Portal CSVs contain vendor-only pricing and stock columns. They are intentionally ignored here.

   // Accept either a category UUID or an existing category name.
   const {data:categoryRows,error:categoryError}=await supabase.from("product_categories").select("id,name");
   if(categoryError)throw new Error(`Could not validate categories: ${categoryError.message}`);
   const normalizeCategory=(v:string)=>v.trim().toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
   const categoryByName=new Map((categoryRows||[]).map((v:any)=>[normalizeCategory(String(v.name)),v.id]));
   const categoryIds=new Set((categoryRows||[]).map((v:any)=>String(v.id)));
   const categoryAliases:Record<string,string[]>={pharmacy:["medical"],"pet store":["pet supplies"],"general store":["home and kitchen","grocery"],"beauty cosmetics":["personal care"]};
   const unmappedCategories=new Set<string>();
   const payload=records.map(r=>{
    const categoryCandidates=[String(r.category_id||"").trim(),String(r.product_category_label||"").trim()].filter(Boolean);
    let categoryId:string|null=null;
    let categoryValue="";
    for(const candidate of categoryCandidates){
     categoryValue=candidate;
     categoryId=categoryIds.has(candidate)?candidate:categoryByName.get(normalizeCategory(candidate))||null;
     if(!categoryId){
      for(const alias of categoryAliases[normalizeCategory(candidate)]||[]){categoryId=categoryByName.get(normalizeCategory(alias))||null;if(categoryId)break;}
     }
     if(categoryId)break;
    }
    if(!categoryId&&categoryValue)unmappedCategories.add(categoryValue);
    const manufacturer=String(r.manufacturer||"").trim()||null;
    const p:any={name:String(r.name).trim(),brand:String(r.brand||"").trim()||manufacturer,category_id:categoryId,barcode:String(r.barcode||"").trim()||null,manufacturer,unit:String(r.unit||"").trim()||null,weight:String(r.weight||"").trim()||String(r.variant||"").trim()||null,status:"active"};
    if(r.description)p.description=String(r.description).trim();
    return p;
   });
   const existingKeys=new Set(masters.map(p=>p.barcode?`barcode:${p.barcode.trim().toLowerCase()}`:`name:${(p.name||"").trim().toLowerCase()}|brand:${(p.brand||"").trim().toLowerCase()}|weight:${(p.weight||"").trim().toLowerCase()}`));
   const seen=new Set<string>();
   const unique=payload.filter(p=>{
    const key=p.barcode?`barcode:${p.barcode.toLowerCase()}`:`name:${p.name.toLowerCase()}|brand:${(p.brand||"").toLowerCase()}|weight:${(p.weight||"").toLowerCase()}`;
    if(existingKeys.has(key)||seen.has(key))return false;seen.add(key);return true;
   });
   if(!unique.length)throw new Error("No new products to import. All rows appear to match existing products by barcode or name + brand + pack size.");
   for(let i=0;i<unique.length;i+=100){
    const {data,error}=await supabase.from("universal_products").insert(unique.slice(i,i+100)).select("id,source_catalogue_id,name,brand,category_id,barcode,manufacturer,unit,weight,description,status,image_url");
    if(error)throw new Error(`Import stopped at batch ${Math.floor(i/100)+1}: ${error.message}`);
    if(i===0&&data?.length){const first=data[0] as MasterProduct;setEditing(first);setIsCreating(false);setMasterForm({name:first.name||"",brand:first.brand||"",category_id:first.category_id||"",barcode:first.barcode||"",manufacturer:first.manufacturer||"",weight:first.weight||"",unit:first.unit||"",description:first.description||""});setAliasText("");setImageQuery(first.name||"");setDirectImageUrl("");setImageResults([]);setCsvImageStep(true);}
   }
   const categoryNote=unmappedCategories.size? ` Category not matched (left blank): ${[...unmappedCategories].slice(0,6).join(", ")}.`:"";
   setNotice(`Imported ${unique.length} master products. Skipped ${payload.length-unique.length} possible duplicates. Images were left blank for manual upload.${categoryNote}`);
   setBulkFile(null);setShowBulk(false);await load();
  }catch(e){setNotice(errorText(e));}finally{setBusy(false);}
 }


 async function searchInternetImages(){
  const query=(imageQuery||masterForm.name).trim();if(!query){setImageNotice("Enter a product name first.");return;}
  setImageBusy(true);setImageNotice("Searching product databases and image libraries…");setImageResults([]);
  const catalogs=[{name:"Open Food Facts",base:"https://world.openfoodfacts.org"},{name:"Open Products Facts",base:"https://world.openproductsfacts.org"},{name:"Open Beauty Facts",base:"https://world.openbeautyfacts.org"},{name:"Open Pet Food Facts",base:"https://world.openpetfoodfacts.org"}];
  const fields="product_name,product_name_en,brands,code,image_front_url,image_url";
  const searchCatalog=async(cat:{name:string;base:string})=>{for(const endpoint of [`${cat.base}/api/v2/search?${new URLSearchParams({search_terms:query,page_size:"12",fields})}`,`${cat.base}/cgi/search.pl?${new URLSearchParams({search_terms:query,search_simple:"1",action:"process",json:"1",page_size:"12",fields})}`]){try{const res=await fetch(endpoint,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(7000)});if(!res.ok)continue;const data=await res.json();const rows=(Array.isArray(data.products)?data.products:[]).map((p:any)=>({name:String(p.product_name||p.product_name_en||query),image:String(p.image_front_url||p.image_url||""),source:cat.name,sourceUrl:p.code?`https://world.openfoodfacts.org/product/${encodeURIComponent(String(p.code))}`:cat.base,license:"Check source terms"})).filter((x:any)=>/^https?:\/\//i.test(x.image));if(rows.length)return rows;}catch{}}return[];};
  const commons=async()=>{try{const params=new URLSearchParams({action:"query",generator:"search",gsrsearch:query+" product packaging",gsrnamespace:"6",gsrlimit:"20",prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"500",format:"json",origin:"*"});const res=await fetch("https://commons.wikimedia.org/w/api.php?"+params,{signal:AbortSignal.timeout(8000)});if(!res.ok)return[];const data=await res.json();return Object.values(data.query?.pages||{}).map((p:any)=>{const info=p.imageinfo?.[0],meta=info?.extmetadata||{},plain=(v:any)=>String(v?.value||"").replace(/<[^>]*>/g,"").trim();return{name:String(p.title||"").replace(/^File:/,"").replace(/_/g," "),image:String(info?.thumburl||info?.url||""),source:"Wikimedia Commons",sourceUrl:String(info?.descriptionurl||""),license:[plain(meta.LicenseShortName),plain(meta.Artist)].filter(Boolean).join(" · ")};}).filter((x:any)=>/^https?:\/\//i.test(x.image));}catch{return[];}};
  const openverse=async()=>{try{const params=new URLSearchParams({q:query,page_size:"20",mature:"false",fields:"title,creator,license,license_version,foreign_landing_url,thumbnail,url"});const res=await fetch("https://api.openverse.org/v1/images/?"+params,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(8000)});if(!res.ok)return[];const data=await res.json();return(Array.isArray(data.results)?data.results:[]).map((p:any)=>({name:String(p.title||query),image:String(p.thumbnail||p.url||""),source:"Openverse",sourceUrl:String(p.foreign_landing_url||p.url||""),license:[String(p.license||"").toUpperCase(),String(p.license_version||"")].filter(Boolean).join(" ")})).filter((x:any)=>/^https?:\/\//i.test(x.image));}catch{return[];}};
  try{const groups=await Promise.all([...catalogs.map(searchCatalog),commons(),openverse()]);const seen=new Set<string>();const results=groups.flat().filter((x:any)=>{const k=x.image.split("?")[0];if(seen.has(k))return false;seen.add(k);return true;}).slice(0,30);setImageResults(results);setImageNotice(results.length?`Found ${results.length} results. Verify exact product/pack and usage rights.`:"No images found. Try another query or paste a direct image URL.");}catch{setImageNotice("Image search failed.");}finally{setImageBusy(false);}
 }
 async function saveCatalogueImage(url:string,source="Direct image URL"){
  if(!editing)return;if(url.trim()&&!/^https?:\/\//i.test(url.trim())){setImageNotice("Enter a valid http or https image URL.");return;}
  setBusy(true);setImageNotice("");try{const clean=url.trim();const {error}=await supabase.from("universal_products").update({image_url:clean||null,candidate_image_url:null,verification_status:clean?"approved":"pending",data_review_status:clean?"approved":"pending"}).eq("id",editing.id);if(error)throw error;setEditing({...editing,image_url:clean||null});setMasters(rows=>rows.map(p=>p.id===editing.id?{...p,image_url:clean||null}:p));setDirectImageUrl(clean);setImageNotice(clean?`Saved image from ${source}.`:"Image removed.");}catch(e){setImageNotice(errorText(e));}finally{setBusy(false);}
 }
 async function saveMasterDetails(){
  if(!editing||!masterForm.name.trim())return;
  setBusy(true);setNotice("");
  try{
   const payload={name:masterForm.name.trim(),brand:masterForm.brand.trim()||null,category_id:masterForm.category_id||null,barcode:masterForm.barcode.trim()||null,manufacturer:masterForm.manufacturer.trim()||null,unit:masterForm.unit.trim()||null,weight:masterForm.weight.trim()||null,description:masterForm.description.trim()||null};
   if(isCreating){
    const {data,error}=await supabase.from("universal_products").insert({...payload,status:"active",image_url:null}).select("id,source_catalogue_id,name,brand,category_id,barcode,manufacturer,unit,weight,description,status,image_url").single();
    if(error)throw error;
    setEditing(data as MasterProduct);setIsCreating(false);
    setNotice("Master product created. You can now add its image and aliases.");await load();
   }else{
    const {error}=await supabase.from("universal_products").update(payload).eq("id",editing.id);
    if(error)throw error;
    setEditing({...editing,...payload});
    setNotice("Product details saved.");await load();
   }
  }catch(e){setNotice(errorText(e));}finally{setBusy(false);}
 }

 async function saveAliases(){
  if(!editing)return;setBusy(true);setNotice("");
  try{
   const desired=[...new Set(aliasText.split("\n").map(v=>v.trim()).filter(Boolean))];
   if(desired.length>4)throw new Error("A product can have a maximum of 4 aliases.");
   const {data:old,error:oldErr}=await supabase.from("universal_product_aliases").select("id,alias").eq("universal_product_id",editing.id);
   if(oldErr)throw oldErr;
   const desiredKeys=new Set(desired.map(v=>v.toLocaleLowerCase()));
   const remove=(old||[]).filter((a:any)=>!desiredKeys.has(String(a.alias).toLocaleLowerCase())).map((a:any)=>a.id);
   if(remove.length){const {error}=await supabase.from("universal_product_aliases").delete().in("id",remove);if(error)throw error;}
   const oldKeys=new Set((old||[]).map((a:any)=>String(a.alias).toLocaleLowerCase()));
   const add=desired.filter(v=>!oldKeys.has(v.toLocaleLowerCase())).map(alias=>({universal_product_id:editing.id,alias}));
   if(add.length){const {error}=await supabase.from("universal_product_aliases").insert(add);if(error)throw error;}
   setNotice("Aliases saved.");await load();
  }catch(e){setNotice(errorText(e));}finally{setBusy(false);}
 }

 return <section className="space-y-5">
  <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Product Catalogue</h1><p className="mt-1 text-sm text-slate-500">Manage shared product details and search aliases. Vendors upload their own product photos and manage pricing and inventory.</p></div><button onClick={()=>setShowBulk(v=>!v)} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white inline-flex gap-2 items-center"><FileSpreadsheet size={16}/> Add CSV</button></header>
  {notice&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{notice}</div>}
  {showBulk&&<div className="rounded-xl border bg-white p-4 space-y-3"><div className="flex items-center justify-between"><h2 className="font-bold">Import products from CSV</h2><button onClick={()=>setShowBulk(false)}><X size={17}/></button></div><p className="text-xs text-slate-500">Upload the same CSV exported for Vendor Portal. Supports its legacy columns (Vendor Category, Product Category, Subcategory, Variant) and standard Product Name columns. Category, barcode, manufacturer, unit and pack size are mapped where available. Vendor price, MRP, GST, stock, batch and expiry are ignored.</p><input type="file" accept=".csv,text/csv,application/vnd.ms-excel" onChange={e=>setBulkFile(e.target.files?.[0]||null)} className="block w-full text-sm"/><div className="flex justify-end"><button disabled={!bulkFile||busy} onClick={()=>void importBulk()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy?"Importing…":"Import CSV"}</button></div></div>}
  {!csvImageStep&&<div className="rounded-xl border bg-white p-4"><div className="text-xs text-slate-500">Master products</div><div className="text-2xl font-bold">{masters.length}</div></div>
  <div className="rounded-xl border bg-white"><div className="flex gap-2 border-b p-3"><div className="relative flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search master products by name, brand or barcode" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div><button onClick={()=>void load()} className="rounded-lg border px-3"><RefreshCw size={16}/></button></div>
  <div className="rounded-xl border bg-white"><div className="border-b px-4 py-3"><h2 className="font-bold">Shared master products ({filteredMasters.length})</h2></div>
   {loading?<div className="p-8 text-center text-sm text-slate-500">Loading…</div>:filteredMasters.length===0?<div className="p-8 text-center text-sm text-slate-500">No master products found.</div>:<div className="divide-y">{filteredMasters.map(p=><div key={p.id} className="flex items-center gap-3 p-3"><div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-100 bg-white flex items-center justify-center">{p.image_url ? <img src={p.image_url} alt={p.name || "Product"} loading="lazy" className="h-full w-full object-contain" onError={e => { e.currentTarget.style.display = "none"; }} /> : <PackageSearch className="m-4 text-slate-300"/>}</div><div className="min-w-0 flex-1"><div className="font-semibold">{p.name||"Unnamed product"}</div><div className="text-xs text-slate-500">{p.source_catalogue_id ? `${p.source_catalogue_id} · ` : ""}{p.brand||"No brand"} · {aliases.filter(a=>a.universal_product_id===p.id).length} aliases</div></div><button onClick={()=>openEdit(p)} className="rounded-lg border px-3 py-2 text-xs font-semibold">Edit product</button></div>)}</div>}
  </div>
  </div>}
  {editing&&<div className="rounded-xl border bg-white p-4 space-y-5"><div className="flex items-start justify-between gap-3"><div><h2 className="font-bold text-lg">{csvImageStep?"Select product image":isCreating?"Add product":"Edit product"}</h2><p className="text-sm text-slate-500">{editing.name} {editing.weight||""} · {editing.brand||""}</p><p className="text-xs text-slate-500">Add or edit shared product details, search for a product image, and set alternate names vendors may use.</p></div><button onClick={()=>{setEditing(null);setIsCreating(false);setCsvImageStep(false);}} className="rounded-lg border p-2"><X size={16}/></button></div>
   {!csvImageStep&&<section className="space-y-3 border-b pb-4">
    <h3 className="text-sm font-semibold">Basic product details</h3>
    <div className="grid gap-3 sm:grid-cols-2">
     <label className="text-xs font-medium">Product name<input value={masterForm.name} onChange={e=>setMasterForm(v=>({...v,name:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
     <label className="text-xs font-medium">Brand<input value={masterForm.brand} onChange={e=>setMasterForm(v=>({...v,brand:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
     <label className="text-xs font-medium">Category<select value={masterForm.category_id} onChange={e=>setMasterForm(v=>({...v,category_id:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"><option value="">Uncategorized</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></label>
     <label className="text-xs font-medium">Barcode<input value={masterForm.barcode} onChange={e=>setMasterForm(v=>({...v,barcode:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
     <label className="text-xs font-medium">Manufacturer<input value={masterForm.manufacturer} onChange={e=>setMasterForm(v=>({...v,manufacturer:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
     <label className="text-xs font-medium">Pack size / weight<input value={masterForm.weight} onChange={e=>setMasterForm(v=>({...v,weight:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
     <label className="text-xs font-medium">Unit<input value={masterForm.unit} onChange={e=>setMasterForm(v=>({...v,unit:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
    </div>
    <label className="block text-xs font-medium">Description<textarea rows={2} value={masterForm.description} onChange={e=>setMasterForm(v=>({...v,description:e.target.value}))} className="mt-1 w-full rounded-lg border p-2.5 text-sm"/></label>
    <div className="flex justify-end"><button disabled={busy||!masterForm.name.trim()} onClick={()=>void saveMasterDetails()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Save size={15}/> Save product details</button></div>
   </section>}
   <section className="space-y-3 border-b pb-4">
    <h3 className="text-sm font-semibold">Product image — Admin managed</h3>
    <div className="flex flex-col gap-2 sm:flex-row"><input value={imageQuery} onChange={e=>setImageQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void searchInternetImages();}}} placeholder="Search product name on internet" className="min-w-0 flex-1 rounded-lg border p-2.5 text-sm"/><button type="button" disabled={imageBusy||busy} onClick={()=>void searchInternetImages()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">{imageBusy?"Searching…":"Search internet images"}</button></div>
    <p className="text-xs text-slate-500">Searches Open Food Facts, Wikimedia Commons and Openverse. Verify exact packaging, brand and pack size, and check usage rights.</p>
    {imageNotice&&<p className="text-xs text-slate-600" role="status">{imageNotice}</p>}
    {imageResults.length>0&&<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 max-h-[420px] overflow-y-auto">{imageResults.map((item,i)=><div key={item.image+i} className="rounded-lg border p-2 space-y-2"><img src={item.image} alt={item.name} loading="lazy" className="h-32 w-full rounded bg-white object-contain"/><div className="text-xs font-semibold line-clamp-2">{item.name}</div><div className="text-[10px] text-slate-500">{item.source}{item.license?" · "+item.license:""}</div><div className="flex gap-2"><button type="button" disabled={busy} onClick={()=>{setDirectImageUrl(item.image);void saveCatalogueImage(item.image,item.source);}} className="flex-1 rounded bg-emerald-600 px-2 py-1.5 text-xs font-semibold text-white">Use image</button>{item.sourceUrl&&<a href={item.sourceUrl} target="_blank" rel="noreferrer" className="rounded border px-2 py-1.5 text-xs">Source</a>}</div></div>)}</div>}
    <div className="flex flex-col gap-2 sm:flex-row"><input value={directImageUrl} onChange={e=>setDirectImageUrl(e.target.value)} placeholder="Paste direct image URL (https://…)" className="min-w-0 flex-1 rounded-lg border p-2.5 text-sm"/><button type="button" disabled={busy||!directImageUrl.trim()} onClick={()=>void saveCatalogueImage(directImageUrl)} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Save image URL</button></div>
    {editing.image_url&&<div className="flex items-center gap-3 rounded-lg border bg-slate-50 p-2"><img src={editing.image_url} alt={editing.name||"Product"} className="h-16 w-16 rounded bg-white object-contain"/><span className="min-w-0 flex-1 text-xs">Current catalogue image</span><button type="button" disabled={busy} onClick={()=>void saveCatalogueImage("")} className="rounded border px-2 py-1 text-xs">Remove</button></div>}
   </section>
   <section className="space-y-2"><h3 className="text-sm font-semibold">Aliases / alternate search names (maximum 4)</h3><textarea rows={4} value={aliasText} onChange={e=>setAliasText(e.target.value.split("\n").slice(0,4).join("\n"))} placeholder={"Tata Namak 1kg\nTata Salt 1kg\nटाटा नमक 1 किलो"} className="w-full rounded-lg border p-3 text-sm"/><p className="text-xs text-slate-500">{aliasText.split("\n").filter(v=>v.trim()).length}/4 aliases. Add alternate vendor names; aliases help different vendor naming match the same master product.</p><div className="flex justify-end"><button disabled={busy} onClick={()=>void saveAliases()} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"><Save size={15}/> Save aliases</button></div></section>
  </div>}
 </section>;
}
