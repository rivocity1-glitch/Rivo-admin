import React, { useRef, useState } from "react";
import { Upload, Loader2, Search, Save, ArrowLeft, Image as ImageIcon } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type ProductRow = {
  key: string; id?: string; name: string; brand: string; category_id: string;
  barcode: string; manufacturer: string; weight: string; unit: string; description: string; product_variant: string; pack_size: string;
  selected: boolean; status: "New" | "Duplicate" | "Needs Review";
  imageUrl: string; imageQuery: string; imageResults: ImageResult[]; imageMessage: string;
  searching: boolean; savingImage: boolean; aliases: string[];
};
type ImageResult = { name: string; image: string; source: string; sourceUrl: string; license: string };

const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
  const first = source.split(/\r?\n/).find(line => line.trim()) || "";
  const delimiters = [",", ";", "\t"];
  const delimiter = delimiters.sort((a,b) => first.split(a).length - first.split(b).length).pop() || ",";
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i=0;i<source.length;i++) {
    const ch=source[i], next=source[i+1];
    if (ch === '"' && quoted && next === '"') { cell += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { row.push(cell.trim()); cell=""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) { if(ch==="\r"&&next==="\n")i++; row.push(cell.trim()); if(row.some(v=>v))rows.push(row); row=[]; cell=""; }
    else cell += ch;
  }
  row.push(cell.trim()); if(row.some(v=>v))rows.push(row);
  if(quoted)throw new Error("CSV has an unclosed quotation mark.");
  if(rows.length<2)throw new Error("CSV must include a header and at least one product.");
  return rows;
}
function recordsFromCsv(text: string) {
  const rows=parseCsv(text);
  const key=(s:string)=>s.toLowerCase().trim().replace(/\([^)]*\)/g,"").replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
  const headers=rows[0].map(key);
  const map:Record<string,string[]> = {
    name:["name","product","product_name","productname","product_title","item","item_name","description_of_goods","product_description","subcategory"],
    brand:["brand","brand_name","make"],
    category:["category","category_name","product_category","vendor_category"],
    barcode:["barcode","ean","upc","ean_code","barcode_ean"],
    manufacturer:["manufacturer","manufacturer_name","mfg"],
    weight:["weight","pack_size","size","variant","packing","pack","quantity_per_pack"],
    unit:["unit","unit_of_measure","uom"],
    product_variant:["product_variant","variant_name","flavour","flavor","type"],
    pack_size:["pack_size","net_quantity","packaging_size"],
    description:["description","long_description","details"]
  };
  const indexes:Record<string,number>={};
  for(const [field,names] of Object.entries(map)){const idx=headers.findIndex(h=>names.includes(h));if(idx>=0)indexes[field]=idx;}
  if(indexes.name===undefined)throw new Error("Could not find a product-name column. Include Product Name, Item Name or Name.");
  return rows.slice(1).map((values,i)=>{
    const get=(field:string)=>indexes[field]===undefined?"":(values[indexes[field]]||"").trim();
    return {line:i+2,name:get("name"),brand:get("brand"),category:get("category"),barcode:get("barcode"),manufacturer:get("manufacturer"),weight:get("weight")||get("pack_size"),pack_size:get("pack_size")||get("weight"),unit:get("unit"),product_variant:get("product_variant"),description:get("description")};
  }).filter(row=>row.name);
}

export default function SmartCatalogueImport() {
  const inputRef=useRef<HTMLInputElement>(null);
  const [drag,setDrag]=useState(false);
  const [stage,setStage]=useState<"upload"|"review"|"images">("upload");
  const [rows,setRows]=useState<ProductRow[]>([]);
  const [fileName,setFileName]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [categories,setCategories]=useState<Array<{id:string;name:string}>>([]);

  const loadCategories=async()=>{
    const {data,error}=await supabase.from("product_categories").select("id,name").order("name");
    if(error)throw error;setCategories(data||[]);return data||[];
  };
  const handleFile=async(file?:File)=>{
    if(!file)return;
    setError("");setNotice("");
    if(!file.name.toLowerCase().endsWith(".csv")){setError("Please select a CSV file.");return;}
    setBusy(true);
    try{
      const records=recordsFromCsv(await file.text());
      const [categoryRows,masterResult]=await Promise.all([
        loadCategories(),
        supabase.from("universal_products").select("id,name,brand,barcode,weight,pack_size,unit,product_variant")
      ]);
      if(masterResult.error)throw masterResult.error;
      const normalizeCategory=(v:string)=>normalize(v);
      const mapped=records.map((r,i)=>{
        const cat=categoryRows.find(c=>normalizeCategory(c.name)===normalizeCategory(r.category));
        return {...r,key:`csv-${Date.now()}-${i}`,category_id:cat?.id||"",selected:true,status:"New" as const,imageUrl:"",imageQuery:r.name,imageResults:[],imageMessage:"",searching:false,savingImage:false,aliases:["","","",""]};
      });
      const seen=new Set<string>();const existing=masterResult.data||[];
      const marked=mapped.map(row=>{
        const pack=normalize(row.pack_size||row.weight), unit=normalize(row.unit), variant=normalize(row.product_variant);
        const key=row.barcode?`bc:${row.barcode}`:`nm:${normalize(row.name)}|${normalize(row.brand)}|${pack}|${unit}|${variant}`;
        const exists=existing.some(p=>row.barcode&&p.barcode===row.barcode || !row.barcode&&normalize(p.name||"")===normalize(row.name)&&normalize(p.brand||"")===normalize(row.brand)&&normalize(p.pack_size||p.weight||"")===pack&&normalize(p.unit||"")===unit&&normalize(p.product_variant||"")===variant);
        const duplicate=exists||seen.has(key);seen.add(key);
        return {...row,status:duplicate?"Duplicate" as const:"New" as const,selected:!duplicate};
      });
      setRows(marked);setFileName(file.name);setStage("review");
      setNotice(`Read ${marked.length} product rows. ${marked.filter(x=>x.status==="Duplicate").length} existing or repeated products were excluded from import.`);
    }catch(e:any){setError(e?.message||"Could not read this CSV.");}
    finally{setBusy(false);if(inputRef.current)inputRef.current.value="";}
  };
  const updateRow=(key:string,patch:Partial<ProductRow>)=>setRows(current=>current.map(row=>row.key===key?{...row,...patch}:row));
  const importSelected=async()=>{
    const selected=rows.filter(r=>r.selected&&r.status==="New");
    if(!selected.length){setError("Select at least one new product.");return;}
    setBusy(true);setError("");setNotice("");
    try{
      const payload=selected.map(r=>({name:r.name.trim(),brand:r.brand.trim()||null,category_id:r.category_id||null,barcode:r.barcode.trim()||null,manufacturer:r.manufacturer.trim()||null,weight:r.weight.trim()||r.pack_size.trim()||null,pack_size:r.pack_size.trim()||r.weight.trim()||null,product_variant:r.product_variant.trim()||null,unit:r.unit.trim()||null,description:r.description.trim()||null,status:"active"}));
      const inserted: any[]=[];
      for(let i=0;i<payload.length;i+=100){
        const {data,error}=await supabase.from("universal_products").insert(payload.slice(i,i+100)).select("id,source_catalogue_id,name,brand,category_id,barcode,manufacturer,weight,unit,description,image_url");
        if(error)throw error;inserted.push(...(data||[]));
      }
      const insertedRows=inserted.map((p:any)=>{
        const source=selected.find(r=>normalize(r.name)===normalize(p.name||"")&&normalize(r.brand)===normalize(p.brand||"")&&normalize(r.pack_size||r.weight)===normalize(p.pack_size||p.weight||"")&&normalize(r.product_variant)===normalize(p.product_variant||""));
        return { ...source!,id:p.id,name:p.name||source!.name,brand:p.brand||"",category_id:p.category_id||"",imageUrl:p.image_url||"",imageQuery:p.name||source!.name, imageResults:[],imageMessage:"",searching:false,savingImage:false,aliases:["","","",""] };
      });
      setRows(insertedRows);setStage("images");setNotice(`Created ${insertedRows.length} master products. Image discovery is optional. Add alternate vendor names to improve matching; products can be listed before a default image is available.`);
    }catch(e:any){setError(e?.message||"Product import failed.");}
    finally{setBusy(false);}
  };
  const searchImages=async(key:string)=>{
    const row=rows.find(x=>x.key===key);if(!row)return;
    const query=(row.imageQuery||row.name).trim();if(!query){updateRow(key,{imageMessage:"Enter a product search term."});return;}
    updateRow(key,{searching:true,imageResults:[],imageMessage:"Searching image sources…"});
    const commons=async():Promise<ImageResult[]>=>{
      try{
        const q=new URLSearchParams({action:"query",generator:"search",gsrsearch:query+" product packaging",gsrnamespace:"6",gsrlimit:"18",prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"500",format:"json",origin:"*"});
        const res=await fetch("https://commons.wikimedia.org/w/api.php?"+q,{signal:AbortSignal.timeout(10000)});if(!res.ok)return[];
        const data=await res.json();return Object.values(data.query?.pages||{}).map((p:any)=>{const info=p.imageinfo?.[0],meta=info?.extmetadata||{},plain=(v:any)=>String(v?.value||"").replace(/<[^>]*>/g,"").trim();return{name:String(p.title||"").replace(/^File:/,"").replace(/_/g," "),image:String(info?.thumburl||info?.url||""),source:"Wikimedia Commons",sourceUrl:String(info?.descriptionurl||""),license:[plain(meta.LicenseShortName),plain(meta.Artist)].filter(Boolean).join(" · ")};}).filter(x=>/^https?:\/\//i.test(x.image));
      }catch{return[];}
    };
    const openverse=async():Promise<ImageResult[]>=>{
      try{
        const q=new URLSearchParams({q:query,page_size:"20",mature:"false",fields:"title,creator,license,license_version,foreign_landing_url,thumbnail,url"});
        const res=await fetch("https://api.openverse.org/v1/images/?"+q,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(10000)});if(!res.ok)return[];
        const data=await res.json();return(Array.isArray(data.results)?data.results:[]).map((p:any)=>({name:String(p.title||query),image:String(p.thumbnail||p.url||""),source:"Openverse",sourceUrl:String(p.foreign_landing_url||p.url||""),license:[String(p.license||"").toUpperCase(),String(p.license_version||"")].filter(Boolean).join(" ")})).filter((x:any)=>/^https?:\/\//i.test(x.image));
      }catch{return[];}
    };
    const [a,b]=await Promise.all([commons(),openverse()]);const seen=new Set<string>();const results=[...a,...b].filter(x=>{const k=x.image.split("?")[0];if(seen.has(k))return false;seen.add(k);return true;}).slice(0,24);
    updateRow(key,{searching:false,imageResults:results,imageMessage:results.length?`Found ${results.length} images. Check exact product/packaging and usage rights.`:"No results. Try another search or paste a direct image URL."});
  };
  const saveImage=async(key:string,url?:string)=>{
    const row=rows.find(x=>x.key===key);if(!row?.id)return;
    const image=(url??row.imageUrl).trim();if(image&&!/^https?:\/\//i.test(image)){updateRow(key,{imageMessage:"Enter a valid image URL."});return;}
    updateRow(key,{savingImage:true,imageMessage:"Saving image…"});
    const {error}=await supabase.from("universal_products").update({image_url:image||null,candidate_image_url:null,verification_status:image?"approved":"pending",data_review_status:image?"approved":"pending"}).eq("id",row.id);
    if(error){updateRow(key,{savingImage:false,imageMessage:error.message});return;}
    updateRow(key,{imageUrl:image,imageResults:[],savingImage:false,imageMessage:image?"Image saved to the shared catalogue.":"Image removed."});
  };
  const saveAliases=async(key:string)=>{
    const row=rows.find(x=>x.key===key);if(!row?.id)return;
    const desired=[...new Set(row.aliases.map(x=>x.trim()).filter(Boolean))].slice(0,4);
    updateRow(key,{savingImage:true,imageMessage:"Saving aliases…"});
    const {data:existingAliases,error:readError}=await supabase.from("universal_product_aliases").select("alias").eq("universal_product_id",row.id);
    if(readError){updateRow(key,{savingImage:false,imageMessage:readError.message});return;}
    const existingNames=new Set((existingAliases||[]).map((x:any)=>String(x.alias||"").trim().toLowerCase()));
    const additions=desired.filter(alias=>!existingNames.has(alias.toLowerCase()));
    if(additions.length){
      const clean=(v:string)=>normalize(v);
      const {error}=await supabase.from("universal_product_aliases").insert(additions.map(alias=>({universal_product_id:row.id,alias,alias_name:alias,normalized_alias:clean(alias),brand_normalized:clean(row.brand),pack_normalized:clean(row.pack_size||row.weight),unit_normalized:clean(row.unit),variant_normalized:clean(row.product_variant),source:"admin"})));
      if(error){updateRow(key,{savingImage:false,imageMessage:error.message});return;}
    }
    updateRow(key,{savingImage:false,imageMessage:`${desired.length} aliases saved.`});
  };
  const selectedCount=rows.filter(r=>r.selected&&r.status==="New").length;
  const input=<input ref={inputRef} type="file" accept=".csv,text/csv,application/vnd.ms-excel" className="hidden" onChange={e=>void handleFile(e.target.files?.[0])}/>;

  return <div className="w-full space-y-6">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Smart Product Import</h1><p className="mt-1 text-sm text-slate-500">Import product identities from a wholesaler CSV. Product images are optional and can be discovered or approved separately.</p></div>
      {stage!=="upload"&&<button onClick={()=>{setRows([]);setStage("upload");setError("");setNotice("");}} className="rounded-lg border px-3 py-2 text-sm flex items-center gap-2"><ArrowLeft size={15}/> New CSV</button>}
    </div>
    {error&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice&&<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {busy&&<div className="rounded-xl border bg-white p-5 flex items-center gap-3 text-sm text-slate-600"><Loader2 className="animate-spin text-emerald-600"/> Processing CSV catalogue…</div>}
    {stage==="upload"&&!busy&&<div className="max-w-3xl mx-auto pt-8">
      <div onDragEnter={e=>{e.preventDefault();setDrag(true);}} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={e=>{e.preventDefault();setDrag(false);}} onDrop={e=>{e.preventDefault();setDrag(false);void handleFile(e.dataTransfer.files?.[0]);}} onClick={()=>inputRef.current?.click()} className={`min-h-[280px] rounded-2xl border-2 border-dashed p-10 flex flex-col items-center justify-center gap-4 cursor-pointer transition-colors ${drag?"border-emerald-500 bg-emerald-50":"border-slate-300 bg-white hover:border-emerald-400"}`}>
        {input}<Upload size={38} className="text-slate-400"/><div className="text-center"><p className="text-base font-semibold text-slate-800">Drag and drop your wholesaler CSV here, or click to browse</p><p className="mt-2 text-sm text-slate-500">CSV UTF-8 · Product name, brand, category, barcode, pack size and manufacturer</p></div><button type="button" className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white">Choose CSV file</button>
      </div>
    </div>}
    {stage==="review"&&<>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[["Products found",rows.length,"text-slate-900"],["New products",rows.filter(x=>x.status==="New").length,"text-blue-700"],["Existing / duplicates",rows.filter(x=>x.status==="Duplicate").length,"text-emerald-700"],["Needs review",rows.filter(x=>x.status==="Needs Review").length,"text-red-700"]].map(([label,value,color])=><div key={String(label)} className="rounded-xl border bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-2xl font-bold ${color}`}>{value}</div></div>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Review the product identity fields before adding them to the shared catalogue. Vendor prices and inventory are ignored.</p><div className="flex gap-2"><button onClick={()=>{setRows([]);setStage("upload");}} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={!selectedCount||busy} onClick={()=>void importSelected()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Save size={15} className="inline mr-1"/> Import selected ({selectedCount})</button></div></div>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm"><table className="w-full min-w-[1050px] border-collapse"><thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500"><tr><th className="p-3 w-10"><input type="checkbox" checked={rows.filter(r=>r.status==="New").every(r=>r.selected)} onChange={e=>setRows(a=>a.map(r=>({...r,selected:r.status==="New"?e.target.checked:false})))}/></th>{["Product name","Brand","Category","Pack size","Barcode","Manufacturer","Status"].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.key} className="border-t text-sm"><td className="p-3"><input type="checkbox" checked={row.selected} disabled={row.status!=="New"} onChange={e=>updateRow(row.key,{selected:e.target.checked})}/></td><td className="p-2"><input value={row.name} onChange={e=>updateRow(row.key,{name:e.target.value})} className="w-56 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.brand} onChange={e=>updateRow(row.key,{brand:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><select value={row.category_id} onChange={e=>updateRow(row.key,{category_id:e.target.value})} className="w-40 rounded-lg border bg-slate-50 px-2 py-2"><option value="">Uncategorised</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></td><td className="p-2"><input value={row.weight} onChange={e=>updateRow(row.key,{weight:e.target.value})} className="w-28 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.barcode} onChange={e=>updateRow(row.key,{barcode:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.manufacturer} onChange={e=>updateRow(row.key,{manufacturer:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.status==="New"?"bg-blue-50 text-blue-700":"bg-slate-100 text-slate-600"}`}>{row.status}</span></td></tr>)}</tbody></table></div>
    </>}
    {stage==="images"&&<>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3"><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Imported products</div><div className="mt-1 text-2xl font-bold">{rows.length}</div></div><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Images saved</div><div className="mt-1 text-2xl font-bold text-emerald-700">{rows.filter(r=>!!r.imageUrl).length}</div></div><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Images remaining</div><div className="mt-1 text-2xl font-bold">{rows.filter(r=>!r.imageUrl).length}</div></div></div>
      <p className="text-sm text-slate-600">Review any available image suggestions when useful. Save up to four alternate vendor names so differently named listings can still match. Images do not control vendor price, stock or availability.</p>
      <div className="space-y-4">{rows.map(row=><div key={row.key} className="rounded-xl border bg-white p-4 space-y-3"><div className="flex flex-wrap items-center gap-3"><div className="h-20 w-20 shrink-0 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden">{row.imageUrl?<img src={row.imageUrl} alt={row.name} className="h-full w-full object-contain"/>:<ImageIcon className="text-slate-300"/>}</div><div className="min-w-0 flex-1"><div className="font-semibold text-slate-900">{row.name}</div><div className="text-xs text-slate-500">{row.brand||"No brand"} · {row.weight||"Pack size not set"} · {row.barcode||"No barcode"}</div><div className="text-xs text-slate-400">{row.id}</div></div><span className="text-xs text-slate-500">{row.imageUrl?"Image selected":"Image not selected"}</span></div>
        <div className="grid gap-2 md:grid-cols-[1fr_auto]"><input value={row.imageQuery} onChange={e=>updateRow(row.key,{imageQuery:e.target.value})} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void searchImages(row.key);}}} placeholder="Search product image online" className="rounded-lg border px-3 py-2 text-sm"/><button disabled={row.searching} onClick={()=>void searchImages(row.key)} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{row.searching?<Loader2 className="animate-spin"/>:<Search size={15}/>} Search images</button></div>
        {row.imageMessage&&<p className="text-xs text-slate-600">{row.imageMessage}</p>}
        {row.imageResults.length>0&&<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{row.imageResults.map((img,i)=><div key={img.image+i} className="rounded-lg border p-2 space-y-2"><img src={img.image} alt={img.name} className="h-28 w-full object-contain bg-slate-50 rounded"/><div className="text-xs font-semibold line-clamp-2">{img.name}</div><div className="text-[10px] text-slate-500">{img.source} · {img.license}</div><div className="flex gap-2"><button onClick={()=>void saveImage(row.key,img.image)} className="flex-1 rounded bg-emerald-600 text-white text-xs py-2">Use image</button>{img.sourceUrl&&<a href={img.sourceUrl} target="_blank" rel="noreferrer" className="rounded border text-xs px-2 py-2">Source</a>}</div></div>)}</div>}
        <div className="flex flex-col sm:flex-row gap-2"><input value={row.imageUrl} onChange={e=>updateRow(row.key,{imageUrl:e.target.value})} placeholder="Paste direct image URL (https://…)" className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm"/><button disabled={row.savingImage||!row.imageUrl} onClick={()=>void saveImage(row.key)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Save image URL</button><button disabled={row.savingImage} onClick={()=>void saveAliases(row.key)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Save aliases</button></div>
        <div className="rounded-lg bg-slate-50 p-3 space-y-2"><div className="text-xs font-semibold text-slate-700">Alternate vendor names (up to 4)</div><div className="grid gap-2 sm:grid-cols-2">{row.aliases.map((value,index)=><input key={index} value={value} onChange={e=>updateRow(row.key,{aliases:row.aliases.map((v,i)=>i===index?e.target.value:v)})} placeholder={`Alias ${index+1}`} className="rounded-lg border bg-white px-3 py-2 text-sm"/>)}</div></div>
      </div>)}</div>
      <div className="flex justify-end"><button onClick={()=>{setRows([]);setStage("upload");setNotice("Catalogue import and image review complete. Upload another CSV when ready.");}} className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white">Finish</button></div>
    </>}
  </div>;
}
