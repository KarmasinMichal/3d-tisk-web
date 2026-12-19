// Konfigurace Firebase projektu.
// Firebase konzole → ⚙ Nastavení projektu → Obecné → Vaše aplikace → Web (</>) → "Konfigurace".
// Vlož sem celý objekt firebaseConfig místo null. Tyto údaje nejsou tajné, chrání je pravidla Firestore.
export const firebaseConfig = {
  apiKey: "AIzaSyCygn7uZUeezSZuihhDYbqeNYbc9mBS6sY",
  authDomain: "d-tisk-8b489.firebaseapp.com",
  projectId: "d-tisk-8b489",
  storageBucket: "d-tisk-8b489.firebasestorage.app",
  messagingSenderId: "699628736287",
  appId: "1:699628736287:web:9bff691c30f0b877b1ea2a"
};

// E-maily (Google účty), které se smí přihlásit do administrace.
// Musí odpovídat seznamu v souboru firestore.rules.
export const ADMIN_EMAILS = ["michal.karmasin@gmail.com"];

// Adresa Google Apps Scriptu pro e-maily zákazníkům (Nasazení → Webová aplikace → URL).
// Prázdné = e-maily se automaticky neposílají.
export const NOTIFY_URL = "https://script.google.com/macros/s/AKfycbzAr1i4Gw2lhcKYTH109aBvluO6TH96g8qWZASiP6yz1HpLNehV_6MHcUWVgiqYjNlb/exec";

// Údaje pro faktury
export const INVOICE = {
  dodavatel: "Ing. Michal Karmasín",
  adresa: ["Vlkov 99", "594 53 Vlkov"],
  ico: "02017784",
  rejstrik: "Fyzická osoba zapsaná v živnostenském rejstříku, MěÚ Velké Meziříčí",
  email: "michalek.lucinka.charlie@gmail.com",
  telefon: "+420 777 022 657",
  ucet: "",            // číslo účtu, např. "123456789/0800" (prázdné = bez QR platby)
  splatnostDni: 14
};
