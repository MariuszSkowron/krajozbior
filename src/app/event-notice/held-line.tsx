"use client";

import Link from "next/link";
import { useState } from "react";

import { EVENT_HELD_LINK_LABEL } from "@/features/events/domain/event-notice";

import { freshCardFlag } from "./fresh-card-flag";

// Zdanie posiadacza karty w pasku wydarzenia („Masz już kartę z tego wydarzenia.” i „Zobacz
// kartę”). Pasek, który stał się paskiem posiadacza dopiero przez wizytę w tej sesji, nie pokazuje
// go do ponownego wczytania strony (K5-01, R8): zaraz po wizycie jedyną drogą do karty jest
// „Odsłoń w skrytce” w komunikacie wizyty. Pasek posiadacza obecny już przy wczytaniu strony
// montuje się z wyłączoną flagą i zostaje (R9), także gdy ta sama wizyta da potem inną kartę:
// wartość flagi jest zapamiętana z chwili zamontowania.
export function HeldLine({
  className,
  sentence,
  href,
}: Readonly<{ className: string; sentence: string; href: string }>) {
  const fresh = freshCardFlag.use();
  const [hidden] = useState(() => fresh);

  if (hidden) {
    return null;
  }

  return (
    <p className={className}>
      {sentence}{" "}
      <Link href={href} data-testid="event-held-link">
        {EVENT_HELD_LINK_LABEL}
      </Link>
    </p>
  );
}
