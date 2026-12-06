import { describe, expect, it } from "vitest";

import { LOGIN_EMAIL_MAX_AGE_SECONDS } from "@/app/login/login-email-cookie";
import { LEGAL_DOCUMENTS, PREVIOUS_LEGAL_DOCUMENTS } from "@/features/legal/content";
import { termsChangesFor } from "@/features/legal/content/zmiany-1-2";
import { LEGAL_PAGES, isLegalPath } from "@/features/legal/domain/legal-pages";
import { findLegalMarkers } from "@/features/legal/domain/markers";
import { parseMarkdown, type Block, type Inline } from "@/features/legal/domain/markdown";
import { SESSION_LIMIT_MS } from "@/features/identity/domain/session-policy";
import { PROFILE_DRAFT_MAX_AGE_SECONDS } from "@/features/profile/domain/profile-draft";
import {
  CURRENT_TERMS_VERSION,
  FIRST_TERMS_EFFECTIVE_DATE,
  FIRST_TERMS_VERSION,
  TERMS_EFFECTIVE_DATE,
} from "@/features/terms/domain/terms-version";

const documents = Object.values(LEGAL_DOCUMENTS);
const DAY_MS = 24 * 60 * 60 * 1000;

function inlinesOf(blocks: readonly Block[]): Inline[] {
  return blocks.flatMap((block): Inline[] => {
    switch (block.kind) {
      case "heading":
        return [{ kind: "text", text: block.text }];
      case "paragraph":
        return block.inlines;
      case "list":
        return block.items.flatMap((item) => [...item.inlines, ...inlinesOf(item.children)]);
      case "table":
        return [...block.header, ...block.rows.flat()].flat();
    }
  });
}

describe("the texts of the legal pages (K-12, E11-Q12)", () => {
  it("have no working marker at all: version 1.1 is final", () => {
    expect(findLegalMarkers(documents)).toEqual([]);
  });

  it("find every kind of working marker, the lawyer's too", () => {
    expect(
      findLegalMarkers([
        { slug: "a", markdown: "x [DO UZUPEŁNIENIA: data] y [PRAWNIK: sprawdzić] z [inne]" },
        { slug: "b", markdown: "bez znaczników" },
      ]),
    ).toEqual(["a: [DO UZUPEŁNIENIA: data]", "a: [PRAWNIK: sprawdzić]"]);
  });

  it.each(documents)("$slug parses into headings and has only known internal links", (document) => {
    const blocks = parseMarkdown(document.markdown);
    const links = inlinesOf(blocks).filter((inline) => inline.kind === "link");

    expect(blocks.some((block) => block.kind === "heading")).toBe(true);

    for (const link of links) {
      if (link.href.startsWith("/")) {
        expect(isLegalPath(link.href), `${document.slug}: ${link.href}`).toBe(true);
      }
    }
  });

  it("covers every legal page with exactly one document", () => {
    expect(documents.map((document) => document.slug).sort()).toEqual(
      LEGAL_PAGES.map((page) => page.slug).sort(),
    );
  });

  it("carry the version the accounts accept: the terms version equals the one of the page", () => {
    expect(LEGAL_DOCUMENTS.regulamin.version).toBe(CURRENT_TERMS_VERSION);
    expect(LEGAL_DOCUMENTS.regulamin.date).toBe(TERMS_EFFECTIVE_DATE);
    expect(LEGAL_DOCUMENTS["polityka-prywatnosci"].version).toBe(CURRENT_TERMS_VERSION);
  });

  it("keep the documents that did not change in 1.2 at version 1.1", () => {
    for (const slug of ["zasady", "oswiadczenie-o-zdjeciach", "umowa-powierzenia"] as const) {
      expect(LEGAL_DOCUMENTS[slug].version, slug).toBe(FIRST_TERMS_VERSION);
      expect(LEGAL_DOCUMENTS[slug].date, slug).toBe(FIRST_TERMS_EFFECTIVE_DATE);
    }
  });

  it("states the date the terms take effect in chapter 16, the same as the version header", () => {
    expect(LEGAL_DOCUMENTS.regulamin.markdown).toContain(
      `3. Regulamin obowiązuje od ${TERMS_EFFECTIVE_DATE}\n`,
    );
  });

  it("keep the previous versions (1.1) of the terms and the policy under a fixed address (R9)", () => {
    expect(Object.keys(PREVIOUS_LEGAL_DOCUMENTS).sort()).toEqual([
      "polityka-prywatnosci",
      "regulamin",
    ]);

    for (const previous of Object.values(PREVIOUS_LEGAL_DOCUMENTS)) {
      expect(previous.version).toBe(FIRST_TERMS_VERSION);
      expect(previous.date).toBe(FIRST_TERMS_EFFECTIVE_DATE);
      expect(findLegalMarkers([previous])).toEqual([]);
      expect(previous.markdown).not.toBe(LEGAL_DOCUMENTS[previous.slug].markdown);
    }

    expect(PREVIOUS_LEGAL_DOCUMENTS.regulamin!.markdown).toContain(
      "3. Regulamin obowiązuje od 28 listopada 2026 r.",
    );
    expect(PREVIOUS_LEGAL_DOCUMENTS.regulamin!.markdown).not.toContain("skrytka");
  });

  it("put the rules of the cards of version 1.2 in the terms and the policy", () => {
    const terms = LEGAL_DOCUMENTS.regulamin.markdown;
    const policy = LEGAL_DOCUMENTS["polityka-prywatnosci"].markdown;

    expect(terms).toContain("**skrytka**");
    expect(terms).toContain("Karta legendarna nie jest dowodem obecności w miejscu");
    expect(terms).toContain("10. Karta legendarna przyznana zgodnie z zasadami wydarzenia");
    expect(terms).toContain("O zmianie poinformujemy w serwisie co najmniej 14 dni");
    expect(terms).not.toContain("chyba że osobny regulamin wydarzenia stanowi inaczej");
    expect(policy).toContain("| karta legendarna cofnięta, bo została przyznana przez błąd");
    expect(policy).toContain("obejmuje także Twoje karty legendarne");
    expect(policy).not.toMatch(/zapowiedzi wydarzeń/);
  });

  it("contain none of the draft notes for the lawyer", () => {
    for (const document of documents) {
      expect(document.markdown, document.slug).not.toMatch(
        /PRAWNIK|WERSJA ROBOCZA — nie publikować/,
      );
    }
  });
});

describe("the list of changes of version 1.2 (terms, chapter 14 point 2)", () => {
  it("is shown only to an account that accepted an earlier version", () => {
    expect(termsChangesFor(false)).toEqual([]);
    expect(termsChangesFor(true).length).toBeGreaterThanOrEqual(3);
    expect(termsChangesFor(true).length).toBeLessThanOrEqual(5);
  });

  it("is written in the form „Ty”, without forms that depend on gender", () => {
    for (const change of termsChangesFor(true)) {
      expect(change).not.toMatch(/\b(?:byłeś|byłaś|zamknąłeś|zamknęłaś|wybrałeś|wybrałaś)\b/);
    }
  });
});

describe("the texts agree with the code (finding 15 of the review)", () => {
  const policy = LEGAL_DOCUMENTS["polityka-prywatnosci"].markdown;

  it("names the session of an explorer as SESSION_LIMIT_MS.user days", () => {
    const days = SESSION_LIMIT_MS.user / DAY_MS;

    expect(Number.isInteger(days)).toBe(true);
    expect(policy).toContain(`| utrzymanie sesji po zalogowaniu | ${days} dni od zalogowania |`);
  });

  it("names the profile draft cookie as long as the code keeps it", () => {
    const minutes = PROFILE_DRAFT_MAX_AGE_SECONDS / 60;

    expect(minutes).toBe(2);
    expect(policy).toContain(`| zapamiętanie niezapisanych zmian w profilu | ${minutes} minuty |`);
  });

  it("names the login address cookie as long as the code keeps it (D-49)", () => {
    const minutes = LOGIN_EMAIL_MAX_AGE_SECONDS / 60;

    expect(minutes).toBe(10);
    expect(policy).toContain(
      `| zapamiętanie adresu e-mail między krokami logowania kodem; przeglądarka wysyła go tylko na stronę logowania | ${minutes} minut;`,
    );
  });

  it("gives the agreed periods of the backups and the technical logs (E11-Q12)", () => {
    expect(policy).toContain("| kopie zapasowe | najdłużej 30 dni;");
    expect(policy).toContain(
      "| dane techniczne (adres IP, rodzaj przeglądarki, zapisy błędów) | najdłużej 14 dni |",
    );
    expect(LEGAL_DOCUMENTS.zasady.markdown).toContain("Dane techniczne usuwamy po 14 dniach.");
    expect(LEGAL_DOCUMENTS.zasady.markdown).toContain(
      "Z kopii zapasowych dane znikną po 30 dniach.",
    );
  });

  it("has no draft traces and no forms that depend on gender (D-67)", () => {
    for (const document of documents) {
      expect(document.markdown, document.slug).not.toMatch(/wersj\w+ robocz|czeka na sprawdzenie/i);
      expect(document.markdown, document.slug).not.toMatch(
        /\b(?:byłeś|byłaś|zamknąłeś|zamknęłaś|zaznaczyłeś|podałeś|współtworzyłeś|współtworzyłaś|wybrałem|wybrałam|uzasadnego)\b/,
      );
    }
  });

  it("does not mention the register of nature protection forms (D-67 point 7)", () => {
    expect(LEGAL_DOCUMENTS.regulamin.markdown).not.toMatch(/Centralnego Rejestru Form Ochrony/);
  });

  it("names only role addresses in the krajozbior.pl domain, never a private one", () => {
    for (const document of documents) {
      expect(document.markdown, document.slug).not.toMatch(/mariuszskowron/i);

      for (const address of document.markdown.match(/[\w.+-]+@\w[\w-]*(?:\.\w[\w-]*)+/g) ?? []) {
        expect(address, document.slug).toMatch(/^[a-z]+@krajozbior\.pl$/);
      }
    }
  });

  it("does not describe the rejected photos, which do not exist before E4", () => {
    for (const document of documents) {
      expect(document.markdown, document.slug).not.toMatch(/odrzucon\w+ przez kuratora/);
    }
  });
});
