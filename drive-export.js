'use strict';

const documentDriveScope = 'https://www.googleapis.com/auth/drive.file';
const documentDriveFolderType = 'application/vnd.google-apps.folder';
let documentDriveLibraries;
let documentDriveReady = false;
let documentDriveToken;
let documentDriveBusy = false;

function loadDocumentDriveScript(src, isLoaded) {
  if (isLoaded()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error('Google Drive est temporairement indisponible.'));
    };
    document.head.append(script);
  });
}

function prepareDocumentDrive() {
  if (!documentDriveLibraries) {
    documentDriveLibraries = Promise.all([
      loadDocumentDriveScript('https://accounts.google.com/gsi/client', () => Boolean(window.google?.accounts?.oauth2)),
      loadDocumentDriveScript('https://apis.google.com/js/api.js', () => Boolean(window.gapi))
        .then(() => new Promise((resolve, reject) => window.gapi.load('picker', {
          callback: resolve,
          onerror: () => reject(new Error('Le sélecteur de dossiers Google Drive est indisponible.')),
          timeout: 10000,
          ontimeout: () => reject(new Error('Le sélecteur de dossiers Google Drive met trop de temps à répondre.'))
        })))
    ]).then(() => { documentDriveReady = true; }).catch(() => { documentDriveLibraries = undefined; });
  }
}

function documentDriveAccessToken(config) {
  if (documentDriveToken?.expiresAt > Date.now()) return Promise.resolve(documentDriveToken.value);
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: documentDriveScope,
      include_granted_scopes: false,
      callback: response => {
        if (!response.access_token || !window.google.accounts.oauth2.hasGrantedAllScopes(response, documentDriveScope)) {
          reject(new Error('L’accès à Google Drive n’a pas été autorisé.'));
          return;
        }
        documentDriveToken = {value: response.access_token, expiresAt: Date.now() + Number(response.expires_in) * 1000 - 30000};
        resolve(documentDriveToken.value);
      },
      error_callback: () => reject(new Error('La fenêtre Google a été fermée ou bloquée.'))
    });
    client.requestAccessToken({prompt: documentDriveToken ? '' : 'select_account'});
  });
}

function pickDocumentDriveFolder(config, token, destination) {
  const picker = window.google.picker;
  const view = new picker.DocsView(picker.ViewId.FOLDERS)
    .setIncludeFolders(true)
    .setSelectFolderEnabled(true)
    .setMimeTypes(documentDriveFolderType);
  return new Promise(resolve => {
    new picker.PickerBuilder()
      .setAppId(config.projectNumber)
      .setDeveloperKey(config.apiKey)
      .setOAuthToken(token)
      .setOrigin(window.location.origin)
      .setTitle('Autoriser le dossier « ' + destination.name + ' »')
      .setSelectableMimeTypes(documentDriveFolderType)
      .addView(view)
      .setCallback(result => {
        if (result.action === picker.Action.CANCEL) resolve(null);
        if (result.action !== picker.Action.PICKED) return;
        const folder = result.docs?.[0];
        resolve(folder?.id ? {id: folder.id, name: folder.name || 'Google Drive', resourceKey: folder.resourceKey || ''} : null);
      })
      .build()
      .setVisible(true);
  });
}

function documentDriveFolderKey(isInvoice) {
  return billingStorageKey(isInvoice ? 'tarification-drive-factures-v1' : 'tarification-drive-devis-v1');
}

function readDocumentDriveFolder(key) {
  try {
    const folder = JSON.parse(localStorage.getItem(key) || 'null');
    return typeof folder?.id === 'string' && /^[\w-]+$/.test(folder.id) ? folder : null;
  } catch { return null; }
}

async function uploadDocumentDrivePdf(file, folder, token) {
  const boundary = 'cds_' + crypto.randomUUID();
  const headers = {Authorization: 'Bearer ' + token, 'Content-Type': 'multipart/related; boundary=' + boundary};
  if (folder.resourceKey) headers['X-Goog-Drive-Resource-Keys'] = folder.id + '/' + folder.resourceKey;
  const metadata = JSON.stringify({name: file.filename, mimeType: 'application/pdf', parents: [folder.id]});
  const body = new Blob([
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + metadata + '\r\n',
    '--' + boundary + '\r\nContent-Type: application/pdf\r\n\r\n', file.bytes, '\r\n--' + boundary + '--\r\n'
  ]);
  const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink,modifiedTime', {
    method: 'POST', headers, body
  });
  if (response.status === 401) {
    documentDriveToken = undefined;
    throw new Error('L’autorisation Google a expiré. Clique de nouveau sur Enregistrer sur le Drive.');
  }
  if (response.status === 403 || response.status === 404) {
    throw new Error('Google Drive refuse l’écriture dans ce dossier. Vérifie tes droits ou sélectionne le dossier de nouveau.');
  }
  if (!response.ok) throw new Error('Google Drive n’a pas confirmé l’enregistrement du PDF.');
  return response.json();
}

async function useDocumentDrive(isInvoice, chooseOnly = false) {
  if (documentDriveBusy) return;
  const status = byId(isInvoice ? 'invoiceStatus' : 'quoteStatus');
  const config = window.TARIFICATION_DRIVE;
  if (!config?.clientId || !config?.projectNumber || !config?.apiKey) {
    status.textContent = 'L’enregistrement Drive attend la configuration Google Cloud.';
    return;
  }
  if (!documentDriveReady) {
    prepareDocumentDrive();
    status.textContent = 'Le sélecteur Drive se charge. Réessaie dans un instant.';
    return;
  }
  if (!chooseOnly && !byId('quoteForm').reportValidity()) return;
  const key = documentDriveFolderKey(isInvoice);
  const button = byId(isInvoice ? 'invoiceDriveSave' : 'quoteDriveSave');
  documentDriveBusy = true;
  button.disabled = true;
  status.textContent = 'Connexion à Google Drive…';
  try {
    const token = await documentDriveAccessToken(config);
    if (key !== documentDriveFolderKey(isInvoice)) return;
    const destination = isInvoice
      ? {id: '1NzzjLalouGDCaMiJH-Hu1Q29lx26UVwD', name: 'Factures'}
      : {id: '1iS9iDazdrfMOsRLb8zdquuuq0bw8qnfG', name: 'Devis'};
    const cached = readDocumentDriveFolder(key);
    let folder = cached?.id === destination.id ? cached : destination;
    const headers = {Authorization: 'Bearer ' + token};
    if (folder.resourceKey) headers['X-Goog-Drive-Resource-Keys'] = folder.id + '/' + folder.resourceKey;
    const acces = await fetch('https://www.googleapis.com/drive/v3/files/' + destination.id + '?supportsAllDrives=true&fields=id,trashed,capabilities(canAddChildren)', {headers});
    if (acces.status === 401) { documentDriveToken = undefined; throw new Error('Reconnecte Google Drive pour enregistrer le PDF.'); }
    if (!acces.ok && ![403,404].includes(acces.status)) throw new Error('Google Drive est indisponible. Réessaie dans un instant.');
    if (acces.ok) {
      const infos = await acces.json();
      if (infos.trashed || !infos.capabilities?.canAddChildren) throw new Error('Le dossier « ' + destination.name + ' » doit être accessible en écriture.');
    } else {
      status.textContent = 'Autorise le dossier « ' + destination.name + ' » dans Google Drive.';
      folder = await pickDocumentDriveFolder(config, token, destination);
      if (key !== documentDriveFolderKey(isInvoice)) return;
      if (!folder) {
        status.textContent = 'Sélection du dossier annulée.';
        return;
      }
      if (folder.id !== destination.id) throw new Error('Sélectionne le dossier « ' + destination.name + ' » des Corsaires pour continuer.');
      try { localStorage.setItem(key, JSON.stringify(folder)); } catch {}
    }
    if (chooseOnly) {
      status.textContent = 'Dossier autorisé · ' + folder.name;
      return;
    }
    const clientEmail = byId('quoteEmail').value.trim();
    await downloadBillingDocument(isInvoice, async file => {
      if (key !== documentDriveFolderKey(isInvoice)) return;
      status.textContent = 'Enregistrement sur Google Drive…';
      try {
        const saved = await uploadDocumentDrivePdf(file, folder, token);
        if (key !== documentDriveFolderKey(isInvoice)) return;
        status.textContent = 'PDF enregistré dans « ' + folder.name + ' ». ';
        if (typeof saved.id === 'string' && /^[\w-]+$/.test(saved.id)) {
          const link = document.createElement('a');
          link.href = 'https://drive.google.com/open?id=' + encodeURIComponent(saved.id);
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'Ouvrir dans Drive';
          status.append(link);
          if (!isInvoice && typeof afficherPremierDevis === 'function') {
            const preparer = document.createElement('button');
            preparer.type='button';
            preparer.className='button secondary';
            preparer.textContent='Préparer l’envoi de ce devis';
            preparer.onclick=()=>afficherPremierDevis({fichier:saved.id,version:Date.parse(saved.modifiedTime),nom:file.filename,email:clientEmail});
            status.append(' ',preparer);
          }
        }
      } catch (error) {
        if (key === documentDriveFolderKey(isInvoice)) status.textContent = error.message || 'L’enregistrement Drive a échoué.';
      }
    });
  } catch (error) {
    if (key === documentDriveFolderKey(isInvoice)) status.textContent = error.message || 'Google Drive est indisponible.';
  } finally {
    button.disabled = false;
    documentDriveBusy = false;
  }
}

function initializeDocumentDrive() {
  byId('quoteDriveSave').addEventListener('click', () => useDocumentDrive(false));
  byId('invoiceDriveSave').addEventListener('click', () => useDocumentDrive(true));
  byId('quoteDriveFolder').addEventListener('click', () => useDocumentDrive(false, true));
  byId('invoiceDriveFolder').addEventListener('click', () => useDocumentDrive(true, true));
  const config = window.TARIFICATION_DRIVE;
  if (config?.clientId && config?.projectNumber && config?.apiKey) prepareDocumentDrive();
}
