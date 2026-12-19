/**
 * E-maily zákazníkům: změna stavu objednávky, faktura v PDF, potvrzení platby, potvrzení odstoupení.
 * Běží jako Google Apps Script (webová aplikace) pod účtem, ze kterého mají e-maily odcházet.
 *
 * Bezpečnost: skript dostane jen ID záznamu a přihlašovací token admina.
 * S tímto tokenem si data sám načte z Firestore – pravidla databáze to dovolí
 * jen přihlášenému adminovi. Adresu zákazníka i stav bere z databáze, ne z požadavku.
 */

const PROJECT_ID = "d-tisk-8b489";
const SHOP_NAME = "Vrstvík";           // název dílny v podpisu e-mailu
const SHOP_WEB = "https://vrstvik.cz/";

// Údaje na fakturu
const DODAVATEL = {
  jmeno: "Ing. Michal Karmasín",
  adresa: ["Vlkov 99", "594 53 Vlkov"],
  ico: "02017784",
  rejstrik: "Fyzická osoba zapsaná v živnostenském rejstříku, MěÚ Velké Meziříčí",
  email: "objednavky@vrstvik.cz",
  telefon: "+420 777 022 657",
  ucet: "123-3680530227/0100",
  splatnostDni: 14
};

const DB = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const TEXTS = {
  nova: o =>
    `potvrzujeme, že jsme obdrželi Vaši objednávku č. ${o.cislo}.\n\n${souhrn(o)}\n\nBrzy se Vám ozveme s potvrzením a platebními údaji.`,
  prijato: o =>
    `Vaši objednávku č. ${o.cislo} jsme přijali.\n\n${souhrn(o)}\n\n` +
    (o.zaplaceno ? "Objednávka je již zaplacena, děkujeme." : platba(o)) +
    `\n\nV příloze posíláme fakturu č. ${o.faktura.cislo}. Výrobu zahájíme po připsání platby, běžně trvá 3–5 pracovních dnů.`,
  tiskne: o =>
    `Vaše objednávka č. ${o.cislo} se právě tiskne. Jakmile bude hotová, dáme Vám vědět.`,
  hotovo: o =>
    `Vaše objednávka č. ${o.cislo} je hotová. ` +
    (o.doprava === "Osobní odběr"
      ? "Je připravena k vyzvednutí, můžete si pro ni přijet.\n\nMísto vyzvednutí: " + [].concat(DODAVATEL.adresa).join(", ") + "\nAž budete na místě, zavolejte prosím na " + DODAVATEL.telefon + "."
      : "Brzy ji odešleme."),
  odeslano: o =>
    `Vaše objednávka č. ${o.cislo} byla odeslána (${o.doprava}).` +
    (o.misto ? `\nVýdejní místo: ${o.misto}` : "") +
    (o.zasilka ? `\nČíslo zásilky: ${o.zasilka}` + (sledovani(o) ? `\nSledování zásilky: ${sledovani(o)}` : "") : ""),
  zruseno: o =>
    `Vaše objednávka č. ${o.cislo} byla zrušena. Pokud jde o omyl, odpovězte prosím na tento e-mail.`
};
const SUBJECTS = {
  nova: "obdržena", prijato: "přijata – faktura", tiskne: "se tiskne", hotovo: "je hotová", odeslano: "byla odeslána", zruseno: "byla zrušena"
};

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.type === "odstoupeni") return confirmWithdrawal(req);
    if (!req.orderId || !req.idToken || !/^[A-Za-z0-9]+$/.test(req.orderId)) return out({ ok: false, error: "Chybí údaje." });

    const res = api("get", `/orders/${req.orderId}`, req.idToken);
    if (res.getResponseCode() !== 200) return out({ ok: false, error: "Nemáte oprávnění nebo objednávka neexistuje." });
    const o = parse(JSON.parse(res.getContentText()).fields);
    if (!/^\S+@\S+\.\S+$/.test(o.email)) return out({ ok: false, error: "Objednávka nemá platný e-mail." });

    // Potvrzení platby
    if (req.event === "zaplaceno") {
      if (!o.zaplaceno) return out({ ok: false, error: "Objednávka není označená jako zaplacená." });
      const att = o.faktura ? [invoicePdf(o)] : [];
      send(o, `Objednávka č. ${o.cislo} – platba přijata`,
        `potvrzujeme přijetí platby ${kc(o.celkem)} za objednávku č. ${o.cislo}. Děkujeme!\n\n` +
        `Výrobu zahajujeme a o dalším průběhu Vás budeme informovat.` +
        (att.length ? `\n\nV příloze je faktura č. ${o.faktura.cislo} označená jako uhrazená.` : ""), att);
      return out({ ok: true, to: o.email, status: "zaplaceno" });
    }

    // Nabídka ceny k odsouhlasení
    if (req.event === "nabidka") {
      if (!o.nabidka || !/^[A-Za-z0-9]{10,64}$/.test(o.nabidka.token || "")) return out({ ok: false, error: "Nabídka není vytvořena." });
      const link = SHOP_WEB + "souhlas.html?c=" + encodeURIComponent(o.cislo) + "&t=" + o.nabidka.token;
      send(o, `Nabídka ceny k objednávce č. ${o.cislo}`,
        `připravili jsme pro Vás cenovou nabídku k objednávce č. ${o.cislo}:\n\n${souhrn(o)}\n\n` +
        `Pokud s cenou souhlasíte, potvrďte to prosím na této stránce:\n${link}\n\n` +
        `Do Vašeho souhlasu objednávku nezačneme vyrábět. S dotazy se na nás můžete obrátit odpovědí na tento e-mail.`);
      return out({ ok: true, to: o.email, status: "nabidka" });
    }

    const text = TEXTS[o.status];
    if (!text) return out({ ok: false, error: "Neznámý stav." });

    // Při přijetí objednávky vystavit fakturu a poslat ji v příloze
    let att = [], faktura = null;
    if (o.status === "prijato") {
      if (!DODAVATEL.ucet && !o.zaplaceno) return out({ ok: false, error: "Ve skriptu chybí číslo účtu (DODAVATEL.ucet)." });
      o.faktura = o.faktura || assignInvoice(req.orderId, req.idToken);
      faktura = o.faktura.cislo;
      att = [invoicePdf(o)];
    }
    send(o, `Objednávka č. ${o.cislo} ${SUBJECTS[o.status]}`, text(o), att);
    return out({ ok: true, to: o.email, status: o.status, faktura });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

function send(o, subject, body, attachments) {
  GmailApp.sendEmail(
    o.email,
    `${subject} – ${SHOP_NAME}`,
    `Dobrý den${o.jmeno ? " " + o.jmeno : ""},\n\n${body}\n\nS pozdravem\n${SHOP_NAME}\n${SHOP_WEB}`,
    { name: SHOP_NAME, replyTo: DODAVATEL.email, attachments: attachments || [] }
  );
}

// Odkaz na sledování zásilky podle dopravce
function sledovani(o) {
  const c = String(o.zasilka || "").replace(/\s/g, "");
  if (!c) return "";
  if (/zásilkovna|zasilkovna|packeta/i.test(o.doprava)) return "https://tracking.packeta.com/cs/?id=" + encodeURIComponent(c);
  if (/ppl/i.test(o.doprava)) return "https://www.ppl.cz/vyhledat-zasilku?shipmentId=" + encodeURIComponent(c);
  return "";
}

function platba(o) {
  return `Platební údaje:\nČíslo účtu: ${DODAVATEL.ucet}\nČástka: ${kc(o.celkem)}\nVariabilní symbol: ${o.faktura.cislo}\nSplatnost: ${datum(o.faktura.splatnost)}`;
}

// ---------- Faktura ----------

// Přidělí další číslo faktury v řadě pro letošní rok a uloží ho k objednávce
function assignInvoice(orderId, idToken) {
  const now = new Date();
  const rok = Number(Utilities.formatDate(now, "Europe/Prague", "yyyy"));
  const q = UrlFetchApp.fetch(DB + ":runQuery", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + idToken },
    payload: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: "orders" }],
      where: { fieldFilter: { field: { fieldPath: "faktura.rok" }, op: "EQUAL", value: { integerValue: String(rok) } } }
    } })
  });
  let max = 0;
  (JSON.parse(q.getContentText()) || []).forEach(r => {
    if (r.document) { const f = val(r.document.fields.faktura); max = Math.max(max, Number(f.poradi) || 0); }
  });
  const poradi = max + 1;
  const spl = new Date(now.getTime() + DODAVATEL.splatnostDni * 864e5);
  const iso = d => Utilities.formatDate(d, "Europe/Prague", "yyyy-MM-dd");
  const f = { rok, poradi, cislo: `${rok}${String(poradi).padStart(3, "0")}`, vystaveno: iso(now), duzp: iso(now), splatnost: iso(spl) };
  const r = UrlFetchApp.fetch(`${DB}/orders/${orderId}?updateMask.fieldPaths=faktura`, {
    method: "patch", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + idToken },
    payload: JSON.stringify({ fields: { faktura: { mapValue: { fields: {
      rok: { integerValue: String(rok) }, poradi: { integerValue: String(poradi) }, cislo: { stringValue: f.cislo },
      vystaveno: { stringValue: f.vystaveno }, duzp: { stringValue: f.duzp }, splatnost: { stringValue: f.splatnost }
    } } } } })
  });
  if (r.getResponseCode() !== 200) throw new Error("Nepodařilo se uložit číslo faktury: " + r.getContentText());
  return f;
}

function invoicePdf(o) {
  const f = o.faktura, z = o;
  const rows = o.polozky.map(i => [i.nazev, i.ks + " ks", kc2(i.cena), kc2(i.cena * i.ks)]);
  const zbozi = (Number(o.celkem) || 0) - (Number(o.dopravaCena) || 0);
  if (!rows.length) rows.push(["3D tisk podle vlastního modelu", "1 ks", kc2(zbozi), kc2(zbozi)]);
  if (o.dopravaCena) rows.push(["Doprava – " + o.doprava, "1", kc2(o.dopravaCena), kc2(o.dopravaCena)]);

  let pay = "";
  if (o.zaplaceno) pay = `<div style="color:#1a8f3c;font-weight:bold;font-size:18px">Uhrazeno – neplaťte</div>`;
  else if (DODAVATEL.ucet) {
    const ib = iban(DODAVATEL.ucet);
    let qr = "";
    if (ib) {
      const spd = `SPD*1.0*ACC:${ib}*AM:${Number(o.celkem).toFixed(2)}*CC:CZK*X-VS:${f.cislo}*MSG:FAKTURA ${f.cislo}`;
      try {
        const img = UrlFetchApp.fetch("https://quickchart.io/qr?size=240&margin=1&text=" + encodeURIComponent(spd), { muteHttpExceptions: true });
        if (img.getResponseCode() === 200) qr = `<img src="data:image/png;base64,${Utilities.base64Encode(img.getBlob().getBytes())}" width="120" height="120" style="float:left;margin-right:16px">`;
      } catch (e) {}
    }
    pay = `${qr}<b>Platba převodem</b><br>Číslo účtu: ${h(DODAVATEL.ucet)}<br>${ib ? "IBAN: " + ib + "<br>" : ""}Variabilní symbol: ${f.cislo}<br>Částka: ${kc2(o.celkem)}<br>Splatnost: ${datum(f.splatnost)}${qr ? "<br><small>QR platba – naskenujte v bankovní aplikaci</small>" : ""}<div style="clear:both"></div>`;
  }

  const html = `<html><head><meta charset="utf-8"><style>
    body{font-family:Arial,sans-serif;font-size:12px;color:#141414}
    h1{font-size:26px;margin:0} .top{border-bottom:4px solid #ff5a1f;padding-bottom:10px;margin-bottom:16px}
    table{width:100%;border-collapse:collapse} th{text-align:left;font-size:11px;color:#777;border-bottom:2px solid #141414;padding:5px 3px}
    td{padding:6px 3px;border-bottom:1px solid #ddd} .r{text-align:right} .lbl{font-size:10px;color:#777;text-transform:uppercase}
    .box{background:#f5f3f0;padding:10px} .pay{border:1px solid #ddd;padding:10px;margin-top:12px}
  </style></head><body>
  <table class="top" style="border:0"><tr><td style="border:0"><h1>Faktura</h1></td><td class="r" style="border:0">Číslo dokladu<br><b style="font-size:20px">${f.cislo}</b></td></tr></table>
  <table style="margin-bottom:14px"><tr>
    <td style="border:0;vertical-align:top;width:50%"><div class="lbl">Dodavatel</div><b>${h(DODAVATEL.jmeno)}</b><br>${DODAVATEL.adresa.map(h).join("<br>")}<br>IČO: ${DODAVATEL.ico}<br>Neplátce DPH<br>${h(DODAVATEL.email)}<br>${h(DODAVATEL.telefon)}</td>
    <td style="border:0;vertical-align:top"><div class="lbl">Odběratel</div><b>${h(z.jmeno)}</b><br>${z.adresa ? h(z.adresa) + "<br>" : ""}${h(z.email)}${z.telefon ? "<br>" + h(z.telefon) : ""}</td>
  </tr></table>
  <table class="box" style="margin-bottom:14px"><tr>
    <td style="border:0"><div class="lbl">Datum vystavení</div><b>${datum(f.vystaveno)}</b></td>
    <td style="border:0"><div class="lbl">Datum uskutečnění plnění</div><b>${datum(f.duzp)}</b></td>
    <td style="border:0"><div class="lbl">Datum splatnosti</div><b>${datum(f.splatnost)}</b></td>
  </tr><tr>
    <td style="border:0"><div class="lbl">Způsob úhrady</div><b>${DODAVATEL.ucet ? "Převodem" : "Hotově"}</b></td>
    <td style="border:0"><div class="lbl">Variabilní symbol</div><b>${f.cislo}</b></td>
    <td style="border:0"><div class="lbl">Objednávka</div><b>${h(o.cislo)}</b></td>
  </tr></table>
  <table><tr><th>Položka</th><th class="r">Množství</th><th class="r">Cena za kus</th><th class="r">Celkem</th></tr>
  ${rows.map(r => `<tr><td>${h(r[0])}</td><td class="r">${r[1]}</td><td class="r">${r[2]}</td><td class="r">${r[3]}</td></tr>`).join("")}</table>
  <p class="r" style="font-size:18px;font-weight:bold">Celkem k úhradě: ${kc2(o.celkem)}</p>
  ${pay ? `<div class="pay">${pay}</div>` : ""}
  <p style="margin-top:24px;font-size:10px;color:#777">Dodavatel není plátcem DPH. ${h(DODAVATEL.rejstrik)}.</p>
  </body></html>`;
  return HtmlService.createHtmlOutput(html).getAs("application/pdf").setName(`Faktura ${f.cislo}.pdf`);
}

// České číslo účtu -> IBAN
function iban(acc) {
  const m = String(acc).replace(/\s/g, "").match(/^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/);
  if (!m) return "";
  const bban = m[3] + (m[1] || "").padStart(6, "0") + m[2].padStart(10, "0");
  const s = bban + "123500";
  let rem = 0;
  for (const ch of s) rem = (rem * 10 + Number(ch)) % 97;
  return "CZ" + String(98 - rem).padStart(2, "0") + bban;
}

// ---------- Odstoupení od smlouvy (§ 1830 OZ) ----------

function confirmWithdrawal(req) {
  if (!req.id || !req.idToken || !/^[A-Za-z0-9]+$/.test(req.id)) return out({ ok: false, error: "Chybí údaje." });
  const res = api("get", `/odstoupeni/${req.id}`, req.idToken);
  if (res.getResponseCode() !== 200) return out({ ok: false, error: "Nemáte oprávnění nebo záznam neexistuje." });
  const doc = JSON.parse(res.getContentText());
  const d = {}; for (const k in doc.fields) d[k] = val(doc.fields[k]);
  if (!/^\S+@\S+\.\S+$/.test(d.email)) return out({ ok: false, error: "Záznam nemá platný e-mail." });
  const kdy = Utilities.formatDate(new Date(doc.createTime), "Europe/Prague", "d. M. yyyy HH:mm");
  if (req.event === "vyrizeno") {
    send({ email: d.email, jmeno: d.jmeno }, `Odstoupení od smlouvy č. ${d.cisloObjednavky} vyřízeno`,
      `Vaše odstoupení od kupní smlouvy č. ${d.cisloObjednavky} jsme vyřídili.\n\n` +
      `Peníze Vám v nejbližší době pošleme zpět stejným způsobem, jakým jste platili${d.ucet ? " (na účet " + d.ucet + ")" : ""}. Nejpozději to bude do 14 dnů od odstoupení.\n\nDěkujeme za pochopení.`);
    return out({ ok: true, to: d.email });
  }
  send({ email: d.email, jmeno: d.jmeno }, `Potvrzení přijetí odstoupení od smlouvy č. ${d.cisloObjednavky}`,
    `potvrzujeme, že jsme ${kdy} přijali Vaše odstoupení od kupní smlouvy č. ${d.cisloObjednavky}.\n\n` +
    `Zboží nám prosím vraťte nebo odešlete do 14 dnů od odstoupení. Peníze Vám vrátíme do 14 dnů od odstoupení, nejdříve však poté, co nám zboží předáte nebo prokážete jeho odeslání.`);
  return out({ ok: true, to: d.email });
}

// ---------- Pomocné funkce ----------

function api(method, path, idToken) {
  return UrlFetchApp.fetch(DB + path, { method, headers: { Authorization: "Bearer " + idToken }, muteHttpExceptions: true });
}
function souhrn(o) {
  const lines = o.polozky.map(i => `- ${i.nazev} × ${i.ks} = ${kc(i.cena * i.ks)}`);
  return [...(lines.length ? lines : ["- vlastní model"]), `Doprava: ${o.doprava}` + (o.misto ? ` – ${o.misto}` : ""), `Celkem: ${kc(o.celkem)}`].join("\n");
}
function kc(n) { return Math.round(Number(n) || 0).toLocaleString("cs-CZ") + " Kč"; }
function kc2(n) { return (Number(n) || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " Kč"; }
function datum(iso) { const p = String(iso || "").split("-").map(Number); return p.length === 3 ? `${p[2]}. ${p[1]}. ${p[0]}` : ""; }
function h(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

// Převod formátu Firestore REST na obyčejné hodnoty
function val(v) {
  if (!v) return "";
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("mapValue" in v) { const r = {}; const f = v.mapValue.fields || {}; for (const k in f) r[k] = val(f[k]); return r; }
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(val);
  return "";
}
function parse(f) {
  const d = {}; for (const k in f) d[k] = val(f[k]);
  const z = d.zakaznik || {};
  return {
    cislo: d.cislo, status: d.status, jmeno: z.jmeno, email: z.email, telefon: z.telefon || "", adresa: z.adresa || "",
    polozky: d.polozky || [], doprava: (d.doprava && d.doprava.nazev) || "", dopravaCena: (d.doprava && d.doprava.cena) || 0, misto: (d.doprava && d.doprava.misto) ? `${d.doprava.misto.nazev}, ${d.doprava.misto.adresa}` : "",
    celkem: d.celkem, zasilka: d.zasilka || "", zaplaceno: d.zaplaceno === true, faktura: d.faktura || null, nabidka: d.nabidka || null
  };
}
function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
