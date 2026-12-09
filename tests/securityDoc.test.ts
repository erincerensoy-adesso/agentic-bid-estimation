import { describe, expect, it } from "vitest";
import { planComparison as pc } from "../lib/config";
import { extractRfpText } from "../lib/rfp";
import { buildSecurityDoc, securityDocFileName } from "../lib/securityDoc";

describe("Security and data protection Word export", () => {
  it("writes a .docx that a Word reader opens, with the Summary, Details and chosen plan", async () => {
    const buf = buildSecurityDoc(pc, "team", "Acme <Portal>", new Date("2026-12-08T10:00:00Z"));
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const { text } = await extractRfpText("security.docx", new Uint8Array(buf));
    expect(text).toContain("Security and data protection by Claude plan");
    expect(text).toContain("Bid: Acme <Portal>");
    expect(text).toContain("Chosen plan: Team");
    expect(text).toContain("(chosen plan)");
    expect(text).toContain("Summary");
    expect(text).toContain("Details");
    for (const p of Object.values(pc.plans)) {
      for (const t of [...p.pros, ...p.cons]) expect(text).toContain(t);
    }
    for (const s of pc.sections) {
      expect(text).toContain(s.title);
      for (const r of s.rows) {
        expect(text).toContain(r.label);
        expect(text).toContain(r.enterprise.text);
      }
    }
    expect(text).toContain(pc.disclaimer);
  });

  it("names the file after the bid and the date", () => {
    expect(securityDocFileName("Acme Portal", new Date("2026-12-08T10:00:00Z"))).toBe("Acme-Portal-security-data-protection-2026-12-08.docx");
    expect(securityDocFileName("  ")).toMatch(/^bid-security-data-protection-\d{4}-\d{2}-\d{2}\.docx$/);
  });
});
