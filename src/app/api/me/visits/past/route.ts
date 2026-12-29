import { withAcceptedTerms } from "@/features/terms/http/terms-gate";
import { handlePastVisitsRequest } from "@/features/visits/http/past-visit-http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withAcceptedTerms(request, () => handlePastVisitsRequest(request));
}
