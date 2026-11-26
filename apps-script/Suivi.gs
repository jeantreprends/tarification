// Ajouter ce fichier au projet de recette contenant Relances.gs.
function dossierDevisSuivi_() {
  return '1iS9iDazdrfMOsRLb8zdquuuq0bw8qnfG';
}

function verifierCompteSuivi_() {
  const actif = Session.getActiveUser().getEmail().toLowerCase();
  if (!actif || actif !== Session.getEffectiveUser().getEmail().toLowerCase()) {
    throw new Error('Ouvre la recette avec le compte propriétaire du script.');
  }
}

function doGet(e) {
  verifierCompteSuivi_();
  if (e?.parameter?.vue === 'connexion') return HtmlService.createHtmlOutput(CONNEXION_SUIVI_).setTitle('Connexion à Tarification');
  const integre = e?.parameter?.vue === 'tarification';
  const page = HtmlService.createHtmlOutput(integre ? pageIntegreeSuivi_() : PAGE_SUIVI_).setTitle('Suivi des prestations');
  if (integre) page.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  return page;
}

// Le formulaire privé reste masqué et inactif jusqu'à la réponse de Tarification.
function pageIntegreeSuivi_() {
  const garde = `const origine = 'https://jeantreprends.github.io';
    function activer(event) {
      if (event.source !== window.top || event.origin !== origine || event.data !== 'cds-suivi-autorise') return;
      window.removeEventListener('message', activer);
      document.body.hidden = false;
      demarrerSuivi();
      new ResizeObserver(() => window.top.postMessage({type:'cds-suivi-hauteur', hauteur:document.body.offsetHeight}, origine)).observe(document.body);
    }
    window.addEventListener('message', activer);
    window.top.postMessage('cds-suivi-pret', origine);`;
  return PAGE_SUIVI_.replace('<body>', '<body hidden class="integre">')
    .replace('.message-editable{white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid #869ba5;border-radius:6px;padding:8px;min-height:10em;margin-bottom:.8rem}.evenement{color:#ba1531;font-weight:700}</style>', '.integre{max-width:none;margin:0;padding:4px 8px 16px}.integre h1{display:none}.integre select,.integre textarea,.integre input:not([type=checkbox]){border:1px solid #b5cad4;border-radius:8px;padding:9px;color:inherit;background:white}</style>')
    .replace('<script>', '<script>' + garde + '\nfunction demarrerSuivi(){')
    .replace('</script>', '}</script>');
}

function listerSuivi() {
  verifierCompteSuivi_();
  const dossiers = new Map();
  for (const [libelle,groupe] of [[SUIVI_LIBELLES.relance,'À relancer'],[SUIVI_LIBELLES.sansReponse,'Pas de réponse']]) {
    const label = GmailApp.getUserLabelByName(libelle);
    if (!label) continue;
    for (let offset = 0; ; offset += 100) {
      const page = label.getThreads(offset, 100);
      for (const fil of page) {
        if (!filActifSuivi_(fil) || dossiers.has(fil.getId())) continue;
        const d = detailsFilSuivi_(fil);
        dossiers.set(fil.getId(), {id:fil.getId(), sujet:fil.getFirstMessageSubject(), groupe, contact:d.affichage || 'Destinataires à vérifier'});
      }
      if (page.length < 100) break;
    }
  }
  return Array.from(dossiers.values());
}

function filActifSuivi_(fil) {
  if (!fil || fil.isInTrash() || fil.isInSpam()) return false;
  const noms = fil.getLabels().map(l => l.getName());
  return !SUIVI_LIBELLES.exclus.some(n => noms.includes(n)) &&
    [SUIVI_LIBELLES.relance,SUIVI_LIBELLES.sansReponse].some(n => noms.includes(n));
}

function lireFilSuivi_(id) {
  const fil = GmailApp.getThreadById(id);
  if (!filActifSuivi_(fil)) throw new Error('Ce dossier est sorti du suivi.');
  return detailsFilSuivi_(fil);
}

function detailsFilSuivi_(fil) {
  const messages = fil.getMessages().filter(m => !m.isInTrash());
  const dernier = messages.slice().reverse().find(m => !m.isDraft());
  if (!dernier) throw new Error('Aucun message envoyé ou reçu.');
  const adresses = new Set([Session.getEffectiveUser().getEmail(), ...GmailApp.getAliases()].map(adresseSuivi_));
  const sortant = adresses.has(adresseSuivi_(dernier.getFrom()));
  const contact = adresseSuivi_(sortant ? dernier.getTo() : (dernier.getReplyTo() || dernier.getFrom()));
  // Pour un envoi à plusieurs personnes, laisser Jean décider des destinataires dans Gmail.
  const complexe = sortant && (dernier.getCc() || dernier.getBcc() || /[,;]/.test(dernier.getTo()));
  const valide = /^[^\s<>,;@]+@[^\s<>,;@]+\.[^\s<>,;@]+$/.test(contact) && !adresses.has(contact);
  const champ = sortant ? dernier.getTo() : (dernier.getReplyTo() || dernier.getFrom());
  const externes = (champ.match(/[^\s<>,;"()@]+@[^\s<>,;"()@]+\.[^\s<>,;"()@]+/g) || [])
    .map(adresseSuivi_).filter(email => !adresses.has(email));
  const affichage = Array.from(new Set(externes)).join(', ');
  return {fil, dernier, sortant, contact, affichage, simple: valide && !complexe, brouillon: messages.some(m => m.isDraft())};
}

function ouvrirSuivi(id) {
  verifierCompteSuivi_();
  const d = lireFilSuivi_(id);
  return {contact:d.simple ? d.contact : '', dernier:d.dernier.getId(), brouillon:d.brouillon, filId:d.fil.getId()};
}

function listerDevisSuivi() {
  verifierCompteSuivi_();
  const it = DriveApp.getFolderById(dossierDevisSuivi_()).getFilesByType(MimeType.PDF);
  const fichiers = [];
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed()) continue;
    fichiers.push({
      id: f.getId(), nom: f.getName(), url: f.getUrl(),
      depot: f.getDateCreated().getTime(), version: f.getLastUpdated().getTime()
    });
  }
  return fichiers.sort((a, b) => b.depot - a.depot || a.nom.localeCompare(b.nom, 'fr') || a.id.localeCompare(b.id));
}

function preparerSuivi(p) {
  verifierCompteSuivi_();
  const verrou = LockService.getUserLock();
  verrou.waitLock(10000);
  try {
    const d = lireFilSuivi_(p.fil);
    if (d.brouillon) return {filId:d.fil.getId(), message:'Un brouillon existe déjà dans ce fil. Relis-le dans Gmail.'};
    if (!d.simple || d.contact !== p.contact || d.dernier.getId() !== p.dernier) throw new Error('Le fil a changé ou comporte plusieurs destinataires. Rouvre-le dans Gmail.');
    if (!['contact','devis','relance'].includes(p.type) || !p.texte || !p.texte.trim() || p.texte.length>18000) throw new Error('Vérifie le texte du brouillon.');
    const options = {};
    if (p.type === 'devis') {
      if (!p.valide || !p.fichier) throw new Error('Choisis le PDF et valide ses frais et son montant.');
      const f = DriveApp.getFileById(p.fichier);
      const parents = f.getParents();
      let autorise = false;
      while (parents.hasNext()) if (parents.next().getId()===dossierDevisSuivi_()) autorise = true;
      if (!autorise || f.isTrashed() || f.getMimeType() !== MimeType.PDF || f.getLastUpdated().getTime() !== p.version) throw new Error('Le PDF a changé. Recharge la liste et vérifie-le à nouveau.');
      options.attachments = [f.getBlob()];
    }
    const texte = p.texte.trim();
    if (d.sortant) creerReponseSortante_(d, texte, options);
    else d.dernier.createDraftReply(texte, options);
    return {filId:d.fil.getId(), message:'Brouillon préparé. Relis-le dans Gmail.'};
  } finally { verrou.releaseLock(); }
}

// Le dernier envoi peut venir de Jean : adresser explicitement la réponse au prospect.
function creerReponseSortante_(d, texte, options) {
  const precedent = d.fil.getMessages().reverse().find(m =>
    !m.isDraft() && !m.isInTrash() && adresseSuivi_(m.getReplyTo() || m.getFrom()) === d.contact
    && !/[,;]/.test(m.getReplyTo() || m.getFrom()));
  if (precedent) return precedent.createDraftReply(texte, options);
  if (typeof Gmail === 'undefined') throw new Error('Dans Apps Script, ajoute le service Gmail API pour créer un brouillon dans un fil où le client n’a encore jamais répondu.');
  const parent = String(d.dernier.getHeader('Message-ID') || '').trim();
  if (!/^<[^<>\s]+>$/.test(parent)) throw new Error('Le dernier message ne contient pas de référence de réponse exploitable.');
  const sujet = d.dernier.getSubject().replace(/[\r\n]+/g, ' ');
  const mots = Array.from(sujet).join('').match(/.{1,12}/gu) || [];
  const enc = valeur => Utilities.base64Encode(valeur, Utilities.Charset.UTF_8);
  const refs = (d.dernier.getHeader('References') || '').match(/<[^<>\s]+>/g) || [];
  const limite = 'cds_' + Utilities.getUuid();
  const lignes = ['To: ' + d.contact, 'Subject: ' + mots.map(m => '=?UTF-8?B?' + enc(m) + '?=').join('\r\n '),
    'In-Reply-To: ' + parent, 'References: ' + refs.concat(parent).join('\r\n '), 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="' + limite + '"', '', '--' + limite,
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    (enc(texte).match(/.{1,76}/g) || []).join('\r\n')];
  for (const pdf of options.attachments || []) {
    const nom = encodeURIComponent(pdf.getName() || 'devis.pdf').replace(/'/g, '%27');
    lignes.push('--' + limite, 'Content-Type: application/pdf', "Content-Disposition: attachment; filename*=UTF-8''" + nom,
      'Content-Transfer-Encoding: base64', '', Utilities.base64Encode(pdf.getBytes()).match(/.{1,76}/g).join('\r\n'));
  }
  lignes.push('--' + limite + '--', '');
  return Gmail.Users.Drafts.create({message:{threadId:d.fil.getId(),
    raw:Utilities.base64EncodeWebSafe(lignes.join('\r\n'), Utilities.Charset.UTF_8)}}, 'me');
}

const PAGE_SUIVI_ = `<!doctype html><html lang="fr"><head><base target="_blank"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
*{box-sizing:border-box}body{margin:24px auto;padding:0 16px;max-width:640px;color:#163847;font:16px/1.5 system-ui}h1{font-size:1.7rem}label{display:block;margin:.8rem 0}select,textarea,input:not([type=checkbox]){display:block;width:100%;font:inherit;padding:6px}button{padding:9px 14px;background:#005a79;color:white;border:0;border-radius:6px;font:inherit;cursor:pointer}button:disabled{opacity:.5}a{color:#005a79}p{margin:.6rem 0}[hidden]{display:none}
</style></head><body><h1>Suivi des prestations</h1><p id="etat" role="status">Chargement des dossiers…</p>
<label>Conversation Gmail<select id="fil"><option value="">Choisir un dossier</option></select></label>
<a id="gmail" hidden rel="noopener">Ouvrir le fil dans Gmail</a><section id="edition" hidden>
<p>Destinataire · <strong id="contact"></strong></p>
<label>Réponse<select id="type"><option value="contact">Premier échange</option><option value="devis">Envoi du devis</option><option value="relance">Relance douce</option></select></label>
<label>Ton<select id="ton"><option value="vous">Chaleureux · vous</option><option value="tu">Familier · tu</option><option value="pro">Institutionnel</option></select></label>
<label>Salutation<input id="salut" value="Bonjour,"></label>
<div id="pieces" hidden><label>Devis enregistré sur Drive<select id="pdf"></select></label><span id="etatPdf" role="status"></span> <button type="button" id="rechargerPdf" hidden>Réessayer</button> <a id="voir" hidden rel="noopener">Vérifier le PDF</a><label><input type="checkbox" id="ok"> J’ai vérifié le destinataire, le montant et les frais sur ce devis.</label></div>
<div>Texte du brouillon</div><div id="texte" class="message-editable" contenteditable="plaintext-only" role="textbox" aria-label="Texte du brouillon" aria-multiline="true"></div><button id="preparer">Préparer le brouillon Gmail</button></section><script>
function lienConversation(id){
  if (!/^[0-9a-f]+$/i.test(id)) throw new Error('Identifiant de conversation Gmail invalide.');
  const numero=BigInt('0x'+id).toString(10);
  return 'https://mail.google.com/mail/u/0/?fs=1&th=%23thread-f:'+numero+'&search=all&tf=cv';
}
const E=id=>document.getElementById(id);
const run=(nom,...args)=>new Promise((resolve,reject)=>google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[nom](...args));
const erreur=e=>E('etat').textContent=e.message||String(e);
let dossier, fichiers=[], sequence=0, enCours=false;
const textes={
  "contact": [
    "Merci beaucoup d’avoir pensé aux Corsaires du Swing pour l'animation de [événement] ! Est-ce que ça vous dirait qu’on s’appelle dix minutes pour en parler, et pour que je puisse vous faire une proposition bien détaillée ?",
    "Merci d’avoir pensé à nous pour l'animation de [événement] ! Aurais-tu dix minutes pour discuter de ce que tu imagines pour la journée ?",
    "Merci pour votre demande. Pour vous préparer une proposition adaptée, pourriez-vous m’indiquer un créneau qui vous arrangerait pour un court appel ?"
  ],
  "devis": [
    "Comme convenu et suite à nos échanges, je vous joins notre devis pour l'animation de [événement]. Prenez le temps de le regarder, et appelez-moi pour toute question, ou pour la suite !",
    "Comme promis et suite à nos échanges, je te joins notre devis pour l'animation de [événement]. Prends le temps de le regarder, et appelle-moi pour toute question, ou pour la suite !",
    "Comme convenu et suite à nos échanges, je vous joins notre devis pour l'animation de [événement]. Prenez le temps de le regarder, et appelez-moi pour toute question, ou pour la suite."
  ],
  "relance": [
    "Je reviens vers vous concernant l'animation de [événement]. Avez-vous eu le temps de regarder notre proposition ? Je suis joignable par téléphone si besoin.",
    "Je reviens vers toi pour l'animation de [événement] par notre fanfare 😉. Tu as pu jeter un œil à notre proposition ? Je suis dispo par téléphone si besoin.",
    "Je me permets de revenir vers vous au sujet de notre proposition. Avez-vous pu l’examiner ? Je suis joignable par téléphone si vous avez besoin de précisions."
  ]
};
const signatures={contact:['À bientôt !','À très vite,','Bien à vous,'],devis:['À bientôt !','À très vite,','Bien cordialement,'],relance:['À bientôt !','À très vite !','Bien cordialement,']};
function afficherModele(id,type,ton,salut){
  const champ=E(id);
  champ.replaceChildren();
  const parties=textes[type][ton].split('[événement]');
  champ.append(salut+'\\n\\n'+parties[0]);
  if(parties.length>1){
    const marque=document.createElement('span');
    marque.className='evenement';
    marque.textContent='[événement]';
    champ.append(marque,parties[1]);
  }
  champ.append('\\n\\n'+signatures[type][ton]+'\\nJean Lorilleux');
}
function modele(){afficherModele('texte',E('type').value,E('ton').selectedIndex,E('salut').value);}
for(const champ of document.querySelectorAll('.message-editable')){
  champ.addEventListener('input',()=>{
    for(const marque of champ.querySelectorAll('.evenement')){
      if(marque.textContent!=='[événement]')marque.classList.remove('evenement');
    }
  });
}
function options(el,items,prompt){el.replaceChildren(new Option(prompt,''));for(const x of items)el.add(new Option(x.nom,x.id));}
E('fil').onchange=async()=>{const n=++sequence;requetePdf++;dossier=null;E('edition').hidden=true;E('gmail').hidden=true;E('ok').checked=false;E('etat').textContent='';if(!E('fil').value)return;try{const d=await run('ouvrirSuivi',E('fil').value);if(n!==sequence)return;dossier=d;E('gmail').href=lienConversation(d.filId);E('gmail').hidden=false;E('edition').hidden=d.brouillon||!d.contact;E('etat').textContent=d.brouillon?'Brouillon existant dans Gmail.':!d.contact?'Vérifie les destinataires dans Gmail.':'';E('contact').textContent=d.contact;E('type').value='relance';E('pieces').hidden=true;E('ton').selectedIndex=0;E('salut').value='Bonjour,';modele();}catch(e){if(n===sequence)erreur(e)}};
let requetePdf=0;
async function chargerDevis(){
  const numero=++requetePdf;
  fichiers=[];
  E('ok').checked=false;
  E('voir').hidden=true;
  E('pdf').disabled=true;
  E('etatPdf').textContent='';
  E('rechargerPdf').hidden=true;
  options(E('pdf'),[],'Chargement…');
  const attente=setTimeout(()=>{
    if(numero!==requetePdf)return;
    options(E('pdf'),[],'En attente de Drive');
    E('etatPdf').textContent='Drive tarde à répondre. Vérifie la dernière exécution de listerDevisSuivi dans Apps Script ou réessaie.';
    E('rechargerPdf').hidden=false;
  },30000);
  try{
    const liste=await run('listerDevisSuivi');
    if(numero!==requetePdf)return;
    fichiers=liste;
    const dateDepot = new Intl.DateTimeFormat('fr-FR', {timeZone:'Europe/Paris'});
    const choix = fichiers.map(f => ({id:f.id, nom:dateDepot.format(f.depot)+' · '+f.nom}));
    options(E('pdf'),choix,fichiers.length?'Choisir le PDF':'Aucun PDF dans ce dossier');
    E('etatPdf').textContent='';
    E('pdf').disabled=!fichiers.length;
    E('rechargerPdf').hidden=Boolean(fichiers.length);
  }catch(e){
    if(numero!==requetePdf)return;
    options(E('pdf'),[],'Liste indisponible');
    E('etatPdf').textContent=e.message||String(e);
    E('rechargerPdf').hidden=false;
  }finally{clearTimeout(attente);}
}
E('type').onchange=()=>{modele();E('ok').checked=false;E('pieces').hidden=E('type').value!=='devis';if(E('pieces').hidden)requetePdf++;else chargerDevis();};
E('rechargerPdf').onclick=chargerDevis;
E('ton').onchange=modele;E('salut').onchange=modele;
E('pdf').onchange=()=>{const f=fichiers.find(x=>x.id===E('pdf').value);E('ok').checked=false;E('voir').hidden=!f;if(f)E('voir').href=f.url;};
E('preparer').onclick=async()=>{if(enCours||!dossier)return;const f=fichiers.find(x=>x.id===E('pdf').value);if(E('type').value==='devis'&&(!f||!E('ok').checked)){erreur(new Error('Vérifie le PDF et coche la validation.'));return;}
enCours=true;E('preparer').disabled=true;E('fil').disabled=true;
try{const r=await run('preparerSuivi',{fil:E('fil').value,contact:dossier.contact,dernier:dossier.dernier,type:E('type').value,texte:E('texte').innerText,fichier:f&&f.id||'',version:f&&f.version||0,valide:E('ok').checked});E('etat').textContent=r.message;E('gmail').href=lienConversation(r.filId);E('edition').hidden=true;}catch(e){erreur(e)}finally{enCours=false;E('fil').disabled=false;E('preparer').disabled=false;}};
run('listerSuivi').then(rows=>{const liste=E('fil');
  options(liste,[],'Choisir une conversation');
  for(const statut of ['À relancer','Pas de réponse']){
    const groupe=document.createElement('optgroup');
    groupe.label=statut;
    for(const r of rows.filter(r=>r.groupe===statut))groupe.append(new Option(r.sujet+' - '+r.contact,r.id));
    if(groupe.children.length)liste.append(groupe);
  }
  E('etat').textContent=rows.length?'':'Aucune conversation à suivre.';}).catch(erreur);
</script></body></html>`;


function contactDevis_(email) {
  const contact = String(email || '').trim().toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+_^-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(contact)) throw new Error('Vérifie l’adresse e-mail du client.');
  if ([Session.getEffectiveUser().getEmail(), ...GmailApp.getAliases()].map(adresseSuivi_).includes(contact)) throw new Error('Indique l’adresse du client.');
  return contact;
}

function rechercherFilsDevis(email) {
  verifierCompteSuivi_();
  const contact = contactDevis_(email);
  const fils = GmailApp.search('{from:"'+contact+'" to:"'+contact+'"} -in:spam -in:trash',0,50);
  const choix = [];
  for (const fil of fils) {
    if (fil.isInSpam() || fil.isInTrash() || !fil.getMessages().some(m => !m.isDraft() && !m.isInTrash())) continue;
    const d = detailsFilSuivi_(fil);
    if (d.simple && d.contact === contact) choix.push({id:fil.getId(), sujet:fil.getFirstMessageSubject(), dernier:d.dernier.getId(), date:d.dernier.getDate().getTime()});
  }
  return choix.sort((a,b)=>b.date-a.date);
}

function preparerPremierDevis(p) {
  verifierCompteSuivi_();
  const contact = contactDevis_(p.email);
  if (!p.valide || !p.texte?.trim() || p.texte.length>18000) throw new Error('Vérifie le devis, le destinataire et le texte.');
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    const f = DriveApp.getFileById(p.fichier);
    const parents = f.getParents();
    let autorise = false;
    while (parents.hasNext()) if (parents.next().getId()===dossierDevisSuivi_()) autorise=true;
    if (!autorise || f.isTrashed() || f.getMimeType()!==MimeType.PDF || f.getLastUpdated().getTime() !== p.version) throw new Error('Le PDF a changé. Enregistre et vérifie sa dernière version.');
    const cle='premier-devis:'+f.getId();
    const props=PropertiesService.getUserProperties();
    const precedent=props.getProperty(cle);
    if (precedent) {
      const trace=JSON.parse(precedent);
      if (trace.contact!==contact || trace.choix!==p.fil) throw new Error('Un brouillon a déjà été préparé pour ce PDF avec un autre destinataire ou fil.');
      return trace.filId;
    }
    const options={attachments:[f.getBlob()]};
    let filId;
    if (p.fil) {
      const fil=GmailApp.getThreadById(p.fil);
      if (!fil || fil.isInTrash() || fil.isInSpam()) throw new Error('Cette conversation est indisponible.');
      const d=detailsFilSuivi_(fil);
      if (!d.simple || d.contact!==contact || d.dernier.getId()!==p.dernier) throw new Error('Le fil a changé. Relance la recherche.');
      if (d.brouillon) throw new Error('Un brouillon existe déjà dans ce fil. Ouvre-le dans Gmail avant de continuer.');
      if (d.sortant) creerReponseSortante_(d,p.texte.trim(),options);
      else d.dernier.createDraftReply(p.texte.trim(),options);
      filId=fil.getId();
    } else {
      const draft=GmailApp.createDraft(contact,'Devis – '+f.getName().replace(/\.pdf$/i,''),p.texte.trim(),options);
      filId=draft.getMessage().getThread().getId();
    }
    props.setProperty(cle,JSON.stringify({contact,choix:p.fil,filId}));
    return filId;
  } finally { lock.releaseLock(); }
}

const CONNEXION_SUIVI_ = `<!doctype html><html lang="fr"><meta charset="utf-8"><p id="message">Connexion au suivi…</p><script>
const app = window.top.opener;
const origine = 'https://jeantreprends.github.io';
if (app) {
  window.addEventListener('message', event => {
    if (event.source !== app || event.origin !== origine || event.data !== 'cds-connecter' || !event.ports[0]) return;
    const port = event.ports[0];
    port.onmessage = ({data}) => {
      if (!['listerSuivi','ouvrirSuivi','listerDevisSuivi','preparerSuivi','rechercherFilsDevis','preparerPremierDevis'].includes(data.nom)) return;
      google.script.run.withSuccessHandler(valeur => port.postMessage({id:data.id,valeur}))
        .withFailureHandler(e => port.postMessage({id:data.id,erreur:e.message}))[data.nom](...data.args);
    };
    port.postMessage({connecte:true});
    document.getElementById('message').textContent='Google est connecté. Reviens dans Tarification et garde cette fenêtre ouverte pendant la préparation.';
    app.focus();
  });
  app.postMessage('cds-connexion-prete', origine);
} else document.getElementById('message').textContent='Ouvre la connexion depuis Tarification.';
</script></html>`;
