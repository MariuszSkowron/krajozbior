import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getRequestAccountCreatedAt, getRequestActor, loginHref } from "@/app/request-actor";
import {
  buildWelcomeCard,
  WELCOME_PARAM,
  WELCOME_TEXTS,
  welcomeDestination,
  welcomePath,
} from "@/features/welcome/domain/welcome-card";

import { WelcomeScene } from "./welcome-scene";
import styles from "./welcome.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: WELCOME_TEXTS.pageTitle,
  robots: { index: false },
};

// Scena powitalna po pierwszej akceptacji regulaminu. Strona jest bezstanowa: zawsze pokazuje
// zasłonę; prowadzi do niej przekierowanie po pierwszej akceptacji oraz Skrytka (`/witaj?dalej=/my`).
// Gość idzie na logowanie i wraca tutaj; konto bez akceptacji widzi „Zanim zaczniesz”
// (strażnik w układzie). Datę karty czytamy z konta zalogowanej osoby; gdy się nie uda,
// idziemy od razu dalej. Cel (`dalej`) zawsze przechodzi przez `safeReturnTo`.
export default async function WelcomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const destination = welcomeDestination((await searchParams)?.[WELCOME_PARAM]);
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref(welcomePath(destination)));
  }

  const createdAt = await getRequestAccountCreatedAt();

  if (createdAt === null) {
    redirect(destination);
  }

  return (
    <div className="content-width" data-night-page>
      <h1 className={styles.hidden}>{WELCOME_TEXTS.eventName}</h1>
      <WelcomeScene card={buildWelcomeCard(createdAt)} destination={destination} />
    </div>
  );
}
