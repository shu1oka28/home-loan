/*
 * calc.js — 計算エンジン（純粋関数・DOM非依存）
 *
 * window.HomeLoan.calc に公開。ページ1・ページ2の双方から利用する。
 * 金額の単位はすべて「万円」。
 *
 * ───────── 計算の前提（仮置き。実装後に微調整可能） ─────────
 *
 * ■ 残債（元利均等返済 ＋ 変動金利の日本の実務ルール）
 *   - 月返済額 = P·r(1+r)^n / ((1+r)^n − 1)   （r=月利, n=総月数）
 *   - 返済額の見直し方式は2通り（paymentRule）:
 *       'standard'（大手銀行方式）: 5年ルール＋125%ルール＋未払利息の繰越
 *         5年ルール   : 返済額は5年（60ヶ月）間据え置き
 *         125%ルール  : 5年ごとの返済額改定は旧返済額の125%を上限
 *         未払利息    : 利息 > 返済額 の月は元本が減らず、不足分を未払利息として繰越
 *       'none'（ネット銀行方式）: 5年/125ルールなし。半年ごとに上限なしで返済額を即時再計算
 *         （ソニー銀行・SBI新生銀行・PayPay銀行など。金利上昇が早く反映され、未払利息は生じにくい）
 *   - 金利パス（シナリオ別。当初金利 r0 を起点に上昇を想定）:
 *       good（低金利維持）: r0 のまま
 *       mid （緩やか上昇） : 5年ごとに +0.5%、上限 r0 + 1.5%
 *       bad （大幅上昇）   : 1年ごとに +0.5%、上限 r0 + 3.0%
 *     10年固定 : 当初10年は r0、11年目以降はシナリオのパスへ移行
 *     全期間固定: r0 を満期まで維持（シナリオ無視）
 *
 * ■ 物件価格（標準・下落・上昇の3パターン）
 *   - マンション : 単一資産として緩やかに減価し、立地価値の床値へ漸近。市況シナリオを乗算。
 *   - 一戸建て   : 購入価格を「土地代 ＋ 建物代」に分解。
 *        建物代 = buildingValue（既定1500万円・入力可）／ 土地代 = price − buildingValue
 *        建物 : 物理的な経年劣化として約22年で残価（建物代の約10%）まで減価。市況の影響を受けない。
 *        土地 : 市況で変動する要素として 3シナリオを適用（固定しない）。
 *        総額(t) = 建物(t) + 土地(t, シナリオ)
 */
(function () {
  'use strict';

  // ───────── 残債 ─────────

  /** 元利均等返済の月返済額（万円）。r は月利（小数）、n は総月数。 */
  function monthlyPayment(principal, monthlyRate, months) {
    if (months <= 0) return principal;
    if (monthlyRate === 0) return principal / months;
    const f = Math.pow(1 + monthlyRate, months);
    return (principal * monthlyRate * f) / (f - 1);
  }

  /**
   * 与えられた月返済額で元本を完済するのに要する月数。
   * 期間短縮の繰上返済で「短くなった残り期間（満期）」を求めるために使う。
   * 返済額が利息に満たず完済できない場合は Infinity。
   */
  function monthsToPayoff(principal, monthlyRate, payment) {
    if (principal <= 0) return 0;
    if (payment <= 0) return Infinity;
    if (monthlyRate === 0) return principal / payment;
    if (payment <= principal * monthlyRate) return Infinity; // 利息に満たない＝完済不能
    return Math.log(payment / (payment - principal * monthlyRate)) / Math.log(1 + monthlyRate);
  }

  /** 経過月 m における年率（%）をシナリオ・ローンタイプから求める。 */
  function annualRateAt(m, { initialRate, loanType, scenario }) {
    const r0 = initialRate;
    if (loanType === 'fixed') return r0;

    // シナリオに応じた、変動期間に入ってからの年数 → 上乗せ幅
    function risePath(yearsIntoVariable) {
      if (scenario === 'good') return 0;
      if (scenario === 'bad') {
        return Math.min(3.0, 0.5 * yearsIntoVariable);
      }
      // mid（既定）
      return Math.min(1.5, 0.5 * Math.floor(yearsIntoVariable / 5));
    }

    const yearsElapsed = Math.floor(m / 12);
    if (loanType === '10yr') {
      if (yearsElapsed < 10) return r0;
      return r0 + risePath(yearsElapsed - 10);
    }
    // variable
    return r0 + risePath(yearsElapsed);
  }

  /**
   * 月次でローンをシミュレートし、残債と月返済額の推移を返す。
   *
   * 繰上返済（任意）:
   *   - annualPrepay : 毎年末に繰り上げる定額（万円／年）。0 で無効。
   *   - lumpPrepays  : 一時金の配列 [{ year, amount }]（複数可。year は1始まり、amount は万円）。
   *   - prepayMode   : 'shorten'（期間短縮＝返済額据え置きで完済を前倒し）
   *                    'reduce' （返済額軽減＝当初満期を固定して月返済額を引き下げ）
   *   いずれも各年末（その年の返済後）に適用する。
   *
   * @returns {{balance:number[], payment:number[]}}
   *   balance : 年初時点の残債。index 0 = 借入直後（year 0） … index N = 満期（N+1 個）
   *   payment : その年に適用される月返済額（万円）。index 0..N-1（N 個）。完済後の年は 0。
   */
  function simulateLoan({ loanAmount, initialRate, years, loanType, scenario, paymentRule = 'standard',
    annualPrepay = 0, lumpPrepays = [], prepayMode = 'shorten' }) {
    const totalMonths = Math.round(years * 12);
    let balance = loanAmount;        // 元本残（万円）
    let unpaidInterest = 0;          // 未払利息の累積（万円）
    let paidOff = false;             // 完済フラグ

    // 一時金を「年→合計額」に集約
    const lumpByYear = {};
    for (const lp of lumpPrepays) {
      if (lp && lp.year > 0 && lp.amount > 0) lumpByYear[lp.year] = (lumpByYear[lp.year] || 0) + lp.amount;
    }

    // 初回返済額：当初金利・全期間で算出
    const r0Monthly = annualRateAt(0, { initialRate, loanType, scenario }) / 100 / 12;
    let payment = monthlyPayment(loanAmount, r0Monthly, totalMonths);

    // 期間短縮（shorten）で繰上返済が短くしていく「予定満期（月）」。
    // 返済額の改定はこの短縮後の残り期間で再計算する（＝金利上昇が返済額に反映される）。
    let maturityMonth = totalMonths;

    const balanceSeries = [loanAmount];  // year 0
    const paymentSeries = [];            // その年に適用される月返済額
    const prepaySeries = [];             // その年に実際に繰り上げた額（万円）。index = 年（1始まり）

    for (let m = 0; m < totalMonths; m++) {
      // 完済後の年は返済0・残債0で埋める（配列長を保つ）
      if (paidOff) {
        if (m % 12 === 0) paymentSeries.push(0);
        if ((m + 1) % 12 === 0) balanceSeries.push(0);
        continue;
      }

      const r = annualRateAt(m, { initialRate, loanType, scenario }) / 100 / 12;

      // 返済額の見直し。期間短縮（shorten）では、繰上で残債が減っても返済額は下げない
      // （＝下げると「返済額軽減」になってしまうため）。金利上昇による増額のみ反映する。
      // 残り期間：reduce は当初満期を固定、shorten は繰上で短縮した満期を使う。
      // shorten で短縮後の残り期間を使うことで、金利上昇分が返済額に反映される。
      const remaining = Math.max(1, (prepayMode === 'shorten' ? maturityMonth : totalMonths) - m);
      if (paymentRule === 'none') {
        // ネット銀行方式：半年（6ヶ月）ごとに上限なしで返済額を再計算（即時反映）
        if (m > 0 && m % 6 === 0) {
          const ideal = monthlyPayment(balance + unpaidInterest, r, remaining);
          payment = (prepayMode === 'shorten') ? Math.max(ideal, payment) : ideal;
        }
      } else {
        // 大手銀行方式：5年（60ヶ月）ごとに改定、125%ルールで上限を設ける
        if (m > 0 && m % 60 === 0) {
          const ideal = monthlyPayment(balance + unpaidInterest, r, remaining);
          let target = Math.min(ideal, payment * 1.25);
          if (prepayMode === 'shorten') target = Math.max(target, payment);
          payment = target;
        }
      }

      // 年初（改定後）の返済額を記録
      if (m % 12 === 0) paymentSeries.push(payment);

      const interest = balance * r;

      if (payment >= interest) {
        let principalPaid = payment - interest;
        // まず未払利息に充当してから元本へ
        if (unpaidInterest > 0) {
          const toUnpaid = Math.min(principalPaid, unpaidInterest);
          unpaidInterest -= toUnpaid;
          principalPaid -= toUnpaid;
        }
        balance -= principalPaid;
        if (balance < 0) balance = 0;
      } else {
        // 返済額が利息に満たない → 元本は減らず、不足分を繰越
        unpaidInterest += interest - payment;
      }

      // 通常返済での完済（特に期間短縮で前倒し完済する場合）
      if (balance + unpaidInterest <= 1e-9) { balance = 0; unpaidInterest = 0; paidOff = true; }

      if ((m + 1) % 12 === 0) {
        // ── 年末の繰上返済 ──
        const yr = (m + 1) / 12;
        if (!paidOff) {
          const intended = annualPrepay + (lumpByYear[yr] || 0);
          if (intended > 0) {
            // 残債を超えては払えない＝実際に繰り上げる現金は残債まで
            const actual = Math.min(intended, balance + unpaidInterest);
            prepaySeries[yr] = actual;
            let rem = actual;
            const toUnpaid = Math.min(rem, unpaidInterest);
            unpaidInterest -= toUnpaid; rem -= toUnpaid;
            balance = Math.max(0, balance - rem);
            if (balance + unpaidInterest <= 1e-9) {
              balance = 0; unpaidInterest = 0; paidOff = true;
            } else if (prepayMode === 'reduce' && (m + 1) < totalMonths) {
              // 当初満期を固定して、残り期間で月返済額を引き下げる
              const rNext = annualRateAt(m + 1, { initialRate, loanType, scenario }) / 100 / 12;
              payment = monthlyPayment(balance + unpaidInterest, rNext, totalMonths - (m + 1));
            } else if (prepayMode === 'shorten') {
              // 返済額は据え置き、満期を前倒し（＝期間短縮）。次回改定はこの短い満期で再計算する。
              const rNext = annualRateAt(m + 1, { initialRate, loanType, scenario }) / 100 / 12;
              const n2 = monthsToPayoff(balance + unpaidInterest, rNext, payment);
              if (isFinite(n2)) maturityMonth = Math.min(maturityMonth, (m + 1) + Math.ceil(n2));
            }
          }
        }
        balanceSeries.push(Math.max(0, balance + unpaidInterest));
      }
    }

    return { balance: balanceSeries, payment: paymentSeries, prepaySeries };
  }

  /** 残債の推移のみを返す（後方互換のための薄いラッパー）。 */
  function loanBalanceSeries(params) {
    return simulateLoan(params).balance;
  }

  // ───────── 物件価格 ─────────

  // 市況シナリオの乗数（経過年 t）
  function downFactor(t) { return Math.max(0.18, 1 - 0.035 * t); }
  function upFactor(t)   { return 1 + 0.016 * t; }

  // 土地は建物全体より変動が穏やかと想定し、別の乗数を使う
  function landDownFactor(t) { return Math.max(0.45, 1 - 0.022 * t); }
  function landUpFactor(t)   { return 1 + 0.012 * t; }

  /**
   * 物件価格の推移を標準・下落・上昇の3配列で返す（各 years+1 個）。
   * @returns {{normal:number[], down:number[], up:number[]}}
   */
  function propertyPriceSeries({ price, propertyType, buildingValue, years }) {
    const n = years + 1;
    const normal = [], down = [], up = [];

    if (propertyType === 'house') {
      const building0 = Math.min(buildingValue, price);
      const land0 = price - building0;
      for (let t = 0; t < n; t++) {
        // 建物：約22年で残価（10%）まで線形に減価、以降は横ばい。市況非依存。
        const building = building0 * Math.max(0.1, 1 - (0.9 / 22) * t);
        normal.push(building + land0);                    // 土地は標準で横ばい
        down.push(building + land0 * landDownFactor(t));
        up.push(building + land0 * landUpFactor(t));
      }
    } else {
      // マンション：単一資産。緩やかに減価し床値(66%)へ漸近、市況シナリオを乗算。
      for (let t = 0; t < n; t++) {
        const base = price * (0.66 + 0.34 * Math.exp(-0.12 * t));
        normal.push(base);
        down.push(base * downFactor(t));
        up.push(base * upFactor(t));
      }
    }

    return { normal, down, up };
  }

  // ───────── サマリー ─────────

  /**
   * 指定年における残債・物件価格・余裕（差）を返す。
   * gap = price − balance（負ならアンダーウォーター）
   */
  function summaryAt(year, loanSeries, priceNormalSeries) {
    const idx = Math.max(0, Math.min(year, loanSeries.length - 1));
    const balance = loanSeries[idx] ?? 0;
    const price = priceNormalSeries[idx] ?? 0;
    return { balance, price, gap: price - balance };
  }

  /**
   * アンダーウォーター（残債 > 物件価格・標準）に転落する最初の年を返す。
   * 転落しない場合は null。
   */
  function underwaterYear(loanSeries, priceNormalSeries) {
    const len = Math.min(loanSeries.length, priceNormalSeries.length);
    for (let t = 0; t < len; t++) {
      if (loanSeries[t] > priceNormalSeries[t]) return t;
    }
    return null;
  }

  // ───────── 買う vs 借りる（ページ2）の純粋計算 ─────────
  //
  // すべて DOM 非依存。金額は万円、成長率は小数（0.015 = 1.5%）で受け取る。
  // ページ2の compare.js から利用。将来ページ1へ「もらえるお金」を展開する際もここを共有する。

  /** 住宅ローン控除の借入限度額（万円）。世帯・性能・新築/中古で決まる。 */
  function deductionLimit(newused, performance, household) {
    const young = household === 'young';
    if (newused === 'used') {
      // 中古：世帯上乗せなし、長期優良等=3000 / その他=2000
      return (performance === 'energy' || performance === 'none') ? 2000 : 3000;
    }
    switch (performance) {
      case 'gx':
      case 'chouki': return young ? 5000 : 4500;
      case 'zeh':    return young ? 4500 : 3500;
      case 'energy': return young ? 3000 : 2000;
      default:       return 0; // 新築・省エネ基準なしは原則対象外
    }
  }

  /** 省エネ補助（川崎＝地域6・5〜8地域、万円）。給湯省エネは +15万。 */
  function subsidy(newused, performance, household, kyutou) {
    let s = 0;
    if (newused === 'new') {
      const young = household === 'young';
      if (performance === 'gx') s = 110;            // 全世帯
      else if (performance === 'chouki') s = young ? 75 : 0;
      else if (performance === 'zeh') s = young ? 35 : 0;
    }
    if (kyutou) s += 15; // 給湯省エネ（新築・中古とも対象）
    return s;
  }

  /** 年収（万円）→ 住宅ローン控除に使える年間の税額キャパ（万円・所得税＋住民税控除上限）。 */
  function taxCapacity(incomeMan) {
    const income = incomeMan * 10000;
    if (income <= 0) return 0;
    let kyuyo; // 給与所得控除
    if (income <= 1625000) kyuyo = 550000;
    else if (income <= 1800000) kyuyo = income * 0.4 - 100000;
    else if (income <= 3600000) kyuyo = income * 0.3 + 80000;
    else if (income <= 6600000) kyuyo = income * 0.2 + 440000;
    else if (income <= 8500000) kyuyo = income * 0.1 + 1100000;
    else kyuyo = 1950000;
    const shotoku = income - kyuyo;        // 給与所得
    const shaho = income * 0.15;           // 社会保険料（概算）
    const taxableIT = Math.max(0, shotoku - shaho - 480000); // 所得税課税所得（基礎控除48万）
    const taxableJU = Math.max(0, shotoku - shaho - 430000); // 住民税課税所得（基礎控除43万）
    const brackets = [[1950000, 0.05, 0], [3300000, 0.10, 97500], [6950000, 0.20, 427500],
      [9000000, 0.23, 636000], [18000000, 0.33, 1536000], [40000000, 0.40, 2796000], [Infinity, 0.45, 4796000]];
    let it = 0;
    for (const [cap, rate, ded] of brackets) { if (taxableIT <= cap) { it = Math.max(0, taxableIT * rate - ded); break; } }
    const juminCap = Math.min(taxableJU * 0.05, 97500); // 住民税からの控除上限
    return (it + juminCap) / 10000; // 万円
  }

  /** 固定資産税の新築軽減（建物分1/2）の年数。戸建3/5・マンション5/7（長期優良で延長）。 */
  function propertyTaxReductionYears(newused, propertyType, performance) {
    if (newused !== 'new') return 0;
    const longLife = (performance === 'chouki' || performance === 'gx');
    if (propertyType === 'house') return longLife ? 5 : 3;
    return longLife ? 7 : 5; // mansion
  }

  /** 贈与非課税の枠（万円・親1人あたり）。省エネ等住宅=1000／その他=500。 */
  function giftTaxFreeLimit(performance) {
    return performance === 'none' ? 500 : 1000;
  }

  /**
   * もらえる・減らせるお金を条件と残債カーブから算出。
   * balanceSeries は simulateLoan().balance（年末残高）。
   * @returns 控除の年次配列・固定資産税軽減の年次配列・各合計など。
   */
  function gains(opts) {
    const { balanceSeries, H, newused, performance, household, borrow,
      incomeMain, incomeSpouse, kyutou, buildingTax, propertyType, ratioMain } = opts;

    const limit = deductionLimit(newused, performance, household);
    const period = newused === 'used' ? 10 : 13;
    const capMain = taxCapacity(incomeMain);
    const capSpouse = borrow === 'pair' ? taxCapacity(incomeSpouse) : 0;
    const ratio = borrow === 'pair' ? Math.max(0, Math.min(1, ratioMain)) : 1;

    const annualDed = [];
    for (let y = 1; y <= H; y++) {
      if (limit > 0 && y <= period) {
        const bal = balanceSeries[y] ?? 0;
        if (borrow === 'pair') {
          const dMain = Math.min(Math.min(bal * ratio, limit) * 0.007, capMain);
          const dSpouse = Math.min(Math.min(bal * (1 - ratio), limit) * 0.007, capSpouse);
          annualDed[y] = Math.max(0, dMain) + Math.max(0, dSpouse);
        } else {
          annualDed[y] = Math.max(0, Math.min(Math.min(bal, limit) * 0.007, capMain));
        }
      } else annualDed[y] = 0;
    }
    const dedTotal = annualDed.reduce((a, b) => a + b, 0);
    const subTotal = subsidy(newused, performance, household, kyutou);

    const ptaxYears = propertyTaxReductionYears(newused, propertyType, performance);
    const ptaxPerYear = buildingTax * 0.5;
    const reductionByYear = [];
    for (let y = 1; y <= H; y++) reductionByYear[y] = (y <= ptaxYears) ? ptaxPerYear : 0;
    const ptaxTotal = reductionByYear.reduce((a, b) => a + b, 0);

    return {
      limit, period, capMain, capSpouse, ratio,
      annualDed, dedTotal, subTotal, ptaxYears, reductionByYear, ptaxTotal,
      gainTotal: dedTotal + subTotal + ptaxTotal,
    };
  }

  /**
   * 購入・賃貸の累積支出カーブと内訳合計を構築（DOM非依存）。
   * 成長率（priceGrowth/passthrough/rentGrowth/sittingGrowth）は小数で渡す。
   */
  function compareCumulative(opts) {
    const {
      H, loanYears, payment, prepaySeries = [], downPayment, buyInit, buyMonthly, buyBiennial,
      annualDed, reductionByYear, subTotal, useResale, priceNormal, sellCostRate = 0.04,
      rentMonthly0, rentInit, rentBiennial, rentMode,
      priceGrowth, passthrough, rentGrowth, moveEvery, sittingGrowth,
    } = opts;

    const resaleValue = (t) => (priceNormal[Math.min(t, priceNormal.length - 1)] ?? 0) * (1 - sellCostRate);
    const marketRentAnnual = (t) => {
      if (rentMode === 'fixed') return rentMonthly0 * 12 * Math.pow(1 + rentGrowth, t);
      const priceUp = Math.pow(1 + priceGrowth, t) - 1;
      return rentMonthly0 * 12 * (1 + passthrough * priceUp);
    };

    const buyCum = [], buyCumNet = [], rentCum = [];
    let buyAcc = downPayment + buyInit - subTotal; // 0年目
    let rentAcc = rentInit;                        // 0年目
    buyCum.push(buyAcc);
    buyCumNet.push(buyAcc - (useResale ? resaleValue(0) : 0));
    rentCum.push(rentAcc);

    let signedAnnual = rentMonthly0 * 12, signedYear = 0;
    let moveCount = 0, rentPayOnly = 0, updateFeeTotal = 0, moveInitTotal = 0, buyLoanTotal = 0, prepayTotal = 0;

    for (let t = 1; t <= H; t++) {
      const loanThisYear = t <= loanYears ? payment[t - 1] * 12 : 0;
      const prepayThisYear = prepaySeries[t] || 0; // 繰上返済の現金支出（残債まで）
      buyLoanTotal += loanThisYear;
      prepayTotal += prepayThisYear;
      buyAcc += loanThisYear + prepayThisYear + buyMonthly * 12;
      if (t % 2 === 0) buyAcc += buyBiennial;
      buyAcc -= (annualDed[t] || 0);
      buyAcc -= (reductionByYear[t] || 0);
      buyCum.push(buyAcc);
      buyCumNet.push(buyAcc - (useResale ? resaleValue(t) : 0));

      const moved = moveEvery > 0 && t % moveEvery === 0;
      if (moved) { rentAcc += rentInit; moveInitTotal += rentInit; moveCount++; signedAnnual = marketRentAnnual(t); signedYear = t; }
      const thisRent = signedAnnual * Math.pow(1 + sittingGrowth, t - signedYear);
      rentAcc += thisRent; rentPayOnly += thisRent;
      if (t % 2 === 0 && !moved) { rentAcc += rentBiennial; updateFeeTotal += rentBiennial; }
      rentCum.push(rentAcc);
    }

    const buySeries = useResale ? buyCumNet : buyCum;
    let breakYear = null;
    for (let t = 0; t <= H; t++) { if (buySeries[t] <= rentCum[t]) { breakYear = t; break; } }

    return {
      buyCum, buyCumNet, rentCum, buySeries,
      buyFinal: buySeries[H], rentFinal: rentCum[H], breakYear,
      buyLoanTotal, prepayTotal, buyMonthlyTotal: buyMonthly * 12 * H, buyBiennialTotal: buyBiennial * Math.floor(H / 2),
      dedApplied: annualDed.reduce((a, b) => a + (b || 0), 0),
      ptaxApplied: reductionByYear.reduce((a, b) => a + (b || 0), 0),
      resaleCredit: useResale ? resaleValue(H) : 0,
      rentPayOnly, updateFeeTotal, moveInitTotal, moveCount,
    };
  }

  window.HomeLoan = window.HomeLoan || {};
  window.HomeLoan.calc = {
    monthlyPayment,
    annualRateAt,
    simulateLoan,
    loanBalanceSeries,
    propertyPriceSeries,
    summaryAt,
    underwaterYear,
    // 買う vs 借りる
    deductionLimit,
    subsidy,
    taxCapacity,
    propertyTaxReductionYears,
    giftTaxFreeLimit,
    gains,
    compareCumulative,
  };
})();
