#!/usr/bin/env node
'use strict';
/* ==========================================================================
   ÁP GÓI ĐĂNG WEBSITE CỦA SEO-AGENT CMS (dùng trong .github/workflows/dang-site.yml)

   Chạy:   node tools/kb/site-apply-bundle.cjs <bundle.json> <edits.json đầu ra>
   Biến môi trường (chỉ cần khi gói có tệp nhị phân): ORIGIN, PULL_TOKEN, NONCE, SITE_RUN_ID.
   1. kiểm gói (đúng lượt đăng, mọi đường dẫn nằm trong danh sách được phép);
   2. ghi tools/kb/site-data/*.json;
   3. tải tệp nhị phân (CV) từ SEO-Agent và kiểm mã băm;
   4. ghi danh sách thay đổi cho build-site.cjs (chạy sau, bước đó mới kiểm và ghi index.html, js/*, _redirects).
   Thoát 2 = gói không hợp lệ (không ghi gì).
   ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA_FILE = /^tools\/kb\/site-data\/[a-z0-9-]+\.json$/;
// Ảnh tĩnh dưới assets/ (CMS "Ảnh trên website" ghi đè đúng tệp, cùng tên, cùng định dạng); không bao giờ ghi thư mục hiệu ứng, video, CV.
const IMAGE_FILE = /^assets\/(?!hero\/|frames\/|process\/|video\/|hello\/|cv\/|kb\/seq\/)[a-z0-9][a-z0-9/_.-]*\.(webp|jpe?g|png|svg)$/i;
const WRITABLE = [DATA_FILE, /^index\.html$/, /^404\.html$/, /^js\/(data|data\.min|i18n|gtm)\.js$/, /^_redirects$/, /^assets\/cv\/CV-Le-Tuan-Viet\.pdf$/, IMAGE_FILE];
const ok = p => typeof p === 'string' && !p.includes('..') && !p.includes('//') && WRITABLE.some(re => re.test(p));
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

async function main(argv) {
  const [bundleFile, editsOut] = argv;
  if (!bundleFile || !editsOut) { console.error('Dùng: node tools/kb/site-apply-bundle.cjs <bundle.json> <edits.json>'); return 2; }
  const b = JSON.parse(fs.readFileSync(bundleFile, 'utf8'));
  if (b.kind !== 'site') { console.error('không phải gói website'); return 2; }
  if (process.env.SITE_RUN_ID && b.run_id !== process.env.SITE_RUN_ID) { console.error('gói không đúng lượt đăng'); return 2; }
  const files = Array.isArray(b.data_files) ? b.data_files : [];
  const edits = Array.isArray(b.edits) ? b.edits : [];
  for (const f of files) if (!DATA_FILE.test(String(f.path)) || typeof f.content !== 'string') { console.error('tệp dữ liệu không hợp lệ: ' + f.path); return 2; }
  for (const e of edits) if (!ok(e.file) || !['region', 'file', 'blob'].includes(e.op) || (/^assets\//.test(e.file) !== (e.op === 'blob'))) { console.error('thay đổi không hợp lệ: ' + e.op + ' ' + e.file); return 2; }
  // ảnh: chỉ ghi đè khi tệp trên website đúng là bản CMS đã đọc (base_sha256); ai đó sửa tay thì dừng, không ghi gì
  for (const e of edits.filter(x => x.op === 'blob' && x.base_sha256 !== undefined)) {
    const f = path.join(ROOT, e.file);
    const raw = fs.existsSync(f) ? fs.readFileSync(f) : null;
    // SVG là tệp chữ: checkout Windows có thể đổi xuống dòng thành CRLF
    const cur = raw === null ? null : sha(/\.svg$/i.test(e.file) ? Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : raw);
    if (cur === e.sha256) continue; // đã đúng bản mới (chạy lại)
    if ((e.alt_base_sha256 || []).includes(cur)) continue; // bản một lượt trước của CMS đã ghi rồi mới lỗi
    if (e.base_sha256 === null && cur !== null) { console.error(`${e.file} đã có trên website, CMS không ghi đè tệp chưa từng quản lý.`); return 2; }
    if (e.base_sha256 !== null && cur !== e.base_sha256) { console.error(`${e.file} trên website đã đổi sau lần CMS đọc (có thể sửa tay): đồng bộ lại từ website rồi thay lại.`); return 2; }
  }
  for (const f of files) {
    JSON.parse(f.content); // tệp dữ liệu phải là JSON
    fs.mkdirSync(path.dirname(path.join(ROOT, f.path)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, f.path), f.content);
    console.log('  ✓ ' + f.path);
  }
  for (const e of edits.filter(x => x.op === 'blob')) {
    const u = new URL(`/api/gh/site-blob/${e.sha256}`, process.env.ORIGIN);
    u.searchParams.set('run_id', b.run_id);
    u.searchParams.set('nonce', process.env.NONCE || '');
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + (process.env.PULL_TOKEN || '') } });
    if (!r.ok) throw new Error('tải ' + e.file + ' lỗi ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (sha(buf) !== e.sha256) throw new Error('sai mã băm ' + e.file);
    fs.mkdirSync(path.dirname(path.join(ROOT, e.file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, e.file), buf);
    console.log('  ✓ ' + e.file + ' (' + buf.length + ' byte)');
  }
  fs.writeFileSync(editsOut, JSON.stringify({ edits }));
  console.log(`site-apply-bundle: ${files.length} tệp dữ liệu, ${edits.length} thay đổi chờ build-site.`);
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then(c => process.exit(c), e => { console.error('site-apply-bundle: ' + e.message); process.exit(1); });
module.exports = { main };
