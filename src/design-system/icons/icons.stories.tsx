import type { Meta, StoryObj } from "@storybook/react-vite";

import styles from "../foundation/foundation.module.css";
import {
  BookmarkIcon,
  BrandMark,
  CardFanIcon,
  ColumnCapitalIcon,
  CompassRoseIcon,
  FlagIcon,
  HomeIcon,
  LeafIcon,
  MailIcon,
  MoonStarIcon,
  NewsIcon,
  PinIcon,
  ProfileIcon,
  RosetteIcon,
  SidebarCollapseIcon,
  SignetIcon,
  SlidersIcon,
} from "./icons";

const meta = { title: "Foundation/Ikony" } satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;

const icons = [
  ["Start", HomeIcon],
  ["Moje kolekcje", CardFanIcon],
  ["Chcę zobaczyć", BookmarkIcon],
  ["Profil", ProfileIcon],
  ["Aktualności", NewsIcon],
  ["Zwiń menu", SidebarCollapseIcon],
  ["Miejsce", PinIcon],
  ["Noc kultury", MoonStarIcon],
  ["Dziedzictwo", ColumnCapitalIcon],
  ["Święto narodowe", RosetteIcon],
  ["Przyroda i niebo", LeafIcon],
  ["Szlak i wspólnota", CompassRoseIcon],
  ["Krajozbiór", SignetIcon],
  ["Moje zgłoszenia", FlagIcon],
  ["Ustawienia", SlidersIcon],
  ["Napisz do nas", MailIcon],
] as const;

export const Logo: Story = {
  name: "Logo (nagłówek)",
  render: () => (
    <main className={styles.page}>
      <h1>Logo</h1>
      <p className={styles.lead}>Pieczęć w barwie akcentu, obok napis „Krajozbiór”.</p>
      <p
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "var(--space-sm)",
          margin: 0,
          fontFamily: "var(--font-family-display)",
          fontSize: "var(--font-size-lg)",
          color: "var(--color-text-strong)",
        }}
      >
        <span style={{ display: "inline-flex", color: "var(--color-brand-accent)" }}>
          <BrandMark size={24} />
        </span>
        Krajozbiór
      </p>
    </main>
  ),
};

export const Set: Story = {
  name: "Zestaw",
  render: () => (
    <main className={styles.page}>
      <h1>Ikony</h1>
      <p className={styles.lead}>Dekoracja: znaczenie niesie napis obok (aria-hidden).</p>
      <ul
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--space-lg)",
          margin: 0,
          padding: 0,
          listStyle: "none",
        }}
      >
        {icons.map(([name, Component]) => (
          <li
            key={name}
            style={{ display: "grid", justifyItems: "center", gap: "var(--space-sm)" }}
          >
            <Component size={32} />
            <span>{name}</span>
          </li>
        ))}
      </ul>
    </main>
  ),
};
