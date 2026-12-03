import React, { useRef, useState } from "react";
import { Upload, Loader2, Search, Save, ArrowLeft, Image as ImageIcon, ExternalLink } from "lucide-react";
import { supabase } from "../../../lib/supabase";
import ProductCatalogue from "./ProductCatalogue";
import ProductMatchingReview from "./ProductMatchingReview";
import VendorCatalogueRequests from "./VendorCatalogueRequests";

type ProductRow = {
  key: string; id?: string; name: string; brand: string; category_id: string;
  barcode: string; manufacturer: string; weight: string; unit: string; description: string; product_variant: string; packaging_type: string; pack_size: string;
  selected: boolean; status: "New" | "Duplicate" | "Needs Review";
  imageUrl: string; imageQuery: string; imageResults: ImageResult[]; imageMessage: string;
  searching: boolean; savingImage: boolean;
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
const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name","description","product","product_name","productname","product_title","item","item_name","item_description","description_of_goods","product_description","product_desc","goods_description","material_description","name_of_product","product_name_english","item_details","product_details"],
  brand: ["brand","brand_name","make"], category: ["category","category_name","product_category","vendor_category"],
  barcode: ["barcode","ean","upc","ean_code","barcode_ean","gtin"],
  manufacturer: ["manufacturer","manufacturer_name","mfg","made_by"],
  weight: ["weight","net_weight"],
  unit: ["unit","unit_of_measure","uom"], product_variant: ["product_variant","variant_name","flavour","flavor","type"],
  packaging_type: ["packaging_type","package_type","container_type","pack_type","packaging"],
  variant: ["variant"],
  pack_size: ["pack_size","net_quantity","packaging_size","quantity_per_pack","size"], description: ["long_description","details"]
};
const headerKey = (value: unknown) => String(value ?? "").toLowerCase().trim().replace(/\\uFEFF/g,"").replace(/[∩╝è*]/g,"").replace(/\\([^)]*\\)/g,"").replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
const PACKAGING_TYPES = new Set(["pouch","bottle","jar","can","tin","sachet","packet","carton","box","tub","bag","tray","blister","strip","tube","drum","bucket","refill","spray","pump","wrapper","sleeve","sachet pack"]);
const isPackagingType = (value: string) => {
  const normalized=normalize(value);
  return PACKAGING_TYPES.has(normalized)||[...PACKAGING_TYPES].some(type=>normalized.split(" ").includes(type));
};
function recordsFromGrid(grid: unknown[][]) {
  const rows = grid.map(row => (row || []).map(v => String(v ?? "").trim()));
  let headerIndex = -1; let indexes: Record<string,number> = {};
  for (let r=0; r<Math.min(rows.length,30); r++) {
    const headers=rows[r].map(headerKey); const candidate:Record<string,number>={};
    for (const [field,names] of Object.entries(HEADER_ALIASES)) { const idx=headers.findIndex(h=>names.includes(h)); if(idx>=0)candidate[field]=idx; }
    if(candidate.name!==undefined){headerIndex=r;indexes=candidate;break;}
  }
  if(headerIndex<0){const detected=rows.slice(0,5).map(row=>row.filter(Boolean).join(" | ")).filter(Boolean).join(" / ");throw new Error("Could not identify a product-name column in the first 30 rows. Supported headers include Product Name, Item Name, Product, Item Description and Name. Detected: "+(detected||"no readable headers"));}
  const get=(values:string[],field:string)=>indexes[field]===undefined?"":(values[indexes[field]]||"").trim();
  return rows.slice(headerIndex+1).map((values,i)=>{
    const rawVariant=get(values,"variant");
    const explicitPackaging=get(values,"packaging_type");
    const explicitProductVariant=get(values,"product_variant");
    const packSize=get(values,"pack_size")||get(values,"weight");
    return {line:headerIndex+i+2,name:get(values,"name"),brand:get(values,"brand"),category:get(values,"category"),barcode:get(values,"barcode"),manufacturer:get(values,"manufacturer"),weight:get(values,"weight")||packSize,pack_size:packSize,unit:get(values,"unit"),product_variant:explicitProductVariant||(rawVariant&&!isPackagingType(rawVariant)?rawVariant:""),packaging_type:explicitPackaging||(rawVariant&&isPackagingType(rawVariant)?rawVariant:""),description:get(values,"description")};
  }).filter(row=>row.name);
}
function recordsFromCsv(text: string) { return recordsFromGrid(parseCsv(text)); }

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
  const [catalogueView,setCatalogueView]=useState<"import"|"matching"|"requests"|"master">("import");

  const loadCategories=async()=>{
    const {data,error}=await supabase.from("product_categories").select("id,name").order("name");
    if(error)throw error;setCategories(data||[]);return data||[];
  };
  const handleFile=async(file?:File)=>{
    if(!file)return;
    setError("");setNotice("");
    if(!/\.(csv|xlsx|xls)$/i.test(file.name)){setError("Please select a CSV or Excel file.");return;}
    setBusy(true);
    try{
      let records: ReturnType<typeof recordsFromCsv>;
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const XLSX = await import("xlsx");
        const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
        let parsed: ReturnType<typeof recordsFromCsv> | null = null;
        let lastError: unknown = null;
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          if (!sheet) continue;
          const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false }) as unknown[][];
          try { const candidate = recordsFromGrid(grid); if (candidate.length) { parsed = candidate; break; } }
          catch (err) { lastError = err; }
        }
        if (!parsed) throw (lastError instanceof Error ? lastError : new Error("No worksheet contains a recognizable product-name column."));
        records = parsed;
      } else { records = recordsFromCsv(await file.text()); }
      const [categoryRows,masterResult]=await Promise.all([
        loadCategories(),
        supabase.from("universal_products").select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type")
      ]);
      if(masterResult.error)throw masterResult.error;
      const normalizeCategory=(v:string)=>normalize(v);
      const categoryAliases: Record<string, string[]> = {
        "Grocery": ["groceries","food","food products","fmcg","edible oil","cooking oil","oil and ghee","oil & ghee","staples","grocery and staples"],
        "Bakery": ["biscuits","cookies","bread","cakes","rusk","bakery products","confectionery"],
        "Beverages": ["drinks","soft drinks","juice","juices","water","tea and coffee","beverage"],
        "Dairy": ["milk products","dairy products","milk","ghee","butter","cheese","paneer","curd","yogurt"],
        "Personal Care": ["personalcare","beauty","skin care","hair care","oral care","hygiene"],
        "Home & Kitchen": ["home","kitchen","household","cleaning","utensils"],
        "Fruits & Vegetables": ["fruits","vegetables","fresh produce"],
        "Medical": ["healthcare","health","pharmacy","medicines"],
        "Pet Food": ["pet","pet supplies","petcare"],
        "Stationery": ["stationary","office supplies","school supplies"],
        "Electronics": ["electronic","mobile accessories","accessories"]
      };
      const inferCategory = (r: typeof records[number]) => {
        const supplied = normalizeCategory(r.category);
        if (supplied && !["uncategorised","uncategorized","unclassified","other","na","n a"].includes(supplied)) {
          const direct = categoryRows.find(c => normalizeCategory(c.name) === supplied);
          if (direct) return direct;
          const alias = Object.entries(categoryAliases).find(([, values]) => values.some(v => normalizeCategory(v) === supplied));
          if (alias) return categoryRows.find(c => normalizeCategory(c.name) === normalizeCategory(alias[0]));
        }
        const haystack = normalize([r.name,r.brand,r.category,r.product_variant,r.description,r.manufacturer].filter(Boolean).join(" "));
        const has = (...terms:string[]) => terms.some(term => haystack.includes(normalize(term)));
        const inferredName =
          has("sunflower oil","refined oil","groundnut oil","soyabean oil","soya oil","mustard oil","rice bran oil","edible oil","cooking oil","olive oil","fortune oil","atta","wheat flour","maida","besan","rice","dal","pulses","lentils","sugar","salt","spices","masala","tea","coffee","noodles","pasta","sauce","pickle","jam","honey","grocery") ? "Grocery" :
          has("milk","paneer","curd","dahi","yogurt","butter","cheese","cream","lassi") ? "Dairy" :
          has("biscuit","cookie","bread","bun","pav","cake","rusk","toast","muffin","croissant","bakery") ? "Bakery" :
          has("juice","soft drink","cold drink","water bottle","soda","cola","energy drink","beverage") ? "Beverages" :
          has("shampoo","soap","toothpaste","toothbrush","face wash","body lotion","detergent","sanitary","deodorant","hair oil","skin cream") ? "Personal Care" :
          has("mobile","charger","cable","earphone","headphone","electronics","power bank") ? "Electronics" :
          has("notebook","pen","pencil","marker","stationery","paper") ? "Stationery" :
          has("dog food","cat food","pet food") ? "Pet Food" :
          has("medicine","tablet","capsule","syrup","medical") ? "Medical" :
          has("utensil","cookware","kitchen","cleaner","dishwash","floor cleaner") ? "Home & Kitchen" : "";
        return inferredName ? categoryRows.find(c => normalizeCategory(c.name) === normalizeCategory(inferredName)) : undefined;
      };
      const mapped=records.map((r,i)=>{
        const cat=inferCategory(r);
        return {...r,key:`csv-${Date.now()}-${i}`,category_id:cat?.id||"",selected:true,status:"New" as const,imageUrl:"",imageQuery:[r.name,r.brand,r.pack_size||r.weight,r.product_variant,r.packaging_type,"product packaging"].filter(Boolean).join(" "),imageResults:[],imageMessage:"",searching:false,savingImage:false,};
      });
      const existing=masterResult.data||[];
      const identity=(p:any)=>({name:normalize(p.name||""),brand:normalize(p.brand||""),pack:normalize(p.pack_size||p.weight||""),unit:normalize(p.unit||""),variant:normalize(p.product_variant||""),packaging:normalize(p.packaging_type||"")});
      const sameIdentity=(a:any,b:any)=>{const x=identity(a),y=identity(b);return x.name===y.name&&x.brand===y.brand&&x.pack===y.pack&&x.unit===y.unit&&x.variant===y.variant&&x.packaging===y.packaging;};
      const seen: any[]=[];
      const marked=mapped.map(row=>{
        const barcode=String(row.barcode||"").trim();
        const databaseBarcodeMatch=barcode?existing.find(p=>String(p.barcode||"").trim()===barcode):undefined;
        const csvBarcodeMatch=barcode?seen.find(p=>String(p.barcode||"").trim()===barcode):undefined;
        const databaseIdentityMatch=!barcode?existing.find(p=>sameIdentity(row,p)):undefined;
        const csvIdentityMatch=!barcode?seen.find(p=>sameIdentity(row,p)):undefined;
        const barcodeMatch=databaseBarcodeMatch||csvBarcodeMatch;
        const exactIdentityMatch=databaseIdentityMatch||csvIdentityMatch||(barcodeMatch&&sameIdentity(row,barcodeMatch));
        const status=barcodeMatch&&!sameIdentity(row,barcodeMatch)?"Needs Review":(exactIdentityMatch?"Duplicate":"New");
        seen.push(row);
        return {...row,status:status as ProductRow["status"],selected:status==="New"};
      });
      setRows(marked);setFileName(file.name);setStage("review");
      const duplicateCount=marked.filter(x=>x.status==="Duplicate").length;
      const reviewCount=marked.filter(x=>x.status==="Needs Review").length;
      setNotice(`Read ${marked.length} product rows: ${duplicateCount} exact duplicates and ${reviewCount} rows need review. Only new products are selected for import.`);
    }catch(e:any){setError(e?.message||"Could not read this CSV.");}
    finally{setBusy(false);if(inputRef.current)inputRef.current.value="";}
  };
  const updateRow=(key:string,patch:Partial<ProductRow>)=>setRows(current=>current.map(row=>row.key===key?{...row,...patch}:row));
  const importSelected=async()=>{
    const selected=rows.filter(r=>r.selected&&r.status==="New");
    if(!selected.length){setError("Select at least one new product.");return;}
    setBusy(true);setError("");setNotice("");
    try{
      const payload=selected.map(r=>({name:r.name.trim(),brand:r.brand.trim()||null,category_id:r.category_id||null,barcode:r.barcode.trim()||null,manufacturer:r.manufacturer.trim()||null,weight:r.weight.trim()||r.pack_size.trim()||null,pack_size:r.pack_size.trim()||r.weight.trim()||null,product_variant:r.product_variant.trim()||null,packaging_type:r.packaging_type.trim()||null,unit:r.unit.trim()||null,description:r.description.trim()||null,status:"active"}));
      const inserted: any[]=[];
      for(let i=0;i<payload.length;i+=100){
        const {data,error}=await supabase.from("universal_products").insert(payload.slice(i,i+100)).select("id,source_catalogue_id,name,brand,category_id,barcode,manufacturer,weight,pack_size,product_variant,packaging_type,unit,description,image_url");
        if(error)throw error;inserted.push(...(data||[]));
      }
      const insertedRows=inserted.map((p:any)=>{
        const source=selected.find(r=>normalize(r.name)===normalize(p.name||"")&&normalize(r.brand)===normalize(p.brand||"")&&normalize(r.pack_size||r.weight)===normalize(p.pack_size||p.weight||"")&&normalize(r.product_variant)===normalize(p.product_variant||"")&&normalize(r.packaging_type)===normalize(p.packaging_type||""));
        return { ...source!,id:p.id,name:p.name||source!.name,brand:p.brand||"",category_id:p.category_id||"",imageUrl:source!.imageUrl||p.image_url||"",imageQuery:[p.name||source!.name,source!.brand,source!.pack_size||source!.weight,source!.product_variant,source!.packaging_type,"product packaging"].filter(Boolean).join(" "), imageResults:[],imageMessage:"",searching:false,savingImage:false, };
      });
      for (const product of insertedRows) {
        const alias = String(product.name || "").trim();
        // A repeated canonical name across different SKUs (for example pouch/bottle/jar) is not a safe name-only alias.
        if (insertedRows.filter(other=>normalize(other.name)===normalize(product.name)).length>1) continue;
        if (!alias) continue;
        const { data: matches, error: aliasReadError } = await supabase.from("universal_product_aliases").select("universal_product_id").ilike("alias", alias).limit(1);
        if (aliasReadError) throw aliasReadError;
        if (!matches?.length) {
          const clean = normalize(alias);
          const { error: aliasInsertError } = await supabase.from("universal_product_aliases").insert({
            universal_product_id: product.id, alias, alias_name: alias, normalized_alias: clean,
            brand_normalized: normalize(product.brand || ""), pack_normalized: normalize(product.pack_size || product.weight || ""),
            unit_normalized: normalize(product.unit || ""), variant_normalized: normalize(product.product_variant || ""), packaging_normalized: normalize(product.packaging_type || ""), source: "csv_import"
          });
          if (aliasInsertError && aliasInsertError.code !== "23505") throw aliasInsertError;
        }
      }
      setRows(insertedRows);setStage("images");setNotice(`Created ${insertedRows.length} master products. Add image URLs manually using Google Images.`);
    }catch(e:any){setError(e?.message||"Product import failed.");}
    finally{setBusy(false);}
  };
  const saveImage=async(key:string,url?:string)=>{
    const row=rows.find(x=>x.key===key);if(!row?.id)return;
    const image=(url??row.imageUrl).trim();if(image&&!/^https?:\/\//i.test(image)){updateRow(key,{imageMessage:"Enter a valid image URL."});return;}
    updateRow(key,{savingImage:true,imageMessage:"Saving imageΓÇª"});
    const {data,error}=await supabase.from("universal_products").update({
      image_url:image||null,
      candidate_image_url:null,
      image_source:image?"admin_manual":null,
      verification_status:image?"approved":"pending",
      data_review_status:image?"approved":"pending"
    }).eq("id",row.id).select("id,image_url").maybeSingle();
    if(error){updateRow(key,{savingImage:false,imageMessage:"Database save failed: "+error.message});return;}
    if(!data?.id || (data.image_url||null)!==(image||null)){
      updateRow(key,{savingImage:false,imageMessage:"Supabase did not confirm that the image URL was stored. Refresh the product and check database permissions."});
      return;
    }
    // Propagate the shared master image only to linked vendor listings that do not already have an image.
    // Never replace vendor-specific image URLs.
    if (image) {
      const { error: listingUpdateError } = await supabase
        .from("products")
        .update({ image_url: image })
        .eq("universal_product_id", row.id)
        .is("image_url", null);
      if (listingUpdateError) {
        updateRow(key,{imageUrl:data.image_url||"",imageResults:[],savingImage:false,imageMessage:"Master image saved, but linked vendor listings could not be updated: "+listingUpdateError.message});
        return;
      }
    }
    updateRow(key,{imageUrl:data.image_url||"",imageResults:[],savingImage:false,imageMessage:image?"Verified: shared master image saved and added to linked listings without vendor-specific images.":"Image URL removed."});
  };
  const selectedCount=rows.filter(r=>r.selected&&r.status==="New").length;
  const input=<input ref={inputRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={e=>void handleFile(e.target.files?.[0])}/>;

  return <div className="w-full space-y-6">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h1 className="mt-1 text-2xl font-bold text-slate-900">{catalogueView==="import"?"Smart Product Import":catalogueView==="matching"?"Product Matching Review":catalogueView==="requests"?"Vendor Catalogue Requests":"Master Product Catalogue"}</h1><p className="mt-1 text-sm text-slate-500">{catalogueView==="import"?"Import products from CSV or Excel, then add shared images. Aliases are generated automatically.":catalogueView==="matching"?"Review unlinked vendor listings and connect them to the correct shared master products.":catalogueView==="requests"?"Review unmatched products submitted by vendors before they enter the shared catalogue.":"Search, edit and maintain existing shared products and their images."}</p></div>
      {stage!=="upload"&&<button onClick={()=>{setRows([]);setStage("upload");setError("");setNotice("");}} className="rounded-lg border px-3 py-2 text-sm flex items-center gap-2"><ArrowLeft size={15}/> New CSV</button>}
    </div>
    <div className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1 text-sm"><button onClick={()=>setCatalogueView("import")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="import"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Import products</button><button onClick={()=>setCatalogueView("matching")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="matching"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Matching review</button><button onClick={()=>setCatalogueView("requests")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="requests"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Vendor requests</button><button onClick={()=>setCatalogueView("master")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="master"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Master products</button></div>
    {catalogueView==="master"?<ProductCatalogue/>:catalogueView==="matching"?<ProductMatchingReview/>:catalogueView==="requests"?<VendorCatalogueRequests/>:<>
    {error&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice&&<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {busy&&<div className="rounded-xl border bg-white p-5 flex items-center gap-3 text-sm text-slate-600"><Loader2 className="animate-spin text-emerald-600"/> Processing CSV catalogueΓÇª</div>}
    {stage==="upload"&&!busy&&<div className="max-w-3xl mx-auto pt-8">
      <div onDragEnter={e=>{e.preventDefault();setDrag(true);}} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={e=>{e.preventDefault();setDrag(false);}} onDrop={e=>{e.preventDefault();setDrag(false);void handleFile(e.dataTransfer.files?.[0]);}} onClick={()=>inputRef.current?.click()} className={`min-h-[280px] rounded-2xl border-2 border-dashed p-10 flex flex-col items-center justify-center gap-4 cursor-pointer transition-colors ${drag?"border-emerald-500 bg-emerald-50":"border-slate-300 bg-white hover:border-emerald-400"}`}>
        {input}<Upload size={38} className="text-slate-400"/><div className="text-center"><p className="text-base font-semibold text-slate-800">Drag and drop your wholesaler CSV or Excel file here, or click to browse</p><p className="mt-2 text-sm text-slate-500">CSV / XLSX / XLS ┬╖ Product name, brand, category, barcode, pack size and manufacturer</p></div><button type="button" className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white">Choose CSV / Excel file</button>
      </div>
    </div>}
    {stage==="review"&&<>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[["Products found",rows.length,"text-slate-900"],["New products",rows.filter(x=>x.status==="New").length,"text-blue-700"],["Existing / duplicates",rows.filter(x=>x.status==="Duplicate").length,"text-emerald-700"],["Needs review",rows.filter(x=>x.status==="Needs Review").length,"text-red-700"]].map(([label,value,color])=><div key={String(label)} className="rounded-xl border bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-2xl font-bold ${color}`}>{value}</div></div>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Review the product identity fields before adding them to the shared catalogue. Vendor prices and inventory are ignored.</p><div className="flex gap-2"><button onClick={()=>{setRows([]);setStage("upload");}} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={!selectedCount||busy} onClick={()=>void importSelected()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Save size={15} className="inline mr-1"/> Import selected ({selectedCount})</button></div></div>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm"><table className="w-full min-w-[1480px] border-collapse"><thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500"><tr><th className="p-3 w-10"><input type="checkbox" checked={rows.filter(r=>r.status==="New").every(r=>r.selected)} onChange={e=>setRows(a=>a.map(r=>({...r,selected:r.status==="New"?e.target.checked:false})))}/></th>{["Product name","Brand","Category","Pack size","Packaging","Product variant","Barcode","Manufacturer","Google Images","Status"].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.key} className="border-t text-sm"><td className="p-3"><input type="checkbox" checked={row.selected} disabled={row.status!=="New"} onChange={e=>updateRow(row.key,{selected:e.target.checked})}/></td><td className="p-2 align-top"><textarea rows={Math.max(2,Math.min(5,Math.ceil(row.name.length/48)))} value={row.name} title={row.name} onChange={e=>updateRow(row.key,{name:e.target.value})} className="w-[440px] min-w-[440px] resize-y whitespace-pre-wrap break-words rounded-lg border bg-slate-50 px-3 py-2 leading-5"/></td><td className="p-2"><input value={row.brand} onChange={e=>updateRow(row.key,{brand:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><select value={row.category_id} onChange={e=>updateRow(row.key,{category_id:e.target.value})} className="w-40 rounded-lg border bg-slate-50 px-2 py-2"><option value="">Uncategorised</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></td><td className="p-2"><input value={row.pack_size} onChange={e=>updateRow(row.key,{pack_size:e.target.value,weight:e.target.value})} className="w-28 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.packaging_type} onChange={e=>updateRow(row.key,{packaging_type:e.target.value})} className="w-28 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.product_variant} onChange={e=>updateRow(row.key,{product_variant:e.target.value})} className="w-32 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.barcode} onChange={e=>updateRow(row.key,{barcode:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.manufacturer} onChange={e=>updateRow(row.key,{manufacturer:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-3"><a href={"https://www.google.com/search?tbm=isch&q="+encodeURIComponent(row.name.trim()+" "+row.brand.trim()+" product packaging")} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs font-semibold text-emerald-700"><Search size={13}/> Search</a></td><td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.status==="New"?"bg-blue-50 text-blue-700":"bg-slate-100 text-slate-600"}`}>{row.status}</span></td></tr>)}</tbody></table></div>
    </>}
    {stage==="images"&&<>
            <div className="sticky top-0 z-20 -mx-1 flex justify-end border-b border-slate-200 bg-white/95 px-1 py-3 backdrop-blur"><button onClick={()=>{setRows([]);setStage("upload");setNotice("Catalogue import and image review complete. Upload another CSV when ready.");}} className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm">Finish</button></div>
<div className="grid grid-cols-2 lg:grid-cols-3 gap-3"><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Imported products</div><div className="mt-1 text-2xl font-bold">{rows.length}</div></div><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Images saved</div><div className="mt-1 text-2xl font-bold text-emerald-700">{rows.filter(r=>!!r.imageUrl).length}</div></div><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Images remaining</div><div className="mt-1 text-2xl font-bold">{rows.filter(r=>!r.imageUrl).length}</div></div></div>
      <p className="text-sm text-slate-600">Add product images manually: search Google Images, copy the direct image address from the exact product image, paste it below, and save. No automatic image discovery runs during import.</p>
      <div className="space-y-4">{rows.map(row=><div key={row.key} className="rounded-xl border bg-white p-4 space-y-3"><div className="flex flex-wrap items-center gap-3"><div className="h-20 w-20 shrink-0 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden">{row.imageUrl?<img src={row.imageUrl} alt={row.name} className="h-full w-full object-contain"/>:<ImageIcon className="text-slate-300"/>}</div><div className="min-w-0 flex-1"><div className="font-semibold text-slate-900">{row.name}</div><div className="text-xs text-slate-500">{row.brand||"No brand"} ┬╖ {row.pack_size||row.weight||"Pack size not set"} · {row.packaging_type||"Packaging not set"} · {row.product_variant||"No product variant"} · {row.barcode||"No barcode"}</div><div className="text-xs text-slate-400">{row.id}</div></div><span className="text-xs text-slate-500">{row.imageUrl?"Image selected":"Image not selected"}</span></div>
        <div className="space-y-2 rounded-lg bg-slate-50 p-3">
          <label className="block text-xs font-semibold text-slate-700">1. Search for this product on Google Images</label>
          <div className="grid gap-2 md:grid-cols-[1fr_auto]"><input value={row.imageQuery} onChange={e=>updateRow(row.key,{imageQuery:e.target.value})} placeholder="Product name (already filled in)" className="rounded-lg border bg-white px-3 py-2 text-sm"/><a href={"https://www.google.com/search?tbm=isch&q="+encodeURIComponent((row.imageQuery||row.name).trim()+" "+(row.brand||"")+" product packaging")} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white"><Search size={15}/> Search Google Images <ExternalLink size={13}/></a></div>
          {row.searching&&<p className="text-xs text-emerald-700">Searching image sourcesΓÇª</p>}
          {row.imageResults.length>0&&<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{row.imageResults.slice(0,8).map((result,index)=><button type="button" key={result.image+index} onClick={()=>updateRow(row.key,{imageUrl:result.image,imageMessage:"Candidate selected. Save it only after confirming the exact product and pack size."})} className={`overflow-hidden rounded-lg border bg-white text-left hover:border-emerald-500 ${row.imageUrl===result.image?"border-emerald-500 ring-2 ring-emerald-100":""}`}><div className="h-24 bg-slate-100"><img src={result.image} alt={result.name} className="h-full w-full object-contain" loading="lazy"/></div><div className="p-2"><div className="line-clamp-2 text-[10px] font-semibold text-slate-700">{result.name}</div><div className="mt-1 text-[10px] text-slate-500">{result.source} ┬╖ {(result as any).score ?? 0}/100</div></div></button>)}</div>}
          <label className="block pt-2 text-xs font-semibold text-slate-700">2. Paste or confirm the image address here</label>
          <input value={row.imageUrl} onChange={e=>updateRow(row.key,{imageUrl:e.target.value,imageMessage:""})} placeholder="Paste image address here ΓÇö for example, https://ΓÇªjpg" className="w-full rounded-lg border-2 border-emerald-300 bg-white px-3 py-3 text-sm focus:border-emerald-500 focus:outline-none"/>
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">Copy image address from the image itself, not the Google results page.</p><button disabled={row.savingImage||!row.imageUrl} onClick={()=>void saveImage(row.key)} className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Save shared image URL</button></div>
        </div>
        {row.imageMessage&&<p className="text-xs text-slate-600">{row.imageMessage}</p>}
      </div>)}</div>
    </>}
    </>}
  </div>;
}
