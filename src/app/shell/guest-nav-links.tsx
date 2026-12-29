"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import styles from "../app-shell.module.css";
import { activeGuestHref, guestNavItems } from "./nav-items";

// Wejścia gościa w nagłówku (Q16, B4): „Kolekcje” do wyszukiwania i „Aktualności”, tylko dla
// `role === null`. Zalogowany ma te drogi w pasku, a zalogowany bez akceptacji regulaminu nie
// dostaje żadnej. Bieżąca pozycja ma `aria-current="page"`.
export function GuestNavLinks() {
  const current = activeGuestHref(usePathname() ?? "");

  return (
    <>
      {guestNavItems.map((item) => (
        <Link
          key={item.href}
          className={styles.headerLink}
          href={item.href}
          aria-current={current === item.href ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </>
  );
}
