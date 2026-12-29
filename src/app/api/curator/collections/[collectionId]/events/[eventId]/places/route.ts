import { isUuid, notFound } from "@/features/catalog/http/curator-http";
import { setEventPlaces } from "@/features/events/application/curator-events";
import { EVENT_PLACES_BODY_MAX_BYTES } from "@/features/events/domain/limits";
import { handleEvent } from "@/features/events/http/events-http";
import { requireAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

// The whole scope "selected places" in one write (D-E6-12). Only this route takes a body of up to
// 32 KiB: 500 identifiers do not fit the 16 KiB of the other curator routes.
export async function PUT(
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
    maxBodyBytes: EVENT_PLACES_BODY_MAX_BYTES,
    run: (actor, body, deps) => setEventPlaces(actor, collectionId, eventId, body, deps),
  });
}
