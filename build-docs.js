/*
 * build-docs.js — リポジトリの markdown 資料を、GitHub Pages 公開用の UTF-8 HTML に変換する。
 *
 * 実行： node build-docs.js
 * 入力： リポジトリ直下の README.md と各資料 .md（下の SOURCES）
 * 出力： docs/ 配下に同名の .html
 *
 * 依存ライブラリなし（最小の markdown→HTML 変換を内蔵）。対応：見出し・表(GFM)・箇条書き
 * （ネスト可）・番号付き・引用・水平線・段落・**強調**・`コード`・[リンク](...)・<br>。
 * リンクの拡張子 .md は .html に書き換える（資料どうしの相互リンクを公開側で成立させるため）。
 *
 * markdown 本体は GitHub 上でのリポジトリ閲覧用に直下へ残す（これは公開用の複製を作るだけ）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'docs');

// 公開する markdown（作業メモは内部用なので除外）
const SOURCES = [
  'README.md',
  '川崎市宮前区_物件価格見通し.md',
  '住宅ローン金利_団信オプションと変動金利見通し.md',
  '住宅ローン以外でかかる費用.md',
  '住宅取得でもらえるお金・減税の試算.md',
  '家賃と物件価格の関係.md',
];

// ───────── インライン変換 ─────────
function inline(t) {
  t = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  t = t.replace(/&lt;br\s*\/?&gt;/g, '<br>');            // 許可タグ：<br>
  t = t.replace(/`([^`]+)`/g, (m, c) => '<code>' + c + '</code>');
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, txt, url) => {
    if (!/^https?:/.test(url)) {                           // ローカルリンクのみ調整
      url = url.replace(/\.md(#[^)]*)?$/, '.html$1');       // .md リンク → .html
      url = url.replace(/^docs\//, '');                     // 公開HTMLは docs/ 内なので接頭辞を外す
    }
    return '<a href="' + url + '">' + txt + '</a>';
  });
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return t;
}

const indentOf = (s) => (s.match(/^(\s*)/)[1] || '').length;
const splitRow = (s) => s.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isTableSep = (s) => /^\s*\|?[\s:|-]+\|?\s*$/.test(s) && s.includes('-');

// ───────── 箇条書き（インデントでネスト） ─────────
function parseList(lines, start) {
  const baseIndent = indentOf(lines[start]);
  const ordered = /^\s*\d+\.\s+/.test(lines[start]);
  const items = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) {
      let j = i + 1;
      while (j < lines.length && /^\s*$/.test(lines[j])) j++;
      if (j < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[j]) && indentOf(lines[j]) >= baseIndent) { i = j; continue; }
      break;
    }
    const ind = indentOf(line);
    const m = line.match(/^\s*([-*]|\d+\.)\s+(.*)$/);
    if (!m || ind < baseIndent) break;
    if (ind > baseIndent) {
      const [sub, ni] = parseList(lines, i);
      if (items.length) items[items.length - 1].children += sub;
      i = ni;
      continue;
    }
    items.push({ text: m[2], children: '' });
    i++;
  }
  const tag = ordered ? 'ol' : 'ul';
  const out = '<' + tag + '>' + items.map((it) => '<li>' + inline(it.text) + it.children + '</li>').join('') + '</' + tag + '>';
  return [out, i];
}

// ───────── ブロック変換 ─────────
function mdToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }

    if (/^\s*---+\s*$/.test(line)) { html.push('<hr>'); i++; continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { html.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }

    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const header = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      let t = '<div class="table-wrap"><table><thead><tr>' + header.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      for (const r of rows) t += '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
      t += '</tbody></table></div>';
      html.push(t);
      continue;
    }

    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      html.push('<blockquote>' + buf.map((b) => (b.trim() === '' ? '' : inline(b))).join('<br>') + '</blockquote>');
      continue;
    }

    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const [listHtml, ni] = parseList(lines, i);
      html.push(listHtml);
      i = ni;
      continue;
    }

    const buf = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) &&
      !/^\s*(#{1,6}\s|---+\s*$|>|\|)/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
      buf.push(lines[i]); i++;
    }
    html.push('<p>' + buf.map(inline).join('<br>') + '</p>');
  }
  return html.join('\n');
}

// ───────── HTML テンプレート ─────────
const STYLE = `
  *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
  body{font-family:'Hiragino Sans','Yu Gothic UI','Meiryo',sans-serif;background:#f0f2f5;color:#1a1a2e;line-height:1.8}
  .doc-header{background:linear-gradient(135deg,#1a1a2e,#16213e);color:#fff;padding:18px 24px;box-shadow:0 2px 8px rgba(0,0,0,.3)}
  .doc-header-inner{max-width:880px;margin:0 auto}
  .doc-header .site{font-size:.8rem;color:#a8b2c8;letter-spacing:.05em}
  .doc-header nav{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
  .doc-header nav a{padding:7px 14px;border-radius:8px;font-size:.82rem;font-weight:700;text-decoration:none;color:#a8b2c8;background:rgba(255,255,255,.08);transition:all .15s}
  .doc-header nav a:hover{background:rgba(255,255,255,.18);color:#fff}
  main.doc{max-width:880px;margin:24px auto;padding:32px 36px;background:#fff;border-radius:12px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
  main.doc h1{font-size:1.5rem;font-weight:800;margin:0 0 18px;padding-bottom:12px;border-bottom:3px solid #4a6fa5}
  main.doc h2{font-size:1.2rem;font-weight:800;margin:32px 0 12px;padding-left:12px;border-left:5px solid #4a6fa5}
  main.doc h3{font-size:1.05rem;font-weight:700;margin:24px 0 10px;color:#2f5596}
  main.doc h4{font-size:.95rem;font-weight:700;margin:18px 0 8px;color:#444}
  main.doc p{margin:10px 0}
  main.doc ul,main.doc ol{margin:10px 0 10px 1.6em}
  main.doc li{margin:5px 0}
  main.doc a{color:#3557a0;text-decoration:none;border-bottom:1px solid rgba(53,87,160,.3)}
  main.doc a:hover{border-bottom-color:#3557a0}
  main.doc strong{color:#1a1a2e}
  main.doc code{background:#f0f2f5;border-radius:4px;padding:1px 6px;font-size:.88em;font-family:'SFMono-Regular',Consolas,monospace;color:#c0392b}
  main.doc hr{border:none;border-top:1px solid #e8eaf0;margin:24px 0}
  main.doc blockquote{background:#f8f9fc;border-left:4px solid #c5cbd6;border-radius:0 8px 8px 0;padding:12px 16px;margin:14px 0;color:#555;font-size:.92rem}
  .table-wrap{overflow-x:auto;margin:14px 0}
  main.doc table{border-collapse:collapse;width:100%;font-size:.86rem;min-width:480px}
  main.doc th,main.doc td{border:1px solid #e2e5ec;padding:8px 12px;text-align:left;vertical-align:top}
  main.doc thead th{background:#eef3fb;color:#2f5596;font-weight:700;white-space:nowrap}
  main.doc tbody tr:nth-child(even){background:#fafbfd}
  .doc-foot{max-width:880px;margin:0 auto 32px;padding:0 36px;font-size:.78rem;color:#aaa;text-align:center}
`;

const template = (title, body) => `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="doc-header"><div class="doc-header-inner">
  <div class="site">住宅購入シミュレーション ── 算出方法と数値の資料</div>
  <nav>
    <a href="index.html">① 残債シミュレーション</a>
    <a href="compare.html">② 買う vs 借りる</a>
    <a href="README.html">仕様・資料トップ</a>
  </nav>
</div></header>
<main class="doc">
${body}
</main>
<p class="doc-foot">※ 本資料は調査時点の制度・相場に基づく概算です。実際の数値は物件・金融機関・市況・税制で変わります。</p>
</body>
</html>`;

// ───────── 変換実行 ─────────
let count = 0;
for (const src of SOURCES) {
  const srcPath = path.join(ROOT, src);
  if (!fs.existsSync(srcPath)) { console.warn('skip (not found):', src); continue; }
  const md = fs.readFileSync(srcPath, 'utf8');
  const titleMatch = md.match(/^#\s+(.*)$/m);
  const title = titleMatch ? titleMatch[1].replace(/[*`]/g, '') : src.replace(/\.md$/, '');
  const body = mdToHtml(md);
  const outName = src.replace(/\.md$/, '.html');
  fs.writeFileSync(path.join(OUT, outName), template(title, body), 'utf8');
  console.log('✓', src, '→ docs/' + outName);
  count++;
}
console.log(`\n${count} 件を docs/ に生成しました。`);
