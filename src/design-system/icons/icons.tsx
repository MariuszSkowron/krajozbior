import type { ReactNode } from "react";

// Liniowe ikony rysowane w repozytorium (siatka 24 px, kontur 1,7 px, zaokrąglone końce), bez
// biblioteki ikon (docs/design/ui-foundation.md). Ikona jest dekoracją: znaczenie niesie
// zawsze napis obok niej, więc `aria-hidden`. Kolor dziedziczy z `currentColor`, rozmiar
// z `size` (piksele) albo z klasy.
type IconProps = Readonly<{ size?: number; className?: string }>;

function Icon({ size, className, children }: IconProps & Readonly<{ children: ReactNode }>) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

// Start.
export function HomeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 11 12 4l8 7" />
      <path d="M6 9.5V20h12V9.5" />
      <path d="M10 20v-5h4v5" />
    </Icon>
  );
}

// Moje kolekcje: wachlarz kart (przednia karta pionowo, za nią druga pod kątem i trzecia z prawej).
export function CardFanIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="8.5" y="5" width="7" height="14" rx="1.8" />
      <path d="M6.6 7.4 4.9 8a1.5 1.5 0 0 0-.9 1.9l2.4 8.6a1.5 1.5 0 0 0 1.9 1" />
      <path d="M17.4 7.4 19.1 8a1.5 1.5 0 0 1 .9 1.9l-2.4 8.6a1.5 1.5 0 0 1-1.9 1" />
    </Icon>
  );
}

// Chcę zobaczyć: zakładka.
export function BookmarkIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6.5 4h11a1 1 0 0 1 1 1v15l-6.5-4.5L5.5 20V5a1 1 0 0 1 1-1Z" />
    </Icon>
  );
}

// Konto.
export function ProfileIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </Icon>
  );
}

// Aktualności: złożona gazeta.
export function NewsIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 4h12a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6.5A2.5 2.5 0 0 1 4 17.5V6a2 2 0 0 1 2-2Z" />
      <path d="M8 8.5h8M8 12h8M8 15.5h5" />
    </Icon>
  );
}

// Zwijanie menu bocznego: ramka z lewym panelem i strzałką w jego stronę (obracana w CSS po zwinięciu).
export function SidebarCollapseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15" />
      <path d="m16 9.5-2.5 2.5 2.5 2.5" />
    </Icon>
  );
}

// Symbole kategorii kart legendarnych (E6-4a, D-52): proste kontury rysowane od zera, bez godła,
// herbów i znaków wydarzeń.

// Noc kultury: półksiężyc z gwiazdką.
export function MoonStarIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M14 4.5a8.5 8.5 0 1 0 6 12.8A8 8 0 0 1 14 4.5Z" />
      <path d="M18.5 3.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9Z" />
    </Icon>
  );
}

// Dziedzictwo: kapitel kolumny.
export function ColumnCapitalIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 5h16v3H4Z" />
      <path d="M6 8c0 3 2 4 3 4h6c1 0 3-1 3-4" />
      <path d="M9 12v8M15 12v8M7 20h10" />
    </Icon>
  );
}

// Święto narodowe: kokarda, sam kontur.
export function RosetteIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="9" r="5" />
      <circle cx="12" cy="9" r="1.8" />
      <path d="M9.5 13.4 7.5 20.5l3-1.5 1.5 2" />
      <path d="M14.5 13.4l2 7.1-3-1.5-1.5 2" />
    </Icon>
  );
}

// Przyroda i niebo: liść.
export function LeafIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 19C5 10 10 5 19 5c0 9-5 14-14 14Z" />
      <path d="M5 19 14 10" />
    </Icon>
  );
}

// Szlak i wspólnota: róża wiatrów.
export function CompassRoseIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z" />
    </Icon>
  );
}

// Krajozbiór: sygnet, pierścień z kropką.
export function SignetIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
    </Icon>
  );
}

// Logo Krajozbioru („Pieczęć”): pełniejszy pierścień z kropką do nagłówka i ikon karty.
// Siatka 32 px, kontur 4 px; barwę niesie `currentColor`. Dekoracja: obok stoi napis.
export function BrandMark({ className, size }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" strokeWidth="4" />
      <circle cx="16" cy="16" r="4.5" fill="currentColor" />
    </svg>
  );
}

// Moje zgłoszenia: chorągiewka na maszcie.
export function FlagIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 21V4" />
      <path d="M6 5h11l-2.5 3.5L17 12H6" />
    </Icon>
  );
}

// Ustawienia: dwa suwaki.
export function SlidersIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
      <circle cx="15" cy="8" r="2" />
      <circle cx="9" cy="16" r="2" />
    </Icon>
  );
}

// Napisz do nas: koperta.
export function MailIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="m4.5 7.5 7.5 6 7.5-6" />
    </Icon>
  );
}

// Miejsce: pinezka.
export function PinIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </Icon>
  );
}
