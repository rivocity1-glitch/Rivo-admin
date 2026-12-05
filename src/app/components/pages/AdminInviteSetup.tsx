import React, { useEffect, useState } from "react";
import { Lock, CheckCircle2, AlertCircle } from "lucide-react";
import { supabase } from "../../../lib/supabase";

export function AdminInviteSetup() {
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let alive = true;
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!alive) return;
      if (event === "PASSWORD_RECOVERY" && session) setReady(true);
    });
    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      if (error) setMessage("This invitation link is invalid or has expired. Ask your Super Admin to send a new one.");
      else if (data.session) setReady(true);
    });
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    if (password.length < 8) return setMessage("Use a password with at least 8 characters.");
    if (password !== confirmPassword) return setMessage("The passwords do not match.");
    try {
      setBusy(true);
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setComplete(true);
      window.history.replaceState({}, document.title, window.location.pathname);
      window.setTimeout(() => window.location.assign("/"), 1800);
    } catch (error: any) {
      setMessage(error?.message || "Unable to set your password. Request a fresh invitation.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#22C55E]/10 text-[#16A34A]">
            {complete ? <CheckCircle2 className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
          </div>
          <h1 className="text-2xl font-bold text-[#0F172A]">{complete ? "Password created" : "Set up your RivoCity account"}</h1>
          <p className="mt-2 text-sm text-[#64748B]">{complete ? "Your account is ready. Redirecting to Admin sign-in…" : "Create a private password to activate your administrator sign-in."}</p>
        </div>
        {message && <div className="mb-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700"><AlertCircle className="h-4 w-4 shrink-0" />{message}</div>}
        {!complete && (ready ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div><label className="mb-1.5 block text-xs font-semibold text-[#475569]">New password</label><input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm outline-none focus:border-[#22C55E]" minLength={8} required /></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-[#475569]">Confirm password</label><input type="password" autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className="h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm outline-none focus:border-[#22C55E]" minLength={8} required /></div>
            <button disabled={busy} className="h-11 w-full rounded-lg bg-[#22C55E] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Create password"}</button>
          </form>
        ) : <p className="text-center text-sm text-[#64748B]">Verifying your secure invitation link…</p>)}
        {!ready && !message && !complete && <p className="mt-3 text-center text-xs text-[#94A3B8]">If this takes too long, reopen the invitation email or request a new link.</p>}
      </div>
    </div>
  );
}
