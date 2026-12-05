import { handleDecision } from "@/features/reports/http/decision-http";
import { withAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ reportId: string }> },
) {
  const { reportId } = await params;

  return withAcceptedTerms(request, () => handleDecision(request, reportId));
}
