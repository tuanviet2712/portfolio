#!/usr/bin/env node
'use strict';
/* ==========================================================================
   CÀI SEO-AGENT CMS VÀO KHO WEBSITE (chạy MỘT lần; chạy lại không đổi gì)

   Chạy:   node tools/kb/site-cms-install.cjs [--check]
   Làm 3 chỉnh sửa nhỏ, có kiểm từng bước, và chèn dấu vùng (site-markers.cjs):
     1. tools/kb/site.cjs        `module.exports = {` → `const SITE_CONFIG = {`, cuối tệp xuất qua lớp phủ site-data.cjs
     2. tools/kb/legal-data.cjs  xuất LEGAL_PAGES qua lớp phủ site-data.cjs
     3. tools/kb/build-kb.cjs    mã GTM ở thẻ noscript lấy từ cấu hình (mặc định giữ GTM-MD6TDLJN)
   Khi chưa có tools/kb/site-data/*.json, website dựng ra y hệt trước khi cài.
   ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');

const KB = __dirname;
const steps = [
  {
    file: 'site.cjs',
    done: t => t.includes("require('./site-data.cjs').applySiteOverlay"),
    apply: t => {
      if ((t.match(/^module\.exports = \{$/gm) || []).length !== 1) throw new Error('không thấy đúng một dòng "module.exports = {"');
      const body = t.replace(/^module\.exports = \{$/m, 'const SITE_CONFIG = {');
      const end = body.lastIndexOf('\n};');
      if (end < 0) throw new Error('không thấy dòng "};" đóng cấu hình');
      return body.slice(0, end) + '\n};\n\n// Lớp phủ do SEO-Agent CMS quản lý (tools/kb/site-data/site.json, xem tools/kb/site-data.cjs). Chưa có tệp phủ = giữ nguyên cấu hình trên.\nmodule.exports = require(\'./site-data.cjs\').applySiteOverlay(SITE_CONFIG);' + body.slice(end + 3);
    },
  },
  {
    file: 'legal-data.cjs',
    done: t => t.includes("applyLegalOverlay"),
    apply: t => {
      if (!t.includes('module.exports = { LEGAL_PAGES };')) throw new Error('không thấy "module.exports = { LEGAL_PAGES };"');
      return t.replace('module.exports = { LEGAL_PAGES };', "// Lớp phủ do SEO-Agent CMS quản lý (tools/kb/site-data/legal.json). Chưa có tệp phủ = giữ nguyên danh sách trên.\nmodule.exports = { LEGAL_PAGES: require('./site-data.cjs').applyLegalOverlay(LEGAL_PAGES) };");
    },
  },
  {
    file: 'build-kb.cjs',
    done: t => t.includes('const GTM_ID ='),
    apply: t => {
      const n = (t.match(/ns\.html\?id=GTM-MD6TDLJN/g) || []).length;
      if (n !== 1) throw new Error(`cần đúng 1 chỗ "ns.html?id=GTM-MD6TDLJN", thấy ${n}`);
      if (!t.includes('const A = SITE.author;\n')) throw new Error('không thấy dòng "const A = SITE.author;"');
      return t
        .replace('const A = SITE.author;\n', "const A = SITE.author;\nconst GTM_ID = (SITE.tracking && SITE.tracking.gtm_id) || 'GTM-MD6TDLJN'; // SEO-Agent CMS: Cài đặt → Theo dõi\n")
        .replace('ns.html?id=GTM-MD6TDLJN', 'ns.html?id=${GTM_ID}');
    },
  },
];

function main(argv) {
  const check = argv.includes('--check');
  for (const s of steps) {
    const f = path.join(KB, s.file);
    const raw = fs.readFileSync(f, 'utf8');
    // checkout Windows (core.autocrlf=true) là CRLF: so khớp và sửa trên LF, ghi lại đúng kiểu xuống dòng của tệp
    const crlf = raw.includes('\r\n');
    const t = raw.replace(/\r\n/g, '\n');
    if (s.done(t)) { console.log(`  = ${s.file}: đã cài`); continue; }
    const out = s.apply(t);
    if (!check) fs.writeFileSync(f, crlf ? out.replace(/\n/g, '\r\n') : out);
    console.log(`  ${check ? '?' : '✓'} ${s.file}`);
  }
  fs.mkdirSync(path.join(KB, 'site-data'), { recursive: true });
  const keep = path.join(KB, 'site-data', 'README.md');
  if (!fs.existsSync(keep) && !check) fs.writeFileSync(keep, '# tools/kb/site-data\n\nTệp do SEO-Agent CMS sinh (site.json, legal.json). Không sửa tay: sửa trong SEO-Agent → Quản trị web.\n');
  return runMarkers(check);
}

function runMarkers(check) {
  const { main } = require('./site-markers.cjs');
  return main(check ? ['--check'] : []);
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error('site-cms-install: ' + e.message); process.exit(1); }
}
