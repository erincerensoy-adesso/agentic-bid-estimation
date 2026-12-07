/** Excel report file name: <bid-name>-bid-estimation-report-<YYYY-MM-DD>.xlsx (spec 8.2). Kept free of exceljs so pages can import it. */
export function reportFileName(bidName: string, date = new Date()): string {
  const safe = (bidName.trim() || "bid").replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-");
  return `${safe}-bid-estimation-report-${date.toISOString().slice(0, 10)}.xlsx`;
}
