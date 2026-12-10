'use strict';

const quoteFieldIds = [
  'quoteSiret', 'quoteClient', 'quoteEmail', 'quoteAddress', 'quoteEvent', 'quoteEventDate',
  'quoteLocation', 'quoteNumber', 'quoteDate', 'quoteDescription', 'quoteOther', 'quoteOtherDetails',
  'quoteTaxNote', 'quoteIban', 'invoiceNumber', 'invoiceClientType', 'invoiceDate',
  'invoiceDue', 'invoicePaid', 'invoiceOrder', 'invoiceIssuerAddress'
];
const otherExpenseInputs = [
  ['cost7Title', 'quoteOther'],
  ['cost7Details', 'quoteOtherDetails']
];
const quoteIbanKey = 'tarification-quote-iban-v1';
function quoteIbanStorageKey() {
  return typeof billingStorageKey === 'function' ? billingStorageKey(quoteIbanKey) : quoteIbanKey;
}
const defaultTaxNote = 'TVA non applicable, article 293 B du CGI';
let siretLookup = null;

function readQuoteFields() {
  const fields = Object.fromEntries(quoteFieldIds.map(id => [id, byId(id)?.value.trim() ?? '']));
  fields.quoteNumber = quoteReference(fields.quoteClient, fields.quoteNumber);
  const invoiceNumber = invoiceReference(fields.invoiceNumber);
  fields.invoiceNumber = invoiceNumber === 'F-CDSx' ? '' : invoiceNumber;
  return fields;
}

function loadQuoteFields(data) {
  if (byId('quoteSiret')) clearSiretLookup();
  for (const id of quoteFieldIds) {
    const input = byId(id);
    if (input) input.value = data?.[id] || '';
  }
  for (const [calculationId, quoteId] of otherExpenseInputs) {
    byId(calculationId).value = byId(quoteId).value;
  }
  const quoteNumber = byId('quoteNumber');
  if (quoteNumber) {
    const client = byId('quoteClient').value;
    quoteNumber.dataset.suggestion = quoteReference(client);
    quoteNumber.value = quoteReference(client, data?.quoteNumber);
  }
  const invoiceNumber = byId('invoiceNumber');
  if (invoiceNumber) {
    invoiceNumber.value = invoiceReference(data?.invoiceNumber);
    invoiceNumber.dataset.suggestion = '';
  }
  if (!byId('quoteDate').value) byId('quoteDate').value = localDate();
  const taxNote = byId('quoteTaxNote');
  if (taxNote && !taxNote.value) taxNote.value = defaultTaxNote;
  if (data?.quoteIban == null) {
    try { byId('quoteIban').value = localStorage.getItem(quoteIbanStorageKey()) || ''; } catch {}
  }
  if (byId('invoicePanel')) {
    byId('invoiceClientType').value = data?.invoiceClientType || 'individual';
    byId('invoiceStatus').textContent = '';
    showInvoicePanel(byId('invoiceNumber').value !== 'F-CDSx');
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
      if (client.value === originalClient) {
        client.value = company.nom_complet || company.nom_raison_sociale || originalClient;
        updateQuoteNumberSuggestion();
      }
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

function compactReference(value = '') {
  return value.replace(/\s+/g, '');
}

function quoteReference(client, value) {
  const suffix = compactReference(value).replace(/^(?:D-CDSx|CDSx)/i, '');
  return 'D-CDSx' + (suffix || compactReference(client)).toLocaleUpperCase('fr-FR');
}

function invoiceReference(value) {
  const suffix = compactReference(value).replace(/^(?:F-?CDSx|F-|F(?=\d|$)|CDSx)/i, '');
  return 'F-CDSx' + suffix.toLocaleUpperCase('fr-FR');
}

function updateInvoiceNumberSuggestion() {
  const input = byId('invoiceNumber');
  if (!input || byId('invoicePanel').hidden) return;
  const quoteNumber = quoteReference(byId('quoteClient').value, byId('quoteNumber')?.value);
  const next = invoiceReference(quoteNumber.replace(/^D-/, 'F-'));
  const current = invoiceReference(input.value);
  if (current === 'F-CDSx' || current === input.dataset.suggestion) input.value = next;
  input.dataset.suggestion = next;
}

function updateQuoteNumberSuggestion() {
  const input = byId('quoteNumber');
  if (!input) return;
  const next = quoteReference(byId('quoteClient').value);
  const current = compactReference(input.value);
  if (!current || current === 'D-CDSx' || current === input.dataset.suggestion) input.value = next;
  input.dataset.suggestion = next;
  updateInvoiceNumberSuggestion();
}

function localDate(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function frenchQuoteDate(value) {
  return value.split('-').reverse().join('/');
}

async function createQuotePdf(fields, data, iban, logoBytes, regularFontBytes, boldFontBytes, invoice = null) {
  const {PDFDocument, rgb} = PDFLib;
  const pdf = await PDFDocument.create();
  const quoteId = quoteReference(fields.quoteClient, fields.quoteNumber);
  const reference = invoice ? invoice.number : quoteId;
  const title = invoice ? (fields.quoteTaxNote ? 'Facture' : 'Projet de facture') : 'Devis';
  pdf.setTitle(title + ' ' + reference);
  pdf.setAuthor('Les Corsaires du Swing');
  pdf.registerFontkit(window.fontkit);
  const regular = await pdf.embedFont(regularFontBytes, {subset: true});
  const bold = await pdf.embedFont(boldFontBytes, {subset: true});
  const supported = new Map([regular, bold].map(font => [font, new Set(font.getCharacterSet())]));
  const logo = await pdf.embedPng(logoBytes);
  const navy = rgb(18/255, 49/255, 63/255);
  const muted = rgb(63/255, 92/255, 104/255);
  const blue = rgb(224/255, 243/255, 250/255);
  const accent = rgb(0, 90/255, 121/255);
  const gold = rgb(245/255, 188/255, 62/255);
  const border = rgb(200/255, 218/255, 224/255);
  const white = rgb(1, 1, 1);
  const width = 595.28;
  const height = 841.89;
  const margin = 45;
  const right = 550;
  const currency = cents => euro(cents / 100);
  const compactCurrency = new Intl.NumberFormat('fr-FR', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 2
  });
  const dateLabel = date => new Intl.DateTimeFormat('fr-FR', {dateStyle: 'long', timeZone: 'UTC'})
    .format(new Date(date + 'T12:00:00Z'));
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

  function text(value, x, top, {font = regular, size = 10, color = navy, align = 'left'} = {}) {
    const line = displayText(value, font);
    const offset = align === 'right' ? font.widthOfTextAtSize(line, size) : 0;
    page.drawText(line, {x: x - offset, y: height - top, size, font, color});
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

  function label(x, y, value, color = accent, align = 'left') {
    text(value, x, y, {font: bold, size: 8.5, color, align});
  }

  function roundedBand(top, bandHeight) {
    const bandWidth = right - margin;
    const radius = 11;
    box(margin + radius, top, bandWidth - 2 * radius, bandHeight, navy);
    box(margin, top + radius, bandWidth, bandHeight - 2 * radius, navy);
    for (const x of [margin + radius, right - radius]) {
      for (const y of [top + radius, top + bandHeight - radius]) {
        page.drawCircle({x, y: height - y, size: radius, color: navy});
      }
    }
  }

  function feeRow(title, detailLines, cents, size = 12, {bullets = false} = {}) {
    const textWidth = right - margin - 121;
    const titles = wrap(title, textWidth, size, bold);
    const indent = bullets ? 11 : 0;
    const details = detailLines.flatMap(detail => wrap(detail, textWidth - indent, 10.5)
      .map((line, index) => ({line, bullet: bullets && index === 0})));
    const rowHeight = 36 + (titles.length - 1 + details.length) * 15;
    ensureRoom(rowHeight);
    const titleY = y + 21;
    titles.forEach((line, index) => text(line, margin, titleY + index * 15, {font: bold, size}));
    text(currency(cents), right, titleY, {font: bold, size, align: 'right'});
    details.forEach(({line, bullet}, index) => {
      const top = titleY + 16 + (titles.length - 1 + index) * 15;
      if (bullet) text('•', margin, top, {size: 10.5, color: muted});
      text(line, margin + indent, top, {size: 10.5, color: muted});
    });
    y += rowHeight;
    rule(margin, y, right);
  }

  const bannerHeight = 178;
  box(0, 0, width, bannerHeight, blue);
  const logoWidth = 148;
  const logoTop = 17;
  const logoHeight = logo.height * logoWidth / logo.width;
  page.drawImage(logo, {x: margin, y: height - logoTop - logoHeight, width: logoWidth, height: logoHeight});
  const referenceLines = wrap(reference, 305, 8.5, bold);
  referenceLines.forEach((line, index) => label(right, 43 + index * 12, line, accent, 'right'));
  text(title, right, 102, {font: bold, size: title === 'Projet de facture' ? 33 : 53, align: 'right'});
  rule(right - 157, 121, right, gold, 5);
  text(dateLabel(invoice ? invoice.date : fields.quoteDate), right, 144, {size: 11, align: 'right'});

  label(margin, 211, 'LES CORSAIRES DU SWING');
  label(right, 211, 'CLIENT', accent, 'right');
  let senderY = 229;
  const sender = invoice
    ? ['Jean Lorilleux', fields.invoiceIssuerAddress, 'SIRET · 10428638000019']
    : ['Paris 15', 'SIRET · 10428638000019'];
  for (const value of sender) {
    for (const line of wrap(value, 220, 10)) {
      text(line, margin, senderY, {size: 10, color: muted});
      senderY += 15;
    }
  }

  let clientY = 229;
  const client = [fields.quoteClient, fields.quoteAddress, fields.quoteEmail];
  if (invoice && fields.quoteSiret) client.push('SIRET · ' + fields.quoteSiret);
  for (const [index, value] of client.entries()) {
    if (!value) continue;
    const size = index === 0 ? 12 : 9.5;
    const font = index === 0 ? bold : regular;
    for (const line of wrap(value.replace(/\s*\n\s*/g, ', '), 245, size, font)) {
      text(line, right, clientY, {font, size, color: index === 0 ? navy : muted, align: 'right'});
      clientY += 15;
    }
  }
  y = Math.max(296, senderY + 12, clientY + 12);
  label(margin, y, 'DESCRIPTION');
  label(right, y, 'PRIX HT', accent, 'right');
  y += 11;
  rule(margin, y, right, border, 1);

  const eventDetails = [dateLabel(fields.quoteEventDate), fields.quoteLocation, fields.quoteDescription].filter(Boolean).join(' · ');
  const formulaLabel = data.formula === 'Autre' ? 'Formule personnalisée' : 'Formule : ' + data.formula;
  const discountLabel = 'Remise de ' + amounts.discountRate.toLocaleString('fr-FR') + ' %';
  const serviceDetails = invoice ? [
    data.formula !== 'Autre' && formulaLabel,
    eventDetails,
    amounts.discountRate && discountLabel + ' sur ' + currency(amounts.service) + ' (' + currency(-amounts.discount) + ')'
  ] : [
    formulaLabel + ' (' + compactCurrency.format(amounts.service / 100) + ')',
    amounts.discountRate && discountLabel + ' (' + compactCurrency.format(-amounts.discount / 100) + ')',
    eventDetails
  ];
  feeRow('Animation musicale · ' + fields.quoteEvent, serviceDetails.filter(Boolean), amounts.netService, 13, {bullets: !invoice});
  if (amounts.travel.length) {
    const travel = amounts.travel.map(line => line.label + ' ' + compactCurrency.format(line.cents / 100)).join('  ·  ');
    feeRow('Transport', [travel], amounts.transport);
  }
  if (amounts.other) feeRow(fields.quoteOther || 'Autres frais', [fields.quoteOtherDetails].filter(Boolean), amounts.other);

  y += 28;
  const totalTtc = invoice && fields.quoteTaxNote;
  const totalHeight = invoice ? 78 : 68;
  ensureRoom(totalHeight);
  roundedBand(y, totalHeight);
  label(margin + 16, y + 22, invoice ? 'ACOMPTE DÉJÀ VERSÉ' : 'ACOMPTE · 30 %', blue);
  text(currency(invoice ? invoice.paid : amounts.deposit), margin + 16, y + 49, {font: bold, size: 20, color: white});
  label(right - 16, y + 22, 'TOTAL HT*', blue, 'right');
  text(currency(amounts.total), right - 16, y + 49, {font: bold, size: 24, color: white, align: 'right'});
  if (invoice) {
    text('NET À PAYER : ' + currency(amounts.total - invoice.paid), margin + 16, y + 66, {font: bold, color: white});
    if (totalTtc) text('Total TTC : ' + currency(amounts.total), right - 16, y + 66,
      {font: bold, size: 10, color: white, align: 'right'});
  }

  y += totalHeight + 38;
  const conditions = invoice ? [
    'Devis de référence : ' + quoteId + (fields.invoiceOrder ? ' · Bon de commande : ' + fields.invoiceOrder : ''),
    'Règlement par virement au plus tard le ' + frenchQuoteDate(invoice.due) + '.',
    ...(invoice.clientType === 'business' ? [
      'Escompte pour paiement anticipé : néant. Pénalités de retard : taux de refinancement de la BCE majoré de 10 points. Indemnité forfaitaire pour frais de recouvrement : 40 €.'
    ] : [])
  ] : [
    'La réservation est confirmée par écrit par les Corsaires du Swing après acceptation du devis.',
    'Acompte à régler par virement dans le mois suivant l’acceptation. Solde à régler la semaine suivant l’événement.',
    'La restauration des musiciens est à la charge de l’organisation.'
  ];
  ensureRoom(25);
  label(margin, y, invoice ? 'RÈGLEMENT' : 'CONDITIONS');
  y += 17;
  for (const paragraph of conditions) {
    const lines = wrap(paragraph, right - margin, 9);
    ensureRoom(lines.length * 12 + 5);
    for (const line of lines) {
      text(line, margin, y, {size: 9, color: muted});
      y += 12;
    }
    y += 5;
  }

  const taxNote = '* ' + (fields.quoteTaxNote || 'Mention de TVA à confirmer avant envoi.');
  const footnote = wrap(taxNote, right - margin, 8.5);
  ensureRoom(24 + footnote.length * 12 + (iban ? 34 : 0));
  if (iban) {
    box(margin, y + 2, right - margin, 25, blue);
    label(margin + 10, y + 18, 'IBAN');
    text(iban, margin + 53, y + 18, {font: bold, size: 10});
    y += 34;
  }
  rule(margin, y + 4, right);
  y += 20;
  for (const line of footnote) {
    text(line, margin, y, {size: 8.5, color: muted});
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
  updateInvoiceNumberSuggestion();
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

async function downloadBillingDocument(isInvoice, deliverPdf) {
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
  const ibanKey = quoteIbanStorageKey();
  button.disabled = true;
  status.textContent = 'Préparation du PDF…';
  try {
    const assets = ['logo-devis-transparent.png', 'vendor/Nunito-Regular.ttf', 'vendor/Nunito-Black.ttf'].map(async path => {
      const response = await fetch(new URL(path, document.baseURI));
      if (!response.ok) throw new Error('Ressource de devis indisponible : ' + path);
      return response.arrayBuffer();
    });
    const [logoBytes, regularFontBytes, boldFontBytes] = await Promise.all([...assets, loadQuoteFontkit()]);
    const bytes = await createQuotePdf(fields, data, iban, logoBytes, regularFontBytes, boldFontBytes, invoice);
    if (ibanKey !== quoteIbanStorageKey()) return;
    const reference = invoice
      ? invoice.number + (fields.quoteTaxNote ? '' : '-PROJET')
      : fields.quoteNumber;
    const filename = reference.replace(/[<>:"/\\|?*]/g, '-').replace(/[. ]+$/, '');
    if (deliverPdf) {
      await deliverPdf({bytes, filename: filename + '.pdf'});
      if (ibanKey !== quoteIbanStorageKey()) return;
    } else {
      const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename + '.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    try {
      if (iban) localStorage.setItem(ibanKey, iban);
      else localStorage.removeItem(ibanKey);
    } catch {}
    if (!deliverPdf) status.textContent = invoice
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
  const quoteNumber = byId('quoteNumber');
  const client = byId('quoteClient');
  client.addEventListener('input', updateQuoteNumberSuggestion);
  quoteNumber?.addEventListener('blur', () => {
    quoteNumber.value = quoteReference(client.value, quoteNumber.value);
    updateInvoiceNumberSuggestion();
  });
  const invoiceNumber = byId('invoiceNumber');
  invoiceNumber?.addEventListener('blur', () => {
    invoiceNumber.value = invoiceReference(invoiceNumber.value);
  });
  for (const [calculationId, quoteId] of otherExpenseInputs) {
    const calculationInput = byId(calculationId);
    const quoteInput = byId(quoteId);
    calculationInput.addEventListener('input', () => { quoteInput.value = calculationInput.value; });
    quoteInput.addEventListener('input', () => { calculationInput.value = quoteInput.value; });
  }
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
