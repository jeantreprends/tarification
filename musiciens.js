let nextMusicianGroupId = 1;

function readMusicianGroup(row) {
  const count = row.querySelector('.musician-count');
  const fee = row.querySelector('.musician-fee');
  return {
    musicians: Math.max(0, Math.round(count.valueAsNumber || 0)),
    feePerMusician: fee.value === '' ? DEFAULT_FEE_PER_MUSICIAN : Math.max(0, fee.valueAsNumber)
  };
}

function appendMusicianGroup(group, first = false) {
  const row = byId('musicianGroupTemplate').content.firstElementChild.cloneNode(true);
  const number = first ? 1 : ++nextMusicianGroupId;
  const suffix = first ? '' : '-' + number;
  row.setAttribute('aria-label', 'Groupe de musiciens ' + number);

  const count = row.querySelector('.musician-count');
  const fee = row.querySelector('.musician-fee');
  count.id = 'musicians' + suffix;
  fee.id = 'feePerMusician' + suffix;
  row.querySelector('.count-label').htmlFor = count.id;
  row.querySelector('.fee-label').htmlFor = fee.id;
  count.value = group.musicians;
  fee.value = group.feePerMusician ?? DEFAULT_FEE_PER_MUSICIAN;

  row.addEventListener('input', calculate);
  count.addEventListener('change', () => {
    count.value = readMusicianGroup(row).musicians;
    calculate();
  });
  for (const button of row.querySelectorAll('[data-step]')) {
    button.addEventListener('click', () => {
      count.value = Math.max(0, readMusicianGroup(row).musicians + Number(button.dataset.step));
      calculate();
    });
  }

  const edit = row.querySelector('.edit-fee');
  if (edit) {
    edit.id = 'feeEdit' + suffix;
    edit.setAttribute('aria-controls', fee.id);
    edit.addEventListener('click', () => {
      fee.readOnly = !fee.readOnly;
      if (fee.readOnly) fee.value = readMusicianGroup(row).feePerMusician;
      else fee.focus();
      edit.textContent = fee.readOnly ? 'Personnaliser le montant du cachet' : 'Terminer la modification';
      calculate();
    });
  }

  const remove = row.querySelector('.remove-group');
  remove.hidden = first;
  remove.addEventListener('click', () => {
    row.remove();
    byId('addMusicianGroup').focus();
    calculate();
  });

  byId('musicianGroups').append(row);
  return count;
}

function loadMusicianGroups(data = {musicians: 4}) {
  byId('musicianGroups').replaceChildren();
  nextMusicianGroupId = 1;
  appendMusicianGroup({musicians: data.musicians ?? 0, feePerMusician: data.feePerMusician}, true);
  for (const group of data.additionalMusicianGroups || []) appendMusicianGroup(group);
}

function initializeMusicianGroups() {
  loadMusicianGroups();
  byId('addMusicianGroup').addEventListener('click', () => {
    const count = appendMusicianGroup({musicians: 1});
    count.focus();
    count.select();
    calculate();
  });
}
