'use strict';

const quoteFieldIds = [
  'quoteSiret', 'quoteClient', 'quoteEmail', 'quoteAddress', 'quoteEvent', 'quoteEventDate',
  'quoteLocation', 'quoteDate', 'quoteDescription', 'quoteOther', 'quoteOtherDetails',
  'quoteTaxNote', 'quoteIban', 'invoiceNumber', 'invoiceClientType', 'invoiceDate',
  'invoiceDue', 'invoicePaid', 'invoiceOrder', 'invoiceIssuerAddress'
];
const quoteIbanKey = 'tarification-quote-iban-v1';
let siretLookup = null;

function readQuoteFields() {
  return Object.fromEntries(quoteFieldIds.map(id => [id, byId(id)?.value.trim() ?? '']));
}

function loadQuoteFields(data) {
  if (byId('quoteSiret')) clearSiretLookup();
  for (const id of quoteFieldIds) {
    const input = byId(id);
    if (input) input.value = data?.[id] || '';
  }
  if (!byId('quoteDate').value) byId('quoteDate').value = localDate();
  if (data?.quoteIban == null) {
    try { byId('quoteIban').value = localStorage.getItem(quoteIbanKey) || ''; } catch {}
  }
  if (byId('invoicePanel')) {
    byId('invoiceClientType').value = data?.invoiceClientType || 'individual';
    byId('invoiceStatus').textContent = '';
    showInvoicePanel(Boolean(data?.invoiceNumber));
  }
  refreshQuoteOtherField();
  byId('quoteStatus').textContent = '';
}

function clearSiretLookup() {
  siretLookup?.abort();
  siretLookup = null;
  byId('quoteSiretLookup').disabled = false;
  byId('quoteSiretStatus').textContent = '';
}

async function lookupQuoteClient() {
  const siret = byId('quoteSiret').value.replace(/\s/g, '');
  const status = byId('quoteSiretStatus');
  const button = byId('quoteSiretLookup');
  if (button.disabled) return;
  if (!/^\d{14}$/.test(siret)) {
    status.textContent = 'Saisis un SIRET à 14 chiffres.';
    return;
  }

  const client = byId('quoteClient');
  const address = byId('quoteAddress');
  const originalClient = client.value;
  const originalAddress = address.value;
  const request = new AbortController();
  siretLookup = request;
  button.disabled = true;
  status.textContent = 'Recherche en cours…';
  const timeout = setTimeout(() => request.abort(), 8000);
  const params = new URLSearchParams({q: siret, minimal: 'true', include: 'matching_etablissements,siege'});

  try {
    const response = await fetch('https://recherche-entreprises.api.gouv.fr/search?' + params, {signal: request.signal});
    if (!response.ok) throw new Error('Recherche indisponible');
    const {results} = await response.json();
    if (siretLookup !== request) return;
    for (const company of results ?? []) {
      const establishment = company.matching_etablissements?.find(item => item.siret === siret)
        ?? (company.siege?.siret === siret ? company.siege : null);
      if (!establishment) continue;
      if (client.value === originalClient) client.value = company.nom_complet || company.nom_raison_sociale || originalClient;
      if (address.value === originalAddress) address.value = establishment.adresse || originalAddress;
      status.textContent = establishment.adresse
        ? 'Établissement trouvé. Vérifie les coordonnées de facturation.'
        : 'Établissement trouvé. L’adresse reste à renseigner.';
      return;
    }
    status.textContent = 'Aucun établissement trouvé. Tu peux saisir les coordonnées à la main.';
  } catch {
    if (siretLookup === request) status.textContent = 'Recherche indisponible. Tu peux saisir les coordonnées à la main.';
  } finally {
    clearTimeout(timeout);
    if (siretLookup === request) {
      siretLookup = null;
      button.disabled = false;
    }
  }
}

function refreshQuoteOtherField() {
  byId('quoteOtherField').hidden = numberValue('cost7') === 0;
}

function quoteReference(client) {
  const name = client.trim().replace(/\s+/g, ' ').toLocaleUpperCase('fr-FR');
  return 'CDSx' + name;
}

function localDate(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function frenchQuoteDate(value) {
  return value.split('-').reverse().join('/');
}

function quoteAmounts(data) {
  const cents = amount => Math.round(amount * 100);
  const service = cents(data.formula === 'Autre' ? data.customRate : rates[data.formula] || 0);
  const travel = [
    {label: 'Essence + péages A/R en partant de Paris', cents: cents(data.cost4)},
    {label: 'Location d’un van', cents: cents(data.cost5)},
    {label: 'Trains pour les non parisiens', cents: cents(data.cost6)}
  ].filter(line => line.cents !== 0);
  const transport = travel.reduce((total, line) => total + line.cents, 0);
  const other = cents(data.cost7);
  const total = service + transport + other;
  return {service, travel, transport, other, total, deposit: Math.round(total * 3 / 10000) * 1000};
}

async function createQuotePdf(fields, data, iban, logoBytes, titleFontBytes, invoice = null) {
  const {PDFDocument, StandardFonts, rgb} = PDFLib;
  const pdf = await PDFDocument.create();
  const quoteId = quoteReference(fields.quoteClient);
  const reference = invoice ? invoice.number : quoteId;
  const title = invoice ? (fields.quoteTaxNote ? 'Facture' : 'Projet de facture') : 'Devis';
  pdf.setTitle(title + ' ' + reference);
  pdf.setAuthor('Les Corsaires du Swing');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.registerFontkit(window.fontkit);
  const bold = await pdf.embedFont(titleFontBytes, {subset: true});
  const supported = new Map([regular, bold].map(font => [font, new Set(font.getCharacterSet())]));
  const logo = await pdf.embedPng(logoBytes);
  const black = rgb(.07, .19, .25);
  const muted = rgb(.25, .36, .41);
  const blue = rgb(.88, .95, .98);
  const accent = rgb(0, .35, .47);
  const gold = rgb(.96, .74, .24);
  const border = rgb(.78, .85, .88);
  const white = rgb(1, 1, 1);
  const width = 595.28;
  const height = 841.89;
  const margin = 42;
  const right = width - margin;
  const currency = cents => euro(cents / 100);
  const amounts = quoteAmounts(data);
  let page = pdf.addPage([width, height]);
  let y = 0;

  function displayText(value, font) {
    return Array.from(value.normalize('NFC').replace(/[^\S\n]+/g, ' '), character =>
      character === '\n' || supported.get(font).has(character.codePointAt(0)) ? character : '?'
    ).join('');
  }

  function wrap(value, maxWidth, size = 10, font = regular) {
    const lines = [];
    let line = '';
    for (const word of displayText(value, font).trim().split(/\s+/)) {
      const combined = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(combined, size) <= maxWidth) {
        line = combined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (line && font.widthOfTextAtSize(line + character, size) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    return [...lines, line];
  }

  function text(value, x, top, {font = regular, size = 10, color = black, align = 'left'} = {}) {
    const line = displayText(value, font);
    const offset = align === 'right' ? font.widthOfTextAtSize(line, size) : 0;
    page.drawText(line, {x: x - offset, y: height - top - size, size, font, color});
  }

  function box(x, top, boxWidth, boxHeight, color) {
    page.drawRectangle({x, y: height - top - boxHeight, width: boxWidth, height: boxHeight,
      color});
  }

  function rule(x, top, end, color = border, thickness = .7) {
    page.drawLine({start: {x, y: height - top}, end: {x: end, y: height - top}, thickness, color});
  }

  function ensureRoom(space) {
    if (y + space <= height - 45) return;
    page = pdf.addPage([width, height]);
    text(title + ' ' + reference, margin, 25, {font: bold});
    y = 51;
  }

  function feeRow(label, details, cents) {
    const column = right - 126;
    const textWidth = column - margin - 24;
    const labels = wrap(label, textWidth, 10, bold);
    const blocks = [labels, ...details.map(detail => wrap(detail, textWidth))];
    const padding = 12;
    const lineHeight = 14;
    const blockGap = 4;
    const textHeight = blocks.reduce((total, lines) => total + lines.length * lineHeight, 0);
    const rowHeight = padding * 2 + textHeight + (blocks.length - 1) * blockGap;
    ensureRoom(rowHeight);

    let lineTop = y + padding;
    blocks.forEach((lines, index) => {
      const style = index === 0 ? {font: bold, size: 11} : {color: muted};
      for (const line of lines) {
        text(line, margin + padding, lineTop, style);
        lineTop += lineHeight;
      }
      lineTop += blockGap;
    });
    text(currency(cents), right, y + padding, {font: bold, size: 12, align: 'right'});
    y += rowHeight;
    rule(margin, y, right);
  }

  const bannerHeight = 178;
  box(0, 0, width, bannerHeight, blue);
  const logoWidth = 157;
  const logoHeight = logo.height * logoWidth / logo.width;
  page.drawImage(logo, {x: margin, y: height - (bannerHeight + logoHeight) / 2, width: logoWidth, height: logoHeight});
  const referenceLines = wrap(reference, 305, 10, bold);
  referenceLines.forEach((line, index) =>
    text(line, right, 32 + index * 13, {font: bold, size: 10, color: accent, align: 'right'}));
  const titleY = Math.max(54, 38 + referenceLines.length * 13);
  text(title, right, titleY, {font: bold, size: title === 'Projet de facture' ? 31 : 45, align: 'right'});
  rule(right - 135, 117, right, gold, 3);
  const issueDate = frenchQuoteDate(invoice ? invoice.date : fields.quoteDate);
  text(issueDate, right, 133, {size: 12, align: 'right'});

  text('LES CORSAIRES DU SWING', margin, 202, {font: bold, size: 10, color: accent});
  text('CLIENT', right, 202, {font: bold, size: 10, color: accent, align: 'right'});
  let senderY = 219;
  const sender = ['Contact : Jean Lorilleux', 'Tél : 07 82 65 83 26',
    fields.invoiceIssuerAddress || '75015 PARIS', 'SIRET : 10428638000019'];
  for (const value of sender) {
    for (const line of wrap(value, 220)) {
      text(line, margin, senderY);
      senderY += 14;
    }
  }

  let clientY = 219;
  const client = [fields.quoteClient, fields.quoteAddress, fields.quoteEmail];
  if (invoice && fields.quoteSiret) client.push('SIRET : ' + fields.quoteSiret);
  for (const [index, value] of client.entries()) {
    if (!value) continue;
    const font = index === 0 ? bold : regular;
    for (const line of wrap(value.replace(/\s*\n\s*/g, ', '), 245, 10, font)) {
      text(line, right, clientY, {font, align: 'right'});
      clientY += 14;
    }
  }
  y = Math.max(senderY, clientY) + 14;
  text('DESCRIPTION', margin, y, {font: bold, color: accent});
  text('PRIX HT', right, y, {font: bold, color: accent, align: 'right'});
  y += 18;
  rule(margin, y, right);
  const event = 'Animation musicale pour ' + fields.quoteEvent + ', le ' + frenchQuoteDate(fields.quoteEventDate);
  const serviceDetails = [
    fields.quoteLocation && ('Lieu : ' + fields.quoteLocation),
    data.formula !== 'Autre' && ('Formule : ' + data.formula),
    fields.quoteDescription
  ].filter(Boolean);
  feeRow(event, serviceDetails, amounts.service);
  if (amounts.travel.length) {
    feeRow('Transport', amounts.travel.map(line => '- ' + line.label + ' : ' + currency(line.cents)), amounts.transport);
  }
  if (amounts.other) feeRow(fields.quoteOther || 'Autres frais', [fields.quoteOtherDetails].filter(Boolean), amounts.other);

  y += 17;
  const conditions = invoice ? [
    'Devis de référence : ' + quoteId + (fields.invoiceOrder ? ' · Bon de commande : ' + fields.invoiceOrder : ''),
    'Règlement par virement au plus tard le ' + frenchQuoteDate(invoice.due) + '.',
    ...(invoice.clientType === 'business' ? [
      'Escompte pour paiement anticipé : néant. Pénalités de retard : taux de refinancement de la BCE majoré de 10 points. Indemnité forfaitaire pour frais de recouvrement : 40 €.'
    ] : [])
  ] : [
    'L’envoi de ce devis ne vaut pas engagement de la part des Corsaires du Swing. Seule la confirmation écrite de la disponibilité du groupe après acceptation du devis vaut engagement.',
    'L’acompte de 30 % du total, arrondi à la dizaine d’euros la plus proche, est à régler par virement dans le mois suivant l’acceptation du devis pour bloquer la date.',
    'Le solde est à régler la semaine suivant l’événement. La restauration des musiciens est à la charge de l’organisation.'
  ];
  ensureRoom(27);
  text(invoice ? 'RÈGLEMENT' : 'CONDITIONS', margin, y, {font: bold, color: accent});
  y += 17;
  for (const paragraph of conditions) {
    const lines = wrap(paragraph, right - margin, 9.5);
    ensureRoom(lines.length * 12 + 5);
    for (const line of lines) {
      text(line, margin, y, {size: 9.5, color: muted});
      y += 12;
    }
    y += 5;
  }

  const taxNote = '* ' + (fields.quoteTaxNote || 'Mention de TVA à confirmer avant envoi.');
  const footnote = wrap(taxNote, right - margin, 9);
  const totalTtc = invoice && fields.quoteTaxNote;
  const totalHeight = totalTtc ? 74 : 62;
  const footerHeight = totalHeight + 10 + footnote.length * 12 + (iban ? 39 : 0);
  ensureRoom(footerHeight + 12);
  y = height - 45 - footerHeight;
  if (iban) {
    box(margin, y, right - margin, 30, blue);
    text('IBAN', margin + 12, y + 8, {font: bold, color: accent, size: 11});
    text(iban, margin + 64, y + 8, {font: bold, size: 11});
    y += 39;
  }
  box(margin, y, right - margin, totalHeight, black);
  text(invoice ? 'ACOMPTE DÉJÀ VERSÉ' : 'ACOMPTE · 30 % ARRONDI', margin + 14, y + 9,
    {font: bold, size: 9, color: white});
  text(currency(invoice ? invoice.paid : amounts.deposit), margin + 14, y + 25,
    {font: bold, size: 19, color: white});
  text('TOTAL HT*', right - 14, y + 9, {font: bold, size: 9, color: white, align: 'right'});
  text(currency(amounts.total), right - 14, y + 24, {font: bold, size: 23, color: white, align: 'right'});
  if (invoice) {
    text('NET À PAYER : ' + currency(amounts.total - invoice.paid), margin + 14, y + 49, {font: bold, color: white});
    if (totalTtc) text('Total TTC : ' + currency(amounts.total), right - 14, y + 49,
      {font: bold, size: 11, color: white, align: 'right'});
  }
  y += totalHeight + 10;
  for (const line of footnote) {
    text(line, margin, y, {size: 9, color: muted});
    y += 12;
  }
  return pdf.save();
}

function loadQuoteFontkit() {
  if (window.fontkit) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('vendor/fontkit.min.js', document.baseURI).href;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error('Moteur de police indisponible'));
    };
    document.head.appendChild(script);
  });
}

function showInvoicePanel(open) {
  byId('invoicePanel').hidden = !open;
  byId('invoiceToggle').setAttribute('aria-expanded', String(open));
}

function toggleInvoicePanel() {
  const open = byId('invoicePanel').hidden;
  showInvoicePanel(open);
  if (!open) return;
  const today = localDate();
  if (!byId('invoiceDate').value) byId('invoiceDate').value = today;
  if (!byId('invoiceDue').value) {
    const eventDate = byId('quoteEventDate').value;
    const base = new Date((eventDate > today ? eventDate : today) + 'T12:00:00');
    base.setDate(base.getDate() + 7);
    byId('invoiceDue').value = localDate(base);
  }
  byId('invoiceNumber').focus();
}

async function downloadQuote(event) {
  event.preventDefault();
  await downloadBillingDocument(false);
}

async function downloadBillingDocument(isInvoice) {
  const button = byId(isInvoice ? 'invoiceDownload' : 'quoteDownload');
  const otherButton = byId(isInvoice ? 'quoteDownload' : 'invoiceDownload');
  const status = byId(isInvoice ? 'invoiceStatus' : 'quoteStatus');
  if (button.disabled || otherButton?.disabled) return;
  const fields = readQuoteFields();
  if (!fields.quoteClient || !fields.quoteEvent || !fields.quoteEventDate || (!isInvoice && !fields.quoteDate)) {
    status.textContent = 'Renseigne le nom du client, l’événement et les dates du document.';
    return;
  }
  const data = currentBillingData();
  let invoice = null;
  if (isInvoice) {
    if (!fields.invoiceNumber || !fields.quoteAddress || !fields.invoiceIssuerAddress
        || !fields.invoiceDate || !fields.invoiceDue || fields.invoiceDue < fields.invoiceDate) {
      status.textContent = 'Renseigne le numéro, les deux adresses et une échéance au moins égale à la date d’émission.';
      return;
    }
    const paid = Math.round(numberValue('invoicePaid') * 100);
    if (paid < 0 || paid > quoteAmounts(data).total) {
      status.textContent = 'L’acompte déjà versé doit être compris entre zéro et le total.';
      return;
    }
    invoice = {number: fields.invoiceNumber, date: fields.invoiceDate, due: fields.invoiceDue,
      clientType: fields.invoiceClientType, paid};
  }
  const iban = fields.quoteIban;
  button.disabled = true;
  status.textContent = 'Préparation du PDF…';
  try {
    const assets = ['logo-devis-transparent.png', 'vendor/Nunito-Bold.ttf'].map(async path => {
      const response = await fetch(new URL(path, document.baseURI));
      if (!response.ok) throw new Error('Ressource de devis indisponible : ' + path);
      return response.arrayBuffer();
    });
    const [logoBytes, titleFontBytes] = await Promise.all([...assets, loadQuoteFontkit()]);
    const bytes = await createQuotePdf(fields, data, iban, logoBytes, titleFontBytes, invoice);
    const reference = invoice
      ? (fields.quoteTaxNote ? 'Facture-' : 'Projet-facture-') + invoice.number
      : quoteReference(fields.quoteClient);
    const filename = reference.replace(/[<>:"/\\|?*]/g, '-').replace(/[. ]+$/, '');
    const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename + '.pdf';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    try {
      if (iban) localStorage.setItem(quoteIbanKey, iban);
      else localStorage.removeItem(quoteIbanKey);
    } catch {}
    status.textContent = invoice
      ? (fields.quoteTaxNote ? 'Facture PDF générée.' : 'Projet de facture généré. Vérifie la mention de TVA avant envoi.')
      : 'Devis PDF généré.';
  } catch (error) {
    console.error(error);
    status.textContent = 'Le PDF n’a pas pu être généré. Réessaie après avoir rechargé la page.';
  } finally {
    button.disabled = false;
  }
}

function initializeQuote() {
  loadQuoteFields();
  const cost = byId('cost7');
  cost.addEventListener('input', refreshQuoteOtherField);
  cost.addEventListener('change', refreshQuoteOtherField);
  byId('quoteForm').addEventListener('submit', downloadQuote);
  byId('invoiceToggle')?.addEventListener('click', toggleInvoicePanel);
  byId('invoiceDownload')?.addEventListener('click', () => downloadBillingDocument(true));
  const siret = byId('quoteSiret');
  if (!siret) return;
  siret.addEventListener('input', clearSiretLookup);
  siret.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      lookupQuoteClient();
    }
  });
  byId('quoteSiretLookup').addEventListener('click', lookupQuoteClient);
}
