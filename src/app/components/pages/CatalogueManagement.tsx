import React, { useState } from "react";
import { BookOpen, Image as ImageIcon, GitMerge } from "lucide-react";
import { ProductCatalogue } from "./ProductCatalogue";
import { ProductImages } from "./ProductImages";
import { CatalogueReconciliation } from "./CatalogueReconciliation";

type Section = "catalogue" | "images" | "reconciliation";

const sections: { id: Section; label: string; description: string; icon: React.ReactNode }[] = [
  { id: "catalogue", label: "Master Catalogue", description: "Manage master product details, RC codes, categories and aliases.", icon: <BookOpen size={16} /> },
  { id: "images", label: "Product Images", description: "Bulk match, review and upload canonical product images.", icon: <ImageIcon size={16} /> },
  { id: "reconciliation", label: "Vendor Link Review", description: "Connect vendor listings to the correct image-bearing master products.", icon: <GitMerge size={16} /> },
];

export function CatalogueManagement() {
  const [active, setActive] = useState<Section>("catalogue");

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Catalogue Management</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">Manage the shared product catalogue, canonical images and vendor-to-master product links from one workspace.</p>
      </div>

      <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-2 md:grid-cols-3">
        {sections.map(section => (
          <button
            key={section.id}
            type="button"
            onClick={() => setActive(section.id)}
            className={`flex min-w-0 items-start gap-3 rounded-lg border px-3 py-3 text-left transition-colors ${active === section.id ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-transparent text-slate-600 hover:bg-slate-50"}`}
          >
            <span className={`mt-0.5 shrink-0 ${active === section.id ? "text-emerald-600" : "text-slate-400"}`}>{section.icon}</span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{section.label}</span>
              <span className="mt-1 block text-xs leading-relaxed text-slate-500">{section.description}</span>
            </span>
          </button>
        ))}
      </div>

      {active === "catalogue" && <ProductCatalogue />}
      {active === "images" && <ProductImages />}
      {active === "reconciliation" && <CatalogueReconciliation />}
    </div>
  );
}
