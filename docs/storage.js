/*
 * storage.js — シミュレーション条件のデータ管理層
 *
 * ページ間（ページ1: 残債シミュレーション / ページ2: 保有コスト・賃貸比較）で
 * 同じ条件を共有するための単一の情報源。localStorage に保存する。
 * ビルド不要のグローバルスクリプト。window.HomeLoan.storage に公開。
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'homeLoanSim.v1';
  const SCHEMA_VERSION = 1;

  const DEFAULT_STATE = {
    schemaVersion: SCHEMA_VERSION,
    propertyType: 'mansion',  // 'mansion' | 'house'
    price: 5000,              // 万円（購入価格）
    buildingValue: 1500,      // 万円（一戸建て時の建物代。土地代 = price - buildingValue）
    downPayment: 500,         // 万円（頭金）
    loanAmount: 4500,         // 万円（= price - downPayment、自動算出）
    loanType: 'variable',     // 'variable' | '10yr' | 'fixed'
    paymentRule: 'standard',  // 'standard'（大手:5年/125ルール） | 'none'（ネット:半年ごと即時）
    rate: 0.5,                // %（当初金利）
    scenario: 'mid',          // 'good' | 'mid' | 'bad'
    loanYears: 35,
    currentYear: 5,
    annualPrepay: 0,          // 万円/年（毎年の繰上返済。0で無効）
    lumpPrepays: [],          // 一時金の繰上返済 [{year, amount}]（複数可）
    prepayMode: 'shorten',    // 'shorten'（期間短縮） | 'reduce'（返済額軽減）
  };

  /**
   * localStorage から状態を読み込む。
   * 欠損キーは既定値で補完。schemaVersion 不一致／壊れたデータは既定値で返す。
   */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_STATE };
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) {
        return { ...DEFAULT_STATE };
      }
      // 既定値をベースに、保存値で上書き（未知キーの混入を防ぐ）
      const result = { ...DEFAULT_STATE };
      for (const key of Object.keys(DEFAULT_STATE)) {
        if (parsed[key] !== undefined) result[key] = parsed[key];
      }
      return result;
    } catch (e) {
      return { ...DEFAULT_STATE };
    }
  }

  /**
   * 状態を部分更新して保存する。既存の状態にマージする。
   * @returns {object} マージ後の完全な状態
   */
  function saveState(patch) {
    const current = loadState();
    const next = { ...current, ...patch, schemaVersion: SCHEMA_VERSION };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (e) {
      // localStorage が使えない環境（プライベートモード等）でも計算は継続させる
    }
    return next;
  }

  // ───────── ページ2固有の入力（買う vs 借りる） ─────────
  //
  // ①の共有stateとは別キー。①からは「もらえるお金」の算出条件として読み取り、
  // ②からは全入力の保存・復元に使う。両ページの単一の情報源。

  const COMPARE_KEY = 'homeLoanCompare.v1';
  const COMPARE_DEFAULT = {
    horizon: 35, buyInit: 250, buyMonthly: 4.0, buyBiennial: 0, useResale: true,
    newused: 'new', performance: 'chouki', household: 'young', borrow: 'single',
    incomeMain: 650, incomeSpouse: 400, kyutou: false, buildingTax: 10, mainRatio: 70, gift: 0,
    rentMonthly: 18, rentInit: 90, rentBiennial: 18, rentMode: 'linked',
    priceGrowth: 1.5, passthrough: 40, rentGrowth: 0.5,
    moveEvery: 0, sittingGrowth: 0.2,
  };

  function loadCompare() {
    try {
      const raw = localStorage.getItem(COMPARE_KEY);
      if (!raw) return { ...COMPARE_DEFAULT };
      const parsed = JSON.parse(raw);
      const out = { ...COMPARE_DEFAULT };
      for (const key of Object.keys(COMPARE_DEFAULT)) {
        if (parsed[key] !== undefined) out[key] = parsed[key];
      }
      return out;
    } catch (e) {
      return { ...COMPARE_DEFAULT };
    }
  }

  function saveCompare(patch) {
    const next = { ...loadCompare(), ...patch };
    try { localStorage.setItem(COMPARE_KEY, JSON.stringify(next)); } catch (e) { /* private mode等は無視 */ }
    return next;
  }

  window.HomeLoan = window.HomeLoan || {};
  window.HomeLoan.storage = {
    STORAGE_KEY,
    DEFAULT_STATE,
    loadState,
    saveState,
  };
  window.HomeLoan.compareStore = {
    COMPARE_KEY,
    COMPARE_DEFAULT,
    load: loadCompare,
    save: saveCompare,
  };
})();
