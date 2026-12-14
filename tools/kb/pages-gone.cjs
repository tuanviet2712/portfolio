#!/usr/bin/env node
'use strict';
/* ==========================================================================
   TRANG 404 THẬT CHO ĐƯỜNG DẪN ĐÃ GỠ (SEO-Agent CMS, 14/12/2026)

   Chạy:   node tools/kb/pages-gone.cjs [--dist <thư mục dist>] [--check]
   (tools/deploy.ps1 gọi tệp này sau khi dựng dist, trước khi đẩy lên Cloudflare Pages)

   Tệp _redirects của Cloudflare Pages KHÔNG nhận mã 404. CMS ghi mỗi đường dẫn cần trả 404 thành một dòng ghi chú
   "#!404 /duong-dan/" trong _redirects (Cloudflare bỏ qua ghi chú). Tệp này đọc các dòng đó và sinh:
     - functions/_middleware.js : Pages Function trả mã 404 thật kèm nội dung trang 404.html của website, CHỈ cho đường
                                  dẫn trong danh sách; đường khác đi tiếp như thường (context.next()).
     - <dist>/_routes.json      : Function chỉ được gọi cho đúng các đường dẫn đó; mọi trang khác vẫn là tệp tĩnh
                                  (miễn phí, không tính hạn mức Workers).
   Không có dòng 404 nào: xóa functions/ (nếu do tệp này tạo) để website không có Function, y như trước.
   Có lỗi giữa chừng: dọn phần đã sinh rồi thoát mã 1; deploy.ps1 vẫn triển khai, chỉ thiếu phần 404.
   functions/ có sẵn mà không do tệp này tạo: không đụng tới.
   ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const FN_DIR = path.join(ROOT, 'functions');
const MARK = path.join(FN_DIR, '.seo-agent-gone');
const GONE_LINE = /^#!404\s+(\/[^\s?#*]*)\s*$/;
const MAX = 50; // _routes.json tối đa 100 quy tắc; mỗi đường dẫn dùng 2
const RULE_MAX = 100; // mỗi quy tắc của _routes.json tối đa 100 ký tự

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const CHECK = args.includes('--check');
const DIST = path.resolve(opt('--dist') || path.join(ROOT, 'dist'));

/** Đường dẫn chuẩn hóa: bỏ "index.html" cuối và dấu "/" cuối ("/a/b/" → "/a/b"). Phải khớp hàm norm của Function. */
function norm(p) {
  const x = p.replace(/\/index\.html$/, '/').replace(/\/+$/, '');
  return x || '/';
}

function readGone(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const m = GONE_LINE.exec(raw.replace(/\r$/, '').trim());
    if (!m) continue;
    const p = norm(m[1]);
    if (p === '/' || out.includes(p)) continue;
    if (p.length + 2 > RULE_MAX) { console.warn(`  bỏ qua 404 (đường dẫn quá ${RULE_MAX - 2} ký tự): ${p}`); continue; }
    out.push(p);
  }
  if (out.length > MAX) { console.warn(`  có ${out.length} đường dẫn 404, chỉ dùng ${MAX} đường đầu`); out.length = MAX; }
  return out;
}

function middleware(list) {
  return `// Tệp sinh tự động bởi tools/kb/pages-gone.cjs (SEO-Agent CMS) từ các dòng "#!404" trong _redirects. Đừng sửa tay.
const GONE = new Set(${JSON.stringify(list)});
const norm = (p) => p.replace(/\\/index\\.html$/, '/').replace(/\\/+$/, '') || '/';
const hit = (p) => { if (GONE.has(norm(p))) return true; try { return GONE.has(norm(decodeURI(p))); } catch { return false; } };

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (!hit(url.pathname)) return context.next();
  // nội dung trang 404 của website (đường dẫn "đẹp" /404 của tệp 404.html), trả với mã 404 thật
  const page = await context.env.ASSETS.fetch(new URL('/404', url));
  const headers = new Headers(page.headers);
  headers.delete('Location');
  headers.set('X-Robots-Tag', 'noindex');
  headers.set('Cache-Control', 'no-cache');
  return new Response(context.request.method === 'HEAD' ? null : page.body, { status: 404, headers });
}
`;
}

function cleanup() {
  if (fs.existsSync(MARK)) fs.rmSync(FN_DIR, { recursive: true, force: true });
  // dist dựng lại từ đầu mỗi lần triển khai và deploy.ps1 không chép _routes.json nào khác: tệp trong dist chỉ có thể do tệp này sinh
  fs.rmSync(path.join(DIST, '_routes.json'), { force: true });
}

function main() {
  const red = path.join(ROOT, '_redirects');
  const list = fs.existsSync(red) ? readGone(fs.readFileSync(red, 'utf8')) : [];
  if (CHECK) { console.log(JSON.stringify({ gone: list }, null, 2)); return 0; }
  if (fs.existsSync(FN_DIR) && !fs.existsSync(MARK)) {
    console.log('  functions/ đã có và không do pages-gone.cjs tạo: không đụng tới, bỏ qua trang 404');
    return 0;
  }
  if (!list.length) {
    cleanup();
    console.log('  không có đường dẫn 404 (#!404 trong _redirects): website không có Function');
    return 0;
  }
  if (!fs.existsSync(DIST)) throw new Error(`không thấy thư mục ${DIST}`);
  // _routes.json trước: Function không bao giờ chạy cho mọi đường dẫn của website
  const include = list.flatMap((p) => [p, `${p}/*`]);
  const routes = { version: 1, include, exclude: [] };
  fs.writeFileSync(path.join(DIST, '_routes.json'), JSON.stringify(routes, null, 2) + '\n');
  fs.mkdirSync(FN_DIR, { recursive: true });
  fs.writeFileSync(MARK, 'Thư mục này do tools/kb/pages-gone.cjs sinh lúc triển khai; xóa được bất cứ lúc nào.\n');
  fs.writeFileSync(path.join(FN_DIR, '_middleware.js'), middleware(list));
  console.log(`  trang 404 thật cho ${list.length} đường dẫn: ${list.join(', ')}`);
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  try { cleanup(); } catch { /* bỏ qua */ }
  console.error(`  pages-gone.cjs lỗi: ${e && e.message ? e.message : e}`);
  process.exitCode = 1;
}
