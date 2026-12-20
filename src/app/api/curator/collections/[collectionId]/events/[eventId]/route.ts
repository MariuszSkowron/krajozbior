import { isUuid, notFound } from "@/features/catalog/http/curator-http";
import { deleteEvent, updateEvent } from "@/features/events/application/curator-events";
import { handleEvent } from "@/features/events/http/events-http";
import { requireAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ collectionId: string; eventId: string }> };

// A change with `version`; after the start only a later end (409 `event_started` otherwise).
export async function PATCH(request: Request, { params }: Context) {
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
    run: (actor, body, deps) => updateEvent(actor, collectionId, eventId, body, deps),
  });
}

// Only a draft is deleted, at any time; any other event answers 409 `event_not_draft` (it is
// cancelled instead).
export async function DELETE(request: Request, { params }: Context) {
  const denied = await requireAcceptedTerms(request);

  if (denied) {
    return denied;
  }

  const { collectionId, eventId } = await params;

  if (!isUuid(collectionId) || !isUuid(eventId)) {
    return notFound();
  }

  return handleEvent(request, {
    successStatus: 204,
    run: (actor, _body, deps) => deleteEvent(actor, collectionId, eventId, deps),
  });
}
