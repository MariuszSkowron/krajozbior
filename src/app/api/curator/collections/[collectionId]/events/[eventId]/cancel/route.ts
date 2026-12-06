import { isUuid, notFound } from "@/features/catalog/http/curator-http";
import { cancelEvent } from "@/features/events/application/curator-events";
import { handleEvent } from "@/features/events/http/events-http";
import { requireAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

// Announced -> cancelled. The cancellation is final (the owner's decision after review A of E6-1a).
export async function POST(
  request: Request,
  { params }: { params: Promise<{ collectionId: string; eventId: string }> },
) {
  const denied = await requireAcceptedTerms(request);

  if (denied) {
    return denied;
  }

  const { collectionId, eventId } = await params;

  if (!isUuid(collectionId) || !isUuid(eventId)) {
    return notFound();
  }

  return handleEvent(request, {
    successStatus: 200,
    run: (actor, body, deps) => cancelEvent(actor, collectionId, eventId, body, deps),
  });
}
