import type { Meta, StoryObj } from "@storybook/react-vite";

import styles from "../foundation/foundation.module.css";
import { CollectionCard } from "./collection-card";

const meta = { title: "Krajozbiór Components/CollectionCard" } satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;

export const LongRegions: Story = {
  name: "Cztery długie województwa na wąskiej karcie",
  render: () => (
    <main className={styles.page}>
      <h1>CollectionCard: długie nazwy województw</h1>
      <div style={{ width: "240px" }}>
        <CollectionCard
          href="/collections/szlak"
          title="Szlak czterech województw"
          regionLabel="Kujawsko-pomorskie · Warmińsko-mazurskie · Zachodniopomorskie · Świętokrzyskie"
          note="12 miejsc · Gmina A"
        />
      </div>
    </main>
  ),
};

const photo = (width: number, height: number, fill: string) =>
  `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'%3E%3Crect width='${width}' height='${height}' fill='%23${fill}'/%3E%3Crect x='${width / 4}' y='${height / 4}' width='${width / 2}' height='${height / 2}' fill='%23e8d9b5'/%3E%3C/svg%3E`;

export const WholePhotoBlurredBackdrop: Story = {
  name: "Zdjęcie w całości: pion, kwadrat i panorama z rozmytym tłem",
  render: () => (
    <main className={styles.page}>
      <h1>CollectionCard: zdjęcie w całości</h1>
      <div style={{ display: "grid", gap: "var(--space-md)", maxWidth: "26rem" }}>
        <CollectionCard
          href="/collections/wieze"
          title="Wieże (zdjęcie pionowe)"
          regionLabel="Pomorskie"
          cover={{
            src: photo(400, 600, "3b6b8c"),
            whole: true,
            width: 400,
            height: 600,
            alt: "Wieża",
          }}
        />
        <CollectionCard
          href="/collections/place"
          title="Place (prawie kwadrat)"
          regionLabel="Śląskie"
          cover={{
            src: photo(500, 480, "8c4b3b"),
            whole: true,
            width: 500,
            height: 480,
            alt: "Plac",
          }}
        />
        <CollectionCard
          href="/collections/panoramy"
          title="Panoramy"
          regionLabel="Małopolskie"
          cover={{
            src: photo(900, 200, "4b7a4b"),
            whole: true,
            width: 900,
            height: 200,
            alt: "Panorama",
          }}
        />
      </div>
    </main>
  ),
};

export const Row: Story = {
  name: "Układ zwarty (row) na telefonie: z okładką i bez",
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <main className={styles.page}>
      <h1>CollectionCard: układ zwarty</h1>
      <div style={{ display: "grid", gap: "var(--space-sm)", maxWidth: "24rem" }}>
        <CollectionCard
          layout="row"
          href="/collections/mosty"
          title="Mosty nad Wisłą"
          regionLabel="Pomorskie"
          note="14 miejsc · redakcja"
          cover={{
            src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='267'%3E%3Crect width='400' height='267' fill='%23607a8c'/%3E%3C/svg%3E",
            width: 400,
            height: 267,
            alt: "Most nad rzeką",
          }}
        />
        <CollectionCard
          layout="row"
          href="/collections/zamki"
          title="Zamki"
          regionLabel="Śląskie"
          note="13 miejsc · redakcja"
        />
        <CollectionCard
          layout="row"
          href="/collections/karpaty"
          title="Karpaty na granicy czterech województw, od Beskidów po Bieszczady"
          regionLabel="Małopolskie · Podkarpackie · Śląskie"
          note="8 miejsc · redakcja"
        />
      </div>
    </main>
  ),
};

export const States: Story = {
  name: "Stany: z postępem, pusta, bez postępu, z okładką",
  render: () => (
    <main className={styles.page}>
      <h1>CollectionCard</h1>
      <div
        style={{
          display: "grid",
          gap: "var(--space-md)",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(260px, 100%), 1fr))",
        }}
      >
        <CollectionCard
          href="/collections/wieze"
          title="Wieże ciśnień Pomorza"
          regionLabel="Pomorskie"
          progress={{ visited: 9, total: 24 }}
        />
        <CollectionCard
          href="/collections/nowa"
          title="Nowa kolekcja"
          regionLabel="Mazowieckie"
          progress={{ visited: 0, total: 0 }}
        />
        <CollectionCard
          href="/collections/zamki"
          title="Zamki"
          regionLabel="Śląskie"
          note="13 miejsc · Gmina A"
        />
        <CollectionCard
          href="/collections/karpaty"
          title="Karpaty na granicy województw"
          regionLabel="Małopolskie · Podkarpackie · Śląskie · Świętokrzyskie"
          note="8 miejsc · Gmina A"
        />
        <CollectionCard
          href="/collections/mosty"
          title="Mosty nad Wisłą"
          regionLabel="Pomorskie"
          cover={{
            src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='267'%3E%3Crect width='400' height='267' fill='%23607a8c'/%3E%3C/svg%3E",
            width: 400,
            height: 267,
            alt: "Most nad rzeką",
          }}
        />
      </div>
    </main>
  ),
};
