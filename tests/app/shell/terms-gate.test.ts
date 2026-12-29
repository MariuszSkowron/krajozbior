import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TermsGate, termsGateProblem } from "@/app/shell/terms-gate";
import { termsChangesFor } from "@/features/legal/content/zmiany-1-2";
import { CURRENT_TERMS_VERSION, TERMS_EFFECTIVE_DATE } from "@/features/terms/domain/terms-version";

const html = (url: string) => {
  const [path = "/", query = ""] = url.split("?");

  return renderToStaticMarkup(
    createElement(TermsGate, { path, problemCode: new URLSearchParams(query).get("zgoda") }),
  );
};

describe("the screen „Zanim zaczniesz” (E11-Q4 A)", () => {
  it("has the heading, a summary and links to the full texts that open as new pages", () => {
    const markup = html("/my");

    expect(markup).toContain("<h1>Zanim zaczniesz</h1>");
    expect(markup).toContain("<ul");
    for (const [href, label] of [
      ["/regulamin", "Regulamin"],
      ["/polityka-prywatnosci", "Polityka prywatności"],
      ["/zasady", "Najważniejsze zasady"],
    ]) {
      expect(markup).toContain(`<a href="${href}">${label}</a>`);
    }
  });

  it("asks for the acceptance of the draft terms with a required checkbox, in a native form", () => {
    const markup = html("/my");

    // `noValidate`: the browser's own bubble is replaced by a Polish message (UX-12).
    expect(markup).toMatch(
      /<form [^>]*noValidate=""[^>]*action="\/api\/me\/terms-acceptance" method="post">.*<input type="checkbox" required="" name="accepted"\/>/,
    );
    expect(markup).toContain(
      `Mam ukończone 16 lat. Akceptuję regulamin (wersja ${CURRENT_TERMS_VERSION} z dnia ${TERMS_EFFECTIVE_DATE}) i potwierdzam zapoznanie się z polityką prywatności.`,
    );
    expect(markup).toContain(">Akceptuję</button>");
  });

  it("comes back to the page it replaced, never to a foreign address", () => {
    expect(html("/my/collections?a=1")).toContain('name="returnTo" value="/my/collections"');
    expect(html("//evil.example/x")).toContain('name="returnTo" value="/"');
  });

  it("offers „Nie akceptuję — usuń konto” as a post to the decline route, with no owner in it", () => {
    const markup = html("/my");

    expect(markup).toMatch(
      /<form action="\/api\/me\/terms-decline" method="post"><button [^>]*type="submit">Nie akceptuję — usuń konto<\/button><\/form>/,
    );
    expect(markup).toContain(
      "Jeśli nie zaakceptujesz regulaminu, od razu usuniemy konto razem z adresem e-mail.",
    );
    expect(markup).toContain("dane znikają od razu, a z kopii zapasowych po 30 dniach.");
  });

  it("for an account that accepted an earlier version promises no deletion: „Nie akceptuję — wyloguj”", () => {
    const markup = renderToStaticMarkup(
      createElement(TermsGate, { path: "/my", problemCode: null, acceptedBefore: true }),
    );

    expect(markup).toContain('action="/api/me/terms-decline"');
    expect(markup).toContain("Nie akceptuję — wyloguj</button>");
    expect(markup).not.toContain("usuń konto");
    expect(markup).not.toContain("od razu usuniemy konto");
  });

  it("lists the changes of version 1.2 with a link to the full terms for an account that accepted an earlier version", () => {
    const markup = renderToStaticMarkup(
      createElement(TermsGate, { path: "/my", problemCode: null, acceptedBefore: true }),
    );

    expect(markup).toContain(
      `Co się zmienia w regulaminie (wersja ${CURRENT_TERMS_VERSION}, <a href="/regulamin">pełny tekst</a>):`,
    );
    for (const change of termsChangesFor(true)) {
      expect(markup).toContain(`<li>${change}</li>`);
    }
  });

  it("shows no list of changes to a new account: the screen is as it was", () => {
    const markup = html("/my");

    expect(markup).not.toContain("Co się zmienia w regulaminie");
    expect(markup).not.toContain("Karta legendarna to pamiątka");
    expect(markup.match(/<ul/g)).toHaveLength(1);
  });

  it("for a staff account says the truth: logout only, no promise of deleting the account", () => {
    const markup = renderToStaticMarkup(
      createElement(TermsGate, { path: "/curator", problemCode: null, staff: true }),
    );

    expect(markup).toContain("Nie akceptuję — wyloguj</button>");
    expect(markup).toContain("wylogujemy Cię. Konta nie usuwamy.");
    expect(markup).not.toContain("usuń konto");
    expect(markup).not.toContain("od razu usuniemy konto");
    expect(markup).not.toContain("Twoja historia");
  });

  it("explains the new account only after a sign-in through „Zaloguj się”", () => {
    const explanation = "Założyliśmy nowe konto dla tego adresu.";

    expect(html("/")).not.toContain(explanation);
    expect(
      renderToStaticMarkup(
        createElement(TermsGate, { path: "/", problemCode: null, firstSignIn: true }),
      ),
    ).toContain(
      `${explanation} Masz konto na innym adresie? Wyloguj się i zaloguj tamtym adresem.`,
    );
  });

  it("has a second column with the sentence about the album (and the photo when there is one)", () => {
    expect(html("/")).toContain(
      "Czas na pierwszy krok. Wybierz kolekcję, od której zacznie się Twoja historia.",
    );
  });

  it("is kept out of search results (E11-Q15 A)", () => {
    expect(html("/")).toContain('<meta name="robots" content="noindex"/>');
  });

  it("shows no error at first and a clear one after a refused post", () => {
    expect(html("/")).not.toContain('role="alert"');
    expect(html("/?zgoda=wymagana")).toContain('role="alert"');
    expect(html("/?zgoda=wymagana")).toContain("Zaznacz pole z akceptacją regulaminu.");
    expect(html("/?zgoda=niedostepny")).toContain("Nie udało się zapisać akceptacji");
  });

  it("maps only known problem codes to a message", () => {
    expect(termsGateProblem("wymagana")).toBeDefined();
    expect(termsGateProblem("niedostepny")).toBeDefined();
    expect(termsGateProblem("constructor")).toBeUndefined();
    expect(termsGateProblem("x")).toBeUndefined();
    expect(termsGateProblem(null)).toBeUndefined();
  });
});
