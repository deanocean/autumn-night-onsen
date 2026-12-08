// 展示短片 9B：互動（X 用，橫式約 18 秒、無字幕）。第一人稱，互動的動畫由遊戲本身的程式跑；
// 聲音是遊戲自己的音訊程式在 OfflineAudioContext 裡算出來的（含互動音效與方位）。
//
// 玩家視角的鏡頭：
//   face：{ target, off: [dx, dz], pitch, glow }：站在互動目標（interact.targets 的 id）旁 off 的位置、看著它；pitch 在看著它的角度上再加減；
//     glow: false 時觸發前也不發亮
//   events：[[秒, 互動 id 或程式]]：到了那一秒觸發互動（字串是 id 時用 interact.trigger；含括號的視為程式，o = __onsen）
//   n：天色（0 白天、0.5 黃昏、1 夜晚）
//   stills：用 --stills 時拍哪幾秒（預設開頭、中間、結尾）
// 每個鏡頭開始前會先讓上一個互動起身、空跑一秒。
const XFADE = 0.3;
const PRE = 0.4; // 互動前先停一下，讓物件被注視時微微發亮

const shots = [
  { // 1 搖落紅葉（白天）
    dur: 2.8 + XFADE, n: 0,
    face: { target: 'leaf', off: [0.8, -1.5], pitch: -0.05, glow: false }, // 楓葉發亮時整片變成淡橘粉色，在開場像畫面出錯
    events: [[PRE, 'leaf']], stills: [0.4, 1.4, 2.4],
  },
  { // 2 木桶舀水，往身上淋（白天）
    dur: 3.3 + XFADE, n: 0,
    face: { target: 'oke', off: [-0.75, 0.55], pitch: 0.38 },
    events: [[PRE, 'oke']], stills: [0.4, 1.4, 2.3],
  },
  { // 3 湯上牛奶（黃昏前）
    dur: 3.1 + XFADE, n: 0.42,
    face: { target: 'milk1', off: [0, -0.9], pitch: 0.22 },
    events: [[PRE, 'milk1']], stills: [0.4, 1.6, 2.6],
  },
  { // 4 足湯：坐下、腳入水，望向黃昏的海灣
    dur: 3.2 + XFADE, n: 0.5,
    face: { target: 'ashiyu', off: [0.4, 1.3] },
    events: [[PRE, 'ashiyu']],
  },
  { // 5 壺湯：坐進陶壺，水滿出壺緣
    dur: 3.2 + XFADE, n: 0.56,
    face: { target: 'tsubo', off: [0.3, 2.6] },
    events: [[PRE, 'tsubo']],
  },
  { // 6 躺椅：夜晚躺下仰望星空，流星劃過
    dur: 3.8, n: 1,
    face: { target: 'chair', off: [-0.4, 1.3] },
    events: [[PRE, 'chair']],
    meteor: { at: 2.0, from: [-0.12, 0.8, -0.58], dir: [0.8, -0.45, 0.25], dur: 1.0 },
  },
];

module.exports = { out: 'onsen-interact.mp4', xfade: XFADE, shots, audio: { type: 'game' } };
