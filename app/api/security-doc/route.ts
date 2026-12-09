import { planComparison } from "@/lib/config";
import { buildSecurityDoc, SECURITY_PLANS, securityDocFileName } from "@/lib/securityDoc";
import type { PricingPlan } from "@/lib/types";

export const runtime = "nodejs";

/** Word export of the security and data protection comparison (Summary and Details), the chosen plan marked. */
export async function POST(req: Request) {
  const { plan, bidName } = (await req.json().catch(() => ({}))) as { plan?: string; bidName?: string };
  if (!SECURITY_PLANS.includes(plan as PricingPlan)) return Response.json({ error: "Unknown plan." }, { status: 400 });
  const name = typeof bidName === "string" ? bidName.slice(0, 200) : "";
  const buf = buildSecurityDoc(planComparison, plan as PricingPlan, name);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${securityDocFileName(name)}"`,
    },
  });
}
