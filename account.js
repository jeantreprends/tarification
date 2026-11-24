'use strict';


let accountClient;
let accountUser;
let pendingEmail;
let accountRequestPending = false;

function openAccountDialog() {
  const dialog = byId('accountDialog');
  if (!dialog.open) dialog.showModal();
}

function accountStatus(message, error = false) {
  const status = byId('accountStatus');
  status.textContent = message;
  status.classList.toggle('bad', error);
}

function updateAccountActions() {
  const ids = ['accountSend', 'accountVerify', 'accountRetry', 'accountSignOut', 'accountImport'];
  for (const id of ids) byId(id).disabled = !accountClient || accountRequestPending;
}

function resetAccountCode() {
  pendingEmail = '';
  byId('accountEmailStep').hidden = false;
  byId('accountCodeStep').hidden = true;
  byId('accountCode').value = '';
}

function unimportedGuestCalculations() {
  const existingIds = new Set(readHistory().map(item => item.id));
  const localItems = readHistory(HISTORY_KEY);
  try {
    const previous = JSON.parse(localStorage.getItem('tarification-supabase-auth-v1') || 'null')?.user;
    if (previous?.id && previous.email?.toLowerCase() === accountUser?.email?.toLowerCase()) {
      localItems.push(...readHistory(billingAccountHistoryKey(previous.id)));
    }
  } catch {}
  return localItems.filter(item => {
    if (!item?.id || existingIds.has(item.id)) return false;
    existingIds.add(item.id);
    return true;
  });
}

function refreshImportAction() {
  byId('accountImport').hidden = !accountUser || !unimportedGuestCalculations().length;
}

function updateAccountSession(session) {
  const user = session?.user ?? null;
  const changed = (accountUser?.id ?? null) !== (user?.id ?? null);
  accountUser = user;
  byId('accountBtn').classList.toggle('active', Boolean(user));
  byId('accountBtn').textContent = user ? 'Mon compte' : 'Connexion';
  byId('accountLoggedIn').hidden = !user;
  byId('accountLoggedOut').hidden = Boolean(user);
  byId('accountUserEmail').textContent = user?.email ?? '';
  if (changed) {
    accountStatus('');
    byId('accountEmail').value = '';
    resetAccountCode();
    activateBillingAccount(user?.id ?? null);
    setBillingSyncSession(accountClient, user?.id ?? null);
    byId('accountSyncStatus').textContent = '';
  }
  refreshImportAction();
}

async function sendAccountCode(event) {
  event.preventDefault();
  if (!accountClient || accountRequestPending) return;
  const email = byId('accountEmail').value.trim();
  if (!email) return;
  accountRequestPending = true;
  updateAccountActions();
  accountStatus('Envoi de l’e-mail…');
  try {
    const {error} = await accountClient.auth.signInWithOtp({
      email, options: {emailRedirectTo: location.origin + location.pathname}
    });
    if (error) throw error;
    if (accountUser) return;
    pendingEmail = email;
    byId('accountEmailStep').hidden = true;
    byId('accountCodeStep').hidden = false;
    byId('accountCode').focus();
    accountStatus('E-mail envoyé à ' + email + '. Recopie le code ou ouvre le lien dans ce même navigateur.');
  } catch (error) {
    accountStatus('Envoi impossible. ' + (error.message || 'Réessaie dans un instant.'), true);
  } finally {
    accountRequestPending = false;
    updateAccountActions();
  }
}

async function verifyAccountCode(event) {
  event.preventDefault();
  if (!pendingEmail || !accountClient || accountRequestPending) return;
  const token = byId('accountCode').value.trim();
  if (!/^\d{6,8}$/.test(token)) {
    accountStatus('Saisis le code reçu par e-mail.', true);
    return;
  }
  accountRequestPending = true;
  updateAccountActions();
  accountStatus('Vérification du code…');
  try {
    const {data, error} = await accountClient.auth.verifyOtp({email: pendingEmail, token, type: 'email'});
    if (error || !data.session) throw error || new Error();
    updateAccountSession(data.session);
  } catch {
    accountStatus('Code invalide ou expiré. Vérifie-le ou demande un nouveau code.', true);
  } finally {
    accountRequestPending = false;
    updateAccountActions();
  }
}

async function signOutAccount() {
  if (!accountClient || accountRequestPending) return;
  accountRequestPending = true;
  updateAccountActions();
  try {
    const {error} = await accountClient.auth.signOut({scope: 'local'});
    if (error) throw error;
    updateAccountSession(null);
    accountStatus('Déconnexion effectuée.');
  } catch {
    accountStatus('Déconnexion impossible. Réessaie dans un instant.', true);
  } finally {
    accountRequestPending = false;
    updateAccountActions();
  }
}

function importGuestCalculations() {
  if (!accountUser) return;
  const incoming = unimportedGuestCalculations();
  if (!incoming.length) return;
  const history = [...readHistory(), ...incoming].sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  if (!writeHistory(history)) return;
  renderHistory();
  refreshImportAction();
  accountStatus(incoming.length + (incoming.length === 1 ? ' calcul importé.' : ' calculs importés.'));
}

async function completeAccountLink() {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('code');
  const failed = url.searchParams.has('error') || hash.has('error');
  const legacyLink = hash.has('access_token');
  if (!code && !failed && !legacyLink) return;

  for (const parameter of ['code', 'error', 'error_code', 'error_description']) url.searchParams.delete(parameter);
  if (hash.has('error') || legacyLink) url.hash = '';
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  openAccountDialog();
  if (!code || failed || legacyLink) {
    accountStatus('Ce lien ne peut plus être utilisé. Demande un nouvel e-mail depuis ce navigateur.', true);
    return;
  }
  accountRequestPending = true;
  updateAccountActions();
  accountStatus('Vérification du lien…');
  try {
    const {data, error} = await accountClient.auth.exchangeCodeForSession(code);
    if (error || !data?.session) throw error || new Error();
    updateAccountSession(data.session);
    accountStatus('Connexion confirmée.');
  } catch {
    accountStatus('Lien expiré ou ouvert dans un autre navigateur. Demande un nouvel e-mail ici.', true);
  } finally {
    accountRequestPending = false;
    updateAccountActions();
  }
}

function initializeAccount() {
  const button = byId('accountBtn');
  if (!button) return;
  button.addEventListener('click', openAccountDialog);
  byId('accountEmailStep').addEventListener('submit', sendAccountCode);
  byId('accountCodeStep').addEventListener('submit', verifyAccountCode);
  byId('accountRetry').addEventListener('click', () => {
    resetAccountCode();
    accountStatus('');
    byId('accountEmail').focus();
  });
  byId('accountSignOut').addEventListener('click', signOutAccount);
  byId('accountImport').addEventListener('click', importGuestCalculations);
  updateAccountActions();
  const config = window.TARIFICATION_SUPABASE;
  if (!config?.url || !config.publishableKey) {
    accountStatus('La connexion indépendante sera disponible une fois le projet Supabase activé.');
    return;
  }
  if (!window.supabase) {
    accountStatus('Le service de connexion est indisponible. Recharge la page pour réessayer.', true);
    return;
  }
  try {
    accountClient = window.supabase.createClient(config.url, config.publishableKey, {
      auth: {storageKey: 'tarification-otp-v2', flowType: 'pkce', detectSessionInUrl: false}
    });
    accountClient.auth.onAuthStateChange((_event, session) => updateAccountSession(session));
    window.addEventListener('online', () => scheduleBillingSync());
    window.addEventListener('focus', () => scheduleBillingSync());
    updateAccountActions();
    completeAccountLink();
  } catch {
    accountStatus('Le service de connexion est indisponible. Recharge la page pour réessayer.', true);
  }
}
