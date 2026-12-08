// 展示短片 9B：互動（X 用，橫式約 18 秒、無字幕）。第一人稱，互動的動畫由遊戲本身的程式跑；
// 聲音是遊戲自己的音訊程式在 OfflineAudioContext 裡算出來的（含互動音效與方位）。
//
// 玩家視角的鏡頭：
//   face：{ target, off: [dx, dz], pitch, glow }：站在互動目標（interact.targets 的 id）旁 off 的位置、看著它；pitch 在看著它的角度上再加減；
//     glow: false 時觸發前也不發亮
//   events：[[秒, 互動 id 或程式]]：到了那一秒觸發互動（字串是 id 時用 interact.trigger；含括號的視為程式，o = __onsen）
//   face.at：[x, z] 直接指定站的位置（不用 off）
//   pan：[[秒, 偏航, 俯仰], ...]：從第一個關鍵格起，視線在關鍵格之間緩入緩出地移動（相對當時的視線，偏航正值往左）
//   n：天色（0 白天、0.5 黃昏、1 夜晚）
// 自由運鏡的鏡頭：orbit：{ c, r, y, a: [起, 迄], look, fov }：繞著 c 轉（角度 0 在 c 的正南方，正值往東）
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
    face: { target: 'oke', off: [-0.45, 0.35], pitch: 0.42 }, // 站在木桶旁邊，舀水與淋水都在眼前
    events: [[PRE, 'oke']], stills: [0.4, 1.4, 2.3],
  },
  { // 3 湯上牛奶（黃昏前）
    dur: 3.1 + XFADE, n: 0.42,
    face: { target: 'milk1', off: [0, -0.9], pitch: 0.22 },
    events: [[PRE, 'milk1']], stills: [0.4, 1.6, 2.6],
  },
  { // 4 足湯：從坐板正中間後方坐下、腳入水，望向黃昏的海灣，再慢慢往左、往右看
    // 坐下時遊戲會把視線帶往海灣（約 2.6 秒），帶完之後才接 pan
    dur: 4.6 + XFADE, n: 0.5,
    face: { target: 'ashiyu', at: [0, -9.95] },
    events: [[PRE, 'ashiyu']],
    pan: [[3.1, 0, 0], [3.8, 0.35, 0.02], [4.6, -0.3, 0.02]],
    stills: [0.4, 3.0, 3.8, 4.6],
  },
  { // 5 壺湯：不坐進去，鏡頭繞著陶壺從東南往西南橫移，帶過湯口的水柱，背景是黃昏的海灣
    dur: 3.0 + XFADE, n: 0.56,
    orbit: { c: [9.6, 0.5, -9.6], r: 2.7, y: 1.55, a: [0.65, -0.35], look: [9.6, 0.55, -9.9], fov: 60 },
  },
  { // 6 躺椅：夜晚從躺椅側邊（西側）坐上去、轉身躺下，仰望星空，流星劃過
    dur: 3.2, n: 1,
    face: { target: 'chair', off: [-0.95, 0.1] },
    events: [[PRE, 'chair']], stills: [0.4, 1.0, 1.6, 3.1],
    meteor: { at: 2.0, from: [-0.12, 0.8, -0.58], dir: [0.8, -0.45, 0.25], dur: 1.0 },
  },
];

module.exports = { out: 'onsen-interact.mp4', xfade: XFADE, shots, audio: { type: 'game' } };
