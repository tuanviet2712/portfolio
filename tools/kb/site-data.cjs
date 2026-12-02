'use strict';
/* ==========================================================================
   LỚP PHỦ DỮ LIỆU CỦA SEO-AGENT CMS (tools/kb/site-data/*.json)

   site.cjs và legal-data.cjs gọi tệp này để đè giá trị do CMS quản lý (tên, mô tả, tác giả, chuyên mục, trang pháp lý…).
   An toàn khi có người sửa tay: mỗi tệp phủ ghi mã băm của dữ liệu gốc lúc CMS nhập (base_sha256). Nếu dữ liệu gốc trong
   site.cjs / legal-data.cjs đã đổi (có người sửa tay sau đó), lớp phủ TỰ BỎ QUA và in cảnh báo: website dựng theo bản sửa tay,
   đăng bài vẫn chạy bình thường. Chỉ lượt đăng của CMS (build-site.cjs) dừng lại để báo "cần đồng bộ lại từ website".
   Đặt biến môi trường SITE_DATA_OFF=1 để đọc dữ liệu gốc (không phủ).
   ========================================================================== */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DIR = path.join(__dirname, 'site-data');

/** Mã băm ổn định của dữ liệu gốc (JSON theo đúng thứ tự khóa khai báo trong tệp). */
function stableHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function readOverlay(name) {
  const f = path.join(DIR, name);
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Đè `over` lên `base`: đối tượng gộp từng khóa, mảng và giá trị đơn thay nguyên. Không sửa `base`. */
function deepMerge(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = isObj(base[k]) && isObj(over[k]) ? deepMerge(base[k], over[k]) : over[k];
  return out;
}

function guarded(name, original) {
  if (process.env.SITE_DATA_OFF === '1') return null;
  const o = readOverlay(name);
  if (!o) return null;
  if (o.base_sha256 !== stableHash(original)) {
    console.warn(`  ! tools/kb/site-data/${name}: dữ liệu gốc đã được sửa tay sau lần CMS nhập, bỏ qua lớp phủ (mở SEO-Agent → Quản trị web → Đồng bộ từ website).`);
    return null;
  }
  return o;
}

/** site.cjs: đè tên site, Góc kiến thức, tác giả, chữ hiển thị của chuyên mục, mã GTM. */
function applySiteOverlay(site) {
  const o = guarded('site.json', site);
  return o ? deepMerge(site, o.data) : site;
}

/** legal-data.cjs: thay danh sách trang văn bản (4 trang pháp lý + trang tự tạo). */
function applyLegalOverlay(pages) {
  const o = guarded('legal.json', pages);
  return o && Array.isArray(o.pages) ? o.pages : pages;
}

/**
 * Trang tự tạo (cms:custom-pages): tools/kb/site-data/pages.json do CMS ghi ({ pages: [...] }, cùng dạng trang pháp lý).
 * build-kb.cjs dựng mỗi trang ở /<path> bằng khuôn trang pháp lý. Chỉ nhận trang khóa custom-…, đường dẫn một cấp chữ thường,
 * có tiêu đề và danh sách mục; trang sai dạng bị bỏ qua kèm cảnh báo. SITE_DATA_OFF=1 hoặc không có tệp: danh sách rỗng.
 */
function loadCustomPages() {
  if (process.env.SITE_DATA_OFF === '1') return [];
  const o = readOverlay('pages.json');
  const list = o && Array.isArray(o.pages) ? o.pages : [];
  return list.filter(p => {
    const ok = isObj(p) && /^custom-[a-z0-9-]+$/.test(String(p.key)) && /^[a-z0-9]+(-[a-z0-9]+)*\/$/.test(String(p.path))
      && typeof p.title === 'string' && Array.isArray(p.sections);
    if (!ok) console.warn(`  ! tools/kb/site-data/pages.json: bỏ qua một trang sai dạng (${isObj(p) ? p.key : '?'})`);
    return ok;
  });
}

module.exports = { DIR, stableHash, readOverlay, deepMerge, applySiteOverlay, applyLegalOverlay, loadCustomPages };
