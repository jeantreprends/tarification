const SUIVI_LIBELLES = {
  discussion: 'Prestas/En discussions',
  relance: 'Prestas/A relancer',
  exclus: ['Prestas/KO', 'Prestas/Validées']
};
const SUIVI_DELAI_MS = 8 * 24 * 60 * 60 * 1000;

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

function changementsRelance_(labels, dernier, maintenant, adresses) {
  const {discussion, relance, exclus} = SUIVI_LIBELLES;
  if (exclus.some(nom => labels.includes(nom))) {
    return {ajouter: [], retirer: labels.includes(relance) ? [relance] : []};
  }
  if (!dernier || !labels.some(nom => nom === discussion || nom === relance)) {
    return {ajouter: [], retirer: []};
  }
  const attendreClient = adresses.has(adresseSuivi_(dernier.from));
  const echu = maintenant - dernier.date > SUIVI_DELAI_MS;
  const cible = attendreClient && echu ? relance : discussion;
  const autre = cible === relance ? discussion : relance;
  return {
    ajouter: labels.includes(cible) ? [] : [cible],
    retirer: labels.includes(autre) ? [autre] : []
  };
}

function examinerRelances_(appliquer) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return {occupe: true};
  try {
    const {discussion, relance, exclus} = SUIVI_LIBELLES;
    const sources = [discussion, relance].map(nom => GmailApp.getUserLabelByName(nom));
    if (!sources[0]) throw new Error('Libellé introuvable : ' + discussion);
    const libelles = new Map([[discussion, sources[0]], [relance, sources[1]]]);
    const adresses = new Set([Session.getEffectiveUser().getEmail(), ...GmailApp.getAliases()]
      .map(adresseSuivi_).filter(Boolean));
    if (!adresses.size) throw new Error('Adresse du compte Gmail introuvable.');
    const fils = new Map();
    // Figer la liste avant toute mutation pour éviter de sauter une page.
    for (const source of sources.filter(Boolean)) {
      for (let debut = 0; ; debut += 100) {
        const page = source.getThreads(debut, 100);
        for (const fil of page) fils.set(fil.getId(), fil);
        if (page.length < 100) break;
      }
    }
    const maintenant = Date.now();
    const bilan = {mode: appliquer ? 'application' : 'simulation', examines: 0, aModifier: 0, modifies: 0};
    for (const fil of fils.values()) {
      if (fil.isInSpam() || fil.isInTrash()) continue;
      const labels = fil.getLabels().map(label => label.getName());
      let dernier = null;
      if (!exclus.some(nom => labels.includes(nom))) {
        const message = fil.getMessages().reverse().find(m => !m.isDraft() && !m.isInTrash());
        if (message) dernier = {date: message.getDate().getTime(), from: message.getFrom()};
      }
      const plan = changementsRelance_(labels, dernier, maintenant, adresses);
      bilan.examines++;
      if (!plan.ajouter.length && !plan.retirer.length) continue;
      bilan.aModifier++;
      if (!appliquer) continue;
      // Ajouter avant de retirer : un passage suivant répare un échec partiel.
      for (const nom of plan.ajouter) {
        if (!libelles.get(nom)) libelles.set(nom, GmailApp.createLabel(nom));
        fil.addLabel(libelles.get(nom));
      }
      for (const nom of plan.retirer) fil.removeLabel(libelles.get(nom));
      bilan.modifies++;
    }
    console.log(JSON.stringify(bilan));
    return bilan;
  } finally {
    lock.releaseLock();
  }
}
