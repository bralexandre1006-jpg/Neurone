#!/usr/bin/env python3
"""Corrections du contenu des cours Anglais, à relancer après build.py / build_guide.py (idempotent).

- contexte (ctx) et puces (words) recopiés de l'exercice source dans les bilans et l'examen
- énoncés « ____ » seuls ou sans blanc réparés
- QCM à choix en double ou trop évidents corrigés
- examens reconstruits à partir de questions d'exercices absentes des bilans
- balises HTML inline mal fermées réparées, leçons quasi vides complétées par « Au programme »
"""
import json, random, re, sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'src' / 'courses'
FILES = ['anglais-debutant.json', 'anglais-intermediaire.json', 'anglais-avance.json']
BLANK = re.compile(r'_{3,}')
INLINE = {'em', 'strong', 'b', 'i', 'u', 'span', 'a', 'font', 'sup', 'sub', 'small', 'big', 'mark', 'code'}
VOID = {'br', 'img', 'hr', 'input', 'meta', 'link', 'source', 'wbr', 'col', 'area', 'base', 'embed', 'param', 'track'}


def text(h):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', h or '')).replace('&nbsp;', ' ').strip()


def sec_label(s):
    return re.sub(r'^Partie [A-Z0-9]+\s*·\s*', '', s or '').strip()


class Balancer(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out, self.stack = [], []

    def handle_starttag(self, t, a):
        self.out.append(self.get_starttag_text())
        if t not in VOID:
            self.stack.append(t)

    def handle_startendtag(self, t, a):
        self.out.append(self.get_starttag_text())

    def handle_endtag(self, t):
        if t in VOID:
            return
        if t not in self.stack:
            if t in INLINE or t == 'p':
                return
            self.out.append(f'</{t}>')
            return
        while self.stack[-1] != t:
            top = self.stack[-1]
            if top not in INLINE:
                if t in INLINE:
                    return
                self.stack.pop()
                continue
            self.out.append(f'</{self.stack.pop()}>')
        self.stack.pop()
        self.out.append(f'</{t}>')

    def handle_data(self, d): self.out.append(d)
    def handle_entityref(self, n): self.out.append(f'&{n};')
    def handle_charref(self, n): self.out.append(f'&#{n};')
    def handle_comment(self, d): self.out.append(f'<!--{d}-->')
    def handle_decl(self, d): self.out.append(f'<!{d}>')

    def result(self):
        self.close()
        tail = ''.join(f'</{t}>' for t in reversed(self.stack) if t in INLINE)
        return ''.join(self.out) + tail


def balance(h):
    b = Balancer()
    b.feed(h)
    return b.result()


def key(x):
    return (x.get('q', ''), tuple(x.get('accept') or x.get('choices') or []))


MANUAL_Q = {
    'you help me? This exercise is too difficult for me.': '____ you help me? This exercise is too difficult for me.',
    'Queen Elizabeth II is in England.': '____ Queen Elizabeth II is in England. (X = pas d\'article)',
    'We were obliged to correct their letter : it meant nothing at all.': 'We were obliged to correct their letter : it was ____ (it meant nothing at all).',
    'a bicycle when you were a child?': '____ a bicycle when you were a child?',
    '-____.': '- ____ . (remercier)',
    'my ____.': 'I will do my ____.',
}
HAVE = ['Did you have', 'Have you got or Do you have', 'did you have', 'had', 'have']
HAVE_NEW = ['did you have', 'have you got', 'had', 'have', 'were you having']
HAVE_MAP = {0: 0, 1: 1, 2: 0, 3: 2, 4: 3}
CONTR = ["= génitif / possessive =>'s", '= has', '= is']
CONTR_NEW = ["génitif ('s)", 'has', 'is']


BY_ANSWER = {
    "You oughtn't to leave litter.": 'Panneau (OUGHT TO, négatif) : to leave litter (laisser des détritus) → ____',
    'You should take a map.': 'Panneau (SHOULD) : to take a map (prendre une carte) → ____',
    "You oughtn't to feed wild animals.": 'Panneau (OUGHT TO, négatif) : to feed wild animals (nourrir les animaux sauvages) → ____',
    "You oughtn't to damage plants.": 'Panneau (OUGHT TO, négatif) : to damage plants (abîmer les plantes) → ____',
    'You had better keep your car windows closed.': 'Panneau (HAD BETTER) : to keep car windows closed (garder les fenêtres fermées) → ____',
    'Could you tell me the way to the nearest cinema?': 'You (demander le chemin du cinéma le plus proche) : ____',
    'Turn right, then take the second left.': 'Woman (tourner à droite, puis 2e à gauche) : ____',
    'Go straight on as far as the roundabout.': "Woman (tout droit jusqu'au rond-point) : ____",
    'Take the second exit; the cinema is on your left.': 'Woman (2e sortie, le cinéma est à gauche) : ____',
}
INTROS = {
    'SHOULD, OUGHT TO, HAD BETTER': "<p>Tu gères une réserve naturelle. Écris le panneau qui conseille aux visiteurs comment se comporter, avec le modal indiqué (phrase complète commençant par <em>You</em>).</p>",
    'Demander son chemin': "<p>Reconstitue le dialogue : tu veux aller au cinéma en voiture. Une passante t'indique : croisement, à droite, 2e à gauche, rond-point, 2e sortie, cinéma sur la gauche.</p>",
}


def fix_question(x):
    q = x.get('q', '')
    acc = (x.get('accept') or [None])[0]
    if BLANK.fullmatch(q.strip()) and acc in BY_ANSWER:
        x['q'] = q = BY_ANSWER[acc]
    if q in MANUAL_Q:
        x['q'] = q = MANUAL_Q[q]
    if x.get('choices') == HAVE:
        x['choices'] = HAVE_NEW[:]
        x['answer'] = HAVE_MAP[x['answer']]
    if x.get('choices') == CONTR:
        x['choices'] = CONTR_NEW[:]
    if not BLANK.search(q) and re.search(r"(?i)\b(a|an|some|the|of|use|my|is|are|still|not|had|and|you|mind|this|we|she)\s*$", q):
        x['q'] = q = q.rstrip() + ' ____'
    if BLANK.fullmatch(q.strip()) and x.get('words'):
        x['q'] = "Remets les mots dans l'ordre : ____"


def source_index(c):
    idx = {}
    for m in c['modules']:
        for l in m['lessons']:
            ex = l.get('exercise')
            if not ex:
                continue
            sec, intro = None, text(ex.get('intro'))[:200]
            for x in ex['questions']:
                sec = x.get('section') or sec
                idx.setdefault(key(x), (x, sec, intro, l['title']))
    return idx


def ctx_for(sec, intro, title):
    lab = sec_label(sec)
    if lab and intro:
        return f'{lab} · {intro}'[:200]
    return (lab or intro or f'Exercice de la leçon « {title} »')[:200]


def enrich(x, idx):
    src = idx.get(key(x))
    if not src:
        return
    s, sec, intro, title = src
    if s.get('words') and not x.get('words'):
        x['words'] = s['words']
    if not x.get('section') and not x.get('ctx'):
        x['ctx'] = ctx_for(sec, intro, title)


def needs_lesson(x):
    if not BLANK.fullmatch(x.get('q', '').strip()) or x.get('words'):
        return False
    return len(x.get('choices') or []) > 5 or bool(re.search(r'\d{3,}|^Paragraph', x.get('ctx', '')))


def usable(x):
    q = x.get('q', '')
    if x.get('words'):
        return True
    if q.count('____') != 1 and len(BLANK.findall(q)) != 1:
        return False
    if len(BLANK.sub('', q).strip(' -.')) < 10:
        return False
    if x.get('type') == 'text':
        return bool(x.get('accept'))
    ch = x.get('choices') or []
    return 2 <= len(ch) <= 6 and len({c.lower() for c in ch}) == len(ch)


def rebuild_exam(c, idx):
    ex = c.get('exam')
    if not ex:
        return
    n = len(ex['questions'])
    used = {key(x) for m in c['modules'] if m.get('quiz') for x in m['quiz']['questions']}
    rng = random.Random(c['id'])
    pools = []
    for m in c['modules']:
        p = []
        for l in m['lessons']:
            e = l.get('exercise')
            if not e:
                continue
            sec = None
            for x in e['questions']:
                sec = x.get('section') or sec
                if key(x) in used or not usable(x):
                    continue
                y = {k: v for k, v in x.items() if k != 'section'}
                y['ctx'] = ctx_for(sec, text(e.get('intro'))[:200], l['title'])
                p.append(y)
        rng.shuffle(p)
        p.sort(key=lambda y: 0 if y.get('type') == 'text' else 1)
        text_q = [y for y in p if y.get('type') == 'text']
        qcm = [y for y in p if y.get('type') != 'text']
        mixed = []
        while text_q or qcm:
            if text_q: mixed.append(text_q.pop())
            if qcm: mixed.append(qcm.pop())
        pools.append(mixed)
    picked, seen = [], set()
    while len(picked) < n and any(pools):
        for p in pools:
            while p:
                y = p.pop(0)
                if key(y) not in seen:
                    seen.add(key(y))
                    picked.append(y)
                    break
            if len(picked) >= n:
                break
    if len(picked) >= n * 0.8:
        ex['questions'] = picked
        ex['source'] = 'exercices'


def fix_lesson(l):
    ex = l.get('exercise')
    if ex and not ex.get('intro') and l['title'] in INTROS:
        ex['intro'] = INTROS[l['title']]
    ct = l.get('content') or ''
    if ct:
        l['content'] = ct = balance(ct)
    if ex and len(text(ct)) < 200 and 'Au programme' not in ct:
        secs = []
        for x in ex['questions']:
            lab = sec_label(x.get('section'))
            if lab and lab not in secs:
                secs.append(lab)
        if secs:
            l['content'] = ct + '<h3>Au programme</h3><ul>' + ''.join(f'<li>{s}</li>' for s in secs) + '</ul>'


def main():
    for f in FILES:
        p = ROOT / f
        c = json.loads(p.read_text())
        for m in c['modules']:
            for l in m['lessons']:
                fix_lesson(l)
                for x in (l.get('exercise') or {}).get('questions', []):
                    fix_question(x)
            for x in (m.get('quiz') or {}).get('questions', []):
                fix_question(x)
        for x in (c.get('exam') or {}).get('questions', []):
            fix_question(x)
        idx = source_index(c)
        if c.get('exam', {}).get('source') != 'exercices':
            rebuild_exam(c, idx)
        for m in c['modules']:
            for x in (m.get('quiz') or {}).get('questions', []):
                enrich(x, idx)
            if m.get('quiz'):
                m['quiz']['questions'] = [x for x in m['quiz']['questions'] if not needs_lesson(x)]
        for x in (c.get('exam') or {}).get('questions', []):
            enrich(x, idx)
        p.write_text(json.dumps(c, ensure_ascii=False, separators=(',', ':')))
        print('ok', f, len(c['exam']['questions']))


if __name__ == '__main__':
    sys.exit(main())
