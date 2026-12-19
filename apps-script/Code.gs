/**
 * Odesílání e-mailů zákazníkům při změně stavu objednávky.
 * Běží jako Google Apps Script (webová aplikace) pod účtem, ze kterého mají e-maily odcházet.
 *
 * Bezpečnost: skript dostane jen ID objednávky a přihlašovací token admina.
 * S tímto tokenem si objednávku sám načte z Firestore – pravidla databáze to dovolí
 * jen přihlášenému adminovi. Adresu zákazníka i stav bere z databáze, ne z požadavku.
 */

const PROJECT_ID = "d-tisk-8b489";
const SHOP_NAME = "Vrstva";           // název dílny v podpisu e-mailu
const SHOP_WEB = "https://karmasinmichal.github.io/3d-tisk-web/";

const TEXTS = {
  nova: o =>
    `potvrzujeme přijetí Vaší objednávky č. ${o.cislo}.\n\n${souhrn(o)}\n\nBrzy se Vám ozveme s termínem výroby a platebními údaji.`,
  tiskne: o =>
    `Vaše objednávka č. ${o.cislo} se právě tiskne. Jakmile bude hotová, dáme Vám vědět.`,
  hotovo: o =>
    `Vaše objednávka č. ${o.cislo} je hotová. ` +
    (o.doprava === "Osobní odběr" ? "Můžete si ji vyzvednout, domluvíme se na čase." : "Brzy ji odešleme."),
  odeslano: o =>
    `Vaše objednávka č. ${o.cislo} byla odeslána (${o.doprava}).` +
    (o.zasilka ? `\nČíslo zásilky: ${o.zasilka}` : ""),
  zruseno: o =>
    `Vaše objednávka č. ${o.cislo} byla zrušena. Pokud jde o omyl, odpovězte prosím na tento e-mail.`
};
const SUBJECTS = {
  nova: "přijata", tiskne: "se tiskne", hotovo: "je hotová", odeslano: "byla odeslána", zruseno: "byla zrušena"
};

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.type === "odstoupeni") return confirmWithdrawal(req);
    if (!req.orderId || !req.idToken || !/^[A-Za-z0-9]+$/.test(req.orderId)) return out({ ok: false, error: "Chybí údaje." });

    const res = UrlFetchApp.fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/orders/${req.orderId}`,
      { headers: { Authorization: "Bearer " + req.idToken }, muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) return out({ ok: false, error: "Nemáte oprávnění nebo objednávka neexistuje." });

    const o = parse(JSON.parse(res.getContentText()).fields);
    const text = TEXTS[o.status];
    if (!text) return out({ ok: false, error: "Neznámý stav." });
    if (!/^\S+@\S+\.\S+$/.test(o.email)) return out({ ok: false, error: "Objednávka nemá platný e-mail." });

    GmailApp.sendEmail(
      o.email,
      `Objednávka č. ${o.cislo} ${SUBJECTS[o.status]} – ${SHOP_NAME}`,
      `Dobrý den${o.jmeno ? " " + o.jmeno : ""},\n\n${text(o)}\n\nS pozdravem\n${SHOP_NAME}\n${SHOP_WEB}`,
      { name: SHOP_NAME }
    );
    return out({ ok: true, to: o.email, status: o.status });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// Potvrzení přijetí odstoupení od smlouvy (§ 1830 OZ)
function confirmWithdrawal(req) {
  if (!req.id || !req.idToken || !/^[A-Za-z0-9]+$/.test(req.id)) return out({ ok: false, error: "Chybí údaje." });
  const res = UrlFetchApp.fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/odstoupeni/${req.id}`,
    { headers: { Authorization: "Bearer " + req.idToken }, muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) return out({ ok: false, error: "Nemáte oprávnění nebo záznam neexistuje." });
  const doc = JSON.parse(res.getContentText());
  const d = {}; for (const k in doc.fields) d[k] = val(doc.fields[k]);
  if (!/^\S+@\S+\.\S+$/.test(d.email)) return out({ ok: false, error: "Záznam nemá platný e-mail." });
  const kdy = Utilities.formatDate(new Date(doc.createTime), "Europe/Prague", "d. M. yyyy HH:mm");
  GmailApp.sendEmail(
    d.email,
    `Potvrzení přijetí odstoupení od smlouvy č. ${d.cisloObjednavky} – ${SHOP_NAME}`,
    `Dobrý den${d.jmeno ? " " + d.jmeno : ""},\n\npotvrzujeme, že jsme ${kdy} přijali Vaše odstoupení od kupní smlouvy č. ${d.cisloObjednavky}.\n\n` +
    `Zboží nám prosím vraťte nebo odešlete do 14 dnů od odstoupení. Peníze Vám vrátíme do 14 dnů od odstoupení, nejdříve však poté, co nám zboží předáte nebo prokážete jeho odeslání.\n\n` +
    `S pozdravem\n${SHOP_NAME}\n${SHOP_WEB}`,
    { name: SHOP_NAME }
  );
  return out({ ok: true, to: d.email });
}

function souhrn(o) {
  const lines = o.polozky.map(i => `- ${i.nazev} × ${i.ks} = ${kc(i.cena * i.ks)}`);
  return [...(lines.length ? lines : ["- vlastní model (cenu potvrdíme)"]), `Doprava: ${o.doprava}`, `Celkem: ${kc(o.celkem)}`].join("\n");
}
function kc(n) { return Math.round(Number(n) || 0).toLocaleString("cs-CZ") + " Kč"; }

// Převod formátu Firestore REST na obyčejné hodnoty
function val(v) {
  if (!v) return "";
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("mapValue" in v) { const r = {}; const f = v.mapValue.fields || {}; for (const k in f) r[k] = val(f[k]); return r; }
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  return "";
}
function parse(f) {
  const d = {}; for (const k in f) d[k] = val(f[k]);
  const z = d.zakaznik || {};
  return {
    cislo: d.cislo, status: d.status, jmeno: z.jmeno, email: z.email,
    polozky: d.polozky || [], doprava: (d.doprava && d.doprava.nazev) || "", celkem: d.celkem, zasilka: d.zasilka || ""
  };
}
function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
