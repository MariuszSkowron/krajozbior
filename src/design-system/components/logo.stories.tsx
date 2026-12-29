import type { Meta, StoryObj } from "@storybook/react-vite";

import styles from "../foundation/foundation.module.css";
import { Logo } from "./logo";

const meta = { title: "Krajozbiór Components/Logo" } satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;

// Logo stoi na tle strony (`color.surface.canvas`); barwy przełącza motyw (tokeny `color.logo.*`).
export const Variants: Story = {
  name: "Warianty",
  render: () => (
    <main className={styles.page}>
      <h1>Logo</h1>
      <p className={styles.lead}>
        Znak z napisem (od 28 px wysokości) i sam znak (od 32 px). Jeden akcent: pomarańczowe drogi.
      </p>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "var(--space-lg)",
          padding: "var(--space-md)",
          background: "var(--color-surface-canvas)",
          borderRadius: "var(--radius-lg)",
        }}
      >
        <Logo variant="horizontal" />
        <Logo variant="mark" />
      </div>
    </main>
  ),
};
