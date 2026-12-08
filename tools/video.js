// 展示短片：逐格算圖再用 ffmpeg 接成 mp4（橫式 1920×1080、30 fps、無字幕）。
// 不是錄螢幕：主迴圈改由這支程式一格一格推進（main.js 的 __onsen.step），每格固定前進 1/FPS 秒，
// 所以沒有顯示卡、一格要算好幾秒也一樣順。
//
// 用法：node tools/video.js [--reel=teaser|interact] [--stills] [--shots=1,3] [--encode-only] [--jobs=4]
//   --reel：哪一支（tools/reels/ 裡的檔名，預設 teaser）。鏡頭、天色、互動的時間點都寫在那裡
//   --stills：每個鏡頭只拍開頭、中間、結尾三張，先看構圖（輸出在 review/video-stills/）
//   --shots：只算某幾個鏡頭（從 1 起算；多個時一樣平行算），其他鏡頭沿用上次算好的畫格
//   --encode-only：不算圖，直接用上次的畫格重新接（改淡化或環境聲時用）
//   --jobs：同時開幾個瀏覽器（預設 CPU 核心數；沒有顯示卡時 SwiftShader 一個瀏覽器只用得到一顆核心）
//   --scale：算圖倍率；2 = 以兩倍解析度算再縮小（反鋸齒更細，時間約四倍）
//   沒有 --stills／--shots 時，一個鏡頭一個瀏覽器同時算，算完接成 review/<reel 的 out>。
// 畫格存在 tools/frames/<reel>/（不進版本庫）。
//
// 兩種鏡頭：
//   自由運鏡（有 a、b）：相機從 a 平滑移到 b（pos、look 線性內插，緩入緩出）；night 是 [起, 迄]
//   玩家視角（有 face）：第一人稱，在 events 的時間點觸發互動；互動的動畫與視線由遊戲本身控制
//   meteor：{ at, from, dir, dur }，在第 at 秒放出一顆指定軌跡的流星（平常的流星位置是隨機的，常落在畫面外）
// 聲音：reel.audio.type 是 'ambient'（ffmpeg 混環境聲）或 'game'（遊戲自己的音訊程式在 OfflineAudioContext 裡算）。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { ROOT, wait, openScene } = require('./browser.js');

const args = process.argv.slice(2);
const flag = (k, d) => { const a = args.find((s) => s.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const REEL_NAME = flag('reel', 'teaser');
const REEL = require(`./reels/${REEL_NAME}.js`);
const SHOTS = REEL.shots, XFADE = REEL.xfade;
const GAME_AUDIO = REEL.audio.type === 'game';
const FPS = Number(flag('fps', 30));
const W = Number(flag('w', 1920)), H = Number(flag('h', 1080));
const SCALE = Number(flag('scale', 1));
const JOBS = Number(flag('jobs', os.cpus().length));
const STILLS = args.includes('--stills');
const ONLY = flag('shots', '') ? flag('shots').split(',').map(Number) : null;
const FRAMES = path.join(__dirname, 'frames', REEL_NAME);
const REVIEW = path.join(ROOT, 'review');
const SR = 48000;
const shotDir = (i) => path.join(FRAMES, `shot${i + 1}`);

const ease = (x) => x * x * (3 - 2 * x);
const lerp = (a, b, s) => a.map((v, i) => v + (b[i] - v) * s);
function camAt(shot, s) {
  const k = ease(s);
  if (shot.orbit) { // 繞著 c 轉：角度 0 在 c 的正南方（+z），正值往東
    const o = shot.orbit, a = o.a[0] + (o.a[1] - o.a[0]) * k;
    return { pos: [o.c[0] + Math.sin(a) * o.r, o.y, o.c[2] + Math.cos(a) * o.r], look: o.look, fov: o.fov };
  }
  if (!shot.a) return null; // 玩家視角
  return { pos: lerp(shot.a.pos, shot.b.pos, k), look: lerp(shot.a.look, shot.b.look, k), fov: shot.a.fov + (shot.b.fov - shot.a.fov) * k };
}
const nightAt = (shot, s) => (Array.isArray(shot.n) ? shot.n[0] + (shot.n[1] - shot.n[0]) * ease(s) : shot.n);

const HIDE_UI = `#topright, #helpbtn, #resume, #hint, #viewcap, #fade, #help, #err { display: none !important; }`;

// 在頁面程式執行前把 AudioContext 換成 OfflineAudioContext：audio.js 不必改，所有聲音照常排程，
// 只是時間（currentTime）改成影片時間，錄完再一次算出整段。聽者的位置原本是直接寫 .value，
// 改成在當下的影片時間排一個值，方位才會跟著鏡頭走。
function audioShim(len) {
  const Real = window.OfflineAudioContext;
  const film = (window.__film = { ctx: null, base: 0 });
  const now = () => Math.max(0, window.__onsen ? window.__onsen.G.uTime.value - film.base : 0);
  window.AudioContext = function () {
    const real = new Real(2, Math.round(48000 * len), 48000);
    film.ctx = real;
    film.base = window.__onsen ? window.__onsen.G.uTime.value : 0;
    const param = (p) => ({ get value() { return p.value; }, set value(v) { p.setValueAtTime(v, now()); } });
    const listener = {};
    for (const k of ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']) listener[k] = param(real.listener[k]);
    return new Proxy(real, {
      get(t, k) {
        if (k === 'currentTime') return now();
        if (k === 'listener') return listener;
        if (k === '__real') return t;
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  };
  // 這兩種節點是用 new 建的，要拿到真正的 context
  for (const N of ['PannerNode', 'DynamicsCompressorNode']) {
    window[N] = new Proxy(window[N], { construct(T, a) { if (a[0] && a[0].__real) a[0] = a[0].__real; return new T(...a); } });
  }
  film.now = now;
}

// setTimeout 改成依影片時間（G.uTime）計時：互動裡有「坐下 0.65 秒後腳入水」這類延遲，
// 用真實時間的話，算圖一格好幾秒，動作會提早出現。到期的在每一格畫完後執行（晚一格，看不出來）。
async function virtualTimers(page) {
  await page.evaluate(() => {
    const o = window.__onsen, q = [], now = () => o.G.uTime.value;
    window.setTimeout = (fn, ms = 0, ...a) => { q.push({ at: now() + ms / 1000, fn: () => fn(...a) }); return q.length; };
    const step = o.step;
    o.step = (...a) => {
      step(...a);
      for (const e of q) if (e.fn && e.at <= now() + 1e-6) { const f = e.fn; e.fn = null; f(); }
    };
  });
}

// 玩家視角的鏡頭開始前：從上一個互動起身、站到目標旁邊
async function standBy(page, shot) {
  await page.evaluate((spec) => {
    const o = window.__onsen, p = o.player, it = o.interact;
    if (it.mode) it.trigger('stand');
    p.anchor = null; p.eyeTarget = null; p.frozen = false; p.enabled = true;
    p.vel.set(0, 0); p.keys.clear();
    o.camera.fov = 68; o.camera.updateProjectionMatrix();
    if (spec.at) { p.pos.x = spec.at[0]; p.pos.z = spec.at[1]; return; }
    const t = it.targets.find((x) => x.id === spec.target);
    const tp = typeof t.pos === 'function' ? t.pos(o.camera.position) : t.pos;
    p.pos.x = tp.x + spec.off[0]; p.pos.z = tp.z + spec.off[1];
  }, shot.face);
}
// 自由運鏡的鏡頭開始前：從上一個互動起身，關掉注視（物件不會發亮）
async function release(page) {
  await page.evaluate(() => {
    const o = window.__onsen, p = o.player;
    if (o.interact.mode) o.interact.trigger('stand');
    p.anchor = null; p.eyeTarget = null; p.enabled = false;
  });
}
// pan：[[秒, 偏航, 俯仰], ...]，從第一個關鍵格起，把視線在關鍵格之間緩入緩出地移動（相對第一個關鍵格當下的視線）
function panAt(pan, t) {
  if (!pan || t < pan[0][0]) return null;
  let i = 0;
  while (i < pan.length - 1 && t >= pan[i + 1][0]) i++;
  const a = pan[i], b = pan[Math.min(i + 1, pan.length - 1)];
  const k = b === a ? 1 : ease(Math.min(1, (t - a[0]) / (b[0] - a[0])));
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
// 看著目標（等視線高度穩定之後再算）
async function faceTarget(page, shot) {
  await page.evaluate((spec) => {
    const o = window.__onsen, p = o.player, c = o.camera.position;
    const t = o.interact.targets.find((x) => x.id === spec.target);
    const tp = typeof t.pos === 'function' ? t.pos(c) : t.pos;
    const dx = tp.x - c.x, dy = tp.y - c.y, dz = tp.z - c.z;
    p.yaw = Math.atan2(-dx, -dz);
    p.pitch = Math.atan2(dy, Math.hypot(dx, dz)) + (spec.pitch || 0);
    if (spec.glow === false) p.enabled = false; // 不判定注視：觸發前也不發亮
  }, shot.face);
}

async function render() {
  const todo = SHOTS.map((_, i) => i).filter((i) => !ONLY || ONLY.includes(i + 1));
  // 離線音訊的長度：所有要算的鏡頭加上空跑與載入的時間，留寬一點
  const audioLen = 20 + todo.reduce((a, i) => a + SHOTS[i].dur + 2, 0);
  const scene = await openScene({ w: W, h: H, scale: SCALE, init: GAME_AUDIO && !STILLS ? audioShim : undefined, initArg: audioLen });
  const { page } = scene;
  const segs = []; // [鏡頭, 起始的影片時間, 長度]
  try {
    await page.addStyleTag({ content: HIDE_UI });
    await page.click('#start');
    await page.evaluate(() => window.__onsen.step(0, null, 0, false)); // 先停住自動的主迴圈
    await virtualTimers(page);
    if (GAME_AUDIO && !STILLS) {
      // 等所有音檔解碼完（環境聲的循環在載入時就從影片時間 0 開始排）
      const want = fs.readdirSync(path.join(ROOT, 'audio')).filter((f) => f.endsWith('.m4a')).length;
      for (let i = 0; i < 120 && (await page.evaluate(() => window.__onsen.audio.loaded.length)) < want; i++) await wait(500);
    }
    const dt = 1 / FPS;
    for (const si of todo) {
      const shot = SHOTS[si];
      const n = Math.round(shot.dur * FPS);
      const dir = STILLS ? path.join(REVIEW, 'video-stills') : shotDir(si);
      if (!STILLS) fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const stepArgs = (s, draw) => [camAt(shot, s), nightAt(shot, s), draw];
      if (shot.face) await standBy(page, shot);
      else await release(page);
      // 先空跑一秒（不畫），讓燈光的淡入淡出、視線高度、上一個互動的收尾等穩定下來
      for (let i = 0; i < 10; i++) await page.evaluate((a) => window.__onsen.step(0.1, ...a), stepArgs(0, false));
      if (shot.face) {
        await faceTarget(page, shot);
        await page.evaluate((a) => window.__onsen.step(0, ...a), stepArgs(0, false));
      }
      // 流星的等待時間設得很長，到了指定的格再手動放出來
      if (shot.meteor) await page.evaluate(() => { window.__onsen.sky.meteor.wait = 1e9; });
      const meteorFrame = shot.meteor ? Math.round(shot.meteor.at * FPS) : -1;
      const events = new Map((shot.events || []).map(([t, what]) => [Math.round(t * FPS), what]));
      const want = !STILLS ? null : new Set(shot.stills ? shot.stills.map((t) => Math.round(t * FPS)) : [0, Math.floor(n / 2), n - 1]);
      const t0 = Date.now();
      for (let f = 0; f < n; f++) {
        const s = n > 1 ? f / (n - 1) : 0;
        if (f === meteorFrame) await page.evaluate(() => { window.__onsen.sky.meteor.wait = 0; });
        if (events.has(f)) {
          await page.evaluate((what) => {
            const o = window.__onsen; // eslint-disable-line no-unused-vars
            if (/[(.=]/.test(what)) eval(what);
            else {
              o.interact.trigger(what);
              o.player.enabled = false; // 觸發之後不再判定注視：互動結束時物件不會又亮起來
            }
          }, events.get(f));
        }
        const pan = panAt(shot.pan, f / FPS);
        if (pan) {
          await page.evaluate((pan, si) => {
            const p = window.__onsen.player;
            if (!window.__panBase || window.__panBase.si !== si) window.__panBase = { si, yaw: p.yaw, pitch: p.pitch };
            p.yaw = window.__panBase.yaw + pan[0]; p.pitch = window.__panBase.pitch + pan[1];
          }, pan, si);
        }
        const draw = !want || want.has(f); // 靜態圖：中間的格照樣推進、只是不畫
        await page.evaluate((dt, a) => window.__onsen.step(dt, ...a), f === 0 ? 0 : dt, stepArgs(s, draw));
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
        if (f === 0 && GAME_AUDIO && !STILLS) segs.push([si, await page.evaluate(() => window.__film.now()), n / FPS]);
        if (!draw) continue;
        const file = path.join(dir, STILLS ? `${REEL_NAME}${si + 1}-${String(f).padStart(3, '0')}.jpg` : `${String(f).padStart(4, '0')}.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 95 });
        if (!STILLS && f % 15 === 0) {
          const per = (Date.now() - t0) / (f + 1) / 1000;
          console.log(`${REEL_NAME} shot ${si + 1}: ${f + 1}/${n}  ${per.toFixed(1)} s/格，剩約 ${Math.round(per * (n - f - 1) / 60)} 分`);
        }
      }
      console.log(`${REEL_NAME} shot ${si + 1} 完成`);
    }
    if (segs.length) await saveAudio(page, segs);
  } finally {
    await scene.close();
  }
}

// 算出離線音訊，切出每個鏡頭那一段存成 wav（tools/frames/<reel>/shotN.wav）
async function saveAudio(page, segs) {
  const pcm = await page.evaluate(async (segs, sr) => {
    const buf = await window.__film.ctx.startRendering();
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    return segs.map(([, t0, len]) => {
      const a = Math.round(t0 * sr), n = Math.round(len * sr), out = new Int16Array(n * 2);
      for (let i = 0; i < n; i++) {
        out[i * 2] = Math.max(-1, Math.min(1, L[a + i] || 0)) * 32767;
        out[i * 2 + 1] = Math.max(-1, Math.min(1, R[a + i] || 0)) * 32767;
      }
      const bytes = new Uint8Array(out.buffer);
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    });
  }, segs, SR);
  segs.forEach(([si], k) => {
    const data = Buffer.from(pcm[k], 'base64');
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
    h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(data.length, 40);
    fs.writeFileSync(path.join(shotDir(si), 'audio.wav'), Buffer.concat([h, data]));
  });
}

// 把各鏡頭接起來（交叉淡化），頭尾淡入淡出，配上聲音
function encode() {
  const ff = ['-y'];
  SHOTS.forEach((_, i) => ff.push('-framerate', String(FPS), '-i', path.join(shotDir(i), '%04d.jpg')));
  const total = SHOTS.reduce((a, s) => a + s.dur, 0) - XFADE * (SHOTS.length - 1);
  const k = SHOTS.length;
  let v = '', last = '[0:v]', offset = 0;
  for (let i = 1; i < k; i++) {
    offset += SHOTS[i - 1].dur - XFADE;
    const out = i === k - 1 ? '[v]' : `[x${i}]`;
    v += `${last}[${i}:v]xfade=transition=fade:duration=${XFADE}:offset=${offset.toFixed(3)}${out};`;
    last = out;
  }
  const tail = `afade=t=in:d=0.4,afade=t=out:st=${(total - 1).toFixed(2)}:d=1[a]`;
  let a;
  if (GAME_AUDIO) {
    // 遊戲錄下的聲音：每個鏡頭一段，跟畫面一樣交叉淡化
    SHOTS.forEach((_, i) => ff.push('-i', path.join(shotDir(i), 'audio.wav')));
    a = '';
    let al = `[${k}:a]`;
    for (let i = 1; i < k; i++) {
      const out = `[ax${i}]`;
      a += `${al}[${k + i}:a]acrossfade=d=${XFADE}:c1=tri:c2=tri${out};`;
      al = out;
    }
    a += `${al}${tail}`;
  } else {
    // 環境聲：流水全程，鳥鳴在 swap 秒前後淡出、蟲鳴淡入
    const A = (name) => path.join(ROOT, 'audio', `${name}.m4a`);
    ['stream', 'birds', 'crickets'].forEach((name) => ff.push('-stream_loop', '-1', '-i', A(name)));
    const swap = REEL.audio.swap;
    a = `[${k}:a]volume=0.8[st];`
      + `[${k + 1}:a]volume='0.5*clip((${swap.toFixed(2)}-t)/1.5,0,1)':eval=frame[bd];`
      + `[${k + 2}:a]volume='0.35*clip((t-${(swap - 0.5).toFixed(2)})/1.5,0,1)':eval=frame[cr];`
      + `[st][bd][cr]amix=inputs=3:normalize=0,${tail}`;
  }
  const scale = SCALE !== 1 ? `scale=${W}:${H}:flags=lanczos,` : ''; // 以兩倍算圖時縮回 1920×1080
  const vf = `${v}${k > 1 ? '[v]' : '[0:v]'}fade=t=in:d=0.4,fade=t=out:st=${(total - 0.8).toFixed(2)}:d=0.8,${scale}format=yuv420p[vo]`;
  const out = path.join(REVIEW, REEL.out);
  ff.push('-filter_complex', `${vf};${a}`, '-map', '[vo]', '-map', '[a]', '-t', total.toFixed(3),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out);
  execFileSync('ffmpeg', ff, { stdio: ['ignore', 'ignore', 'inherit'] });
  console.log('saved', out);
}

// 正式算圖：一個鏡頭一個瀏覽器，最多同時 JOBS 個。
// 鏡頭內的時間要連續（流星、燈光淡入、互動動畫都靠累積的時間），所以只按鏡頭分，不把一個鏡頭切開。
async function renderParallel() {
  const queue = SHOTS.map((_, i) => i).filter((i) => !ONLY || ONLY.includes(i + 1));
  const run = (i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, `--shots=${i + 1}`, '--no-encode', ...args.filter((a) => !a.startsWith('--shots='))], { stdio: 'inherit' });
    child.on('exit', (code) => (code ? reject(new Error(`shot ${i + 1} exited with ${code}`)) : resolve()));
  });
  const worker = async () => { while (queue.length) await run(queue.shift()); };
  await Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, worker));
}

(async () => {
  fs.mkdirSync(REVIEW, { recursive: true });
  if (args.includes('--encode-only')) return encode();
  if (STILLS || (ONLY && ONLY.length === 1)) await render();
  else await renderParallel();
  if (!STILLS && !args.includes('--no-encode')) encode();
})().catch((e) => { console.error(e); process.exit(1); });
