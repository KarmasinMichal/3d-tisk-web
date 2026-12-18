// Konfigurace Firebase projektu.
// Firebase konzole → ⚙ Nastavení projektu → Obecné → Vaše aplikace → Web (</>) → "Konfigurace".
// Vlož sem celý objekt firebaseConfig místo null. Tyto údaje nejsou tajné, chrání je pravidla Firestore.
export const firebaseConfig = null;

// E-maily (Google účty), které se smí přihlásit do administrace.
// Musí odpovídat seznamu v souboru firestore.rules.
export const ADMIN_EMAILS = ["michal.karmasin@gmail.com"];
