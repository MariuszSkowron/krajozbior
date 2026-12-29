import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import {
  getRequestAccountCreatedAt,
  getRequestActor,
  getRequestEmail,
  loginHref,
} from "@/app/request-actor";
import { FlagIcon, MailIcon, RosetteIcon, SlidersIcon } from "@/design-system/icons/icons";
import { LegendaryCard } from "@/design-system/components/legendary-card";
import {
  buildWelcomeCard,
  WELCOME_TEXTS,
  welcomePath,
} from "@/features/welcome/domain/welcome-card";
import { getApprovedOrganizations } from "@/app/request-organizations";
import { LogoutForm } from "@/app/shell/logout-form";
import { REGION_LABELS } from "@/features/catalog/domain/collection";
import {
  EXISTING_ACCOUNT_NOTICE,
  FIRST_SIGN_IN_EXISTING_ACCOUNT,
  FIRST_SIGN_IN_PARAM,
} from "@/features/identity/domain/login-entry";
import { CONTACT_ADDRESSES, CONTACT_EMAIL } from "@/features/legal/domain/legal-pages";
import { isPlaceReportsEnabled } from "@/lib/config/env";
import { logFailure } from "@/lib/log-failure";
import { getRequestProfile } from "@/app/request-profile";
import { avatarLetter, formatDisplayName } from "@/features/profile/domain/display-name";
import { countMyCards } from "@/features/cards/application/cards";
import {
  MY_CARDS_PATH,
  STASH_PATH,
  openedCardsLink,
  sealedCardsNote,
} from "@/features/cards/domain/stash-texts";
import { getCardsDeps } from "@/features/cards/infrastructure/cards-deps";
import { getMyStats } from "@/features/profile/application/stats";
import { formatKm } from "@/features/profile/domain/stats";
import { getProfileStatsDeps } from "@/features/profile/infrastructure/profile-deps";

import { ProfileTile } from "./profile-tile";
import styles from "./profile.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Profil — Krajozbiór" };

// E9-1: the profile screen. The session is checked on the server, a guest is
// sent to /login and returns here afterwards. Only entries that lead to an
// existing screen are shown (D-22 point 7); "Ustawienia" arrived with its screen
// (E9-5), "Napisz do nas" with E9-6a (a mailto link to the team's address, no
// form and no data). Logging out is a native form
// post, so it works without JavaScript and ends the current session only.
export default async function MyPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const wejscie = (await searchParams)?.[FIRST_SIGN_IN_PARAM];
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref("/my"));
  }

  const loaded = await getRequestProfile();

  if (loaded.status !== "ok") {
    throw new Error("Profile could not be read");
  }

  const profile = loaded.value;
  // A failure of the counting (database) must not take the whole profile down: the tiles say
  // so, and the links and the logout stay usable. The actor is signed in here, so the
  // "unauthenticated" outcome cannot happen; if it did, it is shown the same way.
  let stats: Awaited<ReturnType<typeof getMyStats>> | null = null;

  try {
    stats = await getMyStats(actor, getProfileStatsDeps());
  } catch (error) {
    logFailure("Profile statistics", error);
    stats = null;
  }

  // The number of legendary cards (E6-5, E6-Q17) is read on its own: a failed read leaves only
  // this tile out, not the other numbers.
  // `sealed` are the cards that still wait in the stash (Q2): the link "Do odsłonięcia: N".
  let legendaryCards: { total: number; sealed: number } | null = null;

  try {
    const counted = await countMyCards(actor, getCardsDeps());

    legendaryCards = counted.status === "ok" ? counted.value : null;
  } catch (error) {
    logFailure("Profile legendary cards", error);
  }

  // The opened cards (PW-3): all minus those that still wait in the stash; no new read.
  const openedCards = legendaryCards === null ? 0 : legendaryCards.total - legendaryCards.sealed;

  // The approved organizations make the account a curator. A failed lookup only leaves the
  // curator row out; the rest of the profile stays usable (like the statistics).
  let organizations: Awaited<ReturnType<typeof getApprovedOrganizations>> = [];

  try {
    organizations = await getApprovedOrganizations();
  } catch (error) {
    logFailure("Profile organizations", error);
  }

  // Without a name the profile says "Odkrywca" for everyone, as the settings promise.
  const hasRole = actor.role === "admin" || organizations.length > 0;

  const email = await getRequestEmail();
  const accountCreatedAt = await getRequestAccountCreatedAt();
  const statsValue = stats !== null && stats.status === "ok" ? stats.value : null;

  return (
    <div className={`content-width-wide ${styles.page} ${styles.profile}`}>
      {(Array.isArray(wejscie) ? wejscie[0] : wejscie) === FIRST_SIGN_IN_EXISTING_ACCOUNT ? (
        <p role="status" className={styles.notice}>
          {EXISTING_ACCOUNT_NOTICE}
        </p>
      ) : null}
      <h1 id="profile-title" className={styles.title}>
        Profil
      </h1>
      {/* Górna część: panel konta i Skrytka (od 64 rem w jednym rzędzie, poniżej jedno pod drugim). */}
      <div
        className={
          accountCreatedAt === null ? styles.topRow : `${styles.topRow} ${styles.topRowVault}`
        }
      >
        <div className={styles.accountPanel}>
          <div className={styles.identityZone}>
            <div className={styles.identity}>
              {/* The circle stands in for a photo until E4; the name beside it says the same. */}
              <span className={styles.avatar} aria-hidden="true">
                {avatarLetter(profile.firstName)}
              </span>
              <div className={styles.identityText}>
                <p className={styles.name} data-testid="profile-name">
                  {formatDisplayName(profile.firstName, profile.familyInitial)}
                </p>
                {profile.region === null ? null : (
                  <p className={styles.role}>{REGION_LABELS[profile.region]}</p>
                )}
                {email === null ? null : (
                  <p className={styles.visibility} data-testid="profile-email">
                    {email}
                  </p>
                )}
                <p className={styles.visibility}>Tylko Ty widzisz swój profil.</p>
              </div>
            </div>
            {actor.role === "admin" ? (
              <p className={styles.role} data-testid="profile-admin">
                <strong>Administrator</strong>
              </p>
            ) : null}
            {organizations.length === 0 ? null : (
              <div className={styles.curator} data-testid="profile-curator">
                <ul className={styles.curatorList}>
                  {organizations.map((organization) => (
                    <li key={organization.id}>
                      <strong>Kurator · {organization.name}</strong>
                    </li>
                  ))}
                </ul>
                <Link className={styles.curatorLink} href="/curator">
                  Przejdź do panelu kuratora
                  {/* D-54: panel jest na komputerze; dopisek znika od progu komputera (display:none, więc także dla czytnika). */}
                  <span className={styles.phoneOnly}>&nbsp;(na komputerze)</span>
                </Link>
              </div>
            )}
          </div>
          <section className={styles.statsZone} aria-labelledby="stats-title">
            <h2 id="stats-title">Twój album w liczbach</h2>
            {statsValue === null ? (
              <p className={styles.statsError} data-testid="profile-stats-error">
                Nie udało się wczytać Twoich liczb. Odśwież stronę za chwilę.
              </p>
            ) : (
              <>
                {/* One definition list: a reader says "Odkryte miejsca, 12", the tiles only look like cards. */}
                <dl className={styles.stats} data-testid="profile-stats">
                  <div className={styles.stat}>
                    <dt>Odkryte miejsca</dt>
                    <dd data-testid="stat-places">{statsValue.visitedPlaces}</dd>
                  </div>
                  <div className={styles.stat}>
                    <dt>Odkryte regiony</dt>
                    <dd data-testid="stat-regions">{statsValue.regions}</dd>
                  </div>
                  <div className={styles.stat}>
                    <dt>Km w trasie</dt>
                    <dd data-testid="stat-km">{formatKm(statsValue.kmInTransit)}</dd>
                  </div>
                  {legendaryCards === null ? null : (
                    <div className={styles.stat}>
                      <dt>Karty legendarne</dt>
                      <dd data-testid="stat-cards">
                        {/* Od jednej karty liczba prowadzi do „Moich kolekcji”, gdzie są wszystkie
                            odsłonięte; przy 0 nie ma dokąd (Q2). */}
                        {legendaryCards.total > 0 ? (
                          <Link
                            href={MY_CARDS_PATH}
                            aria-label={`Karty legendarne: ${legendaryCards.total}`}
                          >
                            {legendaryCards.total}
                          </Link>
                        ) : (
                          legendaryCards.total
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
                {statsValue.kmInTransit === 0 ? (
                  <p className={styles.statsNote} data-testid="stat-km-note">
                    Liczymy w linii prostej między miejscami odwiedzonymi jednego dnia.
                  </p>
                ) : null}
              </>
            )}
          </section>
        </div>
        {/* Karta powitalna konta: wynika z konta i daty jego założenia, nic nie jest zapisywane.
          Bez daty (odczyt się nie udał) sekcji nie ma: to ozdoba, nie dane do działania. */}
        {accountCreatedAt === null ? null : (
          <section
            className={`theme-dark ${styles.vaultPanel}`}
            aria-labelledby="vault-title"
            data-testid="profile-vault"
          >
            <h2 id="vault-title" className={styles.vaultTitle}>
              Skrytka
            </h2>
            {/* Karta otwiera ponownie scenę odsłonięcia; „Ruszam w drogę” wraca tu, do Profilu.
              Nakładka na kartę jest tylko dla myszy i dotyku (poza klawiaturą i czytnikiem):
              jedynym celem klawiatury jest widoczny przycisk obok, z tym samym adresem. */}
            <div className={styles.vaultCard}>
              <LegendaryCard {...buildWelcomeCard(accountCreatedAt)} headingLevel={3} />
              <Link
                className={styles.vaultOverlay}
                href={welcomePath("/my")}
                tabIndex={-1}
                aria-hidden="true"
                data-testid="vault-overlay"
              />
            </div>
            {/* Karta powitalna i jej przycisk są jedną grupą: nic nie stoi między nimi (K5-02). */}
            <div className={styles.vaultButton}>
              <Link
                className={`button button--outline ${styles.vaultButtonLink}`}
                href={welcomePath("/my")}
                data-testid="vault-link"
              >
                {`Obejrzyj kartę powitalną: ${WELCOME_TEXTS.eventName}`}
              </Link>
            </div>
            {/* Karty legendarne to osobny blok pod kartą powitalną, z kreską i odstępem, żeby
                przycisk „Do odsłonięcia” nie wyglądał na podpis karty powitalnej (K5-02). Karty
                czekające w skrytce to główna czynność (przycisk główny); odsłonięte mają odnośnik
                do „Moich kolekcji” (PW-3). Bez kart i przy błędzie odczytu liczb bloku nie ma. */}
            {legendaryCards !== null && (legendaryCards.sealed > 0 || openedCards > 0) ? (
              <div className={styles.vaultCards} data-testid="vault-cards">
                {legendaryCards.sealed > 0 ? (
                  <Link
                    className="button button--primary"
                    href={STASH_PATH}
                    data-testid="vault-sealed"
                  >
                    {sealedCardsNote(legendaryCards.sealed)}
                  </Link>
                ) : null}
                {openedCards > 0 ? (
                  <Link
                    className={`button button--outline ${styles.vaultButtonLink}`}
                    href={MY_CARDS_PATH}
                    data-testid="vault-opened"
                  >
                    {openedCardsLink(openedCards)}
                  </Link>
                ) : null}
              </div>
            ) : null}
          </section>
        )}
      </div>
      {/* Przejścia jako kafelki: ikona, tytuł, jedna linia opisu, cały kafelek to link. */}
      <nav aria-labelledby="profile-title">
        <ul className={styles.tiles}>
          {/* P4b: „Moje zgłoszenia” istnieje tylko, gdy zgłaszanie problemów jest włączone. */}
          {isPlaceReportsEnabled() ? (
            <li>
              <ProfileTile
                id="tile-reports"
                href="/my/reports"
                icon={<FlagIcon size={24} />}
                title="Moje zgłoszenia"
                description="Błędy w miejscach i decyzje kuratora"
              />
            </li>
          ) : null}
          <li>
            <ProfileTile
              id="tile-settings"
              href="/my/settings"
              icon={<SlidersIcon size={24} />}
              title="Ustawienia"
              description="Imię, konto"
            />
          </li>
          <li>
            <ProfileTile
              id="tile-contact"
              href={`mailto:${CONTACT_EMAIL}`}
              icon={<MailIcon size={24} />}
              title="Napisz do nas"
              description="Pytania i pomysły"
            />
          </li>
          {/* D-66: wniosek „Zostań kuratorem” uruchomimy później; do tego czasu zapraszamy
              e-mailem. Nie pokazujemy tego kuratorom i administratorowi, którzy już mają dostęp. */}
          {hasRole ? null : (
            <li>
              <ProfileTile
                id="tile-curator"
                href={`mailto:${CONTACT_ADDRESSES.partners}`}
                icon={<RosetteIcon size={24} />}
                title="Zostań kuratorem"
                badge="W przygotowaniu"
                description={`Gmina, PTTK, przewodnik: ${CONTACT_ADDRESSES.partners}`}
              />
            </li>
          )}
        </ul>
      </nav>
      {/* D-54 (P20 B): na komputerze „Wyloguj” jest w nagłówku; ten przycisk jest dla telefonu. */}
      <div className={styles.phoneOnly}>
        <LogoutForm className="button button--outline">Wyloguj</LogoutForm>
      </div>
    </div>
  );
}
