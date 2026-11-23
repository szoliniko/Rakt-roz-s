# Műszakzárás és beszállítói átvétel

2026. november 23. · Tervezési döntések, ellenőrzött tesztpéldák és kitölthető helyszíni próbalap.

## Mit lát a dolgozó?

| Helyzet | Mit tesz a dolgozó? | Mi történik a készlettel? |
| --- | --- | --- |
| A pultos zárja a műszakját | A saját pultján megnyitja a számolást. Termékenként beírja, mit talált. A nulla érvényes mennyiség, az üres mező még teendő. A számláló mutatja a hátralévő tételeket. A piszkozatból folytathatja a munkát. | A dolgozó leadása a mért értékeket rögzíti. A pultos akkor is befejezheti a munkát, ha eltérés van. |
| A raktárfelelős kap egy elszámolást | Először az eltérő sorokat látja a várt és a számolt mennyiséggel. Az összes sort is megnyithatja. Az ok ellenőrzése után indoklással választ készletjavítást vagy változtatás nélküli lezárást. | Csak a véglegesített javítás módosít készletet. Az előzmény megőrzi a döntést, a személyt és az időpontot. |
| Beszállító érkezik | A raktárfelelős a helyszínen összeveti az árut a szállítólevéllel. A terméket és az egységet kézzel is megadhatja vagy javíthatja. Soronként külön szerepel a papíron lévő mennyiség, a tényleges átvétel és a célhely. | A jóváhagyás a ténylegesen átvett mennyiséget teszi az egyes helyek készletére. A részleges és a teljesen hiányzó tétel visszakereshető. |
| Új palacktípust használnak | A raktárfelelős az italhoz és palacktípushoz rögzíti az üres és teli tömeget, a névleges térfogatot és az ismert részadag próbáját. A mérési eltérést összeveti az előre meghatározott tűréssel. | Az elfogadott referencia később használható számláláskor. A kalibráció önmagában nem mozgat készletet. |

A közös kezdőlapon a dolgozó a saját helyét, feladatát és következő műveletét keresi. A fő műveletnek egyértelmű felirata és ujjal könnyen elérhető gombja legyen. A részletek az adott ügyből nyíljanak meg. A használati próba telefonon 390 pixel széles nézettel, a munkahelyi tableten és billentyűzettel is végigjárja ugyanazokat a lépéseket. A billentyűzetes próba a fókusz láthatóságát, a sorok sorrendjét, a hibás mező megtalálását és a jóváhagyást is vizsgálja.

## Mit igazolt a helyi teszt?

- **Képernyők és billentyűzet.** Nyolc állapotot 390, 768 és 1440 pixel szélességen nyitottunk meg. Mind a 24 esetben elfért a teljes felület vízszintes túlcsordulás nélkül. A csoportváltás, a tétellista és a raktárfelelősi döntés billentyűzettel is elérhető volt. A két szerepet érintő 14 alkalmazási böngészőpróba sikerült.
- **Készletkeresés.** A közös és az önálló változatban mind az 596 termék végiglapozható. A lista egyszerre 20 terméket mutat. A név és a kód együtt kereshető, üres találatnál a felület visszajelzést ad.

- **Pultzárás.** Két külön dolgozó és külön böngésző-munkamenet próbájában a nulla darab és a 3,125 liter visszatöltődött a piszkozatból. Hat tételből négy maradt hátra. A kereséssel elrejtett, hiányzó adatot a felület megmutatta. Két eltérő sor esetén az összes hat sor is megnyitható volt. A raktárfelelős előnézete után csak a véglegesítés változtatta a közös tesztkészletet.
- **Palackmérés.** Kitalált próbaadatokkal 250 g üres és 890 g teli tömeghez 800 ml térfogat tartozott. A 494 g-os részpalackra 305 ml adódott. Az ismert 300 ml-től mért 5 ml eltérés 4 ml-es tűrésnél elutasítást, 5 ml-nél elfogadást eredményezett. Két bontatlan palack és ez a részpalack együtt 1,905 litert adott. A munkahelyi tűrés értékét külön kell megállapítani.
- **Szállítólevél.** Külön helyi adatbázisban egy raktárfelelős szövegből előkészített két sort. A 6 darabos tételből 5 került a Fő raktárba, a 4 darabos tételből 0 a Konyhába. Mindkét hiány látható maradt az előzményekben. Azonos beszállító és bizonylatszám ismételt feldolgozását az alkalmazás megakadályozta. Egy további kézi bizonylat, azonos parancs újraküldése és korábbi verzióban rögzített papír azonosítása is szerepelt a próbákban.

**Magyar képfelismerés.** A szerveres felület a képet a dolgozó böngészőjében olvassa ki magyar Tesseract OCR-rel. A próbakép „521  6 db” sora a katalógus 521-es Pepsi tételére és 6 darabra adott javaslatot. A dolgozó 5 darab tényleges átvételét erősítette meg, ennyi került készletre. A próba során külső szolgáltatáshoz nulla kérés ment. A másolt táblázat, a kijelölhető dokumentumszöveg és a kézi bevitel is használható. Kétértelmű névnél vagy ismeretlen egységnél a dolgozó választ. A helyszíni szállítólevelek olvashatóságát és a javítási igényt a következő próbán kell rögzíteni. [Beviteli példák](../demo/README.md)

A próbák megismételhetők a [képfelismerés böngészőtesztjével](../tests/check_receipt_ocr.mjs), a [szállítólevél tesztjével](../tests/supplier-receipt.test.mjs), a [palackmérés tesztjével](../tests/bottle-calibration.test.mjs) és a [két dolgozós böngészőpróbával](../tests/check_foundations_app.py).

## Kitölthető helyszíni próbalap

| Próba | Feljegyzendő adatok | Eredmény és észrevétel |
| --- | --- | --- |
| Műszakzárás egy pultossal és egy raktárfelelőssel | Hely, időpont, eszköz. Melyik volt a következő gomb? Megtalálták a hátralévő sort, az eltérést és a javítás indokát? | ____________________ |
| Valódi szállítólevél fotója és feltöltött képe | Beszállító vagy belső mintajel, sorok száma, helyesen felismert kódok és egységek, kézzel javított sorok. Egy részleges és egy hiányzó tételnél várt és tényleges készletváltozás célhelyenként. | ____________________ |
| Új palackreferencia | Ital, palacktípus, mérleg azonosítója és felbontása, üres ___ g, teli ___ g, térfogat ___ ml. Ismert részadag ___ ml, mért tömeg ___ g, számolt ___ ml, eltérés ___ ml, előre választott tűrés ___ ml. | ____________________ |
| Érintés és billentyűzet | Telefon és tablet szélessége, levágott mező vagy takart gomb, fókusz helye hibás mennyiségnél, előnézet után elérhető javítás és jóváhagyás. | ____________________ |
| r_keeper és StoreHouse | Egyeztetett teszteset, kiinduló készlet és időpont. A késő kasszaadat és függő átadás azonosítása, a jóváhagyott művelet visszaolvasása, egyszeri könyvelés igazolása. | ____________________ |

Az üzemi elfogadáshoz még szükséges a személyes dolgozói próba, a valódi palack és mérleg ellenőrzése, a szokásos szállítólevelek próbája és a helyszíni rendszerkapcsolat igazolása. A csapolt italhoz külön mérési módszert kell egyeztetni. [Követelményjegyzék](kovetelmenyjegyzek.md)
