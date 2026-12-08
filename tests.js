/* Run with:  node tests.js   (needs Node 18 or newer; not needed to use the app) */
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('./engine.js');

const MON = '2026-11-30', TUE = '2026-12-01', WED = '2026-12-02', THU = '2026-12-03', FRI = '2026-12-04', SAT = '2026-12-05', SUN = '2026-12-06';
const MON2 = '2026-12-07', TUE2 = '2026-12-08', WED2 = '2026-12-09', SUN2 = '2026-12-13', MON3 = '2026-12-14';

const make = (o) => E.makeTask({ name: 'Task', start: MON, repeat: 'daily', slot: 'evening', minutes: 30, ...o });
const stateWith = (...tasks) => { const s = E.emptyState(); s.tasks.push(...tasks); return s; };
const log = (s, t, orig, status, today, reasons = []) => assert.equal(E.setLog(s, t.id + '|' + orig, status === null ? null : { status, reasons }, today || orig), true, `log ${orig} ${status}`);
const due = (s, from, to) => E.sessionsBetween(s, from, to, from).filter((x) => x.kind === 'task').map((x) => x.date);
const reopen = (s, today) => { const t = E.parseBackup(E.exportText(s)); E.reconcile(t, today); return t; }; // what happens each time the app opens
const makeups = (s) => Object.keys(s.makeups).length;

/* The scenario from the brief */
const scenario = () => {
  const t = make({ id: 'chinese', name: 'Chinese practice', repeat: 'weekdays', days: [1, 3, 5] });
  const s = stateWith(t);
  log(s, t, MON, 'done'); log(s, t, WED, 'missed', WED, ['class ran late']); log(s, t, FRI, 'excused');
  return { s, t };
};

test('brief scenario: 1 done + 1 missed + 1 excused = 50%', () => {
  const { s } = scenario();
  const w = E.weekScore(s, MON, MON2);
  assert.equal(E.showScore(w), '50%');
  assert.equal(w.counted, 2);
  assert.equal(w.counts.excused, 1);
  assert.equal(w.final, true);
});

test('brief scenario: exactly one makeup next week, after reopening on every day', () => {
  let { s } = scenario();
  let placed = null;
  for (const day of [MON2, MON2, MON2, TUE2, TUE2, WED2, '2026-12-10', '2026-12-11', '2026-12-12', SUN2, SUN2]) {
    s = reopen(s, day);
    assert.equal(makeups(s), 1, day);
    const extra = E.sessionsBetween(s, MON2, SUN2, day).filter((x) => x.kind === 'makeup');
    assert.equal(extra.length, 1);
    assert.equal(extra[0].task.name, 'Chinese practice');
    assert.equal(extra[0].minutes, 15);
    placed = placed || extra[0].date;
    assert.equal(extra[0].date, placed, 'it stays on the same day');
  }
  assert.equal(E.dow(placed), 2, 'Tuesday: first day without Chinese practice already on it');
});

test('a week does not create a makeup before it is over', () => {
  const { s } = scenario();
  for (const d of [WED, FRI, SUN]) { E.reconcile(s, d); assert.equal(makeups(s), 0); }
});

test('makeup is left out of the weekly score but earns XP', () => {
  const { s, t } = scenario();
  E.reconcile(s, MON2);
  const before = E.weekScore(s, MON2, MON3);
  const xp = E.xpTotals(s).total;
  assert.equal(E.setLog(s, 'makeup|' + MON2, { status: 'missed' }, SUN2), true);
  assert.deepEqual(E.weekScore(s, MON2, MON3).counts, before.counts);
  E.setLog(s, 'makeup|' + MON2, { status: 'done' }, SUN2);
  assert.equal(E.weekScore(s, MON2, MON3).score, before.score);
  assert.equal(E.xpTotals(s).total, xp + 10);
  void t;
});

test('makeups cannot pile up: a missed makeup does not create another', () => {
  const { s, t } = scenario();
  E.reconcile(s, MON2);
  E.setLog(s, 'makeup|' + MON2, { status: 'missed' }, SUN2);
  for (const d of [MON2, WED2, '2026-12-11']) log(s, t, d, 'done', SUN2);
  E.reconcile(s, MON3);
  assert.deepEqual(Object.keys(s.makeups), [MON2]);
});

test('makeups cannot pile up: two bad weeks still give one per week', () => {
  const { s, t } = scenario();
  E.reconcile(s, MON2);
  for (const d of [MON2, WED2, '2026-12-11']) log(s, t, d, 'missed', SUN2);
  E.reconcile(s, MON3); E.reconcile(s, MON3);
  assert.deepEqual(Object.keys(s.makeups).sort(), [MON2, MON3]);
});

test('away for weeks: no backlog of old makeups', () => {
  const { s } = scenario();
  E.reconcile(s, '2027-01-11');
  assert.equal(makeups(s), 0);
});

test('correcting last week removes the makeup; correcting back restores one', () => {
  const { s, t } = scenario();
  E.reconcile(s, MON2);
  log(s, t, WED, 'done', MON2); E.reconcile(s, MON2);
  assert.equal(makeups(s), 0);
  log(s, t, WED, 'missed', MON2); E.reconcile(s, MON2); E.reconcile(s, MON2);
  assert.equal(makeups(s), 1);
});

test('a makeup you already did stays, with its XP, after a correction', () => {
  const { s, t } = scenario();
  E.reconcile(s, MON2);
  E.setLog(s, 'makeup|' + MON2, { status: 'done' }, SUN2);
  log(s, t, WED, 'done', SUN2); E.reconcile(s, SUN2);
  assert.equal(makeups(s), 1);
  assert.equal(E.xpTotals(s).total, 30);
});

test('makeup needs a session marked Missed, not just Unlogged', () => {
  const t = make({ repeat: 'weekdays', days: [1, 3, 5] });
  const s = stateWith(t);
  log(s, t, MON, 'done');
  E.reconcile(s, MON2);
  assert.equal(E.showScore(E.weekScore(s, MON, MON2)), '33.3%');
  assert.equal(makeups(s), 0);
  log(s, t, WED, 'missed', MON2); E.reconcile(s, MON2); // filled in later
  assert.equal(makeups(s), 1);
});

test('makeup respects which tasks qualify and which days are available', () => {
  let { s, t } = scenario();
  t.makeup = false; E.reconcile(s, MON2); assert.equal(makeups(s), 0);
  t.makeup = true; s.settings.makeupDays = [6]; E.reconcile(s, MON2);
  assert.equal(s.makeups[MON2].date, '2026-12-12');
  s.settings.makeupDays = [0]; E.reconcile(s, MON2);
  assert.equal(s.makeups[MON2].date, SUN2);
  s.settings.makeupDays = []; E.reconcile(s, MON2); assert.equal(makeups(s), 0);
  s.settings.makeupDays = [1]; E.reconcile(s, TUE2); assert.equal(makeups(s), 0, 'Monday is gone by Tuesday');
  s.settings.makeupDays = [5]; s.settings.makeupOn = false; E.reconcile(s, TUE2); assert.equal(makeups(s), 0);
});

test('makeup can move within its week only', () => {
  const { s } = scenario();
  E.reconcile(s, MON2);
  assert.equal(E.moveSession(s, 'makeup|' + MON2, MON3, null, MON2), false);
  assert.equal(E.moveSession(s, 'makeup|' + MON2, SUN2, null, MON2), true);
  E.reconcile(s, TUE2); E.reconcile(s, WED2);
  assert.equal(s.makeups[MON2].date, SUN2);
});

test('exactly 60% gives no makeup; just under does', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  const days = [MON, TUE, WED, THU, FRI];
  s.daysOff[SAT] = s.daysOff[SUN] = true;
  ['done', 'done', 'done', 'missed', 'missed'].forEach((x, i) => log(s, t, days[i], x));
  E.reconcile(s, MON2);
  assert.equal(E.showScore(E.weekScore(s, MON, MON2)), '60%'); assert.equal(makeups(s), 0);
  log(s, t, WED, 'partly', MON2); E.reconcile(s, MON2);
  assert.equal(E.showScore(E.weekScore(s, MON, MON2)), '50%'); assert.equal(makeups(s), 1);
});

/* Recurring dates */
test('once, daily, weekdays, every few days', () => {
  assert.deepEqual(due(stateWith(make({ repeat: 'once', start: WED })), MON, SUN2), [WED]);
  assert.equal(due(stateWith(make({ repeat: 'daily', start: WED })), MON, SUN2).length, 12);
  assert.deepEqual(due(stateWith(make({ repeat: 'weekdays', days: [1, 5, 0] })), MON, SUN), [MON, FRI, SUN]);
  assert.deepEqual(due(stateWith(make({ repeat: 'interval', every: 2, start: TUE })), MON, SUN2), [TUE, THU, SAT, MON2, WED2, '2026-12-11', SUN2]);
  assert.deepEqual(due(stateWith(make({ repeat: 'interval', every: 3, start: '2026-12-30' })), '2026-12-28', '2027-01-06'), ['2026-12-30', '2027-01-02', '2027-01-05']);
});

test('repeats cross leap days, year ends and clock changes without drifting', () => {
  const leap = due(stateWith(make({ repeat: 'interval', every: 2, start: '2028-02-25' })), '2028-02-25', '2028-03-06');
  assert.deepEqual(leap, ['2028-02-25', '2028-02-27', '2028-02-29', '2028-03-02', '2028-03-04', '2028-03-06']);
  const long = due(stateWith(make({ repeat: 'interval', every: 2, start: '2026-01-01' })), '2026-01-01', '2028-12-31');
  for (let i = 1; i < long.length; i++) assert.equal(E.diffDays(long[i], long[i - 1]), 2);
  assert.equal(E.dow('2026-12-08'), 2);
  assert.equal(E.weekOf('2027-01-01'), '2026-12-28');
  assert.equal(E.weekOf('2026-12-06'), '2026-11-30');
});

test('only days when the task was due are scored', () => {
  const t = make({ repeat: 'interval', every: 3, start: MON }), s = stateWith(t);
  log(s, t, MON, 'done'); log(s, t, THU, 'done'); log(s, t, SUN, 'done');
  const w = E.weekScore(s, MON, MON2);
  assert.equal(w.counted, 3); assert.equal(E.showScore(w), '100%');
});

test('untouched tasks count only after the day ends', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  log(s, t, MON, 'done');
  assert.equal(E.weekScore(s, MON, TUE).score, 100);
  assert.equal(E.findSession(s, t.id + '|' + TUE, TUE).status, 'open');
  assert.equal(E.findSession(s, t.id + '|' + TUE, WED).status, 'unlogged');
  assert.equal(E.weekScore(s, MON, WED).score, 50);
  log(s, t, TUE, 'done', WED); // filled in later
  assert.equal(E.weekScore(s, MON, WED).score, 100);
});

/* Calendar changes */
test('moving one session moves only that one, and scores it in its new week', () => {
  const t = make({ repeat: 'weekdays', days: [1, 3, 5] }), s = stateWith(t);
  assert.equal(E.moveSession(s, t.id + '|' + FRI, TUE2, 'lunch', WED), true);
  assert.deepEqual(due(s, MON, SUN), [MON, WED]);
  assert.deepEqual(due(s, MON2, SUN2), [MON2, TUE2, WED2, '2026-12-11']);
  const moved = E.findSession(s, t.id + '|' + FRI, WED);
  assert.equal(moved.date, TUE2); assert.equal(moved.slot, 'lunch');
  log(s, t, FRI, 'done', TUE2);
  assert.equal(E.weekScore(s, MON2, MON3).counts.done, 1);
  assert.equal(E.moveSession(s, t.id + '|' + MON, TUE2, null, WED), false, 'a day that is over cannot be moved away');
});

test('changing future sessions leaves the past and existing entries alone', () => {
  const t = make({ repeat: 'weekdays', days: [1, 3, 5] }), s = stateWith(t);
  log(s, t, MON, 'done'); log(s, t, WED, 'done');
  E.changeFuture(s, t, WED, { rule: E.ruleFrom({ repeat: 'weekdays', days: [2, 4] }) });
  assert.deepEqual(due(s, MON, SUN), [MON, WED, THU]);
  assert.deepEqual(due(s, MON2, SUN2), [TUE2, '2026-12-10']);
  assert.equal(E.xpTotals(s).total, 20);
});

test('pause hides sessions, resume brings them back, past pauses are kept', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  E.pauseTask(t, WED, FRI);
  assert.deepEqual(due(s, MON, SUN), [MON, TUE, SAT, SUN]);
  E.pauseTask(t, THU, null);
  assert.deepEqual(due(s, MON, SUN2), [MON, TUE]);
  E.resumeTask(t, SAT);
  assert.deepEqual(due(s, MON, SUN), [MON, TUE, SAT, SUN]);
});

test('days off are not scored and give no penalty', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  for (const d of [TUE, WED, THU, FRI, SAT, SUN]) s.daysOff[d] = true;
  log(s, t, MON, 'done');
  const w = E.weekScore(s, MON, MON2);
  assert.equal(w.counted, 1); assert.equal(w.score, 100);
});

test('stopping a task keeps its history; deleting removes it', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  log(s, t, MON, 'done');
  E.stopTask(s, t, TUE);
  assert.deepEqual(due(s, MON, SUN2), [MON]); assert.equal(E.xpTotals(s).total, 10);
  E.deleteTask(s, t.id);
  assert.equal(E.xpTotals(s).total, 0); assert.deepEqual(due(s, MON, SUN2), []);
});

/* XP, levels, winning weeks */
test('XP and levels follow corrections and never double', () => {
  const t = make({ repeat: 'daily', start: '2026-11-01' }), s = stateWith(t);
  for (let i = 0; i < 10; i++) log(s, t, E.addDays('2026-11-01', i), 'done', MON);
  assert.deepEqual([E.xpTotals(s).total, E.xpTotals(s).level], [100, 2]);
  for (let i = 0; i < 5; i++) log(s, t, '2026-11-01', 'done', MON);
  assert.equal(E.xpTotals(s).total, 100);
  log(s, t, '2026-11-01', 'partly', MON);
  assert.deepEqual([E.xpTotals(s).total, E.xpTotals(s).level, E.xpTotals(s).into], [95, 1, 95]);
  log(s, t, '2026-11-01', null, MON);
  assert.equal(E.xpTotals(s).total, 90);
});

test('exactly 85% is a winning week; 84.6% is not and is not shown as 85%', () => {
  const build = (done, partly, missed) => {
    const s = E.emptyState();
    for (let i = 0; i < done + partly + missed; i++) { const t = make({ id: 'q' + i, repeat: 'once', start: WED }); s.tasks.push(t); log(s, t, WED, i < done ? 'done' : i < done + partly ? 'partly' : 'missed'); }
    return E.weekScore(s, MON, MON2);
  };
  assert.equal(build(8, 1, 1).wins, true); assert.equal(E.showScore(build(8, 1, 1)), '85%');
  assert.equal(build(11, 0, 2).wins, false); assert.equal(E.showScore(build(11, 0, 2)), '84.6%');
});

test('weeks with nothing to score are neither a win nor a makeup', () => {
  const t = make({ repeat: 'once', start: WED }), s = stateWith(t);
  log(s, t, WED, 'excused'); E.reconcile(s, MON2);
  const w = E.weekScore(s, MON, MON2);
  assert.equal(w.score, null); assert.equal(w.wins, false); assert.equal(makeups(s), 0);
});

/* Win streaks */
test('a streak grows by one for each day with everything done', () => {
  const t = make({ repeat: 'daily' }), u = make({ repeat: 'daily' }), s = stateWith(t, u);
  assert.deepEqual([E.streaks(s, MON).current, E.streaks(s, MON).today, E.streaks(s, MON).left], [0, 'open', 2]);
  log(s, t, MON, 'done');
  assert.deepEqual([E.streaks(s, MON).current, E.streaks(s, MON).left], [0, 1]);
  log(s, u, MON, 'done');
  assert.deepEqual([E.streaks(s, MON).current, E.streaks(s, MON).today], [1, 'win']);
  assert.deepEqual([E.streaks(s, TUE).current, E.streaks(s, TUE).today], [1, 'open'], 'an unfinished today does not break it');
  log(s, t, TUE, 'done'); log(s, u, TUE, 'done');
  for (let i = 0; i < 5; i++) assert.equal(E.streaks(reopen(s, TUE), TUE).current, 2, 'reopening does not add days');
  log(s, u, WED, 'missed');
  assert.deepEqual([E.streaks(s, WED).current, E.streaks(s, WED).today], [0, 'loss']);
  assert.deepEqual(E.streaks(s, WED).best, { from: MON, to: TUE, length: 2 });
});

test('an unlogged or partly done day breaks the streak; filling it in as done repairs it', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  log(s, t, MON, 'done'); log(s, t, WED, 'done');
  assert.equal(E.streaks(s, WED).current, 1);
  log(s, t, TUE, 'partly', WED); assert.equal(E.streaks(s, WED).current, 1);
  log(s, t, TUE, 'done', WED); assert.equal(E.streaks(s, WED).current, 3);
  log(s, t, TUE, null, WED); assert.equal(E.streaks(s, WED).current, 1);
});

test('rest days, excused sessions, days off and pauses neither add nor break', () => {
  const t = make({ repeat: 'weekdays', days: [1, 3, 5] }), s = stateWith(t);
  log(s, t, MON, 'done'); log(s, t, WED, 'excused'); log(s, t, FRI, 'done');
  assert.equal(E.streaks(s, SUN).current, 2);
  assert.equal(E.streaks(s, SUN).today, 'rest');
  s.daysOff[MON2] = true;
  E.pauseTask(t, WED2, '2026-12-11');
  assert.equal(E.streaks(s, SUN2).current, 2);
  log(s, t, MON3, 'done');
  assert.equal(E.streaks(s, MON3).current, 3);
});

test('makeups do not touch the streak', () => {
  const { s } = scenario();
  E.reconcile(s, MON2);
  const before = E.streaks(s, SUN2).days.get(TUE2);
  E.setLog(s, 'makeup|' + MON2, { status: 'missed' }, SUN2);
  assert.equal(E.streaks(s, SUN2).days.get(TUE2), before); assert.equal(before, 'rest');
});

test('the share needed to win a day can be changed, from this week on', () => {
  const ts = [0, 1, 2, 3, 4].map(() => make({ repeat: 'daily' })), s = stateWith(...ts);
  const most = (d) => ts.forEach((t, i) => log(s, t, d, i ? 'done' : 'missed', d));
  most(SUN); most(MON2);
  assert.equal(E.streaks(s, MON2).current, 0);
  E.setRules(s, { dayWinAt: 80 }, MON2);
  assert.equal(E.streaks(s, MON2).current, 1, 'this Monday counts, last Sunday keeps the old rule');
  log(s, ts[1], TUE2, 'done'); log(s, ts[2], TUE2, 'done');
  assert.equal(E.streaks(s, TUE2).left, 2, '4 of 5 are enough');
});

test('winning weeks in a row: only finished weeks count, empty weeks are skipped', () => {
  const t = make({ repeat: 'weekdays', days: [3] }), s = stateWith(t);
  log(s, t, WED, 'done'); E.pauseTask(t, MON2, SUN2); log(s, t, '2026-12-16', 'done');
  assert.deepEqual(E.weekStreak(E.allWeeks(s, '2026-12-18')), { current: 1, best: 1 });
  assert.deepEqual(E.weekStreak(E.allWeeks(s, '2026-12-21')), { current: 2, best: 2 });
  log(s, t, WED, 'missed', '2026-12-21');
  assert.deepEqual(E.weekStreak(E.allWeeks(s, '2026-12-21')), { current: 1, best: 1 });
});

/* Average score and its colour */
test('colours follow the makeup line and the winning line', () => {
  const r = E.DEFAULT_RULES, id = (n) => E.colourFor(n, r).id;
  assert.deepEqual([0, 59.9, 60, 69.9, 70, 84.9, 85, 94.9, 95, 100].map(id), ['red', 'red', 'orange', 'orange', 'yellow', 'yellow', 'green', 'green', 'deep', 'deep']);
  assert.equal(E.colourFor(88, { ...r, winAt: 90 }).id, 'yellow', 'move the winning line and the colour moves with it');
  for (const winAt of [5, 50, 85, 95, 100]) for (const makeupBelow of [0, 40, 80, 95]) for (let n = 0; n <= 100; n += 0.5) if (makeupBelow < winAt) {
    const c = E.colourFor(n, { ...r, winAt, makeupBelow });
    assert.ok(c); if (n >= winAt) assert.ok(c.id === 'green' || c.id === 'deep'); else assert.ok(c.id !== 'green' && c.id !== 'deep'); if (n < makeupBelow) assert.equal(c.id, 'red');
  }
});

test('the average of the brief scenario is 50%, and it follows corrections', () => {
  const { s, t } = scenario();
  const a = E.average(s, SUN);
  assert.deepEqual([a.score, a.text, a.counted, a.colour.id], [50, '50%', 2, 'red']);
  log(s, t, WED, 'done', SUN);
  assert.deepEqual([E.average(s, SUN).text, E.average(s, SUN).colour.id, E.average(s, SUN).next], ['100%', 'deep', null]);
  assert.equal(E.average(E.emptyState(), SUN).score, null);
});

test('the average covers eight weeks, leaves today open, and knows last week’s value', () => {
  const t = make({ repeat: 'daily', start: '2026-10-01' }), s = stateWith(t);
  for (let d = '2026-10-01'; d <= SUN; d = E.addDays(d, 1)) log(s, t, d, d < '2026-10-13' ? 'missed' : 'done', MON2);
  assert.equal(E.average(s, MON2).from, '2026-10-13');
  assert.equal(E.average(s, MON2).score, 100, 'older misses have dropped out');
  assert.ok(E.average(s, MON2, SUN).score < 100, 'a day earlier one still counted');
  assert.equal(E.average(s, MON2).counted, 55, 'today is not counted until it is logged or over');
  log(s, t, MON2, 'done'); assert.equal(E.average(s, MON2).counted, 56);
});

test('"sessions to the next colour" is exactly enough', () => {
  const t = make({ repeat: 'daily', start: '2026-11-09' }), s = stateWith(t);
  for (let i = 0; i < 14; i++) log(s, t, E.addDays('2026-11-09', i), i % 2 ? 'done' : 'missed', MON2);
  E.stopTask(s, t, '2026-11-23');
  const a = E.average(s, MON2);
  assert.equal(a.colour.id, 'red'); assert.equal(a.next.colour.id, 'orange');
  const add = (n) => { const c = E.parseBackup(E.exportText(s)); for (let i = 0; i < n; i++) { const x = make({ id: 'x' + i, repeat: 'once', start: MON2 }); c.tasks.push(x); log(c, x, MON2, 'done'); } return E.average(c, MON2).colour.id; };
  assert.equal(add(a.next.more), 'orange'); assert.equal(add(a.next.more - 1), 'red');
});

test('changing the rules applies from this week and leaves finished weeks alone, also after a backup', () => {
  const t = make({ repeat: 'daily' }); let s = stateWith(t);
  for (const d of [MON, TUE, WED, THU, FRI, SAT]) log(s, t, d, 'done');
  log(s, t, MON2, 'done');
  E.setRules(s, { xpDone: 20, winAt: 95 }, MON2);
  s = reopen(s, MON2);
  assert.equal(E.xpTotals(s).total, 80);
  assert.equal(E.weekScore(s, MON, MON2).wins, true);
  assert.equal(E.rulesFor(s, MON2).winAt, 95);
});

/* The week as a line */
test('the line shows the score after each day and the best score still possible', () => {
  const t = make({ repeat: 'daily' }), s = stateWith(t);
  log(s, t, MON, 'done'); log(s, t, TUE, 'missed'); log(s, t, WED, 'excused');
  const w = E.weekScore(s, MON, THU), o = E.outlook(w, THU);
  assert.deepEqual(o.run, [100, 50, 50, 50, null, null, null]);
  assert.deepEqual(o.can.slice(0, 3), [null, null, null]);
  assert.equal(o.can[6], o.best);
  assert.equal(o.bestText, '83.3%'); // 5 done of 6 that count
  assert.equal(o.bestWins, false); assert.equal(o.bestNeedsMakeup, false);
  for (const d of [THU, FRI, SAT, SUN]) log(s, t, d, 'done', SUN);
  const end = E.weekScore(s, MON, MON2);
  assert.equal(E.showScore(end), '83.3%', 'finishing everything gives exactly the promised score');
  assert.equal(E.outlook(end, MON2).run[6], end.score);
  assert.deepEqual(E.outlook(end, MON2).can, [null, null, null, null, null, null, null]);
});

/* Suggestions */
test('three "evening class" misses suggest moving to lunch; accepting changes the future only, once', () => {
  const t = make({ id: 'study', name: 'Study', repeat: 'weekdays', days: [1, 3, 5] }), s = stateWith(t);
  s.settings.customBlocked.push('evening class');
  log(s, t, MON, 'missed', MON, ['evening class']); log(s, t, WED, 'missed', WED, ['evening class']);
  assert.equal(E.suggest(s, MON, SUN), null, 'two times is not enough');
  log(s, t, FRI, 'missed', FRI, ['evening class']);
  const g = E.suggest(s, MON, SUN);
  assert.equal(g.count, 3); assert.match(g.said, /“evening class” 3 times/); assert.equal(g.change.slot, 'lunch'); assert.equal(g.start, MON2);
  assert.equal(E.lastSegment(t).slot, 'evening', 'nothing changes until you accept');
  assert.equal(E.applySuggestion(s, MON, g, SUN), true);
  assert.equal(E.applySuggestion(s, MON, g, SUN), false);
  assert.equal(E.findSession(s, 'study|' + FRI, SUN).slot, 'evening');
  assert.equal(E.findSession(s, 'study|' + MON2, SUN).slot, 'lunch');
  assert.equal(E.suggest(s, MON, SUN), null);
  assert.equal(E.suggest(s, MON2, WED2), null, 'old evidence is not reused against the new plan');
});

test('"too difficult" shortens; one bad weekday moves that day; "not now" stays quiet until there is more', () => {
  const t = make({ id: 'a', repeat: 'daily', minutes: 60 }), s = stateWith(t);
  for (const d of [MON, TUE, WED]) log(s, t, d, 'partly', d, ['too difficult']);
  const g = E.suggest(s, MON, SUN); assert.deepEqual(g.change, { minutes: 40 });
  s.dismissed[g.key] = g.count;
  const after = E.suggest(s, MON, WED); assert.equal(after, null);
  log(s, t, THU, 'partly', THU, ['too difficult']);
  assert.equal(E.suggest(s, MON, THU).count, 4);

  const b = make({ id: 'b', start: '2026-11-09', repeat: 'weekdays', days: [1, 3, 5] }), s2 = stateWith(b);
  for (let w = 0; w < 4; w++) { const m = E.addDays('2026-11-09', w * 7); log(s2, b, m, 'done', MON2); log(s2, b, E.addDays(m, 2), 'done', MON2); log(s2, b, E.addDays(m, 4), 'missed', MON2, w ? ['too busy'] : []); }
  const h = E.suggest(s2, MON, MON2);
  assert.equal(h.type, 'day'); assert.equal(h.change.rule.days.includes(5), false); assert.equal(h.change.rule.days.length, 3);
  E.applySuggestion(s2, MON, h, MON2);
  assert.equal(E.suggest(s2, MON2, '2026-12-12'), null);
});

test('being sick three times does not suggest a new time', () => {
  const t = make({ repeat: 'weekdays', days: [1, 2, 3] }), s = stateWith(t);
  for (const d of [MON, TUE, WED]) log(s, t, d, 'excused', d, ['sick']);
  assert.equal(E.suggest(s, MON, SUN), null);
});

/* Backup */
test('backup and restore give identical totals; damaged or foreign files are refused', () => {
  const s = E.sampleState(TUE2), r = E.parseBackup(E.exportText(s));
  assert.deepEqual(r, s);
  assert.equal(E.reconcile(r, TUE2), false);
  for (const bad of ['', '{', '[]', 'null', '{"app":"other","tasks":[]}', E.exportText(s).slice(0, 500), JSON.stringify({ ...s, schema: 99 })]) assert.throws(() => E.parseBackup(bad));
});

test('data saved by versions 1 and 2 loads: same history, rewards kept but unused', () => {
  const old = JSON.parse(E.exportText(E.sampleState(TUE2)));
  old.rules = [{ from: '2000-01-03', xpDone: 10, xpPartly: 5, partlyCredit: 50, tokenAt: 90, makeupBelow: 60 }];
  old.rewards = [{ id: 'movie', name: 'Movie night', icon: 'film', cost: 2 }]; old.redemptions = [{ id: 'x1', rewardId: 'movie', name: 'Movie night', icon: 'film', cost: 2, date: MON, at: '' }];
  delete old.seen.winDay;
  const s = E.parseBackup(JSON.stringify(old));
  assert.deepEqual([s.rules[0].winAt, s.rules[0].dayWinAt], [90, 100]);
  assert.equal(s.rewards.length, 1); assert.equal(s.redemptions.length, 1);
  assert.equal(E.xpTotals(s).total, E.xpTotals(E.sampleState(TUE2)).total);
  assert.deepEqual(E.parseBackup(E.exportText(s)), s);
});

test('hostile backup content is dropped', () => {
  const s = E.sampleState(TUE2), raw = JSON.parse(E.exportText(s));
  raw.tasks.push({ id: '"><img src=x onerror=alert(1)>', name: 'x', segments: [{ from: MON, rule: { type: 'daily' } }] }, { id: 'ok1', name: 'x', segments: [{ from: 'never', rule: {} }] }, null);
  raw.logs['sample-chinese']['not-a-date'] = { status: 'done' }; raw.logs['sample-chinese'][MON2] = { status: 'hacked' };
  raw.makeups['2026-12-08'] = { taskId: 'sample-chinese', date: TUE2 }; // not a Monday
  const r = E.parseBackup(JSON.stringify(raw));
  assert.equal(r.tasks.length, 2); assert.equal(makeups(r), 1); assert.equal(r.logs['sample-chinese'][MON2], undefined);
});

/* Random use: 300 simulated users doing random things for ten weeks */
test('random use never breaks the rules', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let run = 0; run < 300; run++) {
    let s = E.emptyState(), today = MON;
    for (let i = 0; i < 3; i++) s.tasks.push(make({ id: 't' + i, repeat: ['daily', 'weekdays', 'interval'][rnd(3)], days: [rnd(7), rnd(7), rnd(7)], every: 2 + rnd(4) }));
    for (let step = 0; step < 120; step++) {
      const list = E.sessionsBetween(s, E.addDays(today, -14), E.addDays(today, 7), today), pick = list[rnd(list.length || 1)], t = s.tasks[rnd(3)];
      switch (rnd(11)) {
        case 0: case 1: case 2: case 3: if (pick) E.setLog(s, pick.key, { status: E.STATUSES[rnd(4)], reasons: [['too busy', 'forgot', 'too difficult'][rnd(3)]] }, today); break;
        case 4: if (pick) E.setLog(s, pick.key, null, today); break;
        case 5: if (pick) E.moveSession(s, pick.key, E.addDays(today, rnd(9)), null, today); break;
        case 6: today = E.addDays(today, 1); break;
        case 7: if (rnd(4) === 0) E.pauseTask(t, today, rnd(2) ? E.addDays(today, rnd(9)) : null); else E.resumeTask(t, today); break;
        case 8: if (rnd(3) === 0) E.changeFuture(s, t, today, { rule: E.ruleFrom({ repeat: ['daily', 'weekdays', 'interval'][rnd(3)], days: [rnd(7), rnd(7)], every: 2 + rnd(3), start: today }) }); else today = E.addDays(today, 1); break;
        case 9: { const g = E.suggest(s, E.weekOf(today), today); if (g) { assert.ok(g.count >= 3 && g.start > today); E.applySuggestion(s, E.weekOf(today), g, today); } break; }
        case 10: { const d = E.addDays(today, rnd(5) - 2); if (s.daysOff[d]) delete s.daysOff[d]; else s.daysOff[d] = true; } break;
      }
      E.reconcile(s, today);
      const saved = E.parseBackup(E.exportText(s)), again = reopen(saved, today);
      assert.deepEqual(again, saved, 'reopening changes nothing');
      assert.deepEqual(again.makeups, s.makeups);
      const k = E.streaks(s, today), list14 = [...k.days].filter(([, r]) => r === 'win' || r === 'loss').map(([, r]) => r);
      assert.equal(k.current, list14.reverse().concat('loss').indexOf('loss'), 'the streak is the wins since the last loss');
      assert.equal(E.streaks(again, today).current, k.current);
      assert.ok(k.current <= (k.best ? k.best.length : 0)); assert.equal(k.runs.reduce((n, r) => n + r.length, 0), list14.filter((r) => r === 'win').length);
      const av = E.average(s, today);
      assert.ok(av.score === null || (av.score >= 0 && av.score <= 100 && av.colour));
      assert.deepEqual(E.average(again, today), av);
      const xp = [...Object.values(s.logs).flatMap((l) => Object.values(l)), ...Object.values(s.makeups).map((m) => m.log).filter(Boolean)].reduce((n, l) => n + (l.status === 'done' ? 10 : l.status === 'partly' ? 5 : 0), 0);
      assert.equal(E.xpTotals(s).total, xp);
      for (const w of E.allWeeks(s, today)) {
        assert.deepEqual({ ...w, sessions: w.sessions.length, makeup: 0 }, { ...E.weekScore(s, w.week, today), sessions: w.sessions.length, makeup: 0 });
        const o = E.outlook(w, today);
        assert.equal(o.run[Math.min(6, E.diffDays(today, w.week))], w.score, 'the line ends at the score');
        assert.ok(o.best === null || w.score === null || o.best >= w.score - 1e-9);
        assert.ok(w.score === null || (w.score >= 0 && w.score <= 100));
        assert.ok(E.sessionsBetween(s, w.week, w.end, today).filter((x) => x.kind === 'makeup').length <= 1);
        assert.equal(new Set(w.sessions.map((x) => x.key)).size, w.sessions.length, 'no session appears twice');
      }
      for (const w of Object.keys(s.makeups)) assert.equal(E.weekOf(s.makeups[w].date), w);
    }
  }
});
