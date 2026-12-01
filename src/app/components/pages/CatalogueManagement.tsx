import React, { useState } from "react";
import { FileSpreadsheet, Image as ImageIcon, Layers3 } from "lucide-react";
import SmartCatalogueImport from "./SmartCatalogueImport";
import CatalogueMediaManager from "./CatalogueMediaManager";
import CatalogueEngineQueue from "./CatalogueEngineQueue";

type CatalogueTab = "media" | "csv" | "engine";

export function CatalogueManagement() {
  const [tab, setTab] = useState<CatalogueTab>("media");

  const tabs: Array<{ id: CatalogueTab; label: string; icon: React.ReactNode }> = [
    { id: "media", label: "Master Images & Aliases", icon: <ImageIcon size={16} /> },
    { id: "engine", label: "Image Acquisition Queue", icon: <Layers3 size={16} /> },
    { id: "csv", label: "Smart CSV Import", icon: <FileSpreadsheet size={16} /> },
  ];

  return (
    <div className="space-y-5">
      <div>
        <div className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</div>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Product Catalogue</h1>
        <p className="mt-1 text-sm text-slate-500">
          Manage shared product identities, acquire and review default images, and import product records.
          Vendor prices, stock, and vendor-owned photos remain independent.
        </p>
      </div>

      <div className="inline-flex flex-wrap gap-2 rounded-xl border bg-white p-1.5 shadow-sm">
        {tabs.map(item => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors ${
              tab === item.id ? "bg-emerald-600 text-white" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {tab === "media" ? (
        <CatalogueMediaManager />
      ) : tab === "engine" ? (
        <CatalogueEngineQueue />
      ) : (
        <SmartCatalogueImport />
      )}
    </div>
  );
}
