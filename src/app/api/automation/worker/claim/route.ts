import { authenticateAutomationWorker, claimNextAutomationJob } from "@/lib/automation-worker";
import { readJsonRequest } from "@/lib/automation-http";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const claimSchema = z
  .object({
    capabilities: z
      .array(
        z.enum([
          "AD_ACCOUNT_CREATE",
          "EXCHANGE_MAILBOX_ENABLE",
          "IDFLOW_CARDHOLDER_CREATE",
          "IDFLOW_BADGE_PRINT",
          "EMPLOYEE_ONBOARDING",
        ]),
      )
      .min(1)
      .max(5),
  })
  .strict();

export async function POST(request: Request) {
  const token = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1] ?? null;
  try {
    const worker = await authenticateAutomationWorker(token);
    if (!worker) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      return Response.json({ error: "The request must use JSON." }, { status: 400 });
    }
    const body = await readJsonRequest(request, 1_024);
    if (body.kind === "too-large") return Response.json({ error: "The request body is too large." }, { status: 413 });
    if (body.kind === "invalid")
      return Response.json({ error: "The request body must be valid JSON." }, { status: 400 });
    const parsed = claimSchema.safeParse(body.value);
    if (!parsed.success) return Response.json({ error: "The worker capabilities are invalid." }, { status: 400 });
    const job = await claimNextAutomationJob(worker, parsed.data.capabilities);
    return job
      ? Response.json(job, { headers: { "Cache-Control": "no-store" } })
      : new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const errorName = error instanceof Error && /^[A-Za-z0-9_]{1,40}$/.test(error.name) ? error.name : "Error";
    const errorCode =
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Za-z0-9_]{1,32}$/.test(error.code)
        ? error.code
        : "UNKNOWN";
    console.error("Automation worker claim failed.", { errorName, errorCode });
    return Response.json({ error: "The worker broker is unavailable." }, { status: 503 });
  }
}
