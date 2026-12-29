import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getRequestActor, logReadFailure, loginHref } from "@/app/request-actor";
import { getRequestProfile } from "@/app/request-profile";
import { getApprovedOrganizations } from "@/app/request-organizations";
import { getPublishedPlace } from "@/features/catalog/application/public-catalog";
import { formatPlaceAddress } from "@/features/catalog/domain/place-address";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import { formatDisplayName } from "@/features/profile/domain/display-name";
import {
  OWN_ORGANIZATION_NOTICE,
  REPORT_FORM_HEADING,
} from "@/features/reports/domain/report-texts";
import { isPlaceReportsEnabled } from "@/lib/config/env";

import {
  PLACE_COLLECTION_PARAM,
  contextSlug,
  inCollection,
  pickContextCollection,
} from "../place-context";
import { ReportForm } from "./report-form";
import styles from "./report-form.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Zgłoś problem z miejscem — Krajozbiór" };

type Params = Promise<{ placeId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// P4b, PR B: the form of a report of a problem with a place. The whole page is behind the switch
// FEATURE_PLACE_REPORTS (off: 404, nothing is collected); a guest is sent to sign in and back here;
// a member of the organization of the place is told to correct it in the editor instead. The
// collection the place was opened from (`?kolekcja=`) is kept on the way there and back.
export default async function ReportPlacePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  if (!isPlaceReportsEnabled()) {
    notFound();
  }

  const { placeId } = await params;
  const fromSlug = contextSlug((await searchParams)[PLACE_COLLECTION_PARAM]);
  const path = inCollection(`/places/${placeId}/report`, fromSlug);
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref(path));
  }

  let result;

  try {
    result = await getPublishedPlace(placeId, getCatalogDeps());
  } catch (error) {
    logReadFailure("Place report page read", error);
    throw new Error("Public place read failed");
  }

  if (result.status !== "ok") {
    notFound();
  }

  const place = result.value;
  let organizations: Awaited<ReturnType<typeof getApprovedOrganizations>> = [];

  try {
    organizations = await getApprovedOrganizations();
  } catch (error) {
    logReadFailure("Place report page organizations", error);
  }

  const own = organizations.some((organization) => organization.slug === place.organization.slug);
  // The editor of the place sits in the first collection of the place (the panel decides who may open it).
  const editHref =
    place.collections[0] === undefined
      ? "/curator"
      : `/curator/collections/${place.collections[0].id}/places/${place.id}`;

  // The signature the curator will see: only the actor's own profile is read (RLS, no user id).
  // A profile that cannot be read does not stop the form: the sentence then has no name.
  let signature: string | null | undefined = null;

  if (!own) {
    try {
      const loaded = await getRequestProfile();

      if (loaded.status === "ok") {
        signature =
          loaded.value.firstName === null
            ? null
            : formatDisplayName(loaded.value.firstName, loaded.value.familyInitial);
      } else {
        logReadFailure("Place report page profile", new Error(loaded.status));
        signature = undefined;
      }
    } catch (error) {
      logReadFailure("Place report page profile", error);
      signature = undefined;
    }
  }

  const collection = pickContextCollection(place.collections, fromSlug);
  // Back to the same collection, only when it is one of this place.
  const placePath = inCollection(
    `/places/${place.id}`,
    collection?.slug === fromSlug ? fromSlug : undefined,
  );

  return (
    <div className={`content-width-wide ${styles.page}`}>
      <Link className={styles.back} href={placePath}>
        ← {place.name}
      </Link>
      <h1 id="report-title">{REPORT_FORM_HEADING}</h1>
      <div className={styles.columns}>
        <aside className={styles.placeCard} aria-label="Miejsce">
          <p className={styles.placeName}>{place.name}</p>
          <p className={styles.placeLine}>{formatPlaceAddress(place.address)}</p>
          {collection === undefined ? null : (
            <p className={styles.placeLine}>Kolekcja: {collection.title}</p>
          )}
        </aside>
        <div className={styles.main}>
          {own ? (
            <p>
              {OWN_ORGANIZATION_NOTICE}{" "}
              <Link className={styles.back} href={editHref}>
                Otwórz edytor
              </Link>
            </p>
          ) : (
            <ReportForm placeId={place.id} placePath={placePath} signature={signature} />
          )}
        </div>
      </div>
    </div>
  );
}
