import { LegalPage, legalMetadata } from "@/app/legal/legal-page";

export const metadata = legalMetadata("regulamin", true);

export default function RegulaminPreviousPage() {
  return <LegalPage slug="regulamin" previous />;
}
