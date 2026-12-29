import {
  CURRENT_TERMS_VERSION,
  FIRST_TERMS_EFFECTIVE_DATE,
  FIRST_TERMS_VERSION,
  TERMS_EFFECTIVE_DATE,
} from "@/features/terms/domain/terms-version";

import type { LegalSlug } from "../domain/legal-pages";
import { OSWIADCZENIE_O_ZDJECIACH } from "./oswiadczenie-o-zdjeciach";
import { POLITYKA_PRYWATNOSCI } from "./polityka-prywatnosci";
import { POLITYKA_PRYWATNOSCI_1_1 } from "./polityka-prywatnosci-1-1";
import { REGULAMIN } from "./regulamin";
import { REGULAMIN_1_1 } from "./regulamin-1-1";
import { UMOWA_POWIERZENIA } from "./umowa-powierzenia";
import { ZASADY } from "./zasady";

// Teksty prawne wdrożone w aplikacji (F-K3). Regulamin i polityka prywatności mają numer i datę
// bieżącej wersji; regulamin jest dokumentem, który odkrywca akceptuje (CURRENT_TERMS_VERSION).
// Najważniejsze zasady, oświadczenie o zdjęciach i umowa powierzenia nie zmieniły się w wersji
// 1.2 i zostają przy wersji 1.1.
export type LegalDocument = Readonly<{
  slug: LegalSlug;
  version: string;
  date: string;
  markdown: string;
}>;

function current(slug: LegalSlug, markdown: string): LegalDocument {
  return { slug, version: CURRENT_TERMS_VERSION, date: TERMS_EFFECTIVE_DATE, markdown };
}

function firstVersion(slug: LegalSlug, markdown: string): LegalDocument {
  return { slug, version: FIRST_TERMS_VERSION, date: FIRST_TERMS_EFFECTIVE_DATE, markdown };
}

export const LEGAL_DOCUMENTS: Readonly<Record<LegalSlug, LegalDocument>> = {
  regulamin: current("regulamin", REGULAMIN),
  "polityka-prywatnosci": current("polityka-prywatnosci", POLITYKA_PRYWATNOSCI),
  zasady: firstVersion("zasady", ZASADY),
  "oswiadczenie-o-zdjeciach": firstVersion("oswiadczenie-o-zdjeciach", OSWIADCZENIE_O_ZDJECIACH),
  "umowa-powierzenia": firstVersion("umowa-powierzenia", UMOWA_POWIERZENIA),
};

// Poprzednie wersje dokumentów, które się zmieniły (regulamin rozdz. 16 ust. 1, polityka pkt 15):
// strony `/regulamin/1.1` i `/polityka-prywatnosci/1.1`.
export const PREVIOUS_LEGAL_DOCUMENTS: Readonly<Partial<Record<LegalSlug, LegalDocument>>> = {
  regulamin: firstVersion("regulamin", REGULAMIN_1_1),
  "polityka-prywatnosci": firstVersion("polityka-prywatnosci", POLITYKA_PRYWATNOSCI_1_1),
};
