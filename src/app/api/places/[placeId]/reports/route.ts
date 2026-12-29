import { handleSubmitReport } from "@/features/reports/http/submit-http";
import { withAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ placeId: string }> };

export async function POST(request: Request, { params }: Context) {
  const { placeId } = await params;

  return withAcceptedTerms(request, () => handleSubmitReport(request, placeId));
}
