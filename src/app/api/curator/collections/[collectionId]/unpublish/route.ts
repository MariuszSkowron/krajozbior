import { unpublishCollection } from "@/features/catalog/application/curator-collections";
import { handleCurator, isUuid, notFound } from "@/features/catalog/http/curator-http";
import { requireAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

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

  return handleCurator(request, {
    successStatus: 200,
    run: (actor, body, deps) => unpublishCollection(actor, collectionId, body, deps),
  });
}
