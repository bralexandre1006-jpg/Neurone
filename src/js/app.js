import { icon, BRAND, DOMAIN_ICONS } from './icons.js';
import * as S from './store.js';
import { initWindow } from './window.js';
import { audioSlot, audioSay, hydrateAudio, stopAudio } from './audio.js';
import * as PL from './plan.js';
import * as G from './gen.js';
import { whyWrong } from './why.js';

const { state } = S;
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#60a5fa', '#34d399', '#facc15', '#f472b6', '#a78bfa', '#fb923c', '#f87171', '#2dd4bf'];
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const fmtMin = (v) => { const m = Math.round(v); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
const fmtDate = (k, opt = { day: 'numeric', month: 'long' }) => new Date(k + 'T12:00:00').toLocaleDateString('fr-FR', opt);
const fmtDuration = (w) => (w % 4 === 0 && w >= 8 ? plural(w / 4, 'mois').replace('moiss', 'mois') : plural(w, 'semaine'));

let route = { name: 'home' };
let catalog = [];
let quizSession = null;
let subnavClosed = false;
let recallSet = null, lastDict = null;
let practiceSet = null;
let recallScope = 'all';
let recallNext = null;

const scopeOf = (d) => (d ? d.group || d.id : 'all');
const RECALL_PASS = 70;
function recallsToday(scope = 'all') {
  const k = S.today();
  return (state.progress.recalls || []).filter((x) => S.today(new Date(x.date)) === k && (scope === 'all' || x.scope === scope));
}
function recallDoneToday(scope = 'all') { return recallsToday(scope).some((x) => (x.pct ?? 100) >= RECALL_PASS); }
function needsRecall(d) {
  if (!d) return false;
  const sc = scopeOf(d);
  return !recallDoneToday(sc) && recallPool(sc).length > 0;
}
const RECALL_N = 10, SEEN_DAYS = 3;
function buildRecall(scope, train = false) {
  const pool = recallPool(scope);
  if (!pool.length) return false;
  const P = state.progress, miss = P.recallMiss || {}, seen = P.recallSeen || {};
  const now = Date.now(), fresh = (x) => !seen[x.qid] || now - seen[x.qid] > SEEN_DAYS * 864e5;
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const picked = [], used = new Set();
  const take = (x) => { if (x && !used.has(x.qid)) { used.add(x.qid); picked.push(x); } };
  shuffle(pool.filter((x) => miss[x.qid])).sort((a, b) => miss[b.qid] - miss[a.qid]).slice(0, train ? 5 : 3).forEach(take);
  const srcs = new Map();
  pool.forEach((x) => { if (!srcs.has(x.skey)) srcs.set(x.skey, { t: x.t, items: [] }); srcs.get(x.skey).items.push(x); });
  const list = [...srcs.values()].sort((a, b) => b.t - a.t);
  list.forEach((s, i) => { s.w = 1 + 3 * (1 - i / Math.max(1, list.length - 1)); s.items = shuffle(s.items).sort((a, b) => fresh(b) - fresh(a)); s.n = 0; });
  for (let guard = 0; picked.length < RECALL_N && guard < 500; guard++) {
    const open = list.filter((s) => s.items.some((x) => !used.has(x.qid)));
    if (!open.length) break;
    const cap = guard < 200 ? 2 : Infinity;
    const cand = open.filter((s) => s.n < cap);
    const pool2 = cand.length ? cand : open;
    let r = Math.random() * pool2.reduce((t, s) => t + s.w, 0);
    const s = pool2.find((x) => (r -= x.w) <= 0) || pool2[0];
    take(s.items.find((x) => !used.has(x.qid)));
    s.n++;
  }
  recallSet = { id: Date.now(), scope, train, q: { passScore: RECALL_PASS, questions: shuffle(picked) } };
  quizSession = null;
  return true;
}
function trackRecall(q, answers, markSeen = true) {
  const P = state.progress, miss = (P.recallMiss ||= {}), seen = (P.recallSeen ||= {}), now = Date.now();
  q.questions.forEach((x, i) => {
    if (!x.qid || x.qid.startsWith('gen:')) return;
    if (markSeen) seen[x.qid] = now;
    if (answerOk(x, answers[i])) { if (miss[x.qid] && --miss[x.qid] <= 0) delete miss[x.qid]; }
    else miss[x.qid] = (miss[x.qid] || 0) + 2;
  });
  for (const k in seen) if (now - seen[k] > 30 * 864e5) delete seen[k];
}

/* ---------------- Navigation ---------------- */
function go(r) {
  if (r.name === 'domains' || r.name === 'overview' || r.name === 'progress' || r.name === 'exams') r = { name: 'home' };
  if (r.name === 'recall') recallSet = recallSet && r.keep ? recallSet : null;
  const gd = (r.name === 'lesson' || (r.name === 'quiz' && r.mi !== 'recall' && r.mi !== 'train')) ? S.getDomain(r.id) : null;
  if (gd && needsRecall(gd) && buildRecall(scopeOf(gd))) {
    recallNext = r;
    recallScope = scopeOf(gd);
    r = { name: 'quiz', mi: 'recall' };
  }
  else if (r.name !== 'recall' && !(r.name === 'quiz' && r.mi === 'recall')) recallNext = null;
  route = r;
  stopAudio();
  closeMenu();
  if (r.name !== 'quiz') quizSession = null;
  render();
  $('#view').scrollTop = 0;
}

const HOME = { name: 'home' };

function currentLevel(d) {
  const ms = S.groupMembers(d).filter(S.isUnlocked);
  return ms.find((x) => S.domainStats(x).pct < 100) || ms[ms.length - 1] || d;
}

function visibleDomains() {
  const seen = new Set(), out = [];
  for (const d of state.domains) {
    if (!d.group) { out.push(d); continue; }
    if (seen.has(d.group)) continue;
    seen.add(d.group);
    out.push(currentLevel(d));
  }
  return out;
}

const sameGroup = (a, b) => !!a && !!b && (a.id === b.id || (!!a.group && a.group === b.group));

function avatarHTML(size = 30) {
  const p = state.profile;
  const initial = esc((p.name || 'C').trim().charAt(0).toUpperCase() || 'C');
  return p.avatar
    ? `<img class="avatar-img" src="${p.avatar}" alt="" style="width:${size}px;height:${size}px">`
    : `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px">${initial}</span>`;
}

function renderSidebar() {
  const inDomain = ['domain', 'lesson', 'quiz'].includes(route.name);
  $('#nav').innerHTML = `
    <button class="nav-item ${route.name === 'home' ? 'active' : ''}" data-nav="home" title="Accueil">${icon('home')}<span class="label">Accueil</span></button>
    <button class="nav-item ${route.name === 'recall' || route.mi === 'recall' ? 'active' : ''}" data-nav="recall" title="Rappel">${icon('brain')}<span class="label">Rappel</span></button>`;
  const cur = S.getDomain(route.id);
  $('#domainNav').innerHTML = state.domains.length
    ? visibleDomains().map((d) => `
      <button class="nav-item ${inDomain && sameGroup(cur, d) ? 'active' : ''}" data-domain="${d.id}" title="${esc(d.name)}${d.group ? ' · ' + esc(d.level) : ''}">
        <span class="dom-ico" style="color:${d.color}">${icon(d.icon)}</span><span class="label">${esc(d.name)}</span>
        <span class="pct">${S.domainStats(d).pct}%</span>
      </button>`).join('')
    : `<button class="nav-item" data-action="new-domain">${icon('plus')}<span class="label">Ajouter un domaine</span></button>`;
  $('#navBottom').innerHTML = `
    <button class="nav-item ${route.name === 'settings' ? 'active' : ''}" data-nav="settings" title="Paramètres">${icon('settings')}<span class="label">Paramètres</span></button>`;
  $('#profileAvatar').innerHTML = avatarHTML(30);
  $('#profileName').textContent = state.profile.name || 'Camarade';
  const st = S.streak();
  $('#streakLabel').textContent = st ? `Série de ${plural(st, 'jour')}` : 'Aucune série en cours';
}

function crumbs(items) {
  $('#crumbs').innerHTML = items.map((it, i) => {
    const last = i === items.length - 1;
    const sep = i ? `<span class="sep">${icon('chevron')}</span>` : '';
    if (last) return `${sep}<span class="cur" data-tauri-drag-region>${esc(it.label)}</span>`;
    return `${sep}<button data-go='${JSON.stringify(it.go)}'>${esc(it.label)}</button>`;
  }).join('');
}

/* ---------------- Views ---------------- */
function englishCtx() {
  if (route.name === 'quiz' && route.mi === 'recall') return recallSet?.scope === 'anglais';
  const d = route.id ? S.getDomain(route.id) : null;
  return !!d && (d.group === 'anglais' || d.lang === 'en') && (route.name === 'lesson' || route.name === 'quiz');
}
let enVoice = null;
function pickVoice() {
  const vs = window.speechSynthesis?.getVoices() || [];
  enVoice = vs.find((v) => /^en[-_]GB/i.test(v.lang) && /natural|online/i.test(v.name)) || vs.find((v) => /^en[-_]GB/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }
function sayEn(t) {
  if (!('speechSynthesis' in window) || !t) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = enVoice?.lang || 'en-GB';
  if (enVoice) u.voice = enVoice;
  u.rate = 0.9;
  speechSynthesis.speak(u);
}
function flashWord(node, a, b) {
  if (!window.CSS?.highlights || typeof Highlight === 'undefined') return;
  const r = new Range(); r.setStart(node, a); r.setEnd(node, b);
  CSS.highlights.set('say', new Highlight(r));
  clearTimeout(flashWord.t);
  flashWord.t = setTimeout(() => CSS.highlights.delete('say'), 900);
}
document.addEventListener('click', (e) => {
  if (!englishCtx() || e.button !== 0) return;
  const host = e.target.closest('.prose, .q-text, .explain, .note-card');
  if (!host || e.target.closest('a, button, input, textarea, select, .audio, audio')) return;
  const sel = getSelection();
  if (sel && !sel.isCollapsed) { const t = sel.toString().trim(); if (t && t.length < 400) sayEn(t); return; }
  let node, off;
  if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(e.clientX, e.clientY); node = r?.startContainer; off = r?.startOffset; }
  else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(e.clientX, e.clientY); node = p?.offsetNode; off = p?.offset; }
  if (!node || node.nodeType !== 3) return;
  const txt = node.textContent, W = /[A-Za-zÀ-ÿ'’-]/;
  let a = off, b = off;
  while (a > 0 && W.test(txt[a - 1])) a--;
  while (b < txt.length && W.test(txt[b])) b++;
  while (a < b && /['’-]/.test(txt[a])) a++;
  while (b > a && /['’-]/.test(txt[b - 1])) b--;
  if (b <= a || /[À-ÿœ]/.test(txt.slice(a, b))) return;
  sayEn(txt.slice(a, b));
  flashWord(node, a, b);
});

function render() {
  PL.resetCache();
  renderSidebar();
  const views = { home, domain, lesson, quiz, settings, recall };
  const fn = views[route.name] || home;
  const html = fn();
  if (html === null) return;
  $('#view').innerHTML = `<div class="view-inner">${html}</div>`;
  document.documentElement.classList.toggle('say-on', englishCtx());
  const dp = document.querySelector('.q-step .dict-play');
  if (dp && !quizSession?.submitted && dp.dataset.t !== lastDict) { lastDict = dp.dataset.t; setTimeout(() => sayEn(lastDict), 250); }
  hydrateAudio($('#view'));
  requestAnimationFrame(onViewScroll);
  requestAnimationFrame(() => document.querySelectorAll('[data-w]').forEach((el) => (el.style.width = el.dataset.w + '%')));
}

function statCard(title, ico, val, foot) {
  return `<div class="card stat"><div class="card-title">${icon(ico)}${title}</div><div class="stat-val">${val}</div><div class="stat-foot">${foot}</div></div>`;
}

function bar(pct, color) {
  return `<div class="bar" style="color:${color}"><i data-w="${pct}" style="width:0"></i></div>`;
}

function nextStep(d) {
  const s = S.domainStats(d);
  const started = s.lessonsDone > 0 || Object.keys(state.progress.attempts).some((k) => k.startsWith(d.id + '/'));
  const n = S.nextLesson(d);
  if (!d.modules.length) return { empty: true };
  if (!n) {
    const done = s.pct === 100;
    return { label: done ? 'Revoir' : 'Ouvrir', title: done ? 'Domaine terminé' : 'Tout est à jour', sub: done ? 'Toutes les leçons, tests et l\'examen sont validés' : 'Termine les tests en attente pour avancer', go: { name: 'domain', id: d.id, tab: 'parcours' }, done };
  }
  if (n.type === 'lesson') {
    return { label: started ? 'Reprendre' : 'Commencer', title: n.lesson.title, sub: `Module ${n.mi + 1} · ${n.module.title} · ${n.lesson.minutes} min`, go: { name: 'lesson', id: d.id, mi: n.mi, li: n.module.lessons.indexOf(n.lesson) } };
  }
  if (n.type === 'quiz') {
    return { label: 'Passer le test', title: n.module.quiz.title || `Test : ${n.module.title}`, sub: `Module ${n.mi + 1} · ${n.module.quiz.questions.length} questions · réussite à ${S.passScore(n.module.quiz)} %`, go: { name: 'quiz', id: d.id, mi: n.mi } };
  }
  return { label: "Passer l'examen", title: 'Examen final', sub: `${d.exam.questions.length} questions · réussite à ${S.passScore(d.exam)} %`, go: { name: 'quiz', id: d.id, mi: 'exam' } };
}

function home() {
  crumbs([{ label: 'Accueil' }]);
  const now = new Date();
  const st = S.streak();
  const week = minutesSince(7);
  const doms = visibleDomains();
  const first = todayRows(doms).rows.find((r) => !r.done);
  const hd = first ? first.d : doms.find((d) => d.modules.length && !nextStep(d).done);
  const hn = hd ? nextStep(hd) : null;
  const hero = hd && hn && !hn.empty ? `
  <div class="go-hero" style="--c:${hd.color}">
    <div class="dc-icon big" style="color:${hd.color}">${icon(hd.icon)}</div>
    <div class="go-txt">
      <div class="eyebrow">${first ? 'Séance du jour' : 'Prochaine étape'} · ${esc(hd.name)}</div>
      <div class="go-title">${esc(first ? first.it.title : hn.title)}</div>
      <div class="muted">${!first || first.it.title === hn.title ? esc(hn.sub) : `${first.min} min`}</div>
    </div>
    <button class="btn btn-primary btn-lg" data-go='${JSON.stringify(first ? first.it.go : hn.go)}'>Continuer${icon('right')}</button>
  </div>` : '';
  return `
  <div class="page-head">
    <div>
      <h1 class="h1">Bonjour ${esc(state.profile.name || 'Camarade')}</h1>
      <div class="sub">${now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    </div>
    <div class="chips">${st ? `<span class="chip">${icon('trophy')}${plural(st, 'jour')} de série</span>` : ''}<span class="chip">${icon('clock')}${fmtMin(week)} cette semaine</span></div>
  </div>
  ${hero}
  <div class="home-grid">
    <section>
      <div class="section-title">Mes domaines</div>
      <div class="dgrid">
        ${doms.map(homeDomainCard).join('')}
        <button class="card new-row" data-action="new-domain"><span class="plus">${icon('plus')}</span><span><b>Nouveau domaine</b><small>Bibliothèque ou cursus à importer</small></span></button>
      </div>
    </section>
    <section>
      <div class="section-title">Séance du jour</div>
      <div class="card today">${todayCard(doms, false, true)}</div>
    </section>
  </div>`;
}

function homeDomainCard(d) {
  const s = S.domainStats(d);
  const n = nextStep(d);
  return `
  <div class="card dcard" style="--c:${d.color}" data-domain="${d.id}">
    <div class="dcard-top">
      <div class="dc-icon" style="color:${d.color}">${icon(d.icon)}</div>
      <div class="dcard-name"><div class="dc-name">${esc(d.name)}</div><div class="dim" style="font-size:12px">${esc(d.level)}</div></div>
      <div class="dcard-pct mono">${s.pct}%</div>
    </div>
    ${bar(s.pct, d.color)}
    <div class="dcard-foot dim">${n.empty ? 'Cursus à importer' : n.done ? 'Terminé' : `Ensuite : ${esc(n.title)}`}</div>
  </div>`;
}

const TYPE_ICO = { lesson: 'book', quiz: 'exam', exam: 'trophy' };

function todayRows(list) {
  const todayK = S.today();
  const rows = [];
  let plannedMin = 0, doneMin = 0, nextK = null;
  list.filter((d) => d.modules.length).forEach((d) => {
    const p = PL.plan(d);
    p.doneToday.forEach((it) => { rows.push({ d, it, done: true, min: it.minutes }); doneMin += it.minutes; plannedMin += it.minutes; });
    p.todayPlanned.forEach((it) => { rows.push({ d, it, done: false, min: it.planned }); plannedMin += it.planned; });
    for (const k of p.days.keys()) if (k > todayK && (!nextK || k < nextK)) { nextK = k; break; }
  });
  return { rows, plannedMin, doneMin, nextK };
}

function todayCard(list = visibleDomains(), compact = false, noBtn = false) {
  const { rows, plannedMin, doneMin, nextK } = todayRows(list);
  const head = `<div class="flex between"><div class="card-title" style="margin:0">${icon('calendar')}${compact ? "Aujourd'hui" : new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    ${plannedMin ? `<span class="mono dim" style="font-size:12px">${doneMin} / ${plannedMin} min</span>` : ''}</div>`;
  if (!rows.length) {
    return `${head}<div class="rest-title">Jour de repos</div>
      <div class="muted" style="font-size:13px">${nextK ? `Prochaine séance ${fmtDate(nextK, { weekday: 'long', day: 'numeric', month: 'long' })}. Le repos fait partie du plan, Camarade` : 'Ajoute un domaine pour lancer ton planning'}</div>`;
  }
  const first = rows.find((r) => !r.done);
  return `${head}
    ${bar(plannedMin ? Math.round((doneMin / plannedMin) * 100) : 0, 'var(--accent)')}
    <div class="today-list">${rows.map((r) => `
      <button class="today-item ${r.done ? 'done' : ''}" data-go='${JSON.stringify(r.it.go)}'>
        <span class="check ${r.done ? 'on' : ''}">${r.done ? icon('check') : ''}</span>
        ${compact ? '' : `<span class="cdot" style="color:${r.d.color};margin:0"></span>`}
        <span class="t">${esc(r.it.title)}${r.it.cont && !r.done ? ' <span class="dim">(partie)</span>' : ''}</span>
        <span class="m">${r.min} min</span>
      </button>`).join('')}</div>
    ${first ? (compact || noBtn ? '' : `<button class="btn btn-primary" style="margin-top:16px;width:100%" data-go='${JSON.stringify(first.it.go)}'>Commencer la séance${icon('right')}</button>`) : `<div class="up" style="margin-top:12px;font-size:13px">Séance du jour accomplie. Le plan avance, Camarade</div>`}`;
}

function planCard(d) {
  PL.ensureTarget(d);
  const p = PL.plan(d);
  const st = PL.status(d, p);
  const wk = PL.weeks(d, p);
  const sc = p.sc;
  const sessions = Math.ceil(p.remainingMin / sc.minutes);
  const dow = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  const cal = wk.rows.map((row) => `<div class="cal-row">${row.map((c) => {
    const min = c.past || (c.today && !c.plannedMin) ? c.doneMin : c.plannedMin + (c.today ? c.doneMin : 0);
    const cls = [c.study ? 'study' : 'rest', c.today ? 'today' : '', c.past ? 'past' : '', c.plannedMin ? 'has' : '', c.doneMin ? 'did' : ''].join(' ');
    const tip = c.planned.map((x) => `• ${x.title} (${x.planned} min)`).join('\n');
    return `<div class="cal-day ${cls}" title="${esc(fmtDate(c.k, { weekday: 'long', day: 'numeric', month: 'long' }) + (tip ? '\n' + tip : c.doneMin ? `\n${c.doneMin} min étudiées` : c.study ? '' : '\nRepos'))}">
      <span class="cal-n">${c.date.getDate()}</span>
      ${Math.round(min) ? `<span class="cal-min">${Math.round(min)}′</span>` : ''}
      ${c.plannedMin || c.doneMin ? `<span class="cal-bar"><i style="width:${Math.min(100, Math.round(((c.past ? c.doneMin : c.plannedMin + (c.today ? c.doneMin : 0)) / sc.minutes) * 100))}%"></i></span>` : ''}
    </div>`;
  }).join('')}</div>`).join('');
  return `<div class="card plan-card">
    <div class="plan-top">
      <div class="plan-stats">
        <div><div class="eyebrow" style="margin-bottom:6px">Rythme</div><div class="plan-val">${sc.minutes} min</div><div class="dim" style="font-size:12px">${PL.daysLabel(sc.days)} · ${fmtMin(PL.weeklyMinutes(sc))}/sem.</div></div>
        <div><div class="eyebrow" style="margin-bottom:6px">Reste</div><div class="plan-val">${fmtMin(p.remainingMin)}</div><div class="dim" style="font-size:12px">${plural(sessions, 'séance')}</div></div>
        <div><div class="eyebrow" style="margin-bottom:6px">Fin prévue</div><div class="plan-val">${p.finished ? 'Terminé' : p.end ? fmtDate(p.end) : '—'}</div><div class="dim" style="font-size:12px">${d.schedule?.target && !p.finished ? `objectif ${fmtDate(d.schedule.target, { day: 'numeric', month: 'short' })}` : ''}</div></div>
      </div>
      <div class="flex">${st ? `<span class="pill ${st.kind === 'ok' ? 'ok' : st.kind === 'ko' ? 'ko' : ''}">${st.label}</span>` : ''}
        <button class="btn btn-sm" data-action="edit-rhythm" data-id="${d.id}">${icon('settings')}Modifier le rythme</button></div>
    </div>
    <div class="cal">
      <div class="cal-row cal-head">${dow.map((x) => `<span>${x}</span>`).join('')}</div>
      ${cal}
    </div>
    ${wk.more ? `<div class="dim" style="font-size:11.5px;margin-top:8px">… et la suite jusqu'au ${fmtDate(p.end)}.</div>` : ''}
  </div>`;
}

function minutesSince(days, domainId = null) {
  const from = new Date(); from.setDate(from.getDate() - days + 1);
  const k = S.today(from);
  let t = 0;
  for (const [day, v] of Object.entries(state.progress.log)) {
    if (day < k) continue;
    t += domainId ? (v[domainId] || 0) : Object.values(v).reduce((a, b) => a + b, 0);
  }
  return t;
}

function weekBuckets(n = 8) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (n - 1) * 7);
  return Array.from({ length: n }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i * 7); return d; });
}

function studyChart(list) {
  const weeks = weekBuckets(8);
  const keys = weeks.map((w) => S.today(w));
  const series = list.map((d) => {
    const vals = keys.map(() => 0);
    for (const [day, v] of Object.entries(state.progress.log)) {
      if (!v[d.id]) continue;
      for (let i = keys.length - 1; i >= 0; i--) if (day >= keys[i]) { vals[i] += v[d.id]; break; }
    }
    return { color: d.color, vals };
  });
  const max = Math.max(20, ...series.flatMap((s) => s.vals));
  const step = Math.ceil(max / 4 / 5) * 5;
  const top = step * 4;
  const W = 600, H = 200;
  const pt = (v, i) => [(i / (keys.length - 1)) * W, H - (v / top) * (H - 8) - 4];
  const path = (vals) => {
    const p = vals.map(pt);
    let d = `M${p[0][0]},${p[0][1]}`;
    for (let i = 0; i < p.length - 1; i++) {
      const [x0, y0] = p[Math.max(0, i - 1)], [x1, y1] = p[i], [x2, y2] = p[i + 1], [x3, y3] = p[Math.min(p.length - 1, i + 2)];
      const lo = Math.min(y1, y2), hi = Math.max(y1, y2), cl = (y) => Math.max(lo, Math.min(hi, y));
      d += ` C${x1 + (x2 - x0) / 6},${cl(y1 + (y2 - y0) / 6)} ${x2 - (x3 - x1) / 6},${cl(y2 - (y3 - y1) / 6)} ${x2},${y2}`;
    }
    return d;
  };
  const grid = [0, 1, 2, 3, 4].map((i) => `<line class="grid-line" x1="0" x2="${W}" y1="${(i / 4) * H}" y2="${(i / 4) * H}"/>`).join('');
  const curves = series.map((s) => `<path class="curve" d="${path(s.vals)}" stroke="${s.color}"/>`).join('');
  const yl = [4, 3, 2, 1, 0].map((i) => `<span>${Math.round((top * i) / 4)}m</span>`).join('');
  const xl = weeks.map((w) => `<span>${String(w.getDate()).padStart(2, '0')}/${String(w.getMonth() + 1).padStart(2, '0')}</span>`).join('');
  return `<div class="chart"><div class="y-labels">${yl}</div><div class="plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${curves}</svg></div></div><div class="x-labels">${xl}</div>`;
}

function exBadge(d, l) {
  if (!l.exercise) return '';
  const b = S.bestScore(S.exerciseKey(d, l));
  return b === null ? '' : `<span class="pill ${b >= S.passScore(l.exercise) ? 'ok' : 'ko'}">${b}%</span>`;
}

function ring(pct, color, size = 72) {
  const c = 2 * Math.PI * 40;
  return `<div class="ring" style="color:${color};width:${size}px;height:${size}px"><svg viewBox="0 0 92 92"><circle class="track" cx="46" cy="46" r="40"/><circle class="val" cx="46" cy="46" r="40" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct / 100)}"/></svg><b>${pct}%</b></div>`;
}

const TABS = [
  { id: 'parcours', label: 'Parcours', ico: 'book' },
  { id: 'suivi', label: 'Suivi', ico: 'chart' },
  { id: 'entrainement', label: 'Entraînement', ico: 'refresh' },
  { id: 'oeuvres', label: 'Œuvres', ico: 'film' }
];
const tabsFor = (d) => TABS.filter((t) => t.id !== 'oeuvres' || d.works?.length);

function domain() {
  const d = S.getDomain(route.id);
  if (!d) return (go(HOME), null);
  const alias = { planning: 'suivi', progression: 'suivi', examens: 'parcours' };
  const want = alias[route.tab] || route.tab;
  const tab = tabsFor(d).some((t) => t.id === want) ? want : 'parcours';
  crumbs([{ label: 'Accueil', go: HOME }, { label: d.name }]);
  const s = S.domainStats(d);
  const n = nextStep(d);

  const head = `
  <div class="dhero">
    <div class="dc-icon big" style="color:${d.color}">${icon(d.icon)}</div>
    <div style="min-width:0;flex:1">
      <h1 class="h1">${esc(d.name)}</h1>
      <div class="sub">${esc(d.level)} · ${plural(s.modules, 'module')} · ${s.lessons} leçons${d.source ? ` · source ${esc(d.source.name)}` : ''}</div>
    </div>
    <button class="icon-btn menu-btn" data-action="domain-menu" data-id="${d.id}" title="Options">${icon('more')}</button>
  </div>`;

  const levels = d.group ? S.groupMembers(d) : [];
  const switcher = levels.length > 1 ? `<div class="levels">${levels.map((x) => {
    const un = S.isUnlocked(x), pct = S.domainStats(x).pct;
    return `<button class="level ${x.id === d.id ? 'on' : ''} ${un ? '' : 'locked'}" data-go='${JSON.stringify({ name: 'domain', id: x.id })}'>
      <span class="lv-ico">${icon(pct === 100 ? 'check' : un ? 'book' : 'lock')}</span>
      <span class="lv-txt"><b>${esc(x.level)}</b><small>${un ? `${pct} %` : 'Verrouillé'}</small></span></button>`;
  }).join('<span class="lv-sep"></span>')}</div>` : '';
  if (!S.isUnlocked(d)) return head + switcher + lockedPanel(d);

  if (n.empty) {
    return head + `<div class="card empty">
      <div class="em-ico">${icon('sparkle')}</div>
      <h3>Le cursus n'est pas encore construit</h3>
      <p>Demande à Claude de générer le programme « ${esc(d.name)} » sur ${fmtDuration(d.durationWeeks)}, au rythme de ${PL.schedule(d).minutes} min ${PL.daysLabel(PL.schedule(d).days)} (≈ ${fmtMin(PL.weeklyMinutes(PL.schedule(d)) * d.durationWeeks)} de travail), puis importe le fichier JSON ici</p>
      <button class="btn btn-primary" data-action="import-curriculum" data-id="${d.id}">${icon('upload')}Importer un cursus (.json)</button>
    </div>`;
  }

  const resume = `
  <div class="resume">
    <div class="card resume-main" style="--c:${d.color}">
      <div class="eyebrow">${n.done ? 'Terminé' : n.label === 'Commencer' ? 'Pour commencer' : 'Prochaine étape'}</div>
      <div class="resume-title">${esc(n.title)}</div>
      <div class="muted" style="font-size:13px">${esc(n.sub)}</div>
      <div style="margin-top:20px"><button class="btn btn-primary btn-lg" data-go='${JSON.stringify(n.go)}'>${n.label}${icon('right')}</button></div>
    </div>
    <div class="resume-side">${d.modules.length ? ring(s.pct, d.color, 96) : ''}<div class="dim" style="font-size:12.5px;margin-top:10px">${s.lessonsDone} / ${s.lessons} leçons</div></div>
  </div>`;

  const tabs = `<div class="segmented" role="tablist">${tabsFor(d).map((t) => `<button class="${t.id === tab ? 'on' : ''}" data-go='${JSON.stringify({ name: 'domain', id: d.id, tab: t.id })}'>${t.label}</button>`).join('')}</div>`;
  const body = { parcours: domainParcours, suivi: (x) => planCard(x) + `<div class="section-gap"></div>` + domainProgress(x) + domainStatsCard(x), entrainement: domainTrain, oeuvres: domainWorks }[tab](d);
  return head + switcher + resume + tabs + `<div class="tab-body">${body}</div>`;
}

function dictPool(d) {
  const seen = new Set(), out = [];
  S.groupMembers(d).filter((x) => S.isUnlocked(x)).forEach((x) => x.modules.forEach((m) => m.lessons.forEach((l) => {
    if (!S.isLessonDone(x, l)) return;
    (l.exercise?.questions || []).forEach((q) => {
      if (q.type !== 'text' || !q.accept?.[0]) return;
      const nb = (q.q.match(/_{3,}/g) || []).length;
      let t = nb === 1 && !/^\s*_{3,}\s*$/.test(q.q) ? String(q.q).replace(/^\s*(\d+[.)]|[a-z]\))\s*/i, '').replace(/_{3,}/, q.accept[0]) : nb === 1 && q.accept[0].split(' ').length >= 3 ? q.accept[0] : '';
      t = t.replace(/\([^)]*\)/g, ' ').replace(/\s+([.,?!])/g, '$1').replace(/\s+/g, ' ').trim();
      t = (t.match(/^.*?[.?!](?=\s|$)/) || [t])[0].trim();
      const n = t.split(' ').length;
      if (n < 3 || n > 14 || !/^[A-Za-z][A-Za-z0-9 ',.?!-]*$/.test(t) || !/^[A-Z]/.test(t) || seen.has(t.toLowerCase())) return;
      seen.add(t.toLowerCase());
      out.push({ t, src: { domain: domainLabel(x), title: l.title, go: { name: 'domain', id: x.id } } });
    });
  })));
  return out;
}
function buildDictee(d) {
  const pool = dictPool(d).map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, RECALL_N);
  lastDict = null;
  if (pool.length < 3) return false;
  recallSet = { id: Date.now(), scope: scopeOf(d), train: true, dict: true, q: { passScore: RECALL_PASS, questions: pool.map((p, i) => ({
    type: 'text', q: p.t, dictate: p.t, accept: [p.t], strict: true, ctx: 'Dictée · clique sur Écouter autant de fois que nécessaire', qid: `dict:${i}`, src: p.src
  })) } };
  return true;
}
function domainStatsCard(d) {
  const miss = state.progress.recallMiss || {};
  const rows = d.modules.map((m, i) => {
    const sc = [...m.lessons.filter((l) => l.exercise).map((l) => S.bestScore(S.exerciseKey(d, l))), m.quiz ? S.bestScore(S.quizKey(d, m)) : null].filter((x) => x !== null);
    return { m, i, n: sc.length, avg: sc.length ? Math.round(sc.reduce((a, b) => a + b, 0) / sc.length) : null };
  }).filter((r) => r.n);
  const byLesson = new Map();
  d.modules.forEach((m) => {
    m.lessons.forEach((l) => { const k = `${d.id}/${l.id}#`; const c = Object.entries(miss).filter(([q]) => q.startsWith(k) || q.startsWith('gen:' + k)).reduce((a, [, v]) => a + v, 0); if (c) byLesson.set(l.title, (byLesson.get(l.title) || 0) + c); });
    if (m.quiz) { const k = S.quizKey(d, m) + '#'; const c = Object.entries(miss).filter(([q]) => q.startsWith(k)).reduce((a, [, v]) => a + v, 0); if (c) byLesson.set(m.quiz.title ? `${m.quiz.title} · ${m.title}` : `Test · ${m.title}`, c); }
  });
  const top = [...byLesson.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  if (!rows.length && !top.length) return '';
  const col = (v) => (v >= 80 ? 'var(--green)' : v >= 60 ? 'var(--accent)' : 'var(--red)');
  return `<div class="grid two stats-more">
    ${rows.length ? `<div class="card"><div class="section-title" style="margin-top:0">Réussite par module</div>${rows.map((r) => `
      <div class="mod-rate"><span class="mod-num small">${String(r.i + 1).padStart(2, '0')}</span><span class="mr-t">${esc(r.m.title)}</span><span class="mr-bar"><i style="width:${r.avg}%;background:${col(r.avg)}"></i></span><b class="mono">${r.avg} %</b></div>`).join('')}</div>` : ''}
    ${top.length ? `<div class="card"><div class="section-title" style="margin-top:0">Notions les plus ratées</div>${top.map(([t, c]) => `
      <div class="mod-rate"><span class="mr-t">${esc(t)}</span><span class="pill ko">${plural(c, 'erreur')}</span></div>`).join('')}</div>` : ''}
  </div>`;
}

function domainTrain(d) {
  const pool = recallPool(scopeOf(d)), miss = state.progress.recallMiss || {};
  const errs = pool.filter((x) => miss[x.qid]).sort((a, b) => miss[b.qid] - miss[a.qid]);
  const lessons = new Set(pool.map((x) => x.src.title)).size;
  const ans = (x) => (x.type === 'text' ? x.accept[0] : x.choices?.[x.answer]) || '';
  return `<div class="card recall-hero" style="--c:${d.color}">
    <div class="recall-ico">${icon('refresh')}</div>
    <div style="flex:1;min-width:0">
      <div class="resume-title" style="margin:0 0 4px">${pool.length ? `${Math.min(RECALL_N, pool.length)} questions au hasard` : 'Rien à réviser pour l\'instant'}</div>
      <div class="muted">${pool.length ? `Tirées de ${plural(lessons, 'leçon')} et bilans déjà faits${errs.length ? `, tes erreurs fréquentes en priorité` : ''}. Sans effet sur ta progression` : 'Termine au moins une leçon avec exercice pour débloquer l\'entraînement'}</div>
    </div>
    <button class="btn btn-primary btn-lg" data-action="start-train" data-id="${d.id}" ${pool.length ? '' : 'disabled'}>S'entraîner${icon('right')}</button>
  </div>
  ${d.group === 'anglais' || d.lang === 'en' ? (() => { const n = dictPool(d).length; return `<div class="card recall-hero" style="--c:${d.color};margin-top:16px">
    <div class="recall-ico">${icon('headphones')}</div>
    <div style="flex:1;min-width:0">
      <div class="resume-title" style="margin:0 0 4px">Dictée</div>
      <div class="muted">${n >= 3 ? `L'app lit ${Math.min(RECALL_N, n)} phrases anglaises de tes leçons, tu les écris. Ponctuation et majuscules ignorées` : 'Termine quelques leçons pour débloquer la dictée'}</div>
    </div>
    <button class="btn btn-lg" data-action="start-dict" data-id="${d.id}" ${n >= 3 ? '' : 'disabled'}>Commencer${icon('right')}</button>
  </div>`; })() : ''}
  ${errs.length ? `<div class="section-title" style="margin-top:28px">Erreurs fréquentes</div><div class="card group">${errs.slice(0, 8).map((x) => `
    <div class="group-row" style="cursor:default"><span class="gr-main"><span class="gr-title">${esc(String(x.q).replace(/_{3,}/g, '…'))}</span><span class="gr-sub">${esc(x.src.title)}${String(x.q).length < 24 && (x.section || x.ctx) ? ` · ${esc(x.section || x.ctx)}` : ''} · réponse : ${esc(ans(x))}</span></span>
    <span class="pill ko">${miss[x.qid] >= 4 ? 'Souvent ratée' : 'Ratée'}</span></div>`).join('')}</div>` : ''}`;
}

function lockedPanel(d) {
  const prev = S.groupMembers(d).filter((x) => (x.levelOrder || 1) < (d.levelOrder || 1)).pop();
  const min = d.unlock?.minAvg ?? 80;
  const sc = prev ? S.levelScore(prev) : { avg: 0, complete: false };
  const ps = prev ? S.domainStats(prev) : { pct: 0 };
  const prevUnlocked = prev ? S.isUnlocked(prev) : false;
  const req = (ok, title, sub) => `<div class="req ${ok ? 'ok' : ''}"><span class="check ${ok ? 'on' : ''}">${ok ? icon('check') : ''}</span><span><b>${title}</b><small>${sub}</small></span></div>`;
  return `<div class="card locked-card">
    <div class="lock-ico">${icon('lock')}</div>
    <h3>Niveau ${esc(d.level)} verrouillé</h3>
    <p class="muted">Il s'ouvre quand le niveau ${esc(prev?.level || 'précédent')} est terminé avec au moins ${min} % de réussite</p>
    <div class="reqs">
      ${req(sc.complete, `Terminer le niveau ${esc(prev?.level || '')}`, `Leçons, bilans et examen final · ${ps.pct} % fait`)}
      ${req(sc.complete && sc.avg >= min, `Au moins ${min} % de moyenne`, `Moyenne des meilleurs scores aux bilans et à l'examen final · actuellement ${sc.avg} %`)}
    </div>
    ${prev ? `<button class="btn btn-primary btn-lg" data-go='${JSON.stringify(prevUnlocked ? (nextStep(prev).go || { name: 'domain', id: prev.id }) : { name: 'domain', id: prev.id })}'>Continuer le niveau ${esc(prev.level)}${icon('right')}</button>` : ''}
  </div>
  <div class="section-title" style="margin-top:24px">Au programme</div>
  <div class="card group">${d.modules.map((m, i) => `<div class="group-row" style="cursor:default">
    <span class="mod-num small">${String(i + 1).padStart(2, '0')}</span>
    <span class="gr-main"><span class="gr-title">${esc(m.title)}</span><span class="gr-sub">${plural(m.lessons.length, 'étape')} · ${esc(m.summary || '')}</span></span></div>`).join('')}</div>`;
}

function domainParcours(d) {
  const firstOpen = d.modules.findIndex((_, i) => !S.moduleState(d, i).done);
  const mods = d.modules.map((m, i) => {
    const ms = S.moduleState(d, i);
    const open = route.open !== undefined ? route.open === i : i === (firstOpen < 0 ? 0 : firstOpen);
    const qBest = m.quiz ? S.bestScore(S.quizKey(d, m)) : null;
    return `
    <div class="card module ${ms.unlocked ? '' : 'locked'} ${open ? 'open' : ''} ${ms.done ? 'done-mod' : ''}">
      <button class="mod-head" data-toggle>
        <span class="mod-num ${ms.done ? 'done' : ''}">${ms.done ? icon('check') : String(i + 1).padStart(2, '0')}</span>
        <div style="flex:1;min-width:0"><div class="mod-title">${esc(m.title)}</div><div class="mod-sub">${esc(m.summary || '')}</div></div>
        <span class="mono dim" style="font-size:12px">${ms.lessonsDone}/${m.lessons.length}</span>
        ${ms.unlocked ? '' : `<span class="dim">${icon('lock')}</span>`}
        <span class="chev">${icon('chevron')}</span>
      </button>
      <div class="mod-body">
        ${m.lessons.map((l, j) => {
          const done = S.isLessonDone(d, l);
          return `<button class="lesson" ${ms.unlocked ? '' : 'disabled'} data-go='${JSON.stringify({ name: 'lesson', id: d.id, mi: i, li: j })}'>
            <span class="check ${done ? 'on' : ''}">${done ? icon('check') : ''}</span>
            <span class="t">${l.kind ? `<span class="kind-tag">${icon(l.kind === 'film' ? 'film' : 'book')}${l.kind === 'film' ? 'Film' : 'Lecture'}</span>` : ''}${esc(l.title)}</span>${exBadge(d, l)}<span class="m">${fmtMin(l.minutes)}</span></button>`;
        }).join('')}
        ${m.quiz ? `<button class="lesson quiz" ${ms.quizUnlocked ? '' : 'disabled'} data-go='${JSON.stringify({ name: 'quiz', id: d.id, mi: i })}'>
          <span class="check ${ms.quizPassed ? 'on' : ''}">${ms.quizPassed ? icon('check') : ''}</span>
          <span class="t">${esc(m.quiz.title || 'Test de fin de module')} <span class="dim">· ${m.quiz.questions.length} questions</span></span>
          ${qBest !== null ? `<span class="pill ${ms.quizPassed ? 'ok' : 'ko'}">${qBest}%</span>` : ms.quizUnlocked ? `<span class="pill wait">À passer</span>` : `<span class="dim">${icon('lock')}</span>`}
        </button>` : ''}
      </div>
    </div>`;
  }).join('');
  let exam = '';
  if (d.exam) {
    const un = S.examUnlocked(d), best = S.bestScore(S.examKey(d)), ok = S.isPassed(S.examKey(d), d.exam);
    exam = `<div class="card exam-row">
      <div class="flex" style="gap:16px"><span class="mod-num ${ok ? 'done' : ''}">${icon('trophy')}</span>
      <div><div class="mod-title">Examen final</div><div class="mod-sub">${d.exam.questions.length} questions · réussite à ${S.passScore(d.exam)} %${best !== null ? ` · meilleur score ${best} %` : ''}</div></div></div>
      ${un ? `<button class="btn ${ok ? '' : 'btn-primary'}" data-go='${JSON.stringify({ name: 'quiz', id: d.id, mi: 'exam' })}'>${ok ? 'Repasser' : "Passer l'examen"}</button>` : `<span class="dim flex" style="font-size:12.5px">${icon('lock')}Termine tous les modules</span>`}
    </div>`;
  }
  return `<div class="timeline">${mods}</div>${exam}`;
}

function domainExamList(d) {
  const out = [];
  d.modules.forEach((m, i) => {
    if (!m.quiz) return;
    const k = S.quizKey(d, m), ms = S.moduleState(d, i);
    out.push({ label: m.quiz.title || `Test du module ${i + 1}`, sub: m.title, available: ms.quizUnlocked, passed: ms.quizPassed, best: S.bestScore(k), tries: (state.progress.attempts[k] || []).length, n: m.quiz.questions.length, go: { name: 'quiz', id: d.id, mi: i } });
  });
  if (d.exam) {
    const k = S.examKey(d);
    out.push({ label: 'Examen final', sub: 'Valide le domaine', available: S.examUnlocked(d), passed: S.isPassed(k, d.exam), best: S.bestScore(k), tries: (state.progress.attempts[k] || []).length, n: d.exam.questions.length, go: { name: 'quiz', id: d.id, mi: 'exam' } });
  }
  return out;
}

function domainExams(d) {
  const list = domainExamList(d);
  if (!list.length) return `<div class="card">${emptyBlock('exam', 'Aucune épreuve', 'Ce cursus ne contient pas encore de test')}</div>`;
  return `<div class="card group">${list.map((e) => `
    <button class="group-row" ${e.available ? `data-go='${JSON.stringify(e.go)}'` : 'disabled'}>
      <span class="mod-num small ${e.passed ? 'done' : ''}">${e.passed ? icon('check') : e.available ? icon('exam') : icon('lock')}</span>
      <span class="gr-main"><span class="gr-title">${esc(e.label)}</span><span class="gr-sub">${esc(e.sub)} · ${e.n} questions${e.tries ? ` · ${plural(e.tries, 'essai')}` : ''}</span></span>
      ${e.passed ? '<span class="pill ok">Réussi</span>' : e.available ? '<span class="pill wait">Disponible</span>' : '<span class="dim" style="font-size:12px">Verrouillé</span>'}
      <span class="mono gr-score">${e.best !== null ? e.best + ' %' : '—'}</span>
    </button>`).join('')}</div>`;
}

function domainProgress(d) {
  const s = S.domainStats(d);
  const total = Object.values(state.progress.log).reduce((a, v) => a + (v[d.id] || 0), 0);
  const exScores = d.modules.flatMap((m) => m.lessons).filter((l) => l.exercise).map((l) => S.bestScore(S.exerciseKey(d, l))).filter((x) => x !== null);
  const avg = exScores.length ? Math.round(exScores.reduce((a, b) => a + b, 0) / exScores.length) : null;
  const passed = domainExamList(d).filter((e) => e.passed).length;
  const nTests = domainExamList(d).length;

  const days = 7 * 18;
  const start = new Date(); start.setDate(start.getDate() - days + 1);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const cells = [];
  for (const x = new Date(start); x <= new Date(); x.setDate(x.getDate() + 1)) {
    const t = state.progress.log[S.today(x)]?.[d.id] || 0;
    const l = t === 0 ? 0 : t < 15 ? 1 : t < 30 ? 2 : t < 60 ? 3 : 4;
    cells.push(`<i data-l="${l}" title="${x.toLocaleDateString('fr-FR')} · ${t} min"></i>`);
  }
  const pre = d.id + '/';
  const attempts = Object.entries(state.progress.attempts).filter(([k]) => k.startsWith(pre)).flatMap(([k, arr]) => arr.map((a) => ({ k, ...a }))).sort((a, b) => b.date - a.date).slice(0, 8);
  const label = (k) => {
    const [, mid, t] = k.split('/');
    if (mid === 'exam') return 'Examen final';
    const m = d.modules.find((x) => x.id === mid);
    if (m) return m.quiz?.title ? `${m.quiz.title} · ${m.title}` : `Test · ${m.title}`;
    const l = d.modules.flatMap((x) => x.lessons).find((x) => x.id === mid);
    return l ? `Exercice · ${l.title}` : t;
  };
  return `
  <div class="grid stats">
    ${statCard('Avancement', 'target', `${s.pct}<small>%</small>`, `${plural(s.lessonsDone, 'leçon')} sur ${s.lessons}`)}
    ${statCard('Temps étudié', 'clock', fmtMin(total), `${fmtMin(minutesSince(7, d.id))} cette semaine`)}
    ${statCard('Exercices', 'book', avg !== null ? `${avg}<small>%</small>` : '—', avg !== null ? `moyenne sur ${plural(exScores.length, 'exercice')}` : 'aucun exercice fait')}
    ${statCard('Tests réussis', 'trophy', `${passed}<small>/${nTests}</small>`, 'bilans et examen final')}
  </div>
  <div class="card chart-card">
    <div class="card-title" style="margin:0">${icon('chart')}Temps d'étude par semaine</div>
    ${studyChart([d])}
  </div>
  <div class="split section-gap">
    <div class="card"><div class="h2" style="margin-bottom:16px">Activité</div><div class="heat">${cells.join('')}</div></div>
    <div class="card"><div class="h2" style="margin-bottom:8px">Derniers résultats</div><div class="list">
      ${attempts.length ? attempts.map((a) => `<div class="row">
        <div class="row-main"><div class="row-title">${esc(label(a.k))}</div><div class="row-sub">${new Date(a.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</div></div>
        <span class="row-end" style="color:${a.pct >= 70 ? 'var(--green)' : '#f07a7d'}">${a.pct}%</span></div>`).join('') : '<div class="dim" style="padding:8px 0;font-size:13px">Aucun résultat pour l\'instant</div>'}
    </div></div>
  </div>`;
}

function lesson() {
  const d = S.getDomain(route.id);
  const m = d?.modules[route.mi];
  const l = m?.lessons[route.li];
  if (!l) return (go(HOME), null);
  if (!S.isUnlocked(d)) return (go({ name: 'domain', id: d.id }), null);
  crumbs([{ label: 'Accueil', go: HOME }, { label: d.name, go: { name: 'domain', id: d.id } }, { label: l.title }]);
  const done = S.isLessonDone(d, l);
  const flat = d.modules.flatMap((mm, mi) => mm.lessons.map((_, li) => ({ mi, li })));
  const pos = flat.findIndex((x) => x.mi === route.mi && x.li === route.li);
  const prev = flat[pos - 1], next = flat[pos + 1];
  return `
  <article class="reader">
    <div class="eyebrow">Module ${route.mi + 1} · ${esc(m.title)}</div>
    <h1 class="h1" style="font-size:28px">${esc(l.title)}</h1>
    <div class="hero-meta" style="margin-bottom:26px">${l.kind ? `<span class="pill wait">${l.kind === 'film' ? 'Film' : 'Lecture'}</span>` : ''}<span class="pill">${icon('clock')}${fmtMin(l.minutes)}</span><span class="pill">Leçon ${route.li + 1}/${m.lessons.length}</span>${l.audio?.length ? `<span class="pill">${icon('headphones')}${plural(l.audio.length, 'audio')}</span>` : ''}${done ? `<span class="pill ok">${icon('check')}Terminée</span>` : ''}${englishCtx() ? `<span class="pill say-tip">${icon('headphones')}Clique un mot anglais pour l'entendre</span>` : ''}</div>
    ${l.audio?.length ? `<div class="audio-list">${l.audio.map(audioSlot).join('')}</div>` : ''}
    <div class="prose">${l.content || '<p class="dim">Contenu à venir.</p>'}</div>
    ${l.exercise ? exerciseCard(d, l) : ''}
    ${G.generatorFor(d, l) ? practiceCard() : ''}
    <div class="reader-foot">
      ${prev ? `<button class="btn btn-ghost" data-go='${JSON.stringify({ name: 'lesson', id: d.id, ...prev })}'>${icon('left')}Précédente</button>` : '<span></span>'}
      <div class="flex">
        <button class="btn ${done ? '' : 'btn-primary'}" data-action="toggle-lesson">${done ? 'Marquer non terminée' : `${icon('check')}Marquer comme terminée`}</button>
        ${next && !(m.quiz && route.li === m.lessons.length - 1) ? `<button class="btn" data-action="next-lesson" data-next='${JSON.stringify(next)}'>Suivante${icon('right')}</button>` : m.quiz ? `<button class="btn" data-go='${JSON.stringify({ name: 'quiz', id: d.id, mi: route.mi })}' ${S.moduleState(d, route.mi).allLessons ? '' : 'disabled'}>Test du module${icon('right')}</button>` : ''}
      </div>
    </div>
  </article>`;
}

function exerciseCard(d, l) {
  const k = S.exerciseKey(d, l), best = S.bestScore(k), ok = best !== null && best >= S.passScore(l.exercise);
  return `<div class="card exercise-card">
    <div class="flex" style="gap:14px;min-width:0">
      <span class="mod-num ${ok ? 'done' : ''}">${icon(ok ? 'check' : 'exam')}</span>
      <div style="min-width:0"><div class="mod-title">Exercice d'application</div>
      <div class="mod-sub">${plural(l.exercise.questions.length, 'question')}${best !== null ? ` · meilleur score ${best} %` : ''}</div></div>
    </div>
    <button class="btn ${ok ? '' : 'btn-primary'}" data-go='${JSON.stringify({ name: 'quiz', id: d.id, mi: route.mi, li: route.li })}'>${best !== null ? 'Refaire' : "Faire l'exercice"}${icon('right')}</button>
  </div>`;
}

function practiceCard() {
  return `<div class="card exercise-card">
    <div class="flex" style="gap:14px;min-width:0">
      <span class="mod-num">${icon('refresh')}</span>
      <div style="min-width:0"><div class="mod-title">Entraînement à volonté</div>
      <div class="mod-sub">10 nouvelles questions à chaque fois, sans effet sur ta progression</div></div>
    </div>
    <button class="btn" data-action="start-practice">S'entraîner${icon('right')}</button>
  </div>`;
}

const RECALL_D = { id: 'recall', name: 'Rappel', color: 'var(--accent)', modules: [] };

function quizCtx() {
  if (route.gen) return practiceSet && practiceSet.id === route.gen ? { d: practiceSet.d, l: practiceSet.l, q: practiceSet.q, key: 'practice:' + practiceSet.id, title: `Entraînement : ${practiceSet.l.title}`, kind: 'practice' } : null;
  if (route.mi === 'train') { const td = S.getDomain(route.id); return td && recallSet?.train ? { d: td, q: recallSet.q, key: 'train:' + recallSet.id, title: recallSet.dict ? 'Dictée' : 'Entraînement', kind: 'train' } : null; }
  if (route.mi === 'recall') return recallSet ? { d: RECALL_D, q: recallSet.q, key: 'recall:' + recallSet.id, title: 'Rappel', kind: 'recall' } : null;
  const d = S.getDomain(route.id);
  if (d && route.mi === 'work') {
    const w = d.works?.find((x) => x.id === route.w);
    return w?.quiz ? { d, w, q: w.quiz, key: `${d.id}/work/${w.id}`, title: w.quiz.title, kind: 'work' } : null;
  }
  if (d && route.mi === 'works') return d.worksQuiz ? { d, q: d.worksQuiz, key: `${d.id}/works`, title: 'Contrôle des œuvres', kind: 'works' } : null;
  if (!d) return null;
  if (route.mi === 'exam') return d.exam ? { d, q: d.exam, key: S.examKey(d), title: 'Examen final', kind: 'exam' } : null;
  const m = d.modules[route.mi];
  if (!m) return null;
  if (route.li !== undefined) {
    const l = m.lessons[route.li];
    return l?.exercise ? { d, m, l, q: l.exercise, key: S.exerciseKey(d, l), title: `Exercice : ${l.title}`, kind: 'exercise' } : null;
  }
  return m.quiz ? { d, m, q: m.quiz, key: S.quizKey(d, m), title: m.quiz.title ? `${m.quiz.title} : ${m.title}` : `Test : ${m.title}`, kind: 'quiz' } : null;
}

const isOk = (qs, x, i) => !!qs.forced?.[i] || answerOk(x, qs.answers[i]);
function answerOk(x, a) {
  if (a === null || a === undefined) return false;
  if (x.type === 'text') return S.matchText(a, x.accept, x.strict, !x.noContract);
  return a === x.answer;
}

function quiz() {
  const c = quizCtx();
  if (!c && route.gen) return (go({ name: 'lesson', id: route.id, mi: route.mi, li: route.li }), null);
  if (!c) return (go(route.mi === 'recall' ? { name: 'recall' } : route.mi === 'train' && S.getDomain(route.id) ? { name: 'domain', id: route.id, tab: 'entrainement' } : S.getDomain(route.id) ? { name: 'domain', id: route.id } : HOME), null);
  const { d, q, key, title, kind } = c;
  if (!S.isUnlocked(d)) return (go({ name: 'domain', id: d.id }), null);
  const back = kind === 'exercise' || kind === 'practice' ? { name: 'lesson', id: d.id, mi: route.mi, li: route.li } : kind === 'recall' ? { name: 'recall' } : kind === 'train' ? { name: 'domain', id: d.id, tab: 'entrainement' } : kind === 'works' || kind === 'work' ? { name: 'domain', id: d.id, tab: 'oeuvres' } : { name: 'domain', id: d.id };
  if (kind === 'recall') crumbs([{ label: 'Rappel', go: { name: 'recall' } }, { label: 'Questions' }]);
  else crumbs([{ label: 'Accueil', go: HOME }, { label: d.name, go: { name: 'domain', id: d.id } }, ...(kind === 'exercise' || kind === 'practice' ? [{ label: c.l.title, go: back }] : []), { label: kind === 'exercise' ? 'Exercice' : kind === 'practice' ? 'Entraînement' : title }]);
  if (!quizSession || quizSession.key !== key) {
    const shuffle = (n) => { const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const mixed = !q.questions.some((x) => x.section) && kind !== 'practice';
    quizSession = { key, qorder: mixed ? shuffle(q.questions.length) : [...q.questions.keys()], answers: Array(q.questions.length).fill(null), orders: q.questions.map((x) => (x.choices ? shuffle(x.choices.length) : null)), submitted: false, pct: 0 };
  }
  const qs = quizSession;
  const pass = S.passScore(q);
  const okMsg = { exam: 'Domaine validé. Gloire au travailleur studieux, Camarade', quiz: 'Module validé, le suivant est débloqué', exercise: 'Leçon validée, elle est cochée automatiquement', recall: 'Bonne mémoire, Camarade', practice: 'Bien joué, Camarade. Encore une série ?', train: 'Bien ancré, Camarade. Encore une série ?', works: 'Tu connais tes classiques, Camarade', work: 'Œuvre maîtrisée, Camarade' }[kind];

  const result = qs.submitted ? `
    <div class="card result ${qs.pct >= pass ? 'win' : 'lose'}">
      ${ring(qs.pct, qs.pct >= pass ? 'var(--green)' : 'var(--red)', 128)}
      <span class="pill ${qs.pct >= pass ? 'ok' : 'ko'}" style="margin-top:16px">${qs.pct >= pass ? 'Réussi' : 'Pas encore'}</span>
      <div class="muted">${qs.correct}/${q.questions.length} bonnes réponses · seuil ${pass} %</div>
      <div class="muted" style="margin-top:6px">${qs.pct >= pass ? okMsg : kind === 'recall' ? `Il faut au moins ${pass} % au rappel pour continuer le cours. Relis les corrections puis recommence` : 'Relis les corrections ci-dessous puis retente ta chance'}</div>
      <div class="flex" style="justify-content:center;margin-top:18px">
        ${kind === 'recall' && qs.pct < pass
          ? `<button class="btn" data-go='${JSON.stringify(HOME)}'>Plus tard</button><button class="btn btn-primary" data-action="retry-quiz">${icon('refresh')}Recommencer le rappel</button>`
          : `<button class="btn" data-action="retry-quiz">${icon('refresh')}${kind === 'recall' ? 'Nouveau rappel' : kind === 'practice' || kind === 'train' ? 'Nouvelle série' : 'Recommencer'}</button>
        <button class="btn btn-primary" data-go='${JSON.stringify(kind === 'recall' && recallNext ? recallNext : back)}'>${kind === 'recall' && recallNext ? 'Continuer ma séance' : { exercise: 'Retour à la leçon', practice: 'Retour à la leçon', train: 'Retour au cours', recall: 'Retour au rappel', works: 'Retour aux œuvres', work: 'Retour aux œuvres' }[kind] || 'Retour au domaine'}</button>`}
      </div>
    </div>${kind === 'recall' || kind === 'train' ? recallReview(q, qs) : ''}` : '';
  const hint = (t) => {
    const m = String(t).match(/consigne\s*[:\-–]?\s*(.+)/i);
    const v = (m ? m[1] : String(t).replace(/^\s*(\d+\)|[a-z]\))\s*/i, '')).trim();
    return esc(v.charAt(0).toUpperCase() + v.slice(1));
  };

  let lastSection = null;
  const order = qs.qorder || [...q.questions.keys()];
  const qpos = Math.min(qs.pos || 0, order.length - 1);
  const en = d.group === 'anglais';
  const whyBtn = (i) => `<button class="btn btn-sm why-btn" data-action="why" data-i="${i}" aria-expanded="false" title="Comprendre mon erreur">${icon('info')}Pourquoi ?</button>`;
  const whyPanel = (i) => {
    const x = q.questions[i];
    const lines = whyWrong(x, qs.answers[i], { en: en || !!x.strict, all: q.questions });
    return `<div class="why" id="why-${i}" hidden>${lines.map((t) => `<p>${esc(t).replace(/« ([^»]+) »/g, '« <b>$1</b> »')}</p>`).join('')}</div>`;
  };
  const one = (i, pos) => {
    const x = q.questions[i];
    const sec = kind !== 'recall' && kind !== 'train' && x.section && x.section !== lastSection ? `<div class="q-section">${esc(x.section)}</div>` : '';
    if (x.section) lastSection = x.section;
    const say = x.audio ? audioSay(x.audio) : '';
    const prompt = x.dictate ? `Écris la phrase que tu entends <button class="btn btn-sm dict-play" data-action="say-dict" data-t="${esc(x.dictate)}">${icon('volume')}Écouter</button>` : promptHTML(x);
    let body;
    if (x.type === 'text') {
      const ok = qs.submitted && isOk(qs, x, i);
      const chips = x.words?.length && !qs.submitted ? `<div class="words">${x.words.map((w) => `<button class="word" data-word="${esc(w)}" data-for="${i}">${esc(w)}</button>`).join('')}<button class="word clear" data-clear="${i}">Effacer</button></div>` : '';
      body = chips + `<input class="answer ${qs.submitted ? (ok ? 'right' : 'wrong') : ''}" data-text="${i}" value="${esc(qs.answers[i] ?? '')}" placeholder="${qs.submitted ? 'Pas de réponse' : 'Ta réponse…'}" autocomplete="off" spellcheck="false" ${qs.submitted ? 'disabled' : ''}>
        ${qs.submitted && !ok ? `<div class="explain force-row"><span>${icon('check', 'ok-ico')} <b>${esc(x.accept[0])}</b></span><span class="flex">${whyBtn(i)}${qs.answers[i]?.trim() ? `<button class="btn btn-sm" data-action="force-ok" data-i="${i}" title="Compter cette réponse comme juste">J'avais juste</button>` : ''}</span></div>${whyPanel(i)}` : ''}
        ${qs.submitted && qs.forced?.[i] ? `<div class="explain">${icon('check', 'ok-ico')} Validée à la main · réponse attendue : <b>${esc(x.accept[0])}</b></div>` : ''}`;
    } else {
      body = `<div class="choices ${qs.submitted ? 'locked' : ''}">
        ${(qs.orders?.[i] || x.choices.map((_, j) => j)).map((j) => {
          const ch = x.choices[j];
          let cls = qs.answers[i] === j ? 'sel' : '';
          if (qs.submitted) cls = j === x.answer ? 'right' : qs.answers[i] === j ? 'wrong' : '';
          return `<button class="choice ${cls}" data-choice="${i}:${j}"><span class="radio"></span>${esc(ch)}</button>`;
        }).join('')}
      </div>${qs.submitted && !isOk(qs, x, i) ? `<div class="explain force-row">${whyBtn(i)}</div>${whyPanel(i)}` : ''}`;
    }
    return `${sec}<div class="card q">
      ${x.src ? `<div class="q-src">${esc(x.src.domain)} · ${esc(x.src.title)}</div>` : ''}
      ${(kind === 'recall' || kind === 'train') && (x.section || x.ctx) ? `<div class="q-hint">${x.section ? hint(x.section) : esc(x.ctx)}</div>` : x.ctx ? `<div class="q-hint">${esc(x.ctx)}</div>` : ''}
      ${x.type === 'text' && !qs.submitted ? '<div class="q-kind">Réponse écrite</div>' : ''}
      <div class="q-title"><span class="n">${String(pos + 1).padStart(2, '0')}</span><span class="q-text">${prompt}</span>${say}</div>
      ${body}
      ${qs.submitted && x.explain && isOk(qs, x, i) ? `<div class="explain">${icon('info', 'dim')} ${esc(x.explain)}</div>` : ''}
    </div>`;
  };
  const items = qs.submitted ? `<div class="section-title" style="margin-top:28px">Correction</div>${order.map(one).join('')}` : `<div class="q-step" data-step="${qpos}">${one(order[qpos], qpos)}</div>`;

  const answered = qs.answers.filter((a) => a !== null && a !== '').length;
  const scopeName = (sc) => (sc === 'all' ? 'tous domaines' : (state.domains.find((x) => scopeOf(x) === sc)?.name || ''));
  const intro = kind === 'recall' && recallNext && !qs.submitted
    ? `<div class="card gate">${icon('lock')}<span><b>Rappel ${esc(scopeName(recallSet?.scope))} du jour</b><small>Il faut au moins ${RECALL_PASS} % pour continuer ta séance. Une seule fois par jour pour ce domaine</small></span></div>`
    : q.intro ? `<div class="note-card prose">${q.intro}</div>` : '';
  return `
  <div class="reader quiz-reader">
    <div class="eyebrow"><span style="color:${d.color}">●</span> ${esc(d.name)}</div>
    <h1 class="h1" style="font-size:28px">${esc(title)}</h1>
    <div class="sub" style="margin-bottom:22px">${q.questions.length} questions · réussite à ${pass} %${kind !== 'recall' && kind !== 'practice' && kind !== 'train' && S.bestScore(key) !== null ? ` · meilleur score ${S.bestScore(key)} %` : ''}</div>
    ${qs.submitted ? '' : `<div class="q-progress"><span class="qp-label">Question <b>${qpos + 1}</b> sur ${order.length}</span><span class="qp-count" id="answeredCount">${answered}/${q.questions.length} répondues</span></div>
      <div class="qp-bar"><i style="width:${Math.round(((qpos + 1) / order.length) * 100)}%"></i></div>`}
    ${result}${qs.submitted || qpos === 0 ? intro : q.intro ? `<details class="q-intro"${ctxText(q.intro).length < 220 ? ' open' : ''}><summary>${icon('info')}Consigne de l'exercice</summary><div class="prose">${q.intro}</div></details>` : ''}${items}
    ${qs.submitted ? '' : `<div class="qnav">
      <button class="btn btn-ghost" data-action="q-prev" ${qpos === 0 ? 'disabled' : ''}>${icon('left')}Précédente</button>
      <div class="qdots">${order.length <= 40 ? order.map((i, p) => `<button class="qdot ${p === qpos ? 'cur' : ''} ${qs.answers[i] !== null && qs.answers[i] !== '' ? 'on' : ''}" data-action="q-jump" data-p="${p}" title="Question ${p + 1}"></button>`).join('') : ''}</div>
      ${qpos < order.length - 1
        ? `<button class="btn btn-primary" data-action="q-next">Suivante${icon('right')}</button>`
        : `<button class="btn btn-primary" data-action="submit-quiz" title="Les questions sans réponse comptent comme fausses">${icon('check')}Valider</button>`}
    </div>`}
  </div>`;
}

function domainLabel(d) { return d.group ? `${d.name} · ${d.level}` : d.name; }

function ctxText(h) {
  if (!h) return '';
  const el = document.createElement('div');
  el.innerHTML = h;
  const t = el.textContent.replace(/\s+/g, ' ').trim();
  return t.length > 200 ? t.slice(0, 197).replace(/\s\S*$/, '') + '…' : t;
}
function promptHTML(x) {
  const blank = '<span class="blank"></span>';
  const m = x.type === 'text' && String(x.q).match(/^(.*?[^\s_])\s*_{3,}\s*\.?\s*$/);
  if (m) {
    const head = m[1].trim(), words = head.replace(/[.,;:!?)]+$/, '').replace(/^(\d+\.|[a-z]\)|-)\s*/i, '').split(/\s+/).filter(Boolean);
    const last = (words[words.length - 1] || '').toLowerCase().replace(/^-/, '');
    const stop = /^(is|are|am|was|were|be|a|an|the|to|of|in|on|at|for|and|or|it|it's|i|you|he|she|we|they|his|her|my|your|their|very|ever|have|right|'ll|i'll)$/;
    const re = new RegExp(`(^|[^a-z])${last.replace(/[^a-z'’]/g, '')}([^a-z]|$)`, 'i');
    const transform = words.length === 1 || /[.?!)»]$/.test(head) || x.accept?.some((a) => re.test(a));
    if (last && !stop.test(last) && /[a-z]/.test(last) && transform) return `${esc(head)} <span class="q-arrow">→</span> ${blank}`;
  }
  return esc(x.q).replace(/_{3,}/g, blank);
}

const needsLesson = (x) => /^\s*_{3,}\s*$/.test(x.q || '') && !x.words?.length && (x.choices?.length || 0) > 5;
function recallPool(scope) {
  const out = [];
  state.domains.forEach((d) => {
    if (!d.modules.length || !S.isUnlocked(d)) return;
    if (scope !== 'all' && (d.group || d.id) !== scope) return;
    d.modules.forEach((m, mi) => {
      m.lessons.forEach((l, li) => {
        if (!S.isLessonDone(d, l)) return;
        const t = +state.progress.lessons[S.lessonKey(d, l)] || 0, skey = `${d.id}/${l.id}`;
        const src = { domain: domainLabel(d), title: l.title, go: { name: 'lesson', id: d.id, mi, li } };
        const g0 = G.generatorFor(d, l);
        const ctx = ctxText(l.exercise?.intro) || (g0 ? G.generate(g0, 1)[0]?.section : '') || `Exercice de la leçon « ${l.title} »`;
        l.exercise?.questions.forEach((x, i) => { if (!needsLesson(x)) out.push({ ...x, ctx, qid: `${skey}#${i}`, skey, t, src }); });
        const g = G.generatorFor(d, l);
        if (g) G.generate(g, 3).forEach((x, i) => out.push({ ...x, qid: `gen:${skey}#${i}`, skey, t, src }));
      });
      if (m.quiz && S.isPassed(S.quizKey(d, m), m.quiz)) {
        let sec;
        const qk = S.quizKey(d, m), t = Math.max(...(state.progress.attempts[qk] || []).map((a) => a.date || 0), 0);
        m.quiz.questions.forEach((x, i) => {
          if (x.section) sec = x.section;
          out.push({ ...x, section: x.section || sec, ctx: x.ctx || ctxText(m.quiz.intro), qid: `${qk}#${i}`, skey: qk, t, src: { domain: domainLabel(d), title: m.quiz.title || m.title, go: { name: 'domain', id: d.id } } });
        });
      }
    });
  });
  return out;
}

function recallReview(q, qs) {
  const wrong = q.questions.map((x, i) => ({ x, ok: isOk(qs, x, i) })).filter((r) => !r.ok);
  if (!wrong.length) return `<div class="card note-card" style="margin-bottom:16px">Aucune erreur : tout est bien ancré, Camarade</div>`;
  const seen = new Set();
  const rows = wrong.filter((r) => { const k = r.x.src.title; if (seen.has(k)) return false; seen.add(k); return true; });
  return `<div class="section-title">À revoir</div><div class="card group" style="margin-bottom:24px">${rows.map((r) => `
    <button class="group-row" data-go='${JSON.stringify(r.x.src.go)}'>
      <span class="gr-ico" style="background:var(--raised);color:var(--accent)">${icon('book')}</span>
      <span class="gr-main"><span class="gr-title">${esc(r.x.src.title)}</span><span class="gr-sub">${esc(r.x.src.domain)}</span></span>
      <span class="dim">${icon('chevron')}</span>
    </button>`).join('')}</div>`;
}

function recall() {
  crumbs([{ label: 'Rappel' }]);
  const scopes = [];
  const seen = new Set();
  state.domains.forEach((d) => { const k = d.group || d.id; if (!d.modules.length || seen.has(k)) return; seen.add(k); scopes.push({ id: k, label: d.name, d }); });
  if (!scopes.some((x) => x.id === recallScope)) recallScope = (scopes.find((x) => recallPool(x.id).length) || scopes[0] || { id: 'all' }).id;
  const pool = recallPool(recallScope);
  const lessons = new Set(pool.map((x) => x.src.title)).size;
  const hist = (state.progress.recalls || []).slice(-6).reverse();
  const done = recallDoneToday(recallScope), tried = recallsToday(recallScope).length > 0;
  const sd = scopes.find((x) => x.id === recallScope)?.d;
  const scopeLabel = (sc) => scopes.find((x) => x.id === sc)?.label || '';
  return `
  <div class="page-head"><div><h1 class="h1">Rappel</h1>
    <div class="sub">Dix questions tirées de ce que tu as déjà vu. Les erreurs reviennent en priorité. Il faut ${RECALL_PASS} % pour continuer le cours</div></div></div>
  ${scopes.length > 1 ? `<div class="segmented" style="margin-bottom:18px">${scopes.map((x) => `<button class="${x.id === recallScope ? 'on' : ''}" data-action="recall-scope" data-scope="${esc(x.id)}">${esc(x.label)}${recallDoneToday(x.id) ? ' ✓' : ''}</button>`).join('')}</div>` : ''}
  <div class="card recall-hero" style="--c:${sd?.color || 'var(--accent)'}">
    <div class="recall-ico">${icon('brain')}</div>
    <div style="flex:1;min-width:0">
      <div class="flex" style="gap:10px;margin-bottom:6px"><span class="pill ${done ? 'ok' : tried ? 'ko' : 'wait'}">${done ? 'Réussi aujourd\'hui' : tried ? `À refaire · ${RECALL_PASS} % requis` : 'À faire aujourd\'hui'}</span></div>
      <div class="resume-title" style="margin:0 0 4px">${pool.length ? `${Math.min(10, pool.length)} questions prêtes` : 'Rien à réviser pour l\'instant'}</div>
      <div class="muted">${pool.length ? `Tirées parmi ${pool.length} questions de ${plural(lessons, 'leçon')} et bilans déjà faits` : 'Termine au moins une leçon avec exercice pour débloquer le rappel'}</div>
    </div>
    <button class="btn btn-primary btn-lg" data-action="start-recall" ${pool.length ? '' : 'disabled'}>${done ? 'Nouveau rappel' : 'Lancer le rappel'}${icon('right')}</button>
  </div>
  ${hist.length ? `<div class="section-title" style="margin-top:28px">Derniers rappels</div><div class="card group">${hist.map((h) => `
    <div class="group-row" style="cursor:default"><span class="gr-main"><span class="gr-title">${new Date(h.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</span><span class="gr-sub">${esc(scopeLabel(h.scope)) || 'Rappel'} · ${h.n} questions</span></span>
    <span class="hist-bar"><i style="width:${h.pct}%;background:${h.pct >= 70 ? 'var(--green)' : 'var(--red)'}"></i></span>
    <span class="mono gr-score" style="color:${h.pct >= 70 ? 'var(--green)' : '#f07a7d'}">${h.pct} %</span></div>`).join('')}</div>` : ''}`;
}

function domainWorks(d) {
  const seen = state.progress.works || {};
  const k = (w) => `${d.id}/${w.id}`;
  const section = (type, title) => {
    const list = d.works.filter((w) => w.type === type);
    if (!list.length) return '';
    const n = list.filter((w) => seen[k(w)]).length;
    return `<div class="section-title flex between"><span>${title}</span><span class="dim" style="font-weight:400">${n}/${list.length} ${type === 'film' ? 'vus' : 'lus'}</span></div>
    <div class="card group works">${list.map((w) => `
      <div class="group-row work ${seen[k(w)] ? 'seen' : ''}">
        <button class="check ${seen[k(w)] ? 'on' : ''}" data-action="toggle-work" data-key="${k(w)}" data-d="${d.id}" data-w="${w.id}" title="${type === 'film' ? 'Marquer comme vu' : 'Marquer comme lu'}">${seen[k(w)] ? icon('check') : ''}</button>
        <span class="gr-main"><span class="gr-title">${esc(w.title)} <span class="dim" style="font-weight:400">· ${esc(w.author)}, ${esc(String(w.year))}</span></span>
        <span class="work-why">${esc(w.why)}</span></span>
        <span class="work-side">
          <span class="mono dim" style="font-size:12.5px;white-space:nowrap">${esc(w.length || '')}</span>
          ${w.quiz ? (() => { const b = S.bestScore(`${d.id}/work/${w.id}`); return `<button class="btn btn-sm" data-go='${JSON.stringify({ name: 'quiz', id: d.id, mi: 'work', w: w.id })}'>${b === null ? 'Contrôle' : `<span class="${b >= S.passScore(w.quiz) ? 'up' : 'ko-t'}">${b} %</span>`}</button>`; })() : ''}
        </span>
      </div>`).join('')}</div>`;
  };
  const best = d.worksQuiz ? S.bestScore(`${d.id}/works`) : null;
  const allSeen = d.works.every((w) => seen[k(w)]);
  return `${section('film', 'Films à voir')}<div style="height:20px"></div>${section('livre', 'Livres à lire')}
  ${d.worksQuiz ? `<div class="card exam-row" style="margin-top:20px">
    <div class="flex" style="gap:16px"><span class="mod-num ${best !== null && best >= S.passScore(d.worksQuiz) ? 'done' : ''}">${icon('trophy')}</span>
    <div><div class="mod-title">Contrôle final des œuvres</div><div class="mod-sub">${d.worksQuiz.questions.length} questions mêlant films et livres${best !== null ? ` · meilleur score ${best} %` : ''}</div></div></div>
    ${allSeen ? `<button class="btn btn-primary" data-go='${JSON.stringify({ name: 'quiz', id: d.id, mi: 'works' })}'>${best !== null ? 'Repasser' : 'Passer le contrôle final'}</button>` : `<span class="dim flex" style="font-size:12.5px">${icon('lock')}Coche toutes les œuvres</span>`}
  </div>` : ''}`;
}

function settings() {
  crumbs([{ label: 'Paramètres' }]);
  const size = new Blob([JSON.stringify(state)]).size;
  return `
  <div class="page-head"><div><h1 class="h1">Paramètres</h1></div></div>
  <div class="settings">
    <div class="section-title">Profil</div>
    <div class="card group">
      <button class="group-row" data-action="profile">
        ${avatarHTML(40)}
        <span class="gr-main"><span class="gr-title">${esc(state.profile.name || 'Camarade')}</span><span class="gr-sub">Nom et photo de profil</span></span>
        <span class="dim">${icon('chevron')}</span>
      </button>
    </div>

    <div class="section-title">Données</div>
    <div class="card group">
      <button class="group-row" data-action="export">
        <span class="gr-ico">${icon('download')}</span>
        <span class="gr-main"><span class="gr-title">Exporter une sauvegarde</span><span class="gr-sub">Domaines, progression et profil · ${(size / 1024).toFixed(1)} Ko stockés sur ce PC</span></span>
        <span class="dim">${icon('chevron')}</span>
      </button>
      <button class="group-row" data-action="import-all">
        <span class="gr-ico">${icon('upload')}</span>
        <span class="gr-main"><span class="gr-title">Restaurer une sauvegarde</span><span class="gr-sub">Remplace les données actuelles par celles du fichier</span></span>
        <span class="dim">${icon('chevron')}</span>
      </button>
      ${state.backup?.dir ? `<button class="group-row" data-action="open-backups" title="Copier le chemin">
        <span class="gr-ico">${icon('check')}</span>
        <span class="gr-main"><span class="gr-title">Copie automatique quotidienne</span><span class="gr-sub">Dernière : ${esc(state.backup.last || '')} · 8 copies gardées dans ${esc(state.backup.dir)}</span></span>
        <span class="dim">${icon('chevron')}</span>
      </button>` : invoke ? `<div class="group-row" style="cursor:default"><span class="gr-ico">${icon('clock')}</span><span class="gr-main"><span class="gr-title">Copie automatique quotidienne</span><span class="gr-sub">${state.backup?.error ? 'Échec : ' + esc(state.backup.error) : 'Première copie au prochain lancement'}</span></span></div>` : ''}
      ${S.corruptCopy() ? `<button class="group-row" data-action="dl-corrupt"><span class="gr-ico">${icon('download')}</span><span class="gr-main"><span class="gr-title">Ancienne sauvegarde illisible</span><span class="gr-sub">Télécharger la copie brute mise de côté</span></span><span class="dim">${icon('chevron')}</span></button>` : ''}
    </div>

    <div class="section-title">Cursus</div>
    <div class="card">
      <div class="muted" style="font-size:13px;margin-bottom:12px">Un cursus importé dans un domaine est un fichier JSON</div>
      <pre class="code">{
  "modules": [{
    "title": "Les bases", "summary": "…",
    "lessons": [{
      "title": "…", "minutes": 12, "content": "&lt;p&gt;HTML&lt;/p&gt;",
      "audio": [{ "title": "Dialogue", "src": "audio/anglais/m1-l1.mp3" }],
      "exercise": { "intro": "&lt;p&gt;Consigne&lt;/p&gt;", "questions": [ … ] }
    }],
    "quiz": { "passScore": 70, "questions": [
      { "q": "…", "choices": ["a","b","c"], "answer": 1 },
      { "type": "text", "q": "She ____ happy.", "accept": ["is", "'s"] }
    ]}
  }],
  "exam": { "passScore": 75, "questions": [ … ] }
}</pre>
      <div class="muted" style="font-size:12.5px;margin-top:12px">Règles : environ la moitié de réponses écrites (noms, dates, lieux, notions courtes) ; dans les QCM, des mauvaises réponses aussi longues et crédibles que la bonne. Les réponses écrites tolèrent accents, majuscules, articles et petites fautes (sauf avec <code>"strictText": true</code>)</div>
    </div>

    <div class="section-title">Zone sensible</div>
    <div class="card group">
      <button class="group-row danger" data-action="reset">
        <span class="gr-ico">${icon('trash')}</span>
        <span class="gr-main"><span class="gr-title">Tout réinitialiser</span><span class="gr-sub">Efface la progression et les domaines, puis réinstalle le cours d'anglais</span></span>
      </button>
    </div>
    <div class="dim mono" style="font-size:11.5px;padding:16px 4px">Neurone v0.17.0</div>
  </div>`;
}

/* ---------------- Profil & menus ---------------- */
function resizeImage(file, size = 256) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const s = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible')); };
    img.src = url;
  });
}

function profileModal() {
  const draft = { name: state.profile.name || 'Camarade', avatar: state.profile.avatar || null };
  const preview = () => (draft.avatar
    ? `<img src="${draft.avatar}" alt="">`
    : `<span>${esc(draft.name.trim().charAt(0).toUpperCase() || 'C')}</span>`);
  openModal(`
    <div class="modal-head"><div class="h2">Profil</div></div>
    <div class="modal-body">
      <div class="profile-edit">
        <button class="avatar-xl" id="pAvatar" title="Changer la photo">${preview()}<i>${icon('upload')}</i></button>
        <div class="flex" style="gap:8px">
          <button class="btn btn-sm" id="pPick">Choisir une photo</button>
          <button class="btn btn-sm btn-ghost" id="pRemove" ${draft.avatar ? '' : 'hidden'}>Retirer</button>
        </div>
      </div>
      <div class="field"><label>Nom</label><input id="pName" maxlength="32" value="${esc(draft.name)}"></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary" id="pSave">Enregistrer</button></div>`,
  (m) => {
    const refresh = () => { $('#pAvatar', m).innerHTML = preview() + `<i>${icon('upload')}</i>`; $('#pRemove', m).hidden = !draft.avatar; };
    const pick = () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        try { draft.avatar = await resizeImage(f); refresh(); } catch (e) { toast(e.message, false); }
      };
      inp.click();
    };
    $('#pAvatar', m).onclick = pick;
    $('#pPick', m).onclick = pick;
    $('#pRemove', m).onclick = () => { draft.avatar = null; refresh(); };
    $('#pName', m).addEventListener('input', (e) => { draft.name = e.target.value; if (!draft.avatar) refresh(); });
    $('#pSave', m).onclick = () => {
      state.profile = { name: draft.name.trim() || 'Camarade', avatar: draft.avatar };
      S.save(); closeModal(); toast('Profil mis à jour'); render();
    };
  });
}

function closeMenu() { document.querySelector('.menu-pop')?.remove(); }

function openMenu(anchor, items) {
  closeMenu();
  const r = anchor.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'menu-pop';
  el.innerHTML = items.map((it) => it === '-' ? '<div class="menu-sep"></div>' : `<button class="menu-item ${it.danger ? 'danger' : ''}" data-mi="${it.id}">${icon(it.icon)}${it.label}</button>`).join('');
  document.body.appendChild(el);
  el.style.top = `${r.bottom + 6}px`;
  el.style.left = `${Math.max(8, r.right - el.offsetWidth)}px`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mi]'); if (!b) return;
    e.stopPropagation();
    closeMenu();
    items.find((x) => x.id === b.dataset.mi)?.run();
  });
}

function emptyBlock(ico, title, text) {
  return `<div class="empty"><div class="em-ico">${icon(ico)}</div><h3>${title}</h3><p>${text}</p></div>`;
}

/* ---------------- Modals & toasts ---------------- */
function toast(msg, ok = true) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="toast-app"><img src="logo.png" alt=""></span><span class="toast-body"><b>Neurone</b><small>${esc(msg)}</small></span><span class="toast-state ${ok ? 'ok' : 'ko'}">${icon(ok ? 'check' : 'info')}</span>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 3200);
}

function openModal(html, onMount) {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal" role="dialog">${html}</div>`;
  root.hidden = false;
  onMount?.(root.firstElementChild);
}
function closeModal() { $('#modalRoot').hidden = true; $('#modalRoot').innerHTML = ''; }

function confirmModal(title, text, label, fn) {
  openModal(`<div class="modal-head"><div class="h2">${title}</div></div><div class="modal-body"><div class="muted">${text}</div></div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-danger" id="okBtn">${label}</button></div>`,
  (m) => { $('#okBtn', m).onclick = () => { closeModal(); fn(); }; });
}

function rhythmFields(sc) {
  return `<div class="field rhythm"><label>Ton rythme</label>
    <div class="rh-row">
      <div class="rh-min"><input id="rMin" type="number" min="5" max="480" step="5" value="${sc.minutes}"><span>min / jour</span></div>
      <div class="chips" id="rChips">${[15, 25, 45, 60, 90].map((v) => `<button data-v="${v}" class="${v === sc.minutes ? 'on' : ''}">${v}</button>`).join('')}</div>
    </div>
    <div class="days" id="rDays">${[1, 2, 3, 4, 5, 6, 0].map((x) => `<button data-v="${x}" class="${sc.days.includes(x) ? 'on' : ''}" title="${PL.DAY_NAMES[x]}">${PL.DAY_SHORT[x]}</button>`).join('')}</div>
    <div class="rh-sum" id="rSum"></div>
  </div>`;
}

function bindRhythm(m, sc, extra) {
  const sum = () => {
    const w = PL.weeklyMinutes(sc);
    $('#rSum', m).innerHTML = sc.days.length ? `<strong>${fmtMin(w)}</strong> par semaine · ${PL.daysLabel(sc.days)}${extra ? extra(sc) : ''}` : '<span class="warn">Choisis au moins un jour</span>';
  };
  $('#rMin', m).addEventListener('input', (e) => {
    sc.minutes = Math.max(5, Math.min(480, parseInt(e.target.value, 10) || 5));
    $('#rChips', m).querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.v === sc.minutes));
    sum();
  });
  $('#rChips', m).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    sc.minutes = +b.dataset.v; $('#rMin', m).value = sc.minutes;
    $('#rChips', m).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    sum();
  });
  $('#rDays', m).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const v = +b.dataset.v;
    sc.days = sc.days.includes(v) ? sc.days.filter((x) => x !== v) : [...sc.days, v];
    b.classList.toggle('on', sc.days.includes(v));
    sum();
  });
  sum();
  return sum;
}

function rhythmModal(d) {
  const sc = { minutes: PL.schedule(d).minutes, days: [...PL.schedule(d).days] };
  const p = PL.plan(d);
  openModal(`
    <div class="modal-head"><div class="h2">Rythme · ${esc(d.name)}</div><div class="muted" style="margin-top:4px">Le planning et la date de fin seront recalculés à partir d'aujourd'hui</div></div>
    <div class="modal-body">${rhythmFields(sc)}</div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary" id="rSave">Enregistrer</button></div>`,
  (m) => {
    bindRhythm(m, sc, (x) => (p.remainingMin && x.days.length ? ` · reste ${fmtMin(p.remainingMin)}, soit ~${Math.ceil(p.remainingMin / x.minutes)} séances` : ''));
    $('#rSave', m).onclick = () => {
      if (!sc.days.length) return toast('Choisis au moins un jour', false);
      d.schedule = { minutes: sc.minutes, days: sc.days, target: null };
      PL.ensureTarget(d); S.save(); closeModal();
      toast('Rythme mis à jour'); render();
    };
  });
}

function newDomainModal() {
  const f = { color: COLORS[state.domains.length % COLORS.length], icon: 'book', level: 'Débutant', unit: 'mois' };
  openModal(`
    <div class="modal-head"><div class="h2">Nouveau domaine</div><div class="muted" style="margin-top:4px">Choisis ton rythme, puis un cours de la bibliothèque ou un domaine à construire</div></div>
    <div class="modal-body">
      ${rhythmFields(PL.DEFAULT_SCHEDULE)}
      ${catalog.length ? `<div class="field"><label>Depuis la bibliothèque</label><div class="lib">${catalog.filter((c) => !c.group || c.levelOrder === 1).map((c) => {
        const lv = c.group ? catalog.filter((x) => x.group === c.group) : [c];
        const has = state.domains.some((d) => d.courseId === c.id);
        return `<div class="lib-item"><div class="dc-icon" style="color:${c.color}">${icon(c.icon)}</div>
          <div style="flex:1;min-width:0"><div class="row-title">${esc(c.name)} <span class="dim">· ${lv.length > 1 ? lv.map((x) => esc(x.level)).join(', ') : esc(c.level)}</span></div><div class="row-sub">${lv.length > 1 ? `${lv.length} niveaux · ${lv.reduce((a, x) => a + x.lessons, 0)} leçons` : `${plural(c.modules, 'module')} · ${c.lessons} leçons`}</div></div>
          <button class="btn btn-sm" data-lib="${c.id}" ${has ? 'disabled' : ''}>${has ? 'Déjà ajouté' : 'Ajouter'}</button></div>`;
      }).join('')}</div></div><div class="or"><span>ou crée un domaine personnalisé</span></div>` : ''}
      <div class="field"><label>Nom du domaine</label><input id="fName" maxlength="40" placeholder="Ex. Anglais, Philosophie, Python…"><div class="err" id="fErr" hidden>Donne un nom à ce domaine.</div></div>
      <div class="field"><label>Objectif</label><textarea id="fGoal" maxlength="200" placeholder="Ex. Atteindre un niveau B2 et suivre une série sans sous-titres."></textarea></div>
      <div class="row2">
        <div class="field"><label>Durée</label><div class="flex"><input id="fDur" type="number" min="1" max="52" value="3" style="width:80px">
          <div class="seg" id="fUnit" style="flex:1"><button data-v="semaines">Semaines</button><button data-v="mois" class="on">Mois</button></div></div></div>
        <div class="field"><label>Niveau de départ</label><div class="seg" id="fLevel"><button class="on" data-v="Débutant">Débutant</button><button data-v="Intermédiaire">Inter.</button><button data-v="Avancé">Avancé</button></div></div>
      </div>
      <div class="field"><label>Couleur</label><div class="swatches" id="fColor">${COLORS.map((c) => `<button class="swatch ${c === f.color ? 'on' : ''}" data-v="${c}" style="background:${c};color:${c}"></button>`).join('')}</div></div>
      <div class="field"><label>Icône</label><div class="icons-pick" id="fIcon">${DOMAIN_ICONS.map((i) => `<button data-v="${i}" class="${i === f.icon ? 'on' : ''}">${icon(i)}</button>`).join('')}</div></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary" id="fCreate">Créer le domaine</button></div>`,
  (m) => {
    const sc = { minutes: PL.DEFAULT_SCHEDULE.minutes, days: [...PL.DEFAULT_SCHEDULE.days] };
    const durWeeks = () => { const n = Math.max(1, Math.min(52, parseInt($('#fDur', m).value, 10) || 1)); return f.unit === 'mois' ? n * 4 : n; };
    const refresh = bindRhythm(m, sc, (x) => ` · <span class="dim">domaine personnalisé : ${fmtMin(PL.weeklyMinutes(x) * durWeeks())} au total</span>`);
    $('#fDur', m).addEventListener('input', refresh);
    $('#fUnit', m).addEventListener('click', () => setTimeout(refresh));
    const okDays = () => { if (!sc.days.length) { toast('Choisis au moins un jour', false); return false; } return true; };
    const pick = (id, k) => $(id, m).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $(id, m).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      f[k] = b.dataset.v;
    });
    pick('#fUnit', 'unit'); pick('#fLevel', 'level'); pick('#fColor', 'color'); pick('#fIcon', 'icon');
    if (!catalog.length) $('#fName', m).focus();
    const create = () => {
      const name = $('#fName', m).value.trim();
      if (!okDays()) return;
      if (!name) { $('#fErr', m).hidden = false; if (!catalog.length) $('#fName', m).focus(); return; }
      const n = Math.max(1, Math.min(52, parseInt($('#fDur', m).value, 10) || 1));
      const d = {
        id: S.uid(), name, goal: $('#fGoal', m).value.trim(), description: '', color: f.color, icon: f.icon, level: f.level,
        durationWeeks: f.unit === 'mois' ? n * 4 : n, createdAt: Date.now(), modules: [], exam: null,
        schedule: { minutes: sc.minutes, days: [...sc.days], target: null }
      };
      state.domains.push(d); S.save(); closeModal();
      toast(`Domaine « ${name} » créé`);
      go({ name: 'domain', id: d.id });
    };
    $('#fCreate', m).onclick = create;
    m.querySelectorAll('[data-lib]').forEach((b) => (b.onclick = async () => {
      if (!okDays()) return;
      b.disabled = true; b.textContent = 'Ajout…';
      try {
        const entry = catalog.find((c) => c.id === b.dataset.lib);
        if (entry.group) state.removedGroups = (state.removedGroups || []).filter((g) => g !== entry.group);
        const d = await addCourse(entry, { minutes: sc.minutes, days: [...sc.days] });
        await syncGroups();
        closeModal(); toast(`« ${d.name} » ajouté`); go({ name: 'domain', id: d.id });
      } catch (e) { toast('Impossible de charger ce cours', false); b.disabled = false; b.textContent = 'Ajouter'; }
    }));
    $('#fName', m).addEventListener('keydown', (e) => e.key === 'Enter' && create());
  });
}

let fileHandler = null;
function pickFile(fn) { fileHandler = fn; $('#fileInput').value = ''; $('#fileInput').click(); }
$('#fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file || !fileHandler) return;
  try { fileHandler(await file.text()); } catch (err) { toast(err.message || 'Fichier illisible', false); }
});

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------------- Actions ---------------- */
function qStep(p) {
  const qs = quizSession;
  if (!qs || qs.submitted) return;
  const n = qs.answers.length;
  const cur = qs.pos || 0;
  qs.pos = Math.max(0, Math.min(n - 1, p));
  render();
  const st = $('.q-step');
  if (st) st.classList.add(qs.pos < cur ? 'back' : 'fwd');
  const inp = $('.q-step [data-text]');
  if (inp) inp.focus({ preventScroll: true });
}

const actions = {
  'new-domain': newDomainModal,
  profile: profileModal,
  'domain-menu': (el) => {
    const d = S.getDomain(el.dataset.id);
    openMenu(el, [
      ...(d.modules.length ? [{ id: 'r', icon: 'calendar', label: 'Modifier le rythme', run: () => rhythmModal(d) }] : []),
      { id: 'i', icon: 'upload', label: d.modules.length ? 'Remplacer le cursus' : 'Importer un cursus', run: () => actions['import-curriculum'](el) },
      '-',
      { id: 'x', icon: 'trash', label: 'Supprimer le domaine', danger: true, run: () => actions['delete-domain'](el) }
    ]);
  },
  'edit-rhythm': (el) => rhythmModal(S.getDomain(el.dataset.id)),
  'delete-domain': (el) => {
    const d = S.getDomain(el.dataset.id);
    confirmModal('Supprimer ce domaine ?', `« ${esc(d.name)} »${d.group ? ' (tous les niveaux)' : ''} et toute sa progression seront supprimés définitivement.`, 'Supprimer', () => {
      S.deleteDomain(d.id); toast('Domaine supprimé'); go(HOME);
    });
  },
  'import-curriculum': (el) => pickFile((text) => {
    const d = S.getDomain(el.dataset.id);
    const c = S.normalizeCurriculum(JSON.parse(text));
    const apply = () => { d.modules = c.modules; d.exam = c.exam; d.demo = false; S.save(); toast(`Cursus importé : ${plural(c.modules.length, 'module')}`); render(); };
    d.modules.length ? confirmModal('Remplacer le cursus ?', 'Le cursus actuel de ce domaine sera remplacé. La progression des leçons ayant le même identifiant est conservée.', 'Remplacer', apply) : apply();
  }),
  'toggle-lesson': () => {
    const d = S.getDomain(route.id), l = d.modules[route.mi].lessons[route.li];
    const was = S.isLessonDone(d, l);
    S.setLessonDone(d, l, !was);
    if (!was) toast('Leçon terminée');
    render();
  },
  'next-lesson': (el) => {
    const d = S.getDomain(route.id), l = d.modules[route.mi].lessons[route.li];
    if (!S.isLessonDone(d, l)) S.setLessonDone(d, l, true);
    const n = JSON.parse(el.dataset.next);
    if (!S.moduleState(d, n.mi).unlocked) { toast('Réussis le test du module pour débloquer la suite', false); return go({ name: 'quiz', id: d.id, mi: route.mi }); }
    go({ name: 'lesson', id: d.id, ...n });
  },
  'submit-quiz': () => {
    const c = quizCtx();
    if (!c) return;
    const qs = quizSession;
    qs.correct = c.q.questions.filter((x, i) => answerOk(x, qs.answers[i])).length;
    if (c.kind === 'practice') {
      qs.pct = Math.round((qs.correct / c.q.questions.length) * 100);
    } else if (c.kind === 'train') {
      qs.pct = Math.round((qs.correct / c.q.questions.length) * 100);
      trackRecall(c.q, qs.answers, false);
      S.save();
    } else if (c.kind === 'recall') {
      qs.pct = Math.round((qs.correct / c.q.questions.length) * 100);
      (state.progress.recalls ||= []).push({ date: Date.now(), pct: qs.pct, n: c.q.questions.length, scope: recallSet?.scope || 'all' });
      trackRecall(c.q, qs.answers);
      S.save();
    } else {
      qs.pct = S.recordAttempt(qs.key, c.d.id, qs.correct, c.q.questions.length);
      const base = c.kind === 'exercise' ? `${c.d.id}/${c.l.id}` : c.kind === 'quiz' ? qs.key : null;
      if (base) { trackRecall({ questions: c.q.questions.map((x, i) => ({ ...x, qid: `${base}#${i}` })) }, qs.answers, false); S.save(); }
    }
    if (c.kind === 'exercise' && qs.pct >= S.passScore(c.q) && !S.isLessonDone(c.d, c.l)) S.setLessonDone(c.d, c.l, true);
    qs.submitted = true;
    render();
    $('#view').scrollTo({ top: 0, behavior: 'smooth' });
  },
  why: (el) => {
    const p = document.getElementById('why-' + el.dataset.i);
    if (!p) return;
    p.hidden = !p.hidden;
    el.setAttribute('aria-expanded', !p.hidden);
  },
  'force-ok': (el) => {
    const c = quizCtx(), qs = quizSession, i = +el.dataset.i;
    if (!c || !qs?.submitted || (qs.forced ||= {})[i] || isOk(qs, c.q.questions[i], i)) return;
    qs.forced[i] = true;
    const n = c.q.questions.length;
    qs.correct = c.q.questions.filter((x, j) => isOk(qs, x, j)).length;
    qs.pct = Math.round((qs.correct / n) * 100);
    const P = state.progress, miss = P.recallMiss || {};
    const x = c.q.questions[i];
    const qid = x.qid || (c.kind === 'exercise' ? `${c.d.id}/${c.l.id}#${i}` : c.kind === 'quiz' ? `${qs.key}#${i}` : null);
    if (qid && miss[qid] && (miss[qid] -= 2) <= 0) delete miss[qid];
    if (c.kind === 'recall') { const r = P.recalls?.at(-1); if (r) r.pct = qs.pct; }
    else if (!['practice', 'train'].includes(c.kind)) { const a = P.attempts[qs.key]?.at(-1); if (a) Object.assign(a, { pct: qs.pct, correct: qs.correct }); }
    if (c.kind === 'exercise' && qs.pct >= S.passScore(c.q) && !S.isLessonDone(c.d, c.l)) S.setLessonDone(c.d, c.l, true);
    S.save();
    const y = $('#view').scrollTop;
    render();
    $('#view').scrollTop = y;
    toast('Réponse comptée comme juste');
  },
  'q-next': () => qStep((quizSession.pos || 0) + 1),
  'q-prev': () => qStep((quizSession.pos || 0) - 1),
  'q-jump': (el) => qStep(+el.dataset.p),
  'retry-quiz': () => { if (route.gen) return actions['start-practice'](); if (route.mi === 'train') return actions[recallSet?.dict ? 'start-dict' : 'start-train']({ dataset: { id: route.id } }); if (route.mi === 'recall') return actions['start-recall'](); quizSession = null; render(); $('#view').scrollTop = 0; },
  'start-practice': () => {
    const d = S.getDomain(route.id), l = d?.modules[route.mi]?.lessons[route.li], t = G.generatorFor(d, l);
    if (!t) return;
    practiceSet = { id: Date.now(), d, l, q: { passScore: 80, questions: G.generate(t) } };
    quizSession = null;
    go({ name: 'quiz', id: d.id, mi: route.mi, li: route.li, gen: practiceSet.id });
    $('#view').scrollTop = 0;
  },
  'start-recall': () => {
    if (!buildRecall(recallScope)) return toast('Termine au moins une leçon pour lancer un rappel', false);
    go({ name: 'quiz', mi: 'recall' });
  },
  'start-train': (el) => {
    const d = S.getDomain(el.dataset.id || route.id);
    if (!d || !buildRecall(scopeOf(d), true)) return toast('Termine au moins une leçon pour t\'entraîner', false);
    quizSession = null;
    go({ name: 'quiz', mi: 'train', id: d.id });
  },
  'start-dict': (el) => {
    const d = S.getDomain(el.dataset.id || route.id);
    if (!d || !buildDictee(d)) return toast('Termine quelques leçons pour débloquer la dictée', false);
    quizSession = null;
    go({ name: 'quiz', mi: 'train', id: d.id });
  },
  'say-dict': (el) => sayEn(el.dataset.t),
  'recall-scope': (el) => { recallScope = el.dataset.scope; render(); },
  'toggle-work': (el) => {
    const k = el.dataset.key;
    state.progress.works ||= {};
    const adding = !state.progress.works[k];
    if (adding) state.progress.works[k] = Date.now(); else delete state.progress.works[k];
    S.save(); const top = $('#view').scrollTop; render(); $('#view').scrollTop = top;
    const d = S.getDomain(el.dataset.d), w = d?.works?.find((x) => x.id === el.dataset.w);
    if (adding && w?.quiz && S.bestScore(`${d.id}/work/${w.id}`) === null) {
      openModal(`<div class="modal-head"><div class="h2">${esc(w.title)}</div><div class="muted" style="margin-top:4px">${w.type === 'film' ? 'Vu' : 'Lu'} ! Tu veux vérifier ce que tu en as retenu ?</div></div>
        <div class="modal-body"><div class="muted">Un contrôle de ${w.quiz.questions.length} questions sur ${w.type === 'film' ? 'le film' : 'le livre'}, réussi à partir de ${S.passScore(w.quiz)} %</div></div>
        <div class="modal-foot"><button class="btn btn-ghost" data-close>Plus tard</button><button class="btn btn-primary" id="wGo">Passer le contrôle</button></div>`,
      (m) => { $('#wGo', m).onclick = () => { closeModal(); go({ name: 'quiz', id: d.id, mi: 'work', w: w.id }); }; });
    }
  },
  'dl-corrupt': () => { const raw = S.corruptCopy(); if (raw) download(`neurone-illisible-${S.today()}.json`, raw); closeModal(); },
  'open-backups': () => { navigator.clipboard?.writeText(state.backup?.dir || '').then(() => toast('Chemin copié')); },
  export: () => { download(`neurone-sauvegarde-${S.today()}.json`, S.exportAll()); toast('Sauvegarde exportée'); },
  'import-all': () => pickFile((text) => confirmModal('Restaurer cette sauvegarde ?', 'Tes données actuelles seront remplacées par celles du fichier.', 'Restaurer', () => {
    try { S.importAll(text); } catch (e) { return toast(e.message, false); }
    hydrate().then(syncPassedExercises).finally(() => { S.save(); toast('Sauvegarde restaurée'); go(HOME); });
  })),
  reset: () => confirmModal('Tout réinitialiser ?', 'Toute ta progression et tes domaines seront effacés. Exporte une sauvegarde avant si besoin.', 'Réinitialiser', () => {
    S.resetAll(); seed().finally(() => { toast('Application réinitialisée'); go(HOME); });
  })
};

document.addEventListener('click', (e) => {
  const t = e.target;
  if (!t.closest('.menu-pop') && !t.closest('[data-action="domain-menu"]')) closeMenu();
  if (t.closest('[data-close]') || t.id === 'modalRoot') return closeModal();
  const a = t.closest('[data-action]');
  if (a && !a.disabled) return actions[a.dataset.action]?.(a);
  const wb = t.closest('[data-word], [data-clear]');
  if (wb && quizSession && !quizSession.submitted) {
    const i = wb.dataset.for ?? wb.dataset.clear;
    const inp = document.querySelector(`[data-text="${i}"]`);
    if (wb.dataset.clear !== undefined) {
      inp.value = '';
      wb.parentElement.querySelectorAll('[data-word]').forEach((b) => (b.disabled = false));
    } else {
      inp.value = (inp.value.trim() ? inp.value.trimEnd() + ' ' : '') + wb.dataset.word;
      wb.disabled = true;
    }
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const c = t.closest('[data-choice]');
  if (c && quizSession && !quizSession.submitted) {
    const [i, j] = c.dataset.choice.split(':').map(Number);
    quizSession.answers[i] = j;
    const top = $('#view').scrollTop; render(); $('#view').scrollTop = top;
    const p = quizSession.pos || 0, key = quizSession.key;
    if (p < quizSession.answers.length - 1) setTimeout(() => { if (quizSession && quizSession.key === key && (quizSession.pos || 0) === p && !quizSession.submitted) qStep(p + 1); }, 320);
    return;
  }
  const tg = t.closest('[data-toggle]');
  if (tg) return tg.parentElement.classList.toggle('open');
  const g = t.closest('[data-go]');
  if (g && !g.disabled) return go(JSON.parse(g.dataset.go));
  const n = t.closest('[data-nav]');
  if (n) return go({ name: n.dataset.nav });
  const dm = t.closest('[data-domain]');
  if (dm) {
    const target = S.getDomain(dm.dataset.domain);
    const here = ['domain', 'lesson', 'quiz'].includes(route.name) && sameGroup(S.getDomain(route.id), target);
    if (here && dm.closest('#domainNav')) { subnavClosed = !subnavClosed; return renderSidebar(); }
    subnavClosed = false;
    return go({ name: 'domain', id: dm.dataset.domain });
  }
});

document.addEventListener('input', (e) => {
  const t = e.target.closest('[data-text]');
  if (!t || !quizSession || quizSession.submitted) return;
  quizSession.answers[+t.dataset.text] = t.value.trim() === '' ? null : t.value;
  const n = quizSession.answers.filter((a) => a !== null && a !== '').length;
  const cnt = $('#answeredCount');
  if (cnt) cnt.textContent = `${n}/${quizSession.answers.length} répondues`;
  const dot = $('.qdot.cur');
  if (dot) dot.classList.toggle('on', t.value.trim() !== '');
});
document.addEventListener('keydown', (e) => {
  const t = e.target.closest?.('[data-text]');
  if (!t || e.key !== 'Enter') return;
  e.preventDefault();
  ($('[data-action="q-next"]') || $('[data-action="submit-quiz"]'))?.click();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#modalRoot').hidden) closeModal();
  if (route.name === 'quiz' && quizSession && !quizSession.submitted && !e.target.closest?.('input, textarea') && $('#modalRoot').hidden) {
    if (e.key === 'ArrowRight') qStep((quizSession.pos || 0) + 1);
    if (e.key === 'ArrowLeft') qStep((quizSession.pos || 0) - 1);
    const k = +e.key;
    if (k >= 1 && k <= 9) document.querySelectorAll('.q-step [data-choice]')[k - 1]?.click();
  }
});

/* ---------------- Sidebar ---------------- */
const narrowMq = matchMedia('(max-width: 900px)');
let narrowOpen = false;
const applySidebar = () => $('#app').classList.toggle('collapsed', narrowMq.matches ? !narrowOpen : !!state.settings.collapsed);
narrowMq.addEventListener('change', () => { narrowOpen = false; applySidebar(); });
function toggleSidebar() {
  if (narrowMq.matches) narrowOpen = !narrowOpen;
  else { state.settings.collapsed = !state.settings.collapsed; S.save(); }
  applySidebar();
}

$('#brandMark').outerHTML = BRAND;
$('#collapseBtn').innerHTML = icon('sidebar');
$('#collapseBtn').onclick = toggleSidebar;
$('#addDomainSide').innerHTML = icon('plus');
$('#profileBtn').dataset.action = 'profile';
if (window.__TAURI__) document.documentElement.classList.add('tauri');
function onViewScroll() {
  const v = $('#view'), top = v.scrollTop;
  $('.topbar').classList.toggle('scrolled', top > 4);
  const h1 = v.querySelector('.h1');
  const show = !!h1 && h1.getBoundingClientRect().bottom < v.getBoundingClientRect().top + 8;
  const bt = $('#barTitle');
  if (show && bt.textContent !== h1.textContent) bt.textContent = h1.textContent;
  bt.classList.toggle('on', show);
  $('#crumbs').classList.toggle('dim-out', show);
  const rp = $('#readProg');
  rp.hidden = route.name !== 'lesson';
  if (!rp.hidden) rp.firstElementChild.style.transform = `scaleX(${Math.min(1, top / Math.max(1, v.scrollHeight - v.clientHeight))})`;
}
$('#view').addEventListener('scroll', onViewScroll, { passive: true });
$('#addDomainSide').dataset.action = 'new-domain';
applySidebar();

async function loadCatalog() {
  try { catalog = await (await fetch('courses/index.json')).json(); } catch { catalog = []; }
}

async function addCourse(entry, sc) {
  const course = await (await fetch(entry.file)).json();
  const d = S.domainFromCourse(course);
  d.schedule = { minutes: (sc || PL.DEFAULT_SCHEDULE).minutes, days: [...(sc || PL.DEFAULT_SCHEDULE).days], target: null };
  state.domains.push(d);
  if (S.isUnlocked(d)) PL.ensureTarget(d);
  S.save();
  return d;
}

async function seed() {
  if (state.seeded !== false) return;
  const first = catalog.find((c) => c.id === 'anglais-debutant');
  try { if (first) await addCourse(first); } catch (e) { console.error(e); }
  state.seeded = true;
  S.save();
}

initWindow();
const courseCache = new Map();
const fetchCourse = (entry) => {
  if (!courseCache.has(entry.file)) courseCache.set(entry.file, fetch(entry.file).then((r) => r.json()).catch((e) => { courseCache.delete(entry.file); throw e; }));
  return courseCache.get(entry.file).then((c) => structuredClone(c));
};
async function hydrate() {
  await Promise.all(state.domains.map(async (d) => {
    const entry = catalog.find((c) => c.id === d.courseId);
    if (!entry) return;
    try {
      const c = await fetchCourse(entry);
      const cur = S.normalizeCurriculum(c);
      Object.assign(d, {
        fromLibrary: true, group: c.group || null, levelOrder: c.levelOrder || 1, unlock: c.unlock || null,
        level: c.level || d.level, icon: c.icon || d.icon, description: c.description || d.description, goal: c.goal || d.goal, source: c.source || null,
        modules: cur.modules, exam: cur.exam, works: cur.works, worksQuiz: cur.worksQuiz
      });
      if (c.strictText || c.group === 'anglais') markStrict(d);
    } catch (e) { console.error(e); }
  }));
}

function markStrict(d) {
  const qs = [...d.modules.flatMap((m) => [...m.lessons.flatMap((l) => l.exercise?.questions || []), ...(m.quiz?.questions || [])]), ...(d.exam?.questions || [])];
  qs.forEach((x) => { if (x.type === 'text') x.strict = true; });
  const noC = new Set();
  d.modules.forEach((m) => m.lessons.forEach((l) => { if (/contraction/i.test(l.title)) (l.exercise?.questions || []).forEach((x) => noC.add(x.q)); }));
  qs.forEach((x) => { if (noC.has(x.q) || /contraction/i.test(x.section || '')) x.noContract = true; });
}

async function syncGroups() {
  const removed = state.removedGroups || [];
  const groups = [...new Set(state.domains.filter((d) => d.group).map((d) => d.group))].filter((g) => !removed.includes(g));
  for (const g of groups) {
    const base = S.groupMembers(state.domains.find((d) => d.group === g))[0];
    for (const entry of catalog.filter((c) => c.group === g)) {
      if (state.domains.some((d) => d.courseId === entry.id)) continue;
      try { await addCourse(entry, base.schedule); } catch (e) { console.error(e); }
    }
  }
}

const AUTO_INSTALL = ['communisme', 'islam-bases', 'islam'];
async function autoInstall() {
  state.autoInstalled ||= [];
  for (const id of AUTO_INSTALL) {
    if (state.autoInstalled.includes(id)) continue;
    const entry = catalog.find((c) => c.id === id);
    if (!entry) continue;
    try {
      if (!state.domains.some((d) => d.courseId === id)) await addCourse(entry, entry.minutes ? { ...PL.DEFAULT_SCHEDULE, minutes: entry.minutes } : PL.DEFAULT_SCHEDULE);
      state.autoInstalled.push(id);
      S.save();
    } catch (e) { console.error(e); }
  }
}

const invoke = window.__TAURI__?.core?.invoke;
async function autoBackup() {
  if (!invoke || !state.domains.length) return;
  const b = (state.backup ||= {});
  if (b.last === S.today()) return;
  try {
    S.flush();
    b.dir = await invoke('backup_save', { day: S.today(), data: S.exportAll() });
    b.last = S.today();
    b.error = null;
  } catch (e) { b.error = String(e); console.error(e); }
  S.save();
}
function corruptNotice() {
  if (!state.recoveredFromCorrupt) return;
  delete state.recoveredFromCorrupt;
  openModal(`<div class="modal-head"><div class="h2">Sauvegarde illisible</div><div class="muted" style="margin-top:4px">Les données enregistrées n'ont pas pu être lues. Une copie brute a été mise de côté, rien n'a été effacé</div></div>
    <div class="modal-body"><div class="muted">Tu peux la télécharger pour la confier à quelqu'un qui la réparera, ou restaurer une sauvegarde exportée${invoke ? ' (une copie automatique est faite chaque jour, son dossier est indiqué dans Paramètres)' : ''}</div></div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close>Fermer</button><button class="btn btn-primary" data-action="dl-corrupt">Télécharger la copie</button></div>`);
}

function syncPassedExercises() {
  let changed = false;
  state.domains.forEach((d) => d.modules.forEach((m) => m.lessons.forEach((l) => {
    if (!l.exercise || S.isLessonDone(d, l)) return;
    const best = S.bestScore(S.exerciseKey(d, l));
    if (best !== null && best >= S.passScore(l.exercise)) {
      state.progress.lessons[S.lessonKey(d, l)] = Date.now();
      changed = true;
    }
  })));
  if (changed) S.save();
}

const startup = loadCatalog().then(hydrate).then(seed).then(syncGroups).then(autoInstall).then(syncPassedExercises).catch(console.error).finally(render);
startup.then(corruptNotice).then(autoBackup);
S.onSaveError(() => toast('Impossible d\'enregistrer : exporte une sauvegarde dans Paramètres', false));
