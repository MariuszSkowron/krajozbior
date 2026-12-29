"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getRequestActor, loginHref } from "@/app/request-actor";
import { shellTermsAccepted } from "@/app/shell/terms-state";
import { isReportQueueState } from "@/features/reports/domain/report";
import { setReportDigestSetting } from "@/features/reports/application/report-digest-optout";
import { getDigestOptOutDeps } from "@/features/reports/infrastructure/postgres-digest-optout-repository";
import { logFailure } from "@/lib/log-failure";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Wyłącz" / "Włącz" e-mail o nowych zgłoszeniach, dla zalogowanej osoby i wybranej organizacji.
 * Natywny formularz, więc działa bez JavaScriptu. Ochronę przed wywołaniem z obcej strony daje
 * sprawdzanie nagłówka Origin w akcjach serwera; właścicielem ustawienia jest zawsze osoba
 * z sesji, nigdy pole formularza (pole niesie tylko wybraną organizację i żądany stan, a o tym,
 * czy osoba w niej jest, decyduje przypadek użycia i baza).
 */
export async function setDigestSetting(formData: FormData): Promise<void> {
  const organizationId = formData.get("organizationId")?.toString() ?? "";
  const enabled = formData.get("enabled")?.toString() === "true";
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref("/curator/reports"));
  }

  // Zapis ustawienia wymaga zaakceptowanego regulaminu tak samo jak trasy API (bramka w układzie
  // stron nie chroni akcji wywołanej wprost): bez akceptacji nic się nie zapisuje, a strona
  // główna pokazuje ekran „Zanim zaczniesz”.
  if (!(await shellTermsAccepted())) {
    redirect("/");
  }

  let saved = false;

  try {
    saved =
      (await setReportDigestSetting(actor, organizationId, enabled, getDigestOptOutDeps()))
        .status === "ok";
  } catch (error) {
    logFailure("Report digest setting", error);
  }

  revalidatePath("/curator/reports");

  if (UUID.test(organizationId)) {
    // Both outcomes land on a clean address, so the failure notice of an earlier try
    // does not stay next to a saved switch.
    const state = formData.get("state")?.toString() ?? "";
    const query = new URLSearchParams({ organization: organizationId });

    if (isReportQueueState(state)) {
      query.set("state", state);
    }

    if (!saved) {
      query.set("digest", "error");
    }

    // The fragment only scrolls to the state text (`#digest-state`); Next.js leaves the focus
    // alone on such a redirect. The `DigestState` component moves the focus there when it sees
    // the fragment, so a keyboard or screen reader user stays at the switch and hears the new state.
    redirect(`/curator/reports?${query.toString()}#digest-state`);
  }
}
