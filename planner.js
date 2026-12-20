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

/* Eksik harf notları için Dönemler sekmesindeki yönlendirme */
const guide = {
  auto: false, // "Eksik notları gir" ile başlatıldı: not seçildikçe sıradaki eksik derse geçilir
  current: null, // şu an gösterilen eksik dersin id'si
  had: false, // son denetimde eksik not vardı (bitince haber vermek için)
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
      const done = isPassFail(c) ? passFailDone(c) : smap.has(c.grade);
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
    if (isPassFail(c) ? passFailDone(c) : smap.has(c.grade)) ects += a;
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
  // Yalnızca planlanabilecek dersi (zorunlu ya da "Alıyorum" işaretli seçmeli) kalan yarıyıllar
  const opts = TERMS.filter((t) => pendingCourses(t.key).some(isIncluded)).map((t) => ({ value: t.key, text: `${t.name} (${t.season})` }));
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
  const withPending = TERMS.map((t, i) => ({ t, i })).filter(({ t }) => pendingCourses(t.key).some(isIncluded));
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

/**
 * Planlanan yarıyıldan önceki yarıyıllarda ortalamaya katılan ama harf notu girilmemiş dersler, sırayla.
 * Bunlar girilmeden hedef hesabı yapılmaz. (Hedef olarak duran not, gerçek not sayılmaz.)
 */
function missingGradeCourses(scope) {
  const t = TERM_BY_KEY[scope];
  if (!t) return [];
  const smap = scaleMap();
  const out = [];
  for (const prev of TERMS.slice(0, TERMS.indexOf(t))) {
    for (const c of state.terms[prev.key]?.courses || []) {
      if (!(Number(c.credit) > 0) || isPassFail(c) || smap.has(c.grade)) continue; // ortalamaya katılmıyor ya da notu var
      if (c.elective && !c.taken) continue; // alınmayan seçmeli
      out.push({ id: c.id, term: prev, name: c.name || 'Adsız ders', target: hasTarget(c) });
    }
  }
  return out;
}

/** Harf notu kapısı: eksik notlar girilene kadar öneriler gösterilmez. */
function gradesGate(scope, missing) {
  const first = missing[0].term;
  const byTerm = TERMS.map((t) => ({ term: t, list: missing.filter((m) => m.term === t) })).filter((g) => g.list.length);
  const names = (list) => {
    const shown = list.slice(0, 3).map((m) => m.name).join(', ');
    return list.length > 3 ? `${shown} ve ${list.length - 3} ders daha` : shown;
  };
  return el('div', { class: 'goal-gate grades' }, [
    el('span', { class: 'goal-kind', text: 'Harf notu eksik' }),
    el('strong', { text: 'Önce önceki yarıyılların harf notlarını girin.' }),
    el('p', { text: `${TERM_BY_KEY[scope].name} için hedef hesabı, önceki yarıyıllarda ortalamaya katılan bütün derslerin harf notu girildiğinde yapılır.` }),
    el('ul', {}, byTerm.map((g) => el('li', {}, [el('b', { text: `${g.term.name}: ` }), names(g.list)]))),
    el('button', { class: 'btn', type: 'button', 'data-act': 'fill-grades', text: missing.length > 1 ? `Eksik ${missing.length} notu sırayla gir` : 'Eksik notu gir' }),
    el('p', { class: 'goal-gate-alt' }, [
      'Bu notlar henüz belli değilse: ',
      el('button', { class: 'link-btn', type: 'button', 'data-act': 'plan-term', 'data-term': first.key, text: `${first.name}’ı planla` }),
    ]),
  ]);
}

function transferBox(scope, items) {
  const t = TERM_BY_KEY[scope];
  if (!t) return el('p', { class: 'muted small goal-transfer-note', text: 'Hedef notları döneme aktarmak için planda bir yarıyıl seçin.' });
  return el('div', { class: 'goal-transfer' }, [
    el('button', { class: 'btn', type: 'button', 'data-act': 'transfer', disabled: !items.length, text: `Hedef notları ${t.name}’a aktar` }),
  ]);
}

/* ---- Eksik harf notları: Dönemler sekmesinde kırmızı işaret ve sırayla yönlendirme ---- */

/** "Eksik notları gir": Dönemler'e geçer ve ilk eksik derse götürür. */
function startGradeGuide() {
  guide.auto = true;
  guide.current = null;
  document.querySelector('.tab[data-tab="terms"]').click();
  renderTerms(); // refreshStats -> applyGradeGuide ilk eksik dersi gösterir
}

/** Eksik dersin yarıyılını açar, satırı ekrana getirir ve not kutusuna odaklanır. */
function showMissingCourse(m) {
  const node = document.querySelector(`.term[data-term="${m.term.key}"]`);
  if (!node) return;
  if (!openTerms.has(m.term.key)) {
    openTerms.add(m.term.key);
    $('.term-head', node).setAttribute('aria-expanded', 'true');
    $('.term-body', node).hidden = false;
  }
  const row = node.querySelector(`.course[data-id="${m.id}"]`);
  if (!row) return;
  setTimeout(() => {
    if (!row.isConnected) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const target = m.target ? $('.confirm-targets', node) : row.querySelector('[data-f="grade"]');
    target?.focus({ preventScroll: true });
  }, 120);
}

/**
 * Dönemler sekmesindeki satırları işaretler; app.js her hesaplamada (not değişince, ders silinince…) çağırır.
 * Eksik notlar kırmızı görünür; yönlendirme açıksa not girildikçe sıradaki eksik derse geçilir.
 */
function applyGradeGuide() {
  // Her çağrıda baştan denetlenir: hedef girilmiş ve plan seçilmişse, önceki yarıyıllardaki her boş not eksiktir
  const target = goalTarget();
  const missing = target != null && target <= topPoint() && planner.scope ? missingGradeCourses(planner.scope) : [];
  const byId = new Map(missing.map((m) => [m.id, m]));
  const now = guide.auto && missing.length ? missing[0].id : null;
  for (const row of document.querySelectorAll('#termList .course')) {
    const m = byId.get(row.dataset.id);
    const isNow = !!m && m.id === now;
    row.classList.toggle('need-grade', !!m);
    row.classList.toggle('need-grade-now', isNow);
    let hint = row.querySelector('.need-hint');
    const text = !isNow ? '' : m.target ? 'Hedef not kesinleştirilmemiş: transkriptinizdeki not buysa “Notları kesinleştir”e basın, değilse “—” seçip notu girin.' : `Harf notunu seçin${missing.length > 1 ? ` (kalan ${missing.length} ders)` : ''}.`;
    if (text) {
      if (!hint) row.append((hint = el('div', { class: 'need-hint' })));
      hint.textContent = text;
    } else {
      hint?.remove();
    }
  }
  for (const node of document.querySelectorAll('#termList .term')) {
    $('.confirm-targets', node)?.classList.toggle('need', missing.some((m) => m.target && m.term.key === node.dataset.term));
  }
  if (!missing.length) {
    const finished = guide.had && !$('#tab-terms').hidden;
    guide.had = guide.auto = false;
    guide.current = null;
    if (finished) toast('Eksik harf notu kalmadı.', { label: 'Hedefe dön', sticky: true, run: () => document.querySelector('.tab[data-tab="goal"]').click() });
    return;
  }
  guide.had = true;
  if (guide.auto && guide.current !== now) {
    guide.current = now;
    showMissingCourse(missing[0]);
  }
}

/** Plandaki notları ilgili yarıyılın derslerine hedef olarak yazar. */
function transferTargets() {
  const scope = planner.scope;
  const t = TERM_BY_KEY[scope];
  if (!t || firstShortTerm(scope) || missingGradeCourses(scope).length) return renderGoal(false); // koşullar artık sağlanmıyorsa aktarma
  const items = planItems(pendingCourses(scope));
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
  toast(`${n} dersin hedef notu ${t.name}’a aktarıldı.`, { label: 'Görüntüle', run: () => goToTerm(scope) });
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
  $('#goalCurrent').textContent = fmtGpa(compute().gano);

  // Kapsam
  const opts = scopeOptions();
  if (!planner.scope || !opts.some((o) => o.value === planner.scope)) planner.scope = defaultScope();
  const scopeSel = $('#goalScope');
  scopeSel.replaceChildren(...opts.map((o) => el('option', { value: o.value, text: o.text })));
  scopeSel.value = planner.scope;

  const pending = pendingCourses(planner.scope);
  // Artık var olmayan derslere ait seçimleri temizle
  for (const id of planner.retakes) {
    const c = counted.find((x) => x.id === id);
    if (!c || retakeBlock(c)) planner.retakes.delete(id); // silinmiş ya da bu yarıyılda alınamayan ders
  }
  const items = planItems(pending);
  const assumed = assumedGrades(counted);
  const base = baseTotals(counted, items, assumed);

  // Planlanan yarıyılın 30 AKTS durumu (kural sağlanıyorsa üstteki kartta gösterilir)
  const extras = ectsOnlyCourses(planner.scope);
  const ects = planEcts(planner.scope, items, extras);
  const ectsSlot = $('#goalEcts');
  ectsSlot.replaceChildren();
  if (ects != null && ects >= TERM_ECTS) ectsSlot.append(ectsStatus(planner.scope, ects, false));

  const box = $('#goalResult');
  box.replaceChildren();
  const max = topPoint();

  const retakesCard = $('#goalRetakesCard');
  const valid = target != null && target <= max;
  // Ön koşullar her çizimde yeniden denetlenir
  const short = valid ? firstShortTerm(planner.scope) : null;
  const missing = valid ? missingGradeCourses(planner.scope) : [];
  applyGradeGuide(); // Dönemler'deki kırmızı işaretler de güncellensin

  if (!valid) {
    box.append(el('p', { class: 'goal-msg', text: target == null ? 'Hedeflediğiniz GANO’yu yazın (ör. 3,0).' : `Hedef en fazla ${fmtGpa(max)} olabilir.` }));
    retakesCard.hidden = true;
    return;
  }

  // Ön koşul 1: planlanan yarıyıl ve öncekilerin hepsinde 30 AKTS dolmuş olmalı
  // Ön koşul 2: önceki yarıyıllarda ortalamaya katılan her dersin harf notu girilmiş olmalı
  if (short || missing.length) {
    if (short) {
      const upTo = planner.scope === SCOPE_ALL ? 'bütün yarıyıllarda' : `${TERM_BY_KEY[planner.scope].name}’a kadar her yarıyılda (o yarıyıl dahil)`;
      box.append(
        el('div', { class: 'goal-gate' }, [
          el('span', { class: 'goal-kind', text: 'AKTS eksik' }),
          el('strong', { text: `Önce ${short.term.name}’ı tamamlayın.` }),
          el('p', { text: `Hedef hesabı için Dönemler sekmesinde ${upTo} ${TERM_ECTS} AKTS dolmuş olmalı. ${short.term.name}’da ${fmtNum(short.ects)}/${TERM_ECTS} AKTS var; aldığınız seçmelileri “Alıyorum” ile işaretleyin ya da eksik dersleri ekleyin.` }),
          el('button', { class: 'btn', type: 'button', 'data-act': 'goto-term', 'data-term': short.term.key, text: `${short.term.name}’a git` }),
        ]),
      );
    }
    if (missing.length) box.append(gradesGate(planner.scope, missing));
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
  const headline = el('div', { class: 'goal-summary-head' });
  if (!pending.length && !items.length) {
    headline.append(el('strong', { text: 'Bu kapsamda notu girilmemiş ders yok.' }), el('span', { text: 'Başka bir yarıyıl seçin.' }));
  } else if (!items.length) {
    headline.append(el('strong', { text: 'Bu yarıyılda planlanacak ders yok.' }), el('span', { text: 'Aldığınız seçmelileri Dönemler sekmesinde “Alıyorum” ile işaretleyin.' }));
  } else if (plan.status === 'unreachable') {
    const best = (base.points + max * plan.credits) / (base.credits + plan.credits);
    headline.append(
      el('strong', { text: 'Bu derslerle hedefe ulaşılamıyor.' }),
      el('span', { text: `Hepsinden ${grades[grades.length - 1]?.letter || 'en yüksek not'} alsanız bile GANO’nuz en fazla ${fmtGpa(best)} olur. Daha fazla yükseltebilmek için aşağıdaki derslerden yükseltmeye alabileceklerinizi seçin.` }),
    );
  } else if (plan.status === 'easy') {
    const low = grades[0];
    const worst = (base.points + low.point * plan.credits) / (base.credits + plan.credits);
    headline.append(
      el('strong', { text: 'Hedefiniz güvende.' }),
      el('span', { text: `Bu derslerin hepsinden ${low.letter} alsanız bile GANO’nuz ${fmtGpa(worst)} olur.` }),
    );
  } else {
    const avg = Math.ceil((plan.need / plan.credits) * 100 - EPS) / 100;
    headline.append(
      el('strong', { text: `Bu derslerden ortalama en az ${fmtGpa(avg)} almalısınız.` }),
      el('span', { text: `Örnek dağılım: ${distributionText(items)}.` }),
    );
  }

  // Özet kutusu: durum mesajı + bu notlarla ulaşılan DNO/GANO
  const summary = el('div', { class: 'goal-summary info' }, [headline]);
  if (items.length) {
    const proj = projectGano(items, base);
    const dno = projectDno(items, planner.scope);
    const okNow = proj != null && proj >= target - EPS;
    summary.className = 'goal-summary ' + (okNow ? 'good' : 'bad');
    summary.append(
      el('div', { class: 'goal-proj' }, [
        el('div', {}, [
          el('span', { class: 'small', text: 'Bu notlarla' }),
          el('div', { class: 'goal-proj-values' }, [
            dno != null ? el('span', {}, ['DNO ', el('strong', { text: fmtGpa(dno) })]) : null,
            el('span', {}, ['GANO ', el('strong', { text: fmtGpa(proj) })]),
          ]),
        ]),
        el('span', { class: 'goal-proj-status', text: okNow ? '✓ Hedefe ulaşıyorsunuz' : `✗ Hedefin ${fmtGpa(Math.max(0, target - proj))} altında` }),
      ]),
    );
  }
  box.append(summary);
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
  const planned = [...pending.filter(isIncluded), ...extras];
  if (planned.length) box.append(el('div', { class: 'goal-list' }, planned.map(rowFor)));
  if (items.length) box.append(transferBox(planner.scope, items));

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
}

function creditText(p) {
  return el('span', { class: 'goal-uk' }, [
    `${fmtNum(p.credit)} ${UNIT}`,
    p.akts != null ? el('span', { class: 'goal-akts', text: `${fmtNum(p.akts)} AKTS` }) : null,
  ]);
}

/* ---- Hedef GANO girişi: "x,x" biçimi ---- */

/**
 * İlk yazılan rakam tam kısım olur ("2" -> 2,0), ikincisi ondalık ("4" -> 2,4);
 * sonraki rakam yeni bir hedef başlatır ("3" -> 3,0). Hedef en yüksek katsayıyı (4,0) aşamaz.
 */
const goalMask = { d1: null, d2: null }; // d2 null: ondalık rakam bekleniyor

function goalMaskText() {
  return goalMask.d1 == null ? '' : `${goalMask.d1},${goalMask.d2 ?? 0}`;
}

function goalMaskValue() {
  return goalMask.d1 == null ? '' : goalMask.d1 + (goalMask.d2 ?? 0) / 10;
}

function goalMaskLoad() {
  const t = Number(state.goal?.target);
  if (!(t > 0)) {
    goalMask.d1 = goalMask.d2 = null;
    return;
  }
  const tenths = Math.min(Math.round(t * 10), 99);
  goalMask.d1 = Math.floor(tenths / 10);
  goalMask.d2 = tenths % 10;
}

/** Bir rakam yazar; kurala uymuyorsa (ör. 5,0 ya da 4,3) false döner ve hiçbir şey değişmez. */
function goalMaskType(n) {
  const cap = Math.min(Math.round(topPoint() * 10), 99) || 40; // 4,0 -> 40
  const max1 = Math.floor(cap / 10);
  if (goalMask.d1 == null || goalMask.d2 != null) {
    if (n > max1) return false;
    goalMask.d1 = n;
    goalMask.d2 = null;
    return true;
  }
  if (goalMask.d1 === max1 && n > cap % 10) return false;
  goalMask.d2 = n;
  return true;
}

/** Geri silme: önce ondalık rakam, sonra hedefin tamamı silinir. */
function goalMaskErase() {
  if (goalMask.d2 != null) goalMask.d2 = null;
  else goalMask.d1 = null;
}

function setupGoal() {
  const tab = $('#tab-goal');
  const target = $('#goalTarget');
  if (state.goal?.scope) planner.scope = state.goal.scope;

  // Eski sürümlerde iki ondalıkla girilmiş hedefler tek ondalığa yuvarlanır
  goalMaskLoad();
  if (goalMaskValue() !== (Number(state.goal?.target) > 0 ? Number(state.goal.target) : '')) {
    state.goal = { ...(state.goal || {}), target: goalMaskValue() };
    save();
  }

  const show = () => {
    target.value = goalMaskText();
    try { target.setSelectionRange(target.value.length, target.value.length); } catch { /* odak yokken yok sayılır */ }
  };
  const commit = () => {
    state.goal = { ...(state.goal || {}), target: goalMaskValue() };
    save();
    renderGoal(true);
  };
  const feed = (text) => {
    let ok = true;
    for (const ch of String(text)) if (ch >= '0' && ch <= '9') ok = goalMaskType(Number(ch)) && ok;
    return ok;
  };
  let nopeTimer;
  const nope = () => {
    // Kural dışı rakam: kısa bir uyarı
    toast(`Hedef 0,0 ile ${fmtNum(topPoint() || 4).replace(/^(\d+)$/, '$1,0')} arasında olmalı.`);
    target.classList.add('nope');
    clearTimeout(nopeTimer);
    nopeTimer = setTimeout(() => target.classList.remove('nope'), 450);
  };
  show();

  target.addEventListener('beforeinput', (e) => {
    if (e.isComposing || e.inputType === 'insertCompositionText') return; // iptal edilemez: 'input' olayında düzeltilir
    e.preventDefault();
    let ok = true;
    if (e.inputType.startsWith('delete')) goalMaskErase();
    else if (e.inputType.startsWith('insert')) ok = feed(e.data ?? e.dataTransfer?.getData('text/plain') ?? '');
    else return;
    show();
    if (!ok) nope();
    commit();
  });

  // beforeinput'un olmadığı ya da iptal edilemediği klavyeler: yazılanı son gösterilenle karşılaştır
  target.addEventListener('input', () => {
    const shown = goalMaskText();
    const raw = target.value;
    if (raw === shown) return;
    let ok = true;
    if (raw.length < shown.length && shown.startsWith(raw)) {
      goalMaskErase();
    } else if (raw.startsWith(shown)) {
      ok = feed(raw.slice(shown.length));
    } else {
      goalMask.d1 = goalMask.d2 = null;
      ok = feed(raw);
    }
    show();
    if (!ok) nope();
    commit();
  });

  // İmleç hep sonda durur; kutudan çıkınca yazılan hedef tamamlanmış sayılır (sonraki rakam yeni hedef başlatır)
  target.addEventListener('focus', () => setTimeout(show, 0));
  target.addEventListener('blur', () => {
    if (goalMask.d1 != null && goalMask.d2 == null) goalMask.d2 = 0;
  });

  $('#goalScope').addEventListener('change', (e) => setScope(e.target.value));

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
    if (e.target.closest('[data-act="transfer"]')) transferTargets();
    if (e.target.closest('[data-act="fill-grades"]')) startGradeGuide();
    const plan = e.target.closest('[data-act="plan-term"]');
    if (plan) setScope(plan.dataset.term);
    const go = e.target.closest('[data-act="goto-term"]');
    if (go) goToTerm(go.dataset.term);
  });

  document.addEventListener('tabchange', (e) => {
    if (e.detail !== 'terms') {
      // Dönemler'den çıkılınca sıralı yönlendirme durur (kırmızı işaretler kalır)
      guide.auto = false;
      guide.current = null;
    }
    if (e.detail === 'goal') {
      if (goalMaskValue() !== (Number(state.goal?.target) > 0 ? Number(state.goal.target) : '')) goalMaskLoad(); // yedekten geri yükleme vb.
      show();
      renderGoal(true);
    }
  });
}

/** Planlanan yarıyılı değiştirir ve seçimi hatırlar. */
function setScope(value) {
  planner.scope = value;
  state.goal = { ...(state.goal || {}), scope: value };
  save();
  renderGoal(true);
}

setupGoal();
