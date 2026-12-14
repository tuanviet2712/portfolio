#!/usr/bin/env node
'use strict';
/* ==========================================================================
   GHÉP THAY ĐỔI WEBSITE TỪ SEO-AGENT CMS (Node 18+, không cần cài thư viện)

   Chạy:   node tools/kb/build-site.cjs --edits <tệp edits.json> [--check]
   Workflow .github/workflows/dang-site.yml chạy lệnh này TRƯỚC build-kb.cjs. Nội dung cuối do SEO-Agent dựng sẵn; tệp này:
     1. kiểm mỗi chỗ sắp ghi vẫn đúng như lúc CMS đọc (mã băm "base"): có người sửa tay thì DỪNG, không ghi đè gì;
     2. kiểm thay đổi KHÔNG đổi giao diện (lớp bảo vệ thứ hai, độc lập với CMS):
          khối HTML     chuỗi thẻ phải giống hệt bản cũ (chỉ chữ và giá trị thuộc tính được đổi)
          js/i18n.js    vùng CMS chỉ gồm các dòng 'chữ tiếng Việt': 'English',
          _redirects    vùng CMS chỉ gồm dòng trống, ghi chú, hoặc "đường-cũ đích mã"
          js/data*.js   đúng dạng window.SITE_DATA = {JSON};
          js/gtm.js     chỉ được khác bản cũ ở mã GTM-XXXX
     3. ghi nội dung mới vào giữa các dấu vùng:
          HTML  <!-- SITE:TÊN --> … <!-- /SITE:TÊN -->      (index.html, 404.html)
          JS    chú thích khối "SITE:TÊN" … "/SITE:TÊN"     (js/i18n.js)
          khác  # BEGIN SITE:TÊN … # END SITE:TÊN            (_redirects)
        hoặc ghi đè cả tệp (js/data.js, js/gtm.js) / kiểm tệp nhị phân đã tải (CV).
   Các vùng <!-- KB:… --> nằm trong vùng SITE giữ nguyên nội dung hiện có (build-kb.cjs sinh lại ngay sau).
   --check: chỉ kiểm, không ghi. Mọi lỗi in ra cùng lúc; có lỗi thì không ghi tệp nào (thoát mã 1).
   ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { stableHash, readOverlay } = require('./site-data.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const WRITABLE = [
  /^tools\/kb\/site-data\/[a-z0-9-]+\.json$/, /^index\.html$/, /^404\.html$/, /^js\/(data|data\.min|i18n|gtm)\.js$/, /^_redirects$/,
  /^assets\/cv\/CV-Le-Tuan-Viet\.pdf$/,
  // ảnh tĩnh do CMS "Ảnh trên website" ghi đè (chỉ thao tác blob, đã kiểm mã băm); không bao giờ thư mục hiệu ứng, video, CV
  /^assets\/(?!hero\/|frames\/|process\/|video\/|hello\/|cv\/|kb\/seq\/)[a-z0-9][a-z0-9/_.-]*\.(webp|jpe?g|png|svg)$/i,
];
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
/** Bỏ nội dung các vùng KB:* lồng bên trong trước khi băm (bài mới làm đổi chúng, không phải sửa tay). Giống shared/src/site-cms/region.ts. */
const normalize = s => lf(s).replace(/(<!-- KB:([A-Z]+) -->)[\s\S]*?(<!-- \/KB:\2 -->)/g, '$1$3');
/** Xuống dòng LF (checkout trên Windows có thể là CRLF; mã băm CMS tính trên LF). */
function lf(s) { return s.replace(/\r\n/g, '\n'); }

function findRegion(text, name) {
  const forms = [
    [`<!-- SITE:${name} -->`, `<!-- /SITE:${name} -->`],
    ['/* SITE:' + name + ' *' + '/', '/* /SITE:' + name + ' *' + '/'],
  ];
  for (const [open, close] of forms) {
    const a = text.indexOf(open);
    if (a < 0) continue;
    const start = a + open.length;
    const end = text.indexOf(close, start);
    if (end < 0) throw new Error(`thiếu dấu đóng ${close}`);
    return { start, end };
  }
  const m = new RegExp(`# BEGIN SITE:${name}[^\\n]*\\n`).exec(text);
  if (m) {
    const start = m.index + m[0].length;
    const end = text.indexOf(`# END SITE:${name}`, start);
    if (end < 0) throw new Error(`thiếu dấu # END SITE:${name}`);
    return { start, end };
  }
  return null;
}

/** Giữ nội dung hiện có của các vùng KB:* lồng trong vùng SITE. */
function keepNestedKb(oldContent, newContent) {
  return newContent.replace(/(<!-- KB:([A-Z]+) -->)[\s\S]*?(<!-- \/KB:\2 -->)/g, (whole, open, name, close) => {
    const m = new RegExp(`<!-- KB:${name} -->([\\s\\S]*?)<!-- /KB:${name} -->`).exec(oldContent);
    return m ? open + m[1] + close : whole;
  });
}

/* ---------------- Lớp bảo vệ "không đổi giao diện" ---------------- */

/** Chuỗi tên thẻ theo thứ tự (bỏ chú thích). Hai bản có cùng chuỗi thẻ = cùng bố cục. */
function skeleton(html) {
  return (normalize(html).replace(/<!--[\s\S]*?-->/g, '').match(/<\/?[a-zA-Z][a-zA-Z0-9-]*/g) || []).join(' ').toLowerCase();
}

const I18N_LINE = /^\s*'(?:[^'\\\n]|\\.)*': '(?:[^'\\\n]|\\.)*',$/;
// 200 (Cloudflare "Proxying", 14/12/2026): chỉ đích trong website (bắt đầu bằng /). Cloudflare Pages không nhận 404 trong _redirects:
// dòng 404 là ghi chú "#!404 /đường-dẫn" (qua nhánh ghi chú), tools/kb/pages-gone.cjs biến chúng thành Pages Function lúc triển khai.
const REDIRECT_LINE = /^(?:\s*|#[^\n]*|\/[^\s?#]*\s+(?:\/\S*|https?:\/\/\S+)(?:\s+30[12378])?|\/[^\s?#]*\s+\/\S*\s+200)$/;

function guardEdit(e, oldContent, newContent) {
  if (e.op === 'region' && /\.html$/.test(e.file)) {
    if (skeleton(oldContent) !== skeleton(newContent)) return `${e.file} › vùng ${e.name}: bố cục (chuỗi thẻ) khác bản cũ, CMS chỉ được đổi chữ`;
    if (/<script\b(?![^>]*application\/ld\+json)/i.test(newContent) && !/<script\b(?![^>]*application\/ld\+json)/i.test(oldContent)) return `${e.file} › vùng ${e.name}: có thẻ script mới`;
  }
  if (e.op === 'region' && e.file === 'js/i18n.js') {
    const bad = newContent.split('\n').map(l => l.replace(/\r$/, '')).filter(l => l.trim() && !I18N_LINE.test(l));
    if (bad.length) return `js/i18n.js › vùng ${e.name}: dòng không phải cặp bản dịch: ${bad[0].slice(0, 80)}`;
  }
  if (e.op === 'region' && e.file === '_redirects') {
    const bad = newContent.split('\n').map(l => l.replace(/\r$/, '')).filter(l => !REDIRECT_LINE.test(l));
    if (bad.length) return `_redirects: dòng không hợp lệ: ${bad[0].slice(0, 80)}`;
  }
  if (e.op === 'file' && /^js\/data(\.min)?\.js$/.test(e.file)) {
    const m = /window\.SITE_DATA = ([\s\S]*);\s*$/.exec(newContent);
    if (!m) return `${e.file}: không đúng dạng window.SITE_DATA = {…};`;
    try { JSON.parse(m[1]); } catch { return `${e.file}: dữ liệu không phải JSON hợp lệ`; }
    if (/<\/script/i.test(newContent)) return `${e.file}: có chuỗi </script>`;
  }
  if (e.op === 'file' && e.file === 'js/gtm.js' && oldContent !== null) {
    if (newContent.replace(/GTM-[A-Z0-9]+/g, 'GTM') !== oldContent.replace(/GTM-[A-Z0-9]+/g, 'GTM')) return 'js/gtm.js: chỉ được đổi mã GTM';
  }
  return null;
}

function main(argv) {
  const check = argv.includes('--check');
  const ei = argv.indexOf('--edits');
  const editsFile = ei >= 0 ? path.resolve(argv[ei + 1]) : null;
  const errors = [];
  const writes = new Map(); // tệp → nội dung mới

  // lớp phủ site.json / legal.json phải khớp dữ liệu gốc hiện tại, nếu không CMS đang dựa trên bản cũ
  process.env.SITE_DATA_OFF = '1';
  try {
    const siteO = readOverlay('site.json');
    if (siteO) {
      delete require.cache[require.resolve('./site.cjs')];
      if (siteO.base_sha256 !== stableHash(require('./site.cjs'))) errors.push('tools/kb/site.cjs đã được sửa tay sau lần CMS nhập: mở SEO-Agent → Quản trị web → Đồng bộ từ website, rồi đăng lại.');
    }
    const legalO = readOverlay('legal.json');
    if (legalO) {
      delete require.cache[require.resolve('./legal-data.cjs')];
      if (legalO.base_sha256 !== stableHash(require('./legal-data.cjs').LEGAL_PAGES)) errors.push('tools/kb/legal-data.cjs đã được sửa tay sau lần CMS nhập: đồng bộ lại từ website rồi đăng lại.');
    }
  } finally { delete process.env.SITE_DATA_OFF; }

  const edits = editsFile ? JSON.parse(fs.readFileSync(editsFile, 'utf8')).edits || [] : [];
  const current = new Map();
  const read = f => {
    if (writes.has(f)) return writes.get(f);
    if (!current.has(f)) current.set(f, fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : null);
    return current.get(f);
  };

  for (const e of edits) {
    if (!e || typeof e.file !== 'string' || e.file.includes('..') || !WRITABLE.some(re => re.test(e.file))) { errors.push(`đường dẫn không được phép: ${e && e.file}`); continue; }
    if (/^assets\//.test(e.file) !== (e.op === 'blob')) { errors.push(`${e.file}: tệp trong assets/ chỉ được thay bằng tệp nhị phân đã kiểm mã băm, và tệp nhị phân chỉ được ghi dưới assets/`); continue; }
    try {
      if (e.op === 'region') {
        const text = read(e.file);
        if (text === null) { errors.push(`${e.file}: không có tệp`); continue; }
        const r = findRegion(text, e.name);
        if (!r) { errors.push(`${e.file}: chưa có dấu vùng SITE:${e.name} (chạy node tools/kb/site-cms-install.cjs)`); continue; }
        const old = text.slice(r.start, r.end);
        const oldHash = sha(normalize(old));
        // chấp nhận: đúng bản CMS đã đọc; đúng bản mà một lượt trước của CMS đã ghi rồi mới lỗi (commit xong, triển khai hỏng);
        // hoặc đã đúng bản mới (chạy lại cùng gói)
        const applied = normalize(old) === normalize(keepNestedKb(old, String(e.content)));
        if (oldHash !== e.base_sha256 && !(e.alt_base_sha256 || []).includes(oldHash) && !applied) { errors.push(`${e.file} › vùng ${e.name} đã được sửa tay sau lần CMS đọc: đồng bộ lại từ website trong SEO-Agent rồi đăng lại.`); continue; }
        const next = keepNestedKb(old, String(e.content));
        const why = guardEdit(e, old, next);
        if (why) { errors.push(why); continue; }
        writes.set(e.file, text.slice(0, r.start) + next + text.slice(r.end));
      } else if (e.op === 'file') {
        const text = read(e.file);
        const known = h => h === e.base_sha256 || (e.alt_base_sha256 || []).includes(h);
        const same = text !== null && lf(text) === lf(String(e.content));
        if (text !== null && e.base_sha256 !== null && !known(sha(lf(text))) && !same) { errors.push(`${e.file} đã được sửa tay sau lần CMS đọc: đồng bộ lại từ website rồi đăng lại.`); continue; }
        if (text !== null && e.base_sha256 === null && !known(sha(lf(text))) && !same) { errors.push(`${e.file} đã tồn tại, CMS không ghi đè tệp chưa từng quản lý.`); continue; }
        const why = guardEdit(e, text, String(e.content));
        if (why) { errors.push(why); continue; }
        writes.set(e.file, String(e.content));
      } else if (e.op === 'blob') {
        const f = path.join(ROOT, e.file);
        if (!fs.existsSync(f)) { errors.push(`${e.file}: chưa tải tệp nhị phân`); continue; }
        if (sha(fs.readFileSync(f)) !== e.sha256) errors.push(`${e.file}: tệp đã tải không đúng mã băm`);
      } else errors.push(`thao tác lạ: ${e.op}`);
    } catch (err) { errors.push(`${e.file}: ${err.message}`); }
  }

  if (errors.length) {
    console.error('build-site: KHÔNG ghi gì vì có lỗi:');
    for (const m of errors) console.error('  ✗ ' + m);
    return 1;
  }
  if (check) { console.log(`build-site: kiểm xong ${edits.length} thay đổi, không có lỗi (chưa ghi vì --check).`); return 0; }
  let changed = 0;
  for (const [f, content] of writes) {
    const prev = fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : null;
    if (prev === content) continue;
    fs.writeFileSync(path.join(ROOT, f), content);
    changed++;
    console.log('  ✓ ' + f);
  }
  console.log(`build-site: ${edits.length} thay đổi, ${changed} tệp được ghi.`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { main, findRegion, normalize, keepNestedKb, skeleton, guardEdit };
