# Study Pomodoro

[![tests](https://github.com/mirmueezakhtar/study-pomodoro/actions/workflows/tests.yml/badge.svg)](https://github.com/mirmueezakhtar/study-pomodoro/actions/workflows/tests.yml)

A Pomodoro timer for studying that also keeps track of **which subject** you studied and for how long. It shows a weekly chart, your streak and how close you are to a daily goal.

**Use it here:** https://mirmueezakhtar.github.io/study-pomodoro/

It's a static page with no account, no server and no tracking. Everything is saved in your browser, and it keeps working offline once it has loaded. On a phone or in Chrome/Edge you can install it as an app ("Install" or "Add to Home Screen").

![Study Pomodoro with a week of sessions](docs/screenshot.png)

## What it does

- **Timer**: 25 min focus, 5 min short break, 15 min long break after every 4 focus sessions. All four numbers can be changed.
- **Subjects**: pick a subject before you start. Each finished session is logged under it. Subjects can't be switched mid-session, so the log stays honest.
- **Only focused time counts**: pausing for 20 minutes doesn't add 20 minutes. A session you stop early (Reset or Skip) is logged as "stopped early" with the minutes you actually did. Anything under 1 minute is ignored (also a setting).
- **Weekly chart**: minutes per day stacked by subject, drawn on a canvas, with your daily goal as a dashed line. Browse back to earlier weeks.
- **Totals**: hours studied this week, finished sessions, best day, longest streak, and time per subject with percentages.
- **Streak**: days in a row with at least one finished focus session. Today doesn't break it until the day is over.
- **Alerts**: a short chime (made with the Web Audio API, no sound files) and a notification when the tab is in the background. Clicking the notification brings the tab back.
- **Auto start**: breaks start by themselves by default. The next focus session waits for you unless you turn that on too.
- **Export**: CSV of all sessions for Excel or Sheets, and a JSON backup you can restore in another browser. Restoring merges with what's there and skips duplicates.
- Keyboard: <kbd>Space</kbd> start/pause, <kbd>S</kbd> skip, <kbd>R</kbd> reset.
- Dark mode follows your system setting. The colours change with the phase (red for focus, green for short break, blue for long break).

The CSV looks like this:

```
date,start,end,subject,minutes,planned_minutes,completed
2026-12-13,10:00,10:25,General,25,25,yes
2026-12-13,10:35,10:42,General,7,25,no
```

(Times in the `end` column are wall-clock, so with pauses `end - start` can be longer than `minutes`.)

## Why the timer doesn't drift

Browsers slow down `setInterval` in background tabs, and a laptop lid can close mid-session. So the timer doesn't count ticks. It stores the time the phase **ends** and works out what's left from the clock. If the laptop sleeps through the end of a focus block, the session is still logged with its real end time, and the break is counted from when focus ended, not from when you opened the lid. Alerts are only played for a phase that ended in the last minute, so waking up after an hour doesn't give you three chimes. A running timer also survives a page reload.

## Compared to other timers

- **Pomofocus.io** is the closest. It has tasks and a nice report, but the reports need an account and it is an online service. This one keeps the data in your browser and works without internet, and subjects are the main unit instead of tasks.
- **Forest** and similar phone apps are better at stopping you from picking up the phone. This doesn't block anything, it just times and records.
- A plain kitchen timer or the phone's clock app: no history at all.

## Limitations

- Data lives in one browser's local storage. Clearing site data deletes it, and it doesn't sync between devices. Use the JSON backup to move it.
- Mobile browsers (especially iOS Safari) may stop the page's timers when the screen locks. The time stays correct when you come back, but the chime and notification at the exact end may not fire until you open the tab again. Installed as an app on Android it does better.
- Notifications only show while the browser is running. There is no push server.
- No editing of past sessions, only deleting.
- The week starts on Monday and that isn't configurable yet.

## Running it locally

No build step. Any static file server works (service workers need `http://`, not `file://`):

```bash
git clone https://github.com/mirmueezakhtar/study-pomodoro
cd study-pomodoro
python -m http.server 8000
# open http://localhost:8000
```

## Project layout

```
index.html            page and settings dialog
style.css             layout, light/dark, phase colours
app.js                DOM, storage, sound, notifications, canvas chart
core.js               timer state machine, stats, streaks, CSV/JSON (no DOM, tested in Node)
sw.js                 offline cache and notification click
manifest.webmanifest  install as an app
tests/core.test.mjs
```

## Tests

```bash
npm test    # Node 22, no packages
```

16 tests on `core.js`: pause and resume from an end time, the focus/short/long cycle, auto start rules, late ticks after sleep, skip and reset, settings clamping, week stats grouped by day and subject with Monday first, streaks (including the "today not done yet" case), CSV escaping and formula-injection guard, and backup round trips with junk input.

I also ran the page in Chromium with Playwright's fake clock: a full 25-minute session gets logged, paused time isn't counted, a reset after 7 minutes logs 7 minutes, a reload keeps the running timer, settings, export and restore work, and the page loads offline after the first visit. The screenshot above is from that run, with a week of sample sessions.

## Things I want to add

- Edit a past session (wrong subject, forgot to stop)
- Monthly view and a GitHub-style year heatmap
- Per-subject weekly targets ("5 hours of DSA before the mid")
- Optional ticking sound and other chimes
- Sync through a file in Google Drive

## License

MIT
