
const KEY = 'neurone.v1';
export const PASS_DEFAULT = 70;
export const EXERCISE_PASS = 80;

function blank() {
  return {
    version: 1,
    domains: [],
    seeded: false,
    progress: { lessons: {}, attempts: {}, log: {} },
    settings: { collapsed: false },
    profile: { name: 'Camarade', avatar: null }
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blank();
    let s;
    try { s = JSON.parse(raw); } catch { s = null; }
    if (!s || !Array.isArray(s.domains)) return corrupted(raw);
    s.domains = s.domains.filter((d) => d && typeof d === 'object' && d.id);
    s.domains.forEach((d) => { if (!Array.isArray(d.modules)) d.modules = []; });
    s.progress ||= { lessons: {}, attempts: {}, log: {} };
    s.progress.lessons ||= {};
    s.progress.attempts ||= {};
    s.progress.log ||= {};
    s.settings ||= { collapsed: false };
    s.profile ||= { name: 'Camarade', avatar: null };
    return s;
  } catch {
    return blank();
  }
}

export const state = load();

let saveTimer = 0, saveFailed = null;
export const onSaveError = (fn) => { saveFailed = fn; };
function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  try { localStorage.setItem(KEY, serialize()); return true; } catch (e) { console.error(e); saveFailed?.(e); return false; }
}
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 150);
}
export function flush() { if (saveTimer) writeNow(); }
window.addEventListener('beforeunload', writeNow);
window.addEventListener('pagehide', writeNow);
window.addEventListener('neurone-flush', writeNow);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

function serialize() {
  return JSON.stringify(state, function (k, v) {
    if ((k === 'modules' || k === 'exam' || k === 'works' || k === 'worksQuiz') && this && this.courseId && this.fromLibrary) return undefined;
    if (k === 'recoveredFromCorrupt') return undefined;
    return v;
  });
}

export const uid = (p = 'd') => p + Math.random().toString(36).slice(2, 9);
export const today = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};

export const lessonKey = (d, l) => `${d.id}/${l.id}`;
export const quizKey = (d, m) => `${d.id}/${m.id}/quiz`;
export const examKey = (d) => `${d.id}/exam`;
export const exerciseKey = (d, l) => `${d.id}/${l.id}/ex`;

const norm = (t) => String(t ?? '')
  .toLowerCase()
  .normalize('NFC')
  .replace(/[’‘`´]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/\s+/g, ' ')
  .replace(/\s+([.,!?;:])/g, '$1')
  .replace(/[.!?;,]+$/g, '')
  .trim();
const loose = (t) => norm(t)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[«»"()\-–—.,;:!?]/g, ' ')
  .replace(/^(l'|d'|(le|la|les|un|une|des|du|de la|de|the|a|an) )/, '')
  .replace(/\s+/g, ' ').trim();
function corrupted(raw) {
  try { localStorage.setItem(KEY + '.illisible', raw); } catch {}
  const b = blank();
  b.recoveredFromCorrupt = true;
  return b;
}
export const corruptCopy = () => { try { return localStorage.getItem(KEY + '.illisible'); } catch { return null; } };

const CONTRACT = [
  [/\bcan't\b/g, 'cannot'], [/\bcan not\b/g, 'cannot'], [/\bwon't\b/g, 'will not'], [/\bshan't\b/g, 'shall not'], [/\bain't\b/g, 'is not'],
  [/\b(\w+)n't\b/g, '$1 not'], [/\bi'm\b/g, 'i am'], [/\b(you|we|they|who|what|there)'re\b/g, '$1 are'],
  [/\b(i|you|we|they|who|what|there|that)'ve\b/g, '$1 have'], [/\b(i|you|he|she|it|we|they|who|what|there|that)'ll\b/g, '$1 will'],
  [/\b(i|you|he|she|it|we|they|who|there|that)'d\b/g, '$1 would'], [/\b(it|he|she|that|what|there|here|who|where|how|let)'s\b/g, (m, w) => (w === 'let' ? 'let us' : w + ' is')]
];
const expand = (t) => CONTRACT.reduce((x, [re, to]) => x.replace(re, to), t);

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = c;
  }
  return p[b.length];
}
const SEP = /\s*(?:[,;/&+]|\band\b|\bet\b|\bor\b|\bou\b)\s*/;
const items = (t) => norm(t).replace(/[.!?]+$/, '').split(SEP).map((x) => x.trim()).filter(Boolean);
function anyOrder(answer, a, strict, contractions) {
  const want = items(a);
  if (want.length < 2 || want.some((w) => w.split(' ').length > (strict ? 2 : 4))) return false;
  const got = items(answer);
  if (got.length !== want.length) return false;
  const left = [...want];
  return got.every((g) => {
    const k = left.findIndex((w) => matchText(g, [w], strict, contractions, false));
    return k >= 0 && left.splice(k, 1);
  });
}
export function matchText(answer, accept, strict = false, contractions = true, order = true) {
  if (accept.some((a) => norm(a) === norm(answer))) return true;
  if (order && accept.some((a) => anyOrder(answer, a, strict, contractions))) return true;
  if (strict) {
    if (!contractions || !norm(answer)) return false;
    const x = expand(norm(answer).replace(/[.!?]+$/, ''));
    return accept.some((a) => expand(norm(a).replace(/[.!?]+$/, '')) === x);
  }
  const x = loose(answer);
  if (!x) return false;
  return accept.some((a) => {
    const y = loose(a);
    if (x === y) return true;
    if (/\d/.test(y)) return false;
    const tol = y.length >= 12 ? 2 : y.length >= 5 ? 1 : 0;
    return tol > 0 && lev(x, y) <= tol;
  });
}

export const getDomain = (id) => state.domains.find((d) => d.id === id);

export function bestScore(key) {
  const a = state.progress.attempts[key];
  if (!a || !a.length) return null;
  return Math.max(...a.map((x) => x.pct));
}
export const passScore = (q) => q?.passScore ?? PASS_DEFAULT;
export const isPassed = (key, q) => (bestScore(key) ?? -1) >= passScore(q);
export const isLessonDone = (d, l) => !!state.progress.lessons[lessonKey(d, l)];

export function moduleState(d, idx) {
  const m = d.modules[idx];
  const lessonsDone = m.lessons.filter((l) => isLessonDone(d, l)).length;
  const prev = idx === 0 || isPassed(quizKey(d, d.modules[idx - 1]), d.modules[idx - 1].quiz);
  const allLessons = lessonsDone === m.lessons.length;
  const quizPassed = m.quiz ? isPassed(quizKey(d, m), m.quiz) : allLessons;
  return { unlocked: prev, lessonsDone, allLessons, quizUnlocked: prev && allLessons, quizPassed, done: allLessons && quizPassed };
}

export function examUnlocked(d) {
  return d.modules.length > 0 && d.modules.every((m, i) => moduleState(d, i).done);
}

export function domainStats(d) {
  let total = 0, done = 0, lessons = 0, lessonsDone = 0, minutes = 0;
  d.modules.forEach((m) => {
    m.lessons.forEach((l) => {
      total++; lessons++;
      minutes += l.minutes || 0;
      if (isLessonDone(d, l)) { done++; lessonsDone++; }
    });
    if (m.quiz) { total++; if (isPassed(quizKey(d, m), m.quiz)) done++; }
  });
  if (d.exam) { total++; if (isPassed(examKey(d), d.exam)) done++; }
  return { pct: total ? Math.round((done / total) * 100) : 0, lessons, lessonsDone, minutes, modules: d.modules.length };
}

export function nextLesson(d) {
  for (let i = 0; i < d.modules.length; i++) {
    const ms = moduleState(d, i);
    if (!ms.unlocked) return null;
    const m = d.modules[i];
    const l = m.lessons.find((x) => !isLessonDone(d, x));
    if (l) return { type: 'lesson', mi: i, lesson: l, module: m };
    if (m.quiz && !ms.quizPassed) return { type: 'quiz', mi: i, module: m };
  }
  if (d.exam && examUnlocked(d) && !isPassed(examKey(d), d.exam)) return { type: 'exam' };
  return null;
}

export function logStudy(domainId, minutes) {
  const k = today();
  const day = (state.progress.log[k] ||= {});
  day[domainId] = (day[domainId] || 0) + minutes;
}

export function streak() {
  const log = state.progress.log;
  let n = 0;
  const d = new Date();
  if (!log[today(d)]) d.setDate(d.getDate() - 1);
  while (log[today(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export function setLessonDone(d, l, done) {
  const k = lessonKey(d, l);
  if (done && !state.progress.lessons[k]) {
    state.progress.lessons[k] = Date.now();
    logStudy(d.id, l.minutes || 10);
  } else if (!done) {
    delete state.progress.lessons[k];
  }
  save();
}

export function recordAttempt(key, domainId, correct, total) {
  const pct = Math.round((correct / total) * 100);
  (state.progress.attempts[key] ||= []).push({ pct, correct, total, date: Date.now() });
  logStudy(domainId, Math.max(3, Math.round(total * 0.75)));
  save();
  return pct;
}

export function deleteDomain(id) {
  const target = getDomain(id);
  const ids = target?.group ? state.domains.filter((d) => d.group === target.group).map((d) => d.id) : [id];
  if (target?.group) (state.removedGroups ||= []).includes(target.group) || state.removedGroups.push(target.group);
  ids.forEach((x) => deleteOne(x));
  save();
}

function deleteOne(id) {
  state.domains = state.domains.filter((d) => d.id !== id);
  const pre = id + '/';
  for (const k of Object.keys(state.progress.lessons)) if (k.startsWith(pre)) delete state.progress.lessons[k];
  for (const k of Object.keys(state.progress.attempts)) if (k.startsWith(pre)) delete state.progress.attempts[k];
}

export const groupMembers = (d) => (d.group ? state.domains.filter((x) => x.group === d.group).sort((a, b) => (a.levelOrder || 1) - (b.levelOrder || 1)) : [d]);

export function levelScore(d) {
  const keys = [];
  d.modules.forEach((m) => m.quiz && keys.push(quizKey(d, m)));
  if (d.exam) keys.push(examKey(d));
  const best = keys.map(bestScore);
  const avg = best.length ? Math.round(best.reduce((a, b) => a + (b ?? 0), 0) / best.length) : 0;
  return { avg, complete: domainStats(d).pct === 100, tested: best.every((b) => b !== null) };
}

export function isUnlocked(d) {
  if (!d.group || (d.levelOrder || 1) <= 1) return true;
  const prev = groupMembers(d).filter((x) => (x.levelOrder || 1) < (d.levelOrder || 1)).pop();
  if (!prev || !prev.modules.length) return false;
  if (!isUnlocked(prev)) return false;
  const sc = levelScore(prev);
  return sc.complete && sc.avg >= (d.unlock?.minAvg ?? 80);
}

export function normalizeCurriculum(data) {
  const src = data.modules ? data : null;
  if (!src || !Array.isArray(src.modules)) throw new Error('Le fichier ne contient pas de liste « modules ».');
  const modules = src.modules.map((m, i) => {
    if (!m.title) throw new Error(`Module ${i + 1} : titre manquant.`);
    return {
      id: String(m.id || 'm' + (i + 1)),
      title: String(m.title),
      summary: m.summary ? String(m.summary) : '',
      week: m.week ?? null,
      lessons: (m.lessons || []).map((l, j) => ({
        id: `${m.id || 'm' + (i + 1)}-${l.id || 'l' + (j + 1)}`,
        title: String(l.title || `Leçon ${j + 1}`),
        minutes: Number(l.minutes) || 10,
        content: String(l.content || ''),
        exercise: l.exercise ? { ...normQuiz(l.exercise), passScore: Math.max(EXERCISE_PASS, Number(l.exercise.passScore) || 0) } : null,
        kind: l.kind === 'film' || l.kind === 'lecture' ? l.kind : undefined,
        audio: Array.isArray(l.audio) ? l.audio.filter((x) => x && x.src).map((x) => ({ src: String(x.src), title: String(x.title || 'Audio') })) : []
      })),
      quiz: m.quiz ? normQuiz(m.quiz) : null
    };
  });
  return { modules, exam: src.exam ? normQuiz(src.exam) : null, works: Array.isArray(src.works) ? src.works : null, worksQuiz: src.worksQuiz ? normQuiz(src.worksQuiz) : null };
}

function normQuiz(q) {
  if (!Array.isArray(q.questions) || !q.questions.length) throw new Error('Un quiz ne contient aucune question.');
  return {
    title: q.title || '',
    intro: q.intro ? String(q.intro) : '',
    passScore: Number(q.passScore) || PASS_DEFAULT,
    questions: q.questions.map((x) => {
      const o = { q: String(x.q ?? '') };
      if (x.section) o.section = String(x.section);
      if (x.audio) o.audio = String(x.audio);
      if (x.explain) o.explain = String(x.explain);
      if (x.ctx) o.ctx = String(x.ctx);
      if (x.strict) o.strict = true;
      if (x.noContract) o.noContract = true;
      if (Array.isArray(x.words) && x.words.length) o.words = x.words.map(String);
      if (x.type === 'text') {
        o.type = 'text';
        o.accept = (Array.isArray(x.accept) ? x.accept : [x.accept]).map(String).filter(Boolean);
        if (!o.accept.length) throw new Error('Question sans réponse attendue : ' + o.q);
      } else {
        o.choices = x.choices.map(String);
        o.answer = Number(x.answer);
      }
      return o;
    })
  };
}

export function domainFromCourse(c) {
  const cur = normalizeCurriculum(c);
  return {
    id: uid(), courseId: c.id, fromLibrary: true, group: c.group || null, levelOrder: c.levelOrder || 1, unlock: c.unlock || null, name: c.name, description: c.description || '', goal: c.goal || '',
    color: c.color || '#60a5fa', icon: c.icon || 'book', level: c.level || 'Débutant',
    durationWeeks: Number(c.durationWeeks) || 12, source: c.source || null, createdAt: Date.now(),
    modules: cur.modules, exam: cur.exam, works: cur.works, worksQuiz: cur.worksQuiz
  };
}

export function exportAll() {
  return JSON.stringify({ app: 'neurone', exportedAt: new Date().toISOString(), ...JSON.parse(serialize()) }, null, 2);
}

export function importAll(text) {
  let s;
  try { s = JSON.parse(text); } catch { throw new Error('Ce fichier n\'est pas une sauvegarde Neurone lisible.'); }
  if (!s || !Array.isArray(s.domains) || !s.progress) throw new Error('Sauvegarde Neurone invalide.');
  s.domains.forEach((d) => { if (!Array.isArray(d.modules)) d.modules = []; });
  s.progress.lessons ||= {}; s.progress.attempts ||= {}; s.progress.log ||= {};
  state.domains = s.domains;
  state.progress = s.progress;
  state.settings = s.settings || state.settings;
  state.profile = s.profile || state.profile;
  save();
}

export function resetAll() {
  const b = blank();
  state.domains = b.domains;
  state.progress = b.progress;
  state.seeded = false;
  save();
}
