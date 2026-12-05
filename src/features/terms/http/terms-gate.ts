import "server-only";

import { getIdentityProvider } from "@/features/identity/infrastructure";
import { privateJson as json } from "@/features/visits/http/request-body";
import { logFailure } from "@/lib/log-failure";

import { hasAcceptedCurrentTerms } from "../application/terms";
import type { TermsDeps } from "../application/terms-types";
import { getTermsDeps } from "../infrastructure/terms-deps";

// Bramka regulaminu po stronie serwera (F-K3). Ekran „Zanim zaczniesz” to tylko układ stron;
// bezpośrednie żądanie do trasy API nie przechodzi przez układ, więc każdy ZAPIS zalogowanego
// konta (POST, PUT, PATCH, DELETE w `src/app/api/**`) wywołuje tę kontrolę na początku trasy.
// Test `tests/app/api/terms-gate-coverage.test.ts` pilnuje, żeby żadna trasa zapisu o niej nie
// zapomniała.
//
// Wyjątki, które działają bez akceptacji (nie wołają bramki):
// - `auth/*`: logowanie, kody i wylogowanie to droga do ekranu akceptacji i z niego;
// - `me/terms-acceptance`: sama akceptacja;
// - `me/terms-decline`: odmowa (usuwa konto bez akceptacji albo kończy sesję);
// - `me/account/deletion`: usunięcie konta (RODO) nie może zależeć od regulaminu;
// - zmiana motywu (akcja serwera `setTheme`): motyw to ustawienie wyglądu bez danych osobowych;
//   zapis (ciasteczko, a dla zalogowanego także jego konto) jest dozwolony przed akceptacją.
// Akcje serwera zapisu wołają `shellTermsAccepted`; ich wyjątki wylicza ten sam test.
// Personel (kurator, administrator) akceptuje regulamin tak samo jak odkrywca, więc bramka
// obejmuje też trasy kuratora.

/** Uruchamia zapis tylko wtedy, gdy bramka regulaminu go przepuszcza; inaczej zwraca odmowę. */
export async function withAcceptedTerms(
  request: Request,
  run: () => Promise<Response>,
  deps?: TermsDeps,
): Promise<Response> {
  return (await requireAcceptedTerms(request, deps)) ?? run();
}

/**
 * Zwraca odpowiedź odmowy (403 `terms_required`), gdy zalogowane konto nie zaakceptowało
 * bieżącego regulaminu, i `null`, gdy zapis może iść dalej. Gość przechodzi dalej: trasa sama
 * odpowie mu 401. Błąd odczytu zamyka bramkę (503), jak ekran „Zanim zaczniesz”.
 */
export async function requireAcceptedTerms(
  request: Request,
  deps: TermsDeps = getTermsDeps(),
): Promise<Response | null> {
  try {
    const actor = await getIdentityProvider().getActor(request.headers);

    if (actor === null) {
      return null;
    }

    const outcome = await hasAcceptedCurrentTerms(actor, deps);

    if (outcome.status === "ok" && outcome.value) {
      return null;
    }

    return json(403, { error: "terms_required" });
  } catch (error) {
    logFailure("Terms gate lookup", error);

    return json(503, { error: "unavailable" });
  }
}
