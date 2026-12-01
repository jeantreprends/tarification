// Mobile Gmail integration. Access tokens live only in this frame.
const suiviMobile = (() => {
  const compte = 'corsaires.swing@gmail.com';
  const dossierDevis = '1iS9iDazdrfMOsRLb8zdquuuq0bw8qnfG';
  const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me/';
  const drive = 'https://www.googleapis.com/drive/v3/files';
  const scopes = ['gmail.readonly','gmail.compose','drive.file'].map(s=>'https://www.googleapis.com/auth/'+s).join(' ');
  let token = '', expiry = 0;
  const refuse = message => { throw new Error(message); };
  async function api(url, options = {}, binary = false) {
    if (!token || Date.now() >= expiry) refuse('Reconnecte Gmail pour continuer.');
    const res = await fetch(url, {...options, headers:{...options.headers, Authorization:'Bearer '+token}});
    if (!res.ok) {
      const detail = (await res.json().catch(()=>({}))).error;
      if(detail?.status === 'PERMISSION_DENIED' && /disabled|not been used/i.test(detail.message)) refuse('Active Gmail API dans le projet Google Cloud Tarification Corsaires, puis reconnecte Gmail.');
      refuse(detail?.message || 'Google a refusé la demande ('+res.status+').');
    }
    return binary ? res.arrayBuffer() : res.json();
  }
  function connecter() {
    return new Promise((resolve,reject)=>{
      if(!window.google?.accounts?.oauth2) return reject(new Error('La connexion Google est en cours de chargement. Réessaie dans un instant.'));
      const client=google.accounts.oauth2.initTokenClient({client_id:window.TARIFICATION_DRIVE.clientId,scope:scopes,hint:compte,
        error_callback:()=>reject(new Error('Connexion interrompue. Touche Connecter le suivi Gmail pour réessayer.')),
        callback:async r=>{
          try {
            if(!r.access_token) refuse(r.error_description || 'Accès Gmail refusé.');
            token=r.access_token; expiry=Date.now()+Number(r.expires_in)*1000;
            if((await api(gmail+'profile')).emailAddress.toLowerCase()!==compte) refuse('Sélectionne le compte '+compte+'.');
            resolve();
          } catch(e){ token=''; reject(e); }
        }});
      client.requestAccessToken({prompt:'select_account'});
    });
  }
  async function pages(url, params, key) {
    const query = new URLSearchParams(params), rows=[];
    let page;
    do {
      page=await api(url+'?'+query);
      rows.push(...(page[key]||[]));
      if(page.nextPageToken) query.set('pageToken',page.nextPageToken);
    } while(page.nextPageToken);
    return rows;
  }
  const header=(m,key)=>m.payload.headers.find(h=>h.name.toLowerCase()===key)?.value||'';
  const emails=s=>[...new Set((s.match(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig)||[]).map(x=>x.toLowerCase()))];
  function texteMessage(part) {
    if (!part || part.filename) return '';
    const type = part.mimeType;
    if (type?.startsWith('multipart/')) {
      const parts = part.parts || [];
      if (type === 'multipart/alternative') {
        const plain = parts.find(p => p.mimeType === 'text/plain');
        return texteMessage(plain) || parts.map(texteMessage).find(Boolean) || '';
      }
      return parts.map(texteMessage).filter(Boolean).join('\n\n');
    }
    if (!['text/plain', 'text/html'].includes(type) || !part.body?.data) return '';
    const bytes = Uint8Array.from(atob(part.body.data.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
    const contentType = part.headers?.find(h => h.name.toLowerCase() === 'content-type')?.value || '';
    const charset = contentType.match(/charset=["']?([^;"'\s]+)/i)?.[1];
    let decoder;
    try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
    const source = decoder.decode(bytes);
    if (type === 'text/plain') return source.trim();
    const template = document.createElement('template');
    template.innerHTML = source;
    template.content.querySelectorAll('script,style,head,title,iframe,object,svg').forEach(el => el.remove());
    template.content.querySelectorAll('br,p,div,li,tr,blockquote').forEach(el => el.append('\n'));
    return template.content.textContent.trim();
  }
  async function fil(id, historique = false) {
    const t=await api(gmail+'threads/'+encodeURIComponent(id)+(historique ? '?format=full' : '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Reply-To&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Message-ID&metadataHeaders=References'));
    const m=t.messages.filter(x=>!x.labelIds?.includes('DRAFT')).at(-1);
    if(!m) refuse('Aucun message envoyé ou reçu dans cette conversation.');
    const sent=m.labelIds?.includes('SENT');
    const contacts=emails(sent?header(m,'to')+', '+header(m,'cc'):(header(m,'reply-to')||header(m,'from'))).filter(x=>x!==compte);
    const messages = historique ? t.messages.filter(x => !x.labelIds?.includes('DRAFT')).map(x => ({
      auteur: header(x,'from'), date: Number(x.internalDate),
      texte: texteMessage(x.payload) || x.snippet || 'Message sans texte.'
    })).sort((a,b) => a.date-b.date) : undefined;
    return {messages,id:t.id,filId:t.id,sujet:header(m,'subject'),contact:contacts.length===1?contacts[0]:'',dernier:m.id,date:Number(m.internalDate),brouillon:t.messages.some(x=>x.labelIds?.includes('DRAFT')),message:m};
  }
  async function lister() {
    const labels=(await api(gmail+'labels')).labels, rows=new Map();
    for(const [name,groupe] of [['Prestas/A relancer','À relancer'],['Prestas/Pas de réponse','Pas de réponse']]){
      const label=labels.find(l=>l.name===name);
      if(!label) continue;
      const ids=await pages(gmail+'threads',{labelIds:label.id,maxResults:'100'},'threads');
      for(let i=0;i<ids.length;i+=5){
        const batch=await Promise.all(ids.slice(i,i+5).map(x=>fil(x.id)));
        for(const f of batch)rows.set(f.id,{...f,groupe});
      }
    }
    return [...rows.values()].sort((a,b)=>b.date-a.date);
  }
  async function rechercher(email){
    if(emails(email)[0]!==email.toLowerCase())refuse('Vérifie l’adresse du client.');
    const ids=await pages(gmail+'threads',{q:'{from:'+email+' to:'+email+'}',maxResults:'100'},'threads');
    const rows=[];
    for(let i=0;i<ids.length;i+=5)rows.push(...await Promise.all(ids.slice(i,i+5).map(x=>fil(x.id))));
    return rows.filter(x=>x.contact===email.toLowerCase()).sort((a,b)=>b.date-a.date);
  }
  const fileFields='id,name,modifiedTime,parents,mimeType,trashed';
  async function fichiers(){
    const rows=await pages(drive,{q:"'"+dossierDevis+"' in parents and mimeType='application/pdf' and trashed=false",fields:'nextPageToken,files('+fileFields+')',orderBy:'modifiedTime desc'},'files');
    return rows.map(x=>({id:x.id,nom:x.name,depot:Date.parse(x.modifiedTime),version:Date.parse(x.modifiedTime),url:'https://drive.google.com/open?id='+x.id}));
  }
  function base64(bytes){
    let s='';
    for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(s);
  }
  const encode=s=>base64(new TextEncoder().encode(s));
  const single=s=>s.replace(/[\r\n]+/g,' ').trim();
  async function preparer(p) {
    const email=(p.email||p.contact||'').toLowerCase();
    if(emails(email)[0]!==email || !p.texte?.trim())refuse('Vérifie le destinataire et le texte.');
    let subject='Devis – Les Corsaires du Swing', reply=[];
    if(p.fil){
      const f=await fil(p.fil);
      if(f.contact!==email || f.dernier!==p.dernier || f.brouillon)refuse('La conversation a changé ou contient un brouillon. Rouvre-la.');
      subject=f.sujet;
      const msgId=single(header(f.message,'message-id'));
      if(!msgId)refuse('Impossible de rattacher le brouillon à cette conversation.');
      reply=['In-Reply-To: '+msgId,'References: '+single(header(f.message,'references')+' '+msgId)];
    }
    const body=['Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',encode(p.texte)];
    const lines=['To: '+email,'Subject: =?UTF-8?B?'+encode(single(subject))+'?=',...reply,'MIME-Version: 1.0'];
    if(p.type==='devis'||p.email){
      if(!p.valide || !p.fichier)refuse('Vérifie le PDF, le montant et les frais.');
      const url=drive+'/'+encodeURIComponent(p.fichier);
      const f=await api(url+'?fields='+fileFields);
      if(f.trashed || !f.parents?.includes(dossierDevis) || f.mimeType!=='application/pdf' || Date.parse(f.modifiedTime)!==p.version)refuse('Le devis a changé. Vérifie à nouveau le PDF.');
      const boundary='cds_'+crypto.randomUUID();
      const data=base64(new Uint8Array(await api(url+'?alt=media',{},true)));
      lines.push('Content-Type: multipart/mixed; boundary="'+boundary+'"','','--'+boundary,...body,'--'+boundary,'Content-Type: application/pdf',"Content-Disposition: attachment; filename*=UTF-8''"+encodeURIComponent(f.name).replace(/'/g,'%27'),'Content-Transfer-Encoding: base64','',data.replace(/.{1,76}/g,'$&\r\n'),'--'+boundary+'--');
    } else lines.push(...body);
    const raw=encode(lines.join('\r\n')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    const d=await api(gmail+'drafts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:{raw,threadId:p.fil||undefined}})});
    return d.message.threadId;
  }
  const actions={listerSuivi:lister,ouvrirSuivi:id=>fil(id,true),listerDevisSuivi:fichiers,rechercherFilsDevis:rechercher,preparerPremierDevis:preparer,preparerSuivi:async p=>({filId:await preparer(p),message:'Brouillon préparé dans Gmail.'})};
  return {connecter,run:(nom,...args)=>actions[nom](...args)};
})();