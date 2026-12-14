<#
  Trien khai Portfolio len Cloudflare Pages (du an "portfolio", ten mien letuanviet.com).

  VI SAO CAN SCRIPT NAY:
  `wrangler pages deploy .` tai len TAT CA moi thu trong thu muc goc, ke ca tools\ (38 MB gom
  video nguon, RIFE, anh goc), README, package.json, file .bat. Cloudflare Pages KHONG doc
  .gitignore va cung KHONG doc .assetsignore, nen cach duy nhat chac chan la dung mot thu muc
  rieng chi chua dung nhung gi duoc phep cong khai, roi trien khai thu muc do.

  Script dung dist\ lai tu dau moi lan chay, nen khong bao gio con file cu sot lai.

  Chay:  powershell -ExecutionPolicy Bypass -File tools\deploy.ps1
  Chi dung thu (khong day len):  ... -WhatIf
  Bao cho Bing/Yandex/Naver... (IndexNow) moi URL trong sitemap sau khi day len:  ... -IndexNow
    (chi dung khi co bai moi hoac noi dung doi dang ke; gui lai URL khong doi nhieu lan bi ha uu tien)
  Trien khai ban xem thu (khong phai trang that):  ... -Branch xem-thu
  Chi bao IndexNow mot so URL:  ... -IndexNow -IndexNowUrls "https://letuanviet.com/a/","https://letuanviet.com/b/"
  Chay duoc tren Linux (GitHub Actions) bang pwsh.

  Luu y: file nay chi dung ky tu ASCII vi PowerShell 5.1 doc .ps1 khong BOM theo bang ma ANSI.
#>
param([switch]$WhatIf, [switch]$IndexNow, [string]$Message = "", [string]$Branch = "main", [string[]]$IndexNowUrls = @())

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root "dist"

# Khoa IndexNow: tep <khoa>.txt o goc web chua dung chuoi nay, de cong cu tim kiem xac minh chu so huu
$indexNowKey = "99b63334b27518ca1fd2d0022cdfce46"

# Node khong nam trong PATH tren may nay: tim npx.cmd o mot thu muc cap 1 cua o D: (giong TAO-GOC-KIEN-THUC.bat)
if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
  $nodeDir = Get-ChildItem -LiteralPath "D:\" -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "npx.cmd") } | Select-Object -First 1
  if ($nodeDir) { $env:Path = $nodeDir.FullName + ";" + $env:Path }
}

# Chi nhung muc duoi day moi duoc len web. Them gi moi thi them vao day.
$folders = @("assets", "css", "js", "goc-kien-thuc", "chinh-sach-bao-mat", "dieu-khoan-su-dung", "en", ".well-known")
$files = @("index.html", "404.html", "google49ce971bbd8cd1d5.html",
           "_headers", "_redirects", "robots.txt", "sitemap.xml", "manifest.json", "llms.txt", "llms-full.txt",
           "favicon.ico", "$indexNowKey.txt", "BingSiteAuth.xml")

# Trang tu tao cua SEO-Agent CMS (tools/kb/site-data/pages.json): moi trang mot thu muc o goc web. Chi chep thu muc
# co index.html do build-kb dung cho CMS (co dau "cms:custom-page"), khong bao gio chep thu muc nao khac.
$pagesJson = Join-Path (Join-Path (Join-Path $root "tools") "kb") (Join-Path "site-data" "pages.json")
if (Test-Path -LiteralPath $pagesJson) {
  foreach ($pg in (Get-Content -LiteralPath $pagesJson -Raw -Encoding UTF8 | ConvertFrom-Json).pages) {
    $dir = ([string]$pg.path).TrimEnd('/')
    if ($dir -notmatch '^[a-z0-9]+(-[a-z0-9]+)*$' -or $folders -contains $dir) { continue }
    # Chi chep thu muc thuoc CMS: dung mot tep index.html co dau, khong gi khac (chan tools, node_modules, dist...)
    $items = @(Get-ChildItem -LiteralPath (Join-Path $root $dir) -Force -ErrorAction SilentlyContinue)
    if ($items.Count -ne 1 -or $items[0].Name -ne "index.html" -or $items[0].PSIsContainer) { continue }
    if (Select-String -LiteralPath $items[0].FullName -SimpleMatch -Quiet -Pattern "<!-- cms:custom-page -->") { $folders += $dir }
  }
}

Write-Host ""
Write-Host "  Dung lai thu muc dist ..." -ForegroundColor Cyan
if (Test-Path -LiteralPath $dist) { Remove-Item -LiteralPath $dist -Recurse -Force }
New-Item -ItemType Directory -Path $dist | Out-Null

foreach ($f in $folders) {
  $src = Join-Path $root $f
  if (-not (Test-Path -LiteralPath $src)) { Write-Host "    thieu thu muc: $f" -ForegroundColor Yellow; continue }
  Copy-Item -LiteralPath $src -Destination $dist -Recurse -Force
}
foreach ($f in $files) {
  $src = Join-Path $root $f
  if (-not (Test-Path -LiteralPath $src)) { Write-Host "    thieu file: $f" -ForegroundColor Yellow; continue }
  Copy-Item -LiteralPath $src -Destination $dist -Force
}

# Gan ma phien ban (?v=ma bam noi dung) vao moi tham chieu css/js trong cac trang HTML cua dist.
# VI SAO: Cloudflare Pages cho trinh duyet giu css/js 4 gio, con HTML thi luon tai moi. Khach vua xem
# trang truoc khi trien khai se nhan HTML moi chay voi css/js CU (loi 30/09/2026: chu "xin chao" khong
# duoc ve vi HTML moi can quy tac CSS moi). Doi dia chi theo noi dung thi HTML moi luon keo dung tep moi,
# tep nao khong doi thi giu nguyen ma nen van dung lai duoc bo nho dem. Tep nguon khong bi sua.
# Bo qua assets/ (scene.js cua hero duoc hero.js tu nap theo dia chi khong co ma, phai khop voi preload).
$utf8 = New-Object System.Text.UTF8Encoding($false)
$sha1 = [System.Security.Cryptography.SHA1]::Create()
$verCache = @{}
$verStat = @{ refs = 0; pages = 0 }
# CV (.pdf) cung duoc gan ma: tren ten mien letuanviet.com Cloudflare ghi de Cache-Control cua tep PDF thanh
# 4 gio (cai dat Browser Cache TTL cua zone), bat chap "no-cache" trong _headers, nen thay CV moi ma giu nguyen
# duong dan thi khach vua mo CV se nhan ban cu. Nut "Tai CV" tren trang chu bi js/core.js ghi de href bang
# gia tri cv trong data.js, nen phai gan ma ca trong data.js/data.min.js cua dist. Ten tep luu ve may khong doi:
# no do thuoc tinh download cua nut va Content-Disposition cua _headers quyet dinh, khong lien quan toi query.
$cvRel = "assets/cv/CV-Le-Tuan-Viet.pdf"
$cvFile = Join-Path $dist $cvRel
if (Test-Path -LiteralPath $cvFile) {
  $cvBytes = $sha1.ComputeHash([IO.File]::ReadAllBytes($cvFile))
  $cvVer = -join ($cvBytes[0..3] | ForEach-Object { $_.ToString('x2') })
  foreach ($dj in "data.js", "data.min.js") {
    $djPath = Join-Path (Join-Path $dist "js") $dj
    if (-not (Test-Path -LiteralPath $djPath)) { continue }
    $djText = [IO.File]::ReadAllText($djPath, $utf8)
    $djNew = $djText.Replace("`"$cvRel`"", "`"$cvRel`?v=$cvVer`"").Replace("'$cvRel'", "'$cvRel`?v=$cvVer'")
    if ($djNew -ne $djText) { [IO.File]::WriteAllText($djPath, $djNew, $utf8) }
  }
  Write-Host "    CV: ma phien ban $cvVer" -ForegroundColor Green
}

# Ma ?v= viet tay trong nguon (vd. ?v=972 de chong cache luc xem localhost) cung bi thay bang ma bam noi dung,
# neu khong tep do se giu mot dia chi co dinh va lai gap loi HTML moi + css/js cu nhu tren.
# Anh tac gia cua Goc kien thuc (assets/kb/le-tuan-viet*.webp|jpg) cung duoc gan ma: anh duoc thay giu nguyen
# ten tep, nen khong co ma thi khach vua xem van thay anh cu toi 4 gio (loi 03/11/2026 khi doi anh tac gia).
$verRx = [regex]'(?<=\b(?:href|src)=")(?!https?:|//|data:)([^"?#]+\.(?:css|js|pdf|webp|jpg))(?:\?v=[0-9A-Za-z]+)?(?=")'
$verAssetRx = '(^|/)assets/(cv/[^/]+\.pdf|kb/le-tuan-viet[^/]*\.(webp|jpg))$'
foreach ($page in Get-ChildItem -LiteralPath $dist -Recurse -File -Filter *.html) {
  $html = [IO.File]::ReadAllText($page.FullName, $utf8)
  $pageDir = $page.DirectoryName
  $stamped = $verRx.Replace($html, [System.Text.RegularExpressions.MatchEvaluator]{
    param($m)
    $url = $m.Groups[1].Value
    if ($url -match '(^|/)assets/' -and $url -notmatch $verAssetRx) { return $m.Value }
    if ($url -match '\.(webp|jpg)$' -and $url -notmatch $verAssetRx) { return $m.Value }
    $base = if ($url.StartsWith('/')) { $dist } else { $pageDir }
    $file = [IO.Path]::GetFullPath((Join-Path $base $url.TrimStart('/')))
    if (-not [IO.File]::Exists($file)) { return $m.Value }
    if (-not $verCache.ContainsKey($file)) {
      $bytes = $sha1.ComputeHash([IO.File]::ReadAllBytes($file))
      $verCache[$file] = -join ($bytes[0..3] | ForEach-Object { $_.ToString('x2') })
    }
    $verStat.refs++
    return $url + '?v=' + $verCache[$file]
  })
  if ($stamped -ne $html) { [IO.File]::WriteAllText($page.FullName, $stamped, $utf8); $verStat.pages++ }
}
Write-Host "    gan ma phien ban: $($verStat.refs) tham chieu css/js trong $($verStat.pages) trang" -ForegroundColor Green

# Trang 404 that cho duong dan da go (SEO-Agent CMS, 14/12/2026): dong "#!404 /duong-dan" trong _redirects -> Pages Function.
# tools/kb/pages-gone.cjs sinh functions\ va dist\_routes.json chi cho dung cac duong dan do; khong co dong 404 nao thi
# khong co Function (website y nhu truoc). Loi o buoc nay KHONG chan trien khai: script tu don phan da sinh, chi thieu phan 404.
$goneJs = Join-Path (Join-Path (Join-Path $root "tools") "kb") "pages-gone.cjs"
if (Test-Path -LiteralPath $goneJs) {
  try {
    & node $goneJs --dist $dist
    if ($LASTEXITCODE -ne 0) { Write-Host "    pages-gone.cjs loi (ma $LASTEXITCODE): trien khai khong co trang 404 that" -ForegroundColor Yellow }
  } catch {
    Write-Host "    khong chay duoc pages-gone.cjs ($($_.Exception.Message)): trien khai khong co trang 404 that" -ForegroundColor Yellow
  }
}

$count = (Get-ChildItem -LiteralPath $dist -Recurse -File).Count
$size = [math]::Round(((Get-ChildItem -LiteralPath $dist -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "    $count file, $size MB" -ForegroundColor Green

# Canh bao neu co thu bi lot vao ngoai y muon
$leak = Get-ChildItem -LiteralPath $dist -Recurse -File |
  Where-Object { $_.Extension -in ".ps1", ".bat", ".md", ".py", ".exe", ".cjs", ".map", ".pem", ".key", ".sql", ".zip" -or $_.Name -in "package.json", "package-lock.json" -or $_.Name -like ".env*" }
if ($leak) {
  Write-Host "    CANH BAO: co file khong nen cong khai trong dist:" -ForegroundColor Red
  $leak | ForEach-Object { "      " + $_.FullName.Substring($dist.Length + 1) }
}

# Canh bao gioi han (CHI BAO, KHONG BAO GIO CHAN trien khai). Bao vang khi dat 70%.
#  - Cloudflare Pages mien phi: toi da 20.000 tep moi lan trien khai, moi tep toi da 25 MiB.
#  - Moc giai doan 3 cua ke hoach mo rong Goc kien thuc: search.json (ban gon) nen gzip ~1 MB thi chuyen tim kiem
#    sang may chu (Pages Functions + D1); tools/kb/articles ~2.500 tep thi chia thu muc con (can SEO-Agent).
try {
  $warnAt = 0.7
  $distFiles = Get-ChildItem -LiteralPath $dist -Recurse -File
  $relOf = { param($f) $f.FullName.Substring($dist.Length + 1).Replace('\', '/') }
  $line = {
    param($label, $value, $max, $text)
    $p = $value / $max
    $msg = "      {0}: {1} ({2}%)" -f $label, $text, [math]::Round(100 * $p)
    if ($p -ge $warnAt) { Write-Host ($msg + "  <- CANH BAO: da qua 70%") -ForegroundColor Yellow } else { Write-Host $msg }
  }
  $mib = { param($b) [math]::Round($b / 1MB, 1) }
  Write-Host "    Gioi han (bao vang tu 70%, khong chan trien khai):"
  & $line "so tep" $distFiles.Count 20000 ("{0} / 20000" -f $distFiles.Count)
  $big = $distFiles | Sort-Object Length -Descending | Select-Object -First 1
  & $line "tep lon nhat" $big.Length 25MB ("{0} {1} / 25 MiB" -f (& $relOf $big), (& $mib $big.Length))
  $kbBig = $distFiles | Where-Object { (& $relOf $_) -match '^(goc-kien-thuc/|llms)' } | Sort-Object Length -Descending | Select-Object -First 1
  if ($kbBig) { & $line "tep Goc kien thuc lon nhat" $kbBig.Length 25MB ("{0} {1} / 25 MiB" -f (& $relOf $kbBig), (& $mib $kbBig.Length)) }
  $searchFile = Join-Path $dist "goc-kien-thuc/search.json"
  if (Test-Path -LiteralPath $searchFile) {
    $raw = [IO.File]::ReadAllBytes($searchFile)
    $ms = New-Object IO.MemoryStream
    $gz = New-Object IO.Compression.GZipStream($ms, [IO.Compression.CompressionMode]::Compress)
    $gz.Write($raw, 0, $raw.Length); $gz.Close()
    $gzKb = [math]::Round($ms.ToArray().Length / 1KB)
    & $line "search.json nen gzip (moc giai doan 3: tim kiem tren may chu)" $gzKb 1024 ("{0} KB / 1024 KB" -f $gzKb)
  }
  $artDir = Join-Path $root "tools/kb/articles"
  if (Test-Path -LiteralPath $artDir) {
    $artCount = (Get-ChildItem -LiteralPath $artDir -File -Filter *.html).Count
    & $line "tools/kb/articles (moc giai doan 3: chia thu muc con)" $artCount 2500 ("{0} / 2500 tep" -f $artCount)
  }
} catch {
  Write-Host "    (khong do duoc gioi han: $($_.Exception.Message); van trien khai binh thuong)" -ForegroundColor Yellow
}

if ($WhatIf) { Write-Host ""; Write-Host "  -WhatIf: dung o day, chua day len." -ForegroundColor Yellow; Write-Host ""; exit 0 }

if (-not $Message) {
  $sha = (& git -C $root rev-parse --short HEAD 2>$null)
  $Message = if ($sha) { "Trien khai $sha" } else { "Trien khai thu cong" }
}

Write-Host ""
Write-Host "  Day len Cloudflare Pages ..." -ForegroundColor Cyan
Push-Location $root
try {
  $env:CI = "1"
  if ($env:CLOUDFLARE_API_TOKEN) { $env:CLOUDFLARE_API_TOKEN = ($env:CLOUDFLARE_API_TOKEN -replace "[^\x21-\x7E]", "") }
  if ($env:CLOUDFLARE_ACCOUNT_ID) { $env:CLOUDFLARE_ACCOUNT_ID = ($env:CLOUDFLARE_ACCOUNT_ID -replace "[^\x21-\x7E]", "") }
  # Ghim ban wrangler cu the thay vi @4: ban vua phat hanh neu bi chen ma doc se chay cung token Cloudflare.
  # Nang cap: doi sang mot ban da phat hanh it nhat 1-2 tuan (npm view wrangler time).
  & npx -y wrangler@4.151.3 pages deploy dist --project-name=portfolio --branch=$Branch --commit-dirty=true --commit-message=$Message
  if ($LASTEXITCODE -ne 0) { throw "wrangler pages deploy that bai (ma $LASTEXITCODE)" }
} finally { Pop-Location }

if ($IndexNow -and $Branch -eq "main") {
  $urls = if ($IndexNowUrls.Count) { $IndexNowUrls } else { @([regex]::Matches([IO.File]::ReadAllText((Join-Path $root "sitemap.xml"), $utf8), '<url>\s*<loc>([^<]+)</loc>') | ForEach-Object { $_.Groups[1].Value }) }
  $body = @{ host = "letuanviet.com"; key = $indexNowKey; keyLocation = "https://letuanviet.com/$indexNowKey.txt"; urlList = $urls } | ConvertTo-Json -Compress
  Write-Host ""
  Write-Host "  Gui $($urls.Count) URL toi IndexNow ..." -ForegroundColor Cyan
  try {
    $r = Invoke-WebRequest -Uri "https://api.indexnow.org/indexnow" -Method Post -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) -UseBasicParsing
    Write-Host "    IndexNow tra ve $($r.StatusCode) (200/202 la da nhan)" -ForegroundColor Green
  } catch { Write-Host "    IndexNow loi: $($_.Exception.Message)" -ForegroundColor Yellow }
}

Write-Host ""
Write-Host "  Xong. Kiem tra: https://letuanviet.com/" -ForegroundColor Green
Write-Host ""
