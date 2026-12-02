#!/usr/bin/env node
'use strict';
/* ==========================================================================
   CHÈN DẤU VÙNG CHO SEO-AGENT CMS (chạy MỘT lần; chạy lại không đổi gì)

   Chạy:   node tools/kb/site-markers.cjs [--check]
   Thêm các dòng chú thích vô hình quanh những khối CMS được sửa chữ:
     index.html   <!-- SITE:TÊN --> … <!-- /SITE:TÊN -->   (đặt trên dòng riêng, ngoài thẻ, không đổi cách hiển thị)
     js/i18n.js   Object.assign(EN, { /* SITE:I18N *\/ /* /SITE:I18N *\/ });   ngay sau từ điển EN (rỗng = như cũ)
     _redirects   # BEGIN SITE:REDIRECTS … # END SITE:REDIRECTS  quanh các quy tắc
   Sau khi chèn, tệp tự kiểm: bỏ các dòng vừa thêm thì phải ra đúng tệp cũ.
   ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

/**
 * Vùng của index.html. start: chuỗi có trên dòng mở đầu. tag: thẻ của khối (đếm thẻ mở/đóng để tìm dòng kết thúc);
 * end: hoặc chuỗi có trên dòng kết thúc (khi vùng không phải một thẻ).
 */
const INDEX_REGIONS = [
  { name: 'HEAD', start: '<title>', end: '<meta name="twitter:image:alt"' },
  { name: 'JSONLD', start: '<script type="application/ld+json">', tag: 'script' },
  { name: 'GTM-NOSCRIPT', start: '<noscript><iframe src="https://www.googletagmanager.com/ns.html', tag: 'noscript' },
  { name: 'NAV', start: '<header class="nav" id="nav">', tag: 'header' },
  { name: 'MENU', start: '<div class="menu" id="menu"', tag: 'div' },
  { name: 'HERO', start: '<section class="hero" id="trang-chu"', tag: 'section' },
  { name: 'ABOUT', start: 'id="gioi-thieu"', tag: 'section' },
  { name: 'VALUES', start: 'id="gia-tri"', tag: 'section' },
  { name: 'SKILLS', start: 'id="nang-luc"', tag: 'section' },
  { name: 'PROCESS', start: 'id="quy-trinh"', tag: 'section' },
  { name: 'PROJECTS', start: 'id="du-an"', tag: 'section' },
  { name: 'PARTNERS', start: 'id="doi-tac"', tag: 'section' },
  { name: 'FEEDBACK', start: 'id="feedback"', tag: 'section' },
  { name: 'CONTACT', start: 'id="lien-he"', tag: 'section' },
  { name: 'FOOTER', start: '<footer class="footer">', tag: 'footer' },
];

function countTag(line, tag) {
  const open = (line.match(new RegExp(`<${tag}(?=[\\s>])`, 'g')) || []).length;
  const close = (line.match(new RegExp(`</${tag}>`, 'g')) || []).length;
  return open - close;
}

function markIndex(text) {
  if (text.includes('<!-- SITE:')) return { text, added: 0 };
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(eol);
  const inserts = []; // [dòng, chuỗi, trước|sau]
  let from = 0;
  for (const r of INDEX_REGIONS) {
    const s = lines.findIndex((l, i) => i >= from && l.includes(r.start) && (!r.tag || l.trimStart().startsWith(`<${r.tag}`)));
    if (s < 0) throw new Error(`index.html: không thấy dòng mở của vùng ${r.name} (${r.start})`);
    let e = -1;
    if (r.end) e = lines.findIndex((l, i) => i >= s && l.includes(r.end));
    else {
      let depth = 0;
      for (let i = s; i < lines.length; i++) { depth += countTag(lines[i], r.tag); if (depth <= 0) { e = i; break; } }
    }
    if (e < 0) throw new Error(`index.html: không thấy dòng kết thúc của vùng ${r.name}`);
    const indent = /^\s*/.exec(lines[s])[0];
    inserts.push([s, `${indent}<!-- SITE:${r.name} -->`, 'before'], [e, `${indent}<!-- /SITE:${r.name} -->`, 'after']);
    from = e + 1;
  }
  const out = [];
  lines.forEach((l, i) => {
    for (const [n, m, w] of inserts) if (n === i && w === 'before') out.push(m);
    out.push(l);
    for (const [n, m, w] of inserts) if (n === i && w === 'after') out.push(m);
  });
  return { text: out.join(eol), added: inserts.length };
}

function markI18n(text) {
  if (text.includes('/* SITE:I18N */')) return { text, added: 0 };
  const at = text.indexOf('const VI = Object.create(null);');
  if (at < 0) throw new Error('js/i18n.js: không thấy "const VI = Object.create(null);" (ngay sau từ điển EN)');
  const lineStart = text.lastIndexOf('\n', at) + 1;
  const indent = text.slice(lineStart, at);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const block = [
    `${indent}// Bản dịch do SEO-Agent CMS quản lý (tools/kb/build-site.cjs ghi). Đừng sửa tay trong vùng này; vùng rỗng = như cũ.`,
    `${indent}Object.assign(EN, {`,
    `${indent}  /* SITE:I18N */`,
    `${indent}  /* /SITE:I18N */`,
    `${indent}});`,
    '',
    '',
  ].join(eol);
  return { text: text.slice(0, lineStart) + block + text.slice(lineStart), added: 5 };
}

function markRedirects(text) {
  if (text.includes('# BEGIN SITE:REDIRECTS')) return { text, added: 0 };
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(eol);
  // đoạn chú thích giới thiệu đầu tệp (tới dòng trống đầu tiên) để ngoài vùng; phần sau là của CMS
  const firstBlank = lines.findIndex(l => !l.trim());
  const s = lines[0] && lines[0].startsWith('#') && firstBlank > 0 ? firstBlank + 1 : 0;
  let e = lines.length;
  while (e > s && !lines[e - 1].trim()) e--;
  const out = [...lines.slice(0, s), '# BEGIN SITE:REDIRECTS (SEO-Agent CMS quản lý phần giữa hai dòng này, sửa ở Quản trị web → Chuyển hướng)', ...lines.slice(s, e), '# END SITE:REDIRECTS', ...lines.slice(e)];
  return { text: out.join(eol), added: 2 };
}

/** Bỏ đúng các dòng do tệp này chèn để kiểm phần còn lại y hệt tệp cũ. */
function unmark(text) {
  return text
    .replace(/^[ \t]*<!-- \/?SITE:[A-Z0-9_-]+ -->\r?\n/gm, '')
    .replace(/^[ \t]*\/\/ Bản dịch do SEO-Agent CMS[^\n]*\n[ \t]*Object\.assign\(EN, \{\r?\n[ \t]*\/\* SITE:I18N \*\/\r?\n[\s\S]*?\/\* \/SITE:I18N \*\/\r?\n[ \t]*\}\);\r?\n\r?\n/m, '')
    .replace(/^# (BEGIN|END) SITE:REDIRECTS[^\n]*\n/gm, '');
}

function main(argv) {
  const check = argv.includes('--check');
  const jobs = [['index.html', markIndex], ['js/i18n.js', markI18n], ['_redirects', markRedirects]];
  let total = 0;
  for (const [rel, fn] of jobs) {
    const f = path.join(ROOT, rel);
    const before = fs.readFileSync(f, 'utf8');
    const { text, added } = fn(before);
    if (!added) { console.log(`  = ${rel}: đã có dấu vùng`); continue; }
    if (unmark(text) !== before) throw new Error(`${rel}: kiểm lại thất bại (bỏ dấu không ra đúng tệp cũ), không ghi`);
    total += added;
    if (!check) fs.writeFileSync(f, text);
    console.log(`  ${check ? '?' : '✓'} ${rel}: thêm ${added} dòng dấu vùng`);
  }
  console.log(check ? `site-markers: sẽ thêm ${total} dòng (chưa ghi vì --check).` : `site-markers: đã thêm ${total} dòng.`);
  return 0;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error('site-markers: ' + e.message); process.exit(1); }
}
module.exports = { main, markIndex, markI18n, markRedirects, unmark, INDEX_REGIONS };
