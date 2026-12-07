"use client";

import { useRef, useState, type Dispatch } from "react";
import type { Action, BidState } from "@/lib/state";

/**
 * Opens an Excel report downloaded from this app and restores the bid from it: every input comes back and the results
 * are recalculated. RFP files are never stored, so only their names return.
 */
export function OpenReport({ state, dispatch, onOpened }: {
  state: BidState;
  dispatch: Dispatch<Action>;
  onOpened: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasWork = Boolean(state.bidName || state.clientName || state.timeline || Object.keys(state.answers).length);

  async function open(file: File | undefined) {
    if (!file) return;
    if (hasWork && !confirm(`Open "${file.name}"? The current bid will be replaced in this browser.`)) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/saved-bid", { method: "POST", body: form });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "The report could not be opened.");
        return;
      }
      dispatch({ type: "load", state: { ...body.bid, prefill: { state: "idle" } } });
      onOpened();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="open-report">
      <input
        ref={input}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        type="file"
        accept=".xlsx"
        onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }}
      />
      <button className="btn" disabled={busy} onClick={() => input.current?.click()} title="Open an Excel report downloaded from this app and carry on with that bid">
        {busy ? "Opening…" : "Open report"}
      </button>
      {error && <span className="notice error inline" role="alert">{error}</span>}
    </span>
  );
}
