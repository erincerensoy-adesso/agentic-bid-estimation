import { readSavedBid, SavedBidError } from "@/lib/savedBid";

export const runtime = "nodejs";

const MAX_BYTES = 20 * 1024 * 1024;

/** Reads the bid's inputs back from an Excel report this app produced. Nothing is stored. */
export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file uploaded." }, { status: 400 });
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return Response.json({ error: "Choose an Excel report (.xlsx) downloaded from this app." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) return Response.json({ error: "The file is larger than 20 MB." }, { status: 413 });
  try {
    const { bid, savedAt } = await readSavedBid(Buffer.from(await file.arrayBuffer()));
    return Response.json({ bid, savedAt });
  } catch (e) {
    if (e instanceof SavedBidError) return Response.json({ error: e.message }, { status: 422 });
    console.error(e);
    return Response.json({ error: "The report could not be read." }, { status: 500 });
  }
}
