"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { withPlaceContext } from "@/app/places/[placeId]/place-context";
import { entryPath, type LoginEntry } from "@/features/identity/domain/login-entry";

import styles from "../app-shell.module.css";

// After signing in (or creating the account) the person returns to the page they were on; the
// login pages themselves and the start page need no return address.
export function accountLoginHref(path: string | null, entry: LoginEntry = "login"): string {
  return path === null || path === "/" || path.startsWith("/login")
    ? entryPath(entry)
    : entryPath(entry, path);
}

// Plain links (not next/link): the login pages read the session per request. A guest sees the
// quiet "Zaloguj się" and the main "Załóż konto" (on a phone the banner and the buttons next to
// a collection or a place carry the second one, so the one-row header stays short).
// A place keeps the collection it was opened from; until the query is known the links lead back
// to the path alone.
export function LoginLink() {
  const pathname = usePathname();

  return (
    <Suspense fallback={<AccountLinks path={pathname} />}>
      <AccountLinksWithContext path={pathname} />
    </Suspense>
  );
}

function AccountLinksWithContext({ path }: Readonly<{ path: string }>) {
  return <AccountLinks path={withPlaceContext(path, useSearchParams())} />;
}

function AccountLinks({ path }: Readonly<{ path: string }>) {
  return (
    <>
      <a className={styles.accountAction} href={accountLoginHref(path)}>
        Zaloguj się
      </a>
      <a
        className={`button button--primary ${styles.signupAction}`}
        href={accountLoginHref(path, "signup")}
      >
        Załóż konto
      </a>
    </>
  );
}
