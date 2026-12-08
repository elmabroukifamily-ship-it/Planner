/*
  Questline engine: every rule about dates, scores, XP, streaks, makeups and
  suggestions lives here. It has no screen code and no network code.

  The main idea: XP, levels, streaks and scores are never stored. They are
  recalculated from your entries every time. That is why correcting an entry
  updates the totals, and why reopening the app cannot count anything twice.

  The one thing that has to be stored is the makeup session (so it stays on
  the same day). It is filed under the week it belongs to, so a week can only
  ever hold one.
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA = 1;
  const STATUSES = ['done', 'partly', 'missed', 'excused'];
  const SLOTS = ['morning', 'lunch', 'afternoon', 'evening', 'any'];
  const SLOT_NAMES = { morning: 'Morning', lunch: 'Lunch', afternoon: 'Afternoon', evening: 'Evening', any: 'Any time' };
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const BLOCKED_REASONS = ['too busy', 'forgot', 'too difficult', 'too tired'];
  const HELPED_REASONS = ['had enough time', 'good energy', 'planned ahead'];
  const DEFAULT_RULES = { xpDone: 10, xpPartly: 5, partlyCredit: 50, dayWinAt: 100, winAt: 85, makeupBelow: 60 };
  const REPEAT_COUNT = 3;   // a reason must come up this often before it drives a suggestion
  const LOOKBACK_DAYS = 28; // suggestions look at the last four weeks
  const AVERAGE_WEEKS = 8;  // the average covers the last eight weeks, day by day, so it never jumps when a new week starts

  /* ---------- Dates ----------
     A date is always the text "YYYY-MM-DD" in the phone's own time zone.
     Arithmetic uses whole day numbers, so clock changes cannot shift a day. */
  const numCache = new Map(), textCache = new Map(); // remembered, because years of history ask for the same days again and again
  const dayNum = (s) => {
    let n = numCache.get(s);
    if (n === undefined) {
      const [y, m, d] = s.split('-').map(Number);
      n = Math.round(Date.UTC(y, m - 1, d) / 86400000);
      if (numCache.size > 20000) numCache.clear();
      numCache.set(s, n);
    }
    return n;
  };
  const fromNum = (n) => {
    let s = textCache.get(n);
    if (s === undefined) {
      s = new Date(n * 86400000).toISOString().slice(0, 10);
      if (textCache.size > 20000) textCache.clear();
      textCache.set(n, s);
    }
    return s;
  };
  const addDays = (s, n) => fromNum(dayNum(s) + n);
  const diffDays = (a, b) => dayNum(a) - dayNum(b);
  const dow = (s) => (((dayNum(s) + 4) % 7) + 7) % 7; // 0 = Sunday
  const weekOf = (s) => addDays(s, -((dow(s) + 6) % 7)); // Monday of that week
  const localDate = (now) => {
    const d = now || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const isDate = (s) => typeof s === 'string' && /^[12]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) && fromNum(dayNum(s)) === s;
  const maxDate = (a, b) => (a > b ? a : b);
  const fmt = (s, withDay = true) => {
    const [, m, d] = s.split('-').map(Number);
    return (withDay ? DAY_SHORT[dow(s)] + ' ' : '') + d + ' ' + MONTH_SHORT[m - 1];
  };
  const fmtRange = (a, b) => {
    const [, m1, d1] = a.split('-').map(Number);
    const [, m2, d2] = b.split('-').map(Number);
    return m1 === m2 ? `${d1} to ${d2} ${MONTH_SHORT[m2 - 1]}` : `${d1} ${MONTH_SHORT[m1 - 1]} to ${d2} ${MONTH_SHORT[m2 - 1]}`;
  };

  /* ---------- State ---------- */
  let idCounter = 0;
  const newId = (prefix) => prefix + Date.now().toString(36) + (idCounter++).toString(36) + Math.random().toString(36).slice(2, 6);

  const emptyState = () => ({
    app: 'questline',
    schema: SCHEMA,
    rev: 0,
    settings: {
      xpPerLevel: 100,
      makeupOn: true,
      makeupMinutes: 15,
      makeupDays: [0, 1, 2, 3, 4, 5, 6],
      theme: 'auto',
      sound: false,
      haptics: true,
      customBlocked: [],
      customHelped: []
    },
    // Rules are dated. Changing them applies from that week on, so weeks you
    // already finished keep the rules they were scored with.
    rules: [{ from: '2000-01-03', ...DEFAULT_RULES }],
    tasks: [],
    logs: {},     // logs[taskId][originalDate] = { status, reasons, note, at }
    daysOff: {},  // daysOff[date] = true
    makeups: {},  // makeups[mondayOfItsWeek] = { taskId, date, minutes, ... }
    rewards: [],     // from versions 1 and 2, which had rewards. No longer used, but kept so nothing you saved is lost.
    redemptions: [],
    applied: [],  // suggestions you accepted
    dismissed: {},
    seen: { level: 1, resultWeek: null, winDay: null },
    lastBackup: null,
    sample: false
  });

  const getTask = (state, id) => state.tasks.find((t) => t.id === id) || null;

  /* ---------- Schedules ----------
     A task has dated "segments". Each one holds the repeat rule, time of day
     and length from its date until the next segment begins. Changing future
     sessions adds a segment, so past days keep the schedule they had. */
  const ruleHits = (rule, d) => {
    if (!rule) return false;
    if (rule.type === 'once') return rule.date === d;
    if (rule.type === 'daily') return true;
    if (rule.type === 'weekdays') return rule.days.includes(dow(d));
    if (rule.type === 'interval') {
      const gap = diffDays(d, rule.anchor);
      return gap >= 0 && gap % rule.every === 0;
    }
    return false;
  };

  const segmentAt = (task, d) => {
    let hit = null;
    for (const seg of task.segments) if (seg.from <= d) hit = seg;
    return hit;
  };
  const lastSegment = (task) => task.segments[task.segments.length - 1];
  const isPaused = (task, d) => task.pauses.some((p) => p.from <= d && (!p.to || d <= p.to));
  const isStopped = (task, d) => { const s = segmentAt(task, d); return !!s && !s.rule && lastSegment(task) === s; };

  const isScheduled = (task, d) => {
    const seg = segmentAt(task, d);
    return !!seg && ruleHits(seg.rule, d) && !isPaused(task, d);
  };

  const describeRule = (rule) => {
    if (!rule) return 'Stopped';
    if (rule.type === 'once') return 'Once, ' + fmt(rule.date);
    if (rule.type === 'daily') return 'Every day';
    if (rule.type === 'interval') return rule.every === 2 ? 'Every other day' : `Every ${rule.every} days`;
    const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => rule.days.includes(d));
    if (order.length === 7) return 'Every day';
    if (order.join() === '1,2,3,4,5') return 'Weekdays';
    if (order.join() === '6,0') return 'Weekends';
    return order.map((d) => DAY_SHORT[d]).join(', ');
  };

  /* Sessions of one task whose day falls inside [from, to].
     A session is identified by the date it was first planned for ("orig"),
     even after it is moved. A session you logged always stays visible. */
  const taskSessions = (state, task, from, to, today) => {
    const out = new Map();
    const logs = state.logs[task.id] || {};
    const add = (orig) => {
      if (out.has(orig)) return;
      const move = task.moves[orig];
      const date = move ? move.date : orig;
      if (date < from || date > to) return;
      const log = logs[orig] || null;
      if (!log && !isScheduled(task, orig)) return;
      if (!log && move && isPaused(task, date)) return;
      const seg = segmentAt(task, orig) || task.segments[0];
      out.set(orig, {
        key: task.id + '|' + orig,
        kind: 'task',
        taskId: task.id,
        task,
        orig,
        date,
        moved: date !== orig,
        slot: (move && move.slot) || seg.slot,
        minutes: seg.minutes,
        log,
        off: !!state.daysOff[date],
        status: log ? log.status : date < today ? 'unlogged' : date === today ? 'open' : 'upcoming'
      });
    };
    for (let n = dayNum(from), end = dayNum(to); n <= end; n++) add(fromNum(n));
    for (const orig of Object.keys(task.moves)) add(orig); // sessions moved in from outside the range
    return [...out.values()];
  };

  const makeupSession = (state, week, today) => {
    const m = state.makeups[week];
    if (!m) return null;
    const task = getTask(state, m.taskId);
    if (!task) return null;
    return {
      key: 'makeup|' + week,
      kind: 'makeup',
      week,
      taskId: m.taskId,
      task,
      orig: m.date,
      date: m.date,
      moved: !!m.moved,
      slot: m.slot || 'any',
      minutes: m.minutes,
      missedDate: m.missedDate,
      log: m.log || null,
      off: !!state.daysOff[m.date],
      status: m.log ? m.log.status : m.date < today ? 'unlogged' : m.date === today ? 'open' : 'upcoming'
    };
  };

  const bySlot = (a, b) =>
    a.date.localeCompare(b.date) ||
    SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot) ||
    (a.kind === b.kind ? 0 : a.kind === 'makeup' ? 1 : -1) ||
    a.task.name.localeCompare(b.task.name) ||
    a.orig.localeCompare(b.orig);

  const sessionsBetween = (state, from, to, today) => {
    const list = [];
    for (const task of state.tasks) list.push(...taskSessions(state, task, from, to, today));
    for (const week of Object.keys(state.makeups)) {
      const s = makeupSession(state, week, today);
      if (s && s.date >= from && s.date <= to) list.push(s);
    }
    return list.sort(bySlot);
  };

  const findSession = (state, key, today) => {
    const [a, b] = key.split('|');
    if (a === 'makeup') return makeupSession(state, b, today);
    const task = getTask(state, a);
    if (!task) return null;
    const date = task.moves[b] ? task.moves[b].date : b;
    return taskSessions(state, task, date, date, today).find((s) => s.orig === b) || null;
  };

  /* ---------- Scores ---------- */
  const rulesFor = (state, date) => {
    const week = weekOf(date);
    let hit = state.rules[0];
    for (const r of state.rules) if (r.from <= week) hit = r;
    return hit;
  };

  /* Weekly score = credit earned / sessions that count.
     Done 100, Partly done 50, Missed 0, Unlogged 0 once the day is over.
     Left out: Excused, days off, makeups, and sessions still ahead. */
  const weekScore = (state, week, today) => scoreOf(state, week, today, sessionsBetween(state, week, addDays(week, 6), today));

  const scoreOf = (state, week, today, all) => {
    const end = addDays(week, 6);
    const rules = rulesFor(state, week);
    const sessions = all.filter((s) => s.kind === 'task');
    const c = { done: 0, partly: 0, missed: 0, unlogged: 0, excused: 0, off: 0, ahead: 0 };
    for (const s of sessions) {
      if (s.off) c.off++;
      else if (s.status === 'open' || s.status === 'upcoming') c.ahead++;
      else c[s.status]++;
    }
    const counted = c.done + c.partly + c.missed + c.unlogged;
    const credit = c.done * 100 + c.partly * rules.partlyCredit;
    return {
      week, end, rules, counts: c, counted, credit, sessions,
      makeup: all.find((s) => s.kind === 'makeup') || null,
      score: counted ? credit / counted : null,
      final: today > end,
      wins: counted > 0 && credit >= rules.winAt * counted,
      needsMakeup: counted > 0 && credit < rules.makeupBelow * counted
    };
  };

  /* The week as a line. "run" is the score as it stood after each day so far.
     "can" is where the score goes from today if you finish everything left,
     and "best" is the most you can still end the week with. */
  const outlook = (w, today) => {
    const run = [], can = [];
    let credit = 0, counted = 0, hopeCredit = 0, hopeCounted = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(w.week, i);
      for (const s of w.sessions) {
        if (s.date !== d || s.off || s.status === 'excused') continue;
        const ahead = s.status === 'open' || s.status === 'upcoming';
        const c = s.status === 'done' ? 100 : s.status === 'partly' ? w.rules.partlyCredit : 0;
        if (!ahead) { credit += c; counted++; }
        hopeCredit += ahead ? 100 : c; hopeCounted++;
      }
      run.push(d <= today && counted ? credit / counted : null);
      can.push(d >= today && hopeCounted ? hopeCredit / hopeCounted : null);
    }
    const best = hopeCounted ? hopeCredit / hopeCounted : null;
    return { run, can, best, bestText: best === null ? null : showScore({ ...w, score: best }), bestWins: hopeCounted > 0 && hopeCredit >= w.rules.winAt * hopeCounted, bestNeedsMakeup: hopeCounted > 0 && hopeCredit < w.rules.makeupBelow * hopeCounted };
  };

  /* Show whole numbers when they are exact, one decimal otherwise, and never
     round a score up to a line it did not reach. */
  const showScore = (w) => {
    if (w.score === null) return null;
    if (Number.isInteger(w.score)) return w.score + '%';
    let v = Math.round(w.score * 10) / 10;
    for (const line of [w.rules.winAt, w.rules.makeupBelow]) if (w.score < line && v >= line) v = Math.floor(w.score * 10) / 10;
    return (Number.isInteger(v) ? v : v.toFixed(1)) + '%';
  };

  const firstDate = (state) => {
    let first = null;
    for (const t of state.tasks) {
      const dates = [t.segments[0].from, ...Object.keys(state.logs[t.id] || {})];
      for (const d of dates) if (!first || d < first) first = d;
    }
    return first;
  };

  const allWeeks = (state, today) => {
    const first = firstDate(state);
    if (!first) return [];
    const start = weekOf(first), last = weekOf(today);
    if (start > last) return [];
    const buckets = new Map();
    for (let w = start; w <= last; w = addDays(w, 7)) buckets.set(w, []);
    for (const s of sessionsBetween(state, start, addDays(last, 6), today)) buckets.get(weekOf(s.date)).push(s);
    return [...buckets].map(([w, list]) => scoreOf(state, w, today, list));
  };

  const xpFor = (state, status, date) => {
    const r = rulesFor(state, date);
    return status === 'done' ? r.xpDone : status === 'partly' ? r.xpPartly : 0;
  };

  const xpTotals = (state) => {
    const groups = {}; // one line per status and XP value, for the "how it was calculated" view
    let total = 0;
    const count = (status, date, makeup) => {
      const each = xpFor(state, status, date);
      if (!each && status !== 'done' && status !== 'partly') return;
      total += each;
      const k = status + each + (makeup ? 'm' : '');
      groups[k] = groups[k] || { status, each, makeup, count: 0 };
      groups[k].count++;
    };
    for (const task of state.tasks) {
      const logs = state.logs[task.id] || {};
      for (const orig of Object.keys(logs)) count(logs[orig].status, task.moves[orig] ? task.moves[orig].date : orig, false);
    }
    for (const week of Object.keys(state.makeups)) {
      const m = state.makeups[week];
      if (m.log) count(m.log.status, m.date, true);
    }
    const per = state.settings.xpPerLevel;
    return { total, level: Math.floor(total / per) + 1, into: total % per, per, groups: Object.values(groups).sort((a, b) => b.each - a.each) };
  };

  /* ---------- Average score and its colour ----------
     The colours use the lines you already have: red below the makeup line,
     green from the winning line up, and steps in between and above. */
  const colourSteps = (rules) => {
    const low = rules.makeupBelow, win = rules.winAt;
    return [
      { id: 'red', name: 'Red', from: 0 },
      { id: 'orange', name: 'Orange', from: low },
      { id: 'yellow', name: 'Yellow', from: Math.round(low + (win - low) * 0.4) },
      { id: 'green', name: 'Green', from: win },
      { id: 'deep', name: 'Deep green', from: Math.round(win + ((100 - win) * 2) / 3) }
    ].filter((c, i, all) => i === all.length - 1 || c.from < all[i + 1].from);
  };
  const colourFor = (score, rules) => [...colourSteps(rules)].reverse().find((c) => score >= c.from);

  /* Every session from the last eight weeks that counts, scored the same way as a week. */
  const average = (state, today, asOf = today) => {
    const from = addDays(asOf, 1 - 7 * AVERAGE_WEEKS), rules = rulesFor(state, today);
    const groups = {};
    let credit = 0, counted = 0;
    for (const s of sessionsBetween(state, from, asOf, today)) {
      if (s.kind !== 'task' || s.off || !['done', 'partly', 'missed', 'unlogged'].includes(s.status)) continue;
      const each = s.status === 'done' ? 100 : s.status === 'partly' ? rulesFor(state, s.date).partlyCredit : 0;
      const g = (groups[s.status + each] = groups[s.status + each] || { status: s.status, each, count: 0 });
      g.count++; counted++; credit += each;
    }
    if (!counted) return { from, rules, counted, score: null, text: null, colour: null, groups: [], next: null };
    const score = credit / counted, colour = colourFor(score, rules), steps = colourSteps(rules);
    // How many more finished sessions would lift you to the next colour.
    const up = steps[steps.indexOf(steps.find((c) => c.id === colour.id)) + 1];
    let more = 0;
    if (up && up.from < 100) { more = 1; while (more < 500 && credit + more * 100 < up.from * (counted + more)) more++; }
    const order = ['done', 'partly', 'missed', 'unlogged'];
    return { from, rules, counted, credit, score, text: showScore({ score, rules }), colour, next: more ? { colour: up, more } : null, groups: Object.values(groups).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.each - a.each) };
  };

  /* ---------- Win streaks ----------
     A day is a win when you finish everything due that day (the share can be
     changed). Days with nothing to score, because nothing was due or it was
     excused, a day off or paused, neither add to a streak nor break it. */
  const dayResult = (state, sessions, d, today) => {
    let credit = 0, hope = 0, n = 0;
    const rules = rulesFor(state, d);
    for (const s of sessions) {
      if (s.kind !== 'task' || s.off || s.status === 'excused') continue;
      const ahead = s.status === 'open' || s.status === 'upcoming';
      const c = s.status === 'done' ? 100 : s.status === 'partly' ? rules.partlyCredit : 0;
      n++; credit += c; hope += ahead ? 100 : c;
    }
    if (!n) return 'rest';
    if (d > today) return 'ahead';
    if (credit >= rules.dayWinAt * n) return 'win';
    return d === today && hope >= rules.dayWinAt * n ? 'open' : 'loss';
  };

  /* How many of today's open sessions you still have to finish to win the day. */
  const stillNeeded = (state, sessions, today) => {
    const rules = rulesFor(state, today), due = sessions.filter((s) => s.kind === 'task' && !s.off && s.status !== 'excused');
    const credit = due.reduce((n, s) => n + (s.status === 'done' ? 100 : s.status === 'partly' ? rules.partlyCredit : 0), 0);
    return Math.max(0, Math.ceil((rules.dayWinAt * due.length - credit) / 100));
  };

  const streaks = (state, today) => {
    const first = firstDate(state), days = new Map(), runs = [];
    if (!first || first > today) return { current: 0, today: 'rest', left: 0, best: null, runs, days };
    const byDay = new Map();
    for (const s of sessionsBetween(state, first, today, today)) { if (!byDay.has(s.date)) byDay.set(s.date, []); byDay.get(s.date).push(s); }
    let run = null;
    for (let d = first; d <= today; d = addDays(d, 1)) {
      const r = dayResult(state, byDay.get(d) || [], d, today);
      days.set(d, r);
      if (r === 'win') { if (!run) { run = { from: d, to: d, length: 0 }; runs.push(run); } run.length++; run.to = d; }
      else if (r === 'loss') run = null;
    }
    const best = runs.reduce((a, r) => (!a || r.length > a.length ? r : a), null);
    return { current: run ? run.length : 0, run, today: days.get(today), left: stillNeeded(state, byDay.get(today) || [], today), best, runs, days };
  };

  /* Finished weeks in a row at the winning score or above. Weeks with no score are skipped. */
  const weekStreak = (weeks) => {
    let current = 0, best = 0;
    for (const w of weeks) if (w.final && w.counted) { current = w.wins ? current + 1 : 0; best = Math.max(best, current); }
    return { current, best };
  };

  /* How many sessions in a row were Done or Partly done. Excused sessions and
     days off do not break the run. */
  const runLength = (state, task, today) => taskRun(state, task, today).current;
  const taskRun = (state, task, today) => {
    const from = task.segments[0].from;
    const logDates = Object.keys(state.logs[task.id] || {});
    const start = logDates.reduce((a, b) => (b < a ? b : a), from);
    const list = taskSessions(state, task, start, today, today).sort((a, b) => a.date.localeCompare(b.date) || a.orig.localeCompare(b.orig));
    let current = 0, best = 0;
    for (const s of list) {
      if (s.off || s.status === 'excused' || s.status === 'open') continue;
      current = s.status === 'done' || s.status === 'partly' ? current + 1 : 0;
      best = Math.max(best, current);
    }
    return { current, best };
  };

  /* ---------- Makeups ----------
     Runs on every open and after every change. Safe to run any number of times:
     the makeup is filed under its week, so there is one slot and it is reused. */
  const makeupCandidates = (state, sourceWeek, today) => {
    const w = weekScore(state, sourceWeek, today);
    if (!state.settings.makeupOn || !w.final || !w.needsMakeup) return [];
    const byTask = new Map();
    for (const s of w.sessions) {
      if (s.status !== 'missed' || s.off || !s.task.makeup) continue;
      if (isPaused(s.task, today) || isStopped(s.task, today)) continue;
      const e = byTask.get(s.taskId) || { task: s.task, misses: 0, first: s };
      e.misses++;
      byTask.set(s.taskId, e);
    }
    return [...byTask.values()].sort((a, b) => b.misses - a.misses || a.first.date.localeCompare(b.first.date) || a.task.id.localeCompare(b.task.id));
  };

  const pickMakeupDay = (state, week, task, today) => {
    const end = addDays(week, 6);
    const options = [];
    for (let d = maxDate(week, today); d <= end; d = addDays(d, 1)) {
      if (!state.settings.makeupDays.includes(dow(d)) || state.daysOff[d]) continue;
      const due = sessionsBetween(state, d, d, today).filter((s) => s.kind === 'task');
      options.push({ d, same: due.some((s) => s.taskId === task.id) ? 1 : 0, today: d === today ? 1 : 0, load: due.length });
    }
    // A day without this task already on it, with some notice, and as little else as possible.
    options.sort((a, b) => a.same - b.same || a.today - b.today || a.load - b.load || a.d.localeCompare(b.d));
    return options.length ? options[0].d : null;
  };

  const reconcile = (state, today) => {
    const before = JSON.stringify(state.makeups);
    const thisWeek = weekOf(today);

    for (const week of Object.keys(state.makeups)) {
      const m = state.makeups[week];
      if (!getTask(state, m.taskId)) { delete state.makeups[week]; continue; }
      if (m.log) continue; // you already recorded it, so it stays
      const cands = makeupCandidates(state, addDays(week, -7), today);
      if (week < thisWeek) {
        // Past week, never logged: it has no effect on any score. Keep it only if it was still owed.
        const w = weekScore(state, addDays(week, -7), today);
        if (!w.needsMakeup) delete state.makeups[week];
        continue;
      }
      if (!cands.some((c) => c.task.id === m.taskId)) { delete state.makeups[week]; continue; }
      const blocked = m.date >= today && !m.moved && (!state.settings.makeupDays.includes(dow(m.date)) || state.daysOff[m.date]);
      if (blocked) delete state.makeups[week];
    }

    if (!state.makeups[thisWeek]) {
      const best = makeupCandidates(state, addDays(thisWeek, -7), today)[0];
      const day = best && pickMakeupDay(state, thisWeek, best.task, today);
      if (best && day) {
        const seg = segmentAt(best.task, today) || lastSegment(best.task);
        const short = state.settings.makeupMinutes;
        state.makeups[thisWeek] = {
          taskId: best.task.id,
          missedDate: best.first.date,
          date: day,
          slot: seg.slot,
          minutes: seg.minutes ? Math.min(seg.minutes, short) : short,
          moved: false,
          log: null
        };
      }
    }
    return JSON.stringify(state.makeups) !== before;
  };

  /* ---------- Actions ---------- */
  const cleanReason = (s) => String(s).trim().replace(/\s+/g, ' ').slice(0, 60);

  const setLog = (state, key, patch, today, at) => {
    const s = findSession(state, key, today);
    if (!s) return false;
    if (s.date > today && patch && patch.status && patch.status !== 'excused') return false; // only Excused can be set ahead of time
    const next = patch === null ? null : {
      status: (patch.status || (s.log && s.log.status)),
      reasons: patch.reasons || (s.log ? s.log.reasons : []),
      note: patch.note !== undefined ? String(patch.note).slice(0, 500) : s.log ? s.log.note : '',
      at: at || new Date().toISOString()
    };
    if (next && !STATUSES.includes(next.status)) return false;
    if (s.kind === 'makeup') state.makeups[s.week].log = next;
    else {
      state.logs[s.taskId] = state.logs[s.taskId] || {};
      if (next) state.logs[s.taskId][s.orig] = next;
      else delete state.logs[s.taskId][s.orig];
    }
    return true;
  };

  const makeTask = (f) => ({
    id: f.id || newId('t'),
    name: String(f.name).trim().slice(0, 80),
    icon: f.icon || 'star',
    makeup: f.makeup !== false,
    segments: [{ from: f.start, rule: ruleFrom(f), slot: f.slot || 'any', minutes: f.minutes || null }],
    pauses: [],
    moves: {}
  });

  const ruleFrom = (f) => {
    if (f.repeat === 'once') return { type: 'once', date: f.start };
    if (f.repeat === 'daily') return { type: 'daily' };
    if (f.repeat === 'weekdays') return { type: 'weekdays', days: [...new Set(f.days)].sort() };
    return { type: 'interval', every: Math.max(2, Math.min(60, Math.round(f.every) || 2)), anchor: f.start };
  };

  /* Replace the schedule from a date on. Earlier days are untouched. */
  const changeFuture = (state, task, from, patch) => {
    const base = segmentAt(task, from) || task.segments[0];
    task.segments = task.segments.filter((s) => s.from < from);
    task.segments.push({ ...base, ...patch, from });
    if ('rule' in patch) { // one-off moves planned under the old repeat no longer apply
      const logs = state.logs[task.id] || {};
      for (const orig of Object.keys(task.moves)) if (orig >= from && !logs[orig]) delete task.moves[orig];
    }
  };

  const moveSession = (state, key, date, slot, today) => {
    const s = findSession(state, key, today);
    if (!s || s.log || s.date < today || date < today) return false; // a day that is over cannot be moved away
    if (s.kind === 'makeup') {
      if (weekOf(date) !== s.week) return false; // stays in its own week, so makeups cannot pile up
      Object.assign(state.makeups[s.week], { date, slot: slot || s.slot, moved: true });
      return true;
    }
    if (isPaused(s.task, date)) return false;
    const seg = segmentAt(s.task, s.orig);
    if (date === s.orig && (!slot || slot === seg.slot)) delete s.task.moves[s.orig];
    else s.task.moves[s.orig] = { date, slot: slot && slot !== seg.slot ? slot : null };
    return true;
  };

  const pauseTask = (task, from, to) => {
    // Keep the part of any earlier pause that already happened.
    task.pauses = task.pauses.filter((p) => p.from < from).map((p) => (!p.to || p.to >= from ? { from: p.from, to: addDays(from, -1) } : p));
    task.pauses.push({ from, to: to || null });
  };
  const resumeTask = (task, today) => {
    task.pauses = task.pauses.filter((p) => p.from < today).map((p) => (!p.to || p.to >= today ? { from: p.from, to: addDays(today, -1) } : p));
  };
  const stopTask = (state, task, today) => changeFuture(state, task, today, { rule: null });
  const deleteTask = (state, id) => {
    state.tasks = state.tasks.filter((t) => t.id !== id);
    delete state.logs[id];
    for (const w of Object.keys(state.makeups)) if (state.makeups[w].taskId === id) delete state.makeups[w];
  };

  const setRules = (state, patch, today) => {
    const from = weekOf(today);
    const current = rulesFor(state, today);
    const next = { ...current, ...patch, from };
    state.rules = state.rules.filter((r) => r.from < from);
    state.rules.push(next);
  };

  /* ---------- Review and suggestions ---------- */
  const isHelped = (state, reason) => HELPED_REASONS.includes(reason) || state.settings.customHelped.includes(reason);
  const norm = (r) => r.toLowerCase();

  const reasonCounts = (sessions, state) => {
    const map = new Map();
    for (const s of sessions) {
      if (!s.log) continue;
      for (const r of s.log.reasons) {
        const k = norm(r);
        const e = map.get(k) || { reason: r, helped: isHelped(state, r), count: 0, tasks: {} };
        e.count++;
        e.tasks[s.task.name] = (e.tasks[s.task.name] || 0) + 1;
        map.set(k, e);
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  };

  const taskWeek = (w) => {
    const map = new Map();
    for (const s of w.sessions) {
      const e = map.get(s.taskId) || { task: s.task, sessions: [], done: 0, partly: 0, counted: 0 };
      e.sessions.push(s);
      if (!s.off && ['done', 'partly', 'missed', 'unlogged'].includes(s.status)) e.counted++;
      if (!s.off && s.status === 'done') e.done++;
      if (!s.off && s.status === 'partly') e.partly++;
      map.set(s.taskId, e);
    }
    return [...map.values()].map((e) => {
      const credit = e.done * 100 + e.partly * w.rules.partlyCredit;
      return { ...e, rate: e.counted ? credit / e.counted : null, kept: e.counted > 0 && credit >= w.rules.winAt * e.counted };
    }).sort((a, b) => (b.rate === null ? -1 : b.rate) - (a.rate === null ? -1 : a.rate) || a.task.name.localeCompare(b.task.name));
  };

  const reasonKind = (r) => {
    const t = norm(r);
    if (/(sick|unwell|\bill\b|travel|\btrip\b|holiday|weather|rain)/.test(t)) return 'outside'; // rescheduling would not have helped
    if (/(difficult|hard\b|harder|confus|stuck|overwhelm|boring|bored|motivat|too long)/.test(t)) return 'difficult';
    if (/(forgot|forget|didn.?t remember)/.test(t)) return 'forgot';
    if (/(tired|sleep|exhaust|no energy|low energy)/.test(t)) return 'tired';
    return 'busy'; // "too busy", "class ran late", "evening class": the time did not work
  };

  const FALLBACK_SLOT = {
    busy: { evening: 'lunch', afternoon: 'lunch', lunch: 'morning', morning: 'lunch', any: 'morning' },
    forgot: { evening: 'morning', afternoon: 'morning', lunch: 'morning', morning: 'lunch', any: 'morning' },
    tired: { evening: 'morning', afternoon: 'morning', lunch: 'morning', morning: 'lunch', any: 'morning' }
  };

  /* Which time of day actually works for you, from the last eight weeks. */
  const slotRecord = (state, today, until) => {
    const rec = {};
    for (const s of sessionsBetween(state, addDays(until, -55), until, today)) {
      if (s.kind !== 'task' || s.off || s.slot === 'any') continue;
      if (!['done', 'partly', 'missed', 'unlogged'].includes(s.status)) continue;
      const e = (rec[s.slot] = rec[s.slot] || { done: 0, total: 0 });
      e.total++;
      if (s.status === 'done') e.done++;
    }
    return rec;
  };

  const slotWord = { morning: 'the morning', lunch: 'lunch', afternoon: 'the afternoon', evening: 'the evening', any: 'any time' };
  const slotAdj = { morning: 'morning ', lunch: 'lunchtime ', afternoon: 'afternoon ', evening: 'evening ', any: '' };
  const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times');

  /* The first day the current setup applied, looking only at the given parts of it.
     Evidence from before that day is about an older plan, so it is not counted. */
  const setupSince = (task, seg, parts) => {
    const same = (g) => parts.every((k) => JSON.stringify(g[k]) === JSON.stringify(seg[k]));
    let since = seg.from;
    for (let i = task.segments.indexOf(seg) - 1; i >= 0 && same(task.segments[i]); i--) since = task.segments[i].from;
    return since;
  };

  const lighter = (rule) => {
    if (rule.type === 'daily') return (from) => ({ type: 'interval', every: 2, anchor: from });
    if (rule.type === 'interval') return (from) => ({ type: 'interval', every: rule.every + 1, anchor: from });
    return null;
  };

  const suggest = (state, week, today) => {
    const end = addDays(week, 6);
    const until = end < today ? end : today;
    const start = maxDate(addDays(today, 1), addDays(end, 1)); // begins next week, or tomorrow if that week already started
    const from = addDays(end, -(LOOKBACK_DAYS - 1));
    const records = slotRecord(state, today, until);
    const options = [];

    const bestSlot = (current, kind) => {
      const good = Object.entries(records)
        .filter(([slot, e]) => slot !== current && e.total >= 3 && e.done / e.total >= 0.6)
        .sort((a, b) => b[1].done / b[1].total - a[1].done / a[1].total || b[1].total - a[1].total)[0];
      if (good) return { slot: good[0], why: `You finished ${good[1].done} of ${good[1].total} ${slotAdj[good[0]].trim()} sessions in the last 8 weeks.` };
      return { slot: FALLBACK_SLOT[kind][current], why: '' };
    };

    for (const task of state.tasks) {
      const seg = segmentAt(task, today);
      if (!seg || !seg.rule || seg.rule.type === 'once' || isPaused(task, today)) continue;
      if (lastSegment(task) !== seg) continue; // a change is already planned
      const recent = taskSessions(state, task, from, until, today).filter((s) => !s.off).sort((a, b) => a.date.localeCompare(b.date));
      const since = { size: setupSince(task, seg, ['minutes', 'rule']), time: setupSince(task, seg, ['slot', 'rule']), repeat: setupSince(task, seg, ['rule']) };
      const push = (o) => options.push({ taskId: task.id, start, key: [task.id, o.type, o.reason || '', seg.from].join('~'), ...o, count: o.evidence.length });

      // 1. The same reason, three or more times, on sessions set up the way they are now.
      const byReason = new Map();
      for (const s of recent) {
        if (!s.log || s.status === 'done') continue;
        for (const r of s.log.reasons) {
          if (isHelped(state, r)) continue;
          const kind = reasonKind(r);
          if (kind === 'outside' || s.orig < since[kind === 'difficult' ? 'size' : 'time']) continue;
          if (kind !== 'difficult' && s.slot !== seg.slot) continue; // a one-off move to another time of day
          const k = norm(r);
          if (!byReason.has(k)) byReason.set(k, { reason: r, kind, evidence: [] });
          byReason.get(k).evidence.push({ date: s.date, status: s.status });
        }
      }
      for (const { reason, kind, evidence } of byReason.values()) {
        if (evidence.length < REPEAT_COUNT) continue;
        const said = `You marked ${slotAdj[seg.slot]}${task.name} as “${reason}” ${times(evidence.length)} in 4 weeks.`;
        if (kind === 'difficult') {
          if (seg.minutes && seg.minutes > 10) {
            const minutes = Math.max(5, Math.round((seg.minutes * 2) / 3 / 5) * 5);
            push({ type: 'shorter', reason, evidence, said, ask: `Shorten it from ${seg.minutes} to ${minutes} minutes?`, button: `Make it ${minutes} minutes`, change: { minutes } });
          } else if (lighter(seg.rule)) {
            const rule = lighter(seg.rule)(start);
            push({ type: 'lighter', reason, evidence, said, ask: `Do it less often: ${describeRule(rule).toLowerCase()}?`, button: `Change to ${describeRule(rule).toLowerCase()}`, change: { rule } });
          }
          continue;
        }
        // All on one weekday, while other days are part of the plan: move that day only.
        const days = new Set(evidence.map((e) => dow(e.date)));
        if (days.size === 1 && seg.rule.type === 'weekdays' && seg.rule.days.length > 1) {
          const alt = betterDay(state, task, seg, [...days][0], from, until, today);
          if (alt !== null) {
            push(dayMove(task, seg, [...days][0], alt, evidence, `${said} Every time was a ${DAY_NAMES[[...days][0]]}.`, reason));
            continue;
          }
        }
        const best = bestSlot(seg.slot, kind);
        push({
          type: 'slot', reason, evidence, said, why: best.why,
          ask: `Move it to ${slotWord[best.slot]}?`, button: `Move to ${slotWord[best.slot]}`,
          change: { slot: best.slot }
        });
      }

      // 2. One weekday keeps failing while the others go fine, even without reasons.
      if (seg.rule.type === 'weekdays' && seg.rule.days.length > 1) {
        for (const d of seg.rule.days) {
          const mine = recent.filter((s) => dow(s.date) === d && s.orig >= since.repeat && ['done', 'partly', 'missed', 'unlogged'].includes(s.status));
          const rest = recent.filter((s) => dow(s.date) !== d && s.orig >= since.repeat && ['done', 'partly', 'missed', 'unlogged'].includes(s.status));
          const bad = mine.filter((s) => s.status === 'missed' || s.status === 'unlogged');
          const good = rest.filter((s) => s.status === 'done');
          if (bad.length < REPEAT_COUNT || bad.length !== mine.length || !rest.length || good.length / rest.length < 0.6) continue;
          const alt = betterDay(state, task, seg, d, from, until, today);
          if (alt === null) continue;
          const ev = bad.map((s) => ({ date: s.date, status: s.status }));
          push(dayMove(task, seg, d, alt, ev, `${task.name} didn’t happen on the last ${bad.length} ${DAY_NAMES[d]}s. On other days you finished ${good.length} of ${rest.length}.`, ''));
        }
      }

      // 3. Too often overall: under half done across at least six sessions.
      const counted = recent.filter((s) => s.orig >= since.repeat && ['done', 'partly', 'missed', 'unlogged'].includes(s.status));
      const done = counted.filter((s) => s.status === 'done');
      if (counted.length >= 6 && done.length / counted.length < 0.5 && lighter(seg.rule)) {
        const rule = lighter(seg.rule)(start);
        const evidence = counted.filter((s) => s.status !== 'done').map((s) => ({ date: s.date, status: s.status }));
        push({
          type: 'lighter', weak: true, evidence,
          said: `You finished ${done.length} of ${counted.length} ${task.name} sessions in 4 weeks.`,
          ask: `Try ${describeRule(rule).toLowerCase()} instead?`, button: `Change to ${describeRule(rule).toLowerCase()}`, change: { rule }
        });
      }
    }

    // Reasons you wrote beat patterns we noticed; then the most evidence; then the most recent.
    const last = (o) => o.evidence[o.evidence.length - 1].date;
    options.sort((a, b) => (a.reason ? 0 : 1) - (b.reason ? 0 : 1) || (a.weak ? 1 : 0) - (b.weak ? 1 : 0) || b.count - a.count || last(b).localeCompare(last(a)) || a.key.localeCompare(b.key));
    return options.find((o) => (state.dismissed[o.key] || 0) < o.count) || null;
  };

  const betterDay = (state, task, seg, bad, from, until, today) => {
    const load = [0, 0, 0, 0, 0, 0, 0];
    const next = maxDate(today, until);
    for (const s of sessionsBetween(state, addDays(next, 1), addDays(next, 14), today)) load[dow(s.date)]++;
    const free = [1, 2, 3, 4, 5, 6, 0].filter((d) => !seg.rule.days.includes(d));
    if (!free.length) return null;
    const gap = (d) => { const g = Math.abs(d - bad); return Math.min(g, 7 - g); };
    free.sort((a, b) => load[a] - load[b] || gap(a) - gap(b) || a - b);
    return free[0];
  };
  const dayMove = (task, seg, bad, alt, evidence, said, reason) => ({
    type: 'day', reason, evidence, said,
    ask: `Move ${DAY_NAMES[bad]} sessions to ${DAY_NAMES[alt]}?`, button: `Move to ${DAY_NAMES[alt]}`,
    change: { rule: { type: 'weekdays', days: seg.rule.days.filter((d) => d !== bad).concat(alt).sort() } }
  });

  const applySuggestion = (state, week, sug, today) => {
    const task = getTask(state, sug.taskId);
    if (!task || state.applied.some((a) => a.key === sug.key)) return false;
    changeFuture(state, task, sug.start, sug.change);
    state.applied.push({ key: sug.key, week, taskId: task.id, start: sug.start, text: `${task.name}: ${sug.button.charAt(0).toLowerCase() + sug.button.slice(1)}`, date: today });
    return true;
  };

  /* ---------- Backup ---------- */
  const exportText = (state) => JSON.stringify(state, null, 1);

  /* Read a backup. Anything malformed is refused or dropped, never guessed. */
  const parseBackup = (text) => {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error('That isn’t a Questline backup. The text is incomplete or from another app.'); }
    if (!raw || raw.app !== 'questline' || !Array.isArray(raw.tasks)) throw new Error('That isn’t a Questline backup.');
    if (raw.schema > SCHEMA) throw new Error('This backup is from a newer version of Questline. Update the app, then restore it.');
    return normalize(raw);
  };

  const num = (v, lo, hi, def) => (Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : def);
  const str = (v, n, def = '') => (typeof v === 'string' ? v.slice(0, n) : def);
  const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && v !== '__proto__' && v !== 'constructor' && v !== 'prototype';
  const days = (v) => (Array.isArray(v) ? [...new Set(v.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : []);
  const words = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.trim()).map(cleanReason))].slice(0, 200) : []);

  const normLog = (l) => (l && STATUSES.includes(l.status) ? { status: l.status, reasons: words(l.reasons), note: str(l.note, 500), at: str(l.at, 40) } : null);
  const normRule = (r) => {
    if (!r) return null;
    if (r.type === 'once' && isDate(r.date)) return { type: 'once', date: r.date };
    if (r.type === 'daily') return { type: 'daily' };
    if (r.type === 'weekdays' && days(r.days).length) return { type: 'weekdays', days: days(r.days) };
    if (r.type === 'interval' && isDate(r.anchor)) return { type: 'interval', every: num(r.every, 2, 60, 2), anchor: r.anchor };
    return undefined;
  };

  const normalize = (raw) => {
    const s = emptyState();
    const set = raw.settings || {};
    s.rev = num(raw.rev, 0, Number.MAX_SAFE_INTEGER, 0);
    s.sample = raw.sample === true;
    s.settings = {
      xpPerLevel: num(set.xpPerLevel, 10, 10000, 100),
      makeupOn: set.makeupOn !== false,
      makeupMinutes: num(set.makeupMinutes, 5, 120, 15),
      makeupDays: Array.isArray(set.makeupDays) ? days(set.makeupDays) : s.settings.makeupDays,
      theme: ['auto', 'light', 'dark'].includes(set.theme) ? set.theme : 'auto',
      sound: set.sound === true,
      haptics: set.haptics !== false,
      customBlocked: words(set.customBlocked),
      customHelped: words(set.customHelped)
    };
    if (Array.isArray(raw.rules)) {
      const rules = raw.rules.filter((r) => r && isDate(r.from)).map((r) => ({
        from: r.from,
        xpDone: num(r.xpDone, 0, 1000, 10), xpPartly: num(r.xpPartly, 0, 1000, 5), partlyCredit: num(r.partlyCredit, 0, 100, 50),
        dayWinAt: num(r.dayWinAt, 10, 100, 100), winAt: num(r.winAt === undefined ? r.tokenAt : r.winAt, 1, 100, 85), makeupBelow: num(r.makeupBelow, 0, 100, 60)
      })).sort((a, b) => a.from.localeCompare(b.from));
      if (rules.length) s.rules = rules;
    }
    const seenIds = new Set();
    for (const t of raw.tasks) {
      if (!t || !okId(t.id) || seenIds.has(t.id) || !Array.isArray(t.segments)) continue;
      const segments = t.segments.filter((g) => g && isDate(g.from) && normRule(g.rule) !== undefined)
        .map((g) => ({ from: g.from, rule: normRule(g.rule), slot: SLOTS.includes(g.slot) ? g.slot : 'any', minutes: g.minutes ? num(g.minutes, 1, 1440, null) : null }))
        .sort((a, b) => a.from.localeCompare(b.from));
      if (!segments.length) continue;
      seenIds.add(t.id);
      const moves = {};
      for (const [orig, m] of Object.entries(t.moves || {})) if (isDate(orig) && m && isDate(m.date)) moves[orig] = { date: m.date, slot: SLOTS.includes(m.slot) ? m.slot : null };
      s.tasks.push({
        id: t.id, name: str(t.name, 80, 'Task') || 'Task', icon: okId(t.icon) ? t.icon : 'star', makeup: t.makeup !== false, segments, moves,
        pauses: (Array.isArray(t.pauses) ? t.pauses : []).filter((p) => p && isDate(p.from) && (!p.to || isDate(p.to))).map((p) => ({ from: p.from, to: p.to || null }))
      });
      const logs = {};
      for (const [d, l] of Object.entries((raw.logs && raw.logs[t.id]) || {})) { const n = normLog(l); if (isDate(d) && n) logs[d] = n; }
      s.logs[t.id] = logs;
    }
    for (const d of Object.keys(raw.daysOff || {})) if (isDate(d) && raw.daysOff[d]) s.daysOff[d] = true;
    for (const [w, m] of Object.entries(raw.makeups || {})) {
      if (!isDate(w) || weekOf(w) !== w || !m || !seenIds.has(m.taskId) || !isDate(m.date) || weekOf(m.date) !== w) continue;
      s.makeups[w] = {
        taskId: m.taskId, missedDate: isDate(m.missedDate) ? m.missedDate : addDays(w, -7), date: m.date, slot: SLOTS.includes(m.slot) ? m.slot : 'any',
        minutes: num(m.minutes, 1, 1440, 15), moved: m.moved === true, log: normLog(m.log)
      };
    }
    const icon = (v) => (okId(v) ? v : 'star');
    s.rewards = (Array.isArray(raw.rewards) ? raw.rewards : []).filter((r) => r && okId(r.id)).map((r) => ({ id: r.id, name: str(r.name, 80, 'Reward') || 'Reward', icon: icon(r.icon), cost: num(r.cost, 1, 999, 1) }));
    s.redemptions = (Array.isArray(raw.redemptions) ? raw.redemptions : []).filter((r) => r && okId(r.id) && isDate(r.date)).map((r) => ({ id: r.id, rewardId: okId(r.rewardId) ? r.rewardId : '', name: str(r.name, 80, 'Reward'), icon: icon(r.icon), cost: num(r.cost, 1, 999, 1), date: r.date, at: str(r.at, 40) }));
    s.applied = (Array.isArray(raw.applied) ? raw.applied : []).filter((a) => a && isDate(a.week) && isDate(a.start)).map((a) => ({ key: str(a.key, 300), week: a.week, taskId: str(a.taskId, 64), start: a.start, text: str(a.text, 200), date: isDate(a.date) ? a.date : a.week }));
    for (const [k, v] of Object.entries(raw.dismissed || {})) if (k !== '__proto__' && Number.isFinite(v)) s.dismissed[k.slice(0, 300)] = v;
    const seen = raw.seen || {};
    s.seen = { level: num(seen.level, 1, 1e6, 1), resultWeek: isDate(seen.resultWeek) ? seen.resultWeek : null, winDay: isDate(seen.winDay) ? seen.winDay : null };
    s.lastBackup = isDate(raw.lastBackup) ? raw.lastBackup : null;
    return s;
  };

  /* ---------- Sample data ----------
     Builds the example from the brief around today's date. */
  const sampleState = (today) => {
    const s = emptyState();
    s.sample = true;
    const week = weekOf(today);
    const at = (w, d) => addDays(week, -7 * w + d); // w weeks ago, d days after Monday
    const chinese = makeTask({ id: 'sample-chinese', name: 'Chinese practice', icon: 'speech', repeat: 'weekdays', days: [1, 3, 5], start: at(5, 0), slot: 'evening', minutes: 30 });
    const stretch = makeTask({ id: 'sample-stretch', name: 'Stretch', icon: 'run', repeat: 'daily', start: at(5, 0), slot: 'lunch', minutes: 10 });
    // Stretching is paused last week, so last week holds exactly one Done, one Missed and one Excused session.
    stretch.pauses.push({ from: at(1, 0), to: at(1, 6) });
    s.tasks.push(chinese, stretch);
    const log = (t, date, status, ...reasons) => { (s.logs[t.id] = s.logs[t.id] || {})[date] = { status, reasons, note: '', at: date + 'T12:00:00.000Z' }; };
    for (const w of [5, 4, 3, 2]) for (let d = 0; d < 7; d++) log(stretch, at(w, d), w === 3 && d === 5 ? 'missed' : 'done', ...(w === 3 && d === 5 ? ['forgot'] : d % 3 === 0 ? ['had enough time'] : []));
    log(chinese, at(5, 0), 'done'); log(chinese, at(5, 2), 'done', 'had enough time'); log(chinese, at(5, 4), 'done');
    log(chinese, at(4, 0), 'done'); log(chinese, at(4, 2), 'missed', 'too busy'); log(chinese, at(4, 4), 'done', 'good energy');
    log(chinese, at(3, 0), 'partly', 'too busy'); log(chinese, at(3, 2), 'done'); log(chinese, at(3, 4), 'done');
    log(chinese, at(2, 0), 'done', 'planned ahead'); log(chinese, at(2, 2), 'missed', 'too busy'); log(chinese, at(2, 4), 'done');
    log(chinese, at(1, 0), 'done', 'had enough time'); log(chinese, at(1, 2), 'missed', 'class ran late'); log(chinese, at(1, 4), 'excused');
    s.settings.customBlocked.push('class ran late');
    for (let d = week; d < today; d = addDays(d, 1)) { log(stretch, d, 'done'); if (isScheduled(chinese, d)) log(chinese, d, 'done'); }
s.seen.level = xpTotals(s).level;
    reconcile(s, today);
    return s;
  };

  return {
    SCHEMA, STATUSES, SLOTS, SLOT_NAMES, DAY_NAMES, DAY_SHORT, MONTH_SHORT, BLOCKED_REASONS, HELPED_REASONS, DEFAULT_RULES,
    dayNum, fromNum, addDays, diffDays, dow, weekOf, localDate, isDate, fmt, fmtRange, newId,
    emptyState, getTask, ruleHits, segmentAt, lastSegment, isPaused, isStopped, isScheduled, describeRule, ruleFrom,
    taskSessions, sessionsBetween, findSession, rulesFor, weekScore, showScore, outlook, allWeeks, xpFor, xpTotals, runLength, taskRun,
    AVERAGE_WEEKS, colourSteps, colourFor, average, dayResult, streaks, weekStreak,
    reconcile, setLog, makeTask, changeFuture, moveSession, pauseTask, resumeTask, stopTask, deleteTask, setRules, cleanReason,
    isHelped, reasonCounts, taskWeek, suggest, applySuggestion, exportText, parseBackup, normalize, sampleState
  };
});
