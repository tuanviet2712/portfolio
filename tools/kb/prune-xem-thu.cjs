#!/usr/bin/env node
'use strict';
/* ==========================================================================
   DỌN BẢN XEM THỬ CŨ TRÊN CLOUDFLARE PAGES (Node 18+, không cần cài thư viện)

   Chạy:   node tools/kb/prune-xem-thu.cjs [--keep 3] [--branch xem-thu] [--project portfolio] [--dry-run]
   Mỗi lần bấm "Xem thử" dựng lại cả website và tạo một bản triển khai Pages mới (địa chỉ mã băm riêng); bản cũ không tự mất.
   Tệp này giữ lại N bản MỚI NHẤT của nhánh xem thử và xóa phần còn lại. Workflow .github/workflows/dang-site.yml chạy nó
   sau khi bản xem thử mới đã lên (chỉ ở chế độ preview, lỗi ở bước này không làm hỏng lượt đăng).

   An toàn (kiểm lại ngay trước mỗi lần xóa):
     - chỉ nhận bản môi trường "preview" của ĐÚNG nhánh được chọn; không bao giờ xóa bản production hay nhánh khác;
     - không nhận nhánh main/master và không nhận --keep nhỏ hơn 1 (bản mới nhất là bản địa chỉ cố định đang trỏ vào);
     - sắp theo thời điểm tạo, không dựa vào thứ tự API trả về; đọc hết mọi trang kết quả trước khi xóa;
     - --dry-run chỉ in danh sách sẽ xóa.
   Cần: CLOUDFLARE_API_TOKEN (quyền Pages: Edit) và CLOUDFLARE_ACCOUNT_ID. Khóa không bao giờ được in ra.
   Thoát: 0 xong (kể cả không có gì để xóa), 1 có bản xóa lỗi (các bản khác vẫn được xóa), 2 sai tham số hoặc không đọc được danh sách.
   ========================================================================== */

const API = (process.env.CF_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
const PER_PAGE = 25;
const MAX_PAGES = 40; // trần an toàn: 1.000 bản

function args(argv) {
  const o = { keep: 3, branch: 'xem-thu', project: 'portfolio', dry: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dry = true;
    else if (a === '--keep') o.keep = Number(argv[++i]);
    else if (a === '--branch') o.branch = String(argv[++i] ?? '');
    else if (a === '--project') o.project = String(argv[++i] ?? '');
    else throw new Error(`Tham số lạ: ${a}`);
  }
  if (!Number.isInteger(o.keep) || o.keep < 1 || o.keep > 100) throw new Error('--keep phải là số nguyên từ 1 đến 100 (giữ ít nhất bản mới nhất).');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(o.branch)) throw new Error('--branch không hợp lệ.');
  if (o.branch === 'main' || o.branch === 'master') throw new Error('Không dọn nhánh main/master: đó là bản đăng thật.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(o.project)) throw new Error('--project không hợp lệ.');
  return o;
}

/** Khóa/mã tài khoản dán từ bí mật GitHub hay dính ký tự xuống dòng: bỏ mọi ký tự ngoài ASCII in được (giống bước triển khai). */
const clean = (v) => String(v || '').replace(/[^\x21-\x7E]/g, '');

async function call(method, url, token, tries = 3) {
  let last = null;
  for (let n = 1; n <= tries; n++) {
    try {
      const r = await fetch(url, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
      if (r.status === 429 || r.status >= 500) { last = new Error(`Cloudflare trả ${r.status}`); }
      else {
        let body = null;
        try { body = await r.json(); } catch { /* thân không phải JSON */ }
        return { status: r.status, body };
      }
    } catch (e) { last = e; }
    if (n < tries) await new Promise((res) => setTimeout(res, 400 * n));
  }
  throw last ?? new Error('Không gọi được Cloudflare');
}

const errText = (r) => {
  const e = r.body && Array.isArray(r.body.errors) && r.body.errors[0];
  return e ? `${r.status} ${e.code ?? ''} ${String(e.message ?? '').slice(0, 160)}`.trim() : String(r.status);
};

async function listPreview(base, token) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await call('GET', `${base}/deployments?env=preview&per_page=${PER_PAGE}&page=${page}`, token);
    if (r.status !== 200 || !r.body || r.body.success === false || !Array.isArray(r.body.result)) throw new Error(`Không đọc được danh sách bản triển khai (${errText(r)}).`);
    all.push(...r.body.result);
    const info = r.body.result_info;
    const totalPages = info && Number.isFinite(info.total_pages) ? info.total_pages : null;
    if (r.body.result.length === 0 || (totalPages !== null && page >= totalPages) || (totalPages === null && r.body.result.length < PER_PAGE)) return all;
  }
  throw new Error(`Danh sách dài hơn ${MAX_PAGES * PER_PAGE} bản, dừng để an toàn.`);
}

const isTarget = (d, branch) => d && typeof d.id === 'string' && d.id !== '' && d.environment === 'preview' && d.deployment_trigger && d.deployment_trigger.metadata && d.deployment_trigger.metadata.branch === branch;

async function main() {
  let o;
  try { o = args(process.argv.slice(2)); } catch (e) { console.error(`prune-xem-thu: ${e.message}`); return 2; }
  const token = clean(process.env.CLOUDFLARE_API_TOKEN);
  const account = clean(process.env.CLOUDFLARE_ACCOUNT_ID);
  if (!token || !account) { console.error('prune-xem-thu: thiếu CLOUDFLARE_API_TOKEN hoặc CLOUDFLARE_ACCOUNT_ID.'); return 2; }
  const base = `${API}/accounts/${encodeURIComponent(account)}/pages/projects/${encodeURIComponent(o.project)}`;

  let list;
  try { list = await listPreview(base, token); } catch (e) { console.error(`prune-xem-thu: ${String(e.message).split(token).join('***')}`); return 2; }

  const mine = list.filter((d) => isTarget(d, o.branch)).sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on) || (a.id < b.id ? 1 : -1));
  const keep = mine.slice(0, o.keep);
  const drop = mine.slice(o.keep);
  console.log(`prune-xem-thu: nhánh ${o.branch}: ${mine.length} bản, giữ ${keep.length} bản mới nhất, ${o.dry ? 'sẽ xóa' : 'xóa'} ${drop.length} bản cũ (${list.length - mine.length} bản preview nhánh khác không đụng tới).`);
  for (const d of keep) console.log(`  giữ  ${d.id}  ${d.created_on}`);

  let failed = 0;
  for (const d of drop) {
    // kiểm lại ngay trước khi xóa: đúng preview, đúng nhánh, không nằm trong tập giữ
    if (!isTarget(d, o.branch) || keep.some((k) => k.id === d.id)) { console.error(`  bỏ qua ${d.id}: không còn khớp điều kiện an toàn.`); failed++; continue; }
    if (o.dry) { console.log(`  [thử] xóa ${d.id}  ${d.created_on}`); continue; }
    try {
      const r = await call('DELETE', `${base}/deployments/${encodeURIComponent(d.id)}?force=true`, token);
      if (r.status === 200 && (!r.body || r.body.success !== false)) console.log(`  đã xóa ${d.id}  ${d.created_on}`);
      else if (r.status === 404) console.log(`  ${d.id} không còn (đã bị xóa trước đó)`);
      else { failed++; console.error(`  xóa ${d.id} lỗi: ${errText(r)}`); }
    } catch (e) { failed++; console.error(`  xóa ${d.id} lỗi: ${String(e.message).split(token).join('***')}`); }
  }
  return failed ? 1 : 0;
}

main().then((c) => { process.exitCode = c; }, (e) => { console.error(`prune-xem-thu: ${String(e && e.message || e)}`); process.exitCode = 2; });
