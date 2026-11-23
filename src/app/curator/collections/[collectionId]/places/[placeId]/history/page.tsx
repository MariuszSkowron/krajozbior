import type { Metadata } from "next";
import Link from "next/link";

import { getCuratorPlace } from "@/features/catalog/application/curator-queries";
import { getPlaceHistory } from "@/features/catalog/application/place-history";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";

import styles from "../../../../../curator.module.css";
import { firstParam, pageValue, requireCurator } from "../../../../../curator-session";
import {
  changeLines,
  formatHistoryTime,
  KIND_LABELS,
  preview,
  RETENTION_NOTE,
  SOURCE_LABELS,
} from "../../../../../place-history-view";
import historyStyles from "./history.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Historia zmian miejsca — Krajozbiór" };

// The history of changes of one place for the team of its organization (E1-S10). Newest first,
// 50 entries a page; "Pokaż starsze" is a link with the id of the last entry shown. A place of
// another organization, a missing one and a bad cursor are "Nie znaleziono" like in the editor.
export default async function PlaceHistoryPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ collectionId: string; placeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const { collectionId, placeId } = await params;
  const query = await searchParams;
  const before = firstParam(query.before) ?? null;
  const path = `/curator/collections/${collectionId}/places/${placeId}/history`;
  const { actor } = await requireCurator(path);
  const deps = getCatalogDeps();
  const { collection, place } = pageValue(
    await getCuratorPlace(actor, collectionId, placeId, deps),
    path,
  );
  const { entries, nextCursor } = pageValue(
    await getPlaceHistory(actor, placeId, before, deps),
    path,
  );

  return (
    <>
      <nav className={styles.breadcrumb} aria-label="Ścieżka">
        <ol>
          <li>
            <Link href="/curator">Kolekcje</Link>
          </li>
          <li>
            <Link href={`/curator/collections/${collection.id}`}>{collection.title}</Link>
          </li>
          <li>
            <Link href={`/curator/collections/${collection.id}/places/${place.id}`}>
              {place.name}
            </Link>
          </li>
          <li aria-current="page">Historia zmian</li>
        </ol>
      </nav>
      <header className={styles.pageHead}>
        <div>
          <p className="eyebrow">{collection.title}</p>
          <h1>Historia zmian: {place.name}</h1>
        </div>
      </header>
      {entries.length === 0 ? (
        <p>{before === null ? "Brak zapisanych zmian." : "Nie ma starszych zmian."}</p>
      ) : (
        <ol className={historyStyles.list} aria-label="Zmiany miejsca, od najnowszej">
          {entries.map((entry) => {
            const lines = changeLines(entry);

            return (
              <li key={entry.id} className={historyStyles.entry}>
                <h2 className={historyStyles.entryHead}>
                  <time dateTime={entry.changedAt.toISOString()}>
                    {formatHistoryTime(entry.changedAt)}
                  </time>
                </h2>
                <p className={historyStyles.meta}>
                  {entry.source === "system"
                    ? `${KIND_LABELS[entry.kind]} ${SOURCE_LABELS.system}`
                    : `${KIND_LABELS[entry.kind]}: ${entry.authorLabel}, ${SOURCE_LABELS[entry.source]}`}
                  {entry.sourceRef === null ? "" : ` (${entry.sourceRef})`}
                </p>
                <dl className={historyStyles.changes}>
                  {lines.map((line) => (
                    <div key={line.field} className={historyStyles.change}>
                      <dt>{line.label}</dt>
                      <dd>
                        {line.before === null ? null : <Value prefix="Było" text={line.before} />}
                        <Value prefix="Jest" text={line.after} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ol>
      )}
      {nextCursor === null ? null : (
        <p>
          <Link
            className="button button--outline"
            href={`/curator/collections/${collection.id}/places/${place.id}/history?before=${nextCursor}`}
          >
            Pokaż starsze
          </Link>
        </p>
      )}
      <p className={styles.muted}>{RETENTION_NOTE}</p>
    </>
  );
}

// "Było:" or "Jest:" with the value; a long text is cut and the whole one opens under a button.
// The two are told apart by the word, not by colour alone.
function Value({ prefix, text }: Readonly<{ prefix: string; text: string }>) {
  const { short, truncated } = preview(text);

  return (
    <p className={historyStyles.value}>
      <strong>{prefix}:</strong> {short}
      {truncated ? (
        <details>
          <summary>Pokaż całość</summary>
          <span className={historyStyles.whole}>{text}</span>
        </details>
      ) : null}
    </p>
  );
}
