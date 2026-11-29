import Link from "next/link";
import type { ReactNode } from "react";

import styles from "./profile.module.css";

// Kafelek przejścia na profilu: ikona, tytuł i jedna linia opisu. Cały kafelek to jeden link;
// nazwa dostępna zaczyna się od tytułu. Mailto to zwykły <a>, reszta <Link>.
export function ProfileTile({
  id,
  href,
  icon,
  title,
  description,
  badge,
}: Readonly<{
  id: string;
  href: string;
  icon: ReactNode;
  title: string;
  description: string;
  badge?: string;
}>) {
  const content = (
    <>
      <span className={styles.tileIcon}>{icon}</span>
      <span className={styles.tileTitle} id={`${id}-title`}>
        {title}
      </span>
      {badge === undefined ? null : (
        <span className={styles.soon} id={`${id}-badge`}>
          {badge}
        </span>
      )}
      <span className={styles.tileText} id={`${id}-text`}>
        {description}
      </span>
    </>
  );

  // Nazwa dostępna to cały widoczny tekst kafelka (tytuł, plakietka, opis): WCAG 2.5.3 wymaga,
  // żeby nazwa zawierała widoczny napis, więc bez aria-labelledby na samym tytule.
  return href.startsWith("mailto:") ? (
    <a href={href} className={styles.tile}>
      {content}
    </a>
  ) : (
    <Link href={href} className={styles.tile}>
      {content}
    </Link>
  );
}
