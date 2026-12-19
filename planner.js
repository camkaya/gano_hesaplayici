'use strict';

/*
 * Hedef asistanı: hedeflenen GANO'ya ulaşmak için notu girilmemiş derslerden hangi
 * harf notlarının alınması gerektiğini ve hangi derslerin yükseltilmesinin (tekrar
 * alınmasının) GANO'yu en çok artıracağını hesaplar. Sunucu veya API kullanmaz.
 * app.js'deki durum ve yardımcı fonksiyonları kullanır; ondan sonra yüklenmelidir.
 */

const planner = {
  scope: null, // 'y3' gibi bir yarıyıl veya 'all'
  retakes: new Set(), // varsayım: yükseltileceği kabul edilen dersin id'si (not: retakeGrade)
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
      out.push({ id: c.id, key: repeatKey(c) || c.id, name: c.name || 'Adsız ders', term: t, credit, elective: !!c.elective, taken: !!c.taken, akts: aktsOf(c) });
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
    .map((c) => ({ id: c.id, key: repeatKey(c) || c.id, name: c.name || 'Adsız ders', term: TERM_BY_KEY[scope], credit: Number(c.credit) || 0, elective: !!c.elective, taken: !!c.taken, akts: aktsOf(c), ectsOnly: true }))
    .filter(isIncluded);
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
  for (const i of [...items, ...extras]) {
    if (i.akts == null) continue;
    known = true;
    ects += i.akts;
  }
  return known ? ects : null;
}

function ectsStatus(scope, ects, openElectives) {
  const t = TERM_BY_KEY[scope];
  const full = ects >= TERM_ECTS;
  const missing = fmtNum(TERM_ECTS - ects);
  return el('div', { class: 'goal-ects ' + (full ? 'full' : 'short') }, [
    el('span', { class: 'term-akts ' + (full ? 'full' : 'short'), text: full ? `${fmtNum(ects)} AKTS` : `${fmtNum(ects)}/${TERM_ECTS} AKTS` }),
    el('span', {
      text: full
        ? `${t.name} için ${TERM_ECTS} AKTS kuralı sağlanıyor.`
        : `Her yarıyıl ${TERM_ECTS} AKTS ders almanız gerekir. ${missing} AKTS eksik${openElectives ? '. Aldığınız seçmelileri Dönemler sekmesinde “Alıyorum” ile işaretleyin.' : '.'}`,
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

/** Plana giren dersler: zorunlular ve Dönemler sekmesinde "Alıyorum" ile işaretlenen seçmeliler */
const isIncluded = (p) => !p.elective || p.taken;

/** Planlanan yarıyıl ve öncesinde 30 AKTS'si dolmamış en erken yarıyıl (yoksa null) */
function firstShortTerm(scope) {
  const per = compute().perTerm;
  const last = scope === SCOPE_ALL ? TERMS.length - 1 : TERMS.indexOf(TERM_BY_KEY[scope]);
  for (const t of TERMS.slice(0, last + 1)) {
    const ects = per[t.key]?.ects || 0;
    if (ects < TERM_ECTS) return { term: t, ects };
  }
  return null;
}

/** Hedef notların aktarılmasına engel olan durumlar (boşsa aktarılabilir) */
function transferBlockers(scope, ects) {
  const t = TERM_BY_KEY[scope];
  const smap = scaleMap();
  const per = compute().perTerm;
  const out = [];
  for (const prev of TERMS.slice(0, TERMS.indexOf(t))) {
    const courses = state.terms[prev.key]?.courses || [];
    const ungraded = courses.filter((c) => (!c.elective || c.taken) && !(isPassFail(c) ? c.grade === PASS : smap.has(c.grade))).length;
    if (ungraded) out.push(`${prev.name}: ${ungraded} dersin notu girilmemiş.`);
    const e = per[prev.key]?.ects || 0;
    if (e < TERM_ECTS) out.push(`${prev.name}: ${TERM_ECTS} AKTS dolmamış (${fmtNum(e)}/${TERM_ECTS}).`);
  }
  if (ects == null || ects < TERM_ECTS) {
    out.push(`${t.name}: ${TERM_ECTS} AKTS dolmamış (${fmtNum(ects || 0)}/${TERM_ECTS}). Aldığınız seçmelileri Dönemler sekmesinde “Alıyorum” ile işaretleyin.`);
  }
  return out;
}

function transferBox(scope, ects, items) {
  const t = TERM_BY_KEY[scope];
  if (!t) return el('p', { class: 'muted small goal-transfer-note', text: 'Hedef notları döneme aktarmak için planda bir yarıyıl seçin.' });
  const blockers = transferBlockers(scope, ects);
  return el('div', { class: 'goal-transfer' }, [
    el('button', { class: 'btn', type: 'button', 'data-act': 'transfer', disabled: blockers.length > 0 || !items.length, text: `Hedef notları ${t.name}’a aktar` }),
    blockers.length
      ? el('div', { class: 'goal-transfer-why' }, [el('strong', { text: 'Aktarabilmek için:' }), el('ul', {}, blockers.map((b) => el('li', { text: b })))])
      : el('p', { class: 'muted small', text: 'Notlar, Dönemler sekmesinde derslerin yanında sarı hedef olarak görünür.' }),
  ]);
}

/** Plandaki notları ilgili yarıyılın derslerine hedef olarak yazar. */
function transferTargets() {
  const scope = planner.scope;
  const t = TERM_BY_KEY[scope];
  if (!t) return;
  const items = planItems(pendingCourses(scope));
  const before = JSON.stringify(state.terms);
  let n = 0;
  for (const i of items) {
    const g = planner.expected.get(i.id);
    if (!g) continue;
    const c = findCourse(scope, i.id);
    if (!c) continue;
    c.target = g;
    n++;
  }
  save();
  renderTerms();
  renderGoal(false);
  toast(`${n} dersin hedef notu ${t.name}’a aktarıldı.`, {
    label: 'Geri al',
    run: () => {
      state.terms = JSON.parse(before);
      save();
      renderTerms();
      renderGoal(false);
    },
  });
}

/** Plandaki dersler: seçilen yarıyılın notu girilmemiş dersleri. Yükseltme varsayımları plana girmez. */
function planItems(pending) {
  return pending.filter(isIncluded).map((p) => ({ ...p, kind: 'new' }));
}

/** Yükseltme varsayımları: ders id -> varsayılan yeni not */
function assumedGrades(counted) {
  const smap = scaleMap();
  const out = new Map();
  for (const id of planner.retakes) {
    const c = counted.find((x) => x.id === id);
    const g = smap.get(planner.retakeGrade.get(id));
    if (c && g && g.point > c.point) out.set(id, g);
  }
  return out;
}

/**
 * Plan dışındaki GANO toplamları: plandaki derslerle aynı adlı eski notlar çıkarılır,
 * yükseltme varsayımı yapılan derslerde eski not yerine varsayılan not kullanılır.
 */
function baseTotals(counted, items, assumed = new Map()) {
  const keys = new Set(items.map((i) => i.key));
  let credits = 0, points = 0;
  for (const c of counted) {
    if (keys.has(c.key)) continue;
    credits += c.credit;
    points += c.credit * (assumed.get(c.id)?.point ?? c.point);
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
  const items = planItems(pending);
  const assumed = assumedGrades(counted);
  const base = baseTotals(counted, items, assumed);

  const box = $('#goalResult');
  box.replaceChildren();
  const max = topPoint();

  const retakesCard = $('#goalRetakesCard');
  if (target == null || target > max) {
    box.append(el('p', { class: 'goal-msg', text: target == null ? 'Hedeflediğiniz GANO’yu yazın (ör. 3,00).' : `Hedef en fazla ${fmtGpa(max)} olabilir.` }));
    retakesCard.hidden = true;
    return;
  }

  // Ön koşul: planlanan yarıyıl ve öncekilerin hepsinde 30 AKTS dolmuş olmalı
  const short = firstShortTerm(planner.scope);
  if (short) {
    const upTo = planner.scope === SCOPE_ALL ? 'bütün yarıyıllarda' : `${TERM_BY_KEY[planner.scope].name}’a kadar her yarıyılda (o yarıyıl dahil)`;
    box.append(
      el('div', { class: 'goal-gate' }, [
        el('strong', { text: `Önce ${short.term.name}’ı tamamlayın.` }),
        el('p', { text: `Hedef hesabı için Dönemler sekmesinde ${upTo} ${TERM_ECTS} AKTS dolmuş olmalı. ${short.term.name}’da ${fmtNum(short.ects)}/${TERM_ECTS} AKTS var; aldığınız seçmelileri “Alıyorum” ile işaretleyin, eksik dersleri ve AKTS’leri girin.` }),
        el('button', { class: 'btn', type: 'button', 'data-act': 'goto-term', 'data-term': short.term.key, text: `${short.term.name}’a git` }),
      ]),
    );
    retakesCard.hidden = true;
    return;
  }
  retakesCard.hidden = false;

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
    headline.append(el('strong', { text: 'Bu kapsamda notu girilmemiş ders yok.' }), el('span', { text: 'Başka bir yarıyıl seçin.' }));
  } else if (!items.length) {
    headline.classList.add('info');
    headline.append(el('strong', { text: 'Bu yarıyılda planlanacak ders yok.' }), el('span', { text: 'Aldığınız seçmelileri Dönemler sekmesinde “Alıyorum” ile işaretleyin.' }));
  } else if (plan.status === 'unreachable') {
    const best = (base.points + max * plan.credits) / (base.credits + plan.credits);
    headline.classList.add('bad');
    headline.append(
      el('strong', { text: 'Bu derslerle hedefe ulaşılamıyor.' }),
      el('span', { text: `Hepsinden ${grades[grades.length - 1]?.letter || 'en yüksek not'} alsanız bile GANO’nuz en fazla ${fmtGpa(best)} olur. Aşağıdaki yükseltilebilecek derslerden varsayım ekleyin ya da kapsamı “Kalan bütün dersler” yapın.` }),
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
  if (assumed.size) {
    const list = counted.filter((c) => assumed.has(c.id));
    box.append(
      el('div', { class: 'goal-assume' }, [
        el('strong', { text: 'Varsayım: ' }),
        list.map((c) => `${c.name} ${c.grade.letter} → ${assumed.get(c.id).letter}`).join(', '),
        el('span', { class: 'muted', text: ' (hesap bu notlarla yapıldı)' }),
      ]),
    );
  }

  const rowFor = (p) => {
    const showTerm = planner.scope === SCOPE_ALL;
    return el('div', { class: 'goal-row no-check' }, [
      el('div', { class: 'goal-name' }, [
        el('span', {}, [
          el('span', { class: 'goal-course', text: p.name }),
          p.elective ? el('span', { class: 'tag', text: 'Seçmeli' }) : null,
          showTerm ? termLabel(p.term) : null,
        ]),
      ]),
      creditText(p),
      p.ectsOnly ? el('span', { class: 'goal-skip muted', text: 'Ortalamaya katılmaz' }) : expectedSelect(p.id),
    ]);
  };

  // Plandaki dersler
  const extras = ectsOnlyCourses(planner.scope);
  const planned = [...pending.filter(isIncluded), ...extras];
  if (planned.length) box.append(el('div', { class: 'goal-list' }, planned.map(rowFor)));
  const ects = planEcts(planner.scope, items, extras);
  const openElectives = (state.terms[planner.scope]?.courses || []).some((c) => c.elective && !c.grade && !c.taken);
  if (ects != null) box.append(ectsStatus(planner.scope, ects, openElectives));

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
      el('p', { class: 'muted small', text: 'Notları değiştirerek “ne olur?” diye deneyebilirsiniz. Bu tahminler, aktarmadığınız sürece dönemlerinize kaydedilmez.' }),
      transferBox(planner.scope, ects, items),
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
    sel.addEventListener('change', () => {
      planner.retakeGrade.set(c.id, sel.value);
      if (planner.retakes.has(c.id)) renderGoal(true); // varsayım değişti: öneriyi yeniden hesapla
      else showOut();
    });
    showOut();
    return el('div', { class: 'goal-row goal-retake' + (on ? ' picked' : '') + (c.block ? ' blocked' : '') }, [
      el('label', { class: 'goal-name' }, [
        el('input', { type: 'checkbox', 'data-act': 'retake', 'data-id': c.id, checked: on, disabled: !!c.block }),
        el('span', {}, [
          el('span', { class: 'goal-course', text: c.name }),
          on ? el('span', { class: 'tag tag-retake', text: 'Varsayım' }) : null,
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
  box.append(el('p', { class: 'muted small', text: 'İşaretlediğiniz dersler seçtiğiniz notla yükseltilmiş varsayılır ve yukarıdaki hedef hesabı buna göre yapılır; birden fazla ders işaretleyebilirsiniz. Bu dersler dönem derslerinize eklenmez. Dersler yalnızca açıldıkları dönemde (Güz/Bahar) tekrar alınabilir; tekrar aldığınızda GANO’ya son notunuz katılır. Dersleri yükseltme kuralları üniversitenize göre değişebilir.' }));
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
    if (act === 'retake') {
      t.checked ? planner.retakes.add(t.dataset.id) : planner.retakes.delete(t.dataset.id);
      renderGoal(true);
    } else if (act === 'expected') {
      planner.expected.set(t.dataset.id, t.value);
      renderGoal(false); // kullanıcının seçimini koru, yalnızca tahmini güncelle
    }
  });

  tab.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="replan"]')) renderGoal(true);
    if (e.target.closest('[data-act="transfer"]')) transferTargets();
    const go = e.target.closest('[data-act="goto-term"]');
    if (go) goToTerm(go.dataset.term);
  });

  document.addEventListener('tabchange', (e) => {
    if (e.detail === 'goal') {
      target.value = state.goal?.target ? String(state.goal.target).replace('.', ',') : '';
      renderGoal(true);
    }
  });
}

setupGoal();
