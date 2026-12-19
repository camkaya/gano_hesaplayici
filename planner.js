'use strict';

/*
 * Hedef asistanı: hedeflenen GANO'ya ulaşmak için notu girilmemiş derslerden hangi
 * harf notlarının alınması gerektiğini ve hangi derslerin yükseltilmesinin (tekrar
 * alınmasının) GANO'yu en çok artıracağını hesaplar. Sunucu veya API kullanmaz.
 * app.js'deki durum ve yardımcı fonksiyonları kullanır; ondan sonra yüklenmelidir.
 */

const planner = {
  scope: null, // 'y3' gibi bir yarıyıl veya 'all'
  include: new Map(), // ders id -> plana dahil mi (kullanıcı seçimi)
  retakes: new Set(), // yükseltilecek (tekrar alınacak) dersin id'si
  expected: new Map(), // plan satırı id -> beklenen not id
  retakeGrade: new Map(), // yükseltme önerisinde seçilen not (ders id -> not id)
};

const SCOPE_ALL = 'all';
const EPS = 1e-9;

/** Planlanabilir geçer notlar (katsayısı 0'dan büyük, F ile başlamayan), düşükten yükseğe. */
function plannerGrades() {
  return state.scale
    .filter((g) => g.point > 0 && !/^F/i.test(g.letter.trim()))
    .sort((a, b) => a.point - b.point);
}

function topPoint() {
  return Math.max(0, ...state.scale.map((g) => g.point));
}

/** GANO'ya katılan dersler (tekrar alınanlarda yalnızca son not). */
function countedCourses() {
  const smap = scaleMap();
  const { superseded } = compute();
  const out = [];
  for (const t of TERMS) {
    for (const c of state.terms[t.key]?.courses || []) {
      const v = gradedValue(c, smap);
      if (v && !superseded.has(c.id)) {
        out.push({ id: c.id, key: repeatKey(c) || c.id, name: c.name || 'Adsız ders', term: t, credit: v.credit, point: v.point, grade: smap.get(c.grade), akts: aktsOf(c) });
      }
    }
  }
  return out;
}

/** Notu girilmemiş, ortalamaya katılabilecek dersler. */
function pendingCourses(scope) {
  const smap = scaleMap();
  const out = [];
  for (const t of TERMS) {
    if (scope !== SCOPE_ALL && t.key !== scope) continue;
    for (const c of state.terms[t.key]?.courses || []) {
      const credit = Number(c.credit);
      if (!(credit > 0) || isPassFail(c) || smap.has(c.grade)) continue;
      out.push({ id: c.id, key: repeatKey(c) || c.id, name: c.name || 'Adsız ders', term: t, credit, elective: !!c.elective, akts: aktsOf(c) });
    }
  }
  return out;
}

/** Dersin AKTS'si (girilmemişse null) */
function aktsOf(c) {
  const a = Number(c.akts);
  return c.akts === '' || c.akts == null || !(a >= 0) ? null : a;
}

/** Ortalamaya katılmayan ama AKTS'si sayılan notsuz dersler (ör. 1 UK'lik Başarılı dersleri). Yalnızca tek yarıyıl planında. */
function ectsOnlyCourses(scope) {
  if (scope === SCOPE_ALL || !TERM_BY_KEY[scope]) return [];
  const smap = scaleMap();
  return (state.terms[scope]?.courses || [])
    .filter((c) => {
      const credit = Number(c.credit);
      const counts = credit > 0 && !isPassFail(c);
      const done = isPassFail(c) ? c.grade === PASS : smap.has(c.grade);
      return !counts && !done && aktsOf(c) != null;
    })
    .map((c) => ({ id: c.id, key: repeatKey(c) || c.id, name: c.name || 'Adsız ders', term: TERM_BY_KEY[scope], credit: Number(c.credit) || 0, elective: !!c.elective, akts: aktsOf(c), ectsOnly: true }));
}

/** Planlanan yarıyılın AKTS'si: notu girilmiş dersler + plandaki dersler + tekrar alınacak dersler. */
function planEcts(scope, items, extras) {
  if (scope === SCOPE_ALL || !TERM_BY_KEY[scope]) return null;
  const smap = scaleMap();
  let ects = 0, known = false;
  for (const c of state.terms[scope]?.courses || []) {
    const a = aktsOf(c);
    if (a == null) continue;
    known = true;
    if (isPassFail(c) ? c.grade === PASS : smap.has(c.grade)) ects += a;
  }
  for (const i of [...items, ...extras.filter(isIncluded)]) {
    if (i.akts == null) continue;
    known = true;
    ects += i.akts;
  }
  return known ? ects : null;
}

function ectsStatus(scope, ects, offElectives) {
  const t = TERM_BY_KEY[scope];
  const full = ects >= TERM_ECTS;
  const missing = fmtNum(TERM_ECTS - ects);
  return el('div', { class: 'goal-ects ' + (full ? 'full' : 'short') }, [
    el('span', { class: 'term-akts ' + (full ? 'full' : 'short'), text: full ? `${fmtNum(ects)} AKTS` : `${fmtNum(ects)}/${TERM_ECTS} AKTS` }),
    el('span', {
      text: full
        ? `${t.name} için ${TERM_ECTS} AKTS kuralı sağlanıyor.`
        : `Her yarıyıl ${TERM_ECTS} AKTS ders almanız gerekir. ${missing} AKTS eksik${offElectives ? '; aşağıdan seçmeli ders işaretleyin.' : '.'}`,
    }),
  ]);
}

function scopeOptions() {
  const opts = TERMS.filter((t) => pendingCourses(t.key).length).map((t) => ({ value: t.key, text: `${t.name} (${t.season})` }));
  opts.push({ value: SCOPE_ALL, text: 'Kalan bütün dersler' });
  return opts;
}

/** Varsayılan kapsam: notu girilmiş son yarıyıldan sonraki, notsuz dersi olan ilk yarıyıl. */
function defaultScope() {
  const smap = scaleMap();
  let last = -1;
  TERMS.forEach((t, i) => {
    if ((state.terms[t.key]?.courses || []).some((c) => smap.has(c.grade))) last = i;
  });
  const withPending = TERMS.map((t, i) => ({ t, i })).filter(({ t }) => pendingCourses(t.key).some((p) => !p.elective));
  const next = withPending.find(({ i }) => i > last) || withPending[0];
  return next ? next.t.key : SCOPE_ALL;
}

/**
 * Ders tekrar alınabilir mi? Dersler yalnızca açıldıkları dönemde (Güz/Bahar) verilir:
 * planlanan yarıyıl ile aynı dönemde ve ondan önceki bir yarıyılda alınmış olmalı.
 * Döner: null (alınabilir) ya da nedenini anlatan metin.
 */
function retakeBlock(c) {
  if (planner.scope === SCOPE_ALL) return null;
  const t = TERM_BY_KEY[planner.scope];
  if (!t) return null;
  if (c.term.season !== t.season) return `Yalnızca ${c.term.season} yarıyıllarında tekrar alınabilir.`;
  if (TERMS.indexOf(c.term) >= TERMS.indexOf(t)) return `${t.name} sonrasında alınan bir ders.`;
  return null;
}

/** Yarıyıl adı ve dönem etiketi (ör. "1. Yarıyıl [Güz]") */
function termLabel(t, extra) {
  return el('small', { class: 'muted goal-term' }, [
    t.name,
    el('span', { class: 'term-season mini-season ' + t.cls, text: t.season }),
    extra ? ' · ' + extra : null,
  ]);
}

const isIncluded = (p) => (planner.include.has(p.id) ? planner.include.get(p.id) : !p.elective);

function planItems(pending, counted) {
  const items = pending.filter(isIncluded).map((p) => ({ ...p, kind: 'new' }));
  const pendingKeys = new Set(pending.map((p) => p.key));
  for (const id of planner.retakes) {
    const c = counted.find((x) => x.id === id);
    if (c && !pendingKeys.has(c.key)) items.push({ id: 'r-' + c.id, key: c.key, name: c.name, term: c.term, credit: c.credit, akts: c.akts, kind: 'retake', from: c.grade });
  }
  return items;
}

/** Plandaki derslerin yerini alacağı eski notlar çıkarılmış GANO toplamları. */
function baseTotals(counted, items) {
  const keys = new Set(items.map((i) => i.key));
  let credits = 0, points = 0;
  for (const c of counted) {
    if (keys.has(c.key)) continue;
    credits += c.credit;
    points += c.credit * c.point;
  }
  return { credits, points };
}

/**
 * Hedef için öneri: önce bütün derslere aynı (en düşük yeterli) notu verir, sonra
 * küçük kredili derslerden başlayarak bir alt notu dener. Böylece en fazla iki
 * komşu harften oluşan gerçekçi bir dağılım çıkar.
 */
function suggestPlan(items, base, target) {
  const grades = plannerGrades();
  const credits = items.reduce((s, i) => s + i.credit, 0);
  const need = target * (base.credits + credits) - base.points; // plandaki derslerden gereken puan
  const assign = new Map();
  if (!grades.length || !credits) return { status: 'empty', assign, need, credits };

  const k = grades.findIndex((g) => g.point * credits >= need - EPS);
  if (k === -1) {
    items.forEach((i) => assign.set(i.id, grades[grades.length - 1].id));
    return { status: 'unreachable', assign, need, credits };
  }
  items.forEach((i) => assign.set(i.id, grades[k].id));
  if (k > 0) {
    let total = grades[k].point * credits;
    const lower = grades[k - 1];
    for (const i of [...items].sort((a, b) => a.credit - b.credit)) {
      const next = total - i.credit * (grades[k].point - lower.point);
      if (next >= need - EPS) {
        total = next;
        assign.set(i.id, lower.id);
      }
    }
  }
  return { status: k === 0 ? 'easy' : 'ok', assign, need, credits };
}

function projectGano(items, base) {
  const smap = scaleMap();
  let credits = base.credits, points = base.points;
  for (const i of items) {
    const g = smap.get(planner.expected.get(i.id));
    if (!g) continue;
    credits += i.credit;
    points += i.credit * g.point;
  }
  return credits > 0 ? points / credits : null;
}

function projectDno(items, scope) {
  if (scope === SCOPE_ALL) return null;
  const smap = scaleMap();
  const s = compute().perTerm[scope] || { credits: 0, points: 0 };
  let credits = s.credits, points = s.points;
  for (const i of items) {
    const g = smap.get(planner.expected.get(i.id));
    if (!g) continue;
    credits += i.credit;
    points += i.credit * g.point;
  }
  return credits > 0 ? points / credits : null;
}

function distributionText(items) {
  const smap = scaleMap();
  const counts = new Map();
  for (const i of items) {
    const g = smap.get(planner.expected.get(i.id));
    if (g) counts.set(g, (counts.get(g) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[0].point - a[0].point)
    .map(([g, n]) => `${n} derste ${g.letter}`)
    .join(', ');
}

/* ================= Arayüz ================= */

function goalTarget() {
  const t = Number(state.goal?.target);
  return t > 0 ? t : null;
}

function expectedSelect(itemId) {
  const sel = el('select', { 'data-act': 'expected', 'data-id': itemId, 'aria-label': 'Beklenen not' });
  for (const g of [...state.scale].sort((a, b) => b.point - a.point)) {
    sel.append(el('option', { value: g.id, text: g.letter, selected: planner.expected.get(itemId) === g.id }));
  }
  return sel;
}

/** Hedef sekmesini çizer. replan: önerilen notları baştan hesapla. */
function renderGoal(replan = true) {
  const counted = countedCourses();
  const target = goalTarget();
  const gano = compute().gano;

  // Kapsam
  const opts = scopeOptions();
  if (!planner.scope || !opts.some((o) => o.value === planner.scope)) planner.scope = defaultScope();
  const scopeSel = $('#goalScope');
  scopeSel.replaceChildren(...opts.map((o) => el('option', { value: o.value, text: o.text })));
  scopeSel.value = planner.scope;

  const ganoCredits = counted.reduce((s, c) => s + c.credit, 0);
  $('#goalNow').textContent = gano == null
    ? 'Henüz notu girilmiş ders yok; hesap yalnızca planladığınız derslerle yapılır.'
    : `Şu anki GANO’nuz ${fmtGpa(gano)} (${fmtNum(ganoCredits)} ${UNIT}).`;

  const pending = pendingCourses(planner.scope);
  // Artık var olmayan derslere ait seçimleri temizle
  for (const id of planner.retakes) {
    const c = counted.find((x) => x.id === id);
    if (!c || retakeBlock(c)) planner.retakes.delete(id); // silinmiş ya da bu yarıyılda alınamayan ders
  }
  const items = planItems(pending, counted);
  const base = baseTotals(counted, items);

  const box = $('#goalResult');
  box.replaceChildren();
  const max = topPoint();

  if (target == null || target > max) {
    box.append(el('p', { class: 'goal-msg', text: target == null ? 'Hedeflediğiniz GANO’yu yazın (ör. 3,00).' : `Hedef en fazla ${fmtGpa(max)} olabilir.` }));
    renderRetakes(counted, pending, target);
    return;
  }

  let plan = null;
  if (items.length) {
    plan = suggestPlan(items, base, target);
    if (replan) {
      planner.expected.clear();
      for (const [id, g] of plan.assign) planner.expected.set(id, g);
    }
  }

  // Başlık mesajı
  const grades = plannerGrades();
  const headline = el('div', { class: 'goal-headline' });
  if (!pending.length && !items.length) {
    headline.classList.add('info');
    headline.append(el('strong', { text: 'Bu kapsamda notu girilmemiş ders yok.' }), el('span', { text: 'Başka bir yarıyıl seçin ya da aşağıdaki yükseltilebilecek derslerden plana ekleyin.' }));
  } else if (!items.length) {
    headline.classList.add('info');
    headline.append(el('strong', { text: 'Plana ders seçin.' }), el('span', { text: 'Bu dönem alacağınız dersleri işaretleyin.' }));
  } else if (plan.status === 'unreachable') {
    const best = (base.points + max * plan.credits) / (base.credits + plan.credits);
    headline.classList.add('bad');
    headline.append(
      el('strong', { text: 'Bu derslerle hedefe ulaşılamıyor.' }),
      el('span', { text: `Hepsinden ${grades[grades.length - 1]?.letter || 'en yüksek not'} alsanız bile GANO’nuz en fazla ${fmtGpa(best)} olur. Aşağıdaki yükseltilebilecek derslerden ekleyin ya da kapsamı “Kalan bütün dersler” yapın.` }),
    );
  } else if (plan.status === 'easy') {
    const low = grades[0];
    const worst = (base.points + low.point * plan.credits) / (base.credits + plan.credits);
    headline.classList.add('good');
    headline.append(
      el('strong', { text: 'Hedefiniz güvende.' }),
      el('span', { text: `Bu derslerin hepsinden ${low.letter} alsanız bile GANO’nuz ${fmtGpa(worst)} olur.` }),
    );
  } else {
    const avg = Math.ceil((plan.need / plan.credits) * 100 - EPS) / 100;
    headline.classList.add('ok');
    headline.append(
      el('strong', { text: `Bu derslerden ortalama en az ${fmtGpa(avg)} almalısınız.` }),
      el('span', { text: `Örnek dağılım: ${distributionText(items)}.` }),
    );
  }
  box.append(headline);

  const rowFor = (p) => {
    const isRetake = p.kind === 'retake';
    const on = isRetake || isIncluded(p);
    const showTerm = planner.scope === SCOPE_ALL || isRetake;
    return el('div', { class: 'goal-row' + (on ? '' : ' off') }, [
      el('label', { class: 'goal-name' }, [
        el('input', { type: 'checkbox', 'data-act': isRetake ? 'retake' : p.ectsOnly ? 'include-ects' : 'include', 'data-id': isRetake ? p.id.slice(2) : p.id, checked: on }),
        el('span', {}, [
          el('span', { class: 'goal-course', text: p.name }),
          p.elective ? el('span', { class: 'tag', text: 'Seçmeli' }) : null,
          isRetake ? el('span', { class: 'tag tag-retake', text: 'Yükseltme' }) : null,
          showTerm ? termLabel(p.term, isRetake ? `şu anki not ${p.from.letter}` : null) : null,
        ]),
      ]),
      creditText(p),
      on ? (p.ectsOnly ? el('span', { class: 'goal-skip muted', text: 'Ortalamaya katılmaz' }) : expectedSelect(p.id)) : null,
    ]);
  };

  // Plandaki dersler
  const extras = ectsOnlyCourses(planner.scope);
  const planned = [...pending.filter(isIncluded), ...extras.filter(isIncluded), ...items.filter((i) => i.kind === 'retake')];
  if (planned.length) box.append(el('div', { class: 'goal-list' }, planned.map(rowFor)));
  const off = [...pending, ...extras].filter((p) => !isIncluded(p));
  const ects = planEcts(planner.scope, items, extras);
  if (ects != null) box.append(ectsStatus(planner.scope, ects, off.some((p) => p.elective)));

  // Tahmin
  if (items.length) {
    const proj = projectGano(items, base);
    const dno = projectDno(items, planner.scope);
    const okNow = proj != null && proj >= target - EPS;
    box.append(
      el('div', { class: 'goal-proj ' + (okNow ? 'good' : 'bad') }, [
        el('div', {}, [
          el('span', { class: 'muted small', text: 'Bu notlarla' }),
          el('div', { class: 'goal-proj-values' }, [
            dno != null ? el('span', {}, ['DNO ', el('strong', { text: fmtGpa(dno) })]) : null,
            el('span', {}, ['GANO ', el('strong', { text: fmtGpa(proj) })]),
          ]),
        ]),
        el('span', { class: 'goal-proj-status', text: okNow ? '✓ Hedefe ulaşıyorsunuz' : `✗ Hedefin ${fmtGpa(Math.max(0, target - proj))} altında` }),
      ]),
      el('div', { class: 'row-actions' }, [el('button', { class: 'btn btn-ghost btn-small', type: 'button', 'data-act': 'replan', text: 'Öneriyi yeniden hesapla' })]),
      el('p', { class: 'muted small', text: 'Notları değiştirerek “ne olur?” diye deneyebilirsiniz. Bu tahminler dönem notlarınıza kaydedilmez.' }),
    );
  }

  // Plan dışı dersler (çoğunlukla seçmeli havuzu)
  if (off.length) {
    const allElective = off.every((p) => p.elective);
    box.append(
      el('div', { class: 'goal-off' + (allElective ? ' all-elective' : '') }, [
        el('h3', { text: allElective ? 'Seçmeli dersler' : 'Plana eklenmemiş dersler' }),
        el('p', { class: 'muted small', text: allElective ? 'Bu dönem aldığınız seçmelileri işaretleyin; plana eklenir.' : 'İşaretlediğiniz dersler plana eklenir.' }),
        el('div', { class: 'goal-list' }, off.map(rowFor)),
      ]),
    );
  }

  renderRetakes(counted, pending, target);
}

/** Yükseltilebilecek dersler: GANO'ya en çok katkı yapacak dersler; bu yarıyılda alınamayanlar gri. */
function renderRetakes(counted, pending, target) {
  const box = $('#goalRetakes');
  box.replaceChildren();
  const max = topPoint();
  const pendingKeys = new Set(pending.map((p) => p.key));
  const totalC = counted.reduce((s, c) => s + c.credit, 0);
  const totalP = counted.reduce((s, c) => s + c.credit * c.point, 0);
  const cands = counted
    .filter((c) => c.point < max && !pendingKeys.has(c.key))
    .map((c) => ({ ...c, gain: (totalP - c.credit * c.point + c.credit * max) / totalC - totalP / totalC }))
    .sort((a, b) => b.gain - a.gain || a.point - b.point)
    .map((c) => ({ ...c, block: retakeBlock(c) }));

  if (!cands.length) {
    box.append(el('p', { class: 'muted', text: counted.length ? 'Yükseltilebilecek ders yok: bütün notlarınız en yüksek seviyede.' : 'Notu girilmiş ders olduğunda burada yükseltilebilecek dersler görünür.' }));
    return;
  }
  const open = cands.filter((c) => !c.block).slice(0, 10);
  const blocked = cands.filter((c) => c.block).slice(0, 10);
  const now = totalP / totalC;
  const rowFor = (c) => {
    const on = !c.block && planner.retakes.has(c.id);
    const better = [...state.scale].filter((g) => g.point > c.point).sort((a, b) => b.point - a.point);
    if (!better.some((g) => g.id === planner.retakeGrade.get(c.id))) planner.retakeGrade.set(c.id, better[0].id);
    const sel = el('select', { 'data-act': 'retake-grade', 'data-id': c.id, 'aria-label': 'Tekrar alınca beklenen not', disabled: !!c.block });
    for (const g of better) sel.append(el('option', { value: g.id, text: g.letter, selected: planner.retakeGrade.get(c.id) === g.id }));
    const out = el('span', { class: 'goal-retake-out' });
    const showOut = () => {
      if (c.block) return out.replaceChildren(c.block);
      const g = better.find((x) => x.id === sel.value) || better[0];
      const next = (totalP - c.credit * c.point + c.credit * g.point) / totalC;
      out.replaceChildren('Bu notla GANO ', el('strong', { text: fmtGpa(next) }), ` (+${fmtGpa(next - now)})`);
    };
    sel.addEventListener('change', () => { planner.retakeGrade.set(c.id, sel.value); showOut(); });
    showOut();
    return el('div', { class: 'goal-row goal-retake' + (on ? ' picked' : '') + (c.block ? ' blocked' : '') }, [
      el('label', { class: 'goal-name' }, [
        el('input', { type: 'checkbox', 'data-act': 'retake', 'data-id': c.id, checked: on, disabled: !!c.block }),
        el('span', {}, [
          el('span', { class: 'goal-course', text: c.name }),
          termLabel(c.term, `şu anki not ${c.grade.letter}`),
        ]),
      ]),
      creditText(c),
      sel,
      out,
    ]);
  };
  const scopeTerm = TERM_BY_KEY[planner.scope];
  if (scopeTerm) {
    box.append(el('p', { class: 'goal-retake-intro', text: `${scopeTerm.name} (${scopeTerm.season}) döneminde tekrar alabileceğiniz dersler:` }));
  }
  if (open.length) box.append(el('div', { class: 'goal-list' }, open.map(rowFor)));
  else box.append(el('p', { class: 'muted small', text: 'Bu yarıyılda tekrar alabileceğiniz, notu yükseltilebilecek ders yok.' }));
  if (blocked.length) {
    box.append(
      el('h3', { class: 'goal-sub', text: `${scopeTerm.season === 'Güz' ? 'Bahar' : 'Güz'} döneminde açılan dersler` }),
      el('div', { class: 'goal-list' }, blocked.map(rowFor)),
    );
  }
  box.append(el('p', { class: 'muted small', text: 'Notu değiştirerek o dersi tekrar alırsanız GANO’nuzun kaç olacağını görebilirsiniz. Dersler yalnızca açıldıkları dönemde (Güz/Bahar) tekrar alınabilir. İşaretlediğiniz ders plana eklenir; tekrar aldığınızda GANO’ya yalnızca son notunuz katılır. Dersleri yükseltme kuralları üniversitenize göre değişebilir.' }));
}

function creditText(p) {
  return el('span', { class: 'goal-uk' }, [
    `${fmtNum(p.credit)} ${UNIT}`,
    p.akts != null ? el('span', { class: 'goal-akts', text: `${fmtNum(p.akts)} AKTS` }) : null,
  ]);
}

function setupGoal() {
  const tab = $('#tab-goal');
  const target = $('#goalTarget');
  target.value = state.goal?.target ? String(state.goal.target).replace('.', ',') : '';

  target.addEventListener('input', () => {
    const n = parseNum(target.value);
    const bad = Number.isNaN(n) || (n !== '' && n > topPoint());
    target.setCustomValidity(bad ? `0 ile ${fmtGpa(topPoint())} arasında bir değer girin` : '');
    if (Number.isNaN(n)) return;
    state.goal = { ...(state.goal || {}), target: n };
    save();
    renderGoal(true);
  });

  $('#goalScope').addEventListener('change', (e) => {
    planner.scope = e.target.value;
    renderGoal(true);
  });

  tab.addEventListener('change', (e) => {
    const t = e.target;
    const act = t.dataset.act;
    if (act === 'include') {
      planner.include.set(t.dataset.id, t.checked);
      renderGoal(true);
    } else if (act === 'include-ects') {
      planner.include.set(t.dataset.id, t.checked);
      renderGoal(false); // yalnızca AKTS değişir, not önerisi aynı kalır
    } else if (act === 'retake') {
      t.checked ? planner.retakes.add(t.dataset.id) : planner.retakes.delete(t.dataset.id);
      renderGoal(true);
    } else if (act === 'expected') {
      planner.expected.set(t.dataset.id, t.value);
      renderGoal(false); // kullanıcının seçimini koru, yalnızca tahmini güncelle
    }
  });

  tab.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="replan"]')) renderGoal(true);
  });

  document.addEventListener('tabchange', (e) => {
    if (e.detail === 'goal') {
      target.value = state.goal?.target ? String(state.goal.target).replace('.', ',') : '';
      renderGoal(true);
    }
  });
}

setupGoal();
