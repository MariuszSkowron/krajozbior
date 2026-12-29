import type { TermsDeps } from "@/features/terms/application/terms-types";

// Podmiana `@/features/terms/infrastructure/terms-deps` dla testów tras, które sprawdzają coś
// innego niż bramkę regulaminu: każde konto ma zaakceptowany bieżący regulamin, więc bramka
// przepuszcza, a test nie potrzebuje bazy akceptacji. Bramkę testuje terms-gate-access.test.ts.
// Użycie: vi.mock("@/features/terms/infrastructure/terms-deps", () => import("../support/accepted-terms-deps"));
export function getTermsDeps(): TermsDeps {
  return {
    withUserContext: (_actor, work) => work({} as never),
    repository: {
      hasAccepted: async () => true,
      hasAnyAcceptance: async () => true,
      accept: async () => {},
    },
  };
}
