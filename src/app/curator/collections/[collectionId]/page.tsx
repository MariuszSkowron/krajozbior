import type { Metadata } from "next";
import Link from "next/link";

import { StatusBadge } from "@/design-system/components/status-badge";
import { getCuratorCollection } from "@/features/catalog/application/curator-queries";
import { COLLECTION_STATUS_LABELS, REGION_LABELS } from "@/features/catalog/domain/collection";
import { closedUntil } from "@/features/catalog/domain/place-availability";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import { listCuratorEvents } from "@/features/events/application/curator-events";
import { getEventDeps } from "@/features/events/infrastructure/events-deps";
import { isEventsAnnounceEnabled } from "@/lib/config/env";
import { logFailure } from "@/lib/log-failure";
import { warsawToday } from "@/lib/time/warsaw-today";

import { CollectionForm } from "../../collection-form";
import { CollectionVersionProvider } from "../../collection-version";
import { CoverPicker } from "../../cover-picker";
import styles from "../../curator.module.css";
import { pageValue, requireCurator } from "../../curator-session";
import type { PanelEvent } from "../../events-form";
import { EventsSection } from "../../events-section";
import { placeNotice } from "../../place-notice";
import { PlaceList } from "../../place-list";
import { PublicationControls } from "../../publication-controls";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Edycja kolekcji — Krajozbiór" };

async function readEvents(
  actor: Parameters<typeof listCuratorEvents>[0],
  collectionId: string,
): Promise<readonly PanelEvent[] | null> {
  try {
    const outcome = await listCuratorEvents(actor, collectionId, getEventDeps());

    return outcome.status === "ok"
      ? outcome.value.map((event) => ({
          id: event.id,
          name: event.name,
          description: event.description,
          startsAt: event.startsAt.toISOString(),
          endsAt: event.endsAt.toISOString(),
          scope: event.scope,
          status: event.status,
          cardCategory: event.cardCategory,
          expectedAttendance: event.expectedAttendance,
          version: event.version,
          placeIds: event.placeIds,
        }))
      : null;
  } catch (error) {
    logFailure("Events of a collection", error);

    return null;
  }
}

// The editor of one collection. A collection of another organization, a draft
// of someone else and a missing id all end in the same "Nie znaleziono": the
// use case reads in the curator's own context, so the database shows nothing
// foreign (R-09, D-15).
export default async function CollectionEditorPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ collectionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const { collectionId } = await params;
  const query = await searchParams;
  const path = `/curator/collections/${collectionId}`;
  const { actor } = await requireCurator(path);
  const { collection, places, otherPlaces, coverPlacePhotoId, coverCandidates, autoCoverPhotoId } =
    pageValue(await getCuratorCollection(actor, collectionId, getCatalogDeps()), path);

  // The events of the collection: a failure of this read hides only the section, never the editor.
  const panelEvents = await readEvents(actor, collectionId);

  return (
    <CollectionVersionProvider version={collection.version}>
      <>
        <nav className={styles.breadcrumb} aria-label="Ścieżka">
          <ol>
            <li>
              <Link href="/curator">Kolekcje</Link>
            </li>
            <li aria-current="page">{collection.title}</li>
          </ol>
        </nav>
        <header className={styles.pageHead}>
          <div>
            <p className="eyebrow">Edycja kolekcji</p>
            <h1>{collection.title}</h1>
            <p>
              <span className={styles.onCard}>
                <StatusBadge tone={collection.status === "published" ? "success" : "neutral"}>
                  {COLLECTION_STATUS_LABELS[collection.status]}
                </StatusBadge>
              </span>{" "}
              <span className={styles.muted}>{REGION_LABELS[collection.region]}</span>
            </p>
            {collection.extraRegions.length > 0 ? (
              <p className={styles.muted}>
                Także w:{" "}
                {collection.extraRegions.map((region) => REGION_LABELS[region]).join(" · ")}.
                Zmienisz to w pliku kolekcji.
              </p>
            ) : null}
            {collection.status === "published" ? (
              <p>
                <Link href={`/collections/${collection.slug}`} target="_blank" rel="noopener">
                  Zobacz stronę kolekcji
                </Link>{" "}
                <span className={styles.muted}>(otworzy się w nowej karcie)</span>
              </p>
            ) : (
              <p className={styles.muted}>Strona publiczna powstanie po publikacji.</p>
            )}
          </div>
        </header>

        <section aria-labelledby="details-heading" className={styles.section}>
          <h2 id="details-heading">Dane kolekcji</h2>
          <CollectionForm
            mode="edit"
            collection={{
              id: collection.id,
              title: collection.title,
              summary: collection.summary,
              region: collection.region,
              version: collection.version,
              hasExtraRegions: collection.extraRegions.length > 0,
            }}
          />
        </section>

        <PlaceList
          collectionId={collection.id}
          places={places.map(({ id, name, address, unavailableUntil }) => ({
            id,
            name,
            address,
            closedUntil: closedUntil(unavailableUntil, warsawToday(new Date())),
          }))}
          otherPlaces={otherPlaces}
          notice={placeNotice(
            query,
            places.map((place) => place.id),
          )}
        />

        <EventsSection
          collectionId={collection.id}
          collectionTitle={collection.title}
          events={panelEvents}
          places={places.map(({ id, name, address, unavailableUntil, eventExclusion }) => ({
            id,
            name,
            address,
            closed: closedUntil(unavailableUntil, warsawToday(new Date())) !== null,
            eventExclusion,
          }))}
          announceEnabled={isEventsAnnounceEnabled()}
          nowIso={new Date().toISOString()}
        />

        <CoverPicker
          collectionId={collection.id}
          currentPhotoId={coverPlacePhotoId}
          choices={coverCandidates}
          autoPhotoId={autoCoverPhotoId}
        />

        <PublicationControls
          collection={{
            id: collection.id,
            title: collection.title,
            version: collection.version,
            status: collection.status,
            wasPublished: collection.firstPublishedAt !== null,
          }}
        />
      </>
    </CollectionVersionProvider>
  );
}
