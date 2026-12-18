# 3D tisk na zakázku

Web pro 3D tisk s katalogem produktů, košíkem a objednávkovým formulářem.
Objednávky se ukládají do Firebase (Firestore) a spravují se v administraci `admin.html`.
Zároveň přijde upozornění e-mailem přes FormSubmit.

## Soubory
- `index.html` – web pro zákazníky (blok `SHOP` = údaje o dílně, seznam `PRODUCTS` = produkty)
- `admin.html` – administrace objednávek (přihlášení přes Google)
- `firebase-config.js` – konfigurace Firebase a seznam e-mailů adminů
- `firestore.rules` – bezpečnostní pravidla databáze (vložit do Firebase konzole)

## Nastavení Firebase (jednou)
1. console.firebase.google.com → **Přidat projekt** (Google Analytics není potřeba).
2. **Build → Firestore Database → Vytvořit databázi** → umístění `eur3 (europe-west)` → produkční režim.
3. Firestore → **Pravidla** → vložit obsah `firestore.rules` → Publikovat.
4. **Build → Authentication → Začínáme → Google** → Povolit → Uložit.
5. Authentication → **Settings → Authorized domains** → přidat `karmasinmichal.github.io` (a případně vlastní doménu).
6. ⚙ **Nastavení projektu → Vaše aplikace → Web (</>)** → zaregistrovat → zkopírovat `firebaseConfig` do `firebase-config.js`.

## Přidání dalšího admina
Přidej e-mail do `ADMIN_EMAILS` ve `firebase-config.js` **i** do seznamu v `firestore.rules` (a pravidla znovu publikuj).

## E-maily zákazníkům při změně stavu (Google Apps Script)
1. Přihlas se na script.google.com účtem, ze kterého mají e-maily odcházet → **Nový projekt**.
2. Smaž obsah `Kód.gs` a vlož obsah `apps-script/Code.gs`. Ulož.
3. **Nasadit → Nové nasazení → typ: Webová aplikace**, Spustit jako: **Já**, Kdo má přístup: **Kdokoli** → Nasadit → povolit oprávnění.
4. Zkopíruj URL webové aplikace do `NOTIFY_URL` ve `firebase-config.js`.
