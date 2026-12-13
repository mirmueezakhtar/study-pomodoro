// Timer state machine, session log and stats. No DOM here, so it runs in node --test.

export const DEFAULT_SETTINGS = Object.freeze({
  focus: 25,          // minutes
  short: 5,
  long: 15,
  longEvery: 4,       // a long break after this many focus sessions
  autoBreaks: true,   // start the break by itself when focus ends
  autoFocus: false,   // start the next focus by itself when a break ends
  sound: true,
  volume: 0.6,
  notify: true,
  dailyGoal: 8,       // focus sessions per day
  minRecord: 1,       // stopped focus sessions shorter than this (minutes) are not logged
});

export const PHASES = ["focus", "short", "long"];
const MIN = 60_000;

export function clampSettings(s) {
  const out = { ...DEFAULT_SETTINGS, ...s };
  const num = (v, lo, hi, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  out.focus = num(out.focus, 1, 180, 25);
  out.short = num(out.short, 1, 60, 5);
  out.long = num(out.long, 1, 90, 15);
  out.longEvery = Math.round(num(out.longEvery, 1, 12, 4));
  out.volume = num(out.volume, 0, 1, 0.6);
  out.dailyGoal = Math.round(num(out.dailyGoal, 1, 30, 8));
  out.minRecord = num(out.minRecord, 0, 30, 1);
  for (const k of ["autoBreaks", "autoFocus", "sound", "notify"]) out[k] = Boolean(out[k]);
  return out;
}

export function phaseLength(phase, settings) {
  return settings[phase] * MIN;
}

// The timer stores an end time instead of counting ticks, so a sleeping tab
// or a throttled setInterval doesn't make it drift.
export function newTimer(settings) {
  return {
    phase: "focus",
    running: false,
    endsAt: null,                              // ms timestamp while running
    remaining: phaseLength("focus", settings), // ms while paused
    startedAt: null,                           // when this focus block began
    planned: settings.focus,                   // minutes this block was set to
    focusDone: 0,                              // completed focus blocks in this cycle
  };
}

export function remaining(timer, now) {
  return timer.running ? Math.max(0, timer.endsAt - now) : timer.remaining;
}

export function start(timer, now) {
  if (timer.running) return timer;
  return {
    ...timer,
    running: true,
    endsAt: now + timer.remaining,
    startedAt: timer.startedAt ?? now,
  };
}

export function pause(timer, now) {
  if (!timer.running) return timer;
  return { ...timer, running: false, endsAt: null, remaining: Math.max(0, timer.endsAt - now) };
}

export function nextPhase(timer, settings) {
  if (timer.phase !== "focus") return { phase: "focus", focusDone: timer.focusDone };
  const done = timer.focusDone + 1;
  if (done >= settings.longEvery) return { phase: "long", focusDone: 0 };
  return { phase: "short", focusDone: done };
}

function enter(timer, phase, focusDone, settings, now, autoStart) {
  const t = {
    phase,
    focusDone,
    running: false,
    endsAt: null,
    remaining: phaseLength(phase, settings),
    startedAt: null,
    planned: settings[phase],
  };
  return autoStart ? start(t, now) : t;
}

// Call often. When the current phase has run out it returns the finished
// phase and the timer moved on to the next one; otherwise finished is null.
export function tick(timer, settings, now) {
  if (!timer.running || now < timer.endsAt) return { timer, finished: null };
  const { phase, focusDone } = nextPhase(timer, settings);
  const auto = phase === "focus" ? settings.autoFocus : settings.autoBreaks;
  // the next phase starts from the moment the last one ended, not from now,
  // so a late tick (sleeping laptop) doesn't stretch the break
  const t = enter(timer, phase, focusDone, settings, timer.endsAt, auto);
  // if the next phase has run out too, the next tick() call finishes it
  return { timer: t, finished: timer.phase, endedAt: timer.endsAt };
}

// Skip ends the current phase now. A skipped focus block doesn't count
// towards the long break.
export function skip(timer, settings, now) {
  if (timer.phase === "focus") {
    return enter(timer, timer.focusDone + 1 >= settings.longEvery ? "long" : "short",
      timer.focusDone, settings, now, false);
  }
  return enter(timer, "focus", timer.focusDone, settings, now, false);
}

export function reset(timer, settings) {
  return { ...newTimer(settings), focusDone: timer.focusDone };
}

// Used when settings change while idle: keep the phase, take the new length.
export function applySettings(timer, settings) {
  if (timer.running || timer.startedAt !== null) return timer;
  return { ...timer, remaining: phaseLength(timer.phase, settings), planned: settings[timer.phase] };
}

// Minutes of focus done so far in the current block.
export function focusedMinutes(timer, settings, now) {
  if (timer.phase !== "focus") return 0;
  return (phaseLength("focus", settings) - remaining(timer, now)) / MIN;
}

export function formatClock(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// ---- sessions -------------------------------------------------------------

// minutes is time actually spent focusing (pauses left out); if not given it
// is worked out from start and end.
export function makeSession({ subject, start, end, planned, completed, minutes }) {
  return {
    id: `${start.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    subject: (subject || "General").trim() || "General",
    start,
    end,
    minutes: Math.round(((minutes ?? (end - start) / MIN)) * 10) / 10,
    planned,
    completed: Boolean(completed),
  };
}

// Local calendar day as YYYY-MM-DD.
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function addDays(ms, n) {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

// Monday 00:00 of the week containing ms.
export function startOfWeek(ms) {
  const d = new Date(startOfDay(ms));
  const back = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - back);
  return d.getTime();
}

export function weekDays(weekStart) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

// minutes per subject for each of the 7 days, plus totals
export function weekStats(sessions, weekStart) {
  const days = weekDays(weekStart);
  const keys = days.map(dayKey);
  const index = new Map(keys.map((k, i) => [k, i]));
  const perDay = keys.map(() => ({}));
  const bySubject = {};
  let total = 0;
  let count = 0;
  for (const s of sessions) {
    const i = index.get(dayKey(s.start));
    if (i === undefined) continue;
    perDay[i][s.subject] = (perDay[i][s.subject] || 0) + s.minutes;
    bySubject[s.subject] = (bySubject[s.subject] || 0) + s.minutes;
    total += s.minutes;
    if (s.completed) count += 1;
  }
  const dayTotals = perDay.map((d) => Object.values(d).reduce((a, b) => a + b, 0));
  const best = dayTotals.reduce((bi, v, i) => (v > dayTotals[bi] ? i : bi), 0);
  return {
    days,
    keys,
    perDay,
    dayTotals,
    bySubject,
    total: Math.round(total * 10) / 10,
    completed: count,
    bestDay: dayTotals[best] > 0 ? keys[best] : null,
  };
}

export function todayStats(sessions, now) {
  const key = dayKey(now);
  const today = sessions.filter((s) => dayKey(s.start) === key);
  return {
    minutes: Math.round(today.reduce((a, s) => a + s.minutes, 0) * 10) / 10,
    completed: today.filter((s) => s.completed).length,
  };
}

// Days in a row with at least one completed focus session. Today counts if
// done; if today has nothing yet the streak from yesterday still stands.
export function streak(sessions, now) {
  const done = new Set(sessions.filter((s) => s.completed).map((s) => dayKey(s.start)));
  let day = startOfDay(now);
  if (!done.has(dayKey(day))) day = addDays(day, -1);
  let n = 0;
  while (done.has(dayKey(day))) {
    n += 1;
    day = addDays(day, -1);
  }
  return n;
}

export function longestStreak(sessions) {
  const days = [...new Set(sessions.filter((s) => s.completed).map((s) => dayKey(s.start)))].sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of days) {
    const ms = new Date(`${k}T12:00:00`).getTime();
    run = prev !== null && dayKey(addDays(prev, 1)) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = ms;
  }
  return best;
}

// ---- export / import -------------------------------------------------------

function csvCell(v) {
  const s = String(v);
  // also stop spreadsheet formula injection from subject names
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function localTime(ms) {
  const d = new Date(ms);
  return `${dayKey(ms)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function toCSV(sessions) {
  const rows = [["date", "start", "end", "subject", "minutes", "planned_minutes", "completed"]];
  for (const s of [...sessions].sort((a, b) => a.start - b.start)) {
    rows.push([
      dayKey(s.start),
      localTime(s.start).slice(11),
      localTime(s.end).slice(11),
      s.subject,
      s.minutes,
      s.planned,
      s.completed ? "yes" : "no",
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function exportJSON(state) {
  return JSON.stringify({ app: "study-pomodoro", version: 1, ...state }, null, 2);
}

// Accepts a backup made by exportJSON. Sessions are merged by id.
export function importJSON(text, current) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Not a JSON file");
  }
  if (!data || data.app !== "study-pomodoro" || !Array.isArray(data.sessions)) {
    throw new Error("Not a study-pomodoro backup");
  }
  const seen = new Set(current.sessions.map((s) => s.id));
  const added = [];
  for (const s of data.sessions) {
    if (!s || typeof s.id !== "string" || !Number.isFinite(s.start) || !Number.isFinite(s.end)
        || !Number.isFinite(s.minutes) || typeof s.subject !== "string") continue;
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    added.push({ id: s.id, subject: s.subject, start: s.start, end: s.end, minutes: s.minutes,
      planned: Number(s.planned) || 0, completed: Boolean(s.completed) });
  }
  const subjects = [...new Set([...current.subjects, ...(Array.isArray(data.subjects) ? data.subjects : [])
    .filter((x) => typeof x === "string" && x.trim())])];
  return {
    sessions: [...current.sessions, ...added].sort((a, b) => a.start - b.start),
    subjects,
    added: added.length,
  };
}

// Distinct colours for subjects, stable by name.
const PALETTE = ["#2f6fdf", "#e0782b", "#2a9d6a", "#c2417e", "#7b5cd6", "#b08a1e", "#1f9bb0", "#d24c3c"];
export function subjectColor(name, subjects) {
  const i = subjects.indexOf(name);
  if (i >= 0) return PALETTE[i % PALETTE.length];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
