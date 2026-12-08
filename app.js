/*
  Questline screens. This file draws the app and saves your data on this phone.
  All rules (dates, scores, XP, streaks, makeups, suggestions) are in engine.js.
*/
(function () {
  'use strict';
  const E = window.Engine;
  const { icon, mark, PICTURES, guessPicture } = window.Icons;
  const PREVIEW = !!window.QUESTLINE_PREVIEW; // true only in the hosted preview, which cannot save files or work offline
  const KEY = 'questline.v1', KEY_COPY = 'questline.v1.copy', KEY_BROKEN = 'questline.v1.unreadable';

  const $ = (sel, el) => (el || document).querySelector(sel);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const STATUS_NAME = { done: 'Done', partly: 'Partly done', missed: 'Missed', excused: 'Excused', unlogged: 'Unlogged', open: 'Not logged yet', upcoming: 'Planned' };
  const LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  /* ---------- Saving ---------- */
  let canSave = true;
  let loadMessage = '';
  const read = (k) => { try { return localStorage.getItem(k); } catch (e) { canSave = false; return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };

  const load = () => {
    const text = read(KEY);
    if (!text) return E.emptyState();
    try { return E.parseBackup(text); } catch (e) {
      write(KEY_BROKEN, text); // never throw your data away
      try {
        const copy = E.parseBackup(read(KEY_COPY));
        loadMessage = 'Your latest save could not be read, so the last daily copy was loaded. Check your recent entries.';
        return copy;
      } catch (e2) {
        loadMessage = 'Your saved data could not be read. If you have a backup, restore it in Settings.';
        return E.emptyState();
      }
    }
  };

  let S = load();
  let today = E.localDate();
  let savedText = read(KEY);
  let undoText = null;

  let copyDay = null;
  const save = () => {
    if (copyDay !== today && savedText && !loadMessage) { write(KEY_COPY, savedText); copyDay = today; } // a second copy, from before today's first change
    const text = JSON.stringify(S);
    canSave = write(KEY, text);
    savedText = text;
  };

  /* Every change goes through here: newest saved data, apply, check the makeup, save, redraw. */
  const commit = (fn, opts = {}) => {
    const stored = read(KEY);
    if (stored && stored !== savedText) { try { S = E.parseBackup(stored); } catch (e) { /* keep what is on screen */ } }
    const before = JSON.stringify(S);
    if (fn(S) === false) { S = E.parseBackup(before); render(); return false; }
    E.reconcile(S, today);
    const level = E.xpTotals(S).level;
    const up = level > S.seen.level && !opts.silent;
    S.seen.level = Math.max(S.seen.level, level);
    S.rev++;
    const st = streak(), won = st.today === 'win' && S.seen.winDay !== today && !opts.silent;
    if (won) S.seen.winDay = today; // each day is celebrated once
    save();
    undoText = before;
    render({ keepSheet: opts.keepSheet });
    if (up || won) celebrate({ level: up ? level : 0, win: won ? st.current : 0, best: won && st.best.length === st.current && st.runs.length > 1 });
    return true;
  };

  const undo = () => {
    if (!toastState || !toastState.before) return;
    const rev = S.rev;
    S = E.parseBackup(toastState.before);
    S.rev = rev + 1;
    undoText = null;
    save();
    render();
    toast('Undone');
  };

  /* Runs when the app opens, comes back to the screen, or midnight passes. */
  const refresh = () => {
    today = E.localDate();
    const stored = read(KEY);
    if (stored && stored !== savedText) { try { S = E.parseBackup(stored); savedText = stored; } catch (e) { /* keep */ } }
    if (E.reconcile(S, today)) { S.rev++; save(); }
  };

  /* ---------- Motion ----------
     Everything that moves goes through play(), which does nothing when the
     phone is set to reduce motion. */
  const still = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const play = (el, frames, ms = 420, opts = {}) => (el && el.animate && !still.matches ? el.animate(frames, { duration: ms, easing: OUT, ...opts }) : null);
  const ease = (t) => 1 - Math.pow(1 - t, 4);
  const tween = (ms, step, done) => {
    let start = 0, id = 0;
    const frame = (now) => { start = start || now; const t = Math.min(1, (now - start) / ms); step(ease(t)); if (t < 1) id = requestAnimationFrame(frame); else if (done) done(); };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  };

  /* Redraw by changing only what is different. Elements stay in place, so a
     switch slides, a bar grows and a check mark is drawn instead of blinking. */
  const nameOf = (n) => (n.nodeType === 1 ? n.id || n.getAttribute('data-k') : null);
  const patch = (m, n) => {
    if (m.nodeType !== 1) { if (m.data !== n.data) m.data = n.data; return; }
    for (const { name } of [...m.attributes]) if (!n.hasAttribute(name) && !(name === 'open' && m.nodeName === 'DETAILS')) m.removeAttribute(name);
    for (const { name, value } of [...n.attributes]) if (m.getAttribute(name) !== value) m.setAttribute(name, value);
    const typing = m === document.activeElement;
    if (m.nodeName === 'INPUT' && n.hasAttribute('value') && m.value !== n.value && !typing) m.value = n.value;
    if (m.nodeName === 'TEXTAREA') { if (m.defaultValue !== n.defaultValue) { m.defaultValue = n.defaultValue; if (!typing) m.value = n.defaultValue; } return; }
    sync(m, n);
  };
  const sync = (box, next) => {
    const named = new Map();
    for (const c of box.childNodes) { const k = nameOf(c); if (k) named.set(k, c); }
    let cur = box.firstChild;
    for (const n of [...next.childNodes]) {
      const k = nameOf(n);
      let m = k ? named.get(k) : cur && !nameOf(cur) ? cur : null;
      if (m && (m.nodeType !== n.nodeType || m.nodeName !== n.nodeName)) m = null;
      if (!m) { box.insertBefore(n, cur); if (n.nodeType === 1 && n.classList.contains('grow')) unfold(n); continue; }
      if (m === cur) cur = cur.nextSibling; else box.insertBefore(m, cur);
      patch(m, n);
    }
    while (cur) { const x = cur.nextSibling; cur.remove(); cur = x; }
  };
  const redraw = (box, html) => { const t = document.createElement('template'); t.innerHTML = html; sync(box, t.content); };
  const unfold = (el) => requestAnimationFrame(() => { const h = el.offsetHeight; if (h) play(el, [{ height: '0px', marginTop: '-18px', opacity: 0, overflow: 'hidden' }, { height: h + 'px', marginTop: '0px', opacity: 1, overflow: 'hidden' }], 420); });

  /* ---------- Small pieces of screen ---------- */
  const ui = { tab: 'today', drawn: null, month: null, day: null, reviewWeek: null, sheet: null, slide: 0, line: null };
  let weeksCache = { key: '', weeks: [] };
  const weeks = () => {
    const key = S.rev + '|' + today;
    if (weeksCache.key !== key || weeksCache.state !== S) weeksCache = { key, state: S, weeks: E.allWeeks(S, today) };
    return weeksCache.weeks;
  };
  const week = (w) => weeks().find((x) => x.week === w) || E.weekScore(S, w, today);
  let streakCache = { key: '' };
  const streak = () => {
    const key = S.rev + '|' + today;
    if (streakCache.key !== key || streakCache.state !== S) streakCache = { key, state: S, value: E.streaks(S, today) };
    return streakCache.value;
  };
  const days = (n) => plural(n, 'day');
  const screen = (hero, page) => `<div class="hero"><div class="in">${hero}</div></div><div class="page"><div class="in">${page}</div></div>`;
  const dayTitle = (d) => (d === today ? 'Today' : d === E.addDays(today, 1) ? 'Tomorrow' : d === E.addDays(today, -1) ? 'Yesterday' : E.fmt(d));
  const pip = (s, extra = '') => `<i class="pip s-${s} ${extra}"></i>`;

  const sessionMeta = (s) => {
    const bits = [];
    if (s.kind === 'makeup') bits.push('Makeup');
    if (s.minutes) bits.push(s.minutes + ' min');
    if (s.log) {
      const xp = E.xpFor(S, s.status, s.date);
      const head = `<span class="st s-text-${s.status}">${STATUS_NAME[s.status]}${xp ? ' +' + xp + ' XP' : ''}</span>`;
      const why = s.log.reasons.length ? ': ' + esc(s.log.reasons.join(', ')) : '';
      return head + why + (s.log.note ? `<br>${esc(s.log.note)}` : '');
    }
    if (s.status === 'unlogged') bits.push('<span class="st s-text-unlogged">Unlogged</span>');
    if (s.moved) bits.push('moved');
    if (s.kind === 'task' && (s.status === 'open' || s.status === 'upcoming')) {
      const run = E.runLength(S, s.task, today);
      if (run >= 2) bits.push(run + ' in a row');
    }
    if (s.kind === 'makeup') bits.push('not in your score');
    return bits.join(', ');
  };

  const card = (s, opts = {}) => `<li class="card is-${s.status}" data-k="${esc(s.key)}">
      <button type="button" class="open" data-act="session" data-key="${esc(s.key)}">
        ${icon(s.task.icon, 24)}
        <span class="txt"><strong>${esc(s.task.name)}</strong><small>${[opts.slot && s.slot !== 'any' ? E.SLOT_NAMES[s.slot] : '', sessionMeta(s)].filter(Boolean).join(', ')}</small></span>
      </button>
      ${s.date <= today ? `<button type="button" class="tick" data-act="tick" data-key="${esc(s.key)}" aria-pressed="${s.status === 'done'}" aria-label="${s.status === 'done' ? 'Undo done' : 'Mark done'}: ${esc(s.task.name)}">${mark(s.status, 34)}</button>` : ''}
    </li>`;

  const note = ({ pic, title, text, act, data = '' }) => `<button type="button" data-act="${act}" ${data} class="note">${icon(pic, 24)}<span class="txt"><b>${title}</b>${text ? `<span>${text}</span>` : ''}</span></button>`;
  const strip = ({ pic, title, text, act, data = '' }) => `<button type="button" class="note strip" data-k="n-${act}-${pic}" data-act="${act}" ${data}>${icon(pic, 22)}<span class="txt"><b>${title}</b> ${text}</span>${icon('right', 18)}</button>`;

  /* ---------- The week as a line ---------- */
  const LINE_H = 112, LINE_GUTTER = 40;
  const lineW = () => { const w = document.documentElement.clientWidth; return Math.min(600, w) - (w <= 350 ? 32 : 40); };
  const lineX = (i) => ((i + 0.5) * (lineW() - LINE_GUTTER)) / 7;
  const lineY = (v, lo) => 8 + ((100 - v) * (LINE_H - 16)) / (100 - lo);
  const lineLow = (o, w) => ([...o.run, w.rules.makeupBelow].every((v) => v === null || v >= 50) ? 40 : 0); // zoom in while the week is going well

  /* A smooth curve that never rises above or dips below the real values. */
  const curve = (pts) => {
    const n = pts.length, r = (v) => Math.round(v * 100) / 100;
    if (!n) return '';
    let d = `M${r(pts[0][0])} ${r(pts[0][1])}`;
    if (n === 1) return d + 'h0.01';
    const slope = [], m = [];
    for (let i = 0; i < n - 1; i++) slope.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
    for (let i = 0; i < n; i++) m.push(i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i]));
    for (let i = 0; i < n - 1; i++) {
      const h = (pts[i + 1][0] - pts[i][0]) / 3;
      d += `C${r(pts[i][0] + h)} ${r(pts[i][1] + m[i] * h)} ${r(pts[i + 1][0] - h)} ${r(pts[i + 1][1] - m[i + 1] * h)} ${r(pts[i + 1][0])} ${r(pts[i + 1][1])}`;
    }
    return d;
  };
  const lineShape = ({ run, can, lo }) => {
    const solid = run.map((v, i) => (v === null ? null : [lineX(i), lineY(v, lo)])).filter(Boolean);
    const last = run.reduce((a, v, i) => (v === null ? a : i), -1);
    const ahead = can.map((v, i) => (v === null || i <= last ? null : [lineX(i), lineY(v, lo)])).filter(Boolean);
    const end = solid[solid.length - 1], path = curve(solid);
    return { run: path, can: ahead.length ? curve(end ? [end, ...ahead] : ahead) : '', bead: end || null };
  };

  const weekLine = (w) => {
    const o = E.outlook(w, today), W = lineW(), lo = lineLow(o, w), s = lineShape({ ...o, lo });
    ui.line = { run: o.run, can: o.can, lo };
    const rule = (v, cls) => (v > 0 ? `<g class="rule" style="transform:translateY(${lineY(v, lo)}px)"><line class="${cls}" x1="0" x2="${W - LINE_GUTTER}"/><text x="${W}" y="4.5" text-anchor="end">${v}%</text></g>` : '');
    return `<svg class="line" data-line height="${LINE_H}" viewBox="0 0 ${W} ${LINE_H}" aria-hidden="true">${rule(w.rules.winAt, 'goal')}${rule(w.rules.makeupBelow, 'floor')}<path class="can" d="${s.can}"/><path class="run" d="${s.run}"/><circle class="bead" r="${s.bead ? 6 : 0}" cx="${s.bead ? s.bead[0] : 0}" cy="${s.bead ? s.bead[1] : 0}"/></svg>`;
  };

  /* The average now and at one-week steps over the last twelve weeks. */
  const pastLine = () => {
    const pts = [], r = E.rulesFor(S, today);
    for (let i = 12; i >= 0; i--) { const d = E.addDays(today, -7 * i), a = E.average(S, today, d); if (a.score !== null) pts.push({ d, n: a.score, t: a.text }); }
    if (pts.length < 3) return '';
    const W = Math.min(600, document.documentElement.clientWidth) - 44, H = 120, G = 42, low = Math.min(r.makeupBelow, ...pts.map((p) => p.n)) >= 50 ? 40 : 0;
    const y = (n) => 8 + ((100 - n) * (H - 16)) / (100 - low), x = (i) => 7 + (i * (W - G - 14)) / (pts.length - 1), end = pts[pts.length - 1];
    return `<div class="sec"><h3>Where it has been</h3><svg class="past" viewBox="0 0 ${W} ${H}" role="img" aria-label="From ${pts[0].t} on ${E.fmt(pts[0].d, false)} to ${end.t} now">${[r.makeupBelow, r.winAt].filter((v) => v > 0).map((v) => `<line x1="0" x2="${W - G}" y1="${y(v)}" y2="${y(v)}"/><text x="${W}" y="${y(v) + 4.5}" text-anchor="end">${v}%</text>`).join('')}<path d="${curve(pts.map((p, i) => [x(i), y(p.n)]))}"/><circle cx="${x(pts.length - 1)}" cy="${y(end.n)}" r="6"/></svg><p class="ends"><span>${E.fmt(pts[0].d, false)}</span><span style="padding-right:${G}px">Now</span></p></div>`;
  };

  const dayMark = (w, d) => {
    if (S.daysOff[d]) return 'none';
    const due = w.sessions.filter((s) => s.date === d);
    if (!due.length) return 'none';
    if (due.some((s) => s.status === 'open' || s.status === 'upcoming')) return 'upcoming';
    const counted = due.filter((s) => s.status !== 'excused').map((s) => s.status);
    if (!counted.length) return 'excused';
    return counted.every((x) => x === 'done') ? 'done' : counted.every((x) => x === 'missed') ? 'missed' : counted.every((x) => x === 'missed' || x === 'unlogged') ? 'unlogged' : 'partly';
  };
  const weekDays = (w) => `<span class="days">${[0, 1, 2, 3, 4, 5, 6].map((i) => { const d = E.addDays(w.week, i); return `<span class="${d === today ? 'now' : ''}"><em>${LETTER[E.dow(d)]}</em>${pip(dayMark(w, d))}</span>`; }).join('')}</span>`;

  const scoreBig = (w, what) => {
    const t = E.showScore(w);
    return t === null ? `<span class="score none"><b>${w.final ? 'No score' : 'Nothing scored yet'}</b><span class="what">${what}</span></span>` : `<span class="score"><b data-roll="${w.score}" data-text="${t.slice(0, -1)}">${t.slice(0, -1)}<small>%</small></b><span class="what">${what}</span></span>`;
  };

  /* ---------- The circle ----------
     Your average as a ring that fills clockwise from the top. The two notches
     are the makeup line and the winning line. The app takes the ring's colour
     (see "mood" in render). */
  const ring = (a) => {
    const f = a.score === null ? 0 : a.score / 100, r = E.rulesFor(S, today);
    const notch = (v) => (v > 0 && v < 100 ? `<line class="notch" x1="100" x2="100" y1="9" y2="25" style="transform:rotate(${v * 3.6}deg)"/>` : '');
    return `<button type="button" class="dial" data-act="average" aria-label="${a.score === null ? 'Average score: no entries yet' : `Average score ${a.text}`}. See how it’s calculated">
      <svg viewBox="0 0 200 200" aria-hidden="true"><circle class="track" cx="100" cy="100" r="83"/><circle class="level" cx="100" cy="100" r="83" pathLength="1" style="stroke-dasharray:${f} 2;stroke-opacity:${f ? 1 : 0}"/>${notch(r.makeupBelow)}${notch(r.winAt)}<g class="knob" style="transform:rotate(${f * 360}deg)"><circle cx="100" cy="17" r="11"/></g></svg>
      <span class="mid">${a.score === null ? '<b class="nil">No score yet</b><small>Log a session to start</small>' : `<b data-roll="${a.score}" data-text="${a.text.slice(0, -1)}">${a.text.slice(0, -1)}<i>%</i></b><em>average</em><small>last ${E.AVERAGE_WEEKS} weeks</small>`}</span></button>`;
  };

  /* ---------- The chain ----------
     One link per day. A line runs through every day of a streak, rest days included. */
  const chain = (from, count, labels) => {
    const st = streak(), to = E.addDays(from, count - 1), ahead = to > today ? E.sessionsBetween(S, E.addDays(today, 1), to, today) : [];
    const result = (d) => st.days.get(d) || (d > today ? E.dayResult(S, ahead.filter((s) => s.date === d), d, today) : 'rest');
    const runOf = (d) => st.runs.find((r) => d >= r.from && d <= r.to) || (st.run && d > st.run.to && d <= today ? st.run : null);
    const SAY = { win: 'win', loss: 'not a win', rest: 'nothing to score', open: 'still open', ahead: 'planned' };
    let html = '';
    for (let i = 0; i < count; i++) {
      const d = E.addDays(from, i), r = result(d), run = runOf(d);
      const back = run && runOf(E.addDays(d, -1)) === run, on = run && d < today && runOf(E.addDays(d, 1)) === run;
      html += `<span class="lk ${r} ${back ? 'back' : ''} ${on ? 'on' : ''} ${d === today ? 'now' : ''}" role="img" aria-label="${E.DAY_SHORT[E.dow(d)]} ${E.fmt(d, false)}: ${SAY[r]}">${r === 'win' ? '<svg viewBox="0 0 24 24"><path d="M7 12.5l3.4 3.4L17 9"/></svg>' : r === 'loss' ? '<svg viewBox="0 0 24 24"><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/></svg>' : '<i></i>'}</span>`;
    }
    return `<div class="chain">${labels ? [0, 1, 2, 3, 4, 5, 6].map((i) => { const d = E.addDays(from, i); return `<em class="${count === 7 && d === today ? 'now' : ''}" aria-hidden="true">${LETTER[E.dow(d)]}</em>`; }).join('') : ''}${html}</div>`;
  };

  /* ---------- Today ---------- */
  const viewToday = () => {
    const w0 = E.weekOf(today), w = week(w0), xp = E.xpTotals(S), score = E.showScore(w), st = streak(), avg = E.average(S, today);
    const mine = E.sessionsBetween(S, today, today, today);
    const gear = `<button type="button" class="icon-btn" data-act="settings" aria-label="Settings">${icon('settings', 24)}</button>`;

    const notes = [];
    if (!canSave) notes.push(strip({ pic: 'alert', title: 'Your progress isn’t being saved.', text: 'This browser is blocking storage. Copy a backup before you close the app.', act: 'settings', data: 'data-part="backup"' }));
    if (loadMessage) notes.push(strip({ pic: 'alert', title: 'Problem opening your data.', text: esc(loadMessage), act: 'settings', data: 'data-part="backup"' }));
    if (ui.update) notes.push(strip({ pic: 'update', title: 'New version ready.', text: 'Tap to update. Your progress stays.', act: 'update' }));
    if (S.sample) notes.push(strip({ pic: 'idea', title: 'Sample data.', text: 'Tap to clear it.', act: 'ask-fresh' }));
    const last = week(E.addDays(w0, -7));
    if (last.counted && S.seen.resultWeek !== last.week) {
      const mk = w.makeup;
      const text = last.wins ? 'A winning week.' : last.needsMakeup && mk ? `Makeup <span class="nowrap">${E.fmt(mk.date)}</span>.` : last.needsMakeup ? 'No makeup was added.' : 'Tap to review.';
      notes.push(strip({ pic: last.wins ? 'trophy' : 'chart', title: `Last week: ${E.showScore(last)}.`, text, act: 'result', data: `data-week="${last.week}"` }));
    }
    const behind = unloggedRecent();
    if (behind.length) notes.push(strip({ pic: 'unlogged', title: plural(behind.length, 'unlogged session') + '.', text: 'Fill in.', act: 'fill' }));
    const entries = Object.values(S.logs).reduce((n, l) => n + Object.keys(l).length, 0);
    if (!S.sample && entries >= 20 && (!S.lastBackup || E.diffDays(today, S.lastBackup) >= 30)) {
      notes.push(strip({ pic: 'backup', title: 'Back up your progress.', text: S.lastBackup ? `Last backup: ${E.fmt(S.lastBackup)}.` : 'You haven’t made a backup yet.', act: 'settings', data: 'data-part="backup"' }));
    }
    const noteBlock = `<div class="notes">${notes.slice(0, 3).join('')}</div>`;

    if (!S.tasks.length) {
      return screen(`<div class="head"><h1>${E.fmt(today)}</h1>${gear}</div><h2 class="big">What do you want to do without fail?</h2>`,
        `${noteBlock}<section class="empty"><p>Add a task and choose its days. Finish everything due in a day and that day is a win. Wins in a row build your streak, and every session moves your average score.</p>
        <button type="button" class="btn go wide" data-act="new-task">Add your first task</button>
        <button type="button" class="btn wide" data-act="sample">Try it with sample data</button>
        <button type="button" class="plain" data-act="settings" data-part="backup">Restore a backup</button></section>`);
    }

    let body;
    const clear = (pic, text) => `<p class="clear">${icon(pic, 24)}<span>${text}</span></p>`;
    if (S.daysOff[today]) body = clear('rest', 'Day off. Nothing is scored today.') + groups(mine);
    else if (!mine.length) {
      const next = E.sessionsBetween(S, E.addDays(today, 1), E.addDays(today, 60), today)[0];
      body = clear('rest', `Nothing planned today.${next ? ` Next: ${esc(next.task.name)}, ${dayTitle(next.date) === 'Tomorrow' ? 'tomorrow' : E.fmt(next.date)}.` : ''}`);
    } else {
      body = groups(mine);
      if (mine.every((s) => s.log)) body += clear('today', mine.every((s) => s.status === 'done') ? 'All done for today.' : 'Everything is logged for today.');
    }

    const more = st.left === 1 ? 'Finish 1 more session' : `Finish ${st.left} more sessions`;
    const lead = st.today === 'win' ? `Today is a win. ${st.current === 1 ? 'Your streak has started.' : `That’s ${days(st.current)} in a row.`}`
      : st.today === 'open' ? (st.current ? `${more} to make it ${days(st.current + 1)} in a row.` : `${more} to start a streak.`)
        : st.today === 'loss' ? 'Today can’t be a win any more. Your next streak can start tomorrow.'
          : st.current ? `Nothing counts today, so your ${st.current}-day streak is safe.` : '';

    return screen(`<div class="head"><h1>${E.fmt(today)}</h1>${gear}</div>
      <div class="board">${ring(avg)}
        <div class="hud">
          <button type="button" data-act="go" data-tab="streak" aria-label="Win streak: ${days(st.current)}. Open streaks"><b>${icon('flame', 22)}<span id="st-n">${st.current}</span></b><small>day streak</small></button>
          <button type="button" class="wk" data-act="score" data-week="${w0}" aria-label="${score ? `This week: ${score}` : 'This week: no score yet'}. See how it’s calculated"><b>${score || '–'}</b><small>this week</small></button>
          <button type="button" data-act="xp" aria-label="Level ${xp.level}, ${xp.into} of ${xp.per} XP. See how it’s calculated"><b>Level ${xp.level}</b><small>${xp.into} / ${xp.per} XP</small></button>
        </div></div>
      ${chain(w0, 7, true)}`, `${lead ? `<p class="lead" data-k="lead">${lead}</p>` : ''}${noteBlock}${body}`);
  };

  const groups = (list) => E.SLOTS.map((slot) => {
    const items = list.filter((s) => s.slot === slot);
    return items.length ? `<h2 class="slot" data-k="slot-${slot}">${E.SLOT_NAMES[slot]}</h2><ul class="stack" data-k="list-${slot}">${items.map((s) => card(s)).join('')}</ul>` : '';
  }).join('');

  const unloggedRecent = () => E.sessionsBetween(S, E.addDays(today, -14), E.addDays(today, -1), today).filter((s) => s.status === 'unlogged' && !s.off && s.kind === 'task').reverse();

  /* ---------- Calendar ---------- */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const viewCalendar = () => {
    ui.day = ui.day || today;
    ui.month = ui.month || ui.day.slice(0, 7);
    const [y, m] = ui.month.split('-').map(Number);
    const first = ui.month + '-01', start = E.weekOf(first);
    const lastDay = E.addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1);
    const rows = Math.ceil((E.diffDays(lastDay, start) + 1) / 7);
    const all = E.sessionsBetween(S, start, E.addDays(start, rows * 7 - 1), today);
    let html = '';
    for (let r = 0; r < rows; r++) {
      const w0 = E.addDays(start, r * 7);
      html += '<div class="r">';
      for (let i = 0; i < 7; i++) {
        const d = E.addDays(w0, i), list = all.filter((s) => s.date === d);
        const say = `${E.DAY_NAMES[E.dow(d)]} ${E.fmt(d, false)}${S.daysOff[d] ? ', day off' : ''}, ${list.length ? list.map((s) => `${esc(s.task.name)} ${STATUS_NAME[s.status]}`).join(', ') : 'nothing planned'}`;
        html += `<button type="button" class="day ${d.slice(0, 7) !== ui.month ? 'out' : ''} ${d === today ? 'today' : ''} ${d === ui.day ? 'sel' : ''} ${S.daysOff[d] ? 'off' : ''}" data-act="day" data-date="${d}" aria-pressed="${d === ui.day}" aria-label="${say}"><span>${Number(d.slice(8))}</span><span class="pips">${list.slice(0, list.length > 4 ? 3 : 4).map((s) => pip(s.status)).join('')}</span></button>`;
      }
      const w = week(w0), sc = w0 <= today ? E.showScore(w) : null, won = w.final && w.wins;
      html += `<div class="rail">${sc ? `<button type="button" class="${won ? 'tk' : ''}" data-act="score" data-week="${w0}" aria-label="Week of ${E.fmt(w0, false)}: ${sc}${won ? ', winning week' : ''}">${sc}</button>` : ''}</div></div>`;
    }
    const at = E.diffDays(ui.day, start), picked = E.sessionsBetween(S, ui.day, ui.day, today), off = !!S.daysOff[ui.day];
    const sameAsTitle = dayTitle(ui.day) === E.fmt(ui.day);
    return screen(`<div class="head"><h1>${MONTHS[m - 1]} ${y}</h1><span class="row" style="gap:0">
        <button type="button" class="icon-btn" data-act="month" data-by="-1" aria-label="Previous month">${icon('left', 24)}</button>
        <button type="button" class="icon-btn" data-act="month" data-by="1" aria-label="Next month">${icon('right', 24)}</button></span></div>
      <section class="month"><div class="r">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<span class="h">${E.DAY_SHORT[d]}</span>`).join('')}<span class="h" style="text-align:right;padding-right:4px">Score</span></div>
        <div class="grid"><i class="pick" style="--c:${at % 7};--w:${Math.floor(at / 7)}"></i>${html}</div></section>`,
      `<div class="dayhead"><h2 class="h2">${sameAsTitle ? E.fmt(ui.day) : `${dayTitle(ui.day)}, ${E.fmt(ui.day, false)}`}</h2>${ui.day !== today ? `<button type="button" class="plain" data-act="day" data-date="${today}">Back to today</button>` : ''}</div>
      ${picked.length ? `<ul class="stack" data-k="day-${ui.day}">${picked.map((s) => card(s, { slot: true })).join('')}</ul>` : '<p class="dim" data-k="day-empty">Nothing planned.</p>'}
      <div class="row" style="margin-top:20px">
        ${ui.day >= today ? `<button type="button" class="btn" data-act="new-task" data-date="${ui.day}">Add a task</button>` : ''}
        <button type="button" class="btn" data-act="day-off" data-date="${ui.day}" aria-pressed="${off}">${off ? 'Cancel day off' : 'Set day off'}</button>
      </div>
      <button type="button" class="btn wide" data-act="tasks" style="margin-top:10px">See all tasks</button>
      <p class="legend">${['done', 'partly', 'missed', 'excused', 'unlogged', 'upcoming'].map((s) => `<span><span class="s-text-${s}">${pip(s)}</span>${STATUS_NAME[s]}</span>`).join('')}<span><u style="text-underline-offset:3px">90%</u>Winning week</span></p>`);
  };

  /* ---------- Streak ---------- */
  const MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365];
  const viewStreak = () => {
    const st = streak(), ws = E.weekStreak(weeks()), xp = E.xpTotals(S), rule = E.rulesFor(S, today), w0 = E.weekOf(today);
    const from = E.addDays(w0, -28), recent = [...st.days].filter(([d, r]) => d >= from && (r === 'win' || r === 'loss')), won = recent.filter(([, r]) => r === 'win').length;
    const goal = MILESTONES.find((m) => m > st.current) || Math.ceil((st.current + 1) / 100) * 100, done = st.current / goal;
    const top = [...st.runs].sort((a, b) => b.length - a.length || b.to.localeCompare(a.to)).slice(0, 5), longest = top.length ? top[0].length : 1;
    const tasks = S.tasks.filter((t) => !E.isStopped(t, today) && E.lastSegment(t).rule && E.lastSegment(t).rule.type !== 'once').map((t) => ({ t, ...E.taskRun(S, t, today) })).sort((a, b) => b.current - a.current || b.best - a.best || a.t.name.localeCompare(b.t.name));
    const say = !S.tasks.length ? 'Add a task to start one.' : st.today === 'win' ? 'Today is in.' : st.today === 'open' ? `${plural(st.left, 'session')} to go today.` : st.today === 'loss' ? 'It ended today. The next one can start tomorrow.' : 'Nothing counts today, so it’s safe.';
    const stat = (n, label, small) => `<div><b>${n}</b><span>${label}</span>${small ? `<small>${small}</small>` : ''}</div>`;
    return screen(`<div class="head"><h1>Win streak</h1></div>
      <section class="purse"><b data-roll="${st.current}" data-text="${st.current}">${st.current}</b><span class="txt"><strong>${st.current === 1 ? 'day' : 'days'} in a row</strong><br>${say}</span></section>
      ${chain(from, 35, true)}`,
      `<div class="goal"><p><b>${days(goal - st.current)} to a ${goal}-day streak</b></p><span class="bar"><i style="transform:scaleX(${done})"></i></span></div>
      <div class="trio">${stat(st.best ? st.best.length : 0, 'best streak', st.best && st.best.length > 1 ? E.fmtRange(st.best.from, st.best.to) : '')}${stat(recent.length ? `${won}<i>/${recent.length}</i>` : '0', 'days won', 'last 5 weeks')}${stat(ws.current, 'winning weeks', `in a row${ws.best > ws.current ? `, best ${ws.best}` : ''}`)}</div>
      ${tasks.length ? `<h2 class="h2">Each task</h2><ul class="lines">${tasks.map(({ t, current, best }) => `<li data-k="t-${t.id}">${icon(t.icon, 24)}<span class="txt"><b>${esc(t.name)}</b><small>${best > current ? `Best: ${best} in a row` : current > 1 ? 'Your best so far' : 'Done or partly done counts'}</small></span><b class="amt">${current}<small> in a row</small></b></li>`).join('')}</ul>` : ''}
      ${top.length && longest > 1 ? `<h2 class="h2">Longest streaks</h2><ul class="runs">${top.map((r, i) => `<li><span><b>${days(r.length)}</b>${r === st.run ? '<em>now</em>' : ''}<small>${r.length > 1 ? E.fmtRange(r.from, r.to) : E.fmt(r.from)}</small></span><i style="--n:${i};width:${(r.length / longest) * 100}%"></i></li>`).join('')}</ul>` : ''}
      <h2 class="h2">What counts as a win</h2><p>${rule.dayWinAt === 100 ? 'You finish everything due that day.' : `You score ${rule.dayWinAt}% or more of what’s due that day.`} Days with nothing due, excused sessions, days off and pauses don’t break a streak. An unlogged day does, until you fill it in.</p>
      <h2 class="h2">Level ${xp.level}</h2>
      ${note({ pic: 'up', title: `${xp.total} XP in total`, text: `${xp.per - xp.into} XP to level ${xp.level + 1}. Tap to see where it came from.`, act: 'xp' })}`);
  };

  /* ---------- Weekly review ---------- */
  const defaultReviewWeek = () => {
    const w0 = E.weekOf(today), prev = E.addDays(w0, -7);
    return E.dow(today) !== 0 && week(prev).sessions.length ? prev : w0;
  };

  const viewReview = () => {
    const all = weeks(), w0 = E.weekOf(today);
    const cur = ui.reviewWeek || defaultReviewWeek();
    const w = week(cur), score = E.showScore(w), first = all.length ? all[0].week : w0;
    const label = cur === w0 ? 'This week' : cur === E.addDays(w0, -7) ? 'Last week' : 'Week';
    const pager = `<div class="pager"><button type="button" class="icon-btn" data-act="review-week" data-week="${E.addDays(cur, -7)}" data-by="-1" ${cur <= first ? 'disabled' : ''} aria-label="Previous week">${icon('left', 24)}</button><b>${label}<small>${E.fmtRange(cur, w.end)}</small></b><button type="button" class="icon-btn" data-act="review-week" data-week="${E.addDays(cur, 7)}" data-by="1" ${cur >= w0 ? 'disabled' : ''} aria-label="Next week">${icon('right', 24)}</button></div>`;
    const head = `<div class="head"><h1>Weekly review</h1></div>${pager}`;
    if (!w.sessions.length && !w.makeup) return screen(`${head}<h2 class="big" style="font-size:30px;margin:14px 0 18px">No sessions this week</h2>`, `<p>Once you have sessions to look back on, this page shows what you kept up with, what got in the way, and one change to try.</p>${trend(all, cur)}`);

    const mk = S.makeups[E.addDays(cur, 7)], mkTask = mk && E.getTask(S, mk.taskId);
    let pic = 'chart', text;
    if (score === null) text = w.counts.ahead ? 'Nothing has been scored yet.' : 'Every session was excused or on a day off, so there’s no score.';
    else if (!w.final) text = w.wins ? `On track for a winning week. It ends ${E.fmt(w.end)}.` : w.needsMakeup ? `Below ${w.rules.makeupBelow}% for now. The week ends ${E.fmt(w.end)}.` : `${w.rules.winAt}% makes it a winning week. Finish the rest to end at ${E.outlook(w, today).bestText}.`;
    else if (w.wins) { pic = 'trophy'; const n = E.weekStreak(all.filter((x) => x.week <= cur)).current; text = n > 1 ? `A winning week, ${n} in a row.` : 'A winning week.'; }
    else if (w.needsMakeup) text = mkTask ? `Below ${w.rules.makeupBelow}%, so one makeup was added: ${esc(mkTask.name)}, ${mk.minutes} min, <span class="nowrap">${E.fmt(mk.date)}</span>.` : `Below ${w.rules.makeupBelow}%. No makeup was added: it needs a session marked Missed, on a task that qualifies, with a day available.`;
    else text = `Between ${w.rules.makeupBelow}% and ${w.rules.winAt}%: not a winning week, and no makeup.`;

    const rows = E.taskWeek(w), kept = rows.filter((r) => r.kept), rest = rows.filter((r) => !r.kept);
    const taskRow = (r) => `<li class="kept">${icon(r.task.icon, 24)}<span><strong>${esc(r.task.name)}</strong><span class="marks">${r.sessions.map((s) => `<button type="button" data-act="session" data-key="${esc(s.key)}" aria-label="${E.fmt(s.date)}: ${s.off ? 'Day off' : STATUS_NAME[s.status]}">${s.status === 'upcoming' || s.status === 'open' ? pip('upcoming') : mark(s.off ? 'excused' : s.status, 20)}</button>`).join('')}</span></span><span class="r">${r.counted ? `${r.done} of ${r.counted}<small>done${r.partly ? `, ${r.partly} partly` : ''}</small>` : `<small>${r.sessions.some((s) => s.status === 'open' || s.status === 'upcoming') ? 'ahead' : 'not scored'}</small>`}</span></li>`;

    // Reasons: the four weeks ending with this one, so repeats are visible.
    const recent = E.sessionsBetween(S, E.addDays(w.end, -27), w.end, today).filter((s) => s.kind === 'task');
    const counts = E.reasonCounts(recent, S), nowCounts = new Map(E.reasonCounts(w.sessions, S).map((r) => [r.reason.toLowerCase(), r.count]));
    const when = cur === w0 ? 'this week' : cur === E.addDays(w0, -7) ? 'last week' : 'that week';
    const reasonBlock = (title, list) => {
      if (!list.length) return '';
      return `<h2 class="h2 split">${title} <small>Last 4 weeks</small></h2><section>${list.slice(0, 5).map((r) => {
        const names = Object.entries(r.tasks).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${esc(n)}${Object.keys(r.tasks).length > 1 ? ' ' + c : ''}`).join(', ');
        const n = nowCounts.get(r.reason.toLowerCase()) || 0;
        return `<div class="why"><span class="q">${esc(r.reason)}</span><span class="x">${r.count === 1 ? 'once' : r.count + ' times'}</span><small>${names}. ${!n ? `Not ${when}.` : r.count === 1 ? `${when.charAt(0).toUpperCase() + when.slice(1)}.` : n === r.count ? `All ${when}.` : `${n} of them ${when}.`}</small></div>`;
      }).join('')}</section>`;
    };
    const repeated = (a) => a.count > 1 || nowCounts.has(a.reason.toLowerCase());
    const blocked = counts.filter((r) => !r.helped && repeated(r)), helped = counts.filter((r) => r.helped && repeated(r));

    return screen(`${head}<button type="button" class="week" data-act="score" data-week="${cur}" aria-label="${score ? `Score ${score}` : 'No score'}. See how it’s calculated">${scoreBig(w, w.final ? 'Final score. Tap to see how it was worked out.' : 'So far. Tap to see how it’s worked out.')}${weekLine(w)}${weekDays(w)}</button>`,
      `<p class="outcome">${icon(pic, 24)}<span>${text}</span></p>
      ${suggestionBlock(cur)}
      ${kept.length ? `<h2 class="h2">Kept up with</h2><ul>${kept.map(taskRow).join('')}</ul>` : ''}
      ${rest.length ? `<h2 class="h2">${kept.length ? 'Other tasks' : 'Your tasks'}</h2><ul>${rest.map(taskRow).join('')}</ul>` : ''}
      ${blocked.length || helped.length ? '' : '<h2 class="h2">What got in the way</h2><p>No reasons recorded yet. Tap a session to add one.</p>'}
      ${reasonBlock('What got in the way', blocked)}${reasonBlock('What helped', helped)}
      ${trend(all, cur)}`);
  };

  const suggestionBlock = (cur) => {
    if (cur < E.addDays(E.weekOf(today), -7)) return '';
    const applied = S.applied.filter((a) => a.week === cur).pop();
    if (applied) return `<h2 class="h2">One change to try</h2>${note({ pic: 'today', title: esc(applied.text.charAt(0).toUpperCase() + applied.text.slice(1)), text: `Applied. ${applied.start > today ? 'Starts' : 'Started'} ${E.fmt(applied.start)}. Tap to edit the task.`, act: 'edit-task', data: `data-id="${esc(applied.taskId)}"` })}`;
    const g = E.suggest(S, cur, today);
    if (!g) return '<h2 class="h2">One change to try</h2><p>No suggestion yet. When the same reason comes up 3 times on one task within 4 weeks, you’ll see a change to try here.</p>';
    return `<section class="sug"><h2>${icon('idea', 20)}One change to try</h2><p class="ask">${esc(g.ask)}</p>
      <p>${esc(g.said)}${g.why ? ' ' + esc(g.why) : ''}</p>
      <div class="row"><button type="button" class="btn" data-act="apply">${esc(g.button)}</button><button type="button" class="plain" data-act="dismiss">Not now</button></div>
      <p class="fine">Starts ${E.fmt(g.start)}. Earlier days stay as they are.</p>
      <details><summary>See the ${plural(g.evidence.length, 'entry', 'entries')}</summary><ul class="lines">${g.evidence.map((e) => `<li><span class="txt">${E.fmt(e.date)}</span><b>${STATUS_NAME[e.status]}</b></li>`).join('')}</ul></details></section>`;
  };

  const trend = (all, cur) => {
    const list = all.slice(-8), H = 120;
    if (list.filter((w) => w.score !== null).length < 2) return '';
    const r = list[list.length - 1].rules;
    const cols = list.map((w, i) => {
      const [, m, d] = w.week.split('-').map(Number);
      const showMonth = i === 0 || list[i - 1].week.slice(5, 7) !== w.week.slice(5, 7);
      const s = E.showScore(w);
      return `<button type="button" class="col" data-act="review-week" data-week="${w.week}" aria-pressed="${w.week === cur}" aria-label="Week of ${E.fmt(w.week, false)}: ${s || 'no score'}${w.final && w.wins ? ', winning week' : ''}" title="${s || 'No score'}"><span class="plot"><i class="c-${w.score === null ? 'none' : E.colourFor(w.score, w.rules).id}" style="--n:${i};height:${w.score === null ? 0 : w.score}%"></i></span><span>${d}<br>${showMonth ? E.MONTH_SHORT[m - 1] : '&nbsp;'}</span></button>`;
    }).join('');
    const rule = (v) => (v > 0 ? `<hr style="top:${H - (v * H) / 100}px"><em style="top:${H - (v * H) / 100 - 6}px">${v}%</em>` : '');
    return `<h2 class="h2">Weekly scores</h2><div class="bars">${cols}${rule(r.makeupBelow)}${rule(r.winAt)}</div><p class="dim" style="font-size:15px;margin-top:12px">Each bar is a week, named by its Monday. Tap one to open it.</p>`;
  };

  /* ---------- Sheets ---------- */
  const sheetShell = (title, sub, body, foot = '') => `<div class="sheet-head"><div class="t"><h2 id="sheet-title" tabindex="-1">${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button type="button" class="icon-btn" data-act="close" aria-label="Close">${icon('close', 20)}</button></div><div class="sheet-body">${body}</div>${foot ? `<div class="sheet-foot grow" data-k="foot">${foot}</div>` : ''}`;

  const chipRow = (items, act, value, role = '') => `<div class="chips" ${role}>${items.map(([v, label]) => `<button type="button" class="chip" data-act="${act}" data-v="${esc(v)}" aria-pressed="${String(v) === String(value)}">${esc(label)}</button>`).join('')}</div>`;
  const stepper = (name, value, unit = '') => `<span class="step"><button type="button" data-act="step" data-name="${name}" data-by="-1" aria-label="Less">−</button><output class="num">${value}${unit}</output><button type="button" data-act="step" data-name="${name}" data-by="1" aria-label="More">+</button></span>`;
  const toggle = (name, on, label, small = '') => `<div class="setting"><span id="l-${name}">${label}${small ? `<small>${small}</small>` : ''}</span><button type="button" class="switch" role="switch" aria-checked="${on}" aria-labelledby="l-${name}" data-act="toggle" data-name="${name}"></button></div>`;
  const statusButtons = (s, quick) => `<div class="statuses ${quick ? 'quick' : ''}">${E.STATUSES.map((x) => `<button type="button" class="status s-${x}" data-act="status" data-key="${esc(s.key)}" data-v="${x}" aria-pressed="${s.status === x}">${mark(x, quick ? 24 : 28)}${quick && x === 'partly' ? 'Partly' : STATUS_NAME[x]}</button>`).join('')}</div>`;

  const reasonLists = (s) => {
    const merge = (base, extra) => [...new Set([...base, ...extra])];
    const chosen = s.log ? s.log.reasons : [];
    const helped = merge(E.HELPED_REASONS, S.settings.customHelped), blocked = merge(E.BLOCKED_REASONS, S.settings.customBlocked);
    const stray = chosen.filter((r) => !helped.includes(r) && !blocked.includes(r));
    return { helped, blocked: blocked.concat(stray) };
  };
  const reasonChips = (s, list) => `<div class="chips">${list.map((r) => `<button type="button" class="chip" data-act="reason" data-key="${esc(s.key)}" data-v="${esc(r)}" aria-pressed="${!!s.log && s.log.reasons.includes(r)}">${esc(r)}</button>`).join('')}</div>`;

  const SHEETS = {
    session(p) {
      const s = E.findSession(S, p.key, today);
      if (!s) return null;
      const sub = [dayTitle(s.date) === E.fmt(s.date) ? E.fmt(s.date) : `${dayTitle(s.date)}, ${E.fmt(s.date, false)}`, s.slot !== 'any' ? E.SLOT_NAMES[s.slot].toLowerCase() : '', s.minutes ? s.minutes + ' min' : ''].filter(Boolean).join(', ');
      const extra = s.kind === 'makeup' ? `<p>Makeup for the session you missed on ${E.fmt(s.missedDate)}. It earns XP but isn’t part of your weekly score.</p>` : s.moved ? `<p>Moved from ${E.fmt(s.orig)}.</p>` : '';
      let main;
      if (s.date > today) {
        main = `<div class="sec">${s.status === 'excused' ? '<p>Excused ahead of time. It won’t count in your score.</p><button type="button" class="btn" data-act="clear" data-key="' + esc(s.key) + '">Cancel excuse</button>'
          : `<p>You can log this on the day.</p><button type="button" class="btn go" data-act="move-session" data-key="${esc(s.key)}">Move this session</button>${s.kind === 'task' || E.weekOf(today) === s.week ? `<button type="button" class="btn" data-act="do-today" data-key="${esc(s.key)}">Do it today instead</button>` : ''}<button type="button" class="btn" data-act="status" data-key="${esc(s.key)}" data-v="excused">Excuse it</button>`}</div>`;
      } else {
        const L = reasonLists(s), st = s.status;
        const blockedPart = `<div class="sec grow" data-k="blocked"><h3>What got in the way?</h3>${reasonChips(s, L.blocked)}</div>`;
        const helpedPart = `<div class="sec grow" data-k="helped"><h3>What helped?</h3>${reasonChips(s, L.helped)}</div>`;
        main = statusButtons(s) + (s.log ? `${st === 'done' ? helpedPart : st === 'partly' ? blockedPart + helpedPart : blockedPart}
          <form class="sec grow" data-k="own-form" data-form="own-reason" data-key="${esc(s.key)}"><label for="own">In your own words</label><div class="inline"><input id="own" class="field" maxlength="60" autocomplete="off" placeholder="${st === 'done' ? 'e.g. studied with a friend' : 'e.g. class ran late'}"><button class="btn" type="submit">Add</button></div></form>
          <details class="grow" data-k="note" ${s.log.note ? 'open' : ''}><summary>${s.log.note ? 'Note' : 'Add a note'}</summary><textarea id="snote" aria-label="Note" class="field" rows="3" maxlength="500" data-key="${esc(s.key)}">${esc(s.log.note)}</textarea></details>` : '');
      }
      const plan = `<div class="sec" data-k="plan"><h3>Change the plan</h3><div class="chips">
        ${s.date === today && !s.log ? `<button type="button" class="chip" data-act="move-session" data-key="${esc(s.key)}">Move this session</button>` : ''}
        ${s.kind === 'task' ? `<button type="button" class="chip" data-act="edit-task" data-id="${s.taskId}" data-from="${s.date > today ? s.date : ''}">Change future sessions</button><button type="button" class="chip" data-act="pause" data-id="${s.taskId}" data-from="${s.date > today ? s.date : today}">Pause this task</button>` : ''}</div></div>`;
      const foot = s.date <= today && s.log ? '<button type="button" class="btn go wide" data-act="close">Close</button>' : '';
      return sheetShell(esc(s.task.name), sub, extra + main + (s.kind === 'task' || (s.date === today && !s.log) ? plan : ''), foot);
    },

    move(p) {
      const s = E.findSession(S, p.key, today);
      if (!s) return null;
      const end = s.kind === 'makeup' ? E.addDays(s.week, 6) : E.addDays(today, 13);
      const days = [];
      for (let d = today; d <= end; d = E.addDays(d, 1)) days.push(d);
      const usable = (d) => s.kind === 'makeup' || !E.isPaused(s.task, d);
      const chosen = p.date || s.date, slot = p.slot || s.slot;
      return sheetShell(`Move ${esc(s.task.name)}`, `From ${E.fmt(s.date)}. Only this session moves.`,
        `<div class="sec"><h3>New day</h3><div class="daypick">${days.map((d) => `<button type="button" data-act="move-date" data-v="${d}" aria-pressed="${d === chosen}" aria-label="${E.DAY_NAMES[E.dow(d)]} ${E.fmt(d, false)}" ${usable(d) ? '' : 'disabled'}>${E.DAY_SHORT[E.dow(d)]}<b>${Number(d.slice(8))}</b></button>`).join('')}</div>${s.kind === 'makeup' ? '<p>A makeup stays in its own week, so they can’t pile up.</p>' : `<label class="lab" for="mdate" style="margin-top:8px">Or a later date</label><input id="mdate" type="date" class="field" min="${today}" value="${chosen}" data-input="move-date">`}</div>
         <div class="sec"><h3>Time of day</h3>${chipRow(E.SLOTS.map((x) => [x, E.SLOT_NAMES[x]]), 'move-slot', slot)}</div>`,
        `<button type="button" class="btn go wide" data-act="move-save" ${chosen === s.date && slot === s.slot ? 'disabled' : ''}>${chosen === s.date && slot === s.slot ? 'Choose a new day or time' : `Move to ${E.fmt(chosen)}`}</button>`);
    },

    score(p) {
      const w = week(p.week), c = w.counts, score = E.showScore(w), pc = w.rules.partlyCredit / 100;
      const row = (st, n, each) => `<tr class="${n ? '' : 'zero'}"><td>${mark(st, 22)}</td><td>${STATUS_NAME[st]}</td><td class="n num">${n} × ${each}</td><td class="num"><b>${+(n * each).toFixed(2)}</b></td></tr>`;
      const credit = +(w.credit / 100).toFixed(2);
      const left = [c.excused && `${plural(c.excused, 'excused session')}`, c.off && `${plural(c.off, 'session')} on days off`, c.ahead && `${plural(c.ahead, 'session')} still ahead`, w.makeup && 'the makeup session'].filter(Boolean);
      const title = p.week === E.weekOf(today) ? 'This week' : `${E.fmtRange(w.week, w.end)}`;
      const list = w.sessions.concat(w.makeup || []).sort((a, b) => a.date.localeCompare(b.date));
      return sheetShell(`${title}: ${score || 'no score yet'}`, w.final ? 'Final, but corrections still update it.' : `Week ends ${E.fmt(w.end)}.`,
        `<table class="calc"><tbody>${row('done', c.done, 1)}${row('partly', c.partly, pc)}${row('missed', c.missed, 0)}${row('unlogged', c.unlogged, 0)}</tbody></table>
         ${w.counted ? `<p class="sum num">${credit} ÷ ${plural(w.counted, 'session')} = ${score}</p>` : '<p>No session counts yet. A session counts once you log it or its day ends.</p>'}
         ${left.length ? `<p><b>Not counted:</b> ${left.join(', ')}.</p>` : ''}
         <p>${w.rules.winAt}% or higher makes it a winning week. Below ${w.rules.makeupBelow}% adds 1 makeup the next week.</p>
         ${list.length ? `<div class="sec"><h3>Sessions this covers</h3><ul class="lines">${list.map((s) => `<li><button type="button" class="line-btn" data-act="session" data-key="${esc(s.key)}">${mark(s.status, 22)}<span class="txt">${esc(s.task.name)}<small>${E.fmt(s.date)}${s.off ? ', day off' : ''}${s.kind === 'makeup' ? ', makeup' : ''}</small></span><span>${STATUS_NAME[s.status]}</span></button></li>`).join('')}</ul></div>` : ''}`);
    },

    average() {
      const a = E.average(S, today), was = E.average(S, today, E.addDays(today, -7)), steps = E.colourSteps(E.rulesFor(S, today));
      const key = `<div class="sec"><h3>What the colours mean</h3><ul class="bands">${[...steps].reverse().map((c, i, all) => `<li class="${a.colour && a.colour.id === c.id ? 'me' : ''}"><i class="c-${c.id}"></i><b>${c.name}</b><span class="num">${i === 0 ? `${c.from}% or more` : c.from ? `${c.from}% to under ${all[i - 1].from}%` : `under ${all[i - 1].from}%`}</span></li>`).join('')}</ul><p>The colours use your winning week and makeup lines. Change those in Settings and the colours follow.</p></div>`;
      if (a.score === null) return sheetShell('Average score', 'No score yet', `<p>Your first logged session starts it. Every session from the last ${E.AVERAGE_WEEKS} weeks counts.</p>${key}`);
      const diff = was.score === null ? null : Math.round((a.score - was.score) * 10) / 10;
      const change = diff === null ? 'Your first week.' : diff === 0 ? 'The same as a week ago.' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'point' : 'points'} from a week ago.`;
      return sheetShell(`${a.text} average`, change,
        `${a.next ? `<p class="nextup">${icon('up', 22)}<span>About <b>${plural(a.next.more, 'more finished session')}</b> with no misses would turn it ${a.next.colour.name.toLowerCase()} (${a.next.colour.from}%).</span></p>` : ''}
         ${pastLine()}
         <div class="sec"><h3>How it’s calculated</h3><table class="calc"><tbody>${a.groups.map((g) => `<tr><td>${mark(g.status, 22)}</td><td>${STATUS_NAME[g.status]}</td><td class="n num">${g.count} × ${g.each / 100}</td><td class="num"><b>${+((g.count * g.each) / 100).toFixed(2)}</b></td></tr>`).join('')}</tbody></table>
         <p class="sum num">${+(a.credit / 100).toFixed(2)} ÷ ${plural(a.counted, 'session')} = ${a.text}</p>
         <p>Every session since ${E.fmt(a.from)}, scored the same way as a week. Excused sessions, days off and makeups are left out.</p></div>${key}`);
    },

    xp() {
      const x = E.xpTotals(S), r = E.rulesFor(S, today);
      return sheetShell(`Level ${x.level}`, `${x.total} XP in total`,
        `${x.groups.length ? `<table class="calc"><tbody>${x.groups.map((g) => `<tr><td>${mark(g.status, 22)}</td><td>${STATUS_NAME[g.status]}${g.makeup ? ' (makeup)' : ''}</td><td class="n num">${g.count} × ${g.each}</td><td class="num"><b>${g.count * g.each} XP</b></td></tr>`).join('')}</tbody></table>` : '<p>No XP yet. Check off a task to earn some.</p>'}
         <p class="sum num">${x.total} XP = level ${x.level}</p>
         <p>You start at level 1 and gain a level every ${x.per} XP. ${x.per - x.into} XP to go until level ${x.level + 1}.</p>
         <p>Done earns ${r.xpDone} XP and Partly done earns ${r.xpPartly} XP. The total is recounted from your entries every time, so changing an entry changes it too.</p>`);
    },

    fill(p) {
      const list = p.keys.map((k) => E.findSession(S, k, today)).filter(Boolean);
      const left = list.filter((s) => !s.log).length;
      return sheetShell('Fill in what happened', left ? `${plural(left, 'session')} left. Unlogged counts as zero.` : 'All caught up.',
        list.map((s) => `<div class="sec"><h3>${esc(s.task.name)} <span class="dim" style="font-weight:500">${E.fmt(s.date)}</span></h3>${statusButtons(s, true)}${s.log ? `<button type="button" class="plain" style="justify-self:start;padding:4px 0" data-act="session" data-key="${esc(s.key)}">${s.log.reasons.length ? esc(s.log.reasons.join(', ')) : 'Add a reason'}</button>` : ''}</div>`).join(''),
        '<button type="button" class="btn go wide" data-act="close">Close</button>');
    },

    task(p) {
      const f = p.form, edit = !!f.id, t = edit && E.getTask(S, f.id);
      const repeatText = [['daily', 'Every day'], ['other', 'Every other day'], ['weekdays', 'Certain days'], ['every', 'Every few days'], ['once', 'Once']];
      const ok = formRule(f), next = ok ? nextDates(f, 4) : [];
      const past = !edit && ok && f.start < today ? countPast(f) : 0;
      const startLabel = f.repeat === 'once' ? 'Date' : edit && !f.fresh ? 'Change starts' : 'Starts';
      const paused = t && E.isPaused(t, today), planned = t && !paused && t.pauses.some((x) => x.from > today), stopped = t && E.isStopped(t, today);
      return sheetShell(edit ? 'Edit task' : 'New task', edit ? (stopped ? 'This task is stopped. Saving a schedule restarts it.' : f.fresh ? '' : 'Past days keep the schedule they had.' + (E.lastSegment(t).from > today ? ` A change is already planned for ${E.fmt(E.lastSegment(t).from)}. A new schedule replaces it.` : '')) : '',
        `<form class="sec" data-form="task" id="taskform"><label for="tname">What do you want to do?</label><input id="tname" class="field" maxlength="80" autocomplete="off" enterkeyhint="done" value="${esc(f.name)}" placeholder="e.g. Chinese practice" data-input="task-name">${p.err === 'name' ? '<p class="err">Give the task a name.</p>' : ''}</form>
         <div class="sec"><h3>How often?</h3>${chipRow(repeatText, 'f-repeat', f.repeat)}
           ${f.repeat === 'weekdays' ? `<div class="daypick grow" data-k="weekdays">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" data-act="f-day" data-v="${d}" aria-pressed="${f.days.includes(d)}" aria-label="${E.DAY_NAMES[d]}">${E.DAY_SHORT[d]}</button>`).join('')}</div>${p.err === 'days' ? '<p class="err">Choose at least one day.</p>' : ''}` : ''}
           ${f.repeat === 'every' ? `<div class="setting grow" data-k="every"><span>Every ${f.every} days</span>${stepper('every', f.every)}</div>` : ''}</div>
         <div class="sec"><label for="tstart">${startLabel}</label><input id="tstart" type="date" class="field" value="${f.start}" ${edit ? `min="${today}"` : ''} data-input="task-start">
           <p aria-live="polite">${next.length ? `<b>${f.repeat === 'once' ? 'Planned' : 'First dates'}:</b> ${next.map((d) => `<span class="nowrap">${E.fmt(d)}</span>`).join(', ')}` : ''}${past ? `<br>This includes ${plural(past, 'past session')}. ${past === 1 ? 'It shows' : 'They show'} as Unlogged until you fill ${past === 1 ? 'it' : 'them'} in.` : ''}</p></div>
         <div class="sec"><h3>Time of day</h3>${chipRow(E.SLOTS.map((x) => [x, E.SLOT_NAMES[x]]), 'f-slot', f.slot)}</div>
         <div class="sec"><h3>How long?</h3>${chipRow([['', 'No limit'], [10, '10 min'], [15, '15'], [30, '30'], [45, '45'], [60, '60']], 'f-min', f.minutes || '')}<div class="setting"><span>${f.minutes ? `${f.minutes} minutes` : 'Or set your own'}</span>${stepper('minutes', f.minutes || '–')}</div></div>
         <div class="sec"><h3>Icon</h3><div class="icons">${PICTURES.map((i) => `<button type="button" data-act="f-icon" data-v="${i}" aria-pressed="${f.icon === i}" aria-label="${i}">${icon(i, 24)}</button>`).join('')}</div></div>
         ${toggle('f-makeup', f.makeup, 'Can be a makeup', 'If you miss it in a week that ends below your limit, one short session may be added the next week.')}
         ${edit ? `<div class="sec"><h3>More</h3><div class="chips">
            ${paused || planned ? `<button type="button" class="chip" data-act="resume" data-id="${t.id}">${paused ? 'Resume now' : 'Cancel planned pause'}</button>` : ''}${!paused && !stopped ? `<button type="button" class="chip" data-act="pause" data-id="${t.id}" data-from="${today}">Pause</button>` : ''}
            ${!stopped ? `<button type="button" class="chip" data-act="stop" data-id="${t.id}">Stop, keep history</button>` : ''}<button type="button" class="chip" data-act="ask-delete" data-id="${t.id}">Delete</button></div>
            ${p.confirm ? `<p class="err">Delete ${esc(t.name)} and all its entries? Your XP, scores and streaks will be recounted without it.</p><button type="button" class="btn bad" data-act="delete-task" data-id="${t.id}">Delete task and history</button>` : ''}</div>` : ''}`,
        `<button type="submit" form="taskform" class="btn go wide">${edit ? 'Save changes' : 'Add task'}</button>`);
    },

    pause(p) {
      const t = E.getTask(S, p.id);
      if (!t) return null;
      const opts = [['', 'Until I resume it'], [6, '1 week'], [13, '2 weeks'], ['date', 'Until a date']];
      const to = p.len === 'date' ? p.to : p.len === '' ? null : E.addDays(p.from, Number(p.len));
      return sheetShell(`Pause ${esc(t.name)}`, 'Paused days aren’t planned or scored.',
        `<div class="sec"><label for="pfrom">First day paused</label><input id="pfrom" type="date" class="field" min="${today}" value="${p.from}" data-input="pause-from"></div>
         <div class="sec"><h3>How long?</h3>${chipRow(opts, 'pause-len', p.len)}${p.len === 'date' ? `<label class="lab" for="pto">Last day paused</label><input id="pto" type="date" class="field" min="${p.from}" value="${p.to}" data-input="pause-to">` : ''}</div>
         <p>${to ? `Paused ${E.fmt(p.from)} to ${E.fmt(to)}. It comes back on its own.` : `Paused from ${E.fmt(p.from)}. Resume it from “See all tasks” in Calendar.`}</p>`,
        `<button type="button" class="btn go wide" data-act="pause-save">Pause task</button>`);
    },

    tasks() {
      const label = (t) => {
        const seg = E.segmentAt(t, today) || t.segments[0];
        if (E.isStopped(t, today)) return 'Stopped';
        const p = t.pauses.find((x) => x.from <= today && (!x.to || x.to >= today));
        if (p) return p.to ? `Paused until ${E.fmt(p.to)}` : 'Paused';
        const next = E.lastSegment(t) !== seg && seg.from <= today ? `, changes ${E.fmt(E.lastSegment(t).from)}` : '';
        return `${E.describeRule(seg.rule)}${seg.slot !== 'any' ? ', ' + E.SLOT_NAMES[seg.slot].toLowerCase() : ''}${seg.from > today && seg.rule && seg.rule.type !== 'once' ? `, starts ${E.fmt(seg.from)}` : ''}${next}`;
      };
      const order = (t) => (E.isStopped(t, today) ? 2 : E.isPaused(t, today) ? 1 : 0);
      const list = [...S.tasks].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
      return sheetShell('All tasks', plural(list.length, 'task'),
        list.length ? `<ul class="lines">${list.map((t) => `<li><button type="button" class="line-btn" data-act="edit-task" data-id="${t.id}">${icon(t.icon, 24)}<span class="txt"><b>${esc(t.name)}</b><small>${label(t)}</small></span>${icon('right', 18)}</button></li>`).join('')}</ul>` : '<p>No tasks yet.</p>',
        '<button type="button" class="btn go wide" data-act="new-task">Add a task</button>');
    },

    settings(p) {
      const r = E.rulesFor(S, today), st = S.settings;
      const num = (name, label, value, unit, small) => `<div class="setting"><span>${label}${small ? `<small>${small}</small>` : ''}</span>${stepper(name, value, unit)}</div>`;
      const custom = [...st.customBlocked.map((x) => ['customBlocked', x]), ...st.customHelped.map((x) => ['customHelped', x])];
      const b = p.backup || {};
      const installed = window.matchMedia && matchMedia('(display-mode: standalone)').matches;
      return sheetShell('Settings', '',
        `<section class="group" id="part-backup"><h3 class="h2">Backup</h3>
           <p>Everything you enter stays on this phone. Clearing this site’s data in your browser erases it, so keep a backup. ${S.lastBackup ? `Last one: ${E.fmt(S.lastBackup)}.` : 'You haven’t made one yet.'}</p>
           ${PREVIEW ? '<p><b>In this preview, use Copy.</b> Your installed copy can also save a file.</p>' : '<button type="button" class="btn go" data-act="export-file">Save backup file</button>'}
           ${b.saved ? `<p><b>Saved to your downloads</b> as ${esc(b.saved)}. Move a copy off this phone, for example to your email or cloud drive.</p>` : ''}
           <button type="button" class="btn" data-act="export-copy">Copy backup as text</button>
           ${b.text ? `<label class="lab" for="btext">Select all and copy</label><textarea id="btext" class="field" rows="4" readonly>${esc(b.text)}</textarea>` : ''}
           <h3 class="lab" style="margin-top:6px">Restore</h3>
           <label class="btn" style="cursor:pointer">Choose a backup file<input type="file" id="bfile" accept=".json,.txt,application/json,text/plain" class="vh"></label>
           <label class="lab" for="bpaste">Or paste backup text</label><textarea id="bpaste" class="field" rows="2" autocomplete="off" spellcheck="false"></textarea>
           <button type="button" class="btn" data-act="import-paste">Check pasted text</button>
           ${b.err ? `<p class="err">${esc(b.err)}</p>` : ''}
           ${b.ready ? `<div class="sec"><p><b>Backup found:</b> ${b.info}</p><p class="err">Restoring replaces what’s on this phone now.</p><button type="button" class="btn go" data-act="import-go">Restore this backup</button></div>` : ''}</section>

         <section class="group"><h3 class="h2">Score rules</h3>
           ${num('xpDone', 'Done earns', r.xpDone, ' XP')}${num('xpPartly', 'Partly done earns', r.xpPartly, ' XP')}${num('xpPerLevel', 'XP per level', st.xpPerLevel, '')}
           ${num('partlyCredit', 'Partly done counts as', r.partlyCredit, '%', 'of a full session')}${num('dayWinAt', 'Winning day at', r.dayWinAt, '%', r.dayWinAt === 100 ? 'everything due is done' : 'of what’s due')}${num('winAt', 'Winning week at', r.winAt, '%', 'or higher')}${num('makeupBelow', 'Makeup below', r.makeupBelow, '%')}
           <p class="dim" style="font-size:15px">Changes count from this week. Finished weeks keep the rules they were scored with. XP per level applies to all your XP.</p></section>

         <section class="group"><h3 class="h2">Makeups</h3>
           ${toggle('makeupOn', st.makeupOn, 'Add makeup sessions', 'At most one a week')}
           ${st.makeupOn ? `<div class="grow" data-k="mk-more">${num('makeupMinutes', 'Length', st.makeupMinutes, ' min')}<div class="sec"><h3>Days available</h3><div class="daypick">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" data-act="mk-day" data-v="${d}" aria-pressed="${st.makeupDays.includes(d)}" aria-label="${E.DAY_NAMES[d]}">${E.DAY_SHORT[d]}</button>`).join('')}</div></div>
           ${S.tasks.filter((t) => !E.isStopped(t, today)).length ? `<div class="sec"><h3>Tasks that qualify</h3>${S.tasks.filter((t) => !E.isStopped(t, today)).map((t) => toggle('mk:' + t.id, t.makeup, esc(t.name))).join('')}</div>` : ''}</div>` : ''}</section>

         <section class="group"><h3 class="h2">This app</h3>
           <div class="sec"><h3>Colours</h3>${chipRow([['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']], 'theme', st.theme)}</div>
           ${toggle('haptics', st.haptics, 'Vibrate on check-off')}${toggle('sound', st.sound, 'Sounds')}
           ${custom.length ? `<div class="sec"><h3>Your own reasons</h3><ul class="lines">${custom.map(([k, x]) => `<li><span class="txt">${esc(x)}</span><button type="button" class="plain" data-act="drop-reason" data-name="${k}" data-v="${esc(x)}" aria-label="Remove ${esc(x)} from quick choices">Remove</button></li>`).join('')}</ul><p>Removing one hides it from the quick choices. Entries keep it.</p></div>` : ''}
           <button type="button" class="btn" data-act="tasks">See all tasks</button></section>

         <section class="group"><h3 class="h2">On your phone</h3>
           ${PREVIEW ? '<p>This is the preview. It needs a connection and keeps its own data. To move your progress to your installed copy, copy the backup text here and paste it there.</p>'
            : `<p>${installed ? 'Installed.' : 'In Chrome, open the ⋮ menu, tap “Add to Home screen”, then “Install”.'} ${ui.offline ? 'Ready to use offline.' : 'Not ready for offline use yet. Keep this page open with a connection for a few seconds.'}</p>${ui.install && !installed ? '<button type="button" class="btn go" data-act="install">Install on this phone</button>' : ''}`}
           <p>Questline can’t send reminders: that would need a server. Set a daily phone alarm if you want a nudge.</p></section>

         <section class="group"><h3 class="h2">Start over</h3>
           ${p.wipe ? '<p class="err">Erase every task, entry and streak on this phone? Save a backup first if you might want them.</p><button type="button" class="btn bad" data-act="wipe">Erase everything</button>' : '<button type="button" class="btn bad" data-act="ask-wipe">Erase everything</button>'}</section>`);
    },

    fresh() {
      return sheetShell('Start your own plan?', '', '<p>This clears the sample tasks and entries, including anything you added to them.</p>', '<button type="button" class="btn go wide" data-act="wipe">Clear sample and start</button>');
    }
  };

  const dialog = $('#sheet');
  const openSheet = (name, params = {}) => {
    if (toastState) { toastState = null; drawToast(); } // its Undo would also undo what happens in here
    const was = dialog.open ? dialog.offsetHeight : 0;
    ui.sheet = { name, ...params };
    drawSheet(true);
    if (!ui.sheet) return;
    if (!dialog.open) dialog.showModal();
    else { // one sheet turns into the next
      play(dialog, [{ height: was + 'px' }, { height: dialog.offsetHeight + 'px' }], 460);
      play($('.sheet-body', dialog), [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], 360);
    }
    const focus = ui.sheet.focus ? $(ui.sheet.focus, dialog) : $('#sheet-title', dialog);
    if (focus) focus.focus({ preventScroll: !ui.sheet.focus });
  };
  const drawSheet = (fresh) => {
    if (!ui.sheet) return;
    const html = SHEETS[ui.sheet.name](ui.sheet);
    if (html === null) { closeSheet(); return; }
    if (fresh) dialog.innerHTML = html; else redraw(dialog, html);
  };
  const closeSheet = () => { if (dialog.open) dialog.close(); ui.sheet = null; };
  const keepTypedReason = () => { // words typed but not "added" are kept when the sheet closes
    const own = $('#own', dialog), text = own ? own.value : '';
    if (text.trim()) { own.value = ''; addReason(own.closest('form').dataset.key, text, true); }
  };
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    keepTypedReason();
    ui.sheet = null;
    setTimeout(() => { if (!dialog.open) dialog.innerHTML = ''; }, 400); // after it has slid away
    render();
  });
  dialog.addEventListener('mousedown', (e) => { ui.downOnBackdrop = e.target === dialog; });
  dialog.addEventListener('click', (e) => { if (e.target === dialog && ui.downOnBackdrop) closeSheet(); });

  /* Pull the sheet down by its top edge to close it. */
  let pull = null;
  dialog.addEventListener('pointerdown', (e) => { if (e.target.closest('.sheet-head') && !e.target.closest('button')) { pull = { y: e.clientY, t: e.timeStamp, dy: 0 }; e.target.setPointerCapture(e.pointerId); } });
  dialog.addEventListener('pointermove', (e) => { if (!pull) return; pull.dy = Math.max(0, e.clientY - pull.y); dialog.classList.add('drag'); dialog.style.transform = `translateY(${pull.dy}px)`; });
  const letGo = (e) => {
    if (!pull) return;
    const { dy, t } = pull, fast = dy > 24 && dy / Math.max(1, e.timeStamp - t) > 0.5;
    pull = null;
    void dialog.offsetHeight;
    dialog.classList.remove('drag');
    if (e.type === 'pointerup' && (dy > 120 || fast)) closeSheet();
    dialog.style.transform = '';
  };
  dialog.addEventListener('pointerup', letGo);
  dialog.addEventListener('pointercancel', letGo);

  /* ---------- Task form ---------- */
  const blankForm = (start) => ({ name: '', repeat: 'daily', days: [1, 3, 5], every: 3, start: start || today, slot: 'any', minutes: null, icon: 'star', iconPicked: false, makeup: true });
  const formFields = (f) => ({ ...f, repeat: f.repeat === 'other' || f.repeat === 'every' ? 'interval' : f.repeat, every: f.repeat === 'other' ? 2 : f.every });
  const formRule = (f) => (E.isDate(f.start) && !(f.repeat === 'weekdays' && !f.days.length) ? E.ruleFrom(formFields(f)) : null);
  const nextDates = (f, n) => {
    const rule = formRule(f), out = [];
    for (let d = f.start, i = 0; i < 130 && out.length < n; i++, d = E.addDays(d, 1)) if (E.ruleHits(rule, d)) out.push(d);
    return out;
  };
  const countPast = (f) => {
    const rule = formRule(f);
    let n = 0;
    for (let d = f.start; d < today; d = E.addDays(d, 1)) if (E.ruleHits(rule, d)) n++;
    return n;
  };

  const editForm = (t, from) => {
    const hasLogs = Object.keys(S.logs[t.id] || {}).length > 0;
    const firstDay = t.segments[0].from, oneOff = t.segments.length === 1 && t.segments[0].rule && t.segments[0].rule.type === 'once';
    const fresh = !hasLogs && firstDay >= today && (oneOff || !from || from <= firstDay); // not begun yet, so simply replace the plan
    const at = from || today;
    let seg = E.segmentAt(t, at) || t.segments[0];
    if (!seg.rule) seg = [...t.segments].reverse().find((s) => s.rule) || seg;
    const rule = seg.rule || { type: 'daily' };
    let start = fresh ? t.segments[0].from : at;
    if (!fresh && rule.type === 'interval') while (!E.ruleHits(rule, start)) start = E.addDays(start, 1); // keep the rhythm
    if (rule.type === 'once') start = rule.date >= today ? rule.date : today;
    return {
      id: t.id, fresh, name: t.name, icon: t.icon, iconPicked: true, makeup: t.makeup, slot: seg.slot, minutes: seg.minutes, start,
      repeat: rule.type === 'interval' ? (rule.every === 2 ? 'other' : 'every') : rule.type,
      days: rule.type === 'weekdays' ? [...rule.days] : [1, 3, 5], every: rule.type === 'interval' && rule.every > 2 ? rule.every : 3
    };
  };

  const saveTask = () => {
    const p = ui.sheet, f = p.form;
    f.name = f.name.trim();
    p.err = !f.name ? 'name' : f.repeat === 'weekdays' && !f.days.length ? 'days' : null;
    if (p.err) { drawSheet(); if (p.err === 'name') $('#tname').focus(); return; }
    if (!E.isDate(f.start) || (f.id && f.start < today)) f.start = today;
    const data = formFields(f), rule = E.ruleFrom(data);
    if (!f.id) {
      const t = E.makeTask(data);
      closeSheet();
      commit((s) => { s.tasks.push(t); });
      const first = nextDates(f, 1)[0];
      toast(`Added. ${first < today ? 'Fill in the past sessions from Today.' : `First one: ${dayTitle(first).toLowerCase() === 'today' ? 'today' : dayTitle(first) === 'Tomorrow' ? 'tomorrow' : E.fmt(first)}.`}`, { undo: true });
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // ask the phone not to clear the data
      return;
    }
    closeSheet();
    commit((s) => {
      const t = E.getTask(s, f.id);
      if (!t) return false;
      Object.assign(t, { name: f.name, icon: f.icon, makeup: f.makeup });
      if (f.fresh) { t.segments = [{ from: f.start, rule, slot: f.slot, minutes: f.minutes }]; t.moves = {}; return true; }
      const now = E.segmentAt(t, f.start) || t.segments[0];
      const sameRule = now.rule && now.rule.type === rule.type && (rule.type === 'daily' || (rule.type === 'weekdays' && now.rule.days.join() === rule.days.join()) || (rule.type === 'once' && now.rule.date === rule.date) || (rule.type === 'interval' && now.rule.every === rule.every && E.ruleHits(now.rule, f.start)));
      const patch = {};
      if (!sameRule) patch.rule = rule;
      if (now.slot !== f.slot) patch.slot = f.slot;
      if ((now.minutes || null) !== (f.minutes || null)) patch.minutes = f.minutes || null;
      if (Object.keys(patch).length) E.changeFuture(s, t, f.start, patch);
      return true;
    });
    toast('Changes saved', { undo: true });
  };

  /* ---------- Logging ---------- */
  const setStatus = (key, status) => commit((s) => {
    const x = E.findSession(s, key, today);
    if (!x) return false;
    if (x.status === status) return E.setLog(s, key, null, today); // tapping the chosen one again clears it
    let reasons = x.log ? x.log.reasons : [];
    if (status === 'done') reasons = reasons.filter((r) => E.isHelped(s, r));
    else if (status !== 'partly') reasons = reasons.filter((r) => !E.isHelped(s, r));
    return E.setLog(s, key, { status, reasons }, today);
  });

  const toggleReason = (key, reason, opts) => commit((s) => {
    const x = E.findSession(s, key, today);
    if (!x || !x.log) return false;
    const has = x.log.reasons.includes(reason);
    return E.setLog(s, key, { reasons: has ? x.log.reasons.filter((r) => r !== reason) : [...x.log.reasons, reason] }, today);
  }, opts);

  const addReason = (key, text, quiet) => {
    const typed = E.cleanReason(text);
    if (!typed) return;
    commit((s) => {
      const x = E.findSession(s, key, today);
      if (!x || !x.log) return false;
      const listName = x.status === 'done' ? 'customHelped' : 'customBlocked';
      const known = [...E.BLOCKED_REASONS, ...E.HELPED_REASONS, ...s.settings.customBlocked, ...s.settings.customHelped];
      const reason = known.find((r) => r.toLowerCase() === typed.toLowerCase()) || typed; // same words, same reason, so repeats are counted together
      if (!known.includes(reason)) s.settings[listName].push(reason);
      if (x.log.reasons.includes(reason)) return true;
      return E.setLog(s, key, { reasons: [...x.log.reasons, reason] }, today);
    }, { keepSheet: quiet });
  };

  const tick = (key, btn) => {
    const s = E.findSession(S, key, today);
    if (!s) return;
    if (s.status === 'done') { if (setStatus(key, 'done')) toast(`${s.task.name}: unchecked`, { undo: true }); return; }
    const box = btn.getBoundingClientRect();
    if (!setStatus(key, 'done')) return;
    buzz(12); blip([660, 880]);
    const xp = E.xpFor(S, 'done', s.date);
    if (xp && !still.matches) {
      const pop = document.createElement('span');
      pop.className = 'pop'; pop.textContent = `+${xp} XP`;
      pop.style.left = box.left + box.width / 2 + scrollX + 'px'; pop.style.top = box.top + scrollY - 6 + 'px';
      document.body.appendChild(pop);
      const run = play(pop, [{ opacity: 0, transform: 'translate(-60%, 12px)' }, { opacity: 1, transform: 'translate(-60%, -4px)', offset: 0.3 }, { opacity: 1, transform: 'translate(-60%, -10px)', offset: 0.65 }, { opacity: 0, transform: 'translate(-60%, -22px)' }], 1100);
      if (run) run.onfinish = () => pop.remove(); else pop.remove();
    }
    toast(`${s.task.name} done`, { undo: true, key });
  };

  /* ---------- Feedback ---------- */
  const buzz = (ms) => { if (S.settings.haptics && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) { /* not supported */ } };
  let audio = null;
  const blip = (notes) => {
    if (!S.settings.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      notes.forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.08;
        o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.32);
      });
    } catch (e) { /* sound is optional */ }
  };
  const celebrate = ({ win, level, best }) => {
    const n = win || level;
    const text = win ? (win === 1 ? 'A new streak starts' : `days in a row${best ? ', your best yet' : ''}`) : `You reached level ${level}`;
    $('#burst').innerHTML = `<div><span class="dialog-ring"><svg width="112" height="112" viewBox="0 0 112 112" style="transform:rotate(-90deg)"><circle cx="56" cy="56" r="50"/><circle cx="56" cy="56" r="50" pathLength="1"/></svg><b>${n}</b></span><span class="say">${win ? icon('flame', 20) : ''}${text}</span>${win && level ? `<small>and level ${level}</small>` : ''}</div>`;
    play($('#st-n'), [{ transform: 'scale(1)' }, { transform: 'scale(1.5)', offset: 0.3 }, { transform: 'scale(1)' }], 900);
    buzz(win ? [15, 40, 25] : [20, 40, 20]); blip(win ? [523, 659, 784, 1047] : [523, 659, 784]);
    clearTimeout(burstTimer);
    burstTimer = setTimeout(() => { $('#burst').innerHTML = ''; }, 2000);
  };
  let burstTimer = 0;

  let toastTimer = 0, toastState = null, toastY = 0, toastId = 0;
  window.addEventListener('scroll', () => { if (toastState && Math.abs(scrollY - toastY) > 60) { toastState = null; drawToast(); } }, { passive: true }); // moving on clears it out of the way
  // Undo goes back to just before the action the message is about, including a reason added since.
  const toast = (text, opts = {}) => { toastState = { text, id: ++toastId, ...opts, before: opts.undo ? undoText : null }; drawToast(); toastY = scrollY; armToast(opts.key ? 7000 : 5000); };
  const armToast = (ms) => { clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastState = null; drawToast(); }, ms); };
  const drawToast = () => {
    const t = toastState, box = $('#toast'), shown = box.firstElementChild;
    if (!t) {
      if (!shown) return;
      const out = play(shown, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(14px)' }], 220, { easing: 'ease-in', fill: 'forwards' });
      shown.style.pointerEvents = 'none';
      if (out) out.onfinish = () => { if (!toastState) box.innerHTML = ''; }; else box.innerHTML = '';
      return;
    }
    const s = t.key ? E.findSession(S, t.key, today) : null;
    const chips = s && s.log && s.status === 'done' ? `<div class="chips" role="group" aria-label="What helped?"><span>Helped by</span>${reasonLists(s).helped.slice(0, 8).map((r) => `<button type="button" class="chip" data-act="toast-reason" data-key="${esc(s.key)}" data-v="${esc(r)}" aria-pressed="${s.log.reasons.includes(r)}">${esc(r)}</button>`).join('')}<button type="button" class="chip" data-act="own-words" data-key="${esc(s.key)}">own words</button></div>` : '';
    const html = `<div data-k="t${t.id}"><div class="row"><b>${esc(t.text)}</b>${t.undo ? '<button type="button" class="plain" data-act="undo">Undo</button>' : '<span style="height:44px"></span>'}</div>${chips}</div>`;
    const fresh = !shown || shown.dataset.k !== 't' + t.id;
    redraw(box, html);
    if (fresh) play(box.firstElementChild, [{ opacity: 0, transform: 'translateY(28px) scale(0.97)' }, { opacity: 1, transform: 'none' }], 480);
  };

  /* ---------- Backup ---------- */
  const backupText = () => { commit((s) => { s.lastBackup = today; }, { silent: true }); undoText = null; return E.exportText(S); };
  const exportFile = () => {
    const text = backupText();
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = `questline-backup-${today}.json`;
    dialog.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    ui.sheet.backup = { saved: a.download };
    drawSheet();
  };
  const exportCopy = () => {
    const text = backupText();
    const show = () => { if (ui.sheet) { ui.sheet.backup = { text }; drawSheet(); const el = $('#btext'); if (el) { el.focus(); el.select(); } } };
    if (!navigator.clipboard || !navigator.clipboard.writeText) { show(); return; }
    navigator.clipboard.writeText(text).then(() => { closeSheet(); toast('Backup copied. Paste it somewhere safe, like a note or an email to yourself.'); }, show);
  };
  const checkImport = (text) => {
    const b = {};
    try {
      b.ready = E.parseBackup(text);
      const x = E.xpTotals(b.ready), n = Object.values(b.ready.logs).reduce((k, l) => k + Object.keys(l).length, 0);
      b.info = `${plural(b.ready.tasks.length, 'task')}, ${plural(n, 'entry', 'entries')}, level ${x.level}, ${E.streaks(b.ready, today).current}-day streak${b.ready.lastBackup ? `, saved ${E.fmt(b.ready.lastBackup)}` : ''}.`;
    } catch (e) { b.err = e.message; }
    ui.sheet.backup = b;
    drawSheet();
    const el = $('[data-act="import-go"]', dialog) || $('.err', dialog);
    if (el) el.scrollIntoView({ block: 'center' });
  };

  /* ---------- Actions ---------- */
  const STEP = { // how far one tap goes, and the limits
    xpDone: [5, 0, 1000], xpPartly: [5, 0, 1000], xpPerLevel: [10, 10, 10000], partlyCredit: [10, 0, 100], dayWinAt: [10, 10, 100], winAt: [5, 5, 100], makeupBelow: [5, 0, 95], makeupMinutes: [5, 5, 120], every: [1, 2, 60], minutes: [5, 5, 480]
  };

  const ACT = {
    close: () => { const back = ui.sheet && ui.sheet.back; if (back) { keepTypedReason(); openSheet(back.name, back); } else closeSheet(); },
    go: (d) => goTab(d.tab),
    undo: () => undo(),
    settings: (d) => { openSheet('settings'); if (d.part) { const el = $('#part-' + d.part); if (el) el.scrollIntoView(); } },
    score: (d) => openSheet('score', { week: d.week }),
    xp: () => openSheet('xp'),
    average: () => openSheet('average'),
    session: (d) => { const from = ui.sheet; openSheet('session', { key: d.key, back: from && from.name !== 'session' ? from : null }); }, // Close returns to the list it was opened from
    tick: (d, el) => tick(d.key, el),
    status: (d) => { if (setStatus(d.key, d.v)) buzz(8); if (d.v === 'excused' && ui.sheet && ui.sheet.name === 'session') { const s = E.findSession(S, d.key, today); if (s && s.date > today) { closeSheet(); toast(`${s.task.name} excused for ${E.fmt(s.date)}`, { undo: true }); } } },
    clear: (d) => commit((s) => E.setLog(s, d.key, null, today)),
    reason: (d) => toggleReason(d.key, d.v),
    'toast-reason': (d) => { toggleReason(d.key, d.v); drawToast(); armToast(3000); },
    'own-words': (d) => { openSheet('session', { key: d.key, focus: '#own' }); },
    fill: () => openSheet('fill', { keys: unloggedRecent().map((s) => s.key) }),
    result: (d) => { ui.reviewWeek = d.week; commit((s) => { s.seen.resultWeek = d.week; }, { silent: true }); undoText = null; goTab('review'); },

    'new-task': (d) => openSheet('task', { form: blankForm(d.date || (ui.tab === 'calendar' && ui.day > today ? ui.day : today)), focus: '#tname' }),
    'edit-task': (d) => { const t = E.getTask(S, d.id); if (t) openSheet('task', { form: editForm(t, d.from) }); },
    'f-repeat': (d) => { const f = ui.sheet.form; f.repeat = d.v; drawSheet(); },
    'f-day': (d) => { const f = ui.sheet.form, n = Number(d.v); f.days = f.days.includes(n) ? f.days.filter((x) => x !== n) : [...f.days, n].sort(); drawSheet(); },
    'f-slot': (d) => { ui.sheet.form.slot = d.v; drawSheet(); },
    'f-min': (d) => { ui.sheet.form.minutes = d.v ? Number(d.v) : null; drawSheet(); },
    'f-icon': (d) => { Object.assign(ui.sheet.form, { icon: d.v, iconPicked: true }); drawSheet(); },
    'ask-delete': () => { ui.sheet.confirm = true; drawSheet(); const b = $('[data-act="delete-task"]', dialog); if (b) b.scrollIntoView({ block: 'center' }); },
    'delete-task': (d) => { closeSheet(); commit((s) => E.deleteTask(s, d.id)); toast('Task deleted', { undo: true }); },
    stop: (d) => { closeSheet(); commit((s) => { E.stopTask(s, E.getTask(s, d.id), today); }); toast('Task stopped. Its history stays.', { undo: true }); },
    resume: (d) => { closeSheet(); commit((s) => { E.resumeTask(E.getTask(s, d.id), today); }); toast('Task resumed', { undo: true }); },
    pause: (d) => openSheet('pause', { id: d.id, from: d.from || today, len: '', to: E.addDays(d.from || today, 6) }),
    'pause-len': (d) => { ui.sheet.len = d.v; drawSheet(); },
    'pause-save': () => {
      const p = ui.sheet, to = p.len === 'date' ? (p.to < p.from ? p.from : p.to) : p.len === '' ? null : E.addDays(p.from, Number(p.len));
      closeSheet();
      commit((s) => { E.pauseTask(E.getTask(s, p.id), p.from, to); });
      toast(to ? `Paused until ${E.fmt(to)}` : 'Task paused', { undo: true });
    },
    tasks: () => openSheet('tasks'),

    'move-session': (d) => openSheet('move', { key: d.key }),
    'move-date': (d) => { ui.sheet.date = d.v; drawSheet(); },
    'move-slot': (d) => { ui.sheet.slot = d.v; drawSheet(); },
    'move-save': () => {
      const p = ui.sheet, s = E.findSession(S, p.key, today), date = p.date || s.date;
      closeSheet();
      if (commit((x) => E.moveSession(x, p.key, date, p.slot || s.slot, today))) toast(`${s.task.name} moved to ${E.fmt(date)}`, { undo: true });
      else toast('That day isn’t available for this session.');
    },
    'do-today': (d) => { const s = E.findSession(S, d.key, today); closeSheet(); if (commit((x) => E.moveSession(x, d.key, today, null, today))) toast(`${s.task.name} moved to today`, { undo: true }); },

    day: (d) => { ui.day = d.date; ui.month = d.date.slice(0, 7); render(); },
    month: (d) => { const [y, m] = ui.month.split('-').map(Number), n = y * 12 + (m - 1) + Number(d.by); ui.month = `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; ui.day = ui.month === today.slice(0, 7) ? today : ui.month + '-01'; ui.slide = Number(d.by); render(); },
    'day-off': (d) => { commit((s) => { if (s.daysOff[d.date]) delete s.daysOff[d.date]; else s.daysOff[d.date] = true; }); toast(S.daysOff[d.date] ? `${E.fmt(d.date)} is a day off. Nothing is scored.` : `${E.fmt(d.date)} is a normal day again.`, { undo: true }); },

    'review-week': (d) => { const was = ui.reviewWeek || defaultReviewWeek(); ui.slide = d.week > was ? 1 : d.week < was ? -1 : 0; ui.reviewWeek = d.week; render(); scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' }); },
    apply: () => { const cur = ui.reviewWeek || defaultReviewWeek(), g = E.suggest(S, cur, today); if (g && commit((s) => E.applySuggestion(s, cur, g, today))) { buzz(12); toast(`Plan changed from ${E.fmt(g.start)}`, { undo: true }); } },
    dismiss: () => { const cur = ui.reviewWeek || defaultReviewWeek(), g = E.suggest(S, cur, today); if (g) { commit((s) => { s.dismissed[g.key] = g.count; }); toast('Plan unchanged', { undo: true }); } },

    toggle: (d) => {
      const n = d.name;
      if (n === 'f-makeup') { ui.sheet.form.makeup = !ui.sheet.form.makeup; drawSheet(); return; }
      commit((s) => { if (n.startsWith('mk:')) { const t = E.getTask(s, n.slice(3)); t.makeup = !t.makeup; } else s.settings[n] = !s.settings[n]; });
      if (n === 'sound') blip([660, 990]);
      if (n === 'haptics') buzz(12);
    },
    step: (d) => {
      const [by, lo, hi] = STEP[d.name], dir = Number(d.by), clamp = (v, a = lo, b = hi) => Math.max(a, Math.min(b, v));
      const f = ui.sheet && ui.sheet.form;
      if (f) {
        if (d.name === 'minutes') { const v = (f.minutes || 0) + dir * by; f.minutes = v < lo ? null : clamp(v); } else f[d.name] = clamp(f[d.name] + dir * by);
        drawSheet(); return;
      }
      commit((s) => {
        if (d.name === 'xpPerLevel' || d.name === 'makeupMinutes') { s.settings[d.name] = clamp(s.settings[d.name] + dir * by); return; }
        const r = E.rulesFor(s, today), v = clamp(r[d.name] + dir * by);
        if (d.name === 'winAt' && v <= r.makeupBelow) return; // the winning line stays above the makeup line
        if (d.name === 'makeupBelow' && v >= r.winAt) return;
        E.setRules(s, { [d.name]: v }, today);
      }, { silent: true });
    },
    'mk-day': (d) => commit((s) => { const n = Number(d.v), m = s.settings.makeupDays; s.settings.makeupDays = m.includes(n) ? m.filter((x) => x !== n) : [...m, n].sort(); }),
    theme: (d) => commit((s) => { s.settings.theme = d.v; }),
    'drop-reason': (d) => commit((s) => {
      s.settings[d.name] = s.settings[d.name].filter((x) => x !== d.v);
    }),

    'export-file': () => exportFile(),
    'export-copy': () => exportCopy(),
    'import-paste': () => checkImport($('#bpaste').value),
    'import-go': () => {
      const incoming = ui.sheet.backup.ready;
      closeSheet();
      loadMessage = '';
      commit((s) => { const rev = s.rev; Object.keys(s).forEach((k) => delete s[k]); Object.assign(s, incoming, { rev }); }, { silent: true });
      resetViews(); goTab('today'); toast('Backup restored', { undo: true });
    },
    'ask-wipe': () => { ui.sheet.wipe = true; drawSheet(); const b = $('[data-act="wipe"]', dialog); if (b) b.scrollIntoView({ block: 'center' }); },
    'ask-fresh': () => openSheet('fresh'),
    wipe: () => {
      closeSheet();
      commit((s) => { const rev = s.rev, keep = s.settings; Object.keys(s).forEach((k) => delete s[k]); Object.assign(s, E.emptyState(), { rev }); Object.assign(s.settings, { theme: keep.theme, sound: keep.sound, haptics: keep.haptics }); }, { silent: true });
      resetViews(); goTab('today'); toast('Cleared. Add your first task.', { undo: true });
    },
    sample: () => { commit((s) => { const rev = s.rev; Object.assign(s, E.sampleState(today), { rev }); }, { silent: true }); undoText = null; resetViews(); ui.drawn = null; render(); },
    install: () => { if (ui.install) { ui.install.prompt(); ui.install = null; } },
    update: () => { if (ui.update) ui.update.postMessage('update'); }
  };
  const resetViews = () => { Object.assign(ui, { month: null, day: null, reviewWeek: null }); };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = ACT[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el.dataset, el); }
  });

  const onInput = (e) => {
    const el = e.target, kind = el.dataset && el.dataset.input, p = ui.sheet;
    if (!kind || !p) return;
    if (kind === 'task-name') {
      p.form.name = el.value;
      if (!p.form.iconPicked) { // picture follows the name until you choose one
        const pic = guessPicture(el.value);
        if (pic !== p.form.icon) { p.form.icon = pic; dialog.querySelectorAll('.icons button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === pic)); }
      }
      return;
    }
    if (e.type !== 'change' || !E.isDate(el.value)) return;
    if (kind === 'task-start') { p.form.start = p.form.id && el.value < today ? today : el.value; drawSheet(); }
    if (kind === 'move-date' && el.value >= today) { p.date = el.value; drawSheet(); }
    if (kind === 'pause-from') { p.from = el.value < today ? today : el.value; if (p.to < p.from) p.to = p.from; drawSheet(); }
    if (kind === 'pause-to') { p.to = el.value < p.from ? p.from : el.value; drawSheet(); }
  };
  dialog.addEventListener('input', onInput);
  dialog.addEventListener('change', (e) => {
    onInput(e);
    if (e.target.id === 'snote') { const { key } = e.target.dataset, noteText = e.target.value; commit((s) => E.setLog(s, key, { note: noteText }, today), { keepSheet: true }); } // the sheet is not redrawn, so the tap that ended typing still lands
    if (e.target.id === 'bfile' && e.target.files[0]) e.target.files[0].text().then(checkImport, () => checkImport(''));
  });
  dialog.addEventListener('submit', (e) => {
    e.preventDefault();
    const kind = e.target.dataset.form;
    if (kind === 'task') saveTask();
    if (kind === 'own-reason') { const own = $('#own'), text = own.value; own.value = ''; addReason(e.target.dataset.key, text); }
  });

  /* ---------- Tabs ---------- */
  const TABS = { today: ['Today', 'today', viewToday, 0], calendar: ['Calendar', 'calendar', viewCalendar, 1], streak: ['Streak', 'flame', viewStreak, 3], review: ['Review', 'chart', viewReview, 4] };
  const tabFromHash = () => { const h = location.hash.slice(1); return TABS[h] ? h : 'today'; };
  const goTab = (tab) => { if (tabFromHash() === tab) { showTab(); return; } if (tab === 'today' || ui.tab === 'today') location.hash = tab; else location.replace('#' + tab); };
  const showTab = () => {
    const next = tabFromHash();
    if (next !== ui.tab) { if (next === 'calendar') { ui.day = today; ui.month = null; } if (ui.tab === 'review') ui.reviewWeek = null; }
    const same = next === ui.tab;
    ui.tab = next;
    closeSheet();
    render();
    if (same) scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  };
  window.addEventListener('hashchange', showTab);
  document.querySelectorAll('#nav [data-tab]').forEach((a) => {
    const [name, pic] = TABS[a.dataset.tab];
    a.innerHTML = icon(pic, 24) + `<span>${name}</span>`;
    a.addEventListener('click', (e) => { e.preventDefault(); goTab(a.dataset.tab); });
  });
  $('#nav .add').innerHTML = icon('plus', 26);

  /* Swipe the blue field sideways to change month or week. */
  let swipe = null;
  $('#view').addEventListener('touchstart', (e) => { swipe = e.touches.length === 1 && e.target.closest('.hero') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
  $('#view').addEventListener('touchend', (e) => {
    if (!swipe) return;
    const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const btn = $(`#view .hero .icon-btn[data-by="${dx < 0 ? 1 : -1}"]`);
    if (btn && !btn.disabled) ACT[btn.dataset.act](btn.dataset, btn);
  }, { passive: true });

  /* ---------- Draw ---------- */
  let lineNow = null, stopLine = null, stopRoll = null, rollNow = {};
  const copyLine = (l) => ({ run: [...l.run], can: [...l.can], lo: l.lo });

  /* The week line bends from the shape on screen to the new one. */
  const moveLine = (firstTime) => {
    const svg = $('#view [data-line]');
    if (!svg || !ui.line) return;
    const to = copyLine(ui.line), from = lineNow;
    if (stopLine) { stopLine(); stopLine = null; }
    lineNow = copyLine(to);
    if (still.matches) return;
    if (firstTime || !from) {
      const run = $('.run', svg), len = run.getTotalLength();
      play(run, [{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }], 1000, { easing: 'cubic-bezier(0.5, 0, 0.2, 1)' });
      play($('.can', svg), [{ opacity: 0 }, { opacity: 1 }], 600, { delay: 700, fill: 'backwards' });
      play($('.bead', svg), [{ opacity: 0 }, { opacity: 1 }], 300, { delay: 620, fill: 'backwards' });
      return;
    }
    if (JSON.stringify(from) === JSON.stringify(to)) return;
    const fill = (a, b) => b.map((v, i) => { if (v === null) return null; if (a[i] !== null) return a[i]; for (let j = i - 1; j >= 0; j--) if (a[j] !== null) return a[j]; const right = a.find((x) => x !== null); return right === undefined ? v : right; });
    const start = { run: fill(from.run, to.run), can: fill(from.can, to.can), lo: from.lo };
    const mix = (a, b, t) => b.map((v, i) => (v === null ? null : a[i] + (v - a[i]) * t));
    const draw = (t) => {
      const now = { run: mix(start.run, to.run, t), can: mix(start.can, to.can, t), lo: start.lo + (to.lo - start.lo) * t }, s = lineShape(now);
      lineNow = now;
      $('.run', svg).setAttribute('d', s.run); $('.can', svg).setAttribute('d', s.can);
      if (s.bead) for (const c of svg.querySelectorAll('circle')) { c.setAttribute('cx', s.bead[0]); c.setAttribute('cy', s.bead[1]); }
    };
    draw(0);
    stopLine = tween(900, draw, () => { lineNow = to; stopLine = null; });
  };

  /* Large figures count from the old value to the new one. */
  const rollNumber = (firstTime) => {
    const el = $('#view [data-roll]');
    if (stopRoll) { stopRoll(); stopRoll = null; }
    if (!el) return;
    const kind = ui.tab, to = Number(el.dataset.roll), end = el.dataset.text;
    const from = firstTime || rollNow[kind] === undefined ? 0 : rollNow[kind], node = el.firstChild;
    rollNow[kind] = to;
    if (still.matches || from === to || !node) return;
    const places = (end.split('.')[1] || '').length;
    node.data = from.toFixed(places);
    stopRoll = tween(firstTime ? 900 : 800, (t) => { node.data = (from + (to - from) * t).toFixed(places); rollNow[kind] = from + (to - from) * t; }, () => { node.data = end; rollNow[kind] = to; stopRoll = null; });
  };

  const render = (opts = {}) => {
    const root = document.documentElement, th = S.settings.theme;
    if (th !== 'auto') root.dataset.theme = th; else if (root.dataset.mine) delete root.dataset.theme;
    if (th !== 'auto') root.dataset.mine = '1'; else delete root.dataset.mine;
    const view = $('#view'), was = ui.drawn, first = was === null;
    ui.line = null;
    const html = TABS[ui.tab][2]();
    // The colour follows how you are doing: your average, or in Review the week on screen.
    const shown = ui.tab === 'review' ? week(ui.reviewWeek || defaultReviewWeek()) : null, avg = E.average(S, today);
    root.dataset.mood = shown && shown.score !== null ? E.colourFor(shown.score, shown.rules).id : avg.colour ? avg.colour.id : 'none';
    if (was !== ui.tab) { // another tab: the white page glides to its new height, the content comes in from the side
      const old = $('.page', view), from = old ? old.getBoundingClientRect().top : null;
      view.innerHTML = html;
      scrollTo(0, 0);
      ui.drawn = ui.tab;
      const page = $('.page', view);
      if (from !== null) play(page, [{ transform: `translateY(${Math.max(-400, from) - page.getBoundingClientRect().top}px)` }, { transform: 'none' }], 560);
      if (!first) {
        const dx = TABS[ui.tab][3] > TABS[was][3] ? 26 : -26;
        for (const el of view.querySelectorAll('.in')) play(el, [{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'none' }], 440);
      }
    } else {
      const rows = [...view.querySelectorAll('.page [data-k]')].map((el) => [el, el.getBoundingClientRect().top]);
      const day = $('.page .stack, .page [data-k="day-empty"]', view);
      redraw(view, html);
      for (const [el, top] of rows) if (el.isConnected) { const by = top - el.getBoundingClientRect().top; if (Math.abs(by) > 1 && !el.parentElement.closest('[data-k]')) play(el, [{ transform: `translateY(${by}px)` }, { transform: 'none' }], 460); }
      if (ui.tab === 'calendar' && day && !day.isConnected) play($('.page .stack, .page [data-k="day-empty"]', view), [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 380);
      if (ui.slide) for (const el of view.querySelectorAll('.grid, .head h1, .pager b, .page > .in')) if (!(el.matches('.head h1') && ui.tab === 'review')) play(el, [{ opacity: 0, transform: `translateX(${ui.slide * 34}px)` }, { opacity: 1, transform: 'none' }], 440);
    }
    ui.slide = 0;
    moveLine(first);
    rollNumber(first);
    document.querySelectorAll('#nav [data-tab]').forEach((a) => { if (a.dataset.tab === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const slide = $('#nav .slide');
    if (slide.style.getPropertyValue('--i') !== String(TABS[ui.tab][3])) slide.style.setProperty('--i', TABS[ui.tab][3]);
    document.title = ui.tab === 'today' ? 'Questline' : `${TABS[ui.tab][0]}, Questline`;
    if (ui.sheet && !opts.keepSheet) drawSheet();
    const bar = getComputedStyle(root).getPropertyValue('--bar').trim();
    if (bar) $('meta[name="theme-color"]').setAttribute('content', bar);
  };
  let widthWas = document.documentElement.clientWidth;
  window.addEventListener('resize', () => { const w = document.documentElement.clientWidth; if (w !== widthWas) { widthWas = w; render({ keepSheet: true }); } });

  /* ---------- Day changes, other tabs, coming back ---------- */
  let hiddenAt = 0;
  const wake = () => {
    const was = today;
    refresh();
    if (today !== was) { resetViews(); closeSheet(); }
    if (today !== was || (hiddenAt && Date.now() - hiddenAt > 30 * 60000)) { hiddenAt = 0; if (tabFromHash() !== 'today') { goTab('today'); return; } } // open on Today after a break
    if (!dialog.open) render();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else wake(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
  window.addEventListener('storage', (e) => { if (e.key === KEY) { refresh(); if (!dialog.open) render(); } });
  setInterval(() => { if (E.localDate() !== today) wake(); }, 20000);
  if (window.matchMedia) { const mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', () => render({ keepSheet: true })); }

  /* ---------- Install and offline ---------- */
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ui.install = e; });
  if (!PREVIEW && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    let reloading = false;
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
    navigator.serviceWorker.ready.then(() => { ui.offline = true; });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) { ui.update = reg.waiting; if (!dialog.open) render(); } };
      offer();
      reg.addEventListener('updatefound', () => { const n = reg.installing; if (n) n.addEventListener('statechange', () => { if (n.state === 'installed') offer(); }); });
    }).catch(() => { ui.offline = false; });
  }

  /* ---------- Start ---------- */
  if (!write('questline.test', '1')) canSave = false; else { try { localStorage.removeItem('questline.test'); } catch (e) { /* fine */ } }
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  refresh();
  ui.tab = tabFromHash();
  render();
})();
