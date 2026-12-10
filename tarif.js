const rates = {'La courte Swing': 1200, 'La Swing tout-terrain': 1500, 'La complète du Swing': 1800};

function normalizeDiscountRate(value) {
  const rate = Number(value);
  return Number.isFinite(rate) ? Math.round(Math.min(100, Math.max(0, rate)) * 100) / 100 : 0;
}

function quoteAmounts(data) {
  const cents = amount => Math.round((Number(amount) || 0) * 100);
  const service = cents(data.formula === 'Autre' ? data.customRate : rates[data.formula]);
  const discountRate = data.discountEnabled ? normalizeDiscountRate(data.discountRate) : 0;
  const discount = Math.round(service * Math.round(discountRate * 100) / 10000);
  const travel = [
    {label: 'Essence + péages', cents: cents(data.cost4)},
    {label: 'Van', cents: cents(data.cost5)},
    {label: 'Trains', cents: cents(data.cost6)}
  ].filter(line => line.cents !== 0);
  const transport = travel.reduce((total, line) => total + line.cents, 0);
  const other = cents(data.cost7);
  const netService = service - discount;
  const total = netService + transport + other;
  return {service, discountRate, discount, netService, travel, transport, other, total,
    deposit: Math.round(total * 3 / 10000) * 1000};
}

function currentBillingData() {
  return {
    formula: byId('formula').value,
    customRate: numberValue('customRate'),
    discountEnabled: byId('discountEnabled').checked,
    discountRate: normalizeDiscountRate(numberValue('discountRate')),
    musicians: numberValue('musicians'),
    feePerMusician: currentFeePerMusician(),
    cost4: numberValue('cost4'),
    cost5: numberValue('cost5'),
    cost6: numberValue('cost6'),
    cost7: numberValue('cost7'),
    actual: numberValue('actual')
  };
}

function totalFromData(data) {
  return data ? quoteAmounts(data).total / 100 : 0;
}

function loadDiscount(data = {}) {
  byId('discountEnabled').checked = data.discountEnabled === true;
  byId('discountRate').value = normalizeDiscountRate(data.discountRate) || '';
}

function calculate() {
  const data = currentBillingData();
  const amounts = quoteAmounts(data);
  const costs = (amounts.transport + amounts.other) / 100;
  const fees = data.musicians * data.feePerMusician;
  const invoice = amounts.total / 100;
  const net = amounts.netService / 100;
  const margin = net - fees;
  const marginPct = invoice ? margin / invoice * 100 : 0;
  const realMargin = data.actual - costs - fees;
  const realMarginPct = data.actual ? realMargin / data.actual * 100 : 0;

  byId('discountField').hidden = !data.discountEnabled;
  byId('discountRow').hidden = !amounts.discountRate;
  byId('discountLabel').textContent = 'Remise (' + amounts.discountRate.toLocaleString('fr-FR') + ' %)';
  byId('discountAmount').textContent = euro(-amounts.discount / 100);
  byId('net').textContent = euro(amounts.service / 100);
  byId('costs').textContent = euro(costs);
  byId('expenseSummary').textContent = euro(costs);
  byId('fees').textContent = euro(fees);
  byId('invoice').textContent = euro(invoice);
  byId('margin').textContent = euro(margin);
  byId('marginPct').textContent = percent(marginPct);
  byId('realMargin').textContent = euro(realMargin);
  byId('realMarginPct').textContent = percent(realMarginPct);
  setSignedClass('margin', margin);
  setSignedClass('marginPct', marginPct);
  setSignedClass('realMargin', realMargin);
  setSignedClass('realMarginPct', realMarginPct);

  if (typeof updateSummaryTable === 'function') {
    updateSummaryTable({...data, net, realMargin, realMarginPct});
  }
}
