// 智慧急救護理車：模擬站與醫院站共用的引擎（模擬、派車、警報、兩站同步、地圖繪製）
const SITE = document.body.dataset.site;          // "sim" 模擬站、"hos" 醫院站
// 這個網頁上沒有的欄位給一個不顯示的替身，引擎不必知道自己在哪個網站
const ghosts = {}, $id = id => document.getElementById(id) || ghosts[id] || (ghosts[id] = document.createElement(id === "ecgCanvas" ? "canvas" : "div"));
let pageRender = () => {};                        // 各網站自己的畫面更新
let simLogs = [];                                 // 系統日誌（兩站共用）
const canvas = $id("hospitalCanvas");
const ctx = canvas.getContext("2d");
const ecgCanvas = $id("ecgCanvas");
const ecgCtx = ecgCanvas.getContext("2d");

// Hospital Wards & Dock Coordinates
const DOCK = { x: 120, y: 390, corridorX: 120, corridorY: 250 };

const WARDS = [
  { id: 101, name: "101 病房", patient: "王先生 (術後監護)", x: 260, y: 115, doorY: 185, side: "top", type: "CARDIAC" },
  { id: 102, name: "102 病房", patient: "陳奶奶 (心衰竭)", x: 430, y: 115, doorY: 185, side: "top", type: "CARDIAC" },
  { id: 103, name: "103 病房", patient: "林先生 (高風險心律)", x: 600, y: 115, doorY: 185, side: "top", type: "CARDIAC" },
  { id: 104, name: "104 病房", patient: "張同學 (急性氣喘)", x: 310, y: 385, doorY: 315, side: "bottom", type: "ANAPHYLAXIS" },
  { id: 105, name: "105 病房", patient: "李小姐 (藥物過敏史)", x: 480, y: 385, doorY: 315, side: "bottom", type: "ANAPHYLAXIS" },
  { id: 106, name: "106 病房", patient: "黃爺爺 (一般內科)", x: 650, y: 385, doorY: 315, side: "bottom", type: "CARDIAC" },
  // 107–110：病房依序排在走廊兩側（已拿掉治療室、備藥室、污物間、隔離病房等與急救流程無關的房間）
  { id: 107, name: "107 病房", patient: "周阿姨 (心律不整)", x: 770, y: 115, doorY: 185, side: "top", type: "CARDIAC" },
  { id: 108, name: "108 病房", patient: "吳先生 (冠心症)", x: 940, y: 115, doorY: 185, side: "top", type: "CARDIAC" },
  { id: 109, name: "109 病房", patient: "蔡小弟 (氣喘發作)", x: 820, y: 385, doorY: 315, side: "bottom", type: "ANAPHYLAXIS" },
  { id: 110, name: "110 病房", patient: "鄭小姐 (食物過敏)", x: 990, y: 385, doorY: 315, side: "bottom", type: "ANAPHYLAXIS" }
];

// ===== 病房區之外的功能空間（可在此加入；目前留空）=====
const FACILITIES = [
  // 目前不放額外的功能空間（只保留病房、醫師值班室、護理站、電梯），地圖更精簡
];
const ROOMS = WARDS.concat(FACILITIES);     // 所有走廊上有門的房間（讓道不能站門口、點滴架不能停門口）
const CORR_MIN = 210, CORR_MAX = 1080;      // 走廊上人／車可到的 x 範圍
const CORR_END = 1100;                    // 走廊地板右端（盡頭是電梯）

// Simulation State
let simState = "IDLE"; // IDLE, PRE_WARNING, PRE_READY, CODE_BLUE, ARRIVED
let activeWard = null;
let emergencyType = "CARDIAC";
let startTime = 0;
let elapsedSeconds = 0;
let cbFrames = 0;          // Code Blue 觸發後經過的模擬幀數

// ===== 尺度與時間換算（所有「秒」「公尺」都由這裡換算，參數集中在 MODEL）=====
// 地圖比例：25 px = 1 m（走廊長約 46 m、寬約 3.8 m、單間病房約 6 m 寬，接近一般住院樓層尺度）
// 時間比例：以護理車實際巡航速度 V_CART 為基準，模擬車速 3.3 px/幀 對應 V_CART m/s
const MODEL = {
  PX_PER_M: 25,
  V_CART: 1.5,     // 護理車「緊急模式」行駛速度 (m/s)＝5.4 km/h：市售醫院自走車一般約 1 m/s [12]，本作品建議急救時配合廣播清道提高到 1.5 m/s（假設，需原型車驗證）
  T_GRAB: 5,       // 情境 E：護理師在護理站拿起 AED／急救包 (s)（假設）
  V_RUN: 2.22,     // 醫護人員急救時跑步的速度 (m/s)＝8 km/h，慢於護理車（假設）；模擬中的醫師與傳統模式的護理師共用
  V_WALK: 1.3,     // 一般行人步行速度 (m/s)：成人平均約 1.2–1.4 m/s
  V_PUSH: 1.2,     // 傳統模式：推急救車返回速度 (m/s)（假設）
  T_ALERT: 10,     // 傳統模式：發現異常→呼叫支援、決定由誰去取車 (s)（假設）
  T_FETCH: 10,     // 傳統模式：在護理站解鎖、拔除充電線、推出急救車 (s)（假設）
  T_SET: 5,        // 人工派車：在護理車觸控螢幕設定起訖點 (s)（假設）
  T_DET: { ECG: 10, OXI: 15, PATCH: 15 },   // 裝置確認異常並發出警報 (s)，依裝置不同（假設；血氧警報延遲常設 10–15 秒 [10]；貼片多一段無線傳輸）
  T_DISPATCH: 2,   // 自動派車：中控判斷、無線傳送、車子停止巡邏並轉向 (s)（假設）
  T_DOCK: 5,       // 抵達門口後進房、停到床邊、打開艙門 (s)（假設；所有情境共用）
  P_WARN: 0.6      // 生理預警偵測率：心跳停止前能被預警抓到的比例（假設）
};
const SIM_DT = 0.06;      // 每一步模擬代表 0.06 秒（固定），所有速度都以 m/s 換算成每步位移
const secPerFrame = () => SIM_DT;
// 所有速度、時間都用這兩個函式換算，確保人、車、醫師、計時器在同一個時間尺度上
const MPS = v => v * MODEL.PX_PER_M * secPerFrame();          // 公尺/秒 → px/幀
const SEC = s => Math.max(1, Math.round(s / secPerFrame()));   // 秒 → 幀數
let QUIET = false;         // 測試時關閉日誌與語音

// 傳統模式基準：護理師從床邊跑回護理站取車，再推回床邊（沿走廊的路徑長）
function corridorPathM(ward) {
  const px = Math.abs(DOCK.y - 250) + Math.abs(ward.x - DOCK.x) + Math.abs(250 - ward.doorY) + Math.abs(ward.doorY - ward.y);
  return px / MODEL.PX_PER_M;
}
function baselineSeconds(ward) {
  const d = corridorPathM(ward);
  return MODEL.T_ALERT + d / MODEL.V_RUN + MODEL.T_FETCH + d / MODEL.V_PUSH;
}

// NEWS2（英國皇家內科醫學會國家早期預警評分第 2 版）[3] 的子分數：只加總「這位病人的裝置量得到」的項目
const N2 = {
  hr:   v => v <= 40 ? 3 : v <= 50 ? 1 : v <= 90 ? 0 : v <= 110 ? 1 : v <= 130 ? 2 : 3,   // 心率
  spo2: v => v <= 91 ? 3 : v <= 93 ? 2 : v <= 95 ? 1 : 0,                                // 血氧 Scale 1
  rr:   v => v <= 8 ? 3 : v <= 11 ? 1 : v <= 20 ? 0 : v <= 24 ? 2 : 3,                    // 呼吸速率
  sbp:  v => v <= 90 ? 3 : v <= 100 ? 2 : v <= 110 ? 1 : v <= 219 ? 0 : 3                  // 收縮壓
};
function news2Partial(p) { return p.params.reduce((s, k) => s + N2[k](Math.round(p[k])), 0); }
let prePositionedBonus = false;
let lastAvoidLogTime = 0;
let battery = 100;        // 電量 %
let patrolMode = false;   // 完成第一次任務後進入巡邏模式
let holdFrames = 0;       // 抵達病床後的處置時間（幀）
let blockedFrames = 0;    // 被擋住連續的幀數
let stuckFrames = 0;      // 急救途中原地不動的幀數（超過約 10 秒就升級求助）
let contactFrames = 0;    // 人車接觸（重疊 > 4 cm）的累計幀數
let waitFrames = 0;       // 抵達後等醫師的幀數

// Cart Object
const cart = {
  x: DOCK.x,
  y: DOCK.y,
  angle: -Math.PI / 2,
  speed: 0,
  radius: 15,
  waypoints: [],
  lidarAlert: false,
  clearanceActive: false
};

// Moving People & Thin IV Poles
let obstacles = [];

function makePerson(label, x, y, vx) {
  // 不是每個人都會配合：約 75% 聽到廣播會靠邊讓道，約 45% 願意幫忙移開點滴架（護理師較願意）
  const nurse = label.includes("護理");
  // 步行速度（m/s）：訪客約 1.3、護理師約 1.4，各自 ±10% 的個別差異；傳入的 vx 只決定一開始往哪個方向走
  const speed = MPS((nurse ? 1.4 : 1.3) * (0.9 + Math.random() * 0.2));
  vx = Math.sign(vx) * speed;
  return { type: "person", label, x, y, vx, baseVx: vx, speed, homeY: y, state: "walk", sideY: y, hold: 0, r: 12, errand: null, inside: false,
           yields: Math.random() < (nurse ? 0.95 : 0.75), helpful: Math.random() < (nurse ? 0.8 : 0.35) };
}

function initObstacles() {
  obstacles = [
    makePerson("家屬", 340, 235, 0.65),
    makePerson("護理師", 580, 268, -0.75),
    makeDoctor()
  ];
}

function addLog(msg, level = "info") {
  if (QUIET) return;
  simLogs.unshift({ t: new Date().toTimeString().slice(0, 8), level, msg });
  if (simLogs.length > 60) simLogs.length = 60;
}

function updateStatusUI(state, text) {
  if (QUIET) return;
  const pill = $id("globalStatus");
  const statusText = $id("statusText");
  pill.className = "status-pill";
  if (state === "PRE_WARNING" || state === "PRE_READY" || state === "TO_DOCK") pill.classList.add("prewarn");
  if (state === "CODE_BLUE" || state === "ARRIVED") pill.classList.add("codeblue");
  statusText.textContent = text;
}

function setCompartments(unlockedKey) {
  ["AED", "DRUG", "BASIC"].forEach(key => {
    const el = $id(`comp-${key}`);
    const badge = $id(`badge-${key}`);
    if (key === unlockedKey) {
      el.classList.add("unlocked");
      badge.textContent = "🔓 已自動彈開並亮燈";
    } else {
      el.classList.remove("unlocked");
      badge.textContent = "🔒 電子鎖上鎖";
    }
  });
}

function buildWaypoints(targetWard, stopAtDoorOnly) {
  const pts = [];
  // 0. 已經在這間病房裡（預警時先進房待命）：直接走到床邊，不必退出再繞回來
  const inRoom = Math.abs(cart.x - targetWard.x) < 20 &&
    (targetWard.side === "top" ? cart.y < targetWard.doorY : cart.y > targetWard.doorY);
  if (inRoom) {
    const bY = targetWard.side === "top" ? targetWard.y + 28 : targetWard.y - 28;
    return [{ x: targetWard.x, y: bY }];
  }
  // 1. Exit current room/dock into main corridor (y = 250)
  if (Math.abs(cart.y - 250) > 25) {
    pts.push({ x: cart.x, y: 250 });
  }
  // 2. Travel along main corridor to target ward X
  pts.push({ x: targetWard.x, y: 250 });

  // 3. Either wait outside door (Pre-warning) or enter bedside (Code Blue)
  if (stopAtDoorOnly) {
    const readyY = targetWard.side === "top" ? targetWard.doorY + 28 : targetWard.doorY - 28;
    pts.push({ x: targetWard.x, y: readyY });
  } else {
    pts.push({ x: targetWard.x, y: targetWard.doorY });
    const bedY = targetWard.side === "top" ? targetWard.y + 28 : targetWard.y - 28;
    pts.push({ x: targetWard.x, y: bedY });
  }
  return pts;
}

// Feature 1: Physiological Pre-Warning Pre-positioning
function triggerPreWarning(wardId, auto = false) {
  const ward = WARDS.find(w => w.id === wardId);
  if (!ward) return;
  if (sysHoldCart(ward, sysForce)) { markPatientWarning(ward.id, auto); dispatchDoctor(ward); return; }
  activeWard = ward;
  emergencyType = ward.type;
  simState = "PRE_WARNING";
  prePositionedBonus = true;
  markPatientWarning(ward.id, auto);
  dispatchDoctor(ward);
  setCompartments(null);

  cart.waypoints = buildWaypoints(ward, false);
  updateStatusUI("PRE_WARNING", `⚡ 生理預警搶跑中：提前進入 ${ward.name} 床邊待命`);
  const pw = patients[ward.id];
  $id("ecgPatientLabel").textContent = `生理預警：${ward.name} ${ward.patient}｜${DEVICES[pw.dev].short}：${detectText(pw, false)}`;
  $id("ecgAlertBadge").textContent = "預警";
  $id("ecgAlertBadge").style.color = "#b45309";

  addLog(`⚡ ${ward.name} 的${DEVICES[pw.dev].short}偵測到${detectText(pw, false)}（預警分數 ${news2Partial(pw)}），系統不等按鈴「提前派車搶跑」進房待命！`, "warn");
}

// Feature 2: Code Blue Emergency Dispatch
// ===== 隨機突發狀況：隨機挑一間目前穩定的病房，隨機發生「預警」或「急救」=====
function triggerRandomEvent() {
  const free = WARDS.filter(w => patients[w.id] && patients[w.id].state === "STABLE");
  if (!free.length) { addLog("ℹ️ 所有病房都正在處置中，請稍候再觸發。", "info"); return; }
  const ward = free[Math.floor(Math.random() * free.length)];
  const cartFree = simState === "PATROL" || simState === "IDLE" || simState === "CHARGING" || simState === "TO_DOCK";
  // 車子有空時約 4 成是生理預警（提前搶跑），其餘是突發急救；車子正忙時只會是突發急救
  if (cartFree && Math.random() < 0.4) {
    addLog(`🎲 隨機事件：${ward.name}（${ward.patient}）生命徵象出現異常趨勢`, "warn");
    triggerPreWarning(ward.id);
  } else {
    const label = ward.type === "ANAPHYLAXIS" ? "過敏性休克／呼吸窘迫" : "心臟驟停";
    addLog(`🎲 隨機事件：${ward.name}（${ward.patient}）突發${label}`, "danger");
    triggerCodeBlue(ward.id, ward.type);
  }
}

function triggerCodeBlue(wardId, typeOverride = null, fromQueue = false) {      const ward = WARDS.find(w => w.id === wardId);
  if (!ward) return;
  const pt = patients[ward.id];
  if (!fromQueue && pt && (pt.state === "CRITICAL" || pt.state === "TREATING")) {
    addLog(`ℹ️ ${ward.name} 已經在急救處置中。`, "info");
    return;
  }
  // 醫院系統：車輛離線、待補給或停用自動派車時，只通知醫師，不派車
  if (sysHoldCart(ward, fromQueue)) { markPatientCritical(ward.id); dispatchDoctor(ward); return; }
  // 車子正忙著另一間：這間先由醫師趕去處置，車子忙完會接著過去
  if (!fromQueue && activeWard && activeWard.id !== ward.id && (simState === "CODE_BLUE" || simState === "ARRIVED")) {
    markPatientCritical(ward.id);
    dispatchDoctor(ward);
    addLog(`🚨 ${ward.name} 同時發生緊急狀況！護理車正在 ${activeWard.name}，已先派醫師前往，車子完成後立即支援。`, "danger");
    return;
  }
  const wasAlreadyReadyAtThisWard = (simState === "PRE_READY" || simState === "PRE_WARNING") && activeWard && activeWard.id === ward.id;

  activeWard = ward;
  emergencyType = typeOverride || ward.type;
  markPatientCritical(ward.id);
  dispatchDoctor(ward);
  simState = "CODE_BLUE";
  startTime = performance.now();
  cbFrames = 0;
  setCompartments(null);

  if (!wasAlreadyReadyAtThisWard) {
    prePositionedBonus = false;
  }

  cart.waypoints = buildWaypoints(ward, false);
  updateStatusUI("CODE_BLUE", `🚨 CODE BLUE 緊急出動：前往 ${ward.name}（走廊聲光清道啟動）`);
  $id("ecgPatientLabel").textContent = `🚨 緊急警報：${ward.name} ${ward.patient}｜${DEVICES[patients[ward.id].dev].short}：${detectText(patients[ward.id], true)}`;
  $id("ecgAlertBadge").textContent = "CODE BLUE";
  $id("ecgAlertBadge").style.color = "#dc2626";

  addLog(`🚨 觸發 ${ward.name} Code Blue！同步點亮走廊綠色清道光束並鎖定最短避障路徑。`, "danger");
}

function spawnCorridorObstacle() {
  // 不要剛好生成在車子身上（離車子至少 70px）
  let randX, randY, tries = 0;
  do {
    randX = 240 + Math.random() * 800;
    randY = 220 + Math.random() * 60;
  } while (Math.hypot(randX - cart.x, randY - cart.y) < 70 && ++tries < 30);
  const np = makePerson("訪客", randX, randY, Math.random() > 0.5 ? 0.6 : -0.6);
  np.passerby = true;   // 路過的人：在走廊來回走動，不進病房
  obstacles.push(np);
  addLog("➕ 走廊新增一位走動的訪客，測試光達即時閃避。", "info");
}

function addPasserby(x, y) {
  const np = makePerson("訪客", x, Math.max(205, Math.min(295, y)), Math.random() > 0.5 ? 0.6 : -0.6);
  np.passerby = true;
  obstacles.push(np);
  addLog("➕ 在走廊加入一位行人，觀察光達避讓。", "info");
}

function resetSimulation() {
  simState = "IDLE";
  activeWard = null;
  prePositionedBonus = false;
  cart.x = DOCK.x;
  cart.y = DOCK.y;
  cart.angle = -Math.PI / 2;
  cart.waypoints = [];
  cart.lidarAlert = false;
  cart.clearanceActive = false;

  battery = 100; patrolMode = false; holdFrames = 0; blockedFrames = 0; stuckFrames = 0;
  initPatients();
  initObstacles();
  sysReset();
  setCompartments(null);
  updateStatusUI("IDLE", "系統待命中（護理站充電座）");
  $id("elapsedTime").textContent = "0.0 秒";
  $id("savedTime").textContent = "-- 秒";
  $id("efficiencyText").textContent = "等待任務觸發以計算效益";
  $id("ecgPatientLabel").textContent = "中央生理監測：全病房心律穩定 (76 BPM)";
  $id("ecgAlertBadge").textContent = "NORMAL";
  $id("ecgAlertBadge").style.color = "#047857";
  simLogs = [];
  addLog("系統初始化完成。可點擊上方按鈕或直接點擊地圖病房模擬急救。", "info");
}

// Canvas Click Interaction (Click a ward to trigger Code Blue, or corridor to drop obstacle)
canvas.addEventListener("click", (e) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = MAP_W / rect.width;
  const scaleY = MAP_H / rect.height;
  const clickX = (e.clientX - rect.left) * scaleX;
  const clickY = (e.clientY - rect.top) * scaleY;

  // Check if clicked inside any ward
  for (const w of WARDS) {
    // 點到這間病房的範圍（整個房間方塊）就是這間出事
    const inBox = Math.abs(clickX - w.x) < 75 && (w.side === "top" ? clickY > 45 && clickY < 185 : clickY > 315 && clickY < 455);
    if (inBox && SITE === "hos") { sys.sel = w.id; location.hash = "#beds"; pageRender(true); return; }   // 醫院站點地圖只是查看
    if (inBox) {
      run("code", w.id);
      return;
    }
  }

  if (SITE === "hos") return;
  // If clicked in main corridor, spawn an obstacle there
  if (clickY > 195 && clickY < 305 && clickX > 180 && clickX < 1090) {
    run("person", clickX, clickY);
  }
});

// ===== 走廊可行走範圍（車心／人心的上下牆邊界）=====
const WALL_TOP = 203, WALL_BOT = 297;

const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function logAvoid(msg) {
  const now = performance.now();
  if (now - lastAvoidLogTime > 2600) {
    addLog(msg, "warn");
    lastAvoidLogTime = now;
  }
}

// 選讓道的那一側：附近若有點滴架，就站到有點滴架的那一邊（把完整的走道留給車）；
// 沒有的話，往遠離車子的那一側
function pickYieldSide(p) {
  let vote = 0;
  for (const o of obstacles) {
    if (o === p || o.type !== "pole" || o.parked || Math.abs(o.x - p.x) > 70) continue;
    vote += o.y < 250 ? -1 : 1;
  }
  if (vote < 0) return WALL_TOP;
  if (vote > 0) return WALL_BOT;
  return p.y >= cart.y ? WALL_BOT : WALL_TOP;
}

// 點滴架是否擋在車子接下來要走的走廊路線上（走廊中線附近、且在車子與目的地之間）
function poleOnRoute(p) {
  if (Math.abs(p.y - 250) > 34) return false;          // 靠邊的點滴架車子過得去，不必移
  const wp = cart.waypoints.find(w => Math.abs(w.y - 250) < 5) || cart.waypoints[0];
  if (!wp) return false;
  const lo = Math.min(cart.x, wp.x) - 20, hi = Math.max(cart.x, wp.x) + 20;
  return p.x > lo && p.x < hi;
}

// 護理車主動廣播：畫面上顯示對話框，並用語音唸出
function cartSay(text) {
  cart.sayText = text; cart.sayFrames = SEC(5);
  broadcast(text);
}
function updateCartVoice() {
  if (cart.sayFrames > 0) cart.sayFrames--;
  const moving = simState === "CODE_BLUE" || simState === "PRE_WARNING" || simState === "PATROL" || simState === "TO_DOCK";
  if (!moving || cart.sayFrames > 0) return;
  const poleAhead = obstacles.some(p => p.type === "pole" && !p.parked && !p.helper && poleOnRoute(p) && Math.hypot(p.x - cart.x, p.y - cart.y) < 160);
  const urgent = cart.clearanceActive;
  if (poleAhead) {
    cartSay(urgent ? "急救車通過！前方點滴架請協助移到牆邊，請保持走道暢通！" : "前方有點滴架，請協助移到牆邊，請保持走道暢通，謝謝。");
  } else if (urgent && obstacles.some(o => o.type === "person" && !o.inside && o.state !== "yield" && Math.hypot(o.x - cart.x, o.y - cart.y) < 200)) {
    cartSay("急救車通過，請靠邊讓路，請保持走道暢通！");
  } else if (simState === "PATROL" && blockedFrames > SEC(2)) {
    cartSay("護理車經過，請借過，請保持走道暢通，謝謝。");
  }
}

// ===== 廣播（畫面氣泡 + 語音）=====
const HELP_TEXT = "緊急搶救中！我正在移開點滴架，請大家讓一讓！";
// 急救時用緊急語氣，平常幫忙移開則客氣地請借過
const helpText = () => cart.clearanceActive ? HELP_TEXT : "不好意思，我把點滴架移到旁邊，請借過！";
let lastSpeakTime = 0;
function broadcast(text) {
  try {
    const now = performance.now();
    if (SITE !== "sim" || QUIET || !window.speechSynthesis || now - lastSpeakTime < 4500) return;
    lastSpeakTime = now;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-TW"; u.volume = 1; u.rate = 1.05;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch (e) { /* 瀏覽器不支援語音就只顯示氣泡 */ }
}

// 點滴架的停放位置：靠最近的走廊牆邊，避開病房門口與其他已停放的點滴架
function parkSpotFor(pole) {
  const top = pole.y < 250;
  const side = top ? "top" : "bottom";
  const doors = ROOMS.filter(w => w.side === side).map(w => w.x);
  const used = obstacles.filter(o => o !== pole && (o.parked || o.spot) && (o.y < 250) === top)
                        .map(o => o.spot ? o.spot.x : o.x);
  const ok = x => x >= 214 && x <= CORR_MAX - 4 &&
    !doors.some(dx => Math.abs(x - dx) < 44) && !used.some(ux => Math.abs(x - ux) < 28);
  // 從原位置開始，左右交替往外找第一個合法的位置
  let x = pole.x;
  for (let k = 0; k <= 40 && !ok(x); k++) {
    const off = Math.ceil(k / 2) * 10 * (k % 2 ? 1 : -1);
    x = pole.x + off;
  }
  return { x, y: top ? 193 : 307, top };
}

// 人不會撞進車子：靠太近時被推開（車有光達，人也會閃）
function separateFromCart(o) {
  const dx = o.x - cart.x, dy = o.y - cart.y, d = Math.hypot(dx, dy) || 1;
  const min = cart.radius + o.r + 10;
  if (d < min) {
    const push = Math.min(2.2, (min - d) * 0.5 + 0.5);
    o.x += dx / d * push;
    o.y += dy / d * push;
  }
}

// 護理師／訪客協助：走到點滴架旁 → 邊廣播邊推到牆邊 → 恢復走動
function runHelper(o) {
  const t = o.task, p = t.pole, sp = MPS(1.0);   // 推著點滴架走約 1 m/s
  const off = p.spot.top ? 24 : -24;              // 人站在點滴架的走廊中央那一側
  const tx = t.phase === "go" ? p.x : p.spot.x;
  const ty = (t.phase === "go" ? p.y : p.spot.y) + off;
  const dx = tx - o.x, dy = ty - o.y, d = Math.hypot(dx, dy);
  // 已經走到手搆得到點滴架的距離就直接抓（站位可能剛好被車子佔住，不必走到那一點）
  const grab = t.phase === "go" && Math.hypot(p.x - o.x, p.y - o.y) < 40;

  // 推著點滴架卻被車子擋住走不動：點滴架已經不在車子路線上（例如已靠到牆邊），就直接放在原地
  if (t.phase === "carry") {
    t.lastD = t.lastD ?? d; t.noProg = (t.noProg || 0) + 1;
    if (d < t.lastD - 3) { t.lastD = d; t.noProg = 0; }
    if (t.noProg > SEC(3) && !poleOnRoute(p)) {
      p.vx = 0; p.vy = 0; p.parked = true; p.helper = null; p.spot = null;
      o.task = null; o.state = "walk"; o.vx = o.baseVx;
      addLog(`✅ ${o.label}把「${p.label}」靠邊放下，讓出通道`, "success");
      return;
    }
  }
  if (d > 3 && !grab) {
    const step = Math.min(sp, d);
    o.vx = dx / d * step; o.vy = dy / d * step;
    // 車子擋在前進方向上：改成側向繞過（否則人等車、車等人，互相卡死）
    const cx = cart.x - o.x, cy = cart.y - o.y, cd = Math.hypot(cx, cy) || 1;
    if (cd < cart.radius + o.r + 30 && cd < d && cx * o.vx + cy * o.vy > 0) {   // 目標比車子近時不繞（例如去搬點滴架）
      let px = -cy / cd, py = cx / cd;
      if (px * dx + py * dy < 0) { px = -px; py = -py; }
      o.vx = px * step; o.vy = py * step;
    }
    // 下一步會碰到車：只保留沿車身切線的分量，不往車子身上推
    const nx = o.x + o.vx - cart.x, ny = o.y + o.vy - cart.y, nd = Math.hypot(nx, ny) || 1;
    if (nd < cart.radius + o.r + 4 && nd < cd) {
      const tx = -ny / nd, ty = nx / nd, dot = o.vx * tx + o.vy * ty;
      o.vx = tx * dot; o.vy = ty * dot;
    }
    o.x += o.vx; o.y += o.vy;
    if (o.y > 186 && o.y < 314) o.y = Math.max(190, Math.min(310, o.y));
  } else {
    o.vx = 0; o.vy = 0;
    if (t.phase === "go") {
      t.phase = "carry";
      addLog(`🙋 ${o.label}開始把「${p.label}」推到牆邊`, "info");
    } else {
      // 牆邊的停放點剛好被車子佔住：先等車子過去再放下
      if (Math.hypot(p.spot.x - cart.x, p.spot.y - cart.y) < p.r + cart.radius + 2) return;
      p.x = p.spot.x; p.y = p.spot.y; p.vx = 0; p.vy = 0;
      p.parked = true; p.helper = null; p.spot = null;
      o.task = null; o.state = "walk"; o.vx = o.baseVx;
      addLog(`✅ ${o.label}已把「${p.label}」移到牆邊，走廊淨空`, "success");
      return;
    }
  }
  separateFromCart(o);
  if (t.phase === "carry") {
    // 點滴架跟著人移動，但每一步最多移 1.5 m/s 的距離（剛抓起時不會瞬間跳過去），也不會被拖進車身
    let nx = o.x, ny = o.y - off;
    const mx = nx - p.x, my = ny - p.y, md = Math.hypot(mx, my), lim = MPS(1.5);
    if (md > lim) { nx = p.x + mx / md * lim; ny = p.y + my / md * lim; }
    const cx = nx - cart.x, cy = ny - cart.y, cd = Math.hypot(cx, cy) || 1, cmin = p.r + cart.radius + 1;
    if (cd < cmin) { nx = cart.x + cx / cd * cmin; ny = cart.y + cy / cd * cmin; }
    p.vx = nx - p.x; p.vy = ny - p.y; p.x = nx; p.y = ny;
  }
}

// 讓道時的停靠 x：不能站在病房門口（門寬 ±24，再加人半徑與餘裕）
function pickYieldX(p) {
  const side = p.sideY === WALL_TOP ? "top" : "bottom";
  const doors = ROOMS.filter(w => w.side === side).map(w => w.x);
  // 門口（±44）與已停放在牆邊的點滴架（±30）都不能站
  const blockers = doors.map(x => [x, 44]).concat(
    obstacles.filter(o => o.type === "pole" && o.parked && (o.y < 250) === (side === "top")).map(o => [o.x, 30]),
    // 已經站在同一側牆邊讓道的其他人（不要疊在一起）
    obstacles.filter(o => o !== p && o.type === "person" && o.state === "yield" && o.sideY === p.sideY).map(o => [o.sideX !== undefined ? o.sideX : o.x, 28]));
  const hit = blockers.find(([bx, m]) => Math.abs(p.x - bx) < m);
  if (!hit) return p.x;
  const cands = [hit[0] - hit[1], hit[0] + hit[1]].filter(x => x >= CORR_MIN && x <= CORR_MAX);
  cands.sort((a, b) => Math.abs(a - p.x) - Math.abs(b - p.x));
  return cands[0];
}

// ===== 護理師／訪客的日常任務：有目的地走過去、辦事、再換下一件 =====
// ward: 走進病房（人會進到房內，一段時間後才出來）；station: 走廊西端的護理站櫃檯；elevator: 走廊東端電梯（離開，之後有新訪客上來）
// dur：辦這件事要花的時間（秒，模擬時間）
const ERRANDS = {
  nurse: [
    { text: "查房量生命徵象", ward: true, dur: [60, 120] },
    { text: "送藥", ward: true, dur: [30, 60] },
    { text: "換點滴", ward: true, dur: [45, 90] },
    { text: "回護理站寫紀錄", spot: "station", dur: [40, 80] }
  ],
  visitor: [
    { text: "探視病人", ward: true, dur: [150, 360] },
    { text: "探視病人", ward: true, dur: [150, 360] },
    { text: "探視病人", ward: true, dur: [150, 360] },
    { text: "到護理站詢問", spot: "station", dur: [15, 30] }
  ]
};
// 訪客至少探視 2 次之後才可能搭電梯離開；離開一段時間後，下一位訪客從電梯上來
const LEAVE_ERRAND = { text: "搭電梯離開", spot: "elevator", dur: [90, 180] };
const SPOT_X = { station: 216, elevator: CORR_MAX };

// 該病房現在正有急救在進行（人不要在這時候走進去）
const wardInEmergency = w => simState !== "IDLE" && simState !== "PATROL" && simState !== "TO_DOCK" && simState !== "CHARGING" && activeWard === w;

function newErrand(o) {
  const isNurse = o.label.includes("護理");
  if (o.passerby) {   // 路過的人：走到走廊另一處，到了再換下一個地點
    return { text: "走動中", phase: "go", ward: null, spot: "walk", x: 250 + Math.random() * 800, t: 0 };
  }
  const list = ERRANDS[isNurse ? "nurse" : "visitor"];
  let tpl, ward = null;
  if (!isNurse && (o.visits || 0) >= 2 && Math.random() < 0.4) {
    o.visits = 0;
    return { text: LEAVE_ERRAND.text, phase: "go", ward: null, spot: "elevator", x: SPOT_X.elevator,
             t: SEC(LEAVE_ERRAND.dur[0] + Math.random() * (LEAVE_ERRAND.dur[1] - LEAVE_ERRAND.dur[0])) };
  }
  for (let k = 0; k < 8; k++) {
    tpl = list[Math.floor(Math.random() * list.length)];
    if (tpl.room) { ward = FACILITIES.find(f => f.id === tpl.room); break; }
    if (!tpl.ward) break;
    ward = WARDS[Math.floor(Math.random() * WARDS.length)];
    if (!wardInEmergency(ward) && !(o.errand && o.errand.ward === ward)) break;
    ward = null; tpl = null;
  }
  if (!tpl) { tpl = list.find(t => !t.ward && !t.room); ward = null; }
  if (!isNurse && tpl.ward) o.visits = (o.visits || 0) + 1;
  return {
    text: tpl.text, phase: "go", ward, spot: tpl.spot || null,
    // 護理師站護理站上側、訪客站下側，避免擠在同一個位置
    x: ward ? ward.x : (tpl.spot === "station" && !o.label.includes("護理") ? 245 : SPOT_X[tpl.spot]),
    t: SEC(tpl.dur[0] + Math.random() * (tpl.dur[1] - tpl.dur[0]))
  };
}

// 人進到房內（或搭電梯離開）：從畫面上消失，時間到了再從 exit 位置出現
function goInside(o, ex, ey) {
  o.inside = true; o.exit = { x: ex, y: ey };
  o.errand.phase = "inside";
  o.x = -999; o.y = -999; o.vx = 0; o.vy = 0; o.state = "walk";
}

// 走在走廊時的目標：往任務地點走；到了就進房／站著辦事。回傳 [想要的 vx, 想要的 y, 垂直速度上限]
function errandGoal(o) {
  const er = o.errand || (o.errand = newErrand(o));
  let vx = 0, y = o.homeY, vmax = 0.5;
  if (er.phase === "go") {
    const dx = er.x - o.x;
    if (er.ward && wardInEmergency(er.ward)) { o.errand = newErrand(o); return [0, y, vmax]; }
    if (Math.abs(dx) > 5) vx = Math.sign(dx) * o.speed;
    else if (er.spot === "walk") { o.errand = newErrand(o); return [vx, y, vmax]; }
    else er.phase = er.ward ? "enter" : (er.spot === "elevator" ? "leave" : "stay");
  }
  if (er.phase === "enter") {
    if (wardInEmergency(er.ward)) { o.errand = newErrand(o); return [0, y, vmax]; }
    vx = Math.max(-o.speed, Math.min(o.speed, (er.x - o.x) * 0.2));
    y = er.ward.doorY; vmax = 1.0;
    if (Math.abs(o.y - y) < 6) goInside(o, er.ward.x, er.ward.doorY);
  } else if (er.phase === "leave") {
    goInside(o, SPOT_X.elevator, o.homeY);
  } else if (er.phase === "stay") {
    y = o.label.includes("護理") ? WALL_TOP : WALL_BOT;   // 站在牆邊辦事，不擋走廊中線
    if (--er.t <= 0) o.errand = newErrand(o);
  }
  return [vx, y, vmax];
}

// ===== 行人：聽到警示聲會主動靠邊停下讓道，車過後再繼續走 =====
function updatePeople() {
  const siren = cart.clearanceActive;
  const cs = Math.cos(cart.angle);

  // 車子廣播「請協助移開」後，只有擋在車子接下來路線上的點滴架才需要移；
  // 而且只有附近、願意幫忙的人會去移（不是每個人都這麼熱心）。沒人幫忙時，車子自己繞過去。
  const patrolStuck = simState === "PATROL" && blockedFrames > SEC(5);
  // 急救車被擋超過約 10 秒：再次廣播並通知護理站，這時附近的人（不論本來熱不熱心）都會被請來幫忙
  const escalate = siren && stuckFrames > SEC(10);
  if (escalate && stuckFrames === SEC(10) + 1) {
    addLog("📣 護理車被擋超過 10 秒：再次廣播並通知護理站，請附近人員協助清出通道", "warn");
    cartSay("緊急！急救車無法通過，請附近人員協助移開障礙物，保持走道暢通！");
  }
  // 極度擁擠、被擋超過約 25 秒仍過不去：前來幫忙的人直接把車子附近的點滴架推到牆邊，
  // 站在走廊中央讓道的人也改到沒有車子的另一側（避免人、車、點滴架三方互卡）
  if (siren && stuckFrames === SEC(25)) {
    let moved = 0;
    for (const p of obstacles) {
      if (p.type !== "pole" || p.parked || Math.hypot(p.x - cart.x, p.y - cart.y) > 110) continue;
      const spot = p.spot || parkSpotFor(p);
      if (Math.hypot(spot.x - cart.x, spot.y - cart.y) < p.r + cart.radius + 2) continue;
      if (p.helper) { const h = p.helper; h.task = null; h.state = "walk"; h.vx = h.baseVx; }
      p.x = spot.x; p.y = spot.y; p.vx = 0; p.vy = 0; p.parked = true; p.helper = null; p.spot = null; moved++;
    }
    for (const o of obstacles) {
      if (o.type === "person" && o.state === "yield" && Math.abs(o.y - 250) < 30 && Math.hypot(o.x - cart.x, o.y - cart.y) < 90) {
        o.sideY = cart.y < 250 ? WALL_BOT : WALL_TOP; o.sideX = pickYieldX(o);
      }
    }
    if (moved) addLog(`🏥 支援人員把車子周圍 ${moved} 支點滴架推到牆邊，清出通道`, "warn");
  }
  if (siren || patrolStuck) {
    for (const p of obstacles) {
      if (p.type !== "pole" || p.parked || p.helper) continue;
      if (p.y < 197 || p.y > 303) { p.parked = true; continue; } // 本來就在牆邊
      if (!poleOnRoute(p) && !(escalate && Math.hypot(p.x - cart.x, p.y - cart.y) < 90)) continue;
      let best = null, bd = escalate ? 500 : 220;              // 平時只有附近 220px（約 9 m）內的人會注意到
      for (const o of obstacles) {
        if (o.type !== "person" || o.task || o.inside || !(o.helpful || escalate)) continue;
        const dd = Math.hypot(o.x - p.x, o.y - p.y);
        if (dd < bd) { bd = dd; best = o; }
      }
      if (!best && escalate && !obstacles.some(o => o.support && o.task)) {
        // 附近沒有人可以幫忙：護理站收到系統通知，派一位護理師過來
        best = makePerson("支援護理師", 230, 228, 0.75);
        best.support = true; best.helpful = true; best.yields = true;
        obstacles.push(best);
        addLog("🏥 走廊附近沒有人，護理站收到系統通知，派支援護理師前往清出通道", "warn");
      }
      if (!best) continue;
      p.spot = parkSpotFor(p); p.helper = best;
      best.task = { pole: p, phase: "go" }; best.state = "help";
      addLog(`🙋 ${best.label}聽到護理車廣播，過去把「${p.label}」移到${p.spot.top ? "上" : "下"}側牆邊`, "success");
    }
  }

  for (const o of obstacles) {
    if (o.type !== "person") continue;
    if (o.inside) {                                  // 在病房裡／已搭電梯離開：時間到才出來
      const er = o.errand;
      if (--er.t > 0) continue;
      if (Math.hypot(o.exit.x - cart.x, o.exit.y - cart.y) < 70) { er.t = 1; continue; }  // 車子正在門口，等車過去
      o.x = o.exit.x; o.y = o.exit.y; o.inside = false; o.state = "walk";
      o.errand = newErrand(o);
      continue;
    }
    if (o.task) { runHelper(o); continue; }

    const d = Math.hypot(o.x - cart.x, o.y - cart.y);
    // 在車前方（或車正在垂直移動時）的人才需要讓道；已被超越的人不必
    const ahead = Math.abs(cs) < 0.3 || (o.x - cart.x) * Math.sign(cs) > -30;
    // 巡邏車被擋住一會兒會輕按喇叭「請借過」，附近 140px 內的人靠邊讓一下
    const please = simState === "PATROL" && blockedFrames > SEC(2);
    const inRange = (siren || please) && ahead && d < (o.state === "yield" ? (siren ? 340 : 180) : (siren ? 260 : 140));
    const hears = inRange && o.yields;
    // 不配合的人：照樣走自己的路（只會在車子很近時本能地閃一下），車子要自己繞過去
    if (inRange && !o.yields && !o.ignoreLogged) {
      o.ignoreLogged = true;
      addLog(`🙉 ${o.label}沒有注意到廣播、沒有讓道，護理車以光達避障自行繞行`, "warn");
    }
    if (!inRange) o.ignoreLogged = false;

    if (hears) {
      if (o.state !== "yield") {
        o.state = "yield";
        o.sideY = pickYieldSide(o);
        o.sideX = pickYieldX(o);
        addLog(`🧍 ${o.label}聽到警示聲，靠${o.sideY === WALL_TOP ? "上" : "下"}側牆邊停下讓道`, "success");
      }
      o.hold = SEC(1.5); // 車通過後再多等約 1.5 秒才恢復走動
    } else if (o.state === "yield" && --o.hold <= 0) {
      o.state = "walk";
    }

    if (o.state === "yield") {
      // 車子正貼著我要靠的那一側牆邊：改靠另一側，不要站在車子要繞過去的路上
      if (Math.abs(cart.x - o.x) < 70 &&
          ((o.sideY === WALL_TOP && cart.y < 230) || (o.sideY === WALL_BOT && cart.y > 270))) {
        o.sideY = o.sideY === WALL_TOP ? WALL_BOT : WALL_TOP;
        o.sideX = pickYieldX(o);
      }
      // 車子要轉進的那間病房門口要留更大的空間（左右各約 2.8 m），否則車子轉不進去
      const dest = activeWard;
      if (dest && (dest.side === "top") === (o.sideY === WALL_TOP) && Math.abs(o.sideX - dest.x) < 70) {
        o.sideX = Math.max(CORR_MIN, Math.min(CORR_MAX, dest.x + (o.sideX < dest.x ? -70 : 70)));
      }
      o.vx = Math.max(-MPS(1.0), Math.min(MPS(1.0), o.sideX - o.x)); // 沿走廊挪到不擋門的位置後停下
      o.vy = Math.max(-MPS(1.0), Math.min(MPS(1.0), o.sideY - o.y)); // 側移到牆邊
    } else {
      const [gvx, gy, vmax] = errandGoal(o);
      if (o.inside) continue;                        // 這一幀剛進房
      o.baseVx = gvx;
      o.vx += (o.baseVx - o.vx) * 0.08; // 慢慢加速／減速
      o.vy = Math.max(-vmax, Math.min(vmax, (gy - o.y) * 0.06));

      // 平時（沒響警示聲）看到車子靠近，也會自己側身閃避：先放慢、往走廊另一側移開，車過後再回原路線
      const dC = Math.hypot(o.x - cart.x, o.y - cart.y);
      if (dC < 85) {
        const side = Math.abs(o.y - cart.y) < 6 ? (o.y >= 250 ? 1 : -1) : Math.sign(o.y - cart.y);
        const ty = Math.max(WALL_TOP, Math.min(WALL_BOT, cart.y + side * 42));
        o.vy = Math.max(-MPS(0.8), Math.min(MPS(0.8), ty - o.y));
        const comingTowardCart = (cart.x - o.x) * Math.sign(o.vx || o.baseVx) > -20;
        if (Math.abs(o.y - cart.y) < 34 && comingTowardCart) o.vx *= 0.85;
      }
    }
    // 人不會自己走進車身：下一步會碰到車就只沿車身邊緣移動（站位剛好被車子佔住時也不會一直往車上擠）
    {
      const nx = o.x + o.vx - cart.x, ny = o.y + o.vy - cart.y, nd = Math.hypot(nx, ny) || 1;
      if (nd < cart.radius + o.r + 3 && nd < Math.hypot(o.x - cart.x, o.y - cart.y)) {
        const tx = -ny / nd, ty = nx / nd, dot = o.vx * tx + o.vy * ty;
        o.vx = tx * dot; o.vy = ty * dot;
      }
    }
    o.y += o.vy;

    o.x += o.vx;
    o.x = Math.max(CORR_MIN, Math.min(CORR_MAX, o.x));
    separateFromCart(o);
  }
}

// ===== 光達局部避障：往前看數個候選方向，預測行人位置，挑出最順的路線 =====
function planHeading(goalAngle, target, speed, dist) {
  const SAFE = 20, STEP = 10, HARD = 50, L = Math.min(140, dist);
  // 在走廊內行進時才限制上下牆邊（進出病房門口時不限制）
  const wallsApply = Math.abs(target.y - 250) < 45 && cart.y > 190 && cart.y < 310;
  const cur = obstacles.map(o => Math.hypot(o.x - cart.x, o.y - cart.y) - o.r - cart.radius);
  let best = null;

  for (let deg = 0; deg <= 100; deg += 5) {
    for (const sgn of (deg === 0 ? [1] : [1, -1])) {
      const ang = goalAngle + sgn * deg * Math.PI / 180;
      const ux = Math.cos(ang), uy = Math.sin(ang);
      let blocked = false, minClear = Infinity, cost = 0;

      for (let d = STEP; d <= L && !blocked; d += STEP) {
        const px = cart.x + ux * d, py = cart.y + uy * d;
        // 近處（HARD 內）是硬性限制，遠處只加成本——車之後還會重新規劃、轉回來
        const near = d <= HARD;
        if (wallsApply) {
          // 只計「往牆外越走越遠」的點（車若已在邊界外，往回走不罰）
          const out = (py < WALL_TOP && py < cart.y) ? WALL_TOP - py
                    : (py > WALL_BOT && py > cart.y) ? py - WALL_BOT : 0;
          if (out > 0) {
            if (near && out > 2) { blocked = true; break; }
            cost += out * 1.5;
          }
        }
        const t = d / speed; // 車走到該點的幀數，用來預測行人走到哪
        for (let i = 0; i < obstacles.length; i++) {
          const o = obstacles[i];
          const clear = Math.hypot(px - (o.x + o.vx * t), py - (o.y + (o.vy || 0) * t)) - o.r - cart.radius;
          if (clear < Math.min(2, cur[i])) {   // 保留 2px 安全餘量
            if (near) { blocked = true; break; }
            cost += 12;
          }
          if (near && clear < minClear) minClear = clear;
          if (clear < SAFE) cost += (SAFE - clear) * 0.7;
        }
      }
      if (blocked) continue;

      cost += Math.abs(sgn * deg) * Math.PI / 180 * 22; // 偏離目標方向的代價
      cost += Math.abs(angDiff(ang, cart.angle)) * 8;   // 與目前車頭差太多的代價（避免左右擺動）
      if (!best || cost < best.cost) best = { ang, cost, minClear };
    }
  }
  if (best) best.speedFactor = Math.max(0.3, Math.min(1, (best.minClear + 4) / 30));
  return best;
}

function moveCart() {
  if (cart.waypoints.length === 0) return;

  const target = cart.waypoints[0];
  const isLast = cart.waypoints.length === 1;
  const dx = target.x - cart.x, dy = target.y - cart.y;
  const dist = Math.hypot(dx, dy);

  // 中途轉彎點若被障礙物壓住（車開不進去），靠近到 32px 內就視為到達
  const targetBlocked = !isLast && obstacles.some(o => Math.hypot(o.x - target.x, o.y - target.y) < o.r + cart.radius + 4);
  if (dist < (isLast ? 8 : (targetBlocked ? 32 : 18))) {
    cart.waypoints.shift();
    if (cart.waypoints.length === 0) onReachDestination();
    return;
  }

  // 巡邏：在走廊中線上直線走、遇人就等（出房／進房階段仍用一般路徑規劃）
  if (simState === "PATROL" && (target === PATROL_A || target === PATROL_B) && Math.abs(cart.y - 250) < 45) {
    patrolStep(target);
    return;
  }
  const baseSpeed = { CODE_BLUE: MPS(MODEL.V_CART), TO_DOCK: MPS(0.8) }[simState] || MPS(MODEL.V_CART);
  const goalAngle = Math.atan2(dy, dx);

  // 光達警示：前方 ±50° 內 110px 有障礙物
  let nearest = null, nearestD = 110;
  for (const o of obstacles) {
    const od = Math.hypot(o.x - cart.x, o.y - cart.y);
    if (od < nearestD && Math.abs(angDiff(Math.atan2(o.y - cart.y, o.x - cart.x), goalAngle)) < 0.9) {
      nearest = o; nearestD = od;
    }
  }
  if (nearest) {
    cart.lidarAlert = true;
    logAvoid(`📡 光達偵測前方「${nearest.label}」(距離 ${(nearestD / MODEL.PX_PER_M).toFixed(1)}m) → ${cart.clearanceActive ? "聲光清道並" : ""}規劃繞行`);
  }

  const plan = planHeading(goalAngle, target, baseSpeed, dist);
  if (!plan) {
    cart.lidarAlert = true;
    logAvoid(cart.clearanceActive ? "⛔ 前方通道被擋住，原地鳴笛等待讓道" : "⛔ 前方通道被擋住，暫停等待");
    return;
  }
  blockedFrames = 0;

  // 差速車：先轉向，角度對得差不多才前進
  cart.angle += Math.max(-0.2, Math.min(0.2, angDiff(plan.ang, cart.angle)));
  const rem = Math.abs(angDiff(plan.ang, cart.angle));
  const spd = rem > 0.6 ? 0 : baseSpeed * plan.speedFactor * Math.cos(rem);
  cart.x += Math.cos(cart.angle) * spd;
  cart.y += Math.sin(cart.angle) * spd;
  // 在走廊內行進時，車身不會穿出走廊牆面
  if (Math.abs(target.y - 250) < 45 && cart.y > 190 && cart.y < 310) {
    cart.y = Math.max(WALL_TOP - 2, Math.min(WALL_BOT + 2, cart.y));
  }
}

function updateSimulation() {
  cart.lidarAlert = false;
  cart.clearanceActive = (simState === "CODE_BLUE" || simState === "PRE_WARNING");

  updateCartVoice();
  updatePeople();
  const bx = cart.x, by = cart.y;
  moveCart();
  // 超音波安全停車：這一步若會壓到人（或比上一步更靠近已重疊的人），就退回原位不前進
  for (const o of obstacles) {
    if (o.inside) continue;
    const now = Math.hypot(o.x - cart.x, o.y - cart.y), before = Math.hypot(o.x - bx, o.y - by);
    if (now < o.r + cart.radius && now < before) { cart.x = bx; cart.y = by; break; }
  }
  // 急救途中被擋住不動的時間（用來升級求助）
  // 判斷方式：過去 2 秒內，離下一個路徑點的距離縮短不到 0.4 m 就算被擋住（原地扭動、繞圈也算）
  const busy = simState === "CODE_BLUE" || simState === "PRE_WARNING";
  const wp0 = cart.waypoints[0];
  cart.trail = cart.trail || [];
  if (!busy || !wp0) { stuckFrames = 0; cart.trail.length = 0; }
  else {
    cart.trail.push([wp0, Math.hypot(wp0.x - cart.x, wp0.y - cart.y)]);
    if (cart.trail.length > SEC(2)) cart.trail.shift();
    const [owp, od] = cart.trail[0], nd = cart.trail[cart.trail.length - 1][1];
    if (owp !== wp0 || od - nd >= 10) stuckFrames = 0;
    else if (cart.trail.length >= SEC(2)) stuckFrames++;
  }
  updateMission();
  updatePatients();
  updateDoctor();
  separateEntities();
  // 人群互相推擠後，不能有人被擠進車身裡（實體上不可能重疊）
  for (const o of obstacles) {
    if (o.inside || o.type === "pole") continue;
    const dx = o.x - cart.x, dy = o.y - cart.y, d = Math.hypot(dx, dy) || 1, min = o.r + cart.radius;
    if (d < min) {
      if (d < min - 1) contactFrames++;          // 記錄：被擠到與車身接觸（>4 cm）的次數，作為安全性指標
      o.x = cart.x + dx / d * min; o.y = cart.y + dy / d * min;
    }
  }

  if (simState === "CODE_BLUE") {
    // 以「模擬幀數 × 每幀對應的真實秒數」計時（換算見 MODEL），不受電腦效能或分頁是否在背景影響
    elapsedSeconds = ++cbFrames * secPerFrame();
    if (!QUIET) $id("elapsedTime").textContent = `${elapsedSeconds.toFixed(1)} 秒`;
  }
  sysSync();
}

// ===== 防穿模：人與人、醫師與路人、人與點滴架靠太近就互相推開 =====
function pushApart(a, b, bFixed) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01;
  // 醫師在跑，路人要提早讓：多留 10px 的緩衝區
  const min = a.r + b.r + 3 + (a.type === "doctor" || b.type === "doctor" ? 10 : 0);
  if (d >= min) return;
  let ux = dx / d, uy = dy / d;
  // 正面相遇時往走廊兩側閃（側身讓過），而不是沿走廊把對方往前推
  if (Math.abs(dy) < 8 && b.type !== "pole") {
    uy += (a.y >= 250 ? 1 : -1) * 0.9;
    const n = Math.hypot(ux, uy); ux /= n; uy /= n;
  }
  const push = Math.min(3.5, (min - d) * 0.5 + 0.4);
  let sa = 0.5, sb = 0.5;
  if (bFixed) { sa = 1; sb = 0; }
  else if (a.type === "doctor") { sa = 0.2; sb = 0.8; }   // 醫師趕時間，路人讓醫師
  else if (b.type === "doctor") { sa = 0.8; sb = 0.2; }
  a.x -= ux * push * sa; a.y -= uy * push * sa;
  b.x += ux * push * sb; b.y += uy * push * sb;
  for (const o of [a, b]) {
    if (o.type === "pole") continue;
    // 不被擠出走廊牆外；但門口附近（進出病房／值班室）不夾，否則會把要進門的人擋在門外
    const atDoor = ROOMS.some(w => Math.abs(w.x - o.x) < 34) || Math.abs(CLINIC.x - o.x) < 34;
    if (o.y > 190 && o.y < 310 && !atDoor) o.y = Math.max(197, Math.min(303, o.y));
  }
}

// 讓道的站位往左右挪動（不能挪進病房門口、也不能超出走廊）
function nudgeStandX(p, dx) {
  const nx = Math.max(CORR_MIN + 2, Math.min(CORR_MAX - 2, p.sideX + dx));
  const side = p.sideY === WALL_TOP ? "top" : "bottom";
  if (ROOMS.some(w => w.side === side && Math.abs(w.x - nx) < 44)) return;
  p.sideX = nx;
}

function separateEntities() {
  const movers = obstacles.filter(o => (o.type === "person" && !o.inside) || o.type === "doctor");
  for (let i = 0; i < movers.length; i++) {
    for (let j = i + 1; j < movers.length; j++) {
      const a = movers[i], b = movers[j];
      // 兩人同時在同一側牆邊讓道、站位太近：各自往兩邊挪開，不要互相頂住
      if (a.state === "yield" && b.state === "yield" && a.sideY === b.sideY && Math.abs(a.sideX - b.sideX) < 28
          && Math.hypot(a.x - b.x, a.y - b.y) < 32) {
        const [l, r] = a.x <= b.x ? [a, b] : [b, a];
        nudgeStandX(l, -2); nudgeStandX(r, 2);
      }
      pushApart(a, b, false);
    }
    for (const p of obstacles) {
      // 正在搬點滴架的人可以側身穿過其他點滴架（否則好幾個人同時搬會互相卡住）
      // 趕去急救的醫師也會側身擠過點滴架，不會被一根點滴架卡住
      if (p.type !== "pole" || p.helper === movers[i] || (movers[i].task && !p.parked) || movers[i].state === "going") continue;
      pushApart(movers[i], p, true);
    }
  }
}

// ===== 醫師值班室：住院醫師平時待命，病人預警／危急時趕到床邊，結束後回值班室 =====
const CLINIC = { x: 120, y: 128, doorY: 185, boxX: 60, boxY: 45, w: 120, h: 140 };
const DOC_LANE = 272; // 醫師走廊上走的線（和車子的中線 y=250 錯開）

// 值班室裡的待命位置：同時多個突發狀況時，會加派醫師（最多 4 位），每位醫師負責一個病人
const MAX_DOCTORS = 4;
const DOC_SLOTS = [{ x: 120, y: 128 }, { x: 76, y: 128 }, { x: 164, y: 128 }, { x: 120, y: 172 }];
function makeDoctor(i = 0) {
  const s = DOC_SLOTS[i];
  return { type: "doctor", label: "醫師" + (i + 1), x: s.x, y: s.y, home: s, vx: 0, vy: 0, r: 12, state: "clinic", route: [], ward: null };
}
const doctors = () => obstacles.filter(o => o.type === "doctor");

// 從目前所在的房間走出到走廊的路徑點
function doctorExitPoints(d) {
  const w = WARDS.find(w => Math.abs(d.x - w.x) < 80 && (w.side === "top" ? d.y < w.doorY : d.y > w.doorY));
  if (w) return [{ x: w.x + 42, y: w.doorY + (w.side === "top" ? -30 : 30) }, { x: w.x + 12, y: w.doorY }, { x: w.x + 12, y: DOC_LANE }];
  if (d.y < CLINIC.doorY && d.x < 185) return [{ x: CLINIC.x, y: CLINIC.doorY }, { x: CLINIC.x, y: DOC_LANE }];
  return [];
}

// 派一位醫師去這間病房：沒人負責才派；最近的待命醫師優先，全都在忙就加派新醫師
function dispatchDoctor(ward) {
  const ds = doctors();
  if (ds.some(d => d.ward === ward && (d.state === "going" || d.state === "atBed"))) return true;
  let d = ds.filter(d => d.state === "clinic" || d.state === "returning")
            .sort((a, b) => Math.hypot(a.x - ward.x, a.y - ward.y) - Math.hypot(b.x - ward.x, b.y - ward.y))[0];
  if (!d && ds.length < MAX_DOCTORS) {
    d = makeDoctor(ds.length);
    obstacles.push(d);
    addLog(`👨‍⚕️ 同時有多位病人需要處置，值班室加派第 ${ds.length + 1} 位醫師支援！`, "warn");
  }
  if (!d) return false;   // 醫師都在忙，稍後再試
  d.route = doctorExitPoints(d).concat([
    // 進門後先往床的右側走、再到床邊：避開停在門內正中央的護理車（不要斜切過車子旁邊）
    { x: ward.x + 12, y: DOC_LANE }, { x: ward.x + 12, y: ward.doorY },
    { x: ward.x + 42, y: ward.doorY + (ward.side === "top" ? -30 : 30) }, { x: ward.x + 42, y: ward.y }]);
  d.state = "going"; d.ward = ward;
  addLog(`👨‍⚕️ ${d.label}接到通知，從值班室趕往 ${ward.name}`, "warn");
  return true;
}

function sendDoctorBack(d) {
  if (!d || d.state === "clinic" || d.state === "returning") return;
  d.route = doctorExitPoints(d).concat([
    { x: CLINIC.x, y: DOC_LANE }, { x: CLINIC.x, y: CLINIC.doorY }, { x: d.home.x, y: d.home.y }]);
  d.state = "returning"; d.ward = null;
  addLog(`👨‍⚕️ ${d.label}處置完成，返回值班室。`, "info");
}

let docTick = 0;
function updateDoctor() {
  // 每 20 幀檢查一次：預警／危急的病人是否都有醫師負責
  if (++docTick % 20 === 0) {
    for (const p of Object.values(patients)) {
      if (p.state === "WARNING" || p.state === "CRITICAL" || p.state === "TREATING") dispatchDoctor(p.ward);
    }
  }
  for (const d of doctors()) {
    // 負責的病人已回穩（或預警取消）→ 醫師返回值班室
    if (d.ward && (d.state === "going" || d.state === "atBed")) {
      const p = patients[d.ward.id];
      if (p && (p.state === "RECOVERING" || p.state === "STABLE")) sendDoctorBack(d);
    }
    moveDoctor(d);
  }
}

function moveDoctor(d) {
  if (d.route.length === 0) return;
  const t = d.route[0], dx = t.x - d.x, dy = t.y - d.y, dist = Math.hypot(dx, dy);
  // 中途的轉彎點剛好被護理車佔住：已經走到附近就直接跳下一個點（不要繞著車子打轉）
  if (d.route.length > 1 && dist < 45 && Math.hypot(t.x - cart.x, t.y - cart.y) < cart.radius + d.r + 12) {
    d.route.shift(); return;
  }
  // 病房門很窄：護理車正要進出這扇門時，醫師在門外等一下，不和車子擠同一個門
  if (d.ward && Math.abs(t.y - d.ward.doorY) < 1 && dist > 8 && (simState === "CODE_BLUE" || simState === "PRE_WARNING")
      && activeWard === d.ward && Math.hypot(cart.x - d.ward.x, cart.y - d.ward.doorY) < 36) {
    d.vx = 0; d.vy = 0; d.stall = 0; return;
  }
  // 防卡住：約 1 秒都沒有更靠近目前的轉彎點（被停在房內的車子擋住），就直接改走下一個點；
  // 已經是最後一點（床邊）就暫時不做繞車修正，直接走過去（仍不會和車子重疊）
  if (d.tgt !== t) { d.tgt = t; d.best = dist; d.stall = 0; }
  else if (dist < d.best - 0.3) { d.best = dist; d.stall = 0; }
  else if (++d.stall > SEC(1)) {
    d.stall = 0;
    if (d.route.length > 1) { d.route.shift(); return; }
    d.force = SEC(1);
  }
  const sp = d.state === "going" ? MPS(MODEL.V_RUN) : MPS(MODEL.V_WALK); // 趕去急救快步走，回值班室一般步行
  if (dist <= sp) {
    d.x = t.x; d.y = t.y; d.vx = 0; d.vy = 0; d.route.shift();
    if (d.route.length === 0) {
      if (d.state === "going") {
        d.state = "atBed";
        const pt = patients[d.ward.id];
        const aedHere = activeWard === d.ward && (simState === "ARRIVED" || simState === "PRE_READY");
        if (pt && (pt.state === "CRITICAL" || pt.state === "TREATING") && !aedHere)
          addLog(`👨‍⚕️ ${d.label}比護理車先到 ${d.ward.name}，先進行 CPR（胸外按壓），等待 AED 送達。`, "warn");
        else addLog(`👨‍⚕️ ${d.label}已抵達 ${d.ward.name} 床邊，開始診治。`, "success");
      }
      else d.state = "clinic";
    }
  } else {
    d.vx = dx / dist * sp; d.vy = dy / dist * sp;
    // 下一步會撞上護理車：只保留沿車身切線方向的分量（繞著車走，不穿過去）
    const cx = d.x + d.vx - cart.x, cy = d.y + d.vy - cart.y, cd = Math.hypot(cx, cy) || 1;
    if (d.force > 0) d.force--;
    else if (cd < cart.radius + d.r + 10 && cd < Math.hypot(d.x - cart.x, d.y - cart.y)) {   // 醫師與車相向而行，接近速度快，多留 10px
      const tx = -cy / cd, ty = cx / cd, dot = d.vx * tx + d.vy * ty;
      d.vx = tx * dot; d.vy = ty * dot;
    }
    d.x += d.vx; d.y += d.vy;
    separateFromCart(d);
  }
}

// ===== 病患模擬：每位病人有心率與血氧，會隨機預警／惡化／康復 =====
// 依病症配置不同的監測裝置：不是每位病人都會接心電圖
// det：用哪一種警報確認時間（MODEL.T_DET）
const DEVICES = {
  ECG:   { name: "床邊生理監視器（心電圖）", short: "床邊生理監視器", det: "ECG" },
  OXI:   { name: "連續血氧監測（指夾）", short: "連續血氧監測", det: "OXI" },
  OXBP:  { name: "連續血氧＋自動血壓計", short: "血氧＋血壓計", det: "OXI" },
  PATCH: { name: "穿戴式心電貼片（無線傳到護理站）", short: "穿戴式心電貼片", det: "PATCH" }
};
// cond：cardiac 心臟／asthma 氣喘／allergy 過敏／general 一般內科
// params：這台裝置量得到、用來算預警分數的項目（hr 心率、spo2 血氧、rr 呼吸速率、sbp 收縮壓）
const PATIENT_PROFILE = {
  101: { cond: "cardiac", dev: "ECG",  params: ["hr", "spo2", "sbp"], hr: 78, spo2: 97, rr: 16, sbp: 124, risk: 1.5 }, // 術後監護：心電＋血氧＋血壓
  102: { cond: "cardiac", dev: "ECG",  params: ["hr", "spo2"], hr: 84, spo2: 96, rr: 18, sbp: 112, risk: 2 },
  103: { cond: "cardiac", dev: "ECG",  params: ["hr", "spo2"], hr: 72, spo2: 98, rr: 15, sbp: 126, risk: 3 },   // 高風險心律
  104: { cond: "asthma",  dev: "OXI",  params: ["spo2", "hr"], hr: 88, spo2: 96, rr: 19, sbp: 120, risk: 1.5 }, // 急性氣喘
  105: { cond: "allergy", dev: "OXBP", params: ["sbp", "spo2", "hr"], hr: 76, spo2: 98, rr: 16, sbp: 118, risk: 2 },  // 藥物過敏史
  106: { cond: "general", dev: "PATCH", params: ["hr"], hr: 70, spo2: 97, rr: 16, sbp: 130, risk: 1 },          // 一般內科：原本只靠定時量測，本作品建議加貼穿戴式心電貼片
  107: { cond: "cardiac", dev: "ECG",  params: ["hr", "spo2"], hr: 82, spo2: 96, rr: 17, sbp: 118, risk: 2 },   // 心律不整
  108: { cond: "cardiac", dev: "ECG",  params: ["hr", "spo2"], hr: 74, spo2: 97, rr: 16, sbp: 128, risk: 1.5 }, // 冠心症
  109: { cond: "asthma",  dev: "OXI",  params: ["spo2", "hr"], hr: 90, spo2: 96, rr: 20, sbp: 116, risk: 1.5 }, // 氣喘
  110: { cond: "allergy", dev: "OXBP", params: ["sbp", "spo2", "hr"], hr: 78, spo2: 98, rr: 16, sbp: 116, risk: 1.5 }  // 食物過敏
};
// 各病症在「預警」與「危急」時生命徵象的走向（假設值；方向依臨床表現：氣喘看呼吸與血氧、過敏性休克看血壓、心臟驟停無脈搏）
const VITAL_TARGET = {
  cardiac: { WARNING: { hr: 138, spo2: 93, rr: 22, sbp: 102 }, CRITICAL: { hr: 190, spo2: 70, rr: 4, sbp: 50 } },
  general: { WARNING: { hr: 132, spo2: 93, rr: 24, sbp: 100 }, CRITICAL: { hr: 190, spo2: 70, rr: 4, sbp: 50 } },
  asthma:  { WARNING: { hr: 116, spo2: 91, rr: 27, sbp: 126 }, CRITICAL: { hr: 142, spo2: 82, rr: 36, sbp: 130 } },
  allergy: { WARNING: { hr: 118, spo2: 93, rr: 23, sbp: 96 },  CRITICAL: { hr: 140, spo2: 86, rr: 28, sbp: 72 } }
};
const STATE_TEXT = { STABLE: "穩定", WARNING: "預警", CRITICAL: "危急", TREATING: "急救中", RECOVERING: "恢復中" };
const STATE_COLOR = { STABLE: "#047857", RECOVERING: "#047857", WARNING: "#b45309", CRITICAL: "#dc2626", TREATING: "#dc2626" };
let patients = {};
let autoPatients = true;
let nextEventIn = 900;
let patientTick = 0;

function initPatients() {
  patients = {};
  for (const w of WARDS) {
    const pr = PATIENT_PROFILE[w.id];
    patients[w.id] = { ward: w, cond: pr.cond, dev: pr.dev, params: pr.params, risk: pr.risk,
      base: { hr: pr.hr, spo2: pr.spo2, rr: pr.rr, sbp: pr.sbp },
      state: "STABLE", hr: pr.hr, spo2: pr.spo2, rr: pr.rr, sbp: pr.sbp, timer: 0, outcome: null, manual: false, treatFrames: 0 };
  }
  nextEventIn = 600 + Math.random() * 600;
  const list = $id("patientList");
  if (!list.children.length) {
    list.innerHTML = WARDS.map(w => `
      <div class="patient-row">
        <span class="pr-ward">${w.id}</span>
        <span class="pr-name">${w.patient}<small class="pr-dev">📟 ${DEVICES[PATIENT_PROFILE[w.id].dev].short}</small></span>
        <span class="pr-vital" id="pv-${w.id}"></span>
        <span class="pr-badge" id="pb-${w.id}"></span>
      </div>`).join("");
  }
  renderPatients();
}

// 醫師是否已在這位病人的床邊
function doctorAtBed(p) {
  const ds = doctors();
  return ds.length === 0 || ds.some(d => d.state === "atBed" && d.ward === p.ward);  // 沒有醫師時視為到場
}

// 只顯示這位病人身上裝置「量得到」的數值；心跳停止時心電圖顯示 VF，其他裝置則是訊號消失（—）
function vitalText(p) {
  const arrest = p.ward.type === "CARDIAC" && (p.state === "CRITICAL" || p.state === "TREATING") && !doctorAtBed(p);
  const L = { hr: v => "♥" + v, spo2: v => "血氧" + v + "%", rr: v => "呼吸" + v, sbp: v => "血壓" + v };
  const parts = p.params.map(k => {
    if (arrest) return k === "hr" ? ((p.dev === "ECG" || p.dev === "PATCH") ? "♥VF" : "♥—") : ({ spo2: "血氧—", rr: "呼吸—", sbp: "血壓—" })[k];
    return L[k](Math.round(p[k]));
  });
  return parts.join(" ") + "｜分" + (arrest ? "—" : news2Partial(p));
}
// 這位病人的裝置「看到了什麼」才判定異常（用於警報文字）
function detectText(p, critical) {
  if (critical) return ({ cardiac: "心電圖出現心室顫動（VF），已無有效心跳",
    general: "心電貼片出現心室顫動（VF），已無有效心跳",
    asthma: "血氧 < 85%、心率 > 130（呼吸窘迫）",
    allergy: "收縮壓 < 90 mmHg、心率 > 130（過敏性休克）" })[p.cond];
  return ({ cardiac: "心電圖心率持續上升、出現心律不整前兆",
    general: "心電貼片顯示心率持續上升",
    asthma: "血氧持續下降、心率上升",
    allergy: "血壓下降、心率上升" })[p.cond];
}

function renderPatients() {
  if (QUIET) return;
  for (const p of Object.values(patients)) {
    $id(`pv-${p.ward.id}`).textContent = vitalText(p);
    const b = $id(`pb-${p.ward.id}`);
    b.textContent = STATE_TEXT[p.state];
    b.style.background = STATE_COLOR[p.state] + "1a";
    b.style.color = STATE_COLOR[p.state];
  }
}

// 手動或自動觸發時，同步更新病人狀態（車子一次只處理一位：其他「預警」取消；已經危急的不取消，由其他醫師處理）
function cancelOtherWarnings(id) {
  for (const p of Object.values(patients)) {
    if (p.ward.id !== id && p.state === "WARNING") p.state = "RECOVERING";
  }
}
function markPatientWarning(id, auto) {
  cancelOtherWarnings(id);
  const p = patients[id];
  if (!p) return;
  p.state = "WARNING"; p.manual = !auto;
}
function markPatientCritical(id) {
  cancelOtherWarnings(id);
  const p = patients[id];
  if (!p) return;
  p.state = "CRITICAL"; p.manual = false; p.noCart = false;
}

// 任務結束：所有急救中的病人生命徵象逐漸回穩
function stabilizePatients(p) {
  if (!p) return;
  if (p.state === "CRITICAL" || p.state === "TREATING") {
    addLog(`💚 ${p.ward.name} ${p.ward.patient.split(" ")[0]}經醫師診治後生命徵象逐漸回穩。`, "success");
    p.state = "RECOVERING";
  } else if (p.state === "WARNING") p.state = "RECOVERING";
}

function resolveWarning(p) {
  if (p.outcome === "critical") {
    triggerCodeBlue(p.ward.id, p.ward.type);
  } else {
    // 病人要等醫師到場才會好轉
    if (!doctorAtBed(p)) { p.timer = 30; return; }
    p.state = "RECOVERING";
    addLog(`💚 ${p.ward.name} ${p.ward.patient.split(" ")[0]}經醫師診察後生命徵象回穩，虛驚一場。`, "success");
    if ((simState === "PRE_WARNING" || simState === "PRE_READY") && activeWard && activeWard.id === p.ward.id) startPatrol();
  }
}

function maybeSpawnEvent() {
  if (!autoPatients) return;
  const busy = Object.values(patients).some(p => p.state !== "STABLE" && p.state !== "RECOVERING");
  if (busy || !(simState === "IDLE" || simState === "PATROL") || battery < 25) return;
  if (--nextEventIn > 0) return;

  const cands = Object.values(patients).filter(p => p.state === "STABLE");
  if (!cands.length) return;
  let r = Math.random() * cands.reduce((s, p) => s + p.risk, 0), pick = cands[0];
  for (const p of cands) { r -= p.risk; if (r <= 0) { pick = p; break; } }

  const roll = Math.random();
  if (roll < 0.25) {              // 突發危急（沒有預警）
    pick.outcome = "critical";
    triggerCodeBlue(pick.ward.id, pick.ward.type);
  } else {                        // 先預警，之後惡化或自行回穩
    pick.outcome = roll < 0.65 ? "critical" : "recover";
    pick.timer = 420 + Math.random() * 300;
    triggerPreWarning(pick.ward.id, true);
  }
  nextEventIn = 1500 + Math.random() * 1500;
}

function updatePatients() {
  for (const p of Object.values(patients)) {
    // 車子沒負責的危急病人：醫師獨自診治，到場約 5 秒後病人回穩
    if ((p.state === "CRITICAL" || p.state === "TREATING") && activeWard !== p.ward) {
      if (doctorAtBed(p)) {
        p.state = "TREATING";
        if (++p.treatFrames > SEC(30)) {   // 醫師床邊處置約 30 秒
          p.treatFrames = 0;
          stabilizePatients(p);
        }
      } else p.treatFrames = 0;
    }
    let tg = p.base, k = 0.02, jit = 0.6;
    if (p.state === "WARNING") { tg = VITAL_TARGET[p.cond].WARNING; k = 0.01; jit = 3; }
    else if (p.state === "CRITICAL" || p.state === "TREATING") {
      tg = VITAL_TARGET[p.cond].CRITICAL; k = 0.03; jit = 6;
      if (doctorAtBed(p)) {   // 醫師到場診治：數值才開始好轉（完全回穩要等處置結束）
        const c = tg; tg = {};
        for (const key in p.base) tg[key] = p.base[key] + (c[key] - p.base[key]) * 0.35;
        k = 0.015; jit = 2;
      }
    }
    else if (p.state === "RECOVERING") k = 0.012;
    p.hr += (tg.hr - p.hr) * k + (Math.random() - 0.5) * jit;
    p.spo2 += (tg.spo2 - p.spo2) * k + (Math.random() - 0.5) * jit * 0.15;
    p.rr += (tg.rr - p.rr) * k + (Math.random() - 0.5) * jit * 0.25;
    p.sbp += (tg.sbp - p.sbp) * k + (Math.random() - 0.5) * jit * 0.8;
    p.spo2 = Math.min(100, Math.max(60, p.spo2));
    p.rr = Math.min(60, Math.max(0, p.rr));
    p.sbp = Math.min(220, Math.max(40, p.sbp));
    if (p.state === "RECOVERING" && Math.abs(p.hr - p.base.hr) < 3 && Math.abs(p.spo2 - p.base.spo2) < 1
        && Math.abs(p.rr - p.base.rr) < 2 && Math.abs(p.sbp - p.base.sbp) < 5) p.state = "STABLE";
    if (p.state === "WARNING" && !p.manual && --p.timer <= 0) resolveWarning(p);
  }
  maybeSpawnEvent();
  if (++patientTick % 6 === 0) renderPatients();
}

// ===== 電量、巡邏、回充 =====
function updateBatteryUI() {
  if (QUIET) return;
  const pct = Math.round(battery);
  $id("batteryText").textContent = pct + "%";
  const fill = $id("batteryFill");
  fill.style.width = battery + "%";
  fill.style.background = battery < 20 ? "#dc2626" : (battery < 50 ? "#d97706" : "#059669");
  const st = { CHARGING: "🔌 充電中…", TO_DOCK: "⚠️ 電量低，正返回充電座", PATROL: "🛡️ 巡邏中（低於 20% 自動回充）" }[simState];
  $id("batteryState").textContent = st || "低於 20% 自動返回充電座，充飽後繼續巡邏";
}

// 從病房或充電座出來，回到走廊的路徑點
function exitRoomPoints() {
  const pts = [];
  const w = WARDS.find(w => Math.abs(cart.x - w.x) < 30 && (w.side === "top" ? cart.y < w.doorY : cart.y > w.doorY));
  if (w) { pts.push({ x: w.x, y: w.doorY }); pts.push({ x: w.x, y: 250 }); }
  else if (cart.y > 315 || cart.y < 185) pts.push({ x: cart.x, y: 250 });
  return pts;
}

// 固定巡邏路線：沿走廊中線在 A、B 兩端來回
const PATROL_A = { x: 230, y: 250 }, PATROL_B = { x: 1050, y: 250 };
function nextPatrolPoint() {
  return Math.abs(cart.x - PATROL_A.x) > Math.abs(cart.x - PATROL_B.x) ? PATROL_A : PATROL_B;
}

// 巡邏時不繞路：前方有人或障礙物就停下等，通過後再走
function patrolStep(target) {
  // 先原地轉向對準巡邏方向，對準之後才判斷前方有沒有人
  const goal = Math.atan2(target.y - cart.y, target.x - cart.x);
  if (Math.abs(angDiff(goal, cart.angle)) > 0.25) {
    cart.angle += Math.max(-0.2, Math.min(0.2, angDiff(goal, cart.angle)));
    return;
  }
  const ux = Math.cos(cart.angle), uy = Math.sin(cart.angle);
  let blocker = null;
  for (const o of obstacles) {
    const rx = o.x - cart.x, ry = o.y - cart.y;
    const proj = rx * ux + ry * uy;
    const perp = Math.abs(-rx * uy + ry * ux);
    if (proj > 0 && proj < 75 && perp < o.r + cart.radius + 4) { blocker = o; break; }
  }
  if (blocker) {
    cart.lidarAlert = true;
    logAvoid(`📡 巡邏中光達偵測前方「${blocker.label}」→ 停下等候通過`);
    // 若是固定不動的障礙物，等太久就掉頭往另一端巡邏
    if (++blockedFrames > SEC(10)) { blockedFrames = 0; cart.waypoints = [target === PATROL_A ? PATROL_B : PATROL_A]; }
    return;
  }
  blockedFrames = 0;
  cart.angle += Math.max(-0.2, Math.min(0.2, angDiff(goal, cart.angle)));
  const rem = Math.abs(angDiff(goal, cart.angle));
  const spd = rem > 0.6 ? 0 : MPS(0.8) * Math.cos(rem);   // 巡邏 0.8 m/s（低於急救時的 1 m/s）
  cart.x += Math.cos(cart.angle) * spd;
  cart.y += Math.sin(cart.angle) * spd;
}

function startPatrol() {
  const done = activeWard;
  simState = "PATROL";
  patrolMode = true;
  activeWard = null;
  setCompartments(null);
  // 病人要有醫師處置過才會好轉：如果是「等醫師逾時」才離開，病人維持危急，醫師到了再處置
  const p0 = done ? patients[done.id] : null;
  const noDoctorYet = p0 && (p0.state === "CRITICAL" || p0.state === "TREATING") && !doctorAtBed(p0);
  if (p0 && !noDoctorYet) stabilizePatients(p0);
  // 還有其他病人正在急救（醫師已先趕到）：車子接著過去支援，不先去巡邏
  const next = Object.values(patients).find(p => p !== p0 && !p.noCart && (p.state === "CRITICAL" || p.state === "TREATING"));
  if (next && !sysHoldCart(next.ward, false)) { triggerCodeBlue(next.ward.id, next.ward.type, true); return; }
  cart.waypoints = exitRoomPoints().concat([nextPatrolPoint()]);
  updateStatusUI("PATROL", "🛡️ 任務完成，走廊巡邏中（光達避障）");
  $id("ecgPatientLabel").textContent = "中央生理監測：全病房心律穩定 (76 BPM)";
  $id("ecgAlertBadge").textContent = "NORMAL";
  $id("ecgAlertBadge").style.color = "#047857";
  addLog("🛡️ 任務結束，艙門重新上鎖，護理車回到走廊巡邏待命。", "info");
}

function goCharge() {
  simState = "TO_DOCK";
  cart.waypoints = exitRoomPoints().concat([{ x: 120, y: 250 }, { x: DOCK.x, y: DOCK.y }]);
  if (battery >= 20) {
    const why = sys.offline ? "網路中斷，依車上地圖" : "急救用品用盡，";
    updateStatusUI("TO_DOCK", `${why}返回護理站`);
    addLog(`${why}返回護理站，暫停派車。`, "warn");
    return;
  }
  updateStatusUI("TO_DOCK", `🔋 電量剩 ${Math.round(battery)}%，自動返回護理站充電`);
  addLog(`🔋 電量剩 ${Math.round(battery)}%（低於 20%），停止巡邏並自行返回充電座。`, "warn");
}

function simulateLowBattery() {
  battery = 19;
  addLog("🔋（模擬）電量被設為 19%。", "warn");
  updateBatteryUI();
}

function updateMission() {
  const docked = Math.hypot(cart.x - DOCK.x, cart.y - DOCK.y) < 12;
  if (simState === "CHARGING" || (simState === "IDLE" && docked)) {
    battery = Math.min(100, battery + 0.2);
    if (simState === "CHARGING" && battery >= 100 && !sysCartDown()) {
      addLog("✅ 充電完成（100%）。", "success");
      if (patrolMode) startPatrol();
      else { simState = "IDLE"; updateStatusUI("IDLE", "系統待命中（護理站充電座）"); }
    }
  } else if (cart.waypoints.length > 0) {
    const rate = { CODE_BLUE: 0.01, PRE_WARNING: 0.007, PATROL: 0.006, TO_DOCK: 0.005 }[simState] || 0.003;
    battery = Math.max(0, battery - rate);
  }
  // 車子還在路上，病人就已經被醫師處置完回穩了 → 不用再去，直接回巡邏
  if (activeWard && patients[activeWard.id] && (simState === "CODE_BLUE" || simState === "ARRIVED" || simState === "PRE_WARNING" || simState === "PRE_READY")) {
    const st = patients[activeWard.id].state;
    if (st === "RECOVERING" || st === "STABLE") startPatrol();
  }
  if (simState === "ARRIVED") {
    // 車子留在床邊等醫師到場，醫師診治約 5 秒後才結束任務（等太久就自動結束，避免卡住）
    if (doctorAtBed({ ward: activeWard }) && --holdFrames <= 0) startPatrol();
    else if (++waitFrames > SEC(90)) startPatrol();   // 醫師遲遲未到：最多等 90 秒
  }
  if (simState === "PATROL" && (battery < 20 || sysCartDown())) goCharge();
  updateBatteryUI();
}

function onReachDestination() {
  if (simState === "PATROL") { cart.waypoints = [nextPatrolPoint()]; return; }
  if (simState === "TO_DOCK") {
    simState = "CHARGING";
    cart.angle = -Math.PI / 2;
    updateStatusUI("CHARGING", "🔌 已回到充電座，充電中…");
    addLog("🔌 已對接充電座，開始充電。", "info");
    return;
  }
  if (simState === "PRE_WARNING") {
    simState = "PRE_READY";
    updateStatusUI("PRE_READY", `⚡ 已搶跑就位於 ${activeWard.name} 床邊！隨時可秒級開始急救`);
    addLog(`✅ 護理車已提前進入 ${activeWard.name} 床邊待命！若惡化為 Code Blue 可省下 80% 路程時間。`, "success");
  } else if (simState === "CODE_BLUE") {
    simState = "ARRIVED";
    holdFrames = SEC(30); // 醫師到場後約 30 秒的處置時間，再去巡邏
    waitFrames = 0;
    if (patients[activeWard.id]) patients[activeWard.id].state = "TREATING";
    const finalTime = cbFrames * secPerFrame();
    const traditionalTime = baselineSeconds(activeWard);
    const saved = (traditionalTime - finalTime).toFixed(1);
    const pct = Math.round((saved / traditionalTime) * 100);

    if (!QUIET) {
      $id("elapsedTime").textContent = `${finalTime.toFixed(1)} 秒`;
      $id("modeSubText").textContent =
        `傳統模式估算 ${traditionalTime.toFixed(1)} 秒（路徑 ${corridorPathM(activeWard).toFixed(0)} m）`;
      $id("savedTime").textContent = `省下 ${saved} 秒`;
      $id("efficiencyText").textContent = prePositionedBonus
        ? `含「生理預警搶跑」加成，設備到床時間縮短 ${pct}%`
        : `設備到床時間比傳統模式縮短 ${pct}%（單次示範）`;
    }

    const unlockTarget = emergencyType === "ANAPHYLAXIS" ? "DRUG" : "AED";
    const unlockName = unlockTarget === "DRUG" ? "B 艙（腎上腺素與插管組）" : "A 艙（AED 電擊去顫器）";
    setCompartments(unlockTarget);
    sysUseStock(emergencyType);

    updateStatusUI("ARRIVED", `✅ 已抵達 ${activeWard.name}！${unlockName} 已自動彈開`);
    addLog(`🔓 抵達 ${activeWard.name} 病床旁！伺服馬達自動解鎖彈開「${unlockName}」並亮綠燈引導取用！`, "success");
  }
}

// ================= 地圖繪製 =================
// 紅色與黃色只用在警報；車子、路線、清道用品牌藍
const MAP_W = 1140, MAP_H = 500, FONT = '"Noto Sans TC","Microsoft JhengHei","PingFang TC",sans-serif';
const INK = "#14213d", BLUE = "#2446d8", SKY = "#4cc3ff", RED = "#d62839", AMBER = "#c77700";
let mapScale = 0, baseLayer = null;

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function box(g, x, y, w, h, r, fill, line) { rr(g, x, y, w, h, r); if (fill) { g.fillStyle = fill; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = 1; g.stroke(); } }
// 下排房間是上排的鏡像：在鏡像座標裡畫家具，文字另外畫
function flipped(g, side, fn) { g.save(); if (side === "bottom") { g.translate(0, MAP_H); g.scale(1, -1); } fn(); g.restore(); }

// 不會動的部分只畫一次：樓板、牆、門、家具
function paintBase(g) {
  g.clearRect(0, 0, MAP_W, MAP_H);
  g.save(); g.shadowColor = "rgba(20,33,61,.18)"; g.shadowBlur = 22; g.shadowOffsetY = 8;
  box(g, 50, 35, 1082, 430, 14, "#cbd5ea"); g.restore();
  // 走廊：地磚、扶手、車道
  const fl = g.createLinearGradient(0, 185, 0, 315);
  fl.addColorStop(0, "#e4eaf7"); fl.addColorStop(.5, "#f6f8fd"); fl.addColorStop(1, "#e4eaf7");
  g.fillStyle = fl; g.fillRect(60, 185, CORR_END - 60, 130);
  g.strokeStyle = "rgba(120,140,185,.13)"; g.lineWidth = 1;
  for (let x = 100; x < CORR_END; x += 40) { g.beginPath(); g.moveTo(x, 188); g.lineTo(x, 312); g.stroke(); }
  for (const y of [217, 283]) { g.beginPath(); g.moveTo(60, y); g.lineTo(CORR_END, y); g.stroke(); }
  g.fillStyle = "rgba(36,70,216,.06)"; g.fillRect(200, 232, CORR_END - 206, 36);
  g.setLineDash([14, 12]); g.strokeStyle = "rgba(36,70,216,.28)"; g.lineWidth = 2;
  g.beginPath(); g.moveTo(205, 250); g.lineTo(CORR_END - 14, 250); g.stroke(); g.setLineDash([]);

  const room = (x, w, side, floor) => flipped(g, side, () => {
    box(g, x, 45, w, 140, 5, floor);
    const s = g.createLinearGradient(0, 45, 0, 70); s.addColorStop(0, "rgba(20,33,61,.07)"); s.addColorStop(1, "rgba(20,33,61,0)");
    g.fillStyle = s; g.fillRect(x, 45, w, 25);
    // 外牆的窗
    box(g, x + w / 2 - 30, 37, 60, 5, 2, "#a9dcfa");
  });
  const door = (x, side) => flipped(g, side, () => {
    g.fillStyle = "#e4eaf7"; g.fillRect(x - 24, 180, 48, 9);
    g.fillStyle = "rgba(36,70,216,.07)"; g.beginPath(); g.moveTo(x - 24, 181); g.arc(x - 24, 181, 34, -Math.PI / 2, 0); g.fill();
    g.strokeStyle = "#7f90b8"; g.lineWidth = 3; g.lineCap = "round"; g.beginPath(); g.moveTo(x - 24, 181); g.lineTo(x - 24, 148); g.stroke();
  });
  const wall = (x, w, side) => flipped(g, side, () => { g.fillStyle = "#b4c1dd"; g.fillRect(x, 181, w, 5); });

  for (const w of WARDS) {
    room(w.x - 75, 150, w.side, "#ffffff"); wall(w.x - 75, 150, w.side); door(w.x, w.side);
    flipped(g, w.side, () => {
      const y = 115;
      // 床頭櫃、櫃子、椅子
      box(g, w.x + 60, y - 14, 11, 26, 3, "#dfe6f4", "#b4c1dd");
      box(g, w.x + 54, y + 38, 14, 14, 5, "#dfe6f4", "#b4c1dd");
      // 病床：床架、床墊、枕頭
      g.save(); g.shadowColor = "rgba(20,33,61,.2)"; g.shadowBlur = 6; g.shadowOffsetY = 2;
      box(g, w.x - 32, y - 18, 64, 34, 6, "#8797bd"); g.restore();
      box(g, w.x - 29, y - 15, 58, 28, 4, "#fbfcff");
      box(g, w.x - 27, y - 11, 15, 20, 5, "#e3e9f6", "#cbd5ea");
      // 生理監視器底座
      box(g, w.x - 58, y - 17, 20, 15, 3, INK);
    });
  }
  // 醫師值班室
  room(CLINIC.boxX, CLINIC.w, "top", "#f7f8ff"); wall(CLINIC.boxX, CLINIC.w, "top"); door(CLINIC.x, "top");
  box(g, 72, 84, 58, 20, 4, "#dfe6f4", "#b4c1dd"); box(g, 90, 86, 20, 9, 2, INK); box(g, 94, 107, 13, 11, 5, "#b9c5e2");
  box(g, 148, 78, 24, 52, 5, "#8797bd"); box(g, 150, 80, 20, 48, 4, "#fbfcff"); box(g, 152, 83, 16, 10, 4, "#dbe3f4");
  // 護理站：櫃台與充電座
  box(g, 60, 315, 140, 140, 5, "#eef3ff");
  g.fillStyle = "#b4c1dd"; g.fillRect(60, 314, 30, 5); g.fillRect(150, 314, 50, 5);
  g.strokeStyle = "#8797bd"; g.lineWidth = 11; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath(); g.moveTo(76, 338); g.lineTo(76, 424); g.lineTo(90, 424); g.stroke();
  g.strokeStyle = "#dfe6f4"; g.lineWidth = 7; g.stroke();
  box(g, 71, 352, 9, 16, 2, INK); box(g, 71, 384, 9, 16, 2, INK);
  box(g, 100, 372, 40, 36, 8, "#ffffff", "#9db0dd");
  g.fillStyle = BLUE; g.beginPath(); g.moveTo(121, 412); g.lineTo(115, 422); g.lineTo(119, 422); g.lineTo(117, 430); g.lineTo(125, 419); g.lineTo(121, 419); g.closePath(); g.fill();
  // 右上角休息區與盆栽
  room(1030, 64, "top", "#f7f8ff"); g.fillStyle = "#f6f8fd"; g.fillRect(1032, 178, 60, 8);
  box(g, 1040, 70, 44, 16, 5, "#b9c5e2"); box(g, 1051, 100, 22, 14, 4, "#dfe6f4", "#b4c1dd");
  const plant = (x, y) => { box(g, x - 7, y - 7, 14, 14, 4, "#c9b8a6"); g.fillStyle = "#4f9d7a"; for (let i = 0; i < 6; i++) { g.save(); g.translate(x, y); g.rotate(i * Math.PI / 3); g.beginPath(); g.ellipse(6, 0, 7, 3, 0, 0, 7); g.fill(); g.restore(); } };
  plant(1062, 150); plant(182, 440);
  // 電梯
  box(g, CORR_END, 200, 30, 100, 4, "#8797bd");
  for (const y of [206, 253]) { box(g, CORR_END + 5, y, 20, 41, 2, "#dfe6f4"); g.fillStyle = "#8797bd"; g.fillRect(CORR_END + 5, y + 20, 20, 1.5); }
  // 名稱
  g.fillStyle = INK; g.font = `700 14px ${FONT}`; g.textBaseline = "middle"; g.textAlign = "left";
  g.fillText("醫師值班室", 70, 62); g.fillText("護理站", 144, 336 + 4);
  g.fillStyle = "#53627f"; g.font = `500 12px ${FONT}`; g.fillText("電梯", CORR_END + 3, 190); g.fillText("充電座", 144, 390); g.fillText("休息區", 1044, 58);
  for (const w of WARDS) {
    const y = w.side === "top" ? 60 : 442, m = w.patient.match(/^(\S+) \((.*)\)$/);
    g.fillStyle = INK; g.font = `800 16px ${FONT}`; g.fillText(w.id, w.x - 67, y);
    g.fillStyle = "#53627f"; g.font = `500 12px ${FONT}`; g.fillText(`${m[1]}・${m[2]}`, w.x - 34, y + 1);
  }
  g.textBaseline = "alphabetic";
}

// 人物：俯視的頭、肩膀、手腳，走路時手腳會擺動，並面向前進方向
const looks = {};
const SKIN = ["#f2c9a5", "#e8b88f", "#f6d6b8"], HAIR = ["#2b2a33", "#4a3428", "#5d5a66", "#1f2430"], CLOTH = ["#7c8db5", "#8c7bb0", "#5f9aa0", "#6d7f93"];
function drawFigure(x, y, key, kind, still) {
  const L = looks[key] || (looks[key] = { x, y, a: 0, ph: 0 });
  const dx = x - L.x, dy = y - L.y, d = Math.hypot(dx, dy);
  if (d > 0.05 && d < 30 && !still) {
    const t = Math.atan2(dy, dx); L.a += Math.atan2(Math.sin(t - L.a), Math.cos(t - L.a)) * 0.18; L.ph += d * 0.22; L.mv = 1;
  } else L.mv = Math.max(0, (L.mv || 0) - 0.08);
  L.x = x; L.y = y;
  let h = 0; for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) % 997;
  const s = Math.sin(L.ph) * L.mv, wear = kind === "doctor" ? "#ffffff" : kind === "nurse" ? "#69b7ea" : CLOTH[h % 4];
  const g = ctx;
  g.save(); g.translate(x, y);
  g.fillStyle = "rgba(20,33,61,.18)"; g.beginPath(); g.ellipse(1.5, 3, 11, 9.5, 0, 0, 7); g.fill();
  g.rotate(still ? Math.PI : L.a);
  g.fillStyle = "#3a4661";
  g.beginPath(); g.ellipse(s * 7, -4, 4.4, 2.6, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(-s * 7, 4, 4.4, 2.6, 0, 0, 7); g.fill();
  g.strokeStyle = kind === "doctor" ? "#7787b0" : "rgba(20,33,61,.35)"; g.lineWidth = 1; g.fillStyle = wear;
  for (const k of [-1, 1]) {
    g.beginPath(); g.ellipse(-k * s * 5 + 1, k * 9.5, 4.6, 2.9, 0, 0, 7); g.fill(); g.stroke();
    g.save(); g.fillStyle = SKIN[h % 3]; g.beginPath(); g.arc(-k * s * 5 + 5, k * 9.5, 2, 0, 7); g.fill(); g.restore();
  }
  g.beginPath(); g.ellipse(0, 0, 6, 10.5, 0, 0, 7); g.fill(); g.stroke();
  if (kind === "doctor") { g.strokeStyle = BLUE; g.lineWidth = 1.6; g.beginPath(); g.arc(1, 0, 5.5, -1.1, 1.1); g.stroke(); }
  g.fillStyle = SKIN[h % 3]; g.beginPath(); g.arc(1, 0, 5.8, 0, 7); g.fill();
  g.fillStyle = HAIR[h % 4]; g.beginPath(); g.arc(0, 0, 5.9, 0.9, Math.PI * 2 - 0.9); g.fill();
  if (kind === "nurse") { g.fillStyle = "#fff"; g.beginPath(); g.roundRect(-3.5, -3.6, 4.4, 7.2, 1.5); g.fill(); }
  g.restore();
}

// 標籤：白底小牌；和已經放好的標籤重疊時，換到其他位置
let tags = [];
function drawTag(text, x, y, color, off = 22, bound) {
  ctx.font = `600 12px ${FONT}`;
  const w = ctx.measureText(text).width + 12, h = 18, lo = bound ? bound[0] : 4, hi = bound ? bound[1] : MAP_W - 4;
  const bx = Math.max(lo, Math.min(hi - w, x - w / 2));
  let by = y - off - h / 2;
  for (const o of [-off, off, -off - 20, off + 20]) {
    by = y + o - h / 2;
    if (!tags.some(t => bx < t[0] + t[2] + 2 && bx + w + 2 > t[0] && by < t[1] + t[3] + 1 && by + h + 1 > t[1])) break;
  }
  tags.push([bx, by, w, h]);
  box(ctx, bx, by, w, h, 9, "rgba(255,255,255,.94)", "rgba(20,33,61,.16)");
  ctx.fillStyle = color || INK; ctx.textBaseline = "middle"; ctx.fillText(text, bx + 6, by + h / 2 + .5); ctx.textBaseline = "alphabetic";
}

function drawWardLive(w, now) {
  const p = patients[w.id]; if (!p) return;
  const top = w.side === "top", bx = w.x - 75, by = top ? 45 : 315, red = p.state === "CRITICAL" || p.state === "TREATING", yel = p.state === "WARNING";
  const col = red ? RED : yel ? AMBER : "#1f7a5a", g = ctx, my = top ? w.y - 17 : w.y + 2;
  if (red || yel) {
    const a = .5 + .5 * Math.sin(now / (red ? 170 : 320));
    g.save(); rr(g, bx + 2, by + 2, 146, 136, 5); g.clip();
    g.fillStyle = red ? `rgba(214,40,57,${.07 + .09 * a})` : `rgba(240,165,0,${.09 + .09 * a})`; g.fillRect(bx, by, 150, 140);
    for (let i = 0; i < 2; i++) { const r = ((now / (red ? 900 : 1500) + i / 2) % 1); g.strokeStyle = col; g.globalAlpha = (1 - r) * .5; g.lineWidth = 2; g.beginPath(); g.ellipse(w.x, w.y, 34 + r * 42, 20 + r * 42, 0, 0, 7); g.stroke(); }
    g.restore();
    g.save(); g.shadowColor = col; g.shadowBlur = 10 + 8 * a; g.strokeStyle = col; g.lineWidth = 2.5; rr(g, bx + 1, by + 1, 148, 138, 6); g.stroke(); g.restore();
  }
  // 病人：頭與會隨呼吸起伏的被子
  const br = Math.sin(now / (red ? 260 : 900) + w.id) * .8;
  g.fillStyle = SKIN[w.id % 3]; g.beginPath(); g.arc(w.x - 18, w.y - (top ? 1 : -1), 6, 0, 7); g.fill();
  g.fillStyle = HAIR[w.id % 4]; g.beginPath(); g.arc(w.x - 19.5, w.y - (top ? 1 : -1), 6, 1, Math.PI * 2 - 1); g.fill();
  box(g, w.x - 11, w.y - (top ? 14 : 12) - br / 2, 38, 26 + br, 5, red ? "#f0a4ab" : yel ? "#f3cf8a" : "#a9c1f2");
  box(g, w.x - 11, w.y - (top ? 14 : 12) - br / 2, 7, 26 + br, 3, "rgba(255,255,255,.75)");
  // 監視器波形
  const arrest = red && w.type === "CARDIAC" && !doctorAtBed(p);
  g.strokeStyle = red ? "#ff7b88" : yel ? "#ffcf5c" : "#7ff0c0"; g.lineWidth = 1.2; g.beginPath();
  for (let i = 0; i <= 16; i++) {
    const t = (now / 55 + i + w.id * 3) % 16;
    const v = arrest ? Math.sin((now / 60 + i) * 1.4) * 3.6 : t > 7 && t < 8 ? -5 : t >= 8 && t < 9 ? 3 : 0;
    g[i ? "lineTo" : "moveTo"](w.x - 56 + i, my + 7.5 + v);
  }
  g.stroke();
  // 數值
  const [vals, score] = vitalText(p).split("｜"), vy = top ? 79 : 424;
  g.textBaseline = "middle"; g.font = `700 11.5px ${FONT}`; g.fillStyle = col; g.fillText(vals.replace(/%/g, ""), w.x - 67, vy);
  g.textAlign = "right"; g.fillStyle = red || yel ? col : "#53627f"; g.fillText(score, w.x + 68, vy); g.textAlign = "left"; g.textBaseline = "alphabetic";
  // 房內的人
  obstacles.filter(o => o.type === "person" && o.inside && o.errand && o.errand.ward === w).slice(0, 2).forEach((o, i) => {
    const fx = w.x - 52 + i * 26, fy = top ? 140 : 360;
    drawFigure(fx, fy, "in" + w.id + i + o.label, o.label.includes("護理") ? "nurse" : "visitor", true);
    if (!i) drawTag(`${o.label} ${o.errand.text}`, fx + 20, fy, INK, top ? 24 : -24, [bx + 3, bx + 147]);
  });
  if (red && doctorAtBed(p) && !(activeWard === w && (simState === "ARRIVED" || simState === "PRE_READY"))) drawTag("CPR 中，等 AED", w.x, w.y, RED, top ? 30 : -30, [bx + 3, bx + 147]);
}

function drawRoute(now) {
  if (!cart.waypoints.length || !activeWard) return;
  const g = ctx, urgent = simState === "CODE_BLUE";
  const path = () => { g.beginPath(); g.moveTo(cart.x, cart.y); for (const p of cart.waypoints) g.lineTo(p.x, p.y); };
  g.save(); g.lineJoin = "round"; g.lineCap = "round";
  if (cart.clearanceActive) {   // 走廊兩側的清道燈帶
    g.strokeStyle = SKY; g.lineWidth = 5; g.setLineDash([22, 16]); g.lineDashOffset = -now / 14 * Math.sign(activeWard.x - cart.x || 1); g.globalAlpha = .75;
    for (const y of [191, 309]) { g.beginPath(); g.moveTo(Math.min(cart.x, activeWard.x), y); g.lineTo(Math.max(cart.x, activeWard.x), y); g.stroke(); }
    g.setLineDash([]); g.globalAlpha = 1;
  }
  path(); g.strokeStyle = urgent ? "rgba(36,70,216,.2)" : "rgba(36,70,216,.12)"; g.lineWidth = 20; g.stroke();
  path(); g.strokeStyle = BLUE; g.lineWidth = 3.5; g.setLineDash([10, 10]); g.lineDashOffset = -now / 22; g.stroke(); g.setLineDash([]);
  const e = cart.waypoints[cart.waypoints.length - 1], r = 9 + 3 * Math.sin(now / 200);
  g.lineWidth = 2.5; g.beginPath(); g.arc(e.x, e.y, r, 0, 7); g.stroke();
  g.restore();
}

// 光達：360 度掃描，遇到人或牆就停住（門口可以看進房間）
function lidarFree(x, y) {
  if (y > 188 && y < 312) return x > 62 && x < CORR_END;
  const top = y <= 188, inWall = top ? y > 180 : y < 320;
  if (y < 45 || y > 455) return false;
  for (const w of WARDS) if ((w.side === "top") === top && Math.abs(x - w.x) < (inWall ? 24 : 75)) return true;
  return top ? Math.abs(x - CLINIC.x) < (inWall ? 24 : 58) : inWall ? x > 90 && x < 150 : x > 62 && x < 198;
}
function drawLidar(now) {
  const g = ctx, n = 120, R = 110, hits = [];
  const near = obstacles.filter(o => !o.inside && Math.hypot(o.x - cart.x, o.y - cart.y) < R + 14);
  const gr = g.createRadialGradient(cart.x, cart.y, 8, cart.x, cart.y, R);
  gr.addColorStop(0, "rgba(76,195,255,.38)"); gr.addColorStop(1, "rgba(76,195,255,.05)");
  const rim = new Path2D();
  for (let i = 0; i < n; i++) {
    const a = Math.PI * 2 * i / n, c = Math.cos(a), s = Math.sin(a);
    let d = 14, hit = false;
    while (d < R && lidarFree(cart.x + c * d, cart.y + s * d)) d += 4;
    for (const o of near) {
      const x = o.x - cart.x, y = o.y - cart.y, t = x * c + y * s;
      if (t > 0 && t - o.r < d && Math.abs(y * c - x * s) < o.r) { d = Math.max(12, t - o.r + 3); hit = true; }
    }
    rim[i ? "lineTo" : "moveTo"](cart.x + c * d, cart.y + s * d);
    if (hit) hits.push([cart.x + c * d, cart.y + s * d]);
  }
  rim.closePath(); g.fillStyle = gr; g.fill(rim); g.strokeStyle = "rgba(36,120,216,.35)"; g.lineWidth = 1; g.stroke(rim);
  // 旋轉的掃描線與拖尾
  g.save(); g.clip(rim);
  const sweep = now / 420 % (Math.PI * 2);
  for (let k = 0; k < 14; k++) {
    g.globalAlpha = .3 * (1 - k / 14); g.fillStyle = SKY; g.beginPath(); g.moveTo(cart.x, cart.y);
    g.arc(cart.x, cart.y, R, sweep - (k + 1) * .07, sweep - k * .07); g.fill();
  }
  g.restore();
  g.fillStyle = BLUE; for (const [x, y] of hits) { g.beginPath(); g.arc(x, y, 1.9, 0, 7); g.fill(); }
}
function drawCart(now) {
  const g = ctx, urgent = simState === "CODE_BLUE", open = simState === "ARRIVED", blink = Math.floor(now / 160) % 2;
  if (cart.clearanceActive && cart.waypoints.length) for (let i = 0; i < 2; i++) {
    const r = (now / 900 + i / 2) % 1; g.strokeStyle = BLUE; g.globalAlpha = (1 - r) * .55; g.lineWidth = 2.5; g.beginPath(); g.arc(cart.x, cart.y, 20 + r * 34, 0, 7); g.stroke(); g.globalAlpha = 1;
  }
  g.save(); g.translate(cart.x, cart.y);
  if (urgent) { const l = g.createRadialGradient(0, 0, 6, 0, 0, 46); l.addColorStop(0, blink ? "rgba(214,40,57,.5)" : "rgba(36,70,216,.5)"); l.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = l; g.beginPath(); g.arc(0, 0, 46, 0, 7); g.fill(); }
  g.rotate(cart.angle);
  g.fillStyle = "rgba(20,33,61,.25)"; rr(g, -17, -9, 36, 24, 6); g.fill();
  g.fillStyle = "#2a3350"; for (const [x, y] of [[-11, -13], [9, -13], [-11, 9], [9, 9]]) { rr(g, x - 3.5, y, 7, 4, 1.5); g.fill(); }      // 輪子
  g.strokeStyle = "#8797bd"; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-16, -7); g.lineTo(-20, -7); g.lineTo(-20, 7); g.lineTo(-16, 7); g.stroke();   // 把手
  box(g, -17, -11, 34, 22, 5, BLUE); box(g, -14, -8.5, 23, 17, 3, "#ffffff");
  g.fillStyle = BLUE; g.fillRect(-7.5, -1.6, 10, 3.2); g.fillRect(-4.1, -5, 3.2, 10);        // 十字
  if (open) { g.fillStyle = "#39c98d"; rr(g, -14, -17, 23, 7, 2); g.fill(); g.strokeStyle = "#1f7a5a"; g.lineWidth = 1; g.stroke(); }                    // 彈開的急救艙
  g.fillStyle = INK; g.beginPath(); g.arc(12.5, 0, 3.6, 0, 7); g.fill(); g.fillStyle = SKY; g.beginPath(); g.arc(12.5 + Math.cos(now / 90) * 2, Math.sin(now / 90) * 2, 1.4, 0, 7); g.fill();   // 光達
  if (urgent) { g.fillStyle = blink ? RED : "#fff"; g.fillRect(-12, -10.6, 6, 2.6); g.fillStyle = blink ? "#fff" : RED; g.fillRect(-12, 8, 6, 2.6); }
  g.restore();
  if (cart.sayFrames > 0 && cart.sayText) {
    g.font = `700 14px ${FONT}`;
    const w = g.measureText(cart.sayText).width + 24, x = Math.max(6, Math.min(MAP_W - w - 6, cart.x - w / 2)), up = cart.y > 260, y = up ? cart.y - 62 : cart.y + 34;
    const c = cart.clearanceActive ? RED : BLUE;
    g.save(); g.shadowColor = "rgba(20,33,61,.3)"; g.shadowBlur = 10; g.shadowOffsetY = 3; box(g, x, y, w, 28, 14, c); g.restore();
    g.fillStyle = c; g.beginPath(); g.moveTo(cart.x - 6, up ? y + 27 : y + 1); g.lineTo(cart.x + 6, up ? y + 27 : y + 1); g.lineTo(cart.x, up ? y + 36 : y - 8); g.fill();
    g.fillStyle = "#fff"; g.textBaseline = "middle"; g.fillText(cart.sayText, x + 12, y + 14.5); g.textBaseline = "alphabetic";
    tags.push([x, y, w, 28]);
  }
}

function drawHospital() {
  if (!canvas.clientWidth) return;                 // 地圖沒有顯示在畫面上
  const sc = Math.min(3, Math.max(1, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1) / MAP_W * 4) / 4));
  if (sc !== mapScale) {                           // 依螢幕解析度重畫，放大後仍然清晰
    mapScale = sc; canvas.width = MAP_W * sc; canvas.height = MAP_H * sc;
    baseLayer = document.createElement("canvas"); baseLayer.width = canvas.width; baseLayer.height = canvas.height;
    const g = baseLayer.getContext("2d"); g.scale(sc, sc); paintBase(g);
  }
  const now = performance.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(baseLayer, 0, 0);
  ctx.setTransform(mapScale, 0, 0, mapScale, 0, 0);
  tags = [];
  if (simState === "CHARGING" || simState === "IDLE") { ctx.strokeStyle = BLUE; ctx.globalAlpha = .35 + .3 * Math.sin(now / 400); ctx.lineWidth = 2; rr(ctx, 96, 368, 48, 44, 10); ctx.stroke(); ctx.globalAlpha = 1; }
  drawRoute(now);
  for (const w of WARDS) drawWardLive(w, now);
  drawLidar(now);
  obstacles.forEach((o, i) => { if (!o.inside) drawFigure(o.x, o.y, i + o.label, o.type === "doctor" ? "doctor" : o.label.includes("護理") ? "nurse" : "visitor"); });
  drawCart(now);
  for (const o of obstacles) {
    if (o.inside) continue;
    if (o.type === "doctor") { if (o.state !== "clinic") drawTag(o.label + { going: " 趕往病房", atBed: " 急救中", returning: " 返回" }[o.state], o.x, o.y, BLUE); }
    else if (o.state === "yield") drawTag(o.label + " 讓道", o.x, o.y, BLUE);
    else drawTag(o.label + (o.errand && !o.passerby ? " " + (o.errand.phase === "go" && !/^[回到搭]/.test(o.errand.text) ? "去" : "") + o.errand.text : ""), o.x, o.y);
  }
}

// Animated ECG Waveform on Right Panel
let ecgPhase = 0;
function drawECG() {
  const w = ecgCanvas.width;
  const h = ecgCanvas.height;
  ecgCtx.clearRect(0, 0, w, h);

  const isAbnormal = ["PRE_WARNING", "PRE_READY", "CODE_BLUE", "ARRIVED"].includes(simState);
  const ap = activeWard && patients[activeWard.id];
  const noEcg = isAbnormal && ap && ap.dev !== "ECG" && ap.dev !== "PATCH";   // 這位病人沒接心電圖：畫脈波／呼吸波形
  ecgCtx.strokeStyle = isAbnormal ? "#dc2626" : "#059669";
  ecgCtx.lineWidth = 2;
  ecgCtx.beginPath();

  for (let x = 0; x < w; x++) {
    const t = (x + ecgPhase) * 0.08;
    let y = h / 2;
    if (noEcg) {
      y += Math.sin(t * 0.9) * 14 + Math.sin(t * 2.2) * 3;
    } else if (isAbnormal) {
      // Chaotic VT/VF arrhythmia waveform
      y += Math.sin(t * 2.7) * 16 + Math.cos(t * 5.1) * 7;
    } else {
      // Normal Sinus Rhythm with QRS spike
      const beat = (x + ecgPhase) % 90;
      if (beat === 40) y -= 5;
      else if (beat === 44) y += 6;
      else if (beat === 46) y -= 20;
      else if (beat === 49) y += 10;
      else if (beat > 58 && beat < 68) y -= 4;
    }
    if (x === 0) ecgCtx.moveTo(x, y);
    else ecgCtx.lineTo(x, y);
  }
  ecgCtx.stroke();
  ecgPhase += isAbnormal ? 4 : 2;
}

// 播放速度：1 ＝ 實際時間。用累加器決定每個畫面幀要跑幾步模擬（可小於 1）。
let playRate = 3, playAcc = 0;
function setPlaySpeed(x) { playRate = parseFloat(x) || 3; playAcc = 0; }

// 畫面補間：記下「上一步」與「這一步」的位置，畫面幀落在兩步之間時按比例畫在中間，
// 這樣即使每秒只跑 9～30 步模擬，移動看起來也是連續平順的（只影響畫面，不影響模擬結果）
let prevPos = new Map();
function snapshotPositions() {
  const m = new Map();
  m.set(cart, [cart.x, cart.y, cart.angle]);
  for (const o of obstacles) if (!o.inside) m.set(o, [o.x, o.y]);
  return m;
}
function drawInterpolated(alpha) {
  const saved = [];
  for (const [o, p] of prevPos) {
    if (o !== cart && (o.inside || !obstacles.includes(o))) continue;
    const jump = Math.hypot(o.x - p[0], o.y - p[1]);
    if (jump > 40) continue;                          // 瞬移（進出房間、重置）不補間
    saved.push([o, o.x, o.y, o.angle]);
    o.x = p[0] + (o.x - p[0]) * alpha;
    o.y = p[1] + (o.y - p[1]) * alpha;
    if (o === cart) {
      let da = cart.angle - p[2];
      da = Math.atan2(Math.sin(da), Math.cos(da));
      cart.angle = p[2] + da * alpha;
    }
  }
  drawHospital();
  for (const [o, x, y, a] of saved) { o.x = x; o.y = y; if (o === cart) o.angle = a; }
}

// ================= 醫院系統：讀寫同一份模擬狀態 =================
let sysForce = false;          // 護理師手動派車時略過「停用自動派車」
const ROLE_NAME = { nurse: "護理站", bedside: "床邊急救", pharm: "藥局", it: "醫工資訊" };
const STOCK_DEF = [            // 示範品項：max 滿載量、low 補貨門檻、use 每次急救消耗
  { k: "pad", n: "AED 貼片", box: "A 艙", max: 4, low: 2, use: { CARDIAC: 1 } },
  { k: "epi", n: "腎上腺素", box: "B 艙", max: 6, low: 2, use: { CARDIAC: 1, ANAPHYLAXIS: 1 } },
  { k: "tube", n: "插管組", box: "B 艙", max: 4, low: 1, use: { ANAPHYLAXIS: 1 } },
  { k: "iv", n: "靜脈留置針組", box: "C 艙", max: 8, low: 3, use: { CARDIAC: 1, ANAPHYLAXIS: 1 } }
];
const sys = { role: "nurse", page: "home", auto: true, autoFill: true, offline: false, open: {}, done: [], stock: {}, clock: 0, sel: null, bed: null,
              arm: null, ask: null, refillAt: null, audit: [], tick: 0, last: 0 };
try { sys.audit = JSON.parse(localStorage.getItem("cartAudit") || "[]"); } catch (e) { sys.audit = []; }

const sysEmpty = () => STOCK_DEF.some(s => sys.stock[s.k] <= 0);
const sysCartDown = () => (sys.offline || sysEmpty());
// 這次警報是否不能派車。車子已經在前往（或已在）同一床時不受影響
function sysHoldCart(ward, byHand) {
  if (activeWard === ward) return false;
  return sysCartDown() || (!sys.auto && !byHand);
}
function sysReset() {
  sys.auto = true; sys.offline = false; sys.open = {}; sys.done = []; sys.clock = 0; sys.sel = null; sys.ask = null; sys.refillAt = null;
  for (const s of STOCK_DEF) sys.stock[s.k] = s.max;
}
function sysLog(who, what, bed = "") {
  sys.audit.unshift({ t: new Date().toLocaleString("zh-TW", { hour12: false }), who, bed, what });
  sys.audit.length = Math.min(sys.audit.length, 200);
  try { localStorage.setItem("cartAudit", JSON.stringify(sys.audit)); } catch (e) { /* 無法儲存時只留在記憶體 */ }
}
function sysUseStock(type) {
  for (const s of STOCK_DEF) sys.stock[s.k] = Math.max(0, sys.stock[s.k] - (s.use[type] || 0));
  if (sysEmpty()) sysLog("系統", "急救用品用盡，車輛鎖定為待補給");
}
function sysRefill(who) {
  for (const s of STOCK_DEF) sys.stock[s.k] = s.max;
  sys.refillAt = null;
  sysLog(who, "完成補貨，車輛恢復可派遣");
}

// 每步模擬比對病人狀態：建立、升級、結束警報
function sysSync() {
  if (QUIET) return;
  sys.clock += SIM_DT;
  for (const p of Object.values(patients)) {
    const id = p.ward.id, lv = p.state === "WARNING" ? "Y" : (p.state === "CRITICAL" || p.state === "TREATING") ? "R" : null;
    let a = sys.open[id];
    if (lv && !a) {
      p.noCart = false;
      a = sys.open[id] = { id, level: lv, t0: sys.clock, at: new Date().toLocaleTimeString("zh-TW", { hour12: false }), what: detectText(p, lv === "R"), ack: false, doc: null, cart: null, steps: [], why: null };
      sysLog("系統", `${lv === "R" ? "紅色" : "黃色"}警報：${a.what}`, id);
    } else if (lv === "R" && a.level === "Y") {
      a.level = "R"; a.ack = false; a.t0 = sys.clock; a.what = detectText(p, true); a.why = null;
      a.doc = a.cart = null;
      sysLog("系統", `升級為紅色警報：${a.what}`, id);
    } else if (!lv && a) {
      a.why = a.why || "病人回穩"; a.len = sys.clock - a.t0;
      sys.done.unshift(a); delete sys.open[id];
      if (sys.ask === id) sys.ask = null;
      sysLog("系統", `警報結束：${a.why}`, id);
      continue;
    }
    if (!a) continue;
    if (a.doc === null && doctors().some(d => d.state === "atBed" && d.ward === p.ward)) a.doc = sys.clock - a.t0;
    if (a.cart === null && activeWard === p.ward && (simState === "ARRIVED" || simState === "PRE_READY")) {
      a.cart = sys.clock - a.t0;
      sysLog("系統", `護理車到床，用時 ${a.cart.toFixed(0)} 秒`, id);
    }
  }
  // 展示用：車子回到護理站後，由模擬的藥局人員補貨
  if (sysEmpty() && simState === "CHARGING" && sys.autoFill) {
    if (sys.refillAt === null) sys.refillAt = sys.clock + 60;
    else if (sys.clock >= sys.refillAt) sysRefill("模擬藥局人員");
  }
}

// 窄螢幕上地圖只看得到一部分：自動捲到急救車的位置；使用者自己滑動後暫停 8 秒
let mapTouch = -1e9;
for (const ev of ["pointerdown", "touchmove", "wheel"]) canvas.parentElement.addEventListener(ev, () => { mapTouch = performance.now(); }, { passive: true });
function followCart() {
  const box = canvas.parentElement, over = box.scrollWidth - box.clientWidth;
  if (over < 4 || performance.now() - mapTouch < 8000) return;
  const x = cart.x / MAP_W * box.scrollWidth - box.clientWidth / 2;
  box.scrollLeft += (Math.max(0, Math.min(over, x)) - box.scrollLeft) * 0.4;
}

function sysEta() {
  let d = 0, x = cart.x, y = cart.y;
  for (const w of cart.waypoints) { d += Math.hypot(w.x - x, w.y - y); x = w.x; y = w.y; }
  return Math.ceil(d / MODEL.PX_PER_M / MODEL.V_CART);
}
function sysCartFor(ward) {
  if (activeWard === ward) return (simState === "ARRIVED" || simState === "PRE_READY") ? "已在床邊" : `前往中，約 ${sysEta()} 秒到`;
  if (sys.offline) return "車輛離線，請推人工急救車";
  if (sysEmpty()) return "車輛待補給，請推人工急救車";
  if (patients[ward.id].noCart) return "已召回";
  if (!sys.auto) return "等待護理站派車";
  return "支援他床中，完成後前往";
}
function sysCartText() {
  if (sys.offline) return "離線";
  if (sysEmpty()) return "待補給";
  return ({ IDLE: "待命", PATROL: "巡邏待命", CHARGING: "充電中", TO_DOCK: "返回護理站", PRE_WARNING: "預警前往", PRE_READY: "床邊待命", CODE_BLUE: "急救前往", ARRIVED: "急救中" })[simState]
    + (activeWard ? ` ${activeWard.id}` : "");
}
const sysDocFor = a => a.doc === null ? "前往中" : `已到（${a.doc.toFixed(0)} 秒）`;
const sysList = () => Object.values(sys.open).sort((a, b) => a.level === b.level ? a.t0 - b.t0 : a.level === "R" ? -1 : 1);

// 召回：誤報則解除警報；設備已由人員送達則醫師繼續處置，車子離開
function sysRecall(id, why) {
  const p = patients[id], a = sys.open[id];
  if (!a || activeWard !== p.ward) return;
  sysLog(ROLE_NAME.nurse, `召回車輛，原因：${why}`, id);
  addLog(`↩️ 護理站召回 ${p.ward.name} 的護理車（${why}），已通知床邊人員。`, "warn");
  if (why === "誤報") { a.why = why; p.state = "RECOVERING"; }
  else { p.noCart = true; activeWard = null; }
  startPatrol();
}

function sysAct(b, role = sys.role) {
  const act = b.dataset.act, v = b.dataset.v, id = +v, p = patients[id], a = sys.open[id], who = ROLE_NAME[role];
  if (act === "demo") { triggerRandomEvent(); sysLog("示範", "產生示範警報"); }
  else if (act === "ack" && a) { a.ack = true; sysLog(who, "確認收到警報", id); }
  else if (act === "ask") sys.ask = id || null;
  else if (act === "recall") { sys.ask = null; sysRecall(id, b.dataset.r); }
  else if (act === "send" && a && !sysCartDown()) {
    sysLog(who, "手動派車", id);
    p.noCart = false;
    if (a.level === "R") triggerCodeBlue(id, p.ward.type, true);
    else { const t = p.timer, m = p.manual; sysForce = true; triggerPreWarning(id, !m); sysForce = false; p.timer = t; }
  }
  else if (act === "bell" || act === "arm") {
    if (act === "arm" && sys.arm !== id) { sys.arm = id; setTimeout(() => { if (sys.arm === id) { sys.arm = null; pageRender(true); } }, 4000); }
    else { sys.arm = null; sysLog(who, "按下急救鈴", id); triggerCodeBlue(id, p.ward.type); }
  }
  else if (act === "step" && a) { a.steps.push(`${b.dataset.r}（${Math.floor(sys.clock - a.t0)} 秒）`); sysLog(who, "記錄：" + b.dataset.r, id); }
  else if (act === "finish" && a && a.doc !== null) {
    a.why = "處置完成"; sysLog(who, "回報處置完成", id);
    p.state = "RECOVERING";
    if (activeWard === p.ward) startPatrol();
  }
  else if (act === "refill" && !activeWard) sysRefill(who);
  else if (act === "offline") { sys.offline = !sys.offline; sysLog(who, sys.offline ? "模擬車輛斷線" : "車輛恢復連線"); }
  else if (act === "auto") { sys.auto = !sys.auto; sysLog(who, sys.auto ? "恢復自動派車" : "改為人工派車"); }
  else if (act === "clearlog") { sys.audit = []; try { localStorage.removeItem("cartAudit"); } catch (e) { /* 略 */ } }
  else if (act === "handover") {
    const L = sysList(), low = STOCK_DEF.filter(s => sys.stock[s.k] <= s.low).map(s => `${s.n} ${sys.stock[s.k]}／${s.max}`);
    const text = [`交班摘要（模擬資料） ${new Date().toLocaleString("zh-TW", { hour12: false })}`,
      `進行中警報：${L.length ? L.map(x => `${x.id} 床 ${x.level === "R" ? "紅色" : "黃色"}，${x.what}`).join("；") : "無"}`,
      `已結束警報：${sys.done.length ? sys.done.slice(0, 10).map(x => `${x.id} 床 ${x.why}${x.steps.length ? "（" + x.steps.join("、") + "）" : ""}`).join("；") : "無"}`,
      `護理車：${sysCartText()}，電量 ${Math.round(battery)}%，${sys.auto ? "自動" : "人工"}派車`,
      `需補貨：${low.length ? low.join("、") : "無"}`].join("\n");
    $id("sysHandover").textContent = text;
    try { navigator.clipboard.writeText(text).catch(() => {}); } catch (e) { /* 不支援剪貼簿 */ }
  }
  else if (act === "csv") {
    const q = s => `"${String(s).replace(/"/g, '""')}"`;
    const blob = new Blob(["\ufeff" + ["時間,操作者,床位,內容"].concat(sys.audit.map(r => [r.t, r.who, r.bed, r.what].map(q).join(","))).join("\n")], { type: "text/csv;charset=utf-8" });
    const l = document.createElement("a"); l.href = URL.createObjectURL(blob); l.download = "醫院系統_事件紀錄.csv"; l.click();
    setTimeout(() => URL.revokeObjectURL(l.href), 1000);
  }
  pageRender(true);
}

// ================= 兩個網站同步 =================
// 模擬站和醫院站共用這份引擎。同一時間只有一個網頁負責推進模擬（主控），其他網頁接收它的完整狀態來顯示；
// 其他網頁上的操作會送給主控執行。主控關閉或切到背景時，由畫面上的另一個網頁接手，資料不中斷。
let leader = false, lastAt = 0, recvT = 0, lastSend = 0, lastSave = 0, releaseLock = null, waiting = null;
const chan = "BroadcastChannel" in window ? new BroadcastChannel("nursing-cart-v2") : null;
const canSync = !!(chan && navigator.locks && window.indexedDB);
const MIRROR = ["globalStatus", "statusText", "elapsedTime", "modeSubText", "savedTime", "efficiencyText", "ecgPatientLabel", "ecgAlertBadge",
  "comp-AED", "badge-AED", "comp-DRUG", "badge-DRUG", "comp-BASIC", "badge-BASIC", "batteryText", "batteryFill", "batteryState"];
const SHARED_SYS = ["auto", "offline", "open", "done", "stock", "clock", "refillAt", "audit", "autoFill"];

function takeSnapshot() {
  const shared = {}; for (const k of SHARED_SYS) shared[k] = sys[k];
  return { at: (lastAt = Math.max(Date.now(), lastAt + 1)), site: SITE, WARDS, cart, obstacles, patients, sys: shared, logs: simLogs, playRate,
    s: { simState, activeWard, emergencyType, elapsedSeconds, cbFrames, prePositionedBonus, battery, patrolMode, holdFrames, blockedFrames,
         stuckFrames, contactFrames, waitFrames, docTick, nextEventIn, patientTick, autoPatients },
    dom: MIRROR.map(id => { const e = $id(id); return [e.children.length ? null : e.textContent, e.className, e.style.cssText]; }) };
}
function applySnapshot(m) {
  if (!m || m.at <= lastAt) return;
  lastAt = m.at;
  // 收到的是複製品：把裡面的病房換回本頁的病房物件，其餘參照關係會原樣保留
  const map = new Map(m.WARDS.map((w, i) => [w, WARDS[i]])), seen = new Set();
  const fix = o => {
    if (!o || typeof o !== "object" || seen.has(o)) return;
    seen.add(o);
    for (const k in o) { if (map.has(o[k])) o[k] = map.get(o[k]); else fix(o[k]); }
  };
  for (const o of [m.s, m.cart, m.obstacles, m.patients]) fix(o);
  const before = [cart.x, cart.y, cart.angle], old = obstacles, newSpeech = (m.cart.sayFrames || 0) > (cart.sayFrames || 0);
  for (const k in cart) delete cart[k];
  Object.assign(cart, m.cart);
  ({ simState, activeWard, emergencyType, elapsedSeconds, cbFrames, prePositionedBonus, battery, patrolMode, holdFrames, blockedFrames,
     stuckFrames, contactFrames, waitFrames, docTick, nextEventIn, patientTick, autoPatients } = m.s);
  obstacles = m.obstacles; patients = m.patients; playRate = m.playRate; simLogs = m.logs;
  Object.assign(sys, m.sys);
  prevPos = new Map([[cart, before]]);
  obstacles.forEach((o, i) => { const p = old[i]; if (p && !o.inside && !p.inside && p.type === o.type && p.label === o.label) prevPos.set(o, [p.x, p.y]); });
  m.dom.forEach(([t, c, st], i) => {
    const e = $id(MIRROR[i]);
    if (t !== null && e.textContent !== t) e.textContent = t;
    if (e.className !== c) e.className = c;
    if (e.style.cssText !== st) e.style.cssText = st;
  });
  recvT = performance.now();
  if (newSpeech && m.site !== "sim") broadcast(cart.sayText);
  renderPatients();
}

// 最近一次的狀態存在這台裝置的瀏覽器，重新整理或換頁後可以接續
const db = canSync ? new Promise(ok => {
  const r = indexedDB.open("nursing-cart-v2", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("s");
  r.onsuccess = () => ok(r.result); r.onerror = () => ok(null);
}) : Promise.resolve(null);
const dbPut = v => db.then(d => d && new Promise(ok => { const t = d.transaction("s", "readwrite"); t.objectStore("s").put(v, "now"); t.oncomplete = t.onerror = t.onabort = ok; }));
const dbGet = () => db.then(d => d ? new Promise(ok => { const q = d.transaction("s").objectStore("s").get("now"); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); }) : null);

const sendState = () => { lastSend = performance.now(); const m = takeSnapshot(); if (chan) chan.postMessage({ t: "s", m }); return m; };
const CMD = {
  code: id => { const w = WARDS.find(w => w.id === id); if (w) triggerCodeBlue(id, w.type); },
  person: (x, y) => addPasserby(x, y),
  random: () => triggerRandomEvent(),
  spawn: () => spawnCorridorObstacle(),
  low: () => simulateLowBattery(),
  reset: () => { resetSimulation(); nextEventIn = SEC(60); },
  speed: v => setPlaySpeed(v),
  autoPatients: v => { autoPatients = !!v; },
  autoFill: v => { sys.autoFill = !!v; },
  act: (d, role) => sysAct({ dataset: d }, role)
};
// 任何一個網站上的操作都走這裡：自己是主控就直接執行，否則請主控執行
function run(name, ...args) {
  if (leader) { CMD[name](...args); sendState(); pageRender(true); }
  else if (chan) chan.postMessage({ t: "c", name, args });
}
if (chan) chan.onmessage = e => {
  const d = e.data;
  if (d.t === "s" && !leader) { applySnapshot(d.m); pageRender(); }
  else if (d.t === "c" && leader && Object.hasOwn(CMD, d.name)) { CMD[d.name](...d.args); sendState(); pageRender(true); }
};

async function claim() {
  if (!canSync) { leader = true; return; }
  if (document.hidden || leader || waiting) return;
  const me = waiting = new AbortController();
  try {
    await navigator.locks.request("nursing-cart-v2", { signal: me.signal }, async () => {
      const s = await dbGet();
      if (s && Date.now() - s.at < 30 * 60000) applySnapshot(s);
      if (waiting === me) waiting = null;
      if (document.hidden) return;
      const off = new Promise(ok => { releaseLock = ok; });
      leader = true; playAcc = 0;
      await off;
      leader = false;
      await dbPut(sendState());
    });
  } catch (e) { if (e.name !== "AbortError") throw e; }
  if (waiting === me) waiting = null;
  if (!document.hidden && !leader) claim();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { claim(); return; }
  if (leader && releaseLock) releaseLock();
  if (waiting) { waiting.abort(); waiting = null; }
});

let lastTs = null;
function mainLoop(ts) {
  const dt = lastTs === null ? 1 / 60 : Math.min(0.1, (ts - lastTs) / 1000);
  lastTs = ts;
  if (leader) {
    playAcc += dt * playRate / secPerFrame();   // 這段畫面時間對應幾步模擬
    let n = 0;
    while (playAcc >= 1 && n < 12) { prevPos = snapshotPositions(); updateSimulation(); playAcc -= 1; n++; }
    if (n === 12) playAcc = 0;
    drawInterpolated(Math.min(1, playAcc));
    if (canSync && ts - lastSend > 100) { const m = sendState(); if (ts - lastSave > 1000) { lastSave = ts; dbPut(m); } }
  } else {
    drawInterpolated(Math.min(1, (performance.now() - recvT) / 110));
  }
  drawECG();
  followCart();
  pageRender();
  requestAnimationFrame(mainLoop);
}
function startApp() {
  resetSimulation();
  nextEventIn = SEC(60);
  pageRender(true);
  claim();
  requestAnimationFrame(mainLoop);
}
