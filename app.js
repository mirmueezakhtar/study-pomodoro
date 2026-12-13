import * as core from "./core.js";

const KEY = "study-pomodoro";
const $ = (id) => document.getElementById(id);
const PHASE_NAMES = { focus: "Focus", short: "Short break", long: "Long break" };
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RING = 2 * Math.PI * 100;

// ---- state -----------------------------------------------------------------

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    saved = {};
  }
  const settings = core.clampSettings(saved.settings || {});
  const subjects = Array.isArray(saved.subjects) && saved.subjects.length ? saved.subjects : ["General"];
  return {
    settings,
    subjects,
    subject: subjects.includes(saved.subject) ? saved.subject : subjects[0],
    sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
    timer: saved.timer && core.PHASES.includes(saved.timer.phase) ? saved.timer : core.newTimer(settings),
  };
}

const state = load();
let weekOffset = 0;

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // private mode or full storage: the timer still works, it just won't be kept
  }
}

// ---- alerts ----------------------------------------------------------------

let audioCtx = null;

function chime(kind) {
  if (!state.settings.sound || state.settings.volume === 0) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    // rising notes when a break starts, falling when it's time to focus
    const notes = kind === "focus" ? [784, 659, 523] : [523, 659, 784];
    const t0 = audioCtx.currentTime + 0.02;
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t = t0 + i * 0.22;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.35 * state.settings.volume, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.65);
    });
  } catch {
    // no audio support
  }
}

async function notify(title, body) {
  if (!state.settings.notify || !("Notification" in window) || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  const opts = { body, icon: "icon.svg", tag: "study-pomodoro", renotify: true };
  try {
    const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch {
    try { new Notification(title, opts); } catch { /* not allowed */ }
  }
}

function notifyStateText() {
  if (!("Notification" in window)) return "This browser doesn't support notifications.";
  if (Notification.permission === "granted") return "Notifications are allowed. They show when this tab is in the background.";
  if (Notification.permission === "denied") return "Notifications are blocked for this site. Allow them in the browser's site settings.";
  return "You'll be asked to allow notifications when you save.";
}

// ---- timer -----------------------------------------------------------------

function logSession(timer, end, completed) {
  if (timer.phase !== "focus" || timer.startedAt === null) return;
  const minutes = completed ? timer.planned ?? state.settings.focus
    : core.focusedMinutes(timer, { ...state.settings, focus: timer.planned ?? state.settings.focus }, end);
  if (!completed && minutes < state.settings.minRecord) return;
  state.sessions.push(core.makeSession({
    subject: state.subject,
    start: timer.startedAt,
    end,
    planned: timer.planned ?? state.settings.focus,
    completed,
    minutes,
  }));
}

function advance(now) {
  let changed = false;
  for (let guard = 0; guard < 50; guard++) {
    const before = state.timer;
    const r = core.tick(before, state.settings, now);
    if (!r.finished) break;
    changed = true;
    if (r.finished === "focus") logSession(before, r.endedAt, true);
    state.timer = r.timer;
    const next = r.timer.phase;
    // only alert for the phase that just ended now, not for ones that ended
    // while the laptop was asleep
    if (now - r.endedAt < 60_000) {
      chime(next);
      if (r.finished === "focus") {
        notify("Focus done", `${state.subject}: ${r.timer.running ? "break started" : "time for a break"} (${core.formatClock(core.phaseLength(next, state.settings))}).`);
      } else {
        notify("Break over", r.timer.running ? "Next focus session started." : `Ready for the next ${state.subject} session?`);
      }
    }
  }
  if (changed) {
    save();
    renderStats();
  }
}

function startPause() {
  const now = Date.now();
  // the first click is a user gesture, so audio is allowed from here on
  if (!audioCtx && state.settings.sound) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignore */ }
  }
  state.timer = state.timer.running ? core.pause(state.timer, now) : core.start(state.timer, now);
  save();
  render();
}

function stopBlock(next) {
  const now = Date.now();
  logSession(state.timer, now, false);
  state.timer = next(now);
  save();
  render();
  renderStats();
}

function skip() {
  stopBlock((now) => core.skip(state.timer, state.settings, now));
}

function reset() {
  stopBlock(() => core.reset(state.timer, state.settings));
}

// ---- rendering -------------------------------------------------------------

function render() {
  const now = Date.now();
  const t = state.timer;
  const left = core.remaining(t, now);
  const total = (t.planned ?? state.settings[t.phase]) * 60_000 || core.phaseLength(t.phase, state.settings);
  document.body.dataset.phase = t.phase;
  $("clock").textContent = core.formatClock(left);
  $("phaseLabel").textContent = t.running ? PHASE_NAMES[t.phase] : t.startedAt !== null ? "Paused" : PHASE_NAMES[t.phase];
  $("ringFg").style.strokeDashoffset = String(RING * (1 - Math.min(1, left / total)));
  $("startBtn").textContent = t.running ? "Pause" : t.startedAt !== null ? "Resume" : "Start";
  for (const b of document.querySelectorAll(".phases button")) {
    b.setAttribute("aria-selected", String(b.dataset.phase === t.phase));
  }
  const dots = $("dots");
  const n = state.settings.longEvery;
  if (dots.childElementCount !== n) dots.replaceChildren(...Array.from({ length: n }, () => document.createElement("span")));
  [...dots.children].forEach((d, i) => d.classList.toggle("done", i < t.focusDone));
  $("subject").disabled = t.phase === "focus" && t.startedAt !== null;
  document.title = t.running || t.startedAt !== null
    ? `${core.formatClock(left)} ${PHASE_NAMES[t.phase]} - Study Pomodoro`
    : "Study Pomodoro";
}

function renderSubjects() {
  const sel = $("subject");
  sel.replaceChildren(...state.subjects.map((s) => new Option(s, s, false, s === state.subject)));
}

function fmtMinutes(m) {
  if (m < 60) return `${Math.round(m)}m`;
  const h = Math.floor(m / 60);
  const r = Math.round(m - h * 60);
  return r ? `${h}h ${r}m` : `${h}h`;
}

function weekTitle(start) {
  if (weekOffset === 0) return "This week";
  if (weekOffset === -1) return "Last week";
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const f = (d) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${f(new Date(start))} - ${f(end)}`;
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawChart(stats) {
  const canvas = $("chart");
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 400;
  const height = 220;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const pad = { l: 40, r: 8, t: 12, b: 24 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const goal = state.settings.dailyGoal * state.settings.focus;
  const maxVal = Math.max(60, goal, ...stats.dayTotals);
  // gridline step in minutes: 30, 60, 120 ...
  const step = [15, 30, 60, 120, 180, 240].find((s) => maxVal / s <= 5) || 300;
  const top = Math.ceil(maxVal / step) * step;
  const y = (v) => pad.t + h - (v / top) * h;

  ctx.font = "11px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = cssVar("--grid");
  ctx.fillStyle = cssVar("--muted");
  ctx.lineWidth = 1;
  for (let v = 0; v <= top; v += step) {
    ctx.beginPath();
    ctx.moveTo(pad.l, Math.round(y(v)) + 0.5);
    ctx.lineTo(width - pad.r, Math.round(y(v)) + 0.5);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText(v % 60 === 0 ? `${v / 60}h` : `${v}m`, pad.l - 6, y(v));
  }

  const slot = w / 7;
  const barW = Math.min(36, slot * 0.6);
  const todayKey = core.dayKey(Date.now());
  stats.perDay.forEach((day, i) => {
    const x = pad.l + slot * i + (slot - barW) / 2;
    let base = 0;
    for (const subject of Object.keys(day).sort()) {
      const v = day[subject];
      ctx.fillStyle = core.subjectColor(subject, state.subjects);
      const y0 = y(base + v);
      const hh = y(base) - y0;
      ctx.fillRect(x, y0, barW, Math.max(hh, v > 0 ? 1 : 0));
      base += v;
    }
    ctx.textAlign = "center";
    ctx.fillStyle = stats.keys[i] === todayKey ? cssVar("--text") : cssVar("--muted");
    ctx.font = stats.keys[i] === todayKey ? "600 11px system-ui, sans-serif" : "11px system-ui, sans-serif";
    ctx.fillText(DAY_NAMES[i], pad.l + slot * i + slot / 2, height - pad.b / 2);
  });

  // daily goal line
  if (goal <= top) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = cssVar("--accent");
    ctx.beginPath();
    ctx.moveTo(pad.l, Math.round(y(goal)) + 0.5);
    ctx.lineTo(width - pad.r, Math.round(y(goal)) + 0.5);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = cssVar("--accent");
    ctx.textAlign = "right";
    ctx.font = "10px system-ui, sans-serif";
    ctx.fillText("goal", width - pad.r, y(goal) - 7);
  }
}

function renderStats() {
  const now = Date.now();
  const weekStart = core.startOfWeek(now) + 0;
  const ws = new Date(weekStart);
  ws.setDate(ws.getDate() + 7 * weekOffset);
  const stats = core.weekStats(state.sessions, ws.getTime());
  $("weekTitle").textContent = weekTitle(ws.getTime());
  $("nextWeek").disabled = weekOffset >= 0;
  $("weekTotal").textContent = fmtMinutes(stats.total);
  $("weekSessions").textContent = String(stats.completed);
  $("weekBest").textContent = stats.bestDay
    ? DAY_NAMES[stats.keys.indexOf(stats.bestDay)] : "-";
  const longest = core.longestStreak(state.sessions);
  $("bestStreak").textContent = `${longest} day${longest === 1 ? "" : "s"}`;
  drawChart(stats);

  const subjects = Object.entries(stats.bySubject).sort((a, b) => b[1] - a[1]);
  const maxSub = subjects.length ? subjects[0][1] : 1;
  $("subjectList").replaceChildren(...subjects.map(([name, mins]) => {
    const li = document.createElement("li");
    const color = core.subjectColor(name, state.subjects);
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = color;
    const nm = document.createElement("span");
    nm.className = "name";
    nm.textContent = name;
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = `${fmtMinutes(mins)} (${Math.round((mins / stats.total) * 100)}%)`;
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.background = color;
    bar.style.width = `${Math.max(2, (mins / maxSub) * 100)}%`;
    li.append(sw, nm, num, bar);
    return li;
  }));

  const today = core.todayStats(state.sessions, now);
  $("todayBadge").textContent = `${today.completed} / ${state.settings.dailyGoal} today`;
  const st = core.streak(state.sessions, now);
  $("streakBadge").textContent = `${st} day streak`;

  const key = core.dayKey(now);
  const list = state.sessions.filter((s) => core.dayKey(s.start) === key).sort((a, b) => b.start - a.start);
  $("todayEmpty").hidden = list.length > 0;
  $("todayList").replaceChildren(...list.map((s) => {
    const li = document.createElement("li");
    const time = document.createElement("span");
    time.className = "num";
    const t = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    time.textContent = t(s.start);
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = core.subjectColor(s.subject, state.subjects);
    const name = document.createElement("span");
    name.textContent = s.subject;
    if (!s.completed) {
      const tag = document.createElement("span");
      tag.className = "stopped";
      tag.textContent = " stopped early";
      name.append(tag);
    }
    const mins = document.createElement("span");
    mins.className = "num";
    mins.textContent = fmtMinutes(s.minutes);
    const del = document.createElement("button");
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete ${s.subject} session at ${t(s.start)}`);
    del.addEventListener("click", () => {
      state.sessions = state.sessions.filter((x) => x.id !== s.id);
      save();
      renderStats();
    });
    li.append(time, sw, name, mins, del);
    return li;
  }));
}

// ---- settings and data -----------------------------------------------------

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fillSettings() {
  const f = $("settingsForm");
  for (const [k, v] of Object.entries(state.settings)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el.type === "checkbox") el.checked = v;
    else el.value = v;
  }
  $("notifyState").textContent = notifyStateText();
  $("dataMsg").textContent = "";
}

function readSettings() {
  const f = $("settingsForm");
  const out = {};
  for (const k of Object.keys(core.DEFAULT_SETTINGS)) {
    const el = f.elements[k];
    if (!el) continue;
    out[k] = el.type === "checkbox" ? el.checked : el.value;
  }
  return core.clampSettings(out);
}

function setupSettings() {
  const dlg = $("settings");
  $("settingsBtn").addEventListener("click", () => {
    fillSettings();
    dlg.showModal();
  });
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue !== "save") return;
    state.settings = readSettings();
    state.timer = core.applySettings(state.timer, state.settings);
    if (state.settings.notify && "Notification" in window && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch { /* ignore */ }
    }
    save();
    render();
    renderStats();
  });
  $("testSound").addEventListener("click", () => {
    const keep = state.settings;
    state.settings = { ...keep, sound: true, volume: Number($("settingsForm").elements.volume.value) };
    chime("short");
    state.settings = keep;
  });
  $("exportCsv").addEventListener("click", () => {
    download(`study-sessions-${core.dayKey(Date.now())}.csv`, core.toCSV(state.sessions), "text/csv");
  });
  $("exportJson").addEventListener("click", () => {
    const { settings, subjects, sessions } = state;
    download(`study-pomodoro-backup-${core.dayKey(Date.now())}.json`,
      core.exportJSON({ settings, subjects, sessions }), "application/json");
  });
  $("importJson").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const r = core.importJSON(await file.text(), state);
      state.sessions = r.sessions;
      state.subjects = r.subjects;
      save();
      renderSubjects();
      renderStats();
      $("dataMsg").textContent = `Restored ${r.added} session${r.added === 1 ? "" : "s"}.`;
    } catch (err) {
      $("dataMsg").textContent = err.message;
    }
  });
  $("clearAll").addEventListener("click", () => {
    if (!confirm("Delete all sessions, subjects and settings from this browser? Make a backup first if you want to keep them.")) return;
    localStorage.removeItem(KEY);
    location.reload();
  });
}

// ---- wiring ----------------------------------------------------------------

function setup() {
  renderSubjects();
  $("subject").addEventListener("change", (e) => {
    state.subject = e.target.value;
    save();
  });
  $("addSubject").addEventListener("click", () => {
    const name = (prompt("New subject name (e.g. Data Structures)") || "").trim().slice(0, 40);
    if (!name) return;
    if (!state.subjects.includes(name)) state.subjects.push(name);
    if (!$("subject").disabled) state.subject = name;
    save();
    renderSubjects();
  });
  $("startBtn").addEventListener("click", startPause);
  $("skipBtn").addEventListener("click", skip);
  $("resetBtn").addEventListener("click", reset);
  $("prevWeek").addEventListener("click", () => { weekOffset -= 1; renderStats(); });
  $("nextWeek").addEventListener("click", () => { weekOffset = Math.min(0, weekOffset + 1); renderStats(); });
  setupSettings();

  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, textarea, dialog") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "Space") { e.preventDefault(); startPause(); }
    else if (e.key === "s" || e.key === "S") skip();
    else if (e.key === "r" || e.key === "R") reset();
  });

  const loop = () => {
    advance(Date.now());
    render();
  };
  loop();
  renderStats();
  setInterval(loop, 250);
  document.addEventListener("visibilitychange", loop);
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderStats, 150);
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", renderStats);
  // midnight rollover: stats for "today" change without any session ending
  let lastDay = core.dayKey(Date.now());
  setInterval(() => {
    const d = core.dayKey(Date.now());
    if (d !== lastDay) { lastDay = d; renderStats(); }
  }, 30_000);

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

setup();
