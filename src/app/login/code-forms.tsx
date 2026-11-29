import Link from "next/link";

import { ErrorIcon } from "@/design-system/patterns/error-icon";
import { entryPath, type LoginEntry } from "@/features/identity/domain/login-entry";
import { CONTACT_ADDRESSES } from "@/features/legal/domain/legal-pages";

import { changeLoginAddress } from "./actions";
import { maskEmail } from "./login-email-cookie";
import styles from "./login.module.css";

type CodeFormsProps = Readonly<{
  /** The entrance ("Zaloguj się" or "Załóż konto"): the wording and the page to return to. */
  entry: LoginEntry;
  returnTo?: string;
  /** The address typed in step 1 (from the short-lived cookie): step 2 is shown. */
  email: string | null;
  /** The code was just requested: the status message is shown. */
  codeSent: boolean;
  /** Message for the failed step the server redirected back with. */
  errorMessage?: string;
  /** The error is a wrong or expired code: the code field is marked invalid. */
  codeInvalid?: boolean;
}>;

// Sign-in with a code sent by e-mail, in native forms (works without JavaScript). Step 1 asks for
// the address, step 2 for the code; the address is entered once and kept in a cookie between the
// steps (login-email-cookie.ts), never in the URL. The first sign-in creates the account.
export function CodeForms({
  entry,
  returnTo,
  email,
  codeSent,
  errorMessage,
  codeInvalid = false,
}: CodeFormsProps) {
  const returnField = (
    <>
      <input type="hidden" name="entry" value={entry} />
      {returnTo === undefined ? null : <input type="hidden" name="returnTo" value={returnTo} />}
    </>
  );
  const otherEntry = entry === "signup" ? "login" : "signup";
  // In step 2 an error takes the focus (the field is described by it), so a screen reader
  // user hears what went wrong; without an error the focus goes to the code field.
  const errorFocused = email !== null && errorMessage !== undefined;
  const error =
    errorMessage === undefined ? null : (
      <p
        id="code-error"
        className={styles.error}
        role="alert"
        tabIndex={errorFocused ? -1 : undefined}
        autoFocus={errorFocused ? true : undefined}
      >
        <span className={styles.errorPrefix}>
          <ErrorIcon />
          Błąd:{" "}
        </span>
        {errorMessage}
      </p>
    );

  if (email === null) {
    return (
      <>
        {error}
        {codeSent && error === null ? (
          <p className={styles.status}>Minęło za dużo czasu. Podaj adres jeszcze raz.</p>
        ) : null}
        <form method="post" action="/api/auth/code/request" className={styles.form}>
          {returnField}
          <div className={styles.field}>
            <label htmlFor="code-request-email">E-mail</label>
            <input
              id="code-request-email"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
          </div>
          <button type="submit" className={`button button--primary ${styles.submit}`}>
            Wyślij kod
          </button>
        </form>
        <p className={styles.switchEntry}>
          {entry === "signup" ? "Masz już konto? " : "Nie masz konta? "}
          <Link href={entryPath(otherEntry, returnTo ?? null)} className={styles.textLink}>
            {entry === "signup" ? "Zaloguj się" : "Załóż konto"}
          </Link>
        </p>
      </>
    );
  }

  const fieldInvalid = errorFocused && codeInvalid;
  const describedBy = [fieldInvalid ? "code-error" : null, codeSent ? "code-status" : "code-hint"]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <>
      {error}
      {codeSent ? (
        <p id="code-status" role="status" className={styles.status}>
          Jeśli adres <strong className={styles.address}>{maskEmail(email)}</strong> jest poprawny,
          kod jest już w drodze. Nie ma go po kilku minutach? Sprawdź spam albo wyślij kod ponownie.
          Nadal nic? Napisz do nas:{" "}
          <a className={styles.textLink} href={`mailto:${CONTACT_ADDRESSES.general}`}>
            {CONTACT_ADDRESSES.general}
          </a>
          .
        </p>
      ) : (
        <p id="code-hint">
          Kod wysłaliśmy na adres <strong className={styles.address}>{maskEmail(email)}</strong>.
        </p>
      )}
      <form method="post" action="/api/auth/code/verify" className={styles.form}>
        {returnField}
        <input type="hidden" name="email" value={email} />
        <div className={styles.field}>
          <label htmlFor="code-verify-code">Kod z e-maila (6 cyfr)</label>
          <input
            id="code-verify-code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            autoFocus={errorFocused ? undefined : true}
            aria-invalid={fieldInvalid ? true : undefined}
            aria-describedby={describedBy}
          />
        </div>
        <button type="submit" className={`button button--primary ${styles.submit}`}>
          {entry === "signup" ? "Załóż konto" : "Zaloguj się"}
        </button>
      </form>
      <div className={styles.stepActions}>
        <form method="post" action="/api/auth/code/request">
          {returnField}
          <input type="hidden" name="email" value={email} />
          <button type="submit" className="button button--outline">
            Wyślij kod ponownie
          </button>
        </form>
        <form action={changeLoginAddress}>
          {returnField}
          <button type="submit" className="button button--outline">
            Zmień adres
          </button>
        </form>
      </div>
      {/* The same for every address, so it says nothing about whether one has an account. */}
      {entry === "login" ? (
        <p className={styles.switchEntry}>
          Nie masz jeszcze konta?{" "}
          <Link href={entryPath("signup", returnTo ?? null)} className={styles.textLink}>
            Załóż je
          </Link>
        </p>
      ) : null}
    </>
  );
}
