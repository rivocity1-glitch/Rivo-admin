import React,{useState} from "react";
import {FileSpreadsheet,Image as ImageIcon} from "lucide-react";
import SmartCatalogueImport from "./SmartCatalogueImport";
import CatalogueMediaManager from "./CatalogueMediaManager";

export function CatalogueManagement(){
 const [tab,setTab]=useState<"media"|"csv">("media");
 return <div className="space-y-5">
  <div><div className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</div><h1 className="mt-1 text-2xl font-bold text-slate-900">Product Catalogue</h1><p className="mt-1 text-sm text-slate-500">Manage one shared product identity across vendors, review default product images, and import new product records. Vendor prices and stock stay independent.</p></div>
  <div className="inline-flex flex-wrap gap-2 rounded-xl border bg-white p-1.5 shadow-sm">
   <button onClick={()=>setTab("media")} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold ${tab==="media"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}><ImageIcon size={16}/> Review Default Images & Aliases</button>
   <button onClick={()=>setTab("csv")} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold ${tab==="csv"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}><FileSpreadsheet size={16}/> Smart CSV Import</button>
  </div>
  {tab==="media"?<CatalogueMediaManager/>:<SmartCatalogueImport/>}
 </div>;
}
