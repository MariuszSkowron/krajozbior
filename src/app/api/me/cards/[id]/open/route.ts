import { openMyCard } from "@/features/cards/application/cards";
import { handleCardsWrite } from "@/features/cards/http/cards-http";
import { withAcceptedTerms } from "@/features/terms/http/terms-gate";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

// Marks the own card as opened. The use case turns a malformed id into `not_found` (after the
// session and the limit), so a guest gets 401 whatever the id is, and a card of somebody else
// answers exactly like one that does not exist.
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;

  return withAcceptedTerms(request, () =>
    handleCardsWrite(request, (actor, deps) => openMyCard(actor, id, deps)),
  );
}
