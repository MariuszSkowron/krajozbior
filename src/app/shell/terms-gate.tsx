import { AuthTwoColumns } from "@/app/auth-photo";
import type { HomeBannerPick } from "@/features/catalog/application/catalog-types";
import { safeReturnTo } from "@/features/identity/domain/return-to";
import { termsChangesFor } from "@/features/legal/content/zmiany-1-2";
import { legalPage } from "@/features/legal/domain/legal-pages";
import { CURRENT_TERMS_VERSION, TERMS_EFFECTIVE_DATE } from "@/features/terms/domain/terms-version";

import styles from "./terms-gate.module.css";
import { TermsForm } from "./terms-form";

// Komunikaty po odesłaniu z formularza akceptacji (parametr `zgoda` w adresie).
const PROBLEMS: Readonly<Record<string, string>> = {
  wymagana: "Zaznacz pole z akceptacją regulaminu.",
  niedostepny: "Nie udało się zapisać akceptacji. Spróbuj ponownie za chwilę.",
};

export function termsGateProblem(code: string | null): string | undefined {
  return code !== null && Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code] : undefined;
}

// Ekran „Zanim zaczniesz” (F-K3, E11-Q4 A): po zalogowaniu, gdy konto nie zaakceptowało
// bieżącej wersji regulaminu, zastępuje stronę. Konto widzi tylko ten ekran i wylogowanie;
// strony prawne dalej działają. O tym, kiedy ekran się pokazuje, decyduje TermsGuard
// (terms-guard.tsx), który podaje ścieżkę strony i kod problemu z parametru `zgoda`.
// Natywny formularz działa bez JavaScriptu. „Nie akceptuję” wylogowuje i od razu usuwa konto
// (adres e-mail i sesje), jeśli nigdy niczego nie zaakceptowało (regulamin rozdz. 4 ust. 2).
export function TermsGate({
  path,
  problemCode,
  photo = null,
  firstSignIn = false,
  acceptedBefore = false,
  staff = false,
}: Readonly<{
  path: string;
  problemCode: string | null;
  /** Konto przyjęło już wcześniejszą wersję regulaminu: odmowa tylko wylogowuje, nie usuwa. */
  acceptedBefore?: boolean;
  /** Konto personelu (kurator, administrator): odmowa tylko wylogowuje, konto organizacji zostaje. */
  staff?: boolean;
  /** Zdjęcie z puli banera do drugiej kolumny (komputer); bez niego tło zastępcze. */
  photo?: HomeBannerPick | null;
  /** Ktoś wybrał „Zaloguj się”, a konta z tym adresem nie było: wyjaśniamy, że je założyliśmy. */
  firstSignIn?: boolean;
}>) {
  const problem = termsGateProblem(problemCode);
  const links = (["regulamin", "polityka-prywatnosci", "zasady"] as const).map(legalPage);

  return (
    <div className="content-width-wide">
      <AuthTwoColumns
        photo={photo}
        sentence={
          staff
            ? "Zaakceptuj regulamin i wróć do pracy w serwisie."
            : "Czas na pierwszy krok. Wybierz kolekcję, od której zacznie się Twoja historia."
        }
      >
        <TermsGateBody
          path={path}
          problem={problem}
          links={links}
          firstSignIn={firstSignIn}
          acceptedBefore={acceptedBefore}
          staff={staff}
        />
      </AuthTwoColumns>
    </div>
  );
}

function TermsGateBody({
  path,
  problem,
  links,
  firstSignIn,
  acceptedBefore,
  staff,
}: Readonly<{
  path: string;
  problem: string | undefined;
  links: readonly ReturnType<typeof legalPage>[];
  firstSignIn: boolean;
  acceptedBefore: boolean;
  staff: boolean;
}>) {
  const keepsAccount = acceptedBefore || staff;
  const changes = termsChangesFor(acceptedBefore);

  return (
    <>
      <meta name="robots" content="noindex" />
      <h1>Zanim zaczniesz</h1>
      {firstSignIn ? (
        <p role="status" className={styles.notice}>
          Założyliśmy nowe konto dla tego adresu. Masz konto na innym adresie? Wyloguj się i zaloguj
          tamtym adresem.
        </p>
      ) : null}
      {changes.length > 0 ? (
        <>
          <p>
            Co się zmienia w regulaminie (wersja {CURRENT_TERMS_VERSION},{" "}
            <a href="/regulamin">pełny tekst</a>):
          </p>
          <ul className={styles.summary}>
            {changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p>Zaakceptuj regulamin. Najważniejsze zasady:</p>
      <ul className={styles.summary}>
        <li>Krajozbiór jest bezpłatny i nie ma w nim reklam.</li>
        <li>Nie zapisujemy współrzędnych telefonu; zapamiętujemy samą wizytę.</li>
        <li>Twoich wizyt nie pokazujemy innym.</li>
        <li>
          Konto możesz w każdej chwili usunąć w ustawieniach; dane znikają od razu, a z kopii
          zapasowych po 30 dniach.
        </li>
        {staff ? (
          <li>Jeśli nie zaakceptujesz regulaminu, wylogujemy Cię. Konta nie usuwamy.</li>
        ) : acceptedBefore ? null : (
          <li>
            Jeśli nie zaakceptujesz regulaminu, od razu usuniemy konto razem z adresem e-mail.
          </li>
        )}
        <li>Logujesz się kodem z e-maila. Nikomu go nie przekazuj.</li>
      </ul>
      <p className={styles.links}>
        Pełne teksty:{" "}
        {links.map((link, index) => (
          <span key={link.slug}>
            {index === 0 ? "" : index === links.length - 1 ? " i " : ", "}
            <a href={link.path}>{link.title}</a>
          </span>
        ))}
        .
      </p>
      <TermsForm
        returnTo={safeReturnTo(path)}
        serverProblem={problem}
        termsVersion={CURRENT_TERMS_VERSION}
        termsDate={TERMS_EFFECTIVE_DATE}
      />
      <form method="post" action="/api/me/terms-decline">
        <button className={`button button--outline ${styles.submit}`} type="submit">
          {keepsAccount ? "Nie akceptuję — wyloguj" : "Nie akceptuję — usuń konto"}
        </button>
      </form>
    </>
  );
}
