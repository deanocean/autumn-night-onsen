// 展示短片：逐格算圖再用 ffmpeg 接成 mp4（橫式 1920×1080、30 fps、無字幕）。
// 不是錄螢幕：主迴圈改由這支程式一格一格推進（main.js 的 __onsen.step），每格固定前進 1/FPS 秒，
// 所以沒有顯示卡、一格要算好幾秒也一樣順。
//
// 用法：node tools/video.js [--stills] [--shots=1,3] [--fps=30] [--w=1920 --h=1080] [--scale=1]
//   --stills：每個鏡頭只拍開頭、中間、結尾三張，先看構圖（輸出在 review/video-stills/）
//   --shots：只算某幾個鏡頭（從 1 起算），其他鏡頭沿用 tools/frames/ 裡上次算好的畫格
//   --scale：算圖倍率；2 = 以兩倍解析度算再縮小（反鋸齒更細，時間約四倍）
//   沒有 --stills／--shots 時，各鏡頭同時算（一個鏡頭一個瀏覽器），算完接成 review/onsen-teaser.mp4（含環境聲）
//   --encode-only：不算圖，直接用 tools/frames/ 裡的畫格重新接（改聲音或淡化時用）
// 鏡頭在下面的 SHOTS；畫格存在 tools/frames/（不進版本庫）。
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { ROOT, openScene } = require('./browser.js');

const args = process.argv.slice(2);
const flag = (k, d) => { const a = args.find((s) => s.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const FPS = Number(flag('fps', 30));
const W = Number(flag('w', 1920)), H = Number(flag('h', 1080));
const SCALE = Number(flag('scale', 1));
const STILLS = args.includes('--stills');
const ONLY = flag('shots', '') ? flag('shots').split(',').map(Number) : null;
const FRAMES = path.join(__dirname, 'frames');
const REVIEW = path.join(ROOT, 'review');
const XFADE = 0.5; // 鏡頭之間的交叉淡化（秒）

// 每個鏡頭：dur 秒（含與下一個鏡頭重疊的 XFADE）；相機從 a 平滑移到 b（pos、look 線性內插，緩入緩出）；
// night 從 n[0] 走到 n[1]（0 白天、0.5 黃昏、1 夜晚）。
// meteor：流星（只在夜晚有效）。at 第幾秒出現；from 起點的方向、dir 劃過的方向（不必正規化）；dur 持續秒數。
//   平常流星的位置是隨機的，常落在畫面外，所以錄影時指定軌跡。
// 方位：-z 朝北（崖下的海灣）、+z 朝南（湯屋）；池心在 (0, -1)，水面 y = -0.12；崖邊的木台在 z = -12.5～-8.5。
const SHOTS = [
  { // 1 白天：從貼著湯面的高度往北推、同時升起，越過崖邊的欄杆，崖下的海灣露出來
    dur: 5 + XFADE, n: [0, 0],
    a: { pos: [-1.0, 0.5, 2.8], look: [0, -15, -300], fov: 58 },
    b: { pos: [-0.3, 4.2, -6.5], look: [0, -62, -300], fov: 58 },
  },
  { // 2 湯屋：從池的北側看湯屋，橫移的同時由白天經黃昏轉為夜晚，窗光與燈籠亮起
    dur: 5 + XFADE, n: [0.02, 1],
    a: { pos: [6.5, 2.3, -6.5], look: [-4.5, 3.6, 12], fov: 50 },
    b: { pos: [2.5, 2.1, -7.8], look: [-4.5, 3.6, 12], fov: 50 },
  },
  { // 3 夜晚：站在崖邊看沿岸燈火，慢慢仰起看銀河，途中劃過一顆流星
    dur: 5, n: [1, 1], meteor: { at: 2.6, from: [-0.42, 0.5, -0.76], dir: [0.75, -0.45, 0.1], dur: 1.0 },
    a: { pos: [0.6, 2.5, -10.4], look: [0, -40, -300], fov: 55 },
    b: { pos: [0.2, 2.5, -11.0], look: [-15, 70, -300], fov: 55 },
  },
];

const ease = (x) => x * x * (3 - 2 * x);
const lerp = (a, b, s) => a.map((v, i) => v + (b[i] - v) * s);
function camAt(shot, s) {
  const k = ease(s);
  return { pos: lerp(shot.a.pos, shot.b.pos, k), look: lerp(shot.a.look, shot.b.look, k), fov: shot.a.fov + (shot.b.fov - shot.a.fov) * k };
}

const HIDE_UI = `#topright, #helpbtn, #resume, #hint, #viewcap, #fade, #help, #err { display: none !important; }`;

async function render() {
  const scene = await openScene({ w: W, h: H, scale: SCALE });
  const { page } = scene;
  try {
    await page.addStyleTag({ content: HIDE_UI });
    await page.click('#start');
    // 錄影時關掉玩家：不移動、也不判定注視（可互動物件不會發亮）
    await page.evaluate(() => { const o = window.__onsen; o.player.enabled = false; });
    const dt = 1 / FPS;
    for (let si = 0; si < SHOTS.length; si++) {
      if (ONLY && !ONLY.includes(si + 1)) continue;
      const shot = SHOTS[si];
      const n = Math.round(shot.dur * FPS);
      const dir = STILLS ? path.join(REVIEW, 'video-stills') : path.join(FRAMES, `shot${si + 1}`);
      if (!STILLS) fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      // 先空跑一秒讓燈光的淡入淡出、漣漪等狀態穩定下來
      for (let i = 0; i < 10; i++) {
        await page.evaluate((cam, night) => window.__onsen.step(0.1, cam, night), camAt(shot, 0), shot.n[0]);
      }
      // 流星的等待時間設得很長，到了指定的格再手動放出來
      if (shot.meteor) await page.evaluate(() => { window.__onsen.sky.meteor.wait = 1e9; });
      const meteorFrame = shot.meteor ? Math.round(shot.meteor.at * FPS) : -1;
      const want = STILLS ? new Set([0, Math.floor(n / 2), n - 1]) : null;
      const t0 = Date.now();
      let prev = -1;
      for (let f = 0; f < n; f++) {
        if (want && !want.has(f)) continue; // 靜態圖：中間的格不算，時間直接跳過去
        const s = n > 1 ? f / (n - 1) : 0;
        const night = shot.n[0] + (shot.n[1] - shot.n[0]) * ease(s);
        if (f === meteorFrame) await page.evaluate(() => { window.__onsen.sky.meteor.wait = 0; });
        await page.evaluate((cam, night, dt) => window.__onsen.step(dt, cam, night), camAt(shot, s), night, dt * (f - prev));
        // sky.js 在放出流星的那一格決定隨機的軌跡（這一格還沒畫在正確位置），立刻換成指定的軌跡
        if (f === meteorFrame) {
          await page.evaluate((mt) => {
            const m = window.__onsen.sky.meteor;
            const len = m.from.length();
            m.from.fromArray(mt.from).normalize();
            m.dir.fromArray(mt.dir);
            m.dir.addScaledVector(m.from, -m.dir.dot(m.from)).normalize(); // 垂直於視線才看得到一道長線
            m.from.multiplyScalar(len);
            m.dur = mt.dur;
          }, shot.meteor);
        }
        prev = f;
        const file = path.join(dir, STILLS ? `shot${si + 1}-${String(f).padStart(3, '0')}.jpg` : `${String(f).padStart(4, '0')}.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 95 });
        if (!STILLS && f % 15 === 0) {
          const per = (Date.now() - t0) / (f + 1) / 1000;
          console.log(`shot ${si + 1}: ${f + 1}/${n}  ${per.toFixed(1)} s/格，剩約 ${Math.round(per * (n - f - 1) / 60)} 分`);
        }
      }
      console.log(`shot ${si + 1} 完成`);
    }
  } finally {
    await scene.close();
  }
}

// 把各鏡頭接起來（交叉淡化），配上環境聲：白天流水＋鳥鳴、夜晚流水＋蟲鳴，跟著每格的 night 值換。
function encode() {
  const ff = ['-y'];
  SHOTS.forEach((_, i) => ff.push('-framerate', String(FPS), '-i', path.join(FRAMES, `shot${i + 1}`, '%04d.jpg')));
  const total = SHOTS.reduce((a, s) => a + s.dur, 0) - XFADE * (SHOTS.length - 1);
  const A = (name) => path.join(ROOT, 'audio', `${name}.m4a`);
  ['stream', 'birds', 'crickets'].forEach((name) => ff.push('-stream_loop', '-1', '-i', A(name)));
  // 影片：依序 xfade
  let v = '', last = '[0:v]', offset = 0;
  for (let i = 1; i < SHOTS.length; i++) {
    offset += SHOTS[i - 1].dur - XFADE;
    const out = i === SHOTS.length - 1 ? '[v]' : `[x${i}]`;
    v += `${last}[${i}:v]xfade=transition=fade:duration=${XFADE}:offset=${offset.toFixed(3)}${out};`;
    last = out;
  }
  // 聲音：鳥鳴在第二個鏡頭的日夜轉換中淡出、蟲鳴淡入（時間點對應 night 走到黃昏前後）
  const s2 = SHOTS[0].dur - XFADE, swap = s2 + SHOTS[1].dur * 0.5;
  const k = SHOTS.length;
  const a = `[${k}:a]volume=0.8[st];`
    + `[${k + 1}:a]volume='0.5*clip((${swap.toFixed(2)}-t)/1.5,0,1)':eval=frame[bd];`
    + `[${k + 2}:a]volume='0.35*clip((t-${(swap - 0.5).toFixed(2)})/1.5,0,1)':eval=frame[cr];`
    + `[st][bd][cr]amix=inputs=3:normalize=0,afade=t=in:d=0.6,afade=t=out:st=${(total - 1).toFixed(2)}:d=1[a]`;
  // 影片頭尾也淡入淡出
  const vf = `${v}${SHOTS.length > 1 ? '[v]' : '[0:v]'}fade=t=in:d=0.4,fade=t=out:st=${(total - 0.8).toFixed(2)}:d=0.8,format=yuv420p[vo]`;
  const out = path.join(REVIEW, 'onsen-teaser.mp4');
  ff.push('-filter_complex', `${vf};${a}`, '-map', '[vo]', '-map', '[a]', '-t', total.toFixed(3),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out);
  // 以兩倍算圖時縮回 1920×1080
  if (SCALE !== 1) ff.splice(ff.indexOf('-filter_complex') + 1, 1, `${vf.replace('format=yuv420p', `scale=${W}:${H}:flags=lanczos,format=yuv420p`)};${a}`);
  execFileSync('ffmpeg', ff, { stdio: ['ignore', 'ignore', 'inherit'] });
  console.log('saved', out);
}

// 正式算圖：每個鏡頭各開一個瀏覽器同時算（沒有顯示卡時 SwiftShader 只用得到一顆核心）。
// 鏡頭內的時間要連續（流星、燈光淡入都靠累積的時間），所以只按鏡頭分，不把一個鏡頭切開。
function renderParallel() {
  return Promise.all(SHOTS.map((_, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, `--shots=${i + 1}`, '--no-encode', ...args.filter((a) => !a.startsWith('--shots='))], { stdio: 'inherit' });
    child.on('exit', (code) => (code ? reject(new Error(`shot ${i + 1} exited with ${code}`)) : resolve()));
  })));
}

(async () => {
  fs.mkdirSync(REVIEW, { recursive: true });
  if (args.includes('--encode-only')) return encode();
  if (STILLS || ONLY) await render();
  else await renderParallel();
  if (!STILLS && !args.includes('--no-encode')) encode();
})().catch((e) => { console.error(e); process.exit(1); });
