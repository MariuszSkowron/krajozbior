import { isUuid, notFound } from "@/features/catalog/http/curator-http";
import { createEvent } from "@/features/events/application/curator-events";
import { handleEvent } from "@/features/events/http/events-http";
import { requireAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

// A new event of the collection: always a draft (E6-S1).
export async function POST(
  request: Request,
  { params }: { params: Promise<{ collectionId: string }> },
) {
  const denied = await requireAcceptedTerms(request);

  if (denied) {
    return denied;
  }

  const { collectionId } = await params;

  if (!isUuid(collectionId)) {
    return notFound();
  }

  return handleEvent(request, {
    successStatus: 201,
    run: (actor, body, deps) => createEvent(actor, collectionId, body, deps),
  });
}
