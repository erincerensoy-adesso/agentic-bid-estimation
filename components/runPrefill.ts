import type { Dispatch } from "react";
import type { Action } from "@/lib/state";

/** Sends the RFP files, the context documents and the context notes to the pre-fill. Any one is enough. */
export async function runPrefill(files: File[], contextFiles: File[], context: string, dispatch: Dispatch<Action>) {
  const ctx = context.trim();
  if (files.length === 0 && contextFiles.length === 0 && !ctx) return;
  dispatch({ type: "setPrefill", status: { state: "running" } });
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  contextFiles.forEach((f) => form.append("contextFiles", f));
  if (ctx) form.append("context", ctx);
  try {
    const res = await fetch("/api/rfp", { method: "POST", body: form });
    const body = await res.json();
    if (!res.ok) {
      dispatch({ type: "setPrefill", status: { state: "error", message: body.error ?? "The RFP pre-fill failed." } });
      return;
    }
    dispatch({ type: "applySuggestions", suggestions: body.suggestions });
    const found = Object.values(body.suggestions).filter((s) => s !== "not_found").length;
    dispatch({
      type: "setPrefill",
      status: { state: "done", context: ctx, files: files.map((f) => f.name), contextFiles: contextFiles.map((f) => f.name), message: `${found} of ${Object.keys(body.suggestions).length} questions suggested from the RFP and context.` },
    });
  } catch {
    dispatch({ type: "setPrefill", status: { state: "error", message: "The RFP pre-fill could not reach the server. Answer the survey manually." } });
  }
}
