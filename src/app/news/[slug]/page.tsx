import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { logReadFailure } from "@/app/request-actor";
import { CollectionCover } from "@/app/collections/[slug]/collection-cover";
import { ogCoverDescription, ogImageUrl } from "@/features/catalog/domain/collection-cover";
import { getPublicNews } from "@/features/news/application/public-news";
import { NEWS_KIND_LABELS, showUpdatedNote } from "@/features/news/domain/news";
import { formatNewsDate, newsBodyParagraphs, newsDateTime } from "@/features/news/domain/news-view";
import { getNewsReadDeps } from "@/features/news/infrastructure/news-read-deps";
import { JsonLdScript } from "@/lib/seo/json-ld-script";
import { pageOpenGraph, photoPreviewImage } from "@/lib/seo/page-metadata";
import { newsJsonLd } from "@/lib/seo/structured-data";
import { siteUrl } from "@/lib/site-url";

import {
  NewsBody,
  NewsEventDays,
  NewsKicker,
  NewsOrganization,
  NewsPublished,
} from "../news-parts";
import styles from "../news.module.css";

// Same rules as the list: dynamic, always read as a guest.
export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

// A failure of the database is logged by class only; the page then shows error.tsx of the
// segment (S5), the metadata falls back to the defaults.
const load = cache(async (slug: string) => {
  try {
    return await getPublicNews(slug, getNewsReadDeps());
  } catch (error) {
    logReadFailure("Public news read", error);

    return { status: "failed" } as const;
  }
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const result = await load((await params).slug);

  if (result.status !== "ok") {
    return {};
  }

  const { title, lead, publishedAt, cover } = result.value;
  // The preview image of the photo, like the page of a collection (T-5); only with a photo and
  // a known public address.
  const image = ogImageUrl(process.env.BETTER_AUTH_URL, cover);

  // `canonical` and `og:url` are relative to `metadataBase` (the public address from
  // `layout.tsx`). Without a photo the preview gets the default image of the site; with one, the
  // card of X shows the credit of the photo instead of the lead.
  const path = `/news/${result.value.slug}`;

  return {
    title: `${title} — Krajozbiór`,
    description: lead,
    alternates: { canonical: path },
    ...pageOpenGraph({
      title,
      description: lead,
      path,
      image: cover === null ? null : photoPreviewImage(image, cover.altText),
      publishedTime: publishedAt.toISOString(),
      ...(cover === null || image === null
        ? {}
        : { twitterDescription: ogCoverDescription(cover) }),
    }),
  };
}

// `/news/[slug]`: one published item. A draft, a withdrawn, an unknown or a malformed
// address is the same 404 (the item may come back under the same address).
export default async function NewsItemPage({ params }: { params: Params }) {
  const result = await load((await params).slug);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "failed") {
    // Handled by error.tsx of the segment: a server error with a Polish message.
    throw new Error("Public news read failed");
  }

  const item = result.value;
  const updated = showUpdatedNote(item.publishedAt, item.contentUpdatedAt);

  const back = (
    <Link className={styles.back} href="/news">
      ← Wszystkie aktualności
    </Link>
  );
  const rest = (
    <>
      <p className={styles.articleLead}>{item.lead}</p>
      <NewsEventDays card={item} />
      <div className={styles.meta}>
        <NewsOrganization name={item.organization.name} verification={item.verification} />
        <NewsPublished card={item} />
        {updated && item.contentUpdatedAt !== null ? (
          <p>
            Zaktualizowano{" "}
            <time dateTime={newsDateTime(item.contentUpdatedAt)}>
              {formatNewsDate(item.contentUpdatedAt)}
            </time>
          </p>
        ) : null}
      </div>
      <NewsBody paragraphs={newsBodyParagraphs(item.body)} />
      {item.collection === null && item.place === null ? null : (
        <section className={styles.related} aria-labelledby="powiazane">
          <h2 id="powiazane">Powiązane</h2>
          {item.collection === null ? null : (
            <p>
              Kolekcja:{" "}
              <Link href={`/collections/${item.collection.slug}`}>{item.collection.title}</Link>
            </p>
          )}
          {item.place === null ? null : (
            <p>
              Miejsce: <Link href={`/places/${item.place.id}`}>{item.place.name}</Link>
            </p>
          )}
        </section>
      )}
    </>
  );

  // Ze zdjęciem: okładka jak na stronie kolekcji (rodzaj i `h1` na zdjęciu, krótki podpis pod nią),
  // tekst w czytelnej kolumnie. Bez zdjęcia: nagłówek tekstowy, bez pustej okładki (T-6). Link
  // powrotu jest w obu układach na samej górze, nad okładką albo nad nadtytułem.
  // The structured data stays outside `<article>`: it is not part of the text of the item.
  const structuredData = newsJsonLd(item, siteUrl(), process.env.BETTER_AUTH_URL).map((data) => (
    <JsonLdScript key={String(data["@type"])} data={data} />
  ));

  if (item.cover !== null) {
    return (
      <>
        {structuredData}
        <article>
          <div className={`content-width-wide ${styles.coverFrame}`}>
            {back}
            {/* Kolekcja spoza miejsca z podpisu nie szkodzi: strona miejsca ją pomija. */}
            <CollectionCover
              cover={item.cover}
              eyebrow={NEWS_KIND_LABELS[item.kind]}
              collectionSlug={item.collection?.slug}
            >
              <h1>{item.title}</h1>
            </CollectionCover>
          </div>
          <div className={`content-width ${styles.article}`}>{rest}</div>
        </article>
      </>
    );
  }

  return (
    <>
      {structuredData}
      <article className={`content-width ${styles.article}`}>
        {back}
        <NewsKicker card={item} />
        <h1>{item.title}</h1>
        {rest}
      </article>
    </>
  );
}
