import Link from "next/link";
import type { ReactNode } from "react";

import styles from "./profile.module.css";

// Kafelek przejścia na profilu: ikona, tytuł i jedna linia opisu. Cały kafelek to jeden link;
// nazwa dostępna to tytuł (opis czytnik podaje jako opis). Mailto to zwykły <a>, reszta <Link>.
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
  const props = {
    className: styles.tile,
    "aria-labelledby": `${id}-title`,
    "aria-describedby": badge === undefined ? `${id}-text` : `${id}-badge ${id}-text`,
  };

  return href.startsWith("mailto:") ? (
    <a href={href} {...props}>
      {content}
    </a>
  ) : (
    <Link href={href} {...props}>
      {content}
    </Link>
  );
}
