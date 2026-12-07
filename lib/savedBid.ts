/**
 * The bid's inputs, saved in a hidden sheet of the Excel report so the report can be opened again later and every
 * calculation rebuilt from it. Only inputs are saved: results are recalculated with the configuration in effect when
 * the report is opened.
 */
import ExcelJS from "exceljs";
import type { BidState } from "./state";

export const SAVED_BID_SHEET = "Saved bid";
const MARKER = "Bid Estimation Platform saved bid";
/** Marker written before the app was renamed; reports carrying it still open. */
const OLD_MARKERS = ["Agentic Estimation Platform saved bid"];
export const SAVED_BID_VERSION = 1;
/** Excel allows 32,767 characters per cell; the JSON is split across rows below that. */
const CHUNK = 30000;

/** The inputs that make up a bid: everything in BidState except the pre-fill's progress. */
export type SavedBid = Omit<BidState, "prefill">;

export class SavedBidError extends Error {}

export function addSavedBidSheet(wb: ExcelJS.Workbook, bid: SavedBid, date: Date): void {
  const ws = wb.addWorksheet(SAVED_BID_SHEET, { state: "veryHidden" });
  ws.addRow([MARKER]);
  ws.addRow(["Version", SAVED_BID_VERSION]);
  ws.addRow(["Saved", date.toISOString()]);
  const json = JSON.stringify(bid);
  for (let i = 0; i < json.length; i += CHUNK) ws.addRow([json.slice(i, i + CHUNK)]);
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads the saved bid back from a report; throws SavedBidError with a message for the operator. */
export async function readSavedBid(buf: Buffer | ArrayBuffer): Promise<{ bid: SavedBid; savedAt: string | null }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as ArrayBuffer);
  } catch {
    throw new SavedBidError("The file could not be read as an Excel workbook.");
  }
  const ws = wb.getWorksheet(SAVED_BID_SHEET);
  const marker = ws?.getCell(1, 1).value;
  if (!ws || (marker !== MARKER && !OLD_MARKERS.includes(marker as string))) {
    throw new SavedBidError("This is not a report downloaded from this app, or it was saved before reports could be opened again.");
  }
  const version = ws.getCell(2, 2).value;
  if (typeof version !== "number" || version > SAVED_BID_VERSION) {
    throw new SavedBidError("The report was saved by a newer version of this app.");
  }
  const savedAt = typeof ws.getCell(3, 2).value === "string" ? (ws.getCell(3, 2).value as string) : null;
  let json = "";
  for (let r = 4; r <= ws.rowCount; r++) {
    const v = ws.getCell(r, 1).value;
    if (typeof v === "string") json += v;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SavedBidError("The saved bid in this report is damaged.");
  }
  if (
    !isObject(raw) ||
    typeof raw.bidName !== "string" ||
    typeof raw.clientName !== "string" ||
    !isStrings(raw.allowedModelIds) ||
    !isStrings(raw.allowedHarnessIds) ||
    !isObject(raw.answers) ||
    !(raw.timeline === null || (isObject(raw.timeline) && Array.isArray(raw.timeline.lines)))
  ) {
    throw new SavedBidError("The saved bid in this report is incomplete.");
  }
  return { bid: raw as unknown as SavedBid, savedAt };
}
