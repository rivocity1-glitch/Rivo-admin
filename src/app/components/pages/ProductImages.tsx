import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2, AlertCircle, Image as ImageIcon, FolderOpen, RefreshCw,
  Search, UploadCloud, XCircle, Clock3, HardDrive, ScanSearch
} from "lucide-react";
import { supabase } from "../../../lib/supabase";

type Product = {
  id: string;
  source_catalogue_id: string | null;
  name: string | null;
  brand: string | null;
  barcode: string | null;
  weight: string | null;
  image_url: string | null;
  candidate_image_url: string | null;
  verification_status: string | null;
  data_review_status: string | null;
};
type QueueItem = {
  key: string;
  file: File;
  relativePath: string;
  previewUrl: string;
  product: Product | null;
  matchReason: string;
  status: "matched" | "unmatched" | "uploaded" | "failed";
  error?: string;
};
const BUCKET = "product-images";
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const normalize = (value: string) => value.toLowerCase().normalize("NFKD")
  .replace(/\.[a-z0-9]{2,5}$/i, "")
  .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const bytes = (n: number) => n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`;
const message = (error: any) => error?.message || "Unexpected error.";

async function makeWebp(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const max = 600;
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not create an image canvas.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.80));
    if (!blob) throw new Error("WebP conversion failed for this image.");
    if (blob.size > MAX_FILE_BYTES) throw new Error(`Optimized image is still larger than 2 MB (${bytes(blob.size)}).`);
    return blob;
  } finally {
    bitmap.close();
  }
}

function matchFile(file: File, products: Product[]) {
  const stem = file.name.replace(/\.[^.]+$/, "");
  const normalized = normalize(stem);
  const digits = stem.replace(/\D/g, "");
  if (digits.length >= 8) {
    const barcodeMatches = products.filter(p => p.barcode && p.barcode.replace(/\D/g, "") === digits);
    if (barcodeMatches.length === 1) return { product: barcodeMatches[0], reason: "Exact barcode" };
  }
  const codeMatch = products.filter(p => (p.source_catalogue_id || "").trim().toLowerCase() === stem.trim().toLowerCase());
  if (codeMatch.length === 1) return { product: codeMatch[0], reason: `Exact catalogue code: ${codeMatch[0].source_catalogue_id}` };
  if (codeMatch.length > 1) return { product: null, reason: "Duplicate catalogue code; manual review required" };
  const idMatch = products.find(p => p.id.toLowerCase() === stem.toLowerCase());
  if (idMatch) return { product: idMatch, reason: "Exact catalogue UUID" };
  const exact = products.filter(p => {
    const keys = [p.name, [p.brand, p.name, p.weight].filter(Boolean).join(" "), [p.name, p.weight].filter(Boolean).join(" ")]
      .filter(Boolean).map(v => normalize(String(v)));
    return keys.includes(normalized);
  });
  if (exact.length === 1) return { product: exact[0], reason: "Exact product name" };
  if (exact.length > 1) return { product: null, reason: "Ambiguous exact name" };
  return { product: null, reason: "No safe automatic match" };
}

export function ProductImages() {
  const [products, setProducts] = useState<Product[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "matched" | "unmatched" | "uploaded">("all");
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const folderInput = useRef<HTMLInputElement>(null);
  const [manualProduct, setManualProduct] = useState<Record<string, string>>({});
  const [manualQuery, setManualQuery] = useState<Record<string, string>>({});
  const [activeSearchKey, setActiveSearchKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setNotice("");
    try {
      const all: Product[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("universal_products")
          .select("id,source_catalogue_id,name,brand,barcode,weight,image_url,candidate_image_url,verification_status,data_review_status")
          .order("name").range(from, from + 999);
        if (error) throw error;
        all.push(...(data || []) as Product[]);
        if (!data || data.length < 1000) break;
      }
      setProducts(all);
    } catch (error) {
      setNotice(message(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadProducts(); }, [loadProducts]);

  useEffect(() => { setPage(1); }, [filter, query]);

  const stats = useMemo(() => ({
    total: products.length,
    approved: products.filter(p => !!p.image_url).length,
    missing: products.filter(p => !p.image_url).length,
    matched: queue.filter(q => q.status === "matched").length,
    unmatched: queue.filter(q => q.status === "unmatched").length,
    uploaded: queue.filter(q => q.status === "uploaded").length,
  }), [products, queue]);

  const filteredQueue = useMemo(() => queue.filter(item => {
    const matchesFilter = filter === "all" || item.status === filter;
    const text = query.trim().toLowerCase();
    const matchesSearch = !text || [
      item.file.name, item.product?.source_catalogue_id, item.product?.name, item.product?.brand, item.product?.barcode
    ].some(value => String(value || "").toLowerCase().includes(text));
    return matchesFilter && matchesSearch;
  }), [queue, filter, query]);
  const visibleQueue = useMemo(() => filteredQueue.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filteredQueue, page]);

  async function scanFolder(files: FileList | null) {
    if (!files?.length) return;
    setScanning(true);
    setNotice("");
    try {
      const imageFiles = Array.from(files).filter(file =>
        file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|gif|tiff?)$/i.test(file.name)
      );
      queue.forEach(item => URL.revokeObjectURL(item.previewUrl));
      const next: QueueItem[] = imageFiles.map((file, index) => {
        const result = matchFile(file, products);
        return {
          key: `${file.name}-${file.size}-${file.lastModified}-${index}`,
          file,
          relativePath: (file as any).webkitRelativePath || file.name,
          previewUrl: URL.createObjectURL(file),
          product: result.product,
          matchReason: result.reason,
          status: result.product ? "matched" : "unmatched",
        };
      });
      setQueue(next);
      setPage(1);
      setNotice(`Scanned ${imageFiles.length.toLocaleString()} image files. ${next.filter(x => x.product).length.toLocaleString()} were safely matched. Unmatched files require manual assignment.`);
      setFilter("all");
    } catch (error) {
      setNotice(message(error));
    } finally {
      setScanning(false);
      if (folderInput.current) folderInput.current.value = "";
    }
  }

  function assignProduct(key: string, productId: string) {
    const product = products.find(p => p.id === productId) || null;
    setQueue(current => current.map(item => item.key === key ? {
      ...item, product, status: product ? "matched" : "unmatched",
      matchReason: product ? "Manually assigned" : "No product selected", error: undefined
    } : item));
  }

  async function approveAndUpload(item: QueueItem, rightsConfirmed = false) {
    if (!item.product) return;
    if (!rightsConfirmed && !window.confirm("Confirm that this image accurately depicts the selected product and that RivoCity has permission to use it commercially. Continue with approval and upload?")) return;
    if (item.product.image_url && !window.confirm("This product already has a canonical image. Replace it with this image?")) return;
    setUploadingKey(item.key);
    setNotice("");
    try {
      const webp = await makeWebp(item.file);
      const objectPath = `${item.product.id}/main.webp`;
      const { error: uploadError } = await supabase.storage.from(BUCKET).upload(objectPath, webp, {
        contentType: "image/webp", upsert: true, cacheControl: "31536000"
      });
      if (uploadError) throw uploadError;
      const { data: publicData } = supabase.storage.from(BUCKET).getPublicUrl(objectPath);
      // Keep the canonical field and shared gallery in sync. Customer and
      // vendor apps read the gallery first and use universal_products.image_url
      // as the compatibility fallback.
      const { error: demoteError } = await supabase.from("universal_product_images")
        .update({ is_primary: false })
        .eq("universal_product_id", item.product.id);
      if (demoteError) throw demoteError;

      const { data: existingGalleryImage, error: galleryReadError } = await supabase
        .from("universal_product_images")
        .select("id")
        .eq("universal_product_id", item.product.id)
        .eq("image_url", publicData.publicUrl)
        .maybeSingle();
      if (galleryReadError) throw galleryReadError;

      if (existingGalleryImage?.id) {
        const { error: galleryUpdateError } = await supabase.from("universal_product_images")
          .update({ is_primary: true, source: "admin" })
          .eq("id", existingGalleryImage.id);
        if (galleryUpdateError) throw galleryUpdateError;
      } else {
        const { error: galleryInsertError } = await supabase.from("universal_product_images").insert({
          universal_product_id: item.product.id,
          image_url: publicData.publicUrl,
          is_primary: true,
          source: "admin"
        });
        if (galleryInsertError) throw galleryInsertError;
      }

      const { error: updateError } = await supabase.from("universal_products").update({
        image_url: publicData.publicUrl,
        candidate_image_url: null,
        verification_status: "approved",
        data_review_status: "approved"
      }).eq("id", item.product.id);
      if (updateError) throw updateError;
      setQueue(current => current.map(row => row.key === item.key ? { ...row, status: "uploaded", error: undefined } : row));
      setProducts(current => current.map(p => p.id === item.product!.id ? {
        ...p, image_url: publicData.publicUrl, candidate_image_url: null,
        verification_status: "approved", data_review_status: "approved"
      } : p));
      setNotice(`Approved and uploaded ${item.file.name} (${bytes(webp.size)} WebP).`);
    } catch (error) {
      setQueue(current => current.map(row => row.key === item.key ? { ...row, error: message(error) } : row));
      setNotice(`Upload failed for ${item.file.name}: ${message(error)}`);
    } finally {
      setUploadingKey(null);
    }
  }

  // A folder can contain several images that all match one product name
  // (for example front/back pack shots). Do not let bulk-add overwrite that
  // product repeatedly; those rows must be reviewed and assigned individually.
  const exactCandidateRows = queue.filter(item =>
    item.status === "matched" &&
    !!item.product &&
    !item.product.image_url &&
    /^(Exact catalogue code|Exact barcode|Exact catalogue UUID|Exact product name)/.test(item.matchReason)
  );
  const exactMatchCounts = new Map<string, number>();
  exactCandidateRows.forEach(item => {
    const productId = item.product!.id;
    exactMatchCounts.set(productId, (exactMatchCounts.get(productId) || 0) + 1);
  });
  const exactUnapprovedMatches = exactCandidateRows.filter(item =>
    exactMatchCounts.get(item.product!.id) === 1
  );

  async function approveAllExactMatches() {
    if (uploadingKey || exactUnapprovedMatches.length === 0) return;
    const confirmed = window.confirm(
      `Approve and upload ${exactUnapprovedMatches.length} exact matches? Confirm that every image depicts its assigned product and RivoCity has commercial usage rights for all selected images. Products with existing canonical images and uncertain matches are excluded.`
    );
    if (!confirmed) return;
    for (const item of exactUnapprovedMatches) {
      await approveAndUpload(item, true);
    }
  }

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Product Image Manager</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">Scan your local product-image folder, match files to the shared catalogue, preview, optimize to WebP and upload approved images only.</p>
      </div>
      <div className="flex gap-2">
        <button onClick={() => void loadProducts()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-sm font-semibold"><RefreshCw size={16} className={loading ? "animate-spin" : ""}/> Refresh</button>
        <button onClick={() => folderInput.current?.click()} disabled={loading || scanning} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><FolderOpen size={16}/> {scanning ? "ScanningΓÇª" : "Select image folder"}</button>
        <input ref={folderInput} type="file" accept="image/*" multiple className="hidden" {...({ webkitdirectory: "", directory: "" } as any)} onChange={e => void scanFolder(e.target.files)}/>
      </div>
    </header>

    {notice && <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">{notice}</div>}

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        ["Master products", stats.total, PackageIcon],
        ["Approved images", stats.approved, CheckCircle2],
        ["Missing images", stats.missing, ImageIcon],
        ["Local files matched", stats.matched, ScanSearch],
      ].map(([label, value, Icon]: any) => <div key={label} className="rounded-xl border bg-white p-4">
        <div className="flex items-center justify-between text-xs text-slate-500"><span>{label}</span><Icon size={17} className="text-emerald-600"/></div>
        <div className="mt-2 text-2xl font-bold text-slate-900">{Number(value).toLocaleString()}</div>
      </div>)}
    </div>

    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
      <div className="flex items-center gap-2 font-semibold"><HardDrive size={17}/> Local-first image processing</div>
      <p className="mt-1 text-xs leading-5">Original files stay on your computer. Images are resized to a maximum 600 ├ù 600 px and converted to WebP at 80% quality only when you approve an upload. Maximum uploaded file size: 2 MB. This page does not upload the selected folder automatically.</p>
    </div>

    <div className="rounded-xl border bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold text-slate-900">Local image review queue</h2><p className="text-xs text-slate-500">{queue.length.toLocaleString()} scanned files ┬╖ {stats.uploaded} uploaded in this session ┬╖ {stats.unmatched} unmatched</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void approveAllExactMatches()} disabled={uploadingKey !== null || exactUnapprovedMatches.length === 0} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">
            Add all exact matches ({exactUnapprovedMatches.length})
          </button>
          {(["all", "matched", "unmatched", "uploaded"] as const).map(value => <button key={value} onClick={() => setFilter(value)} className={`rounded-lg px-3 py-2 text-xs font-semibold capitalize ${filter === value ? "bg-emerald-600 text-white" : "border text-slate-600"}`}>{value}</button>)}
        </div>
      </div>
      <div className="flex gap-2 border-b p-3">
        <div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search filename, product, brand or barcode" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div>
      </div>
      {loading ? <div className="p-10 text-center text-sm text-slate-500">Loading shared catalogueΓÇª</div> :
       visibleQueue.length === 0 ? <div className="p-10 text-center"><ImageIcon className="mx-auto text-slate-300" size={28}/><p className="mt-2 text-sm font-semibold text-slate-700">No files in this view</p><p className="mt-1 text-xs text-slate-500">Select your _REVIEW_REQUIRED folder to scan local images.</p></div> :
       <div className="divide-y">{visibleQueue.map(item => <div key={item.key} className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-slate-50"><img src={item.previewUrl} alt="" className="h-full w-full object-contain" /></div>
          <div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-900">{item.file.name}</p><p className="truncate text-xs text-slate-500">{item.relativePath}</p><p className="text-[11px] text-slate-400">{bytes(item.file.size)} ┬╖ {item.matchReason}</p>{item.error && <p className="mt-1 text-xs text-red-600">{item.error}</p>}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:w-[44%]">
          <div className="relative min-w-0 flex-1">
            <input
              value={item.product ? `${item.product.source_catalogue_id ? item.product.source_catalogue_id + " ┬╖ " : ""}${item.product.name || "Unnamed"} ΓÇö ${item.product.brand || "No brand"}` : manualQuery[item.key] || ""}
              onFocus={() => setActiveSearchKey(item.key)}
              onBlur={() => window.setTimeout(() => setActiveSearchKey(current => current === item.key ? null : current), 150)}
              onChange={e => {
                const value = e.target.value;
                setActiveSearchKey(item.key);
                setManualQuery(v => ({ ...v, [item.key]: value }));
                if (item.product) assignProduct(item.key, "");
              }}
              placeholder="Search by RC product code, name, brand or barcodeΓÇª"
              className="w-full rounded-lg border p-2 text-xs"
            />
            {!item.product && activeSearchKey === item.key && (manualQuery[item.key] || "").trim().length >= 2 && (
              <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border bg-white shadow-xl">
                {products.filter(p => {
                  const q = (manualQuery[item.key] || "").toLowerCase();
                  return [p.source_catalogue_id, p.name, p.brand, p.barcode].some(v => String(v || "").toLowerCase().includes(q));
                }).slice(0, 20).map(p => (
                  <button type="button" key={p.id} onClick={() => {
                    setManualProduct(v => ({ ...v, [item.key]: p.id }));
                    setManualQuery(v => ({ ...v, [item.key]: "" }));
                    setActiveSearchKey(null);
                    assignProduct(item.key, p.id);
                  }} className="block w-full border-b px-3 py-2 text-left text-xs hover:bg-emerald-50">
                    <span className="font-semibold">{p.name}</span>
                    <span className="ml-1 text-slate-500">{p.source_catalogue_id ? `┬╖ ${p.source_catalogue_id}` : ""} {p.brand || "No brand"} {p.barcode ? `┬╖ ${p.barcode}` : ""}</span>
                  </button>
                ))}
              </div>
            )}
            {item.product && <button type="button" onClick={() => {assignProduct(item.key, "");setManualProduct(v=>({...v,[item.key]:""}));}} className="mt-1 text-[10px] text-rose-600">Clear product match</button>}
          </div>
          {item.status === "uploaded" ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 size={15}/> Uploaded</span> :
           <button onClick={() => void approveAndUpload(item)} disabled={!item.product || uploadingKey !== null} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">{uploadingKey === item.key ? <RefreshCw size={14} className="animate-spin"/> : <UploadCloud size={14}/>} Approve & upload</button>}
        </div>
       </div>)}</div>}
      {filteredQueue.length > PAGE_SIZE && <div className="flex items-center justify-between border-t p-3 text-xs text-slate-500">
        <span>Showing {((page - 1) * PAGE_SIZE) + 1}ΓÇô{Math.min(page * PAGE_SIZE, filteredQueue.length)} of {filteredQueue.length.toLocaleString()} files</span>
        <div className="flex gap-2">
          <button type="button" disabled={page === 1} onClick={() => setPage(p => Math.max(1, p - 1))} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button>
          <button type="button" disabled={page * PAGE_SIZE >= filteredQueue.length} onClick={() => setPage(p => p + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button>
        </div>
      </div>}
    </div>
    <p className="text-xs text-slate-500">Automatic matching uses the exact RC catalogue code (for example RC-P02268), barcode, catalogue UUID or exact normalized product name. Manual search also accepts the RC code. Uncertain files stay unmatched for manual assignment. Uploads replace the product's single canonical image at <code className="rounded bg-slate-100 px-1">product-images/&lt;product-id&gt;/main.webp</code>.</p>
  </section>;
}

function PackageIcon(props: any) {
  return <ImageIcon {...props}/>;
}
