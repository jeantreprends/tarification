'use strict';

let billingSyncTimer;
let billingSyncSession;

function billingAccountHistoryKey(userId) {
  return HISTORY_KEY + ':account:' + userId;
}

function readBillingAccountStore(userId) {
  try {
    const stored = JSON.parse(localStorage.getItem(billingAccountHistoryKey(userId)) || 'null');
    if (Array.isArray(stored)) {
      const items = stored.filter(item => item?.id);
      const pending = items.map(item => ({
        calculation_id: item.id, payload: item, modified_at: 0, mutation_id: 'local:' + item.id
      }));
      return {items, pending, lastModifiedAt: 0};
    }
    if (Array.isArray(stored?.items) && Array.isArray(stored.pending)) return stored;
  } catch {}
  return {items: [], pending: [], lastModifiedAt: 0};
}

function writeBillingAccountHistory(items) {
  const userId = billingAccountId;
  const state = readBillingAccountStore(userId);
  const pending = new Map(state.pending.map(change => [change.calculation_id, change]));
  const before = new Map(state.items.map(item => [item.id, item]));
  const after = new Map(items.map(item => [item.id, item]));
  const modifiedAt = Math.max(Date.now(), state.lastModifiedAt + 1);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const item = after.get(id) ?? null;
    if (JSON.stringify(before.get(id) ?? null) === JSON.stringify(item)) continue;
    pending.set(id, {
      calculation_id: id, payload: item, modified_at: modifiedAt, mutation_id: crypto.randomUUID()
    });
  }
  localStorage.setItem(billingAccountHistoryKey(userId), JSON.stringify({
    items, pending: [...pending.values()], lastModifiedAt: modifiedAt
  }));
  scheduleBillingSync();
}

function setBillingSyncSession(client, userId) {
  billingSyncSession?.abort.abort();
  billingSyncSession = userId ? {client, userId, abort: new AbortController(), running: false} : null;
  scheduleBillingSync();
}

function scheduleBillingSync(delay = 0) {
  clearTimeout(billingSyncTimer);
  if (billingSyncSession) billingSyncTimer = setTimeout(synchronizeBillingHistory, delay);
}

async function synchronizeBillingHistory() {
  const session = billingSyncSession;
  if (!session || session.running) return;
  const {client, userId, abort} = session;
  const status = byId('accountSyncStatus');
  session.running = true;
  status.textContent = 'Synchronisation…';
  let delay = 30000;
  try {
    const sent = readBillingAccountStore(userId).pending;
    for (let offset = 0; offset < sent.length; offset += 100) {
      if (abort.signal.aborted) return;
      const changes = sent.slice(offset, offset + 100);
      const {error} = await client.rpc('tarification_sync_changes', {changes}).abortSignal(abort.signal);
      if (error) throw error;
    }
    const remote = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const {data, error} = await client.from('tarification_calculations')
        .select('calculation_id,payload,modified_at')
        .eq('user_id', userId).order('calculation_id')
        .range(offset, offset + pageSize - 1).abortSignal(abort.signal);
      if (error) throw error;
      remote.push(...data);
      if (data.length < pageSize || abort.signal.aborted) break;
    }
    if (abort.signal.aborted) return;
    const current = readBillingAccountStore(userId);
    const sentIds = new Set(sent.map(change => change.mutation_id));
    const pending = current.pending.filter(change => !sentIds.has(change.mutation_id));
    const pendingIds = new Set(pending.map(change => change.calculation_id));
    const items = new Map(current.items.map(item => [item.id, item]));
    let lastModifiedAt = current.lastModifiedAt;
    for (const row of remote) {
      lastModifiedAt = Math.max(lastModifiedAt, Number(row.modified_at));
      if (pendingIds.has(row.calculation_id)) continue;
      if (row.payload) items.set(row.calculation_id, row.payload);
      else items.delete(row.calculation_id);
    }
    localStorage.setItem(billingAccountHistoryKey(userId), JSON.stringify({
      pending, lastModifiedAt,
      items: [...items.values()].sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))
    }));
    renderHistory();
    refreshImportAction();
    status.textContent = pending.length ? 'Modifications en attente de synchronisation.' : 'Historique synchronisé.';
    if (pending.length) delay = 0;
  } catch {
    if (!abort.signal.aborted) status.textContent = 'Synchronisation indisponible. Les calculs sont conservés sur cet appareil.';
  } finally {
    session.running = false;
    if (billingSyncSession === session) scheduleBillingSync(delay);
  }
}
