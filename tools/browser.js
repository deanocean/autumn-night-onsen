// shot.js／video.js 共用：起本地伺服器、開無頭 Chrome、把場景載到可以進場為止。
const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
// Mac 上的 Chrome（有顯示卡）；雲端環境（Linux）用預裝的 Chromium，WebGL 由 CPU 的 SwiftShader 算
const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/pw-browsers/chromium'].find((p) => fs.existsSync(p));
const GPU_ARGS = process.platform === 'darwin'
  ? ['--use-angle=metal', '--enable-gpu']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'];
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };

// 連不上 jsdelivr 的環境（雲端）：three 改由 tools/node_modules/three 供應（tools 裡 npm install 時一併裝好）
const CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/';
const LOCAL_THREE = path.join(__dirname, 'node_modules', 'three');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

async function serveThreeLocally(page) {
  if (!fs.existsSync(LOCAL_THREE)) return;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(CDN)) return req.continue();
    fs.readFile(path.join(LOCAL_THREE, u.slice(CDN.length).split('?')[0]), (err, body) => {
      if (err) req.respond({ status: 404, body: '' });
      else req.respond({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body });
    });
  });
}

// 開瀏覽器、載入場景、等暖機完成（還沒按開始）。回傳 { browser, page, server }，用完呼叫 close()。
// init(initArg)：在頁面任何程式執行前先執行（例如把 AudioContext 換掉）
async function openScene({ w, h, scale = 2, lang = 'zh', init, initArg }) {
  const server = await startServer();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: [...GPU_ARGS, '--ignore-gpu-blocklist', `--window-size=${w},${h}`],
    defaultViewport: { width: w, height: h, deviceScaleFactor: scale },
    protocolTimeout: 600000, // 軟體算圖時一格可能要好幾秒
  });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url || '')) console.log('console error:', m.text(), m.location().url || ''); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await serveThreeLocally(page);
  // 不要鎖定滑鼠：無頭 Chrome 的滑鼠鎖定會把使用者真正的游標拉來拉去
  await page.evaluateOnNewDocument((l) => {
    Element.prototype.requestPointerLock = () => {};
    try { localStorage.setItem('onsen-lang', l); } catch (_) { /* 無妨 */ }
  }, lang);
  if (init) await page.evaluateOnNewDocument(init, initArg);
  // 沒有顯示卡時暖機要一兩分鐘
  await page.goto(url, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__onsen && window.__onsen.ready, { timeout: 300000, polling: 1000 });
  return { browser, page, server, close: async () => { await browser.close(); server.close(); } };
}

module.exports = { ROOT, wait, openScene };
