/*
 * compare.js — ページ2（買う vs 借りる）のDOM配線
 *
 * storage.js / calc.js に依存。純粋計算は calc.js（gains / compareCumulative ほか）に集約し、
 * ここは「入力の収集・クランプ → 保存 → 描画」だけを担う（app.js と同じ構成）。
 *
 * 保存先：
 *   - 共有のローン条件は storage（homeLoanSim.v1）＝ ページ1と同期
 *   - ページ2固有の入力は homeLoanCompare.v1（別キー）
 */
(function () {
  'use strict';

  const { storage, calc } = window.HomeLoan;
  const $ = (id) => document.getElementById(id);
  const num = (id) => parseFloat($(id).value) || 0;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmt = (man) => Math.abs(man) >= 10000 ? (man / 10000).toFixed(2) + '億円' : Math.round(man).toLocaleString() + '万円';
  const fmtSigned = (man) => (man >= 0 ? '+' : '−') + fmt(Math.abs(man));

  // ───────── 比較固有入力の永続化（storage.js の共有ストアを利用） ─────────
  const cmpLoad = window.HomeLoan.compareStore.load;
  const cmpSave = window.HomeLoan.compareStore.save;

  // ───────── 繰上返済の一時金（行UI。①と同じ共有stateに保存） ─────────
  const LUMP_DEFAULT = { year: 10, amount: 100 };
  function lumpRowHTML(lp) {
    return `<div class="lump-row">
      <div class="input-wrap"><input type="number" class="lump-year" value="${lp.year}" min="1" max="50" step="1"><span class="unit">年目</span></div>
      <div class="input-wrap"><input type="number" class="lump-amount" value="${lp.amount}" min="0" max="10000" step="10"><span class="unit">万円</span></div>
      <button type="button" class="lump-del" aria-label="削除">×</button>
    </div>`;
  }
  function renderLumps(lumps) {
    $('lump-list').innerHTML = (lumps || []).map(lumpRowHTML).join('');
  }
  function readLumps() {
    return [...$('lump-list').querySelectorAll('.lump-row')].map((row) => ({
      year: clamp(Math.round(Number(row.querySelector('.lump-year').value) || 0), 1, 50),
      amount: Math.max(0, Number(row.querySelector('.lump-amount').value) || 0),
    })).filter((lp) => lp.amount > 0);
  }

  // ───────── 収集：入力を読み、クランプして確定値の state を返す ─────────
  function collect() {
    const base = storage.loadState(); // paymentRule など①側の値を引き継ぐ
    const price = clamp(num('price'), 0, 100000);
    const buildingValue = clamp(num('building'), 0, price);
    const downPayment = clamp(num('down'), 0, price);
    const loanAmount = Math.max(0, price - downPayment);
    $('loan').value = loanAmount; // 派生表示のみ書き戻す
    return {
      propertyType: $('pt-house').checked ? 'house' : 'mansion',
      price, buildingValue, downPayment, loanAmount,
      loanType: document.querySelector('input[name="ltype"]:checked').value,
      scenario: document.querySelector('input[name="scenario"]:checked').value,
      rate: clamp(num('rate'), 0.01, 20),
      loanYears: clamp(Math.round(num('years')), 1, 50),
      paymentRule: base.paymentRule,
      // 繰上返済（①と共有。②でも入力でき、localStorage 経由で①と同期する）
      annualPrepay: clamp(num('annualPrepay'), 0, 1000000),
      lumpPrepays: readLumps(),
      prepayMode: document.querySelector('input[name="prepaymode"]:checked').value,
      H: clamp(Math.round(num('horizon')), 1, 50),
      buyInit: clamp(num('buyInit'), 0, 100000),
      buyMonthly: clamp(num('buyMonthly'), 0, 1000),
      buyBiennial: clamp(num('buyBiennial'), 0, 100000),
      useResale: $('useResale').checked,
      newused: document.querySelector('input[name="newused"]:checked').value,
      performance: $('performance').value,
      household: document.querySelector('input[name="household"]:checked').value,
      borrow: document.querySelector('input[name="borrow"]:checked').value,
      incomeMain: clamp(num('incomeMain'), 0, 100000),
      incomeSpouse: clamp(num('incomeSpouse'), 0, 100000),
      kyutou: $('kyutou').checked,
      buildingTax: clamp(num('buildingTax'), 0, 1000),
      mainRatio: clamp(num('mainRatio'), 0, 100),
      gift: clamp(num('gift'), 0, 100000),
      rentMonthly0: clamp(num('rentMonthly'), 0, 1000),
      rentInit: clamp(num('rentInit'), 0, 100000),
      rentBiennial: clamp(num('rentBiennial'), 0, 100000),
      rentMode: document.querySelector('input[name="rentmode"]:checked').value,
      priceGrowth: clamp(num('priceGrowth'), -50, 50),
      passthrough: clamp(num('passthrough'), 0, 100),
      rentGrowth: clamp(num('rentGrowth'), -50, 50),
      moveEvery: clamp(Math.round(num('moveEvery')), 0, 50),
      sittingGrowth: clamp(num('sittingGrowth'), -10, 20),
    };
  }

  // ───────── 保存：共有設定は①へ、比較固有は別キーへ ─────────
  function persist(s) {
    storage.saveState({
      propertyType: s.propertyType, price: s.price, buildingValue: s.buildingValue,
      downPayment: s.downPayment, loanAmount: s.loanAmount, loanType: s.loanType,
      rate: s.rate, scenario: s.scenario, loanYears: s.loanYears,
      // 繰上返済も①へ書き戻し、両ページで同期する
      annualPrepay: s.annualPrepay, lumpPrepays: s.lumpPrepays, prepayMode: s.prepayMode,
    });
    cmpSave({
      horizon: s.H, buyInit: s.buyInit, buyMonthly: s.buyMonthly, buyBiennial: s.buyBiennial,
      useResale: s.useResale, newused: s.newused, performance: s.performance, household: s.household,
      borrow: s.borrow, incomeMain: s.incomeMain, incomeSpouse: s.incomeSpouse, kyutou: s.kyutou,
      buildingTax: s.buildingTax, mainRatio: s.mainRatio, gift: s.gift,
      rentMonthly: s.rentMonthly0, rentInit: s.rentInit, rentBiennial: s.rentBiennial,
      rentMode: s.rentMode, priceGrowth: s.priceGrowth, passthrough: s.passthrough, rentGrowth: s.rentGrowth,
      moveEvery: s.moveEvery, sittingGrowth: s.sittingGrowth,
    });
  }

  // ───────── ローン計算（①と共通エンジン） ─────────
  function loanSim(s) {
    const variableType = s.loanType === 'fixed' ? 'fixed' : s.loanType;
    return calc.simulateLoan({
      loanAmount: s.loanAmount, initialRate: s.rate, years: s.loanYears,
      loanType: variableType, scenario: s.loanType === 'fixed' ? 'mid' : s.scenario,
      paymentRule: s.paymentRule,
      annualPrepay: s.annualPrepay, lumpPrepays: s.lumpPrepays, prepayMode: s.prepayMode,
    });
  }

  let chart = null;

  // ───────── 純粋な描画（保存しない） ─────────
  function render(s) {
    const { propertyType, price, buildingValue, downPayment: down, loanAmount,
      loanType, rate, loanYears, H, buyInit, buyMonthly, buyBiennial, useResale,
      newused, performance, household, borrow, kyutou, gift, rentMode, moveEvery } = s;

    // ローン残債・返済額
    const sim = loanSim(s);
    const priceSeries = calc.propertyPriceSeries({ price, propertyType, buildingValue, years: Math.max(H, loanYears) });

    // もらえる・減らせるお金（純粋計算）
    const g = calc.gains({
      balanceSeries: sim.balance, H, newused, performance, household, borrow,
      incomeMain: s.incomeMain, incomeSpouse: s.incomeSpouse, kyutou, buildingTax: s.buildingTax,
      propertyType, ratioMain: s.mainRatio / 100,
    });

    // 累積支出カーブ（純粋計算）
    const r = calc.compareCumulative({
      H, loanYears, payment: sim.payment, prepaySeries: sim.prepaySeries, downPayment: down, buyInit, buyMonthly, buyBiennial,
      annualDed: g.annualDed, reductionByYear: g.reductionByYear, subTotal: g.subTotal,
      useResale, priceNormal: priceSeries.normal,
      rentMonthly0: s.rentMonthly0, rentInit: s.rentInit, rentBiennial: s.rentBiennial, rentMode,
      priceGrowth: s.priceGrowth / 100, passthrough: s.passthrough / 100,
      rentGrowth: s.rentGrowth / 100, moveEvery, sittingGrowth: s.sittingGrowth / 100,
    });

    // ── もらえるお金の表示 ──
    $('ded-years').textContent = g.period;
    $('ded-total').textContent = g.limit > 0 ? fmt(g.dedTotal) : '対象外';
    $('sub-total').textContent = fmt(g.subTotal);
    $('ptax-total').textContent = g.ptaxTotal > 0 ? fmt(g.ptaxTotal) : '—';
    $('gain-total').textContent = fmt(g.gainTotal);
    const capLabel = borrow === 'pair'
      ? `税額キャパ 本人${g.capMain.toFixed(1)}＋配偶者${g.capSpouse.toFixed(1)}万/年（借入 ${Math.round(g.ratio * 100)}:${Math.round((1 - g.ratio) * 100)}）`
      : `税額キャパ ${g.capMain.toFixed(1)}万/年（本人のみ）`;
    $('gain-detail').textContent =
      `借入限度額 ${g.limit > 0 ? g.limit.toLocaleString() + '万' : '—'}／控除${g.period}年／${capLabel}` +
      (g.ptaxYears ? `／固定資産税軽減 ${g.ptaxYears}年` : '');

    // 対象外ガード
    const guards = [];
    if (g.limit <= 0) guards.push('新築・省エネ基準なしのため住宅ローン控除の対象外');
    if (newused === 'used') guards.push('中古：控除10年・上乗せなし／省エネ補助は対象外');
    if (newused === 'new' && household === 'general' && (performance === 'chouki' || performance === 'zeh'))
      guards.push('一般世帯：長期優良・ZEHの省エネ補助は対象外（若者夫婦・子育てのみ）');
    $('gain-guard').textContent = guards.length ? '⚠ ' + guards.join('／') : '';

    // 贈与非課税（参考のみ）
    if (gift > 0) {
      const gl = calc.giftTaxFreeLimit(performance);
      $('gift-note').textContent =
        `参考：贈与非課税枠は${performance === 'none' ? 'その他' : '省エネ等'}住宅で親1人あたり${gl}万（双方の親なら最大${gl * 2}万）。` +
        `予定${gift}万は${gift <= gl * 2 ? '枠内に収まる見込み' : `枠（最大${gl * 2}万）を超え贈与税の可能性`}。※比較には含めていません`;
    } else $('gift-note').textContent = '';

    // ── サマリーカード ──
    const diff = r.buyFinal - r.rentFinal;
    $('c-buy').textContent = fmt(r.buyFinal);
    $('c-buy-sub').textContent = useResale ? '売却価値を差引後' : '売却価値は差引かず';
    $('c-rent').textContent = fmt(r.rentFinal);
    $('c-rent-sub').textContent = `${H}年間・${moveEvery > 0 ? `${moveEvery}年ごと住み替え（計${r.moveCount}回）` : '同じ部屋に居住'}`;
    $('c-diff').textContent = fmt(Math.abs(diff));
    const vb = $('c-verdict');
    if (diff < 0) { vb.textContent = '購入が安い'; vb.className = 'verdict-badge badge-buy'; }
    else { vb.textContent = '賃貸が安い'; vb.className = 'verdict-badge badge-rent'; }

    if (r.breakYear === null) { $('c-break').textContent = '期間内なし'; $('c-break-sub').textContent = `${H}年では購入が逆転しません`; }
    else if (r.breakYear === 0) { $('c-break').textContent = '当初から'; $('c-break-sub').textContent = '最初から購入が安い'; }
    else { $('c-break').textContent = r.breakYear + '年目'; $('c-break-sub').textContent = 'これより長く住むなら購入有利'; }

    // ── 内訳テーブル ──
    const rows = [
      { g: 'buy', label: '― 買う場合 ―', head: true },
      { label: '頭金', amt: down, cls: 'plus' },
      { label: '購入時の諸費用', amt: buyInit, cls: 'plus' },
      { label: `ローン返済（${Math.min(loanYears, H)}年分）`, amt: r.buyLoanTotal, cls: 'plus' },
      ...(r.prepayTotal > 0 ? [{ label: '繰上返済（元金）', amt: r.prepayTotal, cls: 'plus' }] : []),
      { label: `毎月の保有費（${H}年分）`, amt: r.buyMonthlyTotal, cls: 'plus' },
      { label: '2年ごとの費用', amt: r.buyBiennialTotal, cls: 'plus' },
      { label: `住宅ローン控除（${g.period}年）`, amt: -r.dedApplied, cls: 'minus' },
      { label: '省エネ補助・給付', amt: -g.subTotal, cls: 'minus' },
    ];
    if (g.ptaxTotal > 0) rows.push({ label: `固定資産税の新築軽減（${g.ptaxYears}年）`, amt: -r.ptaxApplied, cls: 'minus' });
    if (useResale) rows.push({ label: '期末の売却価値（回収）', amt: -r.resaleCredit, cls: 'minus' });
    rows.push({ label: '購入 総費用', amt: r.buyFinal, total: true });
    rows.push({ g: 'rent', label: '― 借りる場合 ―', head: true });
    rows.push({ label: '入居時の初期費用', amt: s.rentInit, cls: 'plus' });
    rows.push({ label: `家賃（${H}年分）`, amt: r.rentPayOnly, cls: 'plus' });
    rows.push({ label: '2年ごとの費用（更新料等）', amt: r.updateFeeTotal, cls: 'plus' });
    if (r.moveInitTotal > 0) rows.push({ label: `住み替え時の初期費用（${r.moveCount}回）`, amt: r.moveInitTotal, cls: 'plus' });
    rows.push({ label: '賃貸 総費用', amt: r.rentFinal, total: true });

    $('breakdown-body').innerHTML = rows.map((row) => {
      if (row.head) return `<tr class="group-${row.g}"><td colspan="2">${row.label}</td></tr>`;
      const cls = row.total ? 'total' : row.cls;
      return `<tr class="${cls}"><td>${row.label}</td><td class="amt">${row.total ? fmt(row.amt) : fmtSigned(row.amt)}</td></tr>`;
    }).join('');
    $('breakdown-desc').textContent =
      `比較期間 ${H}年・${propertyType === 'house' ? '一戸建て' : 'マンション'} ${fmt(price)}・借入 ${fmt(loanAmount)}` +
      `（${({ variable: '変動', '10yr': '10年固定', fixed: '全期間固定' })[loanType]} ${rate}%・${loanYears}年）`;

    // ── グラフ ──
    const labels = Array.from({ length: H + 1 }, (_, t) => t + '年');
    $('legend-resale').style.display = useResale ? 'flex' : 'none';
    const datasets = [
      { label: '購入（累積支出）', data: r.buyCum, borderColor: '#4a6fa5', borderWidth: 2.5, tension: 0.15, pointRadius: 0, fill: false, borderDash: useResale ? [5, 4] : [] },
      { label: '賃貸（累積支出）', data: r.rentCum, borderColor: '#e07a52', borderWidth: 2.5, tension: 0.15, pointRadius: 0, fill: false },
    ];
    if (useResale) datasets.push({ label: '購入（売却価値を差引後）', data: r.buyCumNet, borderColor: '#27ae60', borderWidth: 2.5, tension: 0.15, pointRadius: 0, fill: false });

    if (chart) chart.destroy();
    chart = new Chart($('compareChart'), {
      type: 'line', data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ctx.dataset.label + '：' + fmt(ctx.parsed.y) } } },
        scales: {
          y: { ticks: { callback: (v) => (v >= 10000 ? (v / 10000) + '億' : v.toLocaleString() + '万') }, grid: { color: '#eef0f5' } },
          x: { ticks: { maxTicksLimit: 12 }, grid: { display: false } },
        },
      },
    });
  }

  // 入力イベントの単一の入口：収集 → 保存 → 描画（入力のたびに即時実行）
  function recompute() {
    const s = collect();
    persist(s);
    render(s);
  }

  // ───────── UI 同期 ─────────
  function syncToggles() {
    $('building-field').classList.toggle('hidden', !$('pt-house').checked);
    $('scenario-field').classList.toggle('hidden', $('lt-fixed').checked);
    $('income-spouse-field').classList.toggle('hidden', !$('bw-pair').checked);
    $('ratio-field').classList.toggle('hidden', !$('bw-pair').checked);
    const linked = $('rm-linked').checked;
    $('linked-block').classList.toggle('hidden', !linked);
    $('fixed-block').classList.toggle('hidden', linked);
  }

  // ───────── 起動：共有設定は①、比較固有は別キーから引き継ぎ ─────────
  (function init() {
    const sh = storage.loadState();
    $('pt-mansion').checked = sh.propertyType === 'mansion';
    $('pt-house').checked = sh.propertyType === 'house';
    $('price').value = sh.price;
    $('building').value = sh.buildingValue;
    $('down').value = sh.downPayment;
    $('loan').value = sh.loanAmount;
    $('rate').value = sh.rate;
    $('years').value = sh.loanYears;
    $('lt-variable').checked = sh.loanType === 'variable';
    $('lt-10yr').checked = sh.loanType === '10yr';
    $('lt-fixed').checked = sh.loanType === 'fixed';
    $('sc-good').checked = sh.scenario === 'good';
    $('sc-mid').checked = sh.scenario === 'mid';
    $('sc-bad').checked = sh.scenario === 'bad';

    // 繰上返済（①と共有）
    $('pp-shorten').checked = sh.prepayMode === 'shorten';
    $('pp-reduce').checked = sh.prepayMode === 'reduce';
    $('annualPrepay').value = sh.annualPrepay;
    renderLumps(sh.lumpPrepays);

    const c = cmpLoad();
    $('horizon').value = c.horizon;
    $('buyInit').value = c.buyInit;
    $('buyMonthly').value = c.buyMonthly;
    $('buyBiennial').value = c.buyBiennial;
    $('useResale').checked = c.useResale;
    $('nu-new').checked = c.newused === 'new';
    $('nu-used').checked = c.newused === 'used';
    $('performance').value = c.performance;
    $('hh-young').checked = c.household === 'young';
    $('hh-general').checked = c.household === 'general';
    $('bw-single').checked = c.borrow === 'single';
    $('bw-pair').checked = c.borrow === 'pair';
    $('incomeMain').value = c.incomeMain;
    $('incomeSpouse').value = c.incomeSpouse;
    $('kyutou').checked = c.kyutou;
    $('buildingTax').value = c.buildingTax;
    $('mainRatio').value = c.mainRatio;
    $('gift').value = c.gift;
    $('rentMonthly').value = c.rentMonthly;
    $('rentInit').value = c.rentInit;
    $('rentBiennial').value = c.rentBiennial;
    $('rm-linked').checked = c.rentMode === 'linked';
    $('rm-fixed').checked = c.rentMode === 'fixed';
    $('priceGrowth').value = c.priceGrowth;
    $('passthrough').value = c.passthrough;
    $('rentGrowth').value = c.rentGrowth;
    $('moveEvery').value = c.moveEvery;
    $('sittingGrowth').value = c.sittingGrowth;

    document.querySelectorAll('input, select').forEach((node) => {
      const ev = (node.type === 'radio' || node.type === 'checkbox' || node.tagName === 'SELECT') ? 'change' : 'input';
      node.addEventListener(ev, () => { syncToggles(); recompute(); });
    });

    // 一時金の追加・削除・行内編集（動的に増減するため委譲で配線）
    $('lump-add').addEventListener('click', () => {
      $('lump-list').insertAdjacentHTML('beforeend', lumpRowHTML(LUMP_DEFAULT));
      recompute();
    });
    $('lump-list').addEventListener('input', recompute);
    $('lump-list').addEventListener('click', (e) => {
      if (e.target.classList.contains('lump-del')) {
        e.target.closest('.lump-row').remove();
        recompute();
      }
    });

    syncToggles();
    recompute();
  })();
})();
