const low = (t) => String(t ?? '').toLowerCase().normalize('NFC').replace(/[’‘`´]/g, "'").replace(/[“”«»"]/g, '').trim();
const words = (t) => low(t).replace(/[.,!?;:()]/g, ' ').split(/\s+/).filter(Boolean);
const plain = (t) => low(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
const q = (t) => `« ${t} »`;

function lev(a, b) {
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = c;
  }
  return p[b.length];
}

// alignement mot à mot (LCS) : same / sub / miss (attendu absent) / extra (en trop)
function diff(got, want) {
  const n = got.length, m = want.length;
  const L = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = got[i] === want[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const raw = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && got[i] === want[j]) { raw.push({ t: 'same', g: got[i++], w: want[j++] }); continue; }
    if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) raw.push({ t: 'miss', w: want[j++] });
    else raw.push({ t: 'extra', g: got[i++] });
  }
  const ops = [];
  for (let k = 0; k < raw.length;) {
    if (raw[k].t === 'same') { k++; continue; }
    const run = [];
    while (k < raw.length && raw[k].t !== 'same') run.push(raw[k++]);
    const miss = run.filter((o) => o.t === 'miss').map((o) => o.w), extra = run.filter((o) => o.t === 'extra').map((o) => o.g);
    const near = (a, b) => (sameLemma(a, b) ? 0 : lev(a, b) / Math.max(a.length, b.length));
    while (miss.length && extra.length) {
      let best = [0, 0, 9];
      miss.forEach((w, i) => extra.forEach((g, j) => { const v = near(g, w); if (v < best[2]) best = [i, j, v]; }));
      if (best[2] > 0.6 && !(miss.length === 1 && extra.length === 1)) break;
      ops.push({ t: 'sub', w: miss.splice(best[0], 1)[0], g: extra.splice(best[1], 1)[0] });
    }
    miss.forEach((w) => ops.push({ t: 'miss', w }));
    extra.forEach((g) => ops.push({ t: 'extra', g }));
  }
  return ops;
}

const IRR = 'be was been|go went gone|see saw seen|eat ate eaten|drink drank drunk|buy bought bought|bring brought brought|think thought thought|take took taken|make made made|come came come|give gave given|get got got|have had had|do did done|say said said|write wrote written|read read read|swim swam swum|run ran run|sing sang sung|begin began begun|find found found|know knew known|leave left left|meet met met|sleep slept slept|speak spoke spoken|tell told told|teach taught taught|catch caught caught|fly flew flown|drive drove driven|break broke broken|choose chose chosen|forget forgot forgotten|lose lost lost|pay paid paid|put put put|sell sold sold|send sent sent|sit sat sat|stand stood stood|understand understood understood|win won won|wear wore worn|feel felt felt|keep kept kept|hear heard heard|become became become|build built built|cut cut cut|fall fell fallen|grow grew grown|hold held held|ride rode ridden|spend spent spent|steal stole stolen|throw threw thrown|draw drew drawn|wake woke woken|shake shook shaken|lie lay lain|lay laid laid|bite bit bitten|hide hid hidden|ring rang rung|rise rose risen|shoot shot shot|shut shut shut|let let let|set set set|hit hit hit|hurt hurt hurt|cost cost cost|light lit lit|lend lent lent|mean meant meant|learn learnt learnt|dream dreamt dreamt|burn burnt burnt|smell smelt smelt|spell spelt spelt|show showed shown|tear tore torn|forgive forgave forgiven|freeze froze frozen|feed fed fed|fight fought fought|seek sought sought|sweep swept swept|deal dealt dealt|lead led led|bend bent bent|dig dug dug|stick stuck stuck|swing swung swung|hang hung hung|blow blew blown|beat beat beaten|bear bore born|get got gotten'
  .split('|').map((s) => s.split(' '));
const PL = { foot: 'feet', tooth: 'teeth', man: 'men', woman: 'women', child: 'children', mouse: 'mice', goose: 'geese', person: 'people', ox: 'oxen', louse: 'lice', wife: 'wives', knife: 'knives', life: 'lives', leaf: 'leaves', wolf: 'wolves', half: 'halves', shelf: 'shelves', thief: 'thieves', loaf: 'loaves', potato: 'potatoes', tomato: 'tomatoes', hero: 'heroes' };
const FORM = { base: 'la base verbale', s: 'le présent simple à la 3e personne (he/she/it + -s)', past: 'le prétérit', pp: 'le participe passé', ing: 'la forme en -ing' };

function stems(w) {
  const out = new Set([w]);
  const add = (s) => s.length > 1 && out.add(s);
  if (w.endsWith('ing')) { const s = w.slice(0, -3); add(s); add(s + 'e'); if (/(.)\1$/.test(s)) add(s.slice(0, -1)); if (s.endsWith('y')) add(s.slice(0, -1) + 'ie'); }
  if (w.endsWith('ied') || w.endsWith('ies')) add(w.slice(0, -3) + 'y');
  if (w.endsWith('ed')) { const s = w.slice(0, -2); add(s); add(w.slice(0, -1)); if (/(.)\1$/.test(s)) add(s.slice(0, -1)); }
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
  return out;
}
function verbForm(w) {
  for (const [b, p, pp] of IRR) {
    if (w === b) return { lemma: b, f: 'base' };
    if (w === p) return { lemma: b, f: 'past' };
    if (w === pp) return { lemma: b, f: 'pp' };
    if (w === (b === 'have' ? 'has' : b === 'do' ? 'does' : b === 'go' ? 'goes' : b + 's')) return { lemma: b, f: 's' };
    if (b !== 'be' && stems(w).has(b) && w.endsWith('ing')) return { lemma: b, f: 'ing' };
  }
  return null;
}
function sameLemma(a, b) {
  const va = verbForm(a), vb = verbForm(b);
  if (va && vb) return va.lemma === vb.lemma ? [va, vb] : null;
  const sa = stems(a), sb = stems(b);
  for (const s of sa) if (sb.has(s)) {
    const f = (w) => (w === s ? 'base' : w.endsWith('ing') ? 'ing' : w.endsWith('ed') ? 'past' : w.endsWith('s') ? 's' : null);
    return [{ lemma: s, f: f(a) }, { lemma: s, f: f(b) }];
  }
  return null;
}

function marker(ctx, f) {
  const t = low(ctx);
  const find = (re) => (t.match(re) || [])[0];
  if (f === 'past') { const m = find(/\b(yesterday|ago|last (night|week|month|year|summer|monday|sunday)|in (1[0-9]|20)\d\d|when i was)\b/); if (m) return `Indice : ${q(m)} situe l'action dans un passé terminé → prétérit.`; }
  if (f === 'pp') { const m = find(/\b(since|for|already|yet|ever|never|just|by the time|has|have|had|was|were|been|is|are)\b/); if (m) return `Indice : ${q(m)} appelle le participe passé (have/has + participe passé, ou be + participe passé au passif).`; }
  if (f === 'ing') { const m = find(/\b(now|at the moment|right now|currently|look!?|listen!?|am|is|are|was|were|enjoy|like|love|hate|stop|finish|mind|avoid|keep|about|before|after|without)\b/); if (m) return `Indice : ${q(m)} est suivi de la forme en -ing.`; }
  if (f === 's') { const m = find(/\b(every|usually|always|often|sometimes|never|he|she|it)\b/); if (m) return `Indice : ${q(m)} → présent simple, avec -s à la 3e personne du singulier.`; }
  if (f === 'base') { const m = find(/\b(can|could|must|should|will|would|may|might|shall|did|does|do|to|let|make|don't|doesn't|didn't)\b/); if (m) return `Indice : après ${q(m)}, le verbe reste à la base verbale (sans -s, sans -ed).`; }
  return '';
}

const BE = ['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being'];
const PRON = [['i', 'me', 'my', 'mine', 'myself'], ['you', 'you', 'your', 'yours', 'yourself'], ['he', 'him', 'his', 'his', 'himself'], ['she', 'her', 'her', 'hers', 'herself'], ['it', 'it', 'its', 'its', 'itself'], ['we', 'us', 'our', 'ours', 'ourselves'], ['they', 'them', 'their', 'theirs', 'themselves']];
const PNAME = ['pronom sujet', 'pronom complément', 'adjectif possessif (devant un nom)', 'pronom possessif (seul, sans nom)', 'pronom réfléchi'];
const PREP = ['in', 'on', 'at', 'to', 'for', 'of', 'from', 'by', 'with', 'since', 'during', 'into', 'onto', 'about', 'until', 'till', 'under', 'over', 'between', 'among'];
const MODAL = ['can', 'could', 'must', 'should', 'will', 'would', 'may', 'might', 'shall'];

function pair(g, w, ctx) {
  const has = (s, ...x) => x.every((y) => s.includes(y));
  if (/\d/.test(g + w)) return `Nombre ou date : il fallait ${q(w)}. Les chiffres doivent être exacts.`;
  const art = ['a', 'an', 'the', 'x'];
  if (art.includes(g) && art.includes(w)) {
    if (has([g, w], 'a') && has([g, w], 'an')) return w === 'an' ? "On met « an » devant un son voyelle (an apple, an hour, an honest man)." : "On met « a » devant un son consonne, même si le mot s'écrit avec une voyelle (a book, a university, a one-way street).";
    if (w === 'x') return "Pas d'article ici : en anglais on n'en met pas devant un nom pris au sens général, un indénombrable, un pluriel général, un repas, une langue, un sport ou un nom propre (I like chocolate, Dogs are loyal).";
    if (w === 'the') return "« the » : la chose est précise, déjà connue, déjà mentionnée ou unique (the sun, the book I bought).";
    if (g === 'x') return "Un nom dénombrable au singulier a toujours un article : « a/an » pour une chose quelconque, « the » pour une chose précise.";
    return "« a/an » : une chose quelconque, citée pour la première fois. « the » : une chose précise ou déjà connue.";
  }
  if (BE.includes(g) && BE.includes(w)) return "Accord de « to be » avec le sujet : I am, he/she/it is, we/you/they are. Au passé : I/he/she/it was, we/you/they were.";
  if (['have', 'has', 'had'].includes(g) && ['have', 'has', 'had'].includes(w)) return "« has » avec he/she/it au présent, « have » avec les autres sujets, « had » au passé.";
  if (['do', 'does', 'did'].includes(g) && ['do', 'does', 'did'].includes(w)) return "« does » avec he/she/it au présent, « do » avec les autres sujets, « did » au passé (et le verbe reste à la base).";
  for (const row of PRON) {
    const a = row.indexOf(g), b = row.indexOf(w);
    if (a >= 0 && b >= 0 && a !== b) return `Il fallait ${PNAME[b]} ${q(w)}, pas ${PNAME[a].replace(/ \(.*\)/, '')} ${q(g)}.`;
  }
  const pg = PRON.findIndex((r) => r.includes(g)), pw = PRON.findIndex((r) => r.includes(w));
  if (pg >= 0 && pw >= 0) return `Mauvaise personne : ${q(w)} renvoie à une autre personne que ${q(g)}. Regarde de qui on parle dans la phrase.`;
  if (PREP.includes(g) && PREP.includes(w)) {
    if (['in', 'on', 'at'].includes(g) && ['in', 'on', 'at'].includes(w)) return "at + heure ou lieu précis (at 5 o'clock, at school) ; on + jour, date ou surface (on Monday, on the table) ; in + mois, année, saison ou lieu fermé (in May, in the box).";
    if (['since', 'for'].includes(g) && ['since', 'for'].includes(w)) return "since + point de départ (since 2010, since Monday) ; for + durée (for two years, for ten minutes).";
    if (['during', 'for'].includes(g) && ['during', 'for'].includes(w)) return "during + nom d'une période (during the war) ; for + durée chiffrée (for two hours).";
    return `Préposition : en anglais on dit ${q(w)} ici. Ces emplois se retiennent par cœur avec le verbe ou le nom qui précède.`;
  }
  const S = { some: 'any', any: 'some' };
  if (S[g] === w || (g.startsWith('some') && w.startsWith('any')) || (g.startsWith('any') && w.startsWith('some'))) return "some (et something, someone…) dans les phrases affirmatives et les offres ; any (anything, anyone…) dans les questions et les négations.";
  if (['much', 'many', 'a lot of'].includes(g) && ['much', 'many'].includes(w)) return "many + nom dénombrable au pluriel (many books) ; much + indénombrable (much water).";
  if (['few', 'little', 'a few', 'a little'].includes(g) && ['few', 'little'].includes(w)) return "few + dénombrable (few friends) ; little + indénombrable (little time).";
  if (MODAL.includes(g) && MODAL.includes(w)) return `Le sens change : ${q(w)} est le modal qui convient ici (capacité : can/could, obligation : must, conseil : should, futur : will, possibilité : may/might).`;
  if (PL[w] === g || PL[g] === w || (PL[w.replace(/s$/, '')] && g === w.replace(/s$/, ''))) {
    const sg = PL[w] ? w : g;
    return `Pluriel irrégulier : ${sg} → ${PL[sg]}. Il ne prend pas de -s.`;
  }
  for (const [sg, plu] of Object.entries(PL)) if ((w === plu && g.startsWith(sg.slice(0, 3))) || (g === plu && w === sg)) return `Pluriel irrégulier : ${sg} → ${plu}.`;
  const irr = IRR.find(([b, p, pp]) => (w === p || w === pp) && b !== w && [...stems(g)].includes(b) && g !== b);
  if (irr && /ed$/.test(g)) return `Verbe irrégulier : ${irr[0]} → ${irr[1]} → ${irr[2]}. Il ne prend pas -ed, la liste des verbes irréguliers s'apprend par cœur.`;
  const L = sameLemma(g, w);
  if (L && L[0].f && L[1].f && L[0].f !== L[1].f) {
    const [lg, lw] = L;
    const known = verbForm(w) || verbForm(g);
    if ((lg.f === 's' || lw.f === 's') && !known && !/(ing|ed)$/.test(g + w)) {
      const m = marker(ctx, 's');
      if (m && w.endsWith('s')) return `Présent simple : avec he/she/it, le verbe prend -s. ${m} ${endRule(w)}`.trim();
      return `Terminaison en -s : nom au pluriel ou verbe au présent avec he/she/it. Ici il fallait ${q(w)}. ${w.endsWith('s') ? endRule(w) : ''}`.trim();
    }
    return [`Bon verbe, mauvaise forme : il fallait ${FORM[lw.f]} ${q(w)}, pas ${FORM[lg.f]} ${q(g)}.`, marker(ctx, lw.f)].filter(Boolean).join(' ');
  }
  if (L && L[0].f === L[1].f && g !== w) return `Orthographe de la forme : ${q(w)}. ${endRule(w)}`;
  const cmp = (s) => s.replace(/(iest|ier)$/, 'y').replace(/(est|er)$/, '').replace(/(.)\1$/, '$1');
  if (['more', 'most'].includes(g) || ['more', 'most'].includes(w)) return "Adjectif court (1 syllabe, ou 2 syllabes en -y) : -er / the -est (bigger, the happiest). Adjectif long : more / the most (more expensive). Irréguliers : good → better → the best, bad → worse → the worst.";
  if (/(er|est)$/.test(g + ' ' + w) && /(er|est)( |$)/.test(g + ' ' + w) && cmp(g) === cmp(w) && g !== w) return w.endsWith('est') || g.endsWith('est') ? "Comparatif (-er … than) pour comparer deux choses ; superlatif (the -est) pour le plus haut degré dans un groupe." : `Orthographe du comparatif : ${q(w)} (on double la consonne finale après voyelle courte : big → bigger ; y → ier : happy → happier).`;
  if (lev(g, w) <= Math.max(1, Math.floor(w.length / 4))) return `Faute d'orthographe : on écrit ${q(w)}${diffMark(g, w)}.`;
  return '';
}
function endRule(w) {
  if (/ies$/.test(w)) return 'Consonne + y → -ies (city → cities, study → studies).';
  if (/(s|x|z|ch|sh|o)es$/.test(w)) return 'Après s, x, z, ch, sh ou o, on ajoute -es (box → boxes, watch → watches).';
  if (/ied$/.test(w)) return 'Consonne + y → -ied (study → studied).';
  if (/([^aeiou])\1(ed|ing)$/.test(w)) return 'Verbe court en consonne-voyelle-consonne : on double la dernière consonne (stop → stopped, run → running).';
  return '';
}
function diffMark(g, w) {
  let i = 0;
  while (i < g.length && i < w.length && g[i] === w[i]) i++;
  return i > 0 && i < w.length ? ` (l'erreur commence à ${q(w.slice(i, i + 3))})` : '';
}

const fill = (prompt, ans) => (/_{2,}|\.{3,}|…/.test(prompt) && prompt.replace(/_{2,}|\.{3,}|…|\([^)]*\)/g, ' ').trim().split(/\s+/).length >= 3 ? prompt.replace(/\s*\([^)]*=.*?\)\s*$/, '').replace(/_{2,}|\.{3,}|…/, `[${ans}]`) : '');

function english(got, want, ctx) {
  const g = words(got), w = words(want);
  const out = [];
  if (g.join(' ') !== w.join(' ') && [...g].sort().join(' ') === [...w].sort().join(' ')) {
    out.push(`Les bons mots, mais pas dans le bon ordre. Ordre attendu : ${q(want)}.`);
    if (['do', 'does', 'did', 'is', 'are', 'am', 'was', 'were', 'have', 'has', 'can', 'will', 'would', 'should'].includes(w[0])) out.push('Question en anglais : auxiliaire + sujet + verbe (Do you like…? Is she…?).');
    else if (MODAL.concat(BE).some((x) => w.indexOf(x) >= 0 && g.indexOf(x) !== w.indexOf(x))) out.push('Ordre de la phrase affirmative : sujet + verbe + complément. Les adverbes de fréquence (always, often…) se placent avant le verbe, mais après « be ».');
    return out;
  }
  const ops = diff(g, w);
  if (ops.length > 4 || (w.length > 1 && ops.length >= w.length)) return [`Ta réponse est trop éloignée de la réponse attendue ${q(want)}.`];
  return explainOps(ops, g, ctx);
}
function explainOps(ops, g, ctx) {
  const out = [];
  for (const o of ops) {
    if (o.t === 'sub') out.push(pair(o.g, o.w, ctx) || (ops.length === 1 && g.length === 1 ? `Ce n'est pas le bon mot : il fallait ${q(o.w)}.` : `${q(o.g)} au lieu de ${q(o.w)}.`));
    else if (o.t === 'miss') {
      if (['a', 'an', 'the'].includes(o.w)) out.push(`Il manque l'article ${q(o.w)}. ` + pair('x', o.w, ctx));
      else if (o.w === 'to') out.push("Il manque « to » : beaucoup de verbes sont suivis de to + base verbale (want to go, need to eat).");
      else if (BE.includes(o.w)) out.push(`Il manque ${q(o.w)} : en anglais, la phrase a toujours un verbe (be devant un adjectif, un lieu ou une forme en -ing).`);
      else if (['do', 'does', 'did'].includes(o.w)) out.push(`Il manque l'auxiliaire ${q(o.w)}, obligatoire dans les questions et les négations au présent et au prétérit simples.`);
      else out.push(`Il manque le mot ${q(o.w)}.`);
    } else {
      if (['a', 'an', 'the'].includes(o.g)) out.push(`Article ${q(o.g)} en trop. ` + pair(o.g, 'x', ctx));
      else if (o.g === 'to' && g.some((x) => MODAL.includes(x))) out.push("« to » en trop : après un modal (can, must, should, will…), le verbe suit directement, sans to.");
      else if (o.g === 'to' && ops.some((x) => x.w && x.w.endsWith('ing'))) out.push("« to » en trop : ce verbe se construit avec la forme en -ing (enjoy, dislike, avoid, mind, finish… + -ing).");
      else out.push(`Mot en trop : ${q(o.g)}.`);
    }
  }
  return out;
}

function french(got, want, all) {
  const g = plain(got), w = plain(want);
  const ng = g.match(/\d+/g), nw = w.match(/\d+/g);
  if (nw && (ng || []).join() !== nw.join()) return [`Le chiffre ne correspond pas : il fallait ${q(nw.join(', '))}${ng ? `, tu as écrit ${q(ng.join(', '))}` : ''}. Les nombres et les dates doivent être exacts.`];
  if (w && g.includes(w)) return [`Ta réponse contient la bonne (${q(want)}), avec des mots en plus. Si tu as juste ajouté une précision exacte, clique sur « J'avais juste ».`];
  const d = lev(g, w);
  const close = d <= Math.max(2, Math.round(w.length / 3));
  if (g && w.includes(g) && g.length >= 3 && !(close && !w.includes(' '))) return [`Réponse incomplète : il fallait ${q(want)}.`];
  if (close) return [`Presque : trop de fautes d'orthographe pour être comptée (${d} lettre${d > 1 ? "s" : ""} différente${d > 1 ? "s" : ""}). On écrit ${q(want)}${diffMark(g, w)}.`];
  const o = all.find((x) => x.accept && x.accept.some((a) => plain(a) === g && plain(a) !== w));
  if (o) return [`${q(got)} est la réponse d'une autre question (${q(o.q.replace(/\s+/g, ' ').slice(0, 70))}). Ne confonds pas les deux.`];
  return [`Ce n'est pas la bonne réponse : il fallait ${q(want)}.`];
}

// renvoie une liste de phrases expliquant l'erreur
export function whyWrong(x, given, { en = false, all = [] } = {}) {
  const ctx = `${x.q || ''} ${x.ctx || ''}`;
  const out = [];
  const empty = given === null || given === undefined || given === '';
  if (x.type === 'text') {
    const acc = x.accept || [];
    if (empty) out.push(`Tu n'as rien répondu. Réponse attendue : ${q(acc[0])}.`);
    else {
      const best = en ? acc.map((a) => [a, diff(words(given), words(a)).length]).sort((a, b) => a[1] - b[1])[0][0] : acc.map((a) => [a, lev(plain(given), plain(a))]).sort((a, b) => a[1] - b[1])[0][0];
      const r = en ? english(given, best, ctx) : french(given, best, all);
      out.push(...(r.length ? r : [`Réponse attendue : ${q(best)}.`]));
    }
    if (en) { const f = fill(x.q || '', acc[0]); if (f) out.push(`Phrase correcte : ${f}`); }
  } else {
    const want = x.choices[x.answer];
    if (empty) out.push(`Tu n'as rien choisi. Bonne réponse : ${q(want)}.`);
    else {
      const got = x.choices[given];
      if (en) {
        const g = low(got) === 'x' ? ['x'] : words(got), w = low(want) === 'x' ? ['x'] : words(want);
        const ops = g.length === 1 && w.length === 1 ? [{ t: 'sub', g: g[0], w: w[0] }] : diff(g, w);
        const r = ops.length <= 2 ? explainOps(ops, g, ctx).filter((t) => !/ au lieu de |^Mot en trop|^Il manque le mot/.test(t)) : [];
        out.push(`Tu as choisi ${q(got)}, il fallait ${q(want)}.`, ...r);
      } else out.push(`Tu as choisi ${q(got)}, il fallait ${q(want)}.`);
    }
    if (en) { const f = fill(x.q || '', low(want) === 'x' ? '—' : want); if (f) out.push(`Phrase correcte : ${f}`); }
  }
  if (x.explain) out.push(x.explain);
  return [...new Set(out.filter(Boolean))];
}
