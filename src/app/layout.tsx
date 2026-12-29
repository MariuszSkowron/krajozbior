import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import "@/design-system/tokens/tokens.css";
import "@/design-system/theme/theme.css";

import { Logo } from "@/design-system/components/logo";
import { pageOpenGraph, SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo/page-metadata";
import { siteUrl } from "@/lib/site-url";

import styles from "./app-shell.module.css";
import { geist, geistMono, instrumentSerif } from "./fonts";
import { AccountArea } from "./shell/account-area";
import { LeavingGuard } from "./shell/leaving-guard";
import { MainNav } from "./shell/main-nav";
import { SiteFooter } from "./shell/site-footer";
import { loadAuthPhoto } from "./auth-photo-loader";
import { shellTermsAccepted, shellTermsEverAccepted } from "./shell/terms-state";
import { TermsGuard } from "./shell/terms-guard";
import { requestTheme, themeColor } from "./shell/theme";
import { ThemeSwitch } from "./shell/theme-switch";
import { shellAccount } from "./shell/shell-account";

// `metadataBase` turns the relative addresses of the pages (`alternates.canonical`) into absolute
// ones. It is read at run time (the image is built without the setting), hence a function.
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(siteUrl()),
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    // Reservation of text and data mining in a machine-readable form (TDMRep, W3C): the same as
    // chapter 11 clause 3 of the terms and `/.well-known/tdmrep.json`. A page that sets `other`
    // itself would replace it (shallow merge): none does, a test keeps it so.
    other: { "tdm-reservation": "1" },
    // The preview of a link for the pages that set none of their own (legal texts, login); the
    // pages with a preview of their own replace it (shallow merge), through the same function.
    ...pageOpenGraph({ title: SITE_NAME, description: SITE_DESCRIPTION }),
  };
}

// The bar colour of the browser follows the theme cookie, so the viewport is dynamic.
export async function generateViewport(): Promise<Viewport> {
  const theme = await requestTheme();

  return {
    width: "device-width",
    initialScale: 1,
    themeColor: themeColor[theme],
    colorScheme: theme,
  };
}

// The app shell: skip link, header with the application name and the account
// area, the main navigation of a signed-in explorer (bottom bar on a phone, side
// menu on a computer), the page in <main id="tresc">. Reading the role makes every page render
// per request; src/proxy.ts keeps the role-dependent documents out of shared
// caches.
export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const { role, curatorOrganizations, staff } = await shellAccount();
  const theme = await requestTheme();
  // Until the current terms are accepted a signed-in account sees only the "Zanim zaczniesz"
  // screen and the logout button; the legal pages stay readable (F-K3, E11-Q4 A). The layout
  // is not drawn again on a client navigation, so the page-or-screen choice by address is made
  // by the client TermsGuard, which renders on every navigation.
  const termsAccepted = role === null ? true : await shellTermsAccepted();
  const showNav = role !== null && termsAccepted;
  // The photo beside the "Zanim zaczniesz" screen (the pool of the home banner); drawn only
  // when the screen is shown.
  const gatePhoto = termsAccepted ? null : await loadAuthPhoto();
  // Declining deletes only an account that never accepted anything; the screen words it so.
  const acceptedBefore = termsAccepted ? true : await shellTermsEverAccepted();

  return (
    <html
      lang="pl"
      className={`theme-${theme} ${geist.variable} ${geistMono.variable} ${instrumentSerif.variable}`}
    >
      <body className={showNav ? `${styles.shell} ${styles.withNav}` : styles.shell}>
        <a className={styles.skipLink} href="#tresc">
          Przejdź do treści
        </a>
        <div className={styles.top}>
          <header className={styles.header}>
            <Link className={styles.brand} href="/" aria-label="Krajozbiór">
              <Logo variant="horizontal" className={styles.logoWide} />
              <Logo variant="mark" className={styles.logoMark} />
            </Link>
            <div className={styles.headerEnd}>
              <ThemeSwitch theme={theme} />
              <AccountArea
                role={role}
                curatorOrganization={showNav ? (curatorOrganizations[0] ?? null) : null}
                showLogout={!showNav}
              />
            </div>
          </header>
        </div>
        {showNav ? <MainNav /> : null}
        <main id="tresc" tabIndex={-1} className={styles.main}>
          {termsAccepted ? (
            children
          ) : (
            <TermsGuard photo={gatePhoto} acceptedBefore={acceptedBefore} staff={staff}>
              {children}
            </TermsGuard>
          )}
        </main>
        <SiteFooter />
        <LeavingGuard />
      </body>
    </html>
  );
}
