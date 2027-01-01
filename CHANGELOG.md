# Dziennik zmian

Wszystkie istotne zmiany w Krajozbiorze są opisane w tym pliku. Format opiera się na [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), a numeracja wersji na [wersjonowaniu semantycznym](https://semver.org/lang/pl/). Numer w nawiasie (np. `#34`) to numer pull requesta na GitHubie, czyli propozycji zmiany w kodzie.

Wersja 1.0.0 to pierwsze wydanie, w którym obiecujemy stabilny, opisany sposób działania aplikacji: ścieżka od utworzenia kolekcji przez kuratora do potwierdzenia wizyty przez odkrywcę, ochrona danych prywatnych i instrukcja uruchomienia. Kolejne wersje nie powinny tego psuć: drobne poprawki zwiększą trzecią cyfrę (1.0.1), nowe funkcje drugą (1.1.0), a zmiana niezgodna z poprzednimi wersjami pierwszą (2.0.0). Wydanie 1.0.0 pokazuje zdjęcia miejsc z Wikimedia Commons; wgrywanie własnych zdjęć przez odkrywców pojawi się w kolejnym wydaniu.

Stan formalny: `package.json` ma wersję 1.5.0, czyli wydanie wdrożone 30 grudnia 2026 roku; wydanie konkursowe z 29 listopada 2026 roku to 1.0.0. Nowy wpis powstaje przy każdym wdrożeniu na serwer. Znacznik wersji (tag) i wydanie (Release) na GitHubie powstają po scaleniu wpisu.

## [Nieopublikowane]

## [1.5.0] — 2026-12-30

Wydanie wdrożone na serwer 30 grudnia 2026 roku. Strona główna codziennie pokazuje trzy miejsca z niedawno dodaną opowieścią, a wyszukiwarka mówi wprost, gdy czegoś jeszcze nie mamy.

### Dodano

- Sekcja „Co kryją te miejsca” na stronie głównej: codziennie trzy inne miejsca, które niedawno dostały opis ze źródłami (#262).
- Gdy wyszukiwarka nic nie znajdzie w wybranym województwie, jednym dotknięciem można poszukać tej samej nazwy w całej Polsce (#261).

### Zmieniono

- Wyszukiwarka bez wyników mówi, że nie mamy jeszcze miejsca ani kolekcji o takiej nazwie. Wcześniej radziła sprawdzić pisownię, nawet gdy nazwa była poprawna (#261).
- Lista „Chcę zobaczyć” pokazuje najpierw miejsca przed Tobą, a już odwiedzone zbiera w osobnej, zwijanej części (#261).
- Na stronie głównej cały wiersz aktualności otwiera się po dotknięciu, nie tylko jej tytuł (#262).
- Nowsze wersje bibliotek, w tym biblioteki logowania (#258).

### Naprawiono

- Lista aktualności na stronie głównej mieści się na ekranie także przy bardzo dużym tekście (#262).
- Po przejściu do wszystkich kolekcji wyszukiwarka nie zawęża już wyników do wybranego wcześniej województwa (#261).
- Miejsce usunięte z „Chcę zobaczyć” nie wraca na listę po naciśnięciu „Wstecz” (#263).
- Po „Wstecz” i po dotknięciu odnośnika pole wyszukiwarki pokazuje frazę, dla której widać wyniki (#263).
- Wyszukiwarka mieści się na telefonie także przy bardzo długim słowie, a miejsca w kolekcjach i na liście „Chcę zobaczyć” także przy bardzo dużym tekście (#263).

## [1.4.5] — 2026-12-29

Wydanie wdrożone na serwer 29 grudnia 2026 roku. Ekrany serwisu się nie zmieniły. Właściciel może szybko wymienić klucz do wysyłki e-maili i hasła bazy, gdyby wpadły w cudze ręce.

### Dodano

- Właściciel może jednym poleceniem wymienić klucz, którym serwis wysyła kody logowania. Nowy klucz jest najpierw sprawdzany, a gdy serwis z nim nie wstanie, wraca poprzedni (#257).
- Właściciel może jednym poleceniem wymienić hasła bazy. Stare przestają działać, a każdy loguje się od nowa (#259).

### Naprawiono

- Przerwane otwieranie zamkniętego serwisu przywraca hasło, zamiast zostawić stronę otwartą (#257).
- Wylogowanie wszystkich zrywa także niedokończone logowania (#259).

## [1.4.4] — 2026-12-27

Wydanie wdrożone na serwer 27 grudnia 2026 roku. Dwie poprawki przed próbą na telefonie w terenie: odnośniki na iPhonie i ogłaszanie wydarzeń w panelu kuratora.

### Dodano

- Test sprawdza każdą tabelę bazy oczami ośmiu osób: kto może odczytać, zmienić i usunąć jej wiersze (#255).

### Naprawiono

- Na iPhonie z systemem iOS 26.2 lub nowszym odnośnik dotknięty tuż po zapisaniu wizyty lub kolekcji otwiera wybraną stronę. Dotąd przy wolnej sieci mogła się otworzyć ponownie ta sama strona (#254).
- Gdy kurator ogłasza wydarzenie bez liczby uczestników, formularz otwiera się na brakującym polu i mówi, co zrobić (#254).

## [1.4.3] — 2026-12-27

Wydanie wdrożone na serwer 27 grudnia 2026 roku. Ekrany serwisu się nie zmieniły. Kopia zapasowa jest naprawdę sprawdzana, a właściciel ma narzędzia na wypadek awarii lub włamania.

### Dodano

- Właściciel może jednym poleceniem zamknąć cały serwis hasłem i otworzyć go ponownie (#249).
- Właściciel może jednym poleceniem zakończyć wszystkie zalogowania; każdy loguje się potem od nowa (#250).
- Raport o stanie serwera pokazuje wynik ostatniej kopii zapasowej i jej sprawdzenia (#252).
- Test pilnuje, żeby zmiana w bazie danych nie zepsuła poprzedniej wersji aplikacji, do której wraca się po nieudanym wdrożeniu (#251).

### Zmieniono

- Zmiana w kodzie dostaje status przeglądu tylko wtedy, gdy istnieje raport z tego przeglądu (#247).

### Naprawiono

- Cotygodniowe sprawdzanie kopii zapasowej odtwarza ją w całości. Wcześniej zatrzymywało się na pierwszym kroku (#252).

## [1.4.2] — 2026-12-26

Wydanie wdrożone na serwer 26 grudnia 2026 roku. Miejsca, których położenie pochodzi z OpenStreetMap, podają to źródło na swojej stronie.

### Naprawiono

- W sekcji „Dane” takich miejsc jest podpis „© autorzy OpenStreetMap (ODbL 1.0)”. Redakcja wgrywa podpisy po wdrożeniu; opisy, zdjęcia i położenie miejsc zostają bez zmian (#248).

## [1.4.1] — 2026-12-26

Wydanie wdrożone na serwer 26 grudnia 2026 roku. Poprawki po próbie na prawdziwym telefonie: odwiedzone miejsce pokazuje datę wizyty, zdjęcia w aktualnościach stoją nad tekstem, a ostrzeżenie o terenie pod adresem.

### Dodano

- Właściciel serwisu dostaje e-mail, gdy przybywa błędów aplikacji (#242).

### Zmieniono

- Na telefonie zdjęcia w aktualnościach stoją nad tekstem, na całą szerokość karty, a na ekranie Start są miniaturami (#245).
- Odwiedzone miejsce pokazuje datę wizyty, a na telefonie po wizycie wraca dolne menu (#245).
- Po wizycie w miejscu otwartym z kolekcji widać kolejny cel także wtedy, gdy ta kolekcja nie jest jeszcze zapisana (#245).
- Ostrzeżenie przy ruinie, terenie prywatnym i ogrodzonym stoi pod adresem, jako zwykły wiersz z danymi miejsca, bez kolorowej etykiety nad przyciskami (#246).
- Komunikat „Tymczasowo zamknięte do…” jest zwykłym zdaniem, bez kolorowej etykiety (#246).

### Naprawiono

- Po zaznaczeniu wcześniejszej wizyty i odświeżeniu strony zapisana kolekcja nie znika już ze strony miejsca (#245).
- Odnośnik do miejsca w podpisie zdjęcia pamięta kolekcję, z której się przyszło (#245).

## [1.4.0] — 2026-12-26

Wydanie wdrożone na serwer 26 grudnia 2026 roku. Opis miejsca opowiada jego historię i mówi, skąd ją znamy: pod tekstem jest lista źródeł, a kurator może z niej usunąć te, które nie pasują już do opisu.

### Dodano

- Opis miejsca w akapitach: najpierw widać pierwszy, a po dotknięciu „Czytaj dalej” resztę. Długie wyrazy są dzielone, więc wyjustowany tekst nie ma dziur (#240).
- „Źródła opisu”, rozwijana lista pod tekstem: strony internetowe, książki i artykuły, z dopiskiem przy źródłach w obcym języku (#240).
- Kurator widzi źródła opisu w formularzu miejsca i może je usuwać. Formularz przypomina o nich, gdy opis się zmienia (#240).
- Nowe, dłuższe opisy 130 miejsc razem ze źródłami i ostrzeżenia przy ruinach oraz terenach prywatnych i ogrodzonych. Redakcja wgrywa je po wdrożeniu.

### Zmieniono

- Podpis danych na stronie miejsca nazywa się „Dane”, żeby nie mylił się ze źródłami opisu (#240).
- Strona „Źródła danych” mówi, na czym opierają się opisy miejsc i jak zgłosić uwagę, jeśli jest się autorem któregoś ze źródeł (#240).
- Wgrywanie kolekcji z pliku przyjmuje źródła opisu i wskazuje miejsca, w których opis z pliku różni się od poprawionego ręcznie (#240).

## [1.3.0] — 2026-12-26

Wydanie wdrożone na serwer 26 grudnia 2026 roku. Nowa strona „O Krajozbiorze” mówi, czym jest serwis, skąd biorą się kolekcje i kto za nim stoi. Miejsce otwarte z kolekcji pokazuje tę kolekcję, także po założeniu konta.

### Dodano

- Strona „O Krajozbiorze” ze zdjęciem zamku, które prowadzi prosto do kolekcji. Odnośnik do niej jest w stopce każdej strony (#238).

### Zmieniono

- Stopka ma dwa wiersze: w pierwszym „O Krajozbiorze”, „Źródła danych” i kontakt, w drugim, mniejszym pismem, dokumenty i zgłoszenie naruszenia. Odnośniki wyglądają jak reszta nawigacji, bez podkreśleń (#241).
- Strona „Źródła danych” i plik `llms.txt` podają dokładniej, co pochodzi z OpenStreetMap: mapa i położenie części miejsc (#238).
- Gość, który w trakcie wydarzenia z kartą specjalną otworzy stronę kolekcji albo miejsca, widzi podpowiedź „Załóż konto, żeby od razu potwierdzić wizytę.” (#237).
- Aktualność bez okładki ma w danych dla wyszukiwarek domyślny obraz serwisu (#237).

### Naprawiono

- Miejsce, które należy do kilku kolekcji, pokazuje tę, z której je otwarto, a nie pierwszą według alfabetu. Kolekcja zostaje też po zalogowaniu, założeniu konta i zgłoszeniu problemu z miejscem (#239).
- Odświeżenie strony miejsca po wizycie potwierdzonej z ekranu Start nie uruchamia sprawdzania położenia drugi raz (#239).
- Odwołane wydarzenie stoi na stronie miejsca pod ogłoszonymi (#237).

### Dokumentacja

- Instrukcje zgodne ze stanem po wydaniu 1.2.0 (#236).
- README i materiały dla oceniających nie zapraszają już jury do panelu kuratora, bo konkurs się skończył (#241).

## [1.2.0] — 2026-12-22

Wydanie wdrożone na serwer 22 grudnia 2026 roku. Wyszukiwarki i asystenci AI lepiej rozumieją, co jest na stronach Krajozbioru, a linki udostępnione w komunikatorach i serwisach społecznościowych mają obraz podglądu w formacie, którego te serwisy oczekują. Ekrany wydarzeń z kartą specjalną dostały poprawki przed pierwszym prawdziwym wydarzeniem.

### Dodano

- Dane strukturalne dla wyszukiwarek i asystentów AI: strona główna, kolekcje, miejsca i aktualności opisują się w formacie schema.org (JSON-LD), z autorem i licencją zdjęcia; wydarzenie przy miejscu z adresem jest opisane jako wydarzenie (#231).
- Plik `llms.txt` z krótkim opisem serwisu dla asystentów AI oraz zastrzeżenie praw do eksploracji tekstu i danych (TDMRep), z wyjątkiem treści na otwartych licencjach (#232).

### Zmieniono

- Obraz podglądu linku ma teraz 1200×630 pikseli i jest przycinany do najciekawszej części zdjęcia, więc podgląd na Facebooku, w WhatsAppie i podobnych miejscach nie ucina się przypadkowo. Istniejące obrazy przelicza operator po wdrożeniu (#232).
- Wydarzenia z kartą specjalną (#234):
  - pasek wydarzenia podaje nazwy miejsc dających kartę, gdy jest ich najwyżej pięć;
  - strona miejsca, które karty nie daje, mówi o tym przed wizytą i po niej, a posiadacz karty widzi, że już ją ma;
  - zaraz po zdobyciu karty strona miejsca prowadzi do niej jedną drogą;
  - w profilu karta powitalna jest oddzielona od kart legendarnych, a panel „Skrytka” ma odnośnik do odsłoniętych kart;
  - w panelu kuratora wynik zapisu wydarzenia pojawia się przy wydarzeniu, z komunikatem dla czytnika ekranu.

## [1.1.0] — 2026-12-21

Wydanie wdrożone na serwer 21 grudnia 2026 roku. Najważniejsza zmiana to karty legendarne: wydarzenia z kartą specjalną, które kurator ogłasza, a odkrywca zdobywa wizytą na miejscu i znajduje w Skrytce. Do tego nowe wersje regulaminu i polityki prywatności, nowe logo, opisy stron i podgląd linków oraz dużo poprawek zabezpieczeń.

### Dodano

- Karty legendarne, podstawa: baza wydarzeń z kartą specjalną z zasadami dostępu i strażnikami w bazie (#195) oraz przyznawanie karty przy wizycie z dziennym limitem i wykrywaniem niemożliwej podróży (#201).
- Karty legendarne po stronie odkrywcy: komunikat o karcie po wizycie na miejscu (#202), Skrytka z kartami i scena odsłonięcia karty (#205), karty na stronie kolekcji, w „Moich kolekcjach” i w profilu (#208), pasek wydarzenia na stronie kolekcji i miejsca z zapowiedzią na stronie głównej (#198) oraz ekrany z miejscami dającymi kartę, posiadaczem karty, opisem wydarzenia i Skrytką jako poczekalnią (#227).
- Karty legendarne po stronie kuratora: ogłaszanie wydarzeń, masowy wybór miejsc i przełącznik (#197), usuwanie tylko szkiców, pytanie przed ogłoszeniem i stan karty po akcji (#225) oraz ostrzeżenia w formularzu wydarzenia: bez nagród za kartę i z oznaczaniem miejsc kultu (#217).
- Narzędzia operatora do kart: cofanie kart przyznanych przez błąd (#203), tryb polecenia wdrożenia z podglądem liczby i bez hasła w poleceniu (#218), procedura postępowania i spis miejsc wrażliwych w diagnozie (#219). Włączenie ogłaszania wydarzeń z kartą specjalną na serwerze (#223) i pomiar obciążenia przyznawania kart (#206).
- Regulamin i polityka prywatności w wersji 1.2 przed wprowadzeniem kart, z wykazem zmian przy akceptacji i dostępem do poprzednich wersji (#199); obowiązują od dnia wdrożenia (#200).
- Miejsce tymczasowo zamknięte: data i komunikat w edytorze kuratora, informacja dla odkrywcy i brak polecania zamkniętych miejsc (#174), z poprawionymi tekstami (#179).
- Dzienny e-mail dla zespołu o nowych zgłoszeniach problemów z miejscami (#173, #180).
- Nowe logo w nagłówku i ikonach (#190) oraz emblemat kategorii „Krajozbiór” z nowym znakiem marki (#191).
- Wyszukiwarki i udostępnianie: plik `robots.txt`, mapa witryny i adresy kanoniczne (#224) oraz opisy stron i podgląd linków po udostępnieniu (#226).
- Zaplecze roli kuratora: wnioski, decyzje administratora i odebranie roli (#155); dostęp pokazowy do panelu kuratora dla oceniających, nadawany i odbierany jednym poleceniem wdrożenia (#164).
- Polecenie wypisujące kod logowania konta demo na lokalnym podglądzie, na potrzeby przeglądów w przeglądarce (#181).

### Zmieniono

- Rozmyte tło za zdjęciem na kartach kolekcji i aktualności oraz strona miejsca w dwóch kolumnach, bez wystawania poza okno (#160).
- Nowy Profil ze Skrytką obok panelu konta, równe pola zdjęć w aktualnościach, miniatury aktualności na Starcie i nowa ikona „Moich kolekcji” w menu (#161).
- Pierwsze wdrożenie z klienta połączeń w Windows i sprawdzanie stanu bazy bez fałszywych błędów w dzienniku (#163).
- Lokalne środowisko testowe mówi, na co czeka, i sprawdza pamięć oraz gotowość bazy przed startem (#182).
- Aktualizacje bibliotek z Dependabota, w tym Next.js do 16.5.3, Storybook 11, Vitest 5.1 i better-auth 1.7.29: #177, #207, #209, #214, #215, #220, #221, #228, #229.
- Mocniejsze testy: strażnik regulaminu z wyjątkami tras w pliku (#193), test nagłówka kolekcji przyjmujący datę bez zera (#184), porządek w pliku właścicieli kodu (#222).

### Naprawiono

- Nagłówek mieści się w jednym rzędzie na każdej szerokości ekranu (#192).
- Zasłona karty nie powtarza słowa „Krajozbiór” dla kategorii Krajozbiór (#216).
- Panel kuratora: bez martwego przycisku „Ogłoś”, z jasną etykietą oznaczenia miejsca i poprawnymi tekstami błędów (#204); prawdziwe komunikaty dla kuratora i zapisana kolekcja po rejestracji ze strony kolekcji (#196).
- Edytor kuratora i komunikat o zamknięciu miejsca odrzucają niewidoczne znaki (#187).
- Spójne słowa i czytelniejsze ekrany przy miejscu tymczasowo zamkniętym oraz jeden odczyt stanu dla czytnika ekranu (#179, #180).

### Bezpieczeństwo

- Zapisy wymagają zaakceptowanego regulaminu także po stronie serwera (#188).
- Akcja serwera wywołana z obcej strony dostaje ciche 403 zamiast błędu 500 w dzienniku (#189).
- Zmiana roli kończy sesje, a aplikacja sprawdza rolę połączenia z bazą; dodano testy widoków i funkcji bazy (#186).
- E-mail do administratora przy każdym zalogowaniu na jego konto (#185).
- Nocne sprzątanie usuwa wygasłe sesje i stare liczniki logowania, zgodnie z polityką prywatności (#183).
- Usunięte podatności w zależnościach deweloperskich; `npm audit` pokazuje 0 (#194).
- Aktualizacje Next.js z poprawkami bezpieczeństwa w wersjach 16.5.2 i 16.5.3 (#229).

### Dokumentacja

- Dokumentacja dla oceniających po wydaniu: stan z 29 listopada, sprawdzenie w pięć minut, mapa wymogów konkursu (#159) oraz opis początku projektu z dowodami wymogów (#162).
- Pełny zapis przeglądu specyfikacji kolejnego epiku i zadania dla oceniających (#172); aktualne zasady stanowisk i testów dla agentów (#166).
- Wersja 1.1.0 w `package.json`.

## [1.0.0] — 2026-11-29

### Dodano

- Dokumenty prawne w wersji 1.1, strona umowy powierzenia i włączone zgłoszenia problemów z miejscami (#151).
- Wydanie konkursowe: nowy Start, karta powitalna i głos aplikacji (#157), a po nim poprawki Startu, wizyty na miejscu i logowania (#158).
- Publikacja kolekcji z pliku na serwerze po podglądzie i potwierdzeniu (#152) oraz druga warstwa kolekcji: krainy i kolekcje tematyczne powiązane na stronach kolekcji (#153).
- Kolejka zgłoszeń problemów z miejscami w panelu kuratora (#144), formularz zgłoszenia i „Moje zgłoszenia” dla odkrywcy (#149).
- Kolekcje obejmujące kilka województw (krainy): filtr, wyszukiwanie, karty i import (#145).
- Ekran Start z miejscem dnia, nowymi kolekcjami, aktualnościami i tym, co zostało do odwiedzenia (#148); po zalogowaniu także kolejny cel z przyciskiem „Jestem na miejscu” i kolekcje w okolicy (#157, #158).
- Karta powitalna: po pierwszej akceptacji regulaminu odkrywca odsłania ją raz, a potem znajduje w Profilu, w „Skrytce” (#157).
- Logo, ikona w karcie przeglądarki i ikona na ekran główny telefonu; menu boczne zwinięte do ikon; link „Kolekcje” dla gościa (#157).
- Jeden punkt wejścia dla oceniających z mapą wymogów konkursu (#146) oraz adresy kontaktowe i plik `security.txt` (#143).
- Organizacje kuratorskie oraz polecenie, które nadaje uprawnienia kuratora (#10).
- Katalog kolekcji i miejsc prowadzony przez kuratora, z publikacją (#11) i panelem z edytorem kolekcji i miejsc (#13).
- Adres kolekcji powstaje z jej aktualnego tytułu przy pierwszej publikacji (#29).
- Publiczne strony kolekcji i miejsca, dostępne także dla gościa bez konta (#14).
- Album odkrywcy: zapisane kolekcje, lista „Chcę zobaczyć” i wizyty (#15, #16, #18).
- Ekran „Moje kolekcje” z postępem odkrywania (#16).
- Potwierdzanie wizyty na miejscu oraz test całej ścieżki konkursowej (#17).
- Wizyta z przeszłości: dodanie pojedynczej wizyty albo wielu naraz (#34).
- Przypięty przycisk wizyty na ekranie miejsca na telefonie (#32).
- Nowy wygląd „nocny album”: kolory, kroje pisma i przełącznik motywu (#25), nawigacja, menu kuratora i wspólne elementy (#28) oraz ekrany głównej ścieżki z testem dostępności (#31).
- Strona główna z albumem i kolekcjami do odkrycia (#38) oraz kolekcjami w okolicy (#40).
- Wyszukiwarka kolekcji i miejsc (#39).
- Kolekcja jako album: filtr, siatka miejsc i panel miejsca (#41), a do tego mapa na stronie kolekcji (#49).
- Ekran Profil z wylogowaniem (#42), profil odkrywcy z imieniem, województwem i widocznością (#50) oraz statystyki: odkryte miejsca, województwa, kolekcje i kilometry (#54).
- Usunięcie konta z ekranu ustawień (#43).
- Polecenie wgrywania kolekcji z pliku wraz z przygotowaniem bazy danych (#47, #53).
- Wysyłka kodów logowania e-mailem i sprawdzanie konfiguracji przy starcie aplikacji (#57).
- Strony prawne, stopka i akceptacja regulaminu przy rejestracji (#58).
- Obraz produkcyjny, konfiguracja serwera i trwały pokaz lokalny (#55).
- Dziennik operacji zapisywany przez osobną rolę operatora (#22).
- Wdrożenie na serwer jednym poleceniem i powrót do poprzedniej wersji (#62).
- Wgrywanie kolekcji z pliku na serwer: tryb serwera polecenia z dziennikiem operacji (#74) oraz jedno polecenie właściciela z podglądem i pytaniem „tak/nie”; kolekcje trafiają jako szkice, które właściciel publikuje sam (#77).
- Podpisy źródeł danych przy miejscach (wymóg licencji CC BY), odnośniki do Wikipedii i Wikidanych oraz publiczna strona „Źródła danych” ze stopki (#71).
- Motyw jasny lub nocny zapamiętany na koncie: po zalogowaniu na innym urządzeniu wybór jest ten sam; gość i osoba, która wchodzi pierwszy raz, widzą motyw nocny (#78).
- Oznaczenie „Nowa w okolicy” przy kolekcjach z ostatnich 30 dni w promieniu 50 km oraz filtr „Stan postępu” w „Moich kolekcjach” (#79).
- Ostrzeżenie przy miejscu prywatnym, ogrodzonym lub w ruinie: kurator ustawia „Wejście na teren”, odkrywca widzi prośbę, by nie wchodzić na teren (#85).
- Zdjęcia miejsc z Wikimedia Commons na stronie miejsca, z podpisem: autor, licencja i odnośnik do pliku źródłowego (#88).
- Przygotowanie do zdjęć miejsc, jeszcze niewidoczne dla użytkowników: miejsce na zdjęcia na serwerze (#81), biblioteka bezpiecznego zmniejszania zdjęć i usuwania z nich lokalizacji GPS i danych autora (#82) oraz dane, licencje i pobieranie zdjęć z Wikimedia Commons (#86).
- Pobieranie zdjęć z Wikimedia Commons na serwer jednym poleceniem właściciela (#89).
- Okładka kolekcji ze zdjęcia z Wikimedia Commons, z podpisem licencji także w podglądzie udostępnionego linku (#100), oraz miniatury zdjęć na kartach miejsc w kolekcji (#123).
- Aktualności redakcji: zasady treści i stanów (#93), tabela z ochroną dostępu i funkcjami operatora (#101), wgrywanie z pliku (#107) i tryb w skrypcie wdrożenia (#110), strony aktualności dla odkrywców i gości (#111), a we wpisie zdjęcie powiązanego miejsca lub kolekcji (#138).
- Własne, prywatne kolekcje odkrywców z miejscami z katalogu (#105).
- Odnośnik „Zgłoś naruszenie” w stopce i na stronie miejsca (#97) oraz „Napisz do nas” w Profilu (#95).
- Pinezka na mapie w edytorze miejsca kuratora i powrót do kolekcji z komunikatem (#109); kurator po zalogowaniu trafia do panelu kuratora (#121).
- Panel kuratora: ostrzeżenie o niezapisanych zmianach, link do strony kolekcji, liczba zapisów i wyszukiwanie adresu (#137).
- Nowy wygląd: wspólna rama strony do 1440 px (#127), strona kolekcji z okładką, postępem i kafelkami miejsc (#129), strona miejsca w dwóch kolumnach z kartami kolekcji (#130) oraz strona główna z banerem na całą szerokość (#132) i losowym zdjęciem z listy wybranych miejsc (#133).
- Pierwszy kontakt: wejścia „Zaloguj się” i „Załóż konto”, ekran Start nowej osoby i test „złotej ścieżki” (#134).
- Po wizycie od razu odświeżony postęp, podpowiedź „Co dalej” i jeden stan „Kolekcja kompletna” (#135).
- Przygotowanie kart legendarnych, jeszcze niewidoczne dla użytkowników: reguły czasu wydarzeń i niemożliwej podróży (#126) oraz karta i scena odsłonięcia w katalogu komponentów (#128).

### Zmieniono

- Wyszukiwarka rozumie odmianę polskich nazw, a lista kolekcji ma dwie grupy: krainy i kolekcje tematyczne (#157).
- Próg dokładności lokalizacji dopasowany do promienia miejsca (#157).
- Regulamin, zasady i źródła danych mówią wprost, skąd pochodzą opisy miejsc i zdjęcia (#156).
- Ujednolicone teksty aplikacji: krótsze komunikaty i podpisy zdjęć; ustawienia w dwóch kolumnach (#157).
- Start i strona miejsca podają ten sam kolejny cel, „Jestem na miejscu” działa jednym dotknięciem, logowanie hasłem zostało tylko dla zespołu pod osobnym adresem, a menu podświetla „Moje kolekcje” tylko na zapisanych kolekcjach (#158).
- Odmowa akceptacji regulaminu usuwa konto od razu, a konta bez akceptacji znikają po 7 dniach (#150).
- Wyższy dzienny limit kodów logowania na adres IP z komunikatem po jego wyczerpaniu (#141), osobne dzienne pule kodów i limit kodów na skrzynkę (#147).
- Potwierdzenie wizyty działa też w starszych przeglądarkach, a odnośniki do autorów zdjęć mają `rel="ugc nofollow"` (#142).
- Stabilny test filtra „Moich kolekcji” i wyglądu listy „Chcę zobaczyć” (#140).
- Statusy przeglądu zmian ustawiane jednym poleceniem (#66); od #139 ustawia je orkiestrator, czyli główna sesja agenta, jako aplikacja projektu, a scalenie nadal wymaga zatwierdzenia właściciela.
- Testy z bazą danych można uruchamiać na kilku stanowiskach naraz bez kolizji (#67), a pojedyncze pliki testów uruchamia się tym samym skryptem środowiska testowego (#80).
- Stabilniejsze testy, które nie zawodzą przy obciążonym komputerze ani serwerze CI: czas blokady zdalnego dostępu (#72, #87), oczekiwanie testów przeglądarkowych na konkretny stan strony (#73) oraz tytuły stron i dostęp do wizyt (#75).
- Aplikacja informuje w polityce prywatności, że przy wyświetlaniu mapy dane trafiają do serwerów OpenStreetMap (#64).
- Projekt ma właściciela dla całego repozytorium, a pliki skilli agentów AI są chronione przed niezatwierdzonymi zmianami (#56).
- Testy całych ścieżek w przeglądarce (E2E) zawsze działają z zabezpieczeniem bazy danych, a nazwy zmiennych wyglądu (tokenów) są czytelniejsze (#35).
- Testy wydajności wyszukiwarki mierzą stabilniej: po rozgrzewce i medianą zamiast wartości maksymalnej (#51).
- Reguła kodu wykrywa ręczne zabezpieczanie znaków przed zbudowaniem wyrażenia regularnego (#44).
- Automatyczna analiza kodu CodeQL sprawdza także szkice pull requestów (#45, #48).
- Automatyczne aktualizacje zależności są łączone w grupy, co zmniejsza liczbę osobnych zmian (#12).
- Wyniki testów całych ścieżek w przeglądarce (E2E) nie trafiają do repozytorium ani do formatowania (#19).
- Logowanie kodem w dwóch krokach z odnośnikiem do logowania hasłem (#104; od #158 hasło służy tylko zespołowi i ma osobny adres); nagłówek pokazuje imię i rolę, a profil nie powtarza menu (#115).
- Teksty bez form zależnych od płci, ze spójnymi nazwami i datami (#98); prostsza strona miejsca z jednym stanem wizyty (#106), strona kolekcji bez pustej karty (#108), filtr „Moich kolekcji” jednym kliknięciem (#112) i jedna sekcja kolekcji na stronie głównej (#114).
- Poprawki po przeglądach interfejsu i tekstów (#122, #125), nazwa „Do odkrycia” na mapie kolekcji (#131), krótkie podpisy zdjęć i przycisk „Pokaż najbliższe” (#136).
- Polityka prywatności potwierdza wyłączone śledzenie wiadomości e-mail (#102).
- Stabilniejsze testy (#94, #99, #113, #118, #119) i test próbny weryfikacji dwuetapowej administratora, bez zmian w aplikacji (#103).
- Aktualizacja grupy zależności (#117).

### Naprawiono

- Drobne poprawki: wyszukiwanie adresu, wizyty na miejscu i województwa na karcie (#154).
- Zapisy do albumu są bezpieczniejsze, a listy i zapisy mają limity (#27).
- Dzienniki (logi) aplikacji i bazy nie zawierają danych osobowych, a limity wielkości żądań i pamięci działają już przed otwarciem serwisu (#60).
- Zapytania aplikacji i logowania do bazy danych mają limit czasu, więc jedno zawieszone albo bardzo kosztowne zapytanie nie blokuje pozostałych użytkowników (#61).
- W dzienniku serwera po nieudanym zapytaniu zostaje tylko rodzaj błędu i kod, bez wartości wpisanych przez użytkownika; właściciel dostaje e-mail, gdy dzienna pula kodów logowania zbliża się do końca, a serwer zamyka połączenia, które zbyt długo nic nie przysyłają (#76).
- Formularze logowania, wylogowania i usuwania konta odrzucają zbyt duże żądania (odpowiedź 413), ekran usuwania konta nie kończy się błędem po wejściu w link ze specjalną wartością, a wyszukiwarka ma test na apostrofy i znaki specjalne (#83).
- Wygasłe sesje logowania są usuwane z bazy, zgodnie z polityką prywatności (#84).
- Publikacja kolekcji nie gubi niezapisanego tekstu w edytorze kuratora (#120), a zapis tuż po publikacji nie zgłasza fałszywego konfliktu (#124).

### Bezpieczeństwo

- Blokada zdalnego dostępu i kluczy dla agenta AI pracującego nad kodem (#59).
- Agent AI nie miał od #70 zgody na samodzielne ustawianie statusów przeglądu, więc ustawiał je właściciel; od #139 robi to orkiestrator skryptem `scripts/review-status.ps1`, a granicą bezpieczeństwa jest zatwierdzenie PR-a przez właściciela.
- Wynik powtórzonej próby wstrzyknięcia poleceń (prompt injection) w jawnych notatkach o bezpieczeństwie (#65).
- Współrzędne wizyty nie trafiają do logów ani do odpowiedzi z błędem; chroni to test (#36).
- Zapisy w dzienniku operacji wykonuje osobna rola o ograniczonych uprawnieniach (#22).
- Hook blokuje zapis plików z powłoki, żeby agent AI nie obchodził przeglądu zmian (#33).
- Jawne notatki o bezpieczeństwie dla oceniających opisują uprawnienia agenta i przebieg próby wstrzyknięcia poleceń (#63).
- Dziennik biblioteki logowania zapisuje tylko rodzaj błędu bazy, bez danych osobowych (#90).
- Zdjęcia z Wikimedia Commons są pobierane tylko w wersji sprawdzonej przy doborze kolekcji (#91).

### Dokumentacja

- Opis działania projektu w pliku README (#8) oraz jawna dokumentacja dla oceniających w konkursie (#26), uzupełniana po kolejnych zmianach (#30, #37).
- Zasady pracy agentów AI: edycja plików, test regresji i precyzyjne wskazywanie elementów strony w testach E2E (#24, #46).
- Opis wzorca danych prywatnych uwzględnia zapis przez rolę operatora (#23).
- Zasady pracy z botem projektu i wprowadzenie do opisu każdego pull requesta (#9).
- Dokumentacja dla oceniających: mapa wymogów konkursu, lista pozostałej pracy i opis planowanego epiku (#68).
- Szkic tego dziennika zmian (#69) i jego uzupełnienie o #59–#88 (#92).
- Cztery skille przeglądu tekstów i ekranów oraz zasada przeglądu zmian widocznych dla użytkownika (#96).
- Jedna wersja zasad przeglądów, testów i statusów dla agentów (#139).
- Założenie projektu i przygotowanie narzędzi agentów (#7).
