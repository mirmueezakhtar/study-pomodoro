import test from "node:test";
import assert from "node:assert/strict";
import * as c from "../core.js";

const S = c.clampSettings({});
const MIN = 60_000;
const T0 = new Date(2026, 11, 7, 9, 0).getTime(); // Monday 7 Dec 2026, 09:00 local

test("settings are clamped and defaulted", () => {
  const s = c.clampSettings({ focus: "50", short: -3, long: "x", longEvery: 2.6, volume: 4 });
  assert.equal(s.focus, 50);
  assert.equal(s.short, 1);
  assert.equal(s.long, 15);
  assert.equal(s.longEvery, 3);
  assert.equal(s.volume, 1);
  assert.equal(s.sound, true);
});

test("timer counts from an end time, pause keeps the rest", () => {
  let t = c.start(c.newTimer(S), T0);
  assert.equal(c.remaining(t, T0 + 10 * MIN), 15 * MIN);
  t = c.pause(t, T0 + 10 * MIN);
  assert.equal(c.remaining(t, T0 + 60 * MIN), 15 * MIN);
  t = c.start(t, T0 + 60 * MIN);
  assert.equal(t.endsAt, T0 + 75 * MIN);
  assert.equal(t.startedAt, T0, "start of the block is kept across pauses");
});

test("focus -> short break, and long break after longEvery", () => {
  let t = c.start(c.newTimer(S), T0);
  let now = T0;
  const seen = [];
  for (let i = 0; i < 8; i++) {
    now = t.endsAt;
    const r = c.tick(t, S, now);
    seen.push(`${r.finished}>${r.timer.phase}`);
    t = r.timer.running ? r.timer : c.start(r.timer, now);
  }
  assert.deepEqual(seen, [
    "focus>short", "short>focus", "focus>short", "short>focus",
    "focus>short", "short>focus", "focus>long", "long>focus",
  ]);
});

test("auto start settings", () => {
  const t = c.start(c.newTimer(S), T0);
  const r = c.tick(t, S, T0 + 25 * MIN);
  assert.equal(r.timer.running, true, "breaks start by themselves by default");
  const r2 = c.tick(r.timer, S, T0 + 30 * MIN);
  assert.equal(r2.finished, "short");
  assert.equal(r2.timer.running, false, "focus waits for you by default");
  const both = c.clampSettings({ autoFocus: true });
  assert.equal(c.tick(r.timer, both, T0 + 30 * MIN).timer.running, true);
});

test("a late tick does not stretch the next phase", () => {
  const t = c.start(c.newTimer(S), T0);
  const r = c.tick(t, S, T0 + 27 * MIN); // laptop woke 2 minutes late
  assert.equal(r.endedAt, T0 + 25 * MIN);
  assert.equal(r.timer.endsAt, T0 + 30 * MIN);
  // slept through the whole break: the next tick finishes it straight away
  const r2 = c.tick(r.timer, S, T0 + 40 * MIN);
  assert.equal(r2.finished, "short");
});

test("tick before the end does nothing", () => {
  const t = c.start(c.newTimer(S), T0);
  const r = c.tick(t, S, T0 + MIN);
  assert.equal(r.finished, null);
  assert.equal(r.timer, t);
});

test("skip, reset and settings changes", () => {
  let t = c.start(c.newTimer(S), T0);
  t = c.skip(t, S, T0 + MIN);
  assert.equal(t.phase, "short");
  assert.equal(t.focusDone, 0, "a skipped focus doesn't count");
  t = c.skip(t, S, T0 + 2 * MIN);
  assert.equal(t.phase, "focus");
  const longer = c.clampSettings({ focus: 50 });
  assert.equal(c.applySettings(t, longer).remaining, 50 * MIN);
  assert.equal(c.applySettings(t, longer).planned, 50);
  const running = c.start(t, T0);
  assert.equal(c.applySettings(running, longer), running, "running timer is left alone");
  assert.equal(c.reset(c.pause(running, T0 + MIN), S).remaining, 25 * MIN);
});

test("clock format", () => {
  assert.equal(c.formatClock(25 * MIN), "25:00");
  assert.equal(c.formatClock(61_000), "01:01");
  assert.equal(c.formatClock(500), "00:01");
  assert.equal(c.formatClock(0), "00:00");
});

function sess(dayOffset, subject, minutes, completed = true, hour = 10) {
  const start = new Date(2026, 11, 7 + dayOffset, hour, 0).getTime();
  return c.makeSession({ subject, start, end: start + minutes * MIN, planned: 25, completed });
}

test("week stats group by day and subject, Monday first", () => {
  const sessions = [sess(0, "DSA", 25), sess(0, "Physics", 25), sess(2, "DSA", 50), sess(6, "DSA", 10, false),
    sess(7, "DSA", 25), sess(-1, "DSA", 25)];
  const w = c.weekStats(sessions, c.startOfWeek(T0 + 3 * 86_400_000));
  assert.equal(w.keys[0], "2026-12-07");
  assert.equal(w.keys[6], "2026-12-13");
  assert.deepEqual(w.dayTotals, [50, 0, 50, 0, 0, 0, 10]);
  assert.deepEqual(w.bySubject, { DSA: 85, Physics: 25 });
  assert.equal(w.total, 110);
  assert.equal(w.completed, 3);
  assert.equal(w.bestDay, "2026-12-07");
});

test("startOfWeek on a Sunday goes back to Monday", () => {
  const sunday = new Date(2026, 11, 13, 23, 30).getTime();
  assert.equal(c.dayKey(c.startOfWeek(sunday)), "2026-12-07");
});

test("streaks", () => {
  const s = [sess(0, "A", 25), sess(1, "A", 25), sess(2, "A", 25), sess(4, "A", 25), sess(5, "A", 3, false)];
  const day = (n, h = 20) => new Date(2026, 11, 7 + n, h).getTime();
  assert.equal(c.streak(s, day(2)), 3);
  assert.equal(c.streak(s, day(3)), 3, "today empty: yesterday's streak stands");
  assert.equal(c.streak(s, day(4)), 1);
  assert.equal(c.streak(s, day(5)), 1, "an unfinished session doesn't extend it");
  assert.equal(c.streak(s, day(7)), 0);
  assert.equal(c.longestStreak(s), 3);
  assert.equal(c.longestStreak([]), 0);
});

test("today stats", () => {
  const s = [sess(0, "A", 25), sess(0, "B", 12.5, false), sess(1, "A", 25)];
  assert.deepEqual(c.todayStats(s, T0), { minutes: 37.5, completed: 1 });
});

test("csv export escapes and blocks formulas", () => {
  const s = [sess(0, 'Maths, "calc"', 25), sess(0, "=HYPERLINK(1)", 10, false, 11)];
  const csv = c.toCSV(s);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines[0], "date,start,end,subject,minutes,planned_minutes,completed");
  assert.equal(lines[1], '2026-12-07,10:00,10:25,"Maths, ""calc""",25,25,yes');
  assert.equal(lines[2], "2026-12-07,11:00,11:10,'=HYPERLINK(1),10,25,no");
});

test("json backup round trip merges by id and rejects junk", () => {
  const a = [sess(0, "A", 25)];
  const b = [a[0], sess(1, "B", 25)];
  const text = c.exportJSON({ sessions: b, subjects: ["A", "B"], settings: S });
  const r = c.importJSON(text, { sessions: a, subjects: ["A"] });
  assert.equal(r.added, 1);
  assert.equal(r.sessions.length, 2);
  assert.deepEqual(r.subjects, ["A", "B"]);
  assert.throws(() => c.importJSON("{", { sessions: [], subjects: [] }), /JSON/);
  assert.throws(() => c.importJSON('{"sessions":[]}', { sessions: [], subjects: [] }), /backup/);
  const bad = JSON.stringify({ app: "study-pomodoro", sessions: [{ id: 1 }, null, { id: "x", start: "a" }] });
  assert.equal(c.importJSON(bad, { sessions: [], subjects: [] }).added, 0);
});

test("subject colours are stable", () => {
  assert.equal(c.subjectColor("A", ["A", "B"]), c.subjectColor("A", ["A"]));
  assert.notEqual(c.subjectColor("A", ["A", "B"]), c.subjectColor("B", ["A", "B"]));
  assert.equal(c.subjectColor("Zed", []), c.subjectColor("Zed", []));
});

test("focused minutes and explicit session minutes", () => {
  let t = c.start(c.newTimer(S), T0);
  assert.equal(c.focusedMinutes(t, S, T0 + 10 * MIN), 10);
  t = c.pause(t, T0 + 10 * MIN);
  assert.equal(c.focusedMinutes(t, S, T0 + 50 * MIN), 10, "pause time isn't counted");
  const s = c.makeSession({ subject: " ", start: T0, end: T0 + 50 * MIN, planned: 25, completed: false, minutes: 10 });
  assert.equal(s.minutes, 10);
  assert.equal(s.subject, "General");
});
