import { LegalPage, legalMetadata } from "@/app/legal/legal-page";

export const metadata = legalMetadata("polityka-prywatnosci", true);

export default function PolitykaPrywatnosciPreviousPage() {
  return <LegalPage slug="polityka-prywatnosci" previous />;
}
