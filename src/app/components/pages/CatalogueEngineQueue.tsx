import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";
import { supabase } from "../../../lib/supabase";

type CandidateStatus = "pending" | "approved_for_export" | "published" | "rejected";
type Candidate = {
  id: string;
  original_filename: string;
  stored_filename: string;
  sha256: string;
  source?: string | null;
  source_url?: string | null;
  rights_status: string;
  rights_note?: string | null;
  suggested_product_id?: string | null;
  status: CandidateStatus;
  metadata?: Record<string, unknown>;
};
type Match = {
  product_id: string;
  name: string;
  brand?: string | null;
  confidence: number;
  match_type: string;
  reasons: string[];
};

const RIGHTS = [
  { value: "licensed", label: "Licensed" },
  { value: "permission_granted", label: "Permission granted" },
  { value: "public_domain", label: "Public domain" },
  { value: "internal_asset", label: "Rivo-owned / internal asset" },
];

function parseImageUrls(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && /^https?:\/\//i.test(item.trim())).map(item => item.trim());
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === "string" && /^https?:\/\//i.test(item.trim())).map(item => item.trim());
  } catch { /* A plain URL is the legacy single-image format. */ }
  return /^https?:\/\//i.test(value.trim()) ? [value.trim()] : [];
}

async function invokeJson(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke("catalogue-engine-proxy", {
    body: { action, payload },
  });
  if (error) throw new Error(error.message || "Catalogue Engine request failed.");
  if (data?.success === false) throw new Error(data.error || "Catalogue Engine request failed.");
  return data;
}

async function invokeForm(form: FormData) {
  const { data, error } = await supabase.functions.invoke("catalogue-engine-proxy", { body: form });
  if (error) throw new Error(error.message || "Catalogue Engine request failed.");
  if (data?.success === false) throw new Error(data.error || "Catalogue Engine request failed.");
  return data;
}

async function invokeBlob(action: string, payload: Record<string, unknown> = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Admin session expired. Sign in again.");

  const url = String(import.meta.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || "");
  if (!url || !anonKey) throw new Error("Supabase URL or anon key is not configured.");

  const response = await fetch(url + "/functions/v1/catalogue-engine-proxy", {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + session.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, payload }),
  });
  if (!response.ok) {
    const text = await response.text();
    let message = text || "Catalogue Engine request failed.";
    try { message = JSON.parse(text).error || JSON.parse(text).detail || message; } catch { /* keep response text */ }
    throw new Error(message);
  }
  return response.blob();
}

function CandidatePreview({ candidateId }: { candidateId: string }) {
  const imageRef = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    const element = imageRef.current;
    if (!element) return;

    const load = async () => {
      try {
        const blob = await invokeBlob("admin_candidate_file", { candidate_id: candidateId });
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (active) setFailed(true);
      }
    };

    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void load();
      }
    }, { rootMargin: "160px" });
    observer.observe(element);

    return () => {
      active = false;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [candidateId]);

  return (
    <div ref={imageRef} className="flex h-48 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white">
      {src ? (
        <img src={src} alt="Candidate product" className="h-full w-full object-contain" />
      ) : (
        <div className="flex flex-col items-center gap-2 text-xs text-slate-400">
          <ImageIcon className="h-8 w-8" />
          {failed ? "Preview unavailable" : "Image preview loads when visible"}
        </div>
      )}
    </div>
  );
}

export default function CatalogueEngineQueue() {
  const [status, setStatus] = useState("pending");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [matches, setMatches] = useState<Record<string, Match[]>>({});
  const [selectedProducts, setSelectedProducts] = useState<Record<string, Match>>({});
  const [rights, setRights] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [searchTerms, setSearchTerms] = useState<Record<string, string>>({});
  const [makePrimary, setMakePrimary] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [diagnostics, setDiagnostics] = useState<Record<string, any> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await invokeJson("admin_candidate_list", {
        status: status || undefined,
        limit: 100,
      });
      const rows = Array.isArray(data?.results) ? data.results : [];
      setCandidates(rows);
      setMatches({});
      setSelectedProducts({});
      setRights(Object.fromEntries(rows.map((row: Candidate) => [row.id, RIGHTS.some(x => x.value === row.rights_status) ? row.rights_status : ""])));
      setNotes(Object.fromEntries(rows.map((row: Candidate) => [row.id, row.rights_note || ""])));
      setNotice(rows.length ? `Loaded ${rows.length} image candidates.` : "No candidates in this queue.");
    } catch (e: any) {
      setError(e?.message || "Could not load image candidates.");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  const checkConnection = async () => {
    setBusyId("diagnostics");
    setError("");
    try {
      const data = await invokeJson("admin_diagnostics");
      setDiagnostics(data?.checks || {});
      setNotice(data?.status === "ready"
        ? "Engine and required Supabase tables / Storage bucket are ready."
        : "Diagnostics found a missing schema or Storage configuration. Review the checks below.");
    } catch (e: any) {
      setError(e?.message || "Could not run Supabase diagnostics.");
    } finally {
      setBusyId(null);
    }
  };

  const suggest = async (candidate: Candidate) => {
    setBusyId(candidate.id);
    setError("");
    try {
      const data = await invokeJson("admin_suggest_match", { candidate_id: candidate.id });
      const rows: Match[] = Array.isArray(data?.matches) ? data.matches : [];
      setMatches(current => ({ ...current, [candidate.id]: rows }));
      const preferred = rows.find(row => row.product_id === candidate.suggested_product_id) || rows[0];
      setSelectedProducts(current => {
        const next = { ...current };
        if (preferred) next[candidate.id] = preferred;
        else delete next[candidate.id];
        return next;
      });
      setNotice(rows.length ? `Found ${rows.length} possible master products for ${candidate.original_filename}.` : "No likely master product found. Check the filename or use the existing Catalogue Management search.");
    } catch (e: any) {
      setError(e?.message || "Could not suggest a master product.");
    } finally {
      setBusyId(null);
    }
  };

  const manualSearch = async (candidate: Candidate) => {
    const query = (searchTerms[candidate.id] || "").trim();
    if (!query) {
      setError("Enter a product name or brand to search the master catalogue.");
      return;
    }
    setBusyId(candidate.id);
    setError("");
    try {
      const data = await invokeJson("admin_match", { name: query });
      const rows: Match[] = Array.isArray(data?.matches) ? data.matches : [];
      setMatches(current => ({ ...current, [candidate.id]: rows }));
      setSelectedProducts(current => {
        const next = { ...current };
        if (rows.length) next[candidate.id] = rows[0];
        else delete next[candidate.id];
        return next;
      });
      setNotice(rows.length ? `Found ${rows.length} possible master products for "${query}".` : "No matching master product found.");
    } catch (e: any) {
      setError(e?.message || "Master catalogue search failed.");
    } finally {
      setBusyId(null);
    }
  };

  const review = async (candidate: Candidate, action: "approve_for_export" | "reject") => {
    const selected = selectedProducts[candidate.id];
    if (action === "approve_for_export" && !selected?.product_id) {
      setError("Select a master product before approving this image.");
      return;
    }
    if (action === "approve_for_export" && !RIGHTS.some(option => option.value === rights[candidate.id])) {
      setError("Select the actual usage-rights status before approving.");
      return;
    }
    if (action === "approve_for_export" && !notes[candidate.id]?.trim()) {
      setError("Add the licence or ownership evidence before approving.");
      return;
    }
    setBusyId(candidate.id);
    setError("");
    try {
      const form = new FormData();
      form.append("proxy_action", "admin_review");
      form.append("candidate_id", candidate.id);
      form.append("action", action);
      if (action === "approve_for_export") {
        form.append("product_id", selected.product_id);
        form.append("rights_status", rights[candidate.id] || "licensed");
        form.append("rights_note", notes[candidate.id].trim());
      }
      await invokeForm(form);
      setNotice(action === "reject" ? "Candidate rejected." : "Candidate approved. It is ready to publish to the shared catalogue.");
      await load();
    } catch (e: any) {
      setError(e?.message || "Could not update candidate review status.");
    } finally {
      setBusyId(null);
    }
  };

  const publish = async (candidate: Candidate) => {
    const productId = candidate.suggested_product_id;
    if (!productId) {
      setError("Approved candidate has no linked master product. Re-open review and select one.");
      return;
    }
    setBusyId(candidate.id);
    setError("");
    setNotice("Publishing approved image to the shared catalogue…");
    try {
      const diagnosticResult = await invokeJson("admin_diagnostics");
      setDiagnostics(diagnosticResult?.checks || {});
      if (diagnosticResult?.status !== "ready" || diagnosticResult?.checks?.storage_bucket?.public !== true) {
        throw new Error("Supabase diagnostics are not ready. Confirm catalogue tables and a public product-images bucket before publishing.");
      }
      const blob = await invokeBlob("admin_candidate_file", { candidate_id: candidate.id });
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) throw new Error("Admin session expired. Sign in again.");

      const objectPath = `admin-catalogue/${productId}/${candidate.id}.webp`;
      const { error: uploadError } = await supabase.storage
        .from("product-images")
        .upload(objectPath, blob, {
          upsert: true,
          contentType: "image/webp",
          cacheControl: "31536000",
        });
      if (uploadError) throw uploadError;
      const publicUrl = supabase.storage.from("product-images").getPublicUrl(objectPath).data.publicUrl;
      if (!publicUrl) throw new Error("Storage did not return a product image URL.");

      const sourceTag = `rivo-engine:${candidate.id}`;
      const [{ data: existingRows, error: existingError }, { data: galleryRows, error: galleryError }, { data: master, error: masterError }] = await Promise.all([
        supabase.from("universal_product_images")
          .select("id,image_url,is_primary,source")
          .eq("universal_product_id", productId)
          .eq("source", sourceTag)
          .limit(1),
        supabase.from("universal_product_images")
          .select("id,is_primary")
          .eq("universal_product_id", productId),
        supabase.from("universal_products")
          .select("image_url")
          .eq("id", productId)
          .single(),
      ]);
      if (existingError) throw existingError;
      if (galleryError) throw galleryError;
      if (masterError) throw masterError;

      const isPrimary = !!makePrimary[candidate.id] || (!master?.image_url && !(galleryRows || []).some((row: any) => row.is_primary));
      if (isPrimary && (galleryRows || []).length) {
        const { error } = await supabase.from("universal_product_images")
          .update({ is_primary: false })
          .eq("universal_product_id", productId);
        if (error) throw error;
      }

      const imageRow = {
        universal_product_id: productId,
        image_url: publicUrl,
        is_primary: isPrimary,
        source: sourceTag,
        created_by: authData.user.id,
      };
      const existing = existingRows?.[0];
      if (existing?.id) {
        const { error } = await supabase.from("universal_product_images").update(imageRow).eq("id", existing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("universal_product_images").insert(imageRow);
        if (error) throw error;
      }

      const masterUpdate: Record<string, unknown> = {
        candidate_image_url: null,
        verification_status: "approved",
        data_review_status: "approved",
      };
      if (isPrimary || !master?.image_url) masterUpdate.image_url = publicUrl;
      const { error: masterUpdateError } = await supabase.from("universal_products").update(masterUpdate).eq("id", productId);
      if (masterUpdateError) throw masterUpdateError;

      const form = new FormData();
      form.append("proxy_action", "admin_review");
      form.append("candidate_id", candidate.id);
      form.append("action", "mark_published");
      form.append("product_id", productId);
      await invokeForm(form);

      setNotice(`Published ${candidate.original_filename} to the shared catalogue.`);
      await load();
    } catch (e: any) {
      setError(e?.message || "Image publication failed. You can retry without creating a duplicate.");
    } finally {
      setBusyId(null);
    }
  };

  const cleanupLegacySharedImages = async () => {
    setBusyId("cleanup");
    setError("");
    setNotice("Scanning master and vendor image URLs…");
    try {
      const masterUrls = new Set<string>();
      for (const table of ["universal_products", "universal_product_images"] as const) {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase
            .from(table)
            .select("id,image_url")
            .not("image_url", "is", null)
            .order("id")
            .range(from, from + 999);
          if (error) throw error;
          (data || []).forEach((row: any) => parseImageUrls(row.image_url).forEach(url => masterUrls.add(url)));
          if (!data || data.length < 1000) break;
        }
      }
      if (!masterUrls.size) {
        setNotice("No master image URLs were found. No vendor rows were changed.");
        return;
      }

      const updates: Array<{ id: string; image_url: string | null }> = [];
      let scanned = 0;
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase
          .from("products")
          .select("id,image_url")
          .not("image_url", "is", null)
          .order("id")
          .range(from, from + 499);
        if (error) throw error;
        const rows = data || [];
        scanned += rows.length;

        for (const row of rows) {
          const images = parseImageUrls(row.image_url);
          if (!images.length) continue;
          const vendorImages = images.filter(url => !masterUrls.has(url));
          if (vendorImages.length === images.length) continue;
          updates.push({
            id: row.id,
            image_url: vendorImages.length
              ? (vendorImages.length === 1 ? vendorImages[0] : JSON.stringify(vendorImages))
              : null,
          });
        }
        if (rows.length < 500) break;
      }

      if (!updates.length) {
        setNotice(`Scanned ${scanned} vendor rows. No exact shared-image URL copies were found.`);
        return;
      }
      const confirmed = window.confirm(
        `Found ${updates.length} vendor product rows containing exact master-image URL copies. Remove only those shared URLs and preserve all other vendor image URLs?`
      );
      if (!confirmed) {
        setNotice(`Preview complete: ${updates.length} vendor rows would change. No changes were made.`);
        return;
      }

      let changed = 0;
      let failed = 0;
      for (let offset = 0; offset < updates.length; offset += 25) {
        const batch = updates.slice(offset, offset + 25);
        const results = await Promise.all(batch.map(async row => {
          const { error } = await supabase.from("products").update({ image_url: row.image_url }).eq("id", row.id);
          return !error;
        }));
        changed += results.filter(Boolean).length;
        failed += results.filter(result => !result).length;
      }
      setNotice(`Cleanup complete. Scanned ${scanned} vendor rows; updated ${changed}; failed updates: ${failed}. Vendor-specific image URLs were retained.`);
    } catch (e: any) {
      setError(e?.message || "Could not clean legacy shared image URL copies.");
    } finally {
      setBusyId(null);
    }
  };

  const exportBundle = async () => {
    setBusyId("export");
    setError("");
    try {
      const blob = await invokeBlob("admin_export");
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = "rivo-approved-master-images.zip";
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      setNotice("Approved image bundle downloaded.");
    } catch (e: any) {
      setError(e?.message || "Could not export approved images.");
    } finally {
      setBusyId(null);
    }
  };

  const counts = useMemo(() => ({
    pending: candidates.filter(x => x.status === "pending").length,
    approved: candidates.filter(x => x.status === "approved_for_export").length,
    published: candidates.filter(x => x.status === "published").length,
  }), [candidates]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Catalogue Engine Image Queue</h2>
          <p className="mt-1 text-xs text-slate-500">Review staged images, match the correct master product, record usage rights, then publish to Supabase.</p>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
            <span>Pending: <b className="text-slate-800">{counts.pending}</b></span>
            <span>Approved: <b className="text-slate-800">{counts.approved}</b></span>
            <span>Published: <b className="text-slate-800">{counts.published}</b></span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={status} onChange={e => setStatus(e.target.value)} className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
            <option value="pending">Pending</option>
            <option value="approved_for_export">Approved · ready to publish</option>
            <option value="published">Published</option>
            <option value="rejected">Rejected</option>
            <option value="">All candidates</option>
          </select>
          <button onClick={() => void checkConnection()} disabled={busyId === "diagnostics"} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {busyId === "diagnostics" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />} Check Supabase
          </button>
          <button onClick={() => void load()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button onClick={() => void cleanupLegacySharedImages()} disabled={busyId === "cleanup"} className="inline-flex h-10 items-center gap-2 rounded-lg border border-amber-300 px-3 text-sm font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50">
            {busyId === "cleanup" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Clean legacy vendor images
          </button>
          <button onClick={() => void exportBundle()} disabled={busyId === "export"} className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busyId === "export" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export ZIP
          </button>
        </div>
      </div>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {diagnostics && (
        <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-4">
          {Object.entries(diagnostics).map(([name, result]) => (
            <div key={name} className="rounded-lg border border-slate-100 p-3">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
                <span className="break-all">{name.replaceAll("_", " ")}</span>
                <span className={result?.ok ? "text-emerald-700" : "text-red-700"}>{result?.ok ? "Ready" : "Check"}</span>
              </div>
              {result?.public !== undefined && <p className="mt-1 text-[11px] text-slate-500">Public bucket: {String(result.public)}</p>}
              {result?.security_note && <p className="mt-1 text-[11px] text-amber-700">{result.security_note}</p>}
              {result?.error && <p className="mt-1 break-words text-[11px] text-red-600">{result.error}</p>}
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border bg-white p-12 text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin" /> Loading image queue…</div>
      ) : candidates.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">No image candidates in this queue.</div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {candidates.map(candidate => {
            const candidateMatches = matches[candidate.id] || [];
            const selected = selectedProducts[candidate.id];
            const busy = busyId === candidate.id;
            const discoveryTitle = String(candidate.metadata?.discovery_title || candidate.original_filename);
            const discoveryProduct = String(candidate.metadata?.product_name || "");
            const sourcePageUrl = String(candidate.metadata?.source_page_url || "");
            return (
              <article key={candidate.id} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-[190px_1fr]">
                <CandidatePreview candidateId={candidate.id} />
                <div className="min-w-0 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-bold text-slate-900">{discoveryTitle}</h3>{discoveryProduct && <p className="mt-1 text-xs font-medium text-emerald-700">For: {discoveryProduct}</p>}
                      <p className="mt-1 break-all text-[11px] text-slate-500">ID: {candidate.id}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${candidate.status === "published" ? "bg-emerald-100 text-emerald-800" : candidate.status === "approved_for_export" ? "bg-blue-100 text-blue-800" : candidate.status === "rejected" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>{candidate.status.replaceAll("_", " ")}</span>
                  </div>
                  <div className="space-y-1 text-xs text-slate-500">
                    <p>Source: <span className="break-all text-slate-700">{candidate.source || "Not recorded"}</span></p>{sourcePageUrl && <p><a href={sourcePageUrl} target="_blank" rel="noreferrer" className="break-all text-emerald-700 underline">Open original product/source page</a></p>}{candidate.source_url && <p><a href={candidate.source_url} target="_blank" rel="noreferrer" className="break-all text-slate-500 underline">Open original image URL</a></p>}
                    <p>Rights: <span className="text-slate-700">{candidate.rights_status}</span></p>
                    <p>SHA: <span className="break-all font-mono text-[10px]">{candidate.sha256}</span></p>
                  </div>

                  {candidate.status === "pending" && (
                    <>
                      <button onClick={() => void suggest(candidate)} disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Suggest master product
                      </button>
                      <div className="flex gap-2">
                        <input
                          value={searchTerms[candidate.id] || ""}
                          onChange={e => setSearchTerms(current => ({ ...current, [candidate.id]: e.target.value }))}
                          onKeyDown={e => { if (e.key === "Enter") void manualSearch(candidate); }}
                          placeholder="Search master products by name / brand"
                          className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 px-2 text-xs"
                        />
                        <button onClick={() => void manualSearch(candidate)} disabled={busy || !(searchTerms[candidate.id] || "").trim()} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                          <Search className="h-3.5 w-3.5" /> Search
                        </button>
                      </div>
                      {candidateMatches.length > 0 && (
                        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                          {candidateMatches.slice(0, 6).map(match => (
                            <button key={match.product_id} onClick={() => setSelectedProducts(current => ({ ...current, [candidate.id]: match }))} className={`flex w-full items-center justify-between gap-3 rounded-md p-2 text-left text-xs ${selected?.product_id === match.product_id ? "bg-emerald-50 ring-1 ring-emerald-300" : "hover:bg-slate-50"}`}>
                              <span className="min-w-0"><b className="block truncate text-slate-800">{match.name}</b><span className="text-slate-500">{match.brand || "No brand"} · {match.match_type}</span></span>
                              <span className="shrink-0 font-bold text-slate-700">{match.confidence}%</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {selected && <p className="text-xs text-emerald-700">Selected: {selected.name} ({selected.product_id})</p>}
                      <div className="grid gap-2 sm:grid-cols-2">
                        <select value={rights[candidate.id] || ""} onChange={e => setRights(current => ({ ...current, [candidate.id]: e.target.value }))} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs">
                          <option value="">Select usage rights</option>
                          {RIGHTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                        <input value={notes[candidate.id] || ""} onChange={e => setNotes(current => ({ ...current, [candidate.id]: e.target.value }))} placeholder="Licence / permission evidence" className="h-9 min-w-0 rounded-lg border border-slate-300 px-2 text-xs" />
                      </div>
                      <button onClick={() => void review(candidate, "approve_for_export")} disabled={busy || !selected?.product_id || !RIGHTS.some(option => option.value === rights[candidate.id]) || !notes[candidate.id]?.trim()} className="inline-flex h-9 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Approve for publishing
                      </button>
                      <button onClick={() => void review(candidate, "reject")} disabled={busy} className="ml-2 inline-flex h-9 items-center gap-2 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"><XCircle className="h-4 w-4" /> Reject</button>
                    </>
                  )}

                  {candidate.status === "approved_for_export" && (
                    <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
                      <p className="text-xs font-semibold text-blue-900">Approved for product {candidate.suggested_product_id}. Ready to publish.</p>
                      <label className="flex items-center gap-2 text-xs text-blue-900"><input type="checkbox" checked={!!makePrimary[candidate.id]} onChange={e => setMakePrimary(current => ({ ...current, [candidate.id]: e.target.checked }))} /> Set as primary image</label>
                      <button onClick={() => void publish(candidate)} disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Publish to Supabase
                      </button>
                    </div>
                  )}

                  {candidate.status === "published" && <p className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Published to the shared catalogue.</p>}
                  {candidate.status === "rejected" && <p className="inline-flex items-center gap-2 text-xs font-semibold text-red-700"><XCircle className="h-4 w-4" /> Rejected candidate.</p>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
