import { listMyCards } from "@/features/cards/application/cards";
import { handleCardsRead } from "@/features/cards/http/cards-http";

export const dynamic = "force-dynamic";

// The stash of the signed-in explorer: own cards only, at most 200, never cached. A guest gets
// 401 from the use case before anything is read.
export async function GET(request: Request) {
  return handleCardsRead(request, (actor, deps) => listMyCards(actor, deps));
}
