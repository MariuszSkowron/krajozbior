# Krajozbiór

## W skrócie

Ten plik mówi, czym jest Krajozbiór, gdzie zacząć czytanie i jak uruchomić aplikację. Krajozbiór to aplikacja internetowa do zbierania odwiedzonych miejsc w tematycznych kolekcjach, na komputer i telefon. To publiczne repozytorium kodu: aplikacja (Next.js, PostgreSQL z regułami dostępu, logowanie kodem z e-maila), testy, Storybook, CI i zasady pracy agentów AI. Kod jest publiczny tylko do wglądu (`LICENSE`). Dokumentacja produktu, decyzje i zadania są w osobnym, prywatnym repozytorium.

Projekt ma **dwa repozytoria, w dwóch folderach obok siebie**:

| Folder            | Repozytorium | Co zawiera                                                                    |
| ----------------- | ------------ | ----------------------------------------------------------------------------- |
| `krajozbior`      | publiczne    | kod, testy, CI, zasady pracy agentów (to repozytorium)                        |
| `krajozbior-docs` | prywatne     | produkt, decyzje, specyfikacje, runy, lekcje, raporty bezpieczeństwa, zadania |

Repozytorium powstało z szablonu `ai-repo-starter`. Pierwszy commit przenosi do niego fundament wcześniejszej wersji aplikacji (logowanie, role bazy, reguły dostępu), a PR #7 dodaje głównie skille agentów; oba weszły do `main` bez zatwierdzenia (pierwszy commit nawet bez PR-a); od PR-a #8 każda zmiana idzie przez PR. Szczegóły: [Skąd pochodzi kod](docs/dla-oceniajacych/README.md#skąd-pochodzi-kod-i-jaka-jest-rola-ai).

## Dla oceniających: zacznij tutaj

**Serwis działa pod adresem <https://krajozbior.pl>**, na telefonie i komputerze. Konto założysz bez zaproszenia: wpisujesz e-mail i dostajesz kod. Jak w pięć minut sprawdzić najważniejsze ścieżki, opisuje sekcja [„Sprawdź w pięć minut”](docs/dla-oceniajacych/README.md#sprawdź-w-pięć-minut).

Panel kuratora możesz obejrzeć na własnym koncie: jak poprosić o dostęp pokazowy, opisuje sekcja [„Panel kuratora: dostęp pokazowy”](docs/dla-oceniajacych/README.md#panel-kuratora-dostęp-pokazowy).

Jeden punkt wejścia: **[docs/dla-oceniajacych/](docs/dla-oceniajacych/README.md)**. Znajdziesz tam opis w dwie minuty, spis „który plik odpowiada na które pytanie” i mapę wymogów konkursu z odnośnikami do kodu, testów i PR-ów. Pozostałe ważne pliki:

| Plik                                   | Na jakie pytanie odpowiada                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------- |
| [security-notes.md](security-notes.md) | jakie uprawnienia ma agent AI, gdzie są sekrety, jak skończyły się próby prompt injection |
| [CHANGELOG.md](CHANGELOG.md)           | co zmieniło się w kolejnych wydaniach, od konkursowego 1.0.0 z 29.11 do bieżącego         |
| [AGENTS.md](AGENTS.md)                 | jakie zasady obowiązują agentów AI w tym repozytorium                                     |
| [SDLC.md](SDLC.md)                     | przez jakie etapy przechodzi każda zmiana, od zadania do scalenia                         |

## Jak działa Krajozbiór

- **Kolekcje.** Miejsca są zebrane w tematyczne kolekcje, np. „Wieże ciśnień Pomorza”. Jedno miejsce może należeć do kilku kolekcji.
- **Wizyty.** Odkrywca potwierdza wizytę lokalizacją telefonu na miejscu albo dopisuje wcześniejsze wizyty. Postęp w kolekcji widzi jako liczbę zebranych miejsc, np. 9/24.
- **Kuratorzy.** Gotowe kolekcje przygotowują kuratorzy: gminy, organizacje turystyczne i lokalni przewodnicy. Użytkownicy mogą też tworzyć własne kolekcje.

Działa pełna ścieżka: kurator publikuje kolekcję, gość ją ogląda, a odkrywca zakłada konto, zapisuje kolekcję, potwierdza wizytę lokalizacją i widzi postęp. Nowy odkrywca dostaje kartę powitalną i odsłania ją raz, po akceptacji regulaminu. Do tego działają ekran Start, wyszukiwarka, mapa, zdjęcia miejsc z Wikimedia Commons, aktualności, profil ze statystykami i usunięcie konta. Szczegóły i lista PR-ów: [Stan realizacji](docs/dla-oceniajacych/stan-realizacji.md). Aplikacja działa w przeglądarce na komputerze i telefonie.

## Codzienny start (Visual Studio Code)

1. Oba foldery leżą obok siebie: `krajozbior` i `krajozbior-docs`.
2. W folderze dokumentacji kliknij dwukrotnie plik `krajozbior.code-workspace` (albo w VS Code: **File → Open Workspace from File…** i wskaż ten plik). ✅ Po lewej widać dwa foldery: najpierw kod, potem dokumentację.
3. Otwórz panel Claude Code: ikona Claude na pasku bocznym albo `Ctrl+Shift+P` → „Claude Code: Open”. Agent pracuje w folderze kodu i ma dostęp do folderu dokumentacji.
4. Przy pierwszym otwarciu VS Code zaproponuje zalecane rozszerzenia (Claude Code, Prettier, ESLint, Playwright) — kliknij **Install**.

## Uruchomienie lokalne

Wymagania: Node.js (wersja jak w `.github/workflows/ci.yml`), npm, Docker Desktop (PostgreSQL 17 w kontenerze), Git.

```bash
npm ci
cp .env.example .env     # uzupełnij wartości lokalnie; pliku .env nie commituj
npm run db:roles         # tworzy role bazy krajozbior_owner, krajozbior_app, krajozbior_auth, krajozbior_ops
npm run db:migrate
npm run db:seed:demo     # konta demonstracyjne (tylko z ALLOW_DEMO_SEED=1 w .env)
npm run dev
```

Aplikacja działa pod adresem `http://localhost:3000`. Uwaga: `compose.yaml` jest tylko dla pracy deweloperskiej; testy integracyjne uruchamiaj na osobnej, jednorazowej bazie (`docs/testing.md`).

## Polecenia

| Polecenie                                                               | Co robi                                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `npm run dev` / `build` / `start`                                       | serwer deweloperski, build produkcyjny, uruchomienie builda             |
| `npm run check`                                                         | format, lint, typy, testy jednostkowe z coverage i build                |
| `npm run format:check`, `lint`, `typecheck`                             | pojedyncze kontrole statyczne                                           |
| `npm run test:unit`, `test:coverage`                                    | testy jednostkowe Vitest, z progiem coverage logiki domenowej           |
| `npm run test:integration`                                              | testy z prawdziwym PostgreSQL (harness ról)                             |
| `npm run test:e2e`                                                      | Playwright na zbudowanej aplikacji                                      |
| `npm run storybook`, `build-storybook`                                  | podgląd i build Storybooka                                              |
| `npm run db:roles`, `db:migrate`, `db:migration:create`, `db:seed:demo` | role, migracje i konta demo                                             |
| `npm run auth:create-admin -- --email <e-mail> --reason "<powód>"`      | konto administratora (hasło z `ADMIN_PASSWORD`, powód jest obowiązkowy) |
| `npm run auth:throttle -- <polecenie>`                                  | blokada i odblokowanie limitów logowania i próśb o kod                  |

Polecenia operatora (import katalogu i aktualności, kuratorzy, zdjęcia, wdrożenie): [docs/deployment.md](docs/deployment.md).

W systemie Windows lokalne środowisko testowe (integracja i E2E): `powershell -ExecutionPolicy Bypass -File scripts/test-env/test-env-test.ps1`.

## Struktura

```text
AGENTS.md, CLAUDE.md      zasady pracy agenta (CLAUDE.md odsyła do AGENTS.md)
SDLC.md                   proces: zadanie -> specyfikacja -> implementacja -> przegląd -> poprawki -> auto-merge
docs/                     architektura, standardy, testy, izolacja danych, design system, przepływ agentów, opis dla oceniających
.ai/                      publiczna konfiguracja skilli agentów (reszta .ai/ jest lokalna i ignorowana)
.claude/                  uprawnienia (settings.json), hooki strażnicze, skille
.github/                  CI, guard, CodeQL, CODEOWNERS, szablon PR, Dependabot, ruleset ochrony main, bot.json
.vscode/extensions.json   zalecane rozszerzenia VS Code
scripts/                  db-roles, setup-github.ps1, bot-token.ps1, test-env/, ops/ (wdrożenie), showcase/, polecenia operatora (import, kuratorzy, zdjęcia)
deploy/, Dockerfile       wdrożenie na serwer (Docker Compose, Caddy); compose.yaml w głównym folderze jest tylko dla pracy deweloperskiej
public/                   pliki statyczne (obraz podglądu)
LICENSE                   wszelkie prawa zastrzeżone (kod publiczny tylko do wglądu)
src/                      app (routing), features (domeny), design-system, lib (infrastruktura)
tests/, e2e/              testy jednostkowe i integracyjne, testy przeglądarkowe
```

## Zasady w skrócie

Agent nigdy nie wysyła zmian bezpośrednio do `main`, nie scala i nie zatwierdza PR. Wolno mu tylko włączyć auto-merge; GitHub scala PR, gdy przejdą testy i przeglądy agentów, a właściciel go zatwierdzi (dotyczy każdego PR). Agenci pracują na GitHubie jako aplikacja projektu (bot), a token odnawia `scripts/bot-token.ps1`. Szczegóły: `AGENTS.md`, `SDLC.md`, `docs/agent-workflow.md`.

## Licencja

Wszelkie prawa zastrzeżone (`LICENSE`). Kod jest publiczny tylko do wglądu: bez pisemnej zgody właściciela nie wolno go używać, kopiować, zmieniać ani rozpowszechniać.
