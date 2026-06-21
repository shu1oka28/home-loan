/*
 * compare.test.js — ページ2の純粋計算（calc.js）の回帰テスト
 *
 * 実行：node compare.test.js
 * 資料（住宅取得でもらえるお金・住宅ローン以外でかかる費用）の数値と整合するかを確認する。
 * DOM 非依存。window を簡易シムして calc.js を読み込む。
 */
'use strict';
global.window = {};
require('./calc.js');
const calc = global.window.HomeLoan.calc;

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}
function near(a, b, tol) { return Math.abs(a - b) <= tol; }

console.log('— 税額キャパ（年収→控除に使える年額） —');
ok('650万 ≈ 33.1万/年', near(calc.taxCapacity(650), 33.1, 0.3), calc.taxCapacity(650).toFixed(2));
ok('400万 ≈ 17.0万/年', near(calc.taxCapacity(400), 17.05, 0.3), calc.taxCapacity(400).toFixed(2));
ok('0万 = 0', calc.taxCapacity(0) === 0);

console.log('— 住宅ローン控除の借入限度額 —');
ok('新築・長期優良・若者 = 5000', calc.deductionLimit('new', 'chouki', 'young') === 5000);
ok('新築・長期優良・一般 = 4500', calc.deductionLimit('new', 'chouki', 'general') === 4500);
ok('新築・ZEH・若者 = 4500', calc.deductionLimit('new', 'zeh', 'young') === 4500);
ok('新築・省エネ適合・若者 = 3000', calc.deductionLimit('new', 'energy', 'young') === 3000);
ok('新築・省エネなし = 0（対象外）', calc.deductionLimit('new', 'none', 'young') === 0);
ok('中古・長期優良 = 3000（上乗せなし）', calc.deductionLimit('used', 'chouki', 'young') === 3000);
ok('中古・省エネ適合 = 2000', calc.deductionLimit('used', 'energy', 'young') === 2000);

console.log('— 省エネ補助（川崎=地域6） —');
ok('新築GX = 110（全世帯）', calc.subsidy('new', 'gx', 'general', false) === 110);
ok('新築長期優良・若者 = 75', calc.subsidy('new', 'chouki', 'young', false) === 75);
ok('新築長期優良・一般 = 0', calc.subsidy('new', 'chouki', 'general', false) === 0);
ok('新築ZEH・若者 = 35', calc.subsidy('new', 'zeh', 'young', false) === 35);
ok('中古 = 0（対象外）', calc.subsidy('used', 'chouki', 'young', false) === 0);
ok('給湯省エネ +15', calc.subsidy('new', 'zeh', 'young', true) === 50);

console.log('— 固定資産税の新築軽減 年数 —');
ok('新築マンション長期優良 = 7年', calc.propertyTaxReductionYears('new', 'mansion', 'chouki') === 7);
ok('新築マンションZEH = 5年', calc.propertyTaxReductionYears('new', 'mansion', 'zeh') === 5);
ok('新築戸建ZEH = 3年', calc.propertyTaxReductionYears('new', 'house', 'zeh') === 3);
ok('新築戸建長期優良 = 5年', calc.propertyTaxReductionYears('new', 'house', 'chouki') === 5);
ok('中古 = 0年', calc.propertyTaxReductionYears('used', 'mansion', 'chouki') === 0);

console.log('— 贈与非課税枠 —');
ok('省エネ等住宅 = 1000', calc.giftTaxFreeLimit('chouki') === 1000);
ok('その他 = 500', calc.giftTaxFreeLimit('none') === 500);

console.log('— gains（残債カーブから控除・補助・固資軽減を積み上げ） —');
const sim45 = calc.simulateLoan({ loanAmount: 4500, initialRate: 0.5, years: 35, loanType: 'variable', scenario: 'mid', paymentRule: 'standard' });
const gMain = calc.gains({
  balanceSeries: sim45.balance, H: 35, newused: 'new', performance: 'chouki', household: 'young',
  borrow: 'single', incomeMain: 650, incomeSpouse: 400, kyutou: false, buildingTax: 10,
  propertyType: 'mansion', ratioMain: 1,
});
ok('控除13年計 ≈ 335万（資料300〜400万）', near(gMain.dedTotal, 335, 5), gMain.dedTotal.toFixed(1));
ok('補助 = 75万', gMain.subTotal === 75);
ok('固資軽減 = 35万（マンション7年×5万）', gMain.ptaxTotal === 35);
ok('もらえる合計 ≈ 445万', near(gMain.gainTotal, 445, 5), gMain.gainTotal.toFixed(1));

console.log('— gains：ペアの取りこぼし回避（借入5000万） —');
const sim50 = calc.simulateLoan({ loanAmount: 5000, initialRate: 0.5, years: 35, loanType: 'variable', scenario: 'mid', paymentRule: 'standard' });
const base = { balanceSeries: sim50.balance, H: 35, newused: 'new', performance: 'chouki', household: 'young', incomeMain: 650, incomeSpouse: 400, kyutou: false, buildingTax: 10, propertyType: 'mansion' };
const gSingle = calc.gains({ ...base, borrow: 'single', ratioMain: 1 });
const gPair = calc.gains({ ...base, borrow: 'pair', ratioMain: 0.7 });
ok('ペア控除 ≥ 単独控除（取りこぼし回避）', gPair.dedTotal >= gSingle.dedTotal, `単独${gSingle.dedTotal.toFixed(1)} / ペア${gPair.dedTotal.toFixed(1)}`);

console.log('— compareCumulative：住み替えが増えるほど賃貸は高い —');
const price = calc.propertyPriceSeries({ price: 5000, propertyType: 'mansion', buildingValue: 1500, years: 35 });
function rentFinal(moveEvery) {
  const r = calc.compareCumulative({
    H: 35, loanYears: 35, payment: sim45.payment, downPayment: 500, buyInit: 250, buyMonthly: 4, buyBiennial: 0,
    annualDed: gMain.annualDed, reductionByYear: gMain.reductionByYear, subTotal: gMain.subTotal,
    useResale: true, priceNormal: price.normal,
    rentMonthly0: 18, rentInit: 90, rentBiennial: 18, rentMode: 'linked',
    priceGrowth: 0.015, passthrough: 0.4, rentGrowth: 0.005, moveEvery, sittingGrowth: 0.002,
  });
  return { final: r.rentFinal, moves: r.moveCount };
}
const stay = rentFinal(0), move6 = rentFinal(6), move2 = rentFinal(2);
ok('住み替えなし < 6年ごと < 2年ごと', stay.final < move6.final && move6.final < move2.final,
  `${Math.round(stay.final)} < ${Math.round(move6.final)} < ${Math.round(move2.final)}`);
ok('6年ごと35年 = 5回', move6.moves === 5, String(move6.moves));
ok('2年ごと35年 = 17回', move2.moves === 17, String(move2.moves));

console.log('— 繰上返済（simulateLoan 拡張） —');
const baseLoan = { loanAmount: 4500, initialRate: 1.0, years: 35, loanType: 'fixed', scenario: 'mid', paymentRule: 'standard' };
const firstZero = (bal) => { for (let y = 0; y < bal.length; y++) if (bal[y] <= 1e-6) return y; return null; };

const noPre = calc.simulateLoan({ ...baseLoan });
ok('繰上なし：配列長 36（35年）', noPre.balance.length === 36 && noPre.payment.length === 35);
ok('繰上なし：満期で残債ほぼ0', near(noPre.balance[35], 0, 0.5), noPre.balance[35].toFixed(3));

const shortA = calc.simulateLoan({ ...baseLoan, annualPrepay: 50, prepayMode: 'shorten' });
ok('期間短縮（毎年50万）：満期前に完済', firstZero(shortA.balance) !== null && firstZero(shortA.balance) < 35, '完済年=' + firstZero(shortA.balance));
ok('期間短縮：当初の月返済額は据え置き', near(shortA.payment[0], noPre.payment[0], 1e-6), `${shortA.payment[0].toFixed(3)} vs ${noPre.payment[0].toFixed(3)}`);

const reduceA = calc.simulateLoan({ ...baseLoan, annualPrepay: 50, prepayMode: 'reduce' });
ok('返済額軽減（毎年50万）：満期は維持（残債0）', near(reduceA.balance[35], 0, 0.5), reduceA.balance[35].toFixed(3));
ok('返済額軽減：残債は途中で繰上なしより小さい', reduceA.balance[20] < noPre.balance[20], `${reduceA.balance[20].toFixed(1)} < ${noPre.balance[20].toFixed(1)}`);
ok('返済額軽減：月返済額が当初より下がる', reduceA.payment[34] < reduceA.payment[0], `${reduceA.payment[34].toFixed(3)} < ${reduceA.payment[0].toFixed(3)}`);

const lump1 = calc.simulateLoan({ ...baseLoan, lumpPrepays: [{ year: 10, amount: 300 }], prepayMode: 'shorten' });
ok('一時金（10年目300万）：10年末残債が約300万少ない', near(noPre.balance[10] - lump1.balance[10], 300, 1), (noPre.balance[10] - lump1.balance[10]).toFixed(2));

const multi = calc.simulateLoan({ ...baseLoan, lumpPrepays: [{ year: 5, amount: 100 }, { year: 10, amount: 200 }], prepayMode: 'shorten' });
ok('一時金 複数（5年100・10年200）：両方反映', multi.balance[5] < noPre.balance[5] && multi.balance[10] < lump1.balance[10],
  `5年:${multi.balance[5].toFixed(0)}<${noPre.balance[5].toFixed(0)} / 10年:${multi.balance[10].toFixed(0)}`);
ok('繰上は早く完済（短縮）：一時金300万でも満期前に完済', firstZero(lump1.balance) !== null && firstZero(lump1.balance) <= 35);

console.log('— 繰上返済のキャッシュ計上（② 総費用に算入されるか） —');
const simNoPre = calc.simulateLoan({ ...baseLoan });
const simLump = calc.simulateLoan({ ...baseLoan, lumpPrepays: [{ year: 10, amount: 500 }], prepayMode: 'shorten' });
ok('prepaySeries に実支出（10年目≈500）', near(simLump.prepaySeries[10] || 0, 500, 1), String(simLump.prepaySeries[10]));
const priceN = calc.propertyPriceSeries({ price: 5000, propertyType: 'mansion', buildingValue: 1500, years: 35 }).normal;
function buyTotal(sim) {
  const g0 = calc.gains({ balanceSeries: sim.balance, H: 35, newused: 'new', performance: 'chouki', household: 'young', borrow: 'single', incomeMain: 650, incomeSpouse: 400, kyutou: false, buildingTax: 10, propertyType: 'mansion', ratioMain: 1 });
  const r0 = calc.compareCumulative({ H: 35, loanYears: 35, payment: sim.payment, prepaySeries: sim.prepaySeries, downPayment: 500, buyInit: 250, buyMonthly: 4, buyBiennial: 0, annualDed: g0.annualDed, reductionByYear: g0.reductionByYear, subTotal: g0.subTotal, useResale: true, priceNormal: priceN, rentMonthly0: 18, rentInit: 90, rentBiennial: 18, rentMode: 'linked', priceGrowth: 0.015, passthrough: 0.4, rentGrowth: 0.005, moveEvery: 0, sittingGrowth: 0.002 });
  return { buy: r0.buyFinal, prepay: r0.prepayTotal };
}
const bNo = buyTotal(simNoPre), bLump = buyTotal(simLump);
ok('繰上の現金が総費用に計上（prepayTotal≈500）', near(bLump.prepay, 500, 1), Math.round(bLump.prepay) + '万');
ok('購入総費用の差は利息節約分のみ（0〜繰上額未満）', (bNo.buy - bLump.buy) > 0 && (bNo.buy - bLump.buy) < 500, `差=${Math.round(bNo.buy - bLump.buy)}万`);

console.log('\n結果：' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
