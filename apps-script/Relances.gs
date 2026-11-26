const SUIVI_LIBELLES = {
  discussion: 'Prestas/En discussions',
  relance: 'Prestas/A relancer',
  sansReponse: 'Prestas/Pas de réponse',
  exclus: ['Prestas/KO', 'Prestas/Validées']
};
const SUIVI_DELAI_MS = 8 * 24 * 60 * 60 * 1000;

const SUIVI_SANS_REPONSE_MS = 30 * 24 * 60 * 60 * 1000;

function simulerRelances() {
  return examinerRelances_(false);
}

// Conserve le nom appelé par le déclencheur existant.
function ajouterRelances() {
  return examinerRelances_(true);
}

function adresseSuivi_(from) {
  const adresse = String(from || '').trim().match(/<([^<>]+)>$/);
  return (adresse ? adresse[1] : String(from || '')).trim().toLowerCase();
}

function changementsRelance_(labels, derniers, maintenant, adresses) {
  const {discussion, relance, sansReponse, exclus} = SUIVI_LIBELLES;
  if (exclus.some(nom => labels.includes(nom))) {
    return {ajouter: [], retirer: [relance, sansReponse].filter(nom => labels.includes(nom))};
  }
  const etats = [discussion, relance, sansReponse];
  if (!derniers.length || !etats.some(nom => labels.includes(nom))) return {ajouter: [], retirer: []};
  const age = maintenant - derniers[0].date;
  const deMoi = m => adresses.has(adresseSuivi_(m.from));
  let cible = discussion;
  if (deMoi(derniers[0]) && age > SUIVI_DELAI_MS) cible = relance;
  if (age >= SUIVI_SANS_REPONSE_MS && derniers.length >= 2 && derniers.every(deMoi)) cible = sansReponse;
  return {
    ajouter: labels.includes(cible) ? [] : [cible],
    retirer: etats.filter(nom => nom !== cible && labels.includes(nom))
  };
}

function examinerRelances_(appliquer) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return {occupe: true};
  try {
    const {discussion, relance, sansReponse, exclus} = SUIVI_LIBELLES;
    const noms = [discussion, relance, sansReponse];
    const sources = noms.map(nom => avecRetry(() => GmailApp.getUserLabelByName(nom)));
    if (!sources[0]) throw new Error('Libellé introuvable : ' + discussion);
    const libelles = new Map(noms.map((nom, i) => [nom, sources[i]]));
    const adresses = new Set([Session.getEffectiveUser().getEmail(), ...avecRetry(() => GmailApp.getAliases())]
      .map(adresseSuivi_).filter(Boolean));
    if (!adresses.size) throw new Error('Adresse du compte Gmail introuvable.');
    const fils = new Map();
    // Figer la liste avant toute mutation pour éviter de sauter une page.
    for (const source of sources.filter(Boolean)) {
      for (let debut = 0; ; debut += 100) {
        const page = avecRetry(() => source.getThreads(debut, 100));
        for (const fil of page) fils.set(fil.getId(), fil);
        if (page.length < 100) break;
      }
    }
    const maintenant = Date.now();
    const bilan = {mode: appliquer ? 'application' : 'simulation', examines: 0, aModifier: 0, modifies: 0};
    for (const fil of fils.values()) {
      if (fil.isInSpam() || fil.isInTrash()) continue;
      const labels = fil.getLabels().map(label => label.getName());
      let derniers = [];
      if (!exclus.some(nom => labels.includes(nom))) {
        derniers = avecRetry(() => fil.getMessages().filter(m => !m.isDraft() && !m.isInTrash()).slice(-2).reverse()
          .map(m => ({date: m.getDate().getTime(), from: m.getFrom()})));
      }
      const plan = changementsRelance_(labels, derniers, maintenant, adresses);
      bilan.examines++;
      if (!plan.ajouter.length && !plan.retirer.length) continue;
      bilan.aModifier++;
      if (!appliquer) continue;
      // Ajouter avant de retirer : un passage suivant répare un échec partiel.
      for (const nom of plan.ajouter) {
        if (!libelles.get(nom)) libelles.set(nom, avecRetry(() => GmailApp.getUserLabelByName(nom) || GmailApp.createLabel(nom)));
        avecRetry(() => fil.addLabel(libelles.get(nom)));
      }
      for (const nom of plan.retirer) avecRetry(() => fil.removeLabel(libelles.get(nom)));
      bilan.modifies++;
    }
    console.log(JSON.stringify(bilan));
    return bilan;
  } finally {
    lock.releaseLock();
  }
}

function avecRetry(fn, tentatives = 3) {
  for (let i = 1; i <= tentatives; i++) {
    try { return fn(); } catch (e) {
      if (i === tentatives) throw e;
      console.warn('Tentative ' + i + ' échouée : ' + e.message);
      Utilities.sleep(1000 * Math.pow(2, i));
    }
  }
}
