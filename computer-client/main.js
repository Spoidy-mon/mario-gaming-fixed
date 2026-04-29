"use strict";
const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain, dialog } = require("electron");
const path = require("path");

// ── Config ────────────────────────────────────────────────────────────────────
const DEVICE_ID       = 1;   // ← CHANGE THIS per PC (1, 2, 3 …)
const FIREBASE_DB_URL = `https://mario-gaming-cafe-default-rtdb.asia-southeast1.firebasedatabase.app`;
const POLL_INTERVAL   = 1500;
const BAR_HEIGHT      = 44;

// ── State ─────────────────────────────────────────────────────────────────────
let tray            = null;
let countdownBar    = null;
let screensaverWin  = null;
let warningWin      = null;
let shutdownWin     = null;
let welcomeWin      = null;
let shutdownTicker  = null;
let lastStatus      = null;
let lastTimeLeft    = null;
let lastShutdownCmd = null;
let warningShown    = false;
let currentPCData   = null;
let settings        = { shutdownDelay: 30, warningAt: 300 };

// ── Controlled-quit flag ──────────────────────────────────────────────────────
// Set to true before any intentional app.quit() / app.relaunch() so the
// before-quit guard lets the process actually exit.  This keeps the app
// unkillable by accident (e.g. last window closed) while still allowing
// admin-triggered shutdown / relaunch to work cleanly.
let isQuitting = false;

// ── Firebase helpers ──────────────────────────────────────────────────────────
async function fbGet(path) {
  try {
    const r = await fetch(`${FIREBASE_DB_URL}/${path}.json`);
    return r.ok ? r.json() : null;
  } catch (e) { console.error("fbGet:", e.message); return null; }
}
async function fbPatch(path, data) {
  try {
    await fetch(`${FIREBASE_DB_URL}/${path}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch (e) { console.error("fbPatch:", e.message); }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function getDisplay() {
  const d = screen.getPrimaryDisplay();
  return { w: d.bounds.width, h: d.bounds.height, x: d.bounds.x, y: d.bounds.y };
}
function keepOnTop(win) {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, "screen-saver", 1);
  win.moveTop();
}
function destroyWin(w) {
  if (w && !w.isDestroyed()) {
    w.removeAllListeners("close");
    w.removeAllListeners("blur");
    w.destroy();
  }
}
function makeFullWin(extra = {}) {
  const d = getDisplay();
  return new BrowserWindow({
    width: d.w, height: d.h, x: d.x, y: d.y,
    frame: false, fullscreen: true, alwaysOnTop: true,
    skipTaskbar: true, resizable: false, movable: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
    ...extra,
  });
}

// ── Tray ──────────────────────────────────────────────────────────────────────
function makeTrayIcon() {
  const img = nativeImage.createFromDataURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABmJLR0QA/wD/AP+gvaeTAAAAQ0lEQVQ4y2NgGAXDE/wnIJ5hYGD4z0A6YBgFgxUAAAAAAElFTkSuQmCC"
  );
  return img.isEmpty() ? nativeImage.createEmpty() : img;
}
function buildTrayMenu(status, timeLeft) {
  const fmt = s => s <= 0 ? "00:00" : `${String(Math.floor(s/3600)).padStart(2,"0")}:${String(Math.floor((s%3600)/60)).padStart(2,"0")}:${String(s%60).padStart(2,"0")}`;
  const statusLine = status === "active"
    ? `🟢 Active — ${fmt(timeLeft)} left`
    : status === "online" ? "💤 Idle" : "⚫ Offline";
  return Menu.buildFromTemplate([
    { label: `🎮 PC-0${DEVICE_ID}`, enabled: false },
    { type: "separator" },
    { label: statusLine, enabled: false },
    { type: "separator" },
    { label: "🔄 Restart", click: () => { isQuitting = true; app.relaunch(); app.exit(0); } },
  ]);
}
function setupTray() {
  tray = new Tray(makeTrayIcon());
  tray.setToolTip(`Mario Gaming — PC-0${DEVICE_ID}`);
  tray.setContextMenu(buildTrayMenu("online", 0));
}
function updateTray(status, timeLeft) {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(buildTrayMenu(status, timeLeft));
}

// ── Countdown Bar ─────────────────────────────────────────────────────────────
// The bar has its own internal 1s countdown driven by JS.
// When add/reduce time happens from the manager, pollStatus gets the NEW
// time_remaining from Firebase and calls updateCountdownBar() which sends
// the corrected value directly into the bar's running script via IPC.
// This is the FIX for Bug 1 — the bar was never receiving the updated value.

function buildCountdownBarHTML(timeLeft, isPaused, customerName, sessionDuration, warningAt) {
  const dur = sessionDuration || Math.max(timeLeft, 3600);
  const fmt = s => {
    if (!s || s <= 0) return "00:00:00";
    return [Math.floor(s/3600), Math.floor((s%3600)/60), s%60]
      .map(v => String(v).padStart(2,"0")).join(":");
  };
  const pct     = Math.min(100, Math.max(0, (timeLeft / dur) * 100));
  const isLow   = timeLeft > 0 && timeLeft <= (warningAt || 300);
  const timeStr = fmt(timeLeft);
  const name    = customerName ? customerName : "";
  const label   = isPaused ? "⏸ PAUSED" : isLow ? "⚠ LOW TIME" : "▶ SESSION";
  const barColor  = isPaused ? "#f59e0b" : isLow ? "#ef4444" : "#10b981";
  const glowColor = isPaused ? "rgba(245,158,11,.4)" : isLow ? "rgba(239,68,68,.5)" : "rgba(16,185,129,.35)";

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  @import url('https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Rajdhani:wght@600;700&display=swap');
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:100%;height:${BAR_HEIGHT}px;background:transparent;overflow:hidden;-webkit-app-region:no-drag;user-select:none}
  .bar{
    width:100%;height:${BAR_HEIGHT}px;
    background:rgba(5,10,20,0.92);
    backdrop-filter:blur(16px);
    border-bottom:1px solid rgba(255,255,255,0.07);
    display:flex;align-items:center;padding:0 16px;gap:10px;
    box-shadow:0 2px 24px rgba(0,0,0,.6);
    position:relative;overflow:hidden;
  }
  #progress{
    position:absolute;bottom:0;left:0;height:2px;
    background:var(--bc,#10b981);
    box-shadow:0 0 8px var(--gc,rgba(16,185,129,.35));
    transition:width 1s linear,background .4s;
  }
  .dot{
    width:8px;height:8px;border-radius:50%;
    background:var(--bc,#10b981);
    box-shadow:0 0 8px var(--gc,rgba(16,185,129,.35));
    flex-shrink:0;
  }
  .dot.pulse{animation:pulse 2s infinite}
  @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.7)}}
  .label{font-family:'Rajdhani',sans-serif;font-size:11px;font-weight:700;color:var(--bc,#10b981);letter-spacing:1.5px;text-transform:uppercase;flex-shrink:0;opacity:.9}
  .time{font-family:'Share Tech Mono',monospace;font-size:22px;font-weight:700;color:#fff;letter-spacing:2px;line-height:1;transition:color .3s}
  .time.blink{animation:blink 1s step-start infinite}
  @keyframes blink{50%{opacity:.4}}
  .name{font-family:'Rajdhani',sans-serif;font-size:13px;font-weight:600;color:rgba(255,255,255,.4);overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:180px}
  .addtime-flash{
    font-family:'Rajdhani',sans-serif;font-size:12px;font-weight:700;
    color:#10b981;background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.3);
    padding:2px 10px;border-radius:20px;
    animation:flashin .4s ease;
    display:none;
  }
  @keyframes flashin{from{opacity:0;transform:scale(.8)}to{opacity:1;transform:scale(1)}}
  .addtime-flash.show{display:block}
  .low-warn{font-family:'Rajdhani',sans-serif;font-size:11px;font-weight:700;color:#ef4444;letter-spacing:.5px;animation:blink 1s step-start infinite}
  .pcid{margin-left:auto;font-family:'Rajdhani',sans-serif;font-size:11px;font-weight:700;color:rgba(255,255,255,.15);letter-spacing:1px;flex-shrink:0}
</style>
</head><body>
<div class="bar">
  <div id="progress" style="width:${pct}%"></div>
  <div class="dot ${!isPaused && !isLow ? "pulse" : ""}" id="dot"></div>
  <div class="label" id="label">${label}</div>
  <div class="time ${isLow && !isPaused ? "blink" : ""}" id="time">${timeStr}</div>
  <div class="name" id="name">${name}</div>
  <div class="addtime-flash" id="flash"></div>
  ${isLow && !isPaused ? `<div class="low-warn">ADD TIME NOW</div>` : `<div id="lowwarn" style="display:none" class="low-warn">ADD TIME NOW</div>`}
  <div class="pcid">PC-0${DEVICE_ID}</div>
</div>
<script>
  let t         = ${timeLeft};
  let paused    = ${isPaused ? "true" : "false"};
  let sessdur   = ${dur};
  const WARN_AT = ${warningAt || 300};

  function fmt(s){
    if(!s||s<=0) return "00:00:00";
    return [Math.floor(s/3600),Math.floor((s%3600)/60),s%60]
      .map(v=>String(v).padStart(2,"0")).join(":");
  }

  function applyState(){
    const isLow  = t > 0 && t <= WARN_AT;
    const bc     = paused ? "#f59e0b" : isLow ? "#ef4444" : "#10b981";
    const gc     = paused ? "rgba(245,158,11,.4)" : isLow ? "rgba(239,68,68,.5)" : "rgba(16,185,129,.35)";
    const pct    = Math.min(100, Math.max(0, (t / sessdur) * 100));
    const lbl    = paused ? "⏸ PAUSED" : isLow ? "⚠ LOW TIME" : "▶ SESSION";

    document.documentElement.style.setProperty("--bc", bc);
    document.documentElement.style.setProperty("--gc", gc);
    document.getElementById("progress").style.width = pct + "%";
    document.getElementById("time").textContent = fmt(t);
    document.getElementById("time").style.color = isLow ? "#ef4444" : paused ? "#f59e0b" : "#fff";
    document.getElementById("time").classList.toggle("blink", isLow && !paused);
    document.getElementById("label").textContent = lbl;
    document.getElementById("label").style.color = bc;
    document.getElementById("dot").style.background = bc;

    const lw = document.getElementById("lowwarn");
    if(lw) lw.style.display = (isLow && !paused) ? "block" : "none";
  }

  // ── Timer sync from main process ──────────────────────────────────────────
  // Main process sends this every ~1.5s (pollStatus interval).
  // TIMER FREEZE FIX: Firebase writes time_remaining only every 10s, so the
  // polled value is almost always stale. We DO NOT blindly overwrite the local
  // countdown 't' on every poll — that was causing the freeze under 5 minutes.
  // We only accept the Firebase value when the difference is > 5s, which
  // indicates a real external event (manager added/reduced time).
  // Pause state, name, and colors always update immediately regardless.
  if(window.barApi) {
    window.barApi.onUpdate(data => {
      const prevT = t;
      const diff  = data.timeLeft - t;

      // Only resync clock on significant external changes (add/reduce time).
      // Small drift (≤5s) is ignored — our local setInterval is the source of truth.
      if(Math.abs(diff) > 5) {
        t = data.timeLeft;
      }

      paused  = data.isPaused;
      sessdur = data.sessionDuration || sessdur;
      if(data.customerName !== undefined)
        document.getElementById("name").textContent = data.customerName;

      // Flash "+Xmin" or "-Xmin" when time changes
      if(Math.abs(diff) > 30) {  // more than 30s change = add/reduce time action
        const flash = document.getElementById("flash");
        flash.textContent = diff > 0 ? "+" + Math.round(diff/60) + "min ✓" : Math.round(diff/60) + "min";
        flash.style.color = diff > 0 ? "#10b981" : "#ef4444";
        flash.style.borderColor = diff > 0 ? "rgba(16,185,129,.3)" : "rgba(239,68,68,.3)";
        flash.style.background  = diff > 0 ? "rgba(16,185,129,.12)" : "rgba(239,68,68,.12)";
        flash.classList.add("show");
        setTimeout(() => flash.classList.remove("show"), 2500);
      }
      applyState();
    });
  }

  // Local countdown — ticks every second
  setInterval(() => {
    if(!paused && t > 0) {
      t--;
      applyState();
    }
  }, 1000);

  applyState();
</script>
</body></html>`;
}

// Create or update the countdown bar
function showCountdownBar(timeLeft, isPaused, customerName, sessionDuration) {
  const d = getDisplay();
  const warningAt = settings.warningAt || 300;

  if (countdownBar && !countdownBar.isDestroyed()) {
    // Send an update to the bar every poll cycle.
    // TIMER FREEZE FIX: Firebase only writes back every 10s, so polling every
    // 1.5s returns a stale time_remaining — especially under 5 minutes.
    // We pass the Firebase value BUT the renderer only replaces its local
    // countdown `t` when the difference is > 5 seconds (external add/reduce).
    // All other polls just update pause/name/colors without resetting the clock.
    countdownBar.webContents.send("update", {
      timeLeft, isPaused, customerName, sessionDuration, warningAt,
    });
    return;
  }

  // Build and show fresh bar
  const html = buildCountdownBarHTML(timeLeft, isPaused, customerName, sessionDuration, warningAt);

  countdownBar = new BrowserWindow({
    width:       d.w,
    height:      BAR_HEIGHT,
    x:           d.x,
    y:           d.y,       // top of screen — change to d.y + d.h - BAR_HEIGHT for bottom
    frame:       false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable:   false,
    movable:     false,
    focusable:   false,     // never steals focus
    hasShadow:   false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "bar-preload.js"),
    },
  });

  countdownBar.setIgnoreMouseEvents(true); // clicks pass through
  countdownBar.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  keepOnTop(countdownBar);

  setInterval(() => {
    if (countdownBar && !countdownBar.isDestroyed()) keepOnTop(countdownBar);
  }, 2000);
}

function hideCountdownBar() {
  destroyWin(countdownBar);
  countdownBar = null;
}

// ── Screensaver ───────────────────────────────────────────────────────────────
const BASE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Orbitron:wght@400;700;900&family=Rajdhani:wght@400;600;700&display=swap');
*,*::before,*::after{margin:0;padding:0;box-sizing:border-box}
:root{--blue:#3b82f6;--green:#10b981;--gold:#f59e0b;--red:#ef4444;--bg:#050a14;--muted:rgba(255,255,255,.35)}
body{background:var(--bg);color:#fff;font-family:'Rajdhani',sans-serif;overflow:hidden;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center}
`;

function showScreensaver() {
  if (screensaverWin && !screensaverWin.isDestroyed()) return;
  hideCountdownBar();

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
${BASE_CSS}
.wrap{text-align:center;padding:40px}
.logo{font-size:72px;margin-bottom:16px;animation:float 3s ease-in-out infinite}
@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-12px)}}
.title{font-family:'Orbitron',monospace;font-size:36px;font-weight:900;background:linear-gradient(135deg,#3b82f6,#8b5cf6);-webkit-background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:8px}
.sub{font-size:18px;color:var(--muted);margin-bottom:32px;letter-spacing:1px}
.pcid{display:inline-block;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:8px 20px;font-family:'Orbitron',monospace;font-size:14px;color:rgba(255,255,255,.4);letter-spacing:2px}
canvas{position:fixed;inset:0;pointer-events:none;z-index:-1}
</style></head><body>
<canvas id="c"></canvas>
<div class="wrap">
  <div class="logo">🎮</div>
  <div class="title">MARIO GAMING</div>
  <div class="sub">CAFÉ</div>
  <div class="pcid">PC-0${DEVICE_ID}</div>
</div>
<script>
const c=document.getElementById("c"),ctx=c.getContext("2d");
c.width=window.innerWidth;c.height=window.innerHeight;
const stars=Array.from({length:120},()=>({x:Math.random()*c.width,y:Math.random()*c.height,r:Math.random()*1.5+.3,o:Math.random(),s:Math.random()*.003+.001}));
function draw(){ctx.clearRect(0,0,c.width,c.height);stars.forEach(s=>{s.o+=s.s;if(s.o>1||s.o<0)s.s*=-1;ctx.globalAlpha=s.o;ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(s.x,s.y,s.r,0,Math.PI*2);ctx.fill();});ctx.globalAlpha=1;requestAnimationFrame(draw);}
draw();
</script>
</body></html>`;

  screensaverWin = makeFullWin({ focusable: false });
  screensaverWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  screensaverWin.on("close", e => e.preventDefault());
  setInterval(() => { if (screensaverWin && !screensaverWin.isDestroyed()) keepOnTop(screensaverWin); }, 1500);
}

function hideScreensaver() {
  if (screensaverWin && !screensaverWin.isDestroyed()) {
    screensaverWin.removeAllListeners("close");
    screensaverWin.destroy(); screensaverWin = null;
  }
}

// ── Welcome overlay ───────────────────────────────────────────────────────────
function showWelcomeOverlay(customerName, totalMinutes, cafeName) {
  destroyWin(welcomeWin);
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
${BASE_CSS}
.wrap{text-align:center;padding:50px 40px;animation:pop .5s cubic-bezier(.175,.885,.32,1.275)}
@keyframes pop{from{transform:scale(.85);opacity:0}to{transform:scale(1);opacity:1}}
.hi{font-size:20px;color:var(--muted);margin-bottom:4px;letter-spacing:.5px}
.name{font-family:'Orbitron',monospace;font-size:40px;font-weight:900;background:linear-gradient(135deg,#10b981,#3b82f6);-webkit-background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:24px;max-width:700px;line-height:1.1}
.time-box{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:20px 40px;display:inline-block;margin-bottom:24px}
.time-val{font-family:'Orbitron',monospace;font-size:56px;font-weight:900;color:#10b981;text-shadow:0 0 30px rgba(16,185,129,.5)}
.time-lbl{font-size:14px;color:var(--muted);letter-spacing:2px;margin-top:4px;text-transform:uppercase}
.enjoy{font-size:18px;color:var(--muted)}
.cafe{margin-top:20px;font-size:13px;color:rgba(255,255,255,.2);letter-spacing:1px}
</style></head><body>
<div class="wrap">
  <div class="hi">Welcome</div>
  <div class="name">${customerName ? customerName.toUpperCase() : "PLAYER"}</div>
  <div class="time-box">
    <div class="time-val">${totalMinutes}</div>
    <div class="time-lbl">minutes</div>
  </div>
  <div class="enjoy">🎮 Have a great session!</div>
  <div class="cafe">${cafeName || "Mario Gaming Café"}</div>
</div>
<script>setTimeout(()=>window.close(),4500);</script>
</body></html>`;

  welcomeWin = makeFullWin({ focusable: false });
  welcomeWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  welcomeWin.on("close", e => e.preventDefault());
  setTimeout(() => destroyWin(welcomeWin), 5000);
}

// ── Warning overlay ───────────────────────────────────────────────────────────
function showWarningWindow(secondsLeft) {
  if (warningWin && !warningWin.isDestroyed()) return;
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
${BASE_CSS}
body{background:rgba(12,4,4,.97)}
.wrap{text-align:center;padding:50px}
.icon{font-size:64px;margin-bottom:16px;animation:shake 1s infinite}
@keyframes shake{0%,100%{transform:rotate(0)}25%{transform:rotate(-5deg)}75%{transform:rotate(5deg)}}
.title{font-family:'Orbitron',monospace;font-size:32px;font-weight:900;color:#ef4444;text-shadow:0 0 30px rgba(239,68,68,.6);margin-bottom:8px;animation:pulse-text 1s infinite}
@keyframes pulse-text{0%,100%{opacity:1}50%{opacity:.65}}
.sub{font-size:18px;color:rgba(255,255,255,.45);margin-bottom:24px}
.timer{font-family:'Orbitron',monospace;font-size:64px;font-weight:900;color:#ef4444;text-shadow:0 0 40px rgba(239,68,68,.8);margin:16px 0}
.msg{font-size:16px;color:rgba(255,255,255,.3);letter-spacing:.5px}
.pcb{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);font-size:11px;color:rgba(255,255,255,.12);letter-spacing:1px}
</style></head><body>
<div class="wrap">
  <div class="icon">⚠️</div>
  <div class="title">TIME RUNNING OUT</div>
  <div class="sub">Your session is ending soon</div>
  <div class="timer" id="t">--:--</div>
  <div class="msg">Ask the manager to add more time</div>
</div>
<div class="pcb">PC-0${DEVICE_ID}</div>
<script>
let s=${secondsLeft};
function fmt(x){return[Math.floor(x/60),x%60].map(v=>String(v).padStart(2,"0")).join(":")}
document.getElementById("t").textContent=fmt(s);
setInterval(()=>{if(s>0){s--;document.getElementById("t").textContent=fmt(s);}},1000);
</script>
</body></html>`;

  warningWin = makeFullWin({ focusable: true });
  warningWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  warningWin.on("close", e => e.preventDefault());
  warningWin.on("blur", () => setTimeout(() => {
    if (warningWin && !warningWin.isDestroyed()) { warningWin.setAlwaysOnTop(true,"screen-saver",1); warningWin.focus(); }
  }, 100));
}
function destroyWarning() { destroyWin(warningWin); warningWin = null; }

// ── Shutdown overlay ──────────────────────────────────────────────────────────
function showShutdownWindow(pc) {
  if (shutdownWin && !shutdownWin.isDestroyed()) return;
  destroyWarning();
  hideCountdownBar();

  const delay = settings.shutdownDelay || 30;
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
${BASE_CSS}
body{background:rgba(4,4,12,.98)}
.wrap{text-align:center;padding:50px}
.icon{font-size:64px;margin-bottom:16px}
.title{font-family:'Orbitron',monospace;font-size:28px;font-weight:900;color:#3b82f6;margin-bottom:8px}
.sub{font-size:16px;color:rgba(255,255,255,.4);margin-bottom:24px}
.count{font-family:'Orbitron',monospace;font-size:56px;font-weight:900;color:#ef4444;text-shadow:0 0 30px rgba(239,68,68,.6)}
.label{font-size:13px;color:rgba(255,255,255,.22);margin-top:8px;letter-spacing:1px}
</style></head><body>
<div class="wrap">
  <div class="icon">⏻</div>
  <div class="title">SESSION ENDED</div>
  <div class="sub">${pc.customer_name ? `Thanks for playing, ${pc.customer_name}!` : "Thanks for playing!"}</div>
  <div class="count" id="c">${delay}</div>
  <div class="label">SHUTTING DOWN IN SECONDS</div>
</div>
<script>
let s=${delay};
const el=document.getElementById("c");
const iv=setInterval(()=>{s--;el.textContent=s;if(s<=0)clearInterval(iv);},1000);
</script>
</body></html>`;

  shutdownWin = makeFullWin({ focusable: false });
  shutdownWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  shutdownWin.on("close", e => e.preventDefault());
  keepOnTop(shutdownWin);

  if (delay > 0) {
    let count = delay;
    shutdownTicker = setInterval(() => {
      count--;
      if (count <= 0) {
        clearInterval(shutdownTicker); shutdownTicker = null;
        try { require("child_process").execSync("shutdown /s /t 0"); } catch(e) {}
      }
    }, 1000);
  }
}

// ── Register ──────────────────────────────────────────────────────────────────
async function register() {
  const pc = await fbGet(`pcs/${DEVICE_ID}`);
  if (pc) {
    await fbPatch(`pcs/${DEVICE_ID}`, { status: "online", shutdown_command: null });
    lastStatus = pc.status === "active" ? "active" : "online";
    currentPCData = pc;
    console.log(`✅ PC-0${DEVICE_ID} registered`);
  } else {
    console.error(`❌ PC-0${DEVICE_ID} not found in Firebase`);
  }
  const s = await fbGet("settings");
  if (s) settings = { ...settings, ...s };
}

// ── Poll loop — runs every 1.5s ───────────────────────────────────────────────
async function pollStatus() {
  const [pc, s] = await Promise.all([
    fbGet(`pcs/${DEVICE_ID}`),
    fbGet("settings"),
  ]);
  if (!pc) return;
  if (s) settings = { ...settings, ...s };
  currentPCData = pc;

  const status      = pc.status;
  const timeLeft    = Math.floor(pc.time_remaining || 0);
  const isPaused    = !!pc.is_paused;
  const shutdownCmd = pc.shutdown_command;
  const WARNING_AT  = settings.warningAt || 300;
  const sessDur     = pc.session_duration || 0;

  updateTray(status, timeLeft);

  // Manual shutdown command from manager
  if (shutdownCmd === "shutdown" && lastShutdownCmd !== "shutdown") {
    lastShutdownCmd = "shutdown";
    await fbPatch(`pcs/${DEVICE_ID}`, { shutdown_command: null });
    showShutdownWindow(pc);
    return;
  }

  // ── Active session ─────────────────────────────────────────────────────────
  if (status === "active" && timeLeft > 0) {
    hideScreensaver();

    // KEY FIX: always call showCountdownBar with the latest Firebase values.
    // If the bar already exists, this sends an IPC update with the corrected
    // time_remaining — so add/reduce time instantly shows on the bar.
    showCountdownBar(timeLeft, isPaused, pc.customer_name, sessDur);

    // Dismiss warning if time was extended
    if (warningShown && timeLeft > WARNING_AT) {
      warningShown = false;
      destroyWarning();
    }
  }

  // ── Idle / Offline ─────────────────────────────────────────────────────────
  if ((status === "online" || status === "offline") && lastStatus !== null && lastStatus !== "active") {
    if (!screensaverWin || screensaverWin.isDestroyed()) {
      setTimeout(() => showScreensaver(), 600);
    }
  }

  // ── Low-time warning ────────────────────────────────────────────────────────
  if (status === "active" && !isPaused && !warningShown && timeLeft > 0 && timeLeft <= WARNING_AT) {
    warningShown = true;
    showWarningWindow(timeLeft);
  }

  // ── Session ended by manager ────────────────────────────────────────────────
  if (lastStatus === "active" && status !== "active") {
    hideCountdownBar();
    showShutdownWindow(pc);
  }

  // ── Timer expired ───────────────────────────────────────────────────────────
  if (status === "active" && !isPaused && timeLeft <= 0 && lastTimeLeft > 0) {
    hideCountdownBar();
    const saved = { ...pc };
    await fbPatch(`pcs/${DEVICE_ID}`, {
      status: "online", time_remaining: 0,
      session_start: null, is_paused: false, customer_name: "",
    });
    showShutdownWindow(saved);
  }

  // ── New session started ─────────────────────────────────────────────────────
  if (status === "active" && timeLeft > 0 && lastStatus !== "active") {
    warningShown = false; lastShutdownCmd = null;
    destroyWarning();
    destroyWin(shutdownWin); shutdownWin = null;
    if (shutdownTicker) { clearInterval(shutdownTicker); shutdownTicker = null; }

    const cafeName = (s || settings).cafeeName || "Mario Gaming Café";
    const welcome  = pc.welcome_overlay;
    if (welcome && welcome.show) {
      showWelcomeOverlay(welcome.customer_name || "", welcome.total_minutes || 0, cafeName);
      await fbPatch(`pcs/${DEVICE_ID}`, { welcome_overlay: null });
    } else {
      showWelcomeOverlay(pc.customer_name || "", Math.max(1, Math.round(timeLeft / 60)), cafeName);
    }
  }

  lastStatus   = status;
  lastTimeLeft = timeLeft;
}

// ── App lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  if (process.platform === "win32") app.setAppUserModelId("com.mariogaming.client");

  // ── Auto-start on Windows login ────────────────────────────────────────────
  // Uses Electron's built-in registry method — works correctly with packaged EXEs.
  // openAsHidden: true launches minimised/backgrounded so the screensaver overlay
  // is the first thing the customer sees, not a flash of a normal window.
  if (process.platform === "win32") {
    app.setLoginItemSettings({
      openAtLogin: true,
      openAsHidden: true,
      path: process.execPath,         // always points to the packaged .exe
      args: [],
    });
  }

  setupTray();
  await register();

  // ── Initial screen decision (boot-time lock) ────────────────────────────────
  // Re-read Firebase fresh after register() so we have the latest status.
  // If the PC is not in an active paid session → block immediately with screensaver.
  // This means the customer sees the lock screen from the very first frame.
  const initPc = await fbGet(`pcs/${DEVICE_ID}`);
  if (!initPc || initPc.status !== "active") {
    showScreensaver();
  } else {
    showCountdownBar(
      Math.floor(initPc.time_remaining || 0),
      !!initPc.is_paused,
      initPc.customer_name,
      initPc.session_duration,
    );
  }

  // Start the polling loop — handles all status transitions from here on.
  setInterval(pollStatus, POLL_INTERVAL);
});

// Keep the app alive even if every BrowserWindow is closed/destroyed.
// This is safe because overlays prevent the customer from closing windows anyway.
app.on("window-all-closed", () => { /* intentionally empty — do not quit */ });

// Block accidental/OS-triggered quits (e.g. Task Scheduler end-task, Squirrel
// update signals, etc.).  Only allow quit when WE set isQuitting = true first.
app.on("before-quit", e => {
  if (!isQuitting) e.preventDefault();
});