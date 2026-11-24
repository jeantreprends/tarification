'use strict';

const quoteFieldIds = [
  'quoteSiret', 'quoteClient', 'quoteEmail', 'quoteAddress', 'quoteEvent', 'quoteEventDate',
  'quoteLocation', 'quoteDate', 'quoteDescription', 'quoteOther'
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
  if (!byId('quoteDate').value) {
    const today = new Date();
    today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
    byId('quoteDate').value = today.toISOString().slice(0, 10);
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
  return {service, travel, transport, other, total, deposit: Math.round(total / 3)};
}

async function createQuotePdf(fields, data, iban, logoBytes, titleFontBytes) {
  const {PDFDocument, StandardFonts, rgb} = PDFLib;
  const pdf = await PDFDocument.create();
  const reference = quoteReference(fields.quoteClient);
  pdf.setTitle('Devis ' + reference);
  pdf.setAuthor('Les Corsaires du Swing');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.registerFontkit(window.fontkit);
  const bold = await pdf.embedFont(titleFontBytes, {subset: true});
  const supported = new Map([regular, bold].map(font => [font, new Set(font.getCharacterSet())]));
  const logo = await pdf.embedPng(logoBytes);
  const black = rgb(.075, .085, .10);
  const muted = rgb(.22, .27, .34);
  const lavender = rgb(.73, .78, .93);
  const border = rgb(.82, .83, .86);
  const width = 595.28;
  const height = 841.89;
  const margin = 30;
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
      color, borderColor: border, borderWidth: .7});
  }

  function ensureRoom(space) {
    if (y + space <= height - 45) return;
    page = pdf.addPage([width, height]);
    text('Devis ' + reference, margin, 25, {font: bold});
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
    box(margin, y, column - margin, rowHeight);
    box(column, y, right - column, rowHeight);
    let lineTop = y + padding;
    blocks.forEach((lines, index) => {
      const style = index === 0 ? {font: bold} : {color: muted};
      for (const line of lines) {
        text(line, margin + padding, lineTop, style);
        lineTop += lineHeight;
      }
      lineTop += blockGap;
    });
    text(currency(cents), right - padding, y + (rowHeight - 10) / 2, {font: bold, align: 'right'});
    y += rowHeight;
  }

  page.drawImage(logo, {x: margin, y: height - 109, width: 80, height: 80});
  wrap('Devis ' + reference, 365, 16, bold).forEach((line, index) =>
    text(line, right, 35 + index * 19, {font: bold, size: 16, align: 'right'}));
  text('LES CORSAIRES DU SWING', margin, 121, {font: bold, size: 11});
  ['Contact : Jean Lorilleux', 'Tél : 07 82 65 83 26', '75015 PARIS', 'Siret : 10428638000019']
    .forEach((line, index) => text(line, margin, 139 + index * 14));

  let clientY = 139;
  for (const [value, font] of [[fields.quoteClient, bold], [fields.quoteAddress.replace(/\s*\n\s*/g, ', '), regular], [fields.quoteEmail, regular]]) {
    if (!value) continue;
    for (const line of wrap(value, 270, 10, font)) {
      text(line, right, clientY, {font, align: 'right'});
      clientY += 14;
    }
  }
  y = Math.max(213, clientY + 13);
  box(margin, y, 120, 25, lavender);
  box(margin + 120, y, 110, 25);
  text('Date du devis', margin + 12, y + 7, {font: bold});
  text(frenchQuoteDate(fields.quoteDate), margin + 132, y + 7);
  y += 56;

  const column = right - 126;
  const tableHeaderHeight = 32;
  box(margin, y, column - margin, tableHeaderHeight, lavender);
  box(column, y, right - column, tableHeaderHeight, lavender);
  text('Description', margin + 12, y + 11, {font: bold});
  text('Prix total HT', right - 12, y + 11, {font: bold, align: 'right'});
  y += tableHeaderHeight;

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
  if (amounts.other) feeRow(fields.quoteOther || 'Autres coûts', [], amounts.other);

  y += 16;
  ensureRoom(66);
  box(right - 225, y, 106, 26, lavender);
  box(right - 119, y, 119, 26);
  text('Total HT', right - 214, y + 8, {font: bold});
  text(currency(amounts.total), right - 12, y + 8, {font: bold, align: 'right'});
  y += 35;
  text('TVA non applicable, art. 293B du CGI', right, y, {align: 'right', color: muted, size: 9});
  y += 24;

  const conditions = [
    'L’envoi de ce devis ne vaut pas pour engagement de la part des Corsaires du Swing : seule la validation écrite de la disponibilité du groupe après l’acceptation du devis vaut pour engagement.',
    'Le versement d’un acompte d’un tiers du total (' + currency(amounts.deposit) + ') permet aux musiciens de bloquer la date. Cet acompte devra être réglé par virement dans un délai maximum d’un mois après l’acceptation du devis.',
    'Le reste du règlement devra être fait la semaine suivant l’événement.',
    'La restauration devra être prise en charge par l’organisation pour les membres du groupe.'
  ];
  if (iban) conditions.push('IBAN : ' + iban);
  for (const paragraph of conditions) {
    const lines = wrap(paragraph, right - margin, 9.5);
    ensureRoom(lines.length * 13 + 8);
    for (const line of lines) {
      text(line, margin, y, {size: 9.5});
      y += 13;
    }
    y += 8;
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

async function downloadQuote(event) {
  event.preventDefault();
  const button = byId('quoteDownload');
  const status = byId('quoteStatus');
  if (button.disabled) return;
  const fields = readQuoteFields();
  if (!fields.quoteClient || !fields.quoteEvent) {
    status.textContent = 'Renseigne le nom du client et l’événement.';
    return;
  }
  const data = currentBillingData();
  const iban = byId('quoteIban').value.trim();
  button.disabled = true;
  status.textContent = 'Préparation du PDF…';
  try {
    const assets = ['logo-devis.png', 'vendor/Nunito-Bold.ttf'].map(async path => {
      const response = await fetch(new URL(path, document.baseURI));
      if (!response.ok) throw new Error('Ressource de devis indisponible : ' + path);
      return response.arrayBuffer();
    });
    const [logoBytes, titleFontBytes] = await Promise.all([...assets, loadQuoteFontkit()]);
    const bytes = await createQuotePdf(fields, data, iban, logoBytes, titleFontBytes);
    const filename = quoteReference(fields.quoteClient).replace(/[<>:"/\\|?*]/g, '-').replace(/[. ]+$/, '');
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
    status.textContent = 'Devis PDF généré.';
  } catch (error) {
    console.error(error);
    status.textContent = 'Le devis n’a pas pu être généré. Réessaie après avoir rechargé la page.';
  } finally {
    button.disabled = false;
  }
}

function initializeQuote() {
  loadQuoteFields();
  try { byId('quoteIban').value = localStorage.getItem(quoteIbanKey) || ''; } catch {}
  const cost = byId('cost7');
  cost.addEventListener('input', refreshQuoteOtherField);
  cost.addEventListener('change', refreshQuoteOtherField);
  byId('quoteForm').addEventListener('submit', downloadQuote);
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
