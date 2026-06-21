/*
 * app.js — ページ1（残債シミュレーション）のDOM配線
 *
 * storage.js / calc.js に依存。入力変更で即座に再計算し、グラフ・カードを更新、
 * localStorage に保存する。
 */
(function () {
  'use strict';

  const { storage, calc, compareStore } = window.HomeLoan;

  // ───────── ローンタイプ別の表示設定 ─────────
  const LOAN_TYPE_CONFIG = {
    variable: { label: '現在の金利（変動）',   defaultRate: 1.3, sub: '※ 2026年6月時点の主要行目安', hasScenario: true },
    '10yr':   { label: '当初10年固定金利',     defaultRate: 2.5, sub: '※ 10年経過後は変動金利に移行', hasScenario: true },
    fixed:    { label: '全期間固定金利',       defaultRate: 3.3, sub: '※ 金利は返済終了まで変動しません', hasScenario: false },
  };

  const SCENARIO_DESC = {
    good: '【低金利維持】当初の低金利が継続する想定（金利は据え置き）',
    mid:  '【緩やか上昇】5年ごとに0.5%ずつ上昇し、最終的に当初+1.5%で頭打ちと想定',
    bad:  '【大幅上昇】1年ごとに0.5%上昇、当初+3.0%まで上昇。返済額の頭打ち（125%ルール）で元本が減りにくくなる想定',
  };

  const PAYRULE_SUB = {
    standard: '※ 5年ルール・125%ルールで返済額の急増を緩和（未払利息が発生しうる）',
    none: '※ 半年ごとに返済額を即時見直し。金利上昇が早く反映される（未払利息は生じにくい）',
  };

  // ───────── 要素参照 ─────────
  const el = {
    typeMansion: document.getElementById('type-mansion'),
    typeHouse: document.getElementById('type-house'),
    price: document.getElementById('price-input'),
    mansionNote: document.getElementById('mansion-note'),
    buildingField: document.getElementById('building-field'),
    building: document.getElementById('building-input'),
    landSub: document.getElementById('land-sub'),
    downPayment: document.getElementById('downpayment-input'),
    loanAmount: document.getElementById('loanamount-input'),
    rateLabel: document.getElementById('rate-label'),
    rate: document.getElementById('rate-input'),
    rateSub: document.getElementById('rate-sub'),
    scenarioSection: document.getElementById('scenario-section'),
    scenarioDesc: document.getElementById('scenario-desc'),
    payRuleSection: document.getElementById('payrule-section'),
    payRuleSub: document.getElementById('payrule-sub'),
    loanYears: document.getElementById('loanyears-input'),
    currentYear: document.getElementById('currentyear-input'),
    cardBalance: document.getElementById('card-balance'),
    cardBalanceSub: document.getElementById('card-balance-sub'),
    cardPrice: document.getElementById('card-price'),
    cardGap: document.getElementById('card-gap'),
    cardGapSub: document.getElementById('card-gap-sub'),
    cardPayment: document.getElementById('card-payment'),
    cardPaymentSub: document.getElementById('card-payment-sub'),
    cardGain: document.getElementById('card-gain'),
    cardGainSub: document.getElementById('card-gain-sub'),
    legend: document.getElementById('chart-legend'),
    paymentTableBody: document.getElementById('payment-table-body'),
    annualPrepay: document.getElementById('annual-prepay-input'),
    lumpList: document.getElementById('lump-list'),
    lumpAdd: document.getElementById('lump-add'),
  };

  // 一時金の繰上返済（行UI）
  const LUMP_DEFAULT = { year: 10, amount: 100 };
  function lumpRowHTML(lp) {
    return `<div class="lump-row">
      <div class="input-wrap"><input type="number" class="lump-year" value="${lp.year}" min="1" max="50" step="1"><span class="unit">年目</span></div>
      <div class="input-wrap"><input type="number" class="lump-amount" value="${lp.amount}" min="0" max="10000" step="10"><span class="unit">万円</span></div>
      <button type="button" class="lump-del" aria-label="削除">×</button>
    </div>`;
  }
  function renderLumps() {
    el.lumpList.innerHTML = (state.lumpPrepays || []).map(lumpRowHTML).join('');
  }
  function readLumps() {
    return [...el.lumpList.querySelectorAll('.lump-row')].map((row) => ({
      year: clamp(Math.round(Number(row.querySelector('.lump-year').value) || 0), 1, 50),
      amount: Math.max(0, Number(row.querySelector('.lump-amount').value) || 0),
    })).filter((lp) => lp.amount > 0);
  }

  // 現在の状態（メモリ上の単一の情報源。storage と同期）
  let state = storage.loadState();
  // グラフの「現在」縦線プラグインが参照する値
  let currentYearLineX = state.currentYear;

  // ───────── ユーティリティ ─────────
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmt = (v) => Math.round(v).toLocaleString();
  const yen = (v) => `${fmt(v)}<span style="font-size:1rem;font-weight:600;">万円</span>`;

  // ───────── Chart.js ─────────
  Chart.register({
    id: 'currentYearLine',
    afterDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!chartArea) return;
      const xPos = scales.x.getPixelForValue(currentYearLineX);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#888';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xPos, chartArea.top);
      ctx.lineTo(xPos, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#888';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText('現在', xPos + 4, chartArea.top + 14);
      ctx.restore();
    },
  });

  const chart = new Chart(document.getElementById('mainChart').getContext('2d'), {
    type: 'line',
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${fmt(c.parsed.y)} 万円`,
          },
        },
      },
      scales: {
        x: {
          ticks: { maxTicksLimit: 8, font: { size: 11 }, color: '#999' },
          grid: { color: 'rgba(0,0,0,0.04)' },
        },
        y: {
          min: 0,
          ticks: { callback: (v) => `${v.toLocaleString()}万`, font: { size: 11 }, color: '#999' },
          grid: { color: 'rgba(0,0,0,0.06)' },
        },
      },
    },
  });

  // ───────── 残債シミュレーション（シナリオ別）の構築 ─────────
  function simFor(scenario) {
    return calc.simulateLoan({
      loanAmount: state.loanAmount,
      initialRate: state.rate,
      years: state.loanYears,
      loanType: state.loanType,
      scenario,
      paymentRule: state.paymentRule,
      annualPrepay: state.annualPrepay,
      lumpPrepays: state.lumpPrepays,
      prepayMode: state.prepayMode,
    });
  }

  function buildDatasets(series, price) {
    const isVariable = state.loanType !== 'fixed';
    const sets = [];

    if (isVariable) {
      const defs = [
        { key: 'good', color: '#27ae60', label: 'ローン残債（低金利維持）', data: series.good },
        { key: 'mid',  color: '#4a6fa5', label: 'ローン残債（緩やか上昇）', data: series.mid },
        { key: 'bad',  color: '#e74c3c', label: 'ローン残債（大幅上昇）',   data: series.bad },
      ];
      defs.forEach((d) => {
        const active = state.scenario === d.key;
        sets.push({
          label: d.label, data: d.data, borderColor: d.color,
          borderWidth: active ? 3 : 1.5,
          borderDash: active ? [] : [4, 4],
          fill: false, tension: 0.3, pointRadius: 0, pointHoverRadius: 5,
          order: active ? 1 : 3,
        });
      });
    } else {
      sets.push({
        label: 'ローン残債（固定金利）', data: series.fixed, borderColor: '#4a6fa5',
        borderWidth: 3, fill: false, tension: 0.3, pointRadius: 0, pointHoverRadius: 5,
      });
    }

    sets.push({ label: '物件価格（標準）',     data: price.normal, borderColor: '#f39c12', borderWidth: 2.5, fill: false, tension: 0.3, pointRadius: 0, pointHoverRadius: 5 });
    sets.push({ label: '物件価格（下落ケース）', data: price.down,   borderColor: '#c0392b', borderWidth: 2, borderDash: [6, 4], fill: false, tension: 0.3, pointRadius: 0, pointHoverRadius: 5 });
    sets.push({ label: '物件価格（上昇ケース）', data: price.up,     borderColor: '#16a085', borderWidth: 2, borderDash: [6, 4], fill: false, tension: 0.3, pointRadius: 0, pointHoverRadius: 5 });
    return sets;
  }

  function buildLegend() {
    const isVariable = state.loanType !== 'fixed';
    const items = [];
    if (isVariable) {
      [
        { color: '#27ae60', label: 'ローン残債（低金利維持）', key: 'good' },
        { color: '#4a6fa5', label: 'ローン残債（緩やか上昇）', key: 'mid' },
        { color: '#e74c3c', label: 'ローン残債（大幅上昇）',   key: 'bad' },
      ].forEach((i) => {
        const active = state.scenario === i.key;
        items.push({ color: i.color, label: i.label, dashed: !active, bold: active, dim: !active });
      });
    } else {
      items.push({ color: '#4a6fa5', label: 'ローン残債（固定金利）', dashed: false, bold: true });
    }
    items.push({ color: '#f39c12', label: '物件価格（標準）',     dashed: false });
    items.push({ color: '#c0392b', label: '物件価格（下落ケース）', dashed: true });
    items.push({ color: '#16a085', label: '物件価格（上昇ケース）', dashed: true });

    el.legend.innerHTML = items.map((i) => `
      <div class="legend-item" style="opacity:${i.dim ? 0.5 : 1}">
        <div style="width:28px;height:0;border-top:3px ${i.dashed ? 'dashed' : 'solid'} ${i.color};border-radius:2px;"></div>
        <span style="font-weight:${i.bold ? 700 : 400}">${i.label}</span>
      </div>`).join('');
  }

  // ───────── カード更新 ─────────
  function updateCards(selectedLoanSeries, price) {
    const s = calc.summaryAt(state.currentYear, selectedLoanSeries, price.normal);
    const scenarioLabel = state.loanType === 'fixed'
      ? '固定金利'
      : ({ good: '低金利維持', mid: '緩やか上昇', bad: '大幅上昇' })[state.scenario];

    el.cardBalance.querySelector('.card-value').innerHTML = yen(s.balance);
    el.cardBalanceSub.textContent = `${state.currentYear}年目時点（${scenarioLabel}）`;

    el.cardPrice.querySelector('.card-value').innerHTML = yen(s.price);

    const gapValueEl = el.cardGap.querySelector('.card-value');
    const sign = s.gap >= 0 ? '+' : '−';
    gapValueEl.innerHTML = `${sign}${yen(Math.abs(s.gap))}`;
    el.cardGap.className = 'card ' + (s.gap >= 0 ? 'safe' : 'danger');
    el.cardGapSub.textContent = s.gap >= 0
      ? '今売れば残債を上回る'
      : 'アンダーウォーター（売却に持ち出し）';
  }

  // 月々の返済額カード（円表示）。変動で改定があれば当初額も併記。
  function updatePaymentCard(paymentSeries) {
    const lastIdx = paymentSeries.length - 1;
    const cy = clamp(state.currentYear, 0, lastIdx);
    const current = paymentSeries[cy] * 10000;   // 万円 → 円
    const initial = paymentSeries[0] * 10000;
    el.cardPayment.querySelector('.card-value').innerHTML =
      `${fmt(current)}<span style="font-size:1rem;font-weight:600;">円</span>`;
    const changed = Math.round(current) !== Math.round(initial);
    el.cardPaymentSub.textContent = changed
      ? `当初 ${fmt(initial)}円 → ${state.currentYear}年目`
      : (state.loanType === 'fixed' ? '全期間一定' : '当初から変わらず');
  }

  // もらえるお金カード（②で設定した条件 × 現在の残債カーブから算出）
  function updateGainCard(selectedLoanSeries) {
    const c = compareStore.load();
    const g = calc.gains({
      balanceSeries: selectedLoanSeries,
      H: state.loanYears,
      newused: c.newused, performance: c.performance, household: c.household, borrow: c.borrow,
      incomeMain: c.incomeMain, incomeSpouse: c.incomeSpouse, kyutou: c.kyutou,
      buildingTax: c.buildingTax, propertyType: state.propertyType, ratioMain: c.mainRatio / 100,
    });
    el.cardGain.querySelector('.card-value').innerHTML = yen(g.gainTotal);
    el.cardGainSub.textContent =
      `控除${fmt(g.dedTotal)}・補助${fmt(g.subTotal)}・固資${fmt(g.ptaxTotal)}（万円）`;
  }

  // 返済額の推移テーブル（返済額が変わるタイミングごとに1行）
  function buildPaymentTable(paymentSeries) {
    const N = paymentSeries.length; // 年数
    const initial = paymentSeries[0] * 10000;
    const scenarioForRate = state.loanType === 'fixed' ? 'mid' : state.scenario;

    // 連続する同額をまとめて区間化
    const rows = [];
    let start = 0;
    for (let y = 1; y <= N; y++) {
      const ended = y === N ||
        Math.round(paymentSeries[y] * 10000) !== Math.round(paymentSeries[start] * 10000);
      if (ended) {
        const payYen = paymentSeries[start] * 10000;
        const rate = calc.annualRateAt(start * 12, {
          initialRate: state.rate, loanType: state.loanType, scenario: scenarioForRate,
        });
        rows.push({ start, end: y - 1, payYen, rate, ratio: payYen / initial });
        start = y;
      }
    }

    const cy = clamp(state.currentYear, 0, N - 1);
    el.paymentTableBody.innerHTML = rows.map((r) => {
      const isCurrent = cy >= r.start && cy <= r.end;
      const period = r.start === r.end ? `${r.start + 1}年目` : `${r.start + 1}〜${r.end + 1}年目`;
      const up = r.ratio > 1.005;
      const ratioStr = up ? `×${r.ratio.toFixed(2)}` : '—';
      return `<tr class="${isCurrent ? 'is-current' : ''}">
        <td>${period}${isCurrent ? ' <span style="color:#4a6fa5;font-size:0.72rem;">（現在）</span>' : ''}</td>
        <td>${r.rate.toFixed(2)}%</td>
        <td class="pay-amount">${fmt(r.payYen)}円</td>
        <td class="${up ? 'ratio-up' : 'ratio-flat'}">${ratioStr}</td>
      </tr>`;
    }).join('');
  }

  // ───────── 再計算・再描画 ─────────
  function recompute() {
    const years = state.loanYears;
    const labels = Array.from({ length: years + 1 }, (_, i) => `${i}年目`);

    const price = calc.propertyPriceSeries({
      price: state.price,
      propertyType: state.propertyType,
      buildingValue: state.buildingValue,
      years,
    });

    let series, selectedBalance, selectedPayment;
    if (state.loanType === 'fixed') {
      const sim = simFor('mid'); // fixedはシナリオ非依存
      series = { fixed: sim.balance };
      selectedBalance = sim.balance;
      selectedPayment = sim.payment;
    } else {
      const sims = { good: simFor('good'), mid: simFor('mid'), bad: simFor('bad') };
      series = { good: sims.good.balance, mid: sims.mid.balance, bad: sims.bad.balance };
      selectedBalance = sims[state.scenario].balance;
      selectedPayment = sims[state.scenario].payment;
    }

    currentYearLineX = clamp(state.currentYear, 0, years);
    chart.data.labels = labels;
    chart.data.datasets = buildDatasets(series, price);
    chart.update();
    buildLegend();
    updateCards(selectedBalance, price);
    updatePaymentCard(selectedPayment);
    updateGainCard(selectedBalance);
    buildPaymentTable(selectedPayment);
  }

  // ───────── 入力 → 状態 ─────────
  function readInputs() {
    const propertyType = el.typeHouse.checked ? 'house' : 'mansion';
    const price = clamp(Number(el.price.value) || 0, 0, 100000);
    let buildingValue = clamp(Number(el.building.value) || 0, 0, price);
    const downPayment = clamp(Number(el.downPayment.value) || 0, 0, price);
    const loanAmount = Math.max(0, price - downPayment);
    const loanType = document.querySelector('input[name="loantype"]:checked').value;
    const paymentRule = document.querySelector('input[name="payrule"]:checked').value;
    const rate = clamp(Number(el.rate.value) || 0, 0.01, 20);
    const loanYears = clamp(Math.round(Number(el.loanYears.value) || 1), 1, 50);
    const currentYear = clamp(Math.round(Number(el.currentYear.value) || 0), 0, loanYears);
    const prepayMode = document.querySelector('input[name="prepaymode"]:checked').value;
    const annualPrepay = clamp(Number(el.annualPrepay.value) || 0, 0, 1000000);
    const lumpPrepays = readLumps();

    state = storage.saveState({
      propertyType, price, buildingValue, downPayment, loanAmount,
      loanType, paymentRule, rate, scenario: state.scenario, loanYears, currentYear,
      prepayMode, annualPrepay, lumpPrepays,
    });

    // 派生表示の反映
    el.loanAmount.value = loanAmount;
    el.landSub.textContent = `土地代：${fmt(price - buildingValue)}万円（市況で変動）`;
  }

  // ───────── UI 同期（状態 → 画面） ─────────
  function syncLoanTypeUI() {
    const cfg = LOAN_TYPE_CONFIG[state.loanType];
    el.rateLabel.textContent = cfg.label;
    el.rateSub.textContent = cfg.sub;
    el.scenarioSection.classList.toggle('hidden', !cfg.hasScenario);
    el.payRuleSection.classList.toggle('hidden', !cfg.hasScenario);
  }

  function syncPayRuleUI() {
    el.payRuleSub.textContent = PAYRULE_SUB[state.paymentRule];
  }

  function syncPropertyTypeUI() {
    const isHouse = state.propertyType === 'house';
    el.buildingField.style.display = isHouse ? '' : 'none';
    el.mansionNote.style.display = isHouse ? 'none' : '';
  }

  function syncScenarioButtons() {
    document.querySelectorAll('.scenario-btn').forEach((b) => {
      b.classList.toggle('active', b.classList.contains(state.scenario));
    });
    el.scenarioDesc.textContent = SCENARIO_DESC[state.scenario];
  }

  // ───────── 初期化：状態 → 入力欄 ─────────
  function hydrate() {
    el.typeMansion.checked = state.propertyType === 'mansion';
    el.typeHouse.checked = state.propertyType === 'house';
    el.price.value = state.price;
    el.building.value = state.buildingValue;
    el.downPayment.value = state.downPayment;
    el.loanAmount.value = state.loanAmount;
    el.rate.value = state.rate;
    el.loanYears.value = state.loanYears;
    el.currentYear.value = state.currentYear;
    document.getElementById('lt-variable').checked = state.loanType === 'variable';
    document.getElementById('lt-10yr').checked = state.loanType === '10yr';
    document.getElementById('lt-fixed').checked = state.loanType === 'fixed';
    document.getElementById('pr-standard').checked = state.paymentRule === 'standard';
    document.getElementById('pr-none').checked = state.paymentRule === 'none';
    el.annualPrepay.value = state.annualPrepay;
    document.getElementById('pp-shorten').checked = state.prepayMode === 'shorten';
    document.getElementById('pp-reduce').checked = state.prepayMode === 'reduce';
    renderLumps();

    syncPropertyTypeUI();
    syncLoanTypeUI();
    syncPayRuleUI();
    syncScenarioButtons();
    el.landSub.textContent = `土地代：${fmt(state.price - state.buildingValue)}万円（市況で変動）`;
  }

  // ───────── イベント ─────────
  function onInputChange() {
    readInputs();
    recompute();
  }

  // テキスト・数値入力
  [el.price, el.building, el.downPayment, el.rate, el.loanYears, el.currentYear, el.annualPrepay]
    .forEach((node) => node.addEventListener('input', onInputChange));

  // 繰上返済の方式トグル
  document.querySelectorAll('input[name="prepaymode"]').forEach((radio) =>
    radio.addEventListener('change', onInputChange));

  // 一時金：追加・削除・行内編集
  el.lumpAdd.addEventListener('click', () => {
    el.lumpList.insertAdjacentHTML('beforeend', lumpRowHTML(LUMP_DEFAULT));
    onInputChange();
  });
  el.lumpList.addEventListener('input', onInputChange);
  el.lumpList.addEventListener('click', (e) => {
    if (e.target.classList.contains('lump-del')) {
      e.target.closest('.lump-row').remove();
      onInputChange();
    }
  });

  // 物件種別トグル
  [el.typeMansion, el.typeHouse].forEach((node) =>
    node.addEventListener('change', () => {
      state.propertyType = el.typeHouse.checked ? 'house' : 'mansion';
      syncPropertyTypeUI();
      onInputChange();
    }));

  // ローンタイプトグル：その商品の既定金利にリセット
  document.querySelectorAll('input[name="loantype"]').forEach((radio) =>
    radio.addEventListener('change', () => {
      state.loanType = radio.value;
      el.rate.value = LOAN_TYPE_CONFIG[state.loanType].defaultRate;
      syncLoanTypeUI();
      onInputChange();
    }));

  // 返済額の見直し方式トグル
  document.querySelectorAll('input[name="payrule"]').forEach((radio) =>
    radio.addEventListener('change', () => {
      state.paymentRule = radio.value;
      syncPayRuleUI();
      onInputChange();
    }));

  // 金利シナリオ（HTMLの inline onclick から呼ばれる）
  window.selectScenario = function (s) {
    state = storage.saveState({ scenario: s });
    syncScenarioButtons();
    recompute();
  };

  // ───────── 起動 ─────────
  hydrate();
  recompute();
})();
