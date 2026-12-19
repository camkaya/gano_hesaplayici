'use strict';

/* ================= Sabitler ================= */

const STORAGE_KEY = 'gano.v1';
const DATA_VERSION = 4;
const UNIT = 'UK'; // Ulusal kredi
const TERM_ECTS = 30; // Her yarıyıl tamamlanması gereken AKTS

const DEFAULT_SCALE = [
  { id: 'AA', letter: 'AA', point: 4.0 },
  { id: 'BA', letter: 'BA', point: 3.5 },
  { id: 'BB', letter: 'BB', point: 3.0 },
  { id: 'CB', letter: 'CB', point: 2.5 },
  { id: 'CC', letter: 'CC', point: 2.0 },
  { id: 'DC', letter: 'DC', point: 1.5 },
  { id: 'DD', letter: 'DD', point: 1.0 },
  { id: 'FF', letter: 'FF', point: 0.0 },
];
// Eski varsayılan listede olup artık varsayılan olmayan notlar (hiçbir derste kullanılmıyorsa kaldırılır)
const RETIRED_GRADES = new Set(['FD']);

/** Dönemler: 1. yarıyıl Güz, 2. yarıyıl Bahar, 3. yarıyıl Güz ... 8. yarıyıl Bahar */
const TERMS = Array.from({ length: 8 }, (_, i) => {
  const n = i + 1;
  const fall = n % 2 === 1;
  return { key: 'y' + n, year: Math.ceil(n / 2), name: n + '. Yarıyıl', season: fall ? 'Güz' : 'Bahar', cls: fall ? 'guz' : 'bahar', short: String(n) };
});
const TERM_BY_KEY = Object.fromEntries(TERMS.map((t) => [t.key, t]));

/** UK'si 1 olan dersler harf notu almaz: yalnızca "Başarılı" girilir ve ortalamaya katılmaz. */
const PASS = 'P';
const PASS_LABEL = 'Başarılı';
const isPassFail = (course) => Number(course.credit) === 1;

const PACKAGES = Array.isArray(window.GANO_PACKAGES) ? window.GANO_PACKAGES : [];

/** AKTS'si girilmemiş paket dersleri için paketteki AKTS (koda, yoksa ada göre). */
function packageEcts(course) {
  const name = String(course.name || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
  let byName = '';
  for (const p of PACKAGES) {
    for (const list of Object.values(p.terms || {})) {
      for (const pc of list) {
        if (course.code && pc.c === course.code) return pc.akts ?? '';
        if (!byName && name && pc.n.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim() === name) byName = pc.akts ?? '';
      }
    }
  }
  return byName;
}

/* ================= Durum ================= */

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function defaultState() {
  return {
    version: DATA_VERSION,
    scale: DEFAULT_SCALE.map((s) => ({ ...s })),
    terms: {},
    goal: { target: '' },
  };
}

function normalizeState(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;

  // Eski sürümlerdeki "ortalamaya katılmaz" notlar (ör. Muaf) kaldırıldı
  const dropped = new Set();
  let scale = Array.isArray(raw.scale)
    ? raw.scale
        .filter((s) => s && typeof s === 'object')
        .filter((s) => (s.counts === false ? (dropped.add(String(s.id)), false) : true))
        .map((s) => ({
          id: String(s.id || uid()),
          letter: String(s.letter ?? '').slice(0, 12),
          point: Number.isFinite(+s.point) ? +s.point : 0,
        }))
    : base.scale;
  if (!scale.length) scale = base.scale;

  const terms = {};
  if (raw.terms && typeof raw.terms === 'object') {
    for (const key of Object.keys(raw.terms)) {
      if (!TERM_BY_KEY[key]) continue; // eski yaz okulu dönemleri dahil bilinmeyenler atlanır
      const courses = Array.isArray(raw.terms[key]?.courses) ? raw.terms[key].courses : [];
      terms[key] = {
        courses: courses
          .filter((c) => c && typeof c === 'object')
          .map((c) => {
            const course = {
              id: String(c.id || uid()),
              name: String(c.name ?? '').slice(0, 120),
              credit: c.credit === '' || c.credit == null ? '' : Number.isFinite(+c.credit) ? +c.credit : '',
              grade: c.grade == null || dropped.has(String(c.grade)) ? '' : String(c.grade),
              akts: c.akts === '' || c.akts == null ? '' : Number.isFinite(+c.akts) && +c.akts >= 0 ? +c.akts : '',
            };
            if (isPassFail(course) && course.grade && course.grade !== PASS) {
              course.grade = course.grade === 'FF' || course.grade === 'FD' ? '' : PASS;
            }
            if (c.code) course.code = String(c.code).slice(0, 20); // paket dersleri (görünmez)
            if (c.elective) course.elective = true;
            if (c.elective && c.taken) course.taken = true; // bu dönem alınan seçmeli
            // Hedef sekmesinden aktarılan hedef not: gerçek not girilene (ya da onaylanana) kadar geçerli
            if (c.target && !course.grade && !isPassFail(course)) course.target = String(c.target);
            // Sürüm 4: AKTS eklendi; daha önce eklenen paket derslerinin AKTS'si paketten doldurulur
            if ((raw.version || 1) < 4 && c.akts == null) course.akts = packageEcts(course);
            return course;
          }),
      };
    }
  }
  const used = new Set(Object.values(terms).flatMap((t) => t.courses.map((c) => c.grade)));
  scale = scale.filter((g) => !RETIRED_GRADES.has(g.id) || used.has(g.id));
  // Sürüm 3: bir önceki sürümde listeden kalkan FF bir kereliğine geri eklenir
  if ((raw.version || 1) < 3 && !scale.some((g) => g.id === 'FF' || g.letter.toUpperCase() === 'FF')) {
    scale.push({ id: 'FF', letter: 'FF', point: 0 });
  }
  if (!scale.length) scale = base.scale;
  const target = Number(raw.goal?.target);
  const goal = { target: target > 0 ? target : '' };
  return { version: DATA_VERSION, scale, terms, goal };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeState(JSON.parse(raw)) : defaultState();
  } catch {
    return defaultState();
  }
}

let state = loadState();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    setMeta({ changedAt: Date.now() });
    requestPersistence();
  } catch {
    toast('Kaydedilemedi: tarayıcı depolama alanı dolu veya kapalı.');
  }
}

/* Yedekleme bilgisi (yedeğin içine girmez) */
const META_KEY = 'gano.meta.v1';
function getMeta() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY)) || {};
  } catch {
    return {};
  }
}
function setMeta(patch) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify({ ...getMeta(), ...patch }));
  } catch { /* yoksay */ }
}

function coursesOf(key) {
  if (!state.terms[key]) state.terms[key] = { courses: [] };
  return state.terms[key].courses;
}

function hasCourses(key) {
  return !!state.terms[key]?.courses?.length;
}

function visibleTerms() {
  return TERMS;
}

/* ================= Hesaplama ================= */

function scaleMap() {
  return new Map(state.scale.map((s) => [s.id, s]));
}

/** Tekrar alınan dersleri eşleştirmek için ders adı: "MATEMATİK I", "matematik  ı" aynı ders sayılır. */
function repeatKey(course) {
  return String(course.name || '').toLocaleLowerCase('tr-TR').replace(/i̇/g, 'i').replace(/\s+/g, ' ').trim();
}

/** Ders ortalamaya katılıyorsa {credit, point} döner, aksi halde null. */
function gradedValue(course, smap) {
  if (isPassFail(course)) return null; // Başarılı/notsuz: ortalamaya katılmaz
  const g = smap.get(course.grade);
  const credit = Number(course.credit);
  if (!g || !(credit > 0)) return null;
  return { credit, point: g.point };
}

function compute() {
  const smap = scaleMap();
  const terms = visibleTerms();

  // Tekrar alınan derslerde en son (notu ortalamaya katılan) denemeyi bul
  const latestByCode = new Map(); // ders adı -> {termKey, courseId}
  for (const t of terms) {
    for (const c of state.terms[t.key]?.courses || []) {
      const code = repeatKey(c);
      if (code && gradedValue(c, smap)) latestByCode.set(code, { termKey: t.key, courseId: c.id });
    }
  }

  const perTerm = {};
  const superseded = new Map(); // courseId -> termKey (dersin tekrar alındığı dönem)
  let gCredits = 0, gPoints = 0, gCourses = 0, termCount = 0;

  for (const t of terms) {
    let credits = 0, points = 0, graded = 0, allCredits = 0;
    let ects = 0, ectsKnown = false, openElectives = 0;
    const courses = state.terms[t.key]?.courses || [];
    const entered = courses.filter((c) => (isPassFail(c) ? c.grade === PASS : smap.has(c.grade))).length;
    for (const c of courses) allCredits += Number(c.credit) > 0 ? Number(c.credit) : 0;
    // Dönem AKTS'si: zorunlu dersler + notu girilmiş ya da "Alıyorum" ile işaretlenmiş seçmeliler
    for (const c of courses) {
      const a = Number(c.akts);
      if (c.akts === '' || !(a >= 0)) continue;
      ectsKnown = true;
      if (c.elective && !c.grade && !c.taken) openElectives++;
      else ects += a;
    }
    for (const c of courses) {
      const v = gradedValue(c, smap);
      if (!v) continue;
      credits += v.credit;
      points += v.credit * v.point;
      graded++;

      const code = repeatKey(c);
      const latest = code ? latestByCode.get(code) : null;
      if (latest && latest.courseId !== c.id) {
        superseded.set(c.id, latest.termKey);
        continue; // GANO'ya katılmaz
      }
      gCredits += v.credit;
      gPoints += v.credit * v.point;
      gCourses++;
    }
    if (graded) termCount++;
    perTerm[t.key] = { credits, points, graded, entered, allCredits, total: courses.length, gpa: credits > 0 ? points / credits : null, ects, ectsKnown, openElectives };
  }

  return {
    perTerm,
    superseded,
    gano: gCredits > 0 ? gPoints / gCredits : null,
    credits: gCredits,
    courses: gCourses,
    termCount,
  };
}

/* ================= Biçimlendirme ================= */

const fmtGpa = (n) => (n == null ? '–' : n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtNum = (n) => (+n || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 });

function parseNum(str) {
  const s = String(str).trim().replace(',', '.');
  if (s === '') return '';
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

function maxPoint() {
  return Math.max(0, ...state.scale.map((s) => s.point)) || 4;
}

function gpaClass(gpa) {
  if (gpa == null) return '';
  const r = gpa / maxPoint();
  return r >= 0.75 ? 'gpa-good' : r >= 0.5 ? 'gpa-mid' : 'gpa-bad';
}

/* ================= DOM yardımcıları ================= */

const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const ch of [].concat(children)) if (ch != null) node.append(ch);
  return node;
}

const TRASH_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function trashButton(label) {
  const b = el('button', { class: 'icon-btn', type: 'button', 'aria-label': label, title: label });
  b.innerHTML = TRASH_SVG;
  return b;
}

let toastTimer;
function toast(message, action) {
  const t = $('#toast');
  t.replaceChildren(el('span', { text: message }));
  if (action) {
    const b = el('button', { type: 'button', text: action.label });
    b.addEventListener('click', () => {
      t.hidden = true;
      action.run();
    });
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), action?.sticky ? 60000 : 5000);
}

/* ================= Dönemler ================= */

const openTerms = new Set();
/** Açılışta notu girilmiş son yarıyılı, hiç not yoksa 1. yarıyılı aç. */
function resetOpenTerms() {
  openTerms.clear();
  const withGrades = TERMS.filter((t) => (state.terms[t.key]?.courses || []).some((c) => c.grade));
  openTerms.add(withGrades.length ? withGrades[withGrades.length - 1].key : 'y1');
}
resetOpenTerms();

function gradeSelect(value, passFail = false) {
  const sel = el('select', { 'data-f': 'grade', 'aria-label': passFail ? 'Durum' : 'Harf notu' });
  sel.append(el('option', { value: '', text: '—' }));
  if (passFail) {
    sel.append(el('option', { value: PASS, text: PASS_LABEL, selected: value === PASS }));
    sel.value = value === PASS ? PASS : '';
    return sel;
  }
  let found = value === '';
  for (const s of state.scale) {
    const opt = el('option', { value: s.id, text: s.letter || '?' });
    if (s.id === value) { opt.selected = true; found = true; }
    sel.append(opt);
  }
  if (!found) sel.value = '';
  return sel;
}

/** Ders hedef modunda mı: notu girilmemiş ve Hedef sekmesinden hedef not aktarılmış */
function hasTarget(c) {
  return !c.grade && !!c.target && !isPassFail(c) && state.scale.some((g) => g.id === c.target);
}

function courseRow(termKey, c) {
  const target = hasTarget(c);
  const gradeSel = gradeSelect(target ? c.target : c.grade, isPassFail(c));
  if (target) gradeSel.title = 'Hedef not: değiştirebilirsiniz; “Hedefleri onayla” ile nota dönüşür.';
  const row = el('div', { class: 'course' + (c.elective ? ' elective' : ''), 'data-id': c.id });
  row.append(
    el('div', { class: 'cell-name' }, [
      el('div', { class: 'name-text', title: c.name, text: c.name || 'Adsız ders' }),
      c.elective
        ? el('label', { class: 'badge badge-pick' + (c.taken || c.grade ? ' on' : ''), title: 'Bu dönem aldığınız seçmeliyi işaretleyin' }, [
            el('span', { text: 'Seçmeli' }),
            el('input', { type: 'checkbox', 'data-f': 'taken', checked: !!(c.taken || c.grade), disabled: !!c.grade, 'aria-label': 'Bu seçmeliyi alıyorum' }),
            el('span', { text: 'Alıyorum' }),
          ])
        : null,
    ]),
    el('div', { class: 'cell cell-credit' }, [
      el('span', { class: 'mini', text: UNIT }),
      el('span', { class: 'num-text', title: 'Ulusal kredi', text: c.credit === '' ? '–' : fmtNum(c.credit) }),
    ]),
    el('div', { class: 'cell cell-akts' }, [
      el('span', { class: 'mini', text: 'AKTS' }),
      el('span', { class: 'num-text', title: 'AKTS', text: c.akts === '' || c.akts == null ? '–' : fmtNum(c.akts) }),
    ]),
    el('label', { class: 'cell cell-grade' + (target ? ' is-target' : '') }, [el('span', { class: 'mini', text: target ? 'Hedef' : 'Not' }), gradeSel]),
    trashButton('Dersi sil'),
    el('div', { class: 'note', hidden: true }),
  );
  return row;
}

/** Aynı adlı dersin (başka dönemdeki) UK ve AKTS'si */
function knownCourse(name, exceptId = null) {
  const key = repeatKey({ name });
  if (!key) return null;
  for (const t of TERMS) {
    for (const c of state.terms[t.key]?.courses || []) {
      if (c.id !== exceptId && repeatKey(c) === key && c.credit !== '') return c;
    }
  }
  return null;
}

/** Ders ekleme penceresi: ad, UK ve AKTS bir kez girilir, sonra değiştirilemez. */
function openCourseDialog(key) {
  const dlg = $('#courseDialog');
  const form = $('form', dlg);
  form.reset();
  $('.course-dlg-term', dlg).textContent = `${TERM_BY_KEY[key].name} (${TERM_BY_KEY[key].season})`;
  $('.course-dlg-error', dlg).hidden = true;
  dlg.dataset.term = key;
  dlg.showModal();
  form.elements.name.focus();
}

function setupCourseDialog() {
  const dlg = $('#courseDialog');
  const form = $('form', dlg);
  const err = $('.course-dlg-error', dlg);
  const fail = (msg, field) => {
    err.textContent = msg;
    err.hidden = false;
    field.focus();
  };
  // Daha önce alınmış bir dersin adı yazılırsa UK ve AKTS'yi doldur (tekrar alırken)
  form.elements.name.addEventListener('change', () => {
    const k = knownCourse(form.elements.name.value);
    if (!k) return;
    if (form.elements.credit.value === '') form.elements.credit.value = String(k.credit).replace('.', ',');
    if (form.elements.akts.value === '' && k.akts !== '' && k.akts != null) form.elements.akts.value = String(k.akts).replace('.', ',');
  });
  $('[value="cancel"]', dlg).addEventListener('click', (e) => {
    e.preventDefault();
    dlg.close();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = form.elements.name.value.trim();
    const credit = parseNum(form.elements.credit.value);
    const akts = parseNum(form.elements.akts.value);
    if (!name) return fail('Ders adını yazın.', form.elements.name);
    if (credit === '' || Number.isNaN(credit)) return fail('UK için geçerli bir sayı girin.', form.elements.credit);
    if (akts === '' || Number.isNaN(akts)) return fail('AKTS için geçerli bir sayı girin.', form.elements.akts);
    const key = dlg.dataset.term;
    coursesOf(key).push({ id: uid(), name: name.slice(0, 120), credit, akts, grade: '' });
    openTerms.add(key);
    save();
    renderTerms();
    dlg.close();
    toast(`“${name}” eklendi.`);
  });
}

function renderTerms() {
  const list = $('#termList');
  const tpl = $('#termTpl');
  list.replaceChildren();
  let lastYear = 0;


  for (const t of visibleTerms()) {
    if (t.year !== lastYear) {
      list.append(el('h3', { class: 'year-label', text: t.year + '. Sınıf' }));
      lastYear = t.year;
    }
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.term = t.key;
    $('.term-name', node).textContent = t.name;
    const season = $('.term-season', node);
    season.textContent = t.season;
    season.classList.add(t.cls);

    const open = openTerms.has(t.key);
    $('.term-head', node).setAttribute('aria-expanded', String(open));
    $('.term-body', node).hidden = !open;

    const courses = coursesOf(t.key);
    const box = $('.courses', node);
    if (courses.length) {
      for (const c of courses) box.append(courseRow(t.key, c));
    } else {
      box.append(el('div', { class: 'empty-courses', text: 'Bu dönem için henüz ders eklenmedi.' }));
    }
    list.append(node);
  }
  refreshStats();
}

function refreshStats() {
  const r = compute();
  updateBackupUi();

  // Özet
  $('#ganoValue').textContent = fmtGpa(r.gano);

  // Dönem başlıkları
  for (const node of document.querySelectorAll('.term')) {
    const key = node.dataset.term;
    const s = r.perTerm[key];
    if (!s) continue;
    const gpaEl = $('.term-gpa', node);
    gpaEl.textContent = s.gpa == null ? '–' : fmtGpa(s.gpa);
    gpaEl.className = 'term-gpa ' + (s.gpa == null ? 'none' : gpaClass(s.gpa));
    gpaEl.title = 'Dönem ortalaması';
    renderTermEcts(node, s);
    const targets = (state.terms[key]?.courses || []).filter(hasTarget).length;
    const confirmBtn = $('.confirm-targets', node);
    confirmBtn.hidden = !targets;
    confirmBtn.textContent = `Hedefleri onayla (${targets})`;
    $('.clear-targets', node).hidden = !targets;
    const ungraded = (state.terms[key]?.courses || []).filter((c) => c.elective && !c.grade && !c.taken).length;
    const pruneBtn = $('.prune-electives', node);
    pruneBtn.hidden = !ungraded;
    pruneBtn.textContent = `Alınmayan seçmelileri kaldır (${ungraded})`;

    for (const row of node.querySelectorAll('.course')) {
      const note = $('.note', row);
      const by = r.superseded.get(row.dataset.id);
      row.classList.toggle('repeated', !!by);
      note.hidden = !by;
      note.textContent = by ? `Bu ders ${TERM_BY_KEY[by].name} döneminde tekrar alındı; GANO’ya son not katılır.` : '';
    }
  }

  // Grafik
  const trend = $('#trend');
  trend.replaceChildren();
  const max = maxPoint();
  const items = visibleTerms();
  if (items.some((t) => r.perTerm[t.key]?.gpa != null)) {
    for (const t of items) {
      const g = r.perTerm[t.key]?.gpa;
      const h = g == null ? 3 : Math.max(3, (g / max) * 52);
      trend.append(
        el('div', { class: 'trend-bar', title: `${t.name} (${t.season}): ${fmtGpa(g)}` }, [
          el('span', { class: 'val', text: g == null ? '' : fmtGpa(g) }),
          el('div', { class: 'bar' + (g == null ? ' empty' : ''), style: `height:${h}px` }),
          el('span', { class: 'lbl', text: t.short }),
        ]),
      );
    }
  }
}

/** Dönem başlığında AKTS durumu ve 30 AKTS kuralı hatırlatması */
function renderTermEcts(node, s) {
  const chip = $('.term-akts', node);
  const note = $('.term-akts-note', node);
  const show = s.ectsKnown;
  chip.hidden = !show;
  note.hidden = true;
  if (!show) return;
  const full = s.ects >= TERM_ECTS;
  chip.textContent = full ? `${fmtNum(s.ects)} AKTS` : `${fmtNum(s.ects)}/${TERM_ECTS} AKTS`;
  chip.className = 'term-akts ' + (full ? 'full' : 'short');
  chip.title = `Her yarıyıl en az ${TERM_ECTS} AKTS ders alınmalıdır.`;
  if (full) return;
  const missing = fmtNum(TERM_ECTS - s.ects);
  note.hidden = false;
  note.textContent = s.openElectives
    ? `Her yarıyıl ${TERM_ECTS} AKTS ders almanız gerekir. Bu dönem ${missing} AKTS daha seçmeli ders almalısınız; aldığınız seçmelileri “Alıyorum” ile işaretleyin.`
    : `Her yarıyıl ${TERM_ECTS} AKTS ders almanız gerekir. Bu dönemde ${missing} AKTS eksik.`;
}

function findCourse(termKey, id) {
  return coursesOf(termKey).find((c) => c.id === id);
}

function setupTermEvents() {
  const list = $('#termList');

  list.addEventListener('click', (e) => {
    const termNode = e.target.closest('.term');
    if (!termNode) return;
    const key = termNode.dataset.term;

    const head = e.target.closest('.term-head');
    if (head) {
      const open = head.getAttribute('aria-expanded') !== 'true';
      head.setAttribute('aria-expanded', String(open));
      $('.term-body', termNode).hidden = !open;
      open ? openTerms.add(key) : openTerms.delete(key);
      return;
    }

    if (e.target.closest('.prune-electives')) {
      const before = coursesOf(key).slice();
      state.terms[key].courses = before.filter((c) => !(c.elective && !c.grade && !c.taken));
      const n = before.length - state.terms[key].courses.length;
      save();
      renderTerms();
      toast(`${n} seçmeli ders kaldırıldı.`, {
        label: 'Geri al',
        run: () => {
          state.terms[key].courses = before;
          save();
          renderTerms();
        },
      });
      return;
    }

    if (e.target.closest('.confirm-targets')) {
      // Hedef notlar gerçek nota dönüşür
      const before = JSON.stringify(state.terms[key].courses);
      let n = 0;
      for (const c of coursesOf(key)) {
        if (!hasTarget(c)) continue;
        c.grade = c.target;
        delete c.target;
        if (c.elective) c.taken = true;
        n++;
      }
      save();
      renderTerms();
      toast(`${n} hedef, not olarak kaydedildi.`, {
        label: 'Geri al',
        run: () => {
          state.terms[key].courses = JSON.parse(before);
          save();
          renderTerms();
        },
      });
      return;
    }

    if (e.target.closest('.clear-targets')) {
      const before = JSON.stringify(state.terms[key].courses);
      for (const c of coursesOf(key)) delete c.target;
      save();
      renderTerms();
      toast(`${TERM_BY_KEY[key].name} hedefleri kaldırıldı.`, {
        label: 'Geri al',
        run: () => {
          state.terms[key].courses = JSON.parse(before);
          save();
          renderTerms();
        },
      });
      return;
    }

    if (e.target.closest('.add-course')) {
      openCourseDialog(key);
      return;
    }

    const del = e.target.closest('.course .icon-btn');
    if (del) {
      const id = del.closest('.course').dataset.id;
      const courses = coursesOf(key);
      const idx = courses.findIndex((c) => c.id === id);
      if (idx < 0) return;
      const [removed] = courses.splice(idx, 1);
      save();
      renderTerms();
      toast(`“${removed.name || 'Ders'}” silindi.`, {
        label: 'Geri al',
        run: () => {
          coursesOf(key).splice(idx, 0, removed);
          save();
          renderTerms();
        },
      });
    }
  });

  const onEdit = (e) => {
    const input = e.target.closest('[data-f]');
    const row = e.target.closest('.course');
    if (!input || !row) return;
    const key = row.closest('.term').dataset.term;
    const c = findCourse(key, row.dataset.id);
    if (!c) return;
    const f = input.dataset.f;

    // Ders adı, UK ve AKTS değiştirilemez; yalnızca not ve "Alıyorum" düzenlenir
    if (f === 'taken') {
      if (e.type !== 'change') return;
      if (input.checked) c.taken = true;
      else delete c.taken;
      input.closest('.badge-pick').classList.toggle('on', input.checked);
    } else if (f === 'grade' && input.closest('.cell-grade').classList.contains('is-target')) {
      // Hedef modunda seçim hedefi değiştirir; boş seçilirse hedef kalkar
      const cell = input.closest('.cell-grade');
      if (input.value) {
        c.target = input.value;
      } else {
        delete c.target;
        cell.classList.remove('is-target');
        cell.querySelector('.mini').textContent = 'Not';
        input.removeAttribute('title');
      }
    } else if (f === 'grade') {
      c.grade = input.value;
      if (c.elective) {
        // Notu girilen seçmeli alınmış sayılır
        if (c.grade) c.taken = true;
        const box = row.querySelector('[data-f="taken"]');
        if (box) {
          box.checked = !!c.taken;
          box.disabled = !!c.grade;
          box.closest('.badge-pick').classList.toggle('on', box.checked);
        }
      }
    }
    save();
    refreshStats();
  };
  list.addEventListener('input', onEdit);
  list.addEventListener('change', onEdit);
}

/* ================= Harf notları ================= */

function renderScale() {
  const list = $('#scaleList');
  list.replaceChildren();
  for (const s of state.scale) {
    list.append(
      el('div', { class: 'scale-row', 'data-id': s.id }, [
        el('input', { type: 'text', 'data-f': 'letter', value: s.letter, 'aria-label': 'Harf', maxlength: '12', spellcheck: 'false' }),
        el('input', { type: 'text', 'data-f': 'point', value: String(s.point).replace('.', ','), inputmode: 'decimal', 'aria-label': 'Katsayı' }),
        trashButton('Harfi sil'),
      ]),
    );
  }
}

function usageCount(gradeId) {
  let n = 0;
  for (const t of Object.values(state.terms)) for (const c of t.courses) if (c.grade === gradeId) n++;
  return n;
}

function setupScaleEvents() {
  const list = $('#scaleList');
  let dirty = false;

  list.addEventListener('input', (e) => {
    const row = e.target.closest('.scale-row');
    const f = e.target.dataset.f;
    if (!row || !f) return;
    const s = state.scale.find((x) => x.id === row.dataset.id);
    if (!s) return;
    if (f === 'letter') s.letter = e.target.value.trim();
    else if (f === 'point') {
      const n = parseNum(e.target.value);
      const bad = n === '' || Number.isNaN(n);
      e.target.setCustomValidity(bad ? 'Geçerli bir sayı girin' : '');
      if (bad) return;
      s.point = n;
    }
    dirty = true;
    save();
    refreshStats();
  });

  list.addEventListener('click', (e) => {
    const del = e.target.closest('.icon-btn');
    if (!del) return;
    const id = del.closest('.scale-row').dataset.id;
    const used = usageCount(id);
    if (used && !confirm(`Bu harf ${used} derste kullanılıyor. Silinirse bu derslerin notu boş kalır. Devam edilsin mi?`)) return;
    state.scale = state.scale.filter((s) => s.id !== id);
    save();
    renderScale();
    renderTerms();
  });

  // Sekme değişince ders listesindeki seçenekleri güncelle
  document.addEventListener('tabchange', () => {
    if (dirty) { dirty = false; renderTerms(); }
  });

  $('#addLetterBtn').addEventListener('click', () => {
    state.scale.push({ id: uid(), letter: '', point: 0 });
    save();
    renderScale();
    renderTerms();
    const inputs = list.querySelectorAll('[data-f="letter"]');
    inputs[inputs.length - 1]?.focus();
  });

}

/* ================= Ayarlar ================= */

function setupSettingsEvents() {
  $('#wipeBtn').addEventListener('click', () => {
    if (!confirm('Bütün dersler, notlar ve ayarlar silinecek; uygulama ilk açıldığı haline dönecek. Emin misiniz?')) return;
    // Hiç kullanılmamış gibi: kayıtlı her şeyi sil ve baştan aç (karşılama mesajı tekrar çıkar)
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(META_KEY);
    location.replace(appUrl());
  });
}

/* ================= Yedekleme ================= */

const DAY = 24 * 60 * 60 * 1000;
const BACKUP_REMIND_DAYS = 7;
const SNOOZE_DAYS = 3;
const LINK_PREFIX = '#yedek=';

function courseCount(st = state) {
  return Object.values(st.terms || {}).reduce((n, t) => n + (t.courses?.length || 0), 0);
}

/** Yedeğe girecek veri: boş dönemler ve ders kimlikleri olmadan (bağlantı kısa kalsın). */
function backupPayload() {
  const terms = {};
  for (const [key, t] of Object.entries(state.terms)) {
    if (t.courses.length) terms[key] = { courses: t.courses.map(({ id, ...c }) => c) };
  }
  return { app: 'gano-hesaplayici', v: DATA_VERSION, at: new Date().toISOString(), scale: state.scale, terms, goal: state.goal };
}

const b64url = {
  enc(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  },
};

async function pipeBytes(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}

async function encodeBackup(obj) {
  const json = new TextEncoder().encode(JSON.stringify(obj));
  if ('CompressionStream' in window) {
    try {
      return 'z' + b64url.enc(await pipeBytes(json, new CompressionStream('deflate-raw')));
    } catch { /* sıkıştırmasız devam */ }
  }
  return 'j' + b64url.enc(json);
}

async function decodeBackup(str) {
  const kind = str[0];
  const bytes = b64url.dec(str.slice(1));
  const raw = kind === 'z' ? await pipeBytes(bytes, new DecompressionStream('deflate-raw')) : bytes;
  return JSON.parse(new TextDecoder().decode(raw));
}

function appUrl() {
  return location.origin + location.pathname;
}

function markBackedUp() {
  setMeta({ backupAt: Date.now(), snoozeUntil: 0 });
  updateBackupUi();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Pano erişimi yoksa kullanıcının elle kopyalaması için göster
    return window.prompt('Bağlantıyı kopyalayıp güvenli bir yere kaydedin:', text) !== null;
  }
}

async function shareBackupLink() {
  if (!courseCount()) return toast('Yedeklenecek ders yok.');
  const url = appUrl() + LINK_PREFIX + (await encodeBackup(backupPayload()));
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({
        title: 'GANO yedeğim',
        text: `GANO Hesaplayıcı yedeğim (${new Date().toLocaleDateString('tr-TR')}). Bağlantıyı açınca notlarım geri yüklenir.`,
        url,
      });
      markBackedUp();
      toast('Yedek bağlantısı paylaşıldı.');
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return; // kullanıcı vazgeçti
    }
  }
  if (await copyText(url)) {
    markBackedUp();
    toast('Yedek bağlantısı kopyalandı. Notlar uygulamasına veya e-postanıza yapıştırın.');
  }
}

async function saveBackupFile() {
  if (!courseCount()) return toast('Yedeklenecek ders yok.');
  const name = `gano-yedek-${new Date().toISOString().slice(0, 10)}.json`;
  const data = JSON.stringify(backupPayload(), null, 2);
  const file = new File([data], name, { type: 'application/json' });

  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ files: [file], title: 'GANO yedeğim' });
      markBackedUp();
      toast('Yedek dosyası paylaşıldı.');
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const a = el('a', { href: URL.createObjectURL(file), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  markBackedUp();
  toast('Yedek dosyası indirildi. Drive, iCloud veya e-postanıza da kaydedin.');
}

function restoreFrom(parsed, source) {
  if (!parsed || typeof parsed !== 'object' || !parsed.terms) throw new Error('format');
  const incoming = normalizeState(parsed);
  const n = courseCount(incoming);
  const when = parsed.at || parsed.exportedAt;
  const dateText = when ? ` (${new Date(when).toLocaleDateString('tr-TR')} tarihli)` : '';
  const msg = courseCount()
    ? `${source}${dateText} ${n} ders bulundu. Bu cihazdaki mevcut verilerin yerine yüklensin mi?`
    : `${source}${dateText} ${n} ders bulundu. Yüklensin mi?`;
  if (!confirm(msg)) return false;
  state = incoming;
  save();
  markBackedUp(); // geri yüklenen veri zaten bir yedekte duruyor
  setMeta({ welcomed: true });
  resetOpenTerms();
  renderAll();
  toast('Yedek geri yüklendi.');
  return true;
}

async function importFromHash() {
  if (!location.hash.startsWith(LINK_PREFIX)) return;
  const code = location.hash.slice(LINK_PREFIX.length);
  // Bağlantıyı adres çubuğundan temizle (yenilemede tekrar sormasın)
  history.replaceState(null, '', appUrl());
  try {
    restoreFrom(await decodeBackup(code), 'Yedek bağlantısında');
  } catch {
    toast('Yedek bağlantısı okunamadı. Bağlantının tamamını kopyaladığınızdan emin olun.');
  }
}

let persistAsked = false;
async function requestPersistence() {
  if (persistAsked || !navigator.storage?.persist || !courseCount()) return;
  persistAsked = true;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* desteklenmiyor */ }
  updateBackupUi();
}

const isIos = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

async function updateBackupUi() {
  const meta = getMeta();
  const n = courseCount();
  const now = Date.now();

  // Durum metni
  const status = $('#backupStatus');
  if (!n) status.textContent = 'Henüz ders eklenmedi.';
  else if (!meta.backupAt) status.textContent = '⚠️ Henüz hiç yedek almadınız.';
  else {
    const days = Math.floor((now - meta.backupAt) / DAY);
    const ago = days === 0 ? 'bugün' : days === 1 ? 'dün' : `${days} gün önce`;
    const dirty = (meta.changedAt || 0) > meta.backupAt;
    status.textContent = `Son yedek: ${ago}` + (dirty ? ' · sonrasında değişiklik yapıldı' : ' · güncel ✓');
  }

  // Hatırlatma bandı
  const dirty = n > 0 && (meta.changedAt || 0) > (meta.backupAt || 0);
  const due = meta.backupAt ? now - meta.backupAt > BACKUP_REMIND_DAYS * DAY : n >= 3;
  const snoozed = (meta.snoozeUntil || 0) > now;
  const banner = $('#backupBanner');
  banner.hidden = !(dirty && due && !snoozed);
  if (!banner.hidden) {
    $('#bannerText').textContent = meta.backupAt
      ? `Son yedeğinizin üzerinden ${Math.floor((now - meta.backupAt) / DAY)} gün geçti ve yeni değişiklikler var.`
      : 'Notlarınız yalnızca bu tarayıcıda duruyor. Tarayıcı verileri silinirse kaybolur.';
  }

  // Kalıcı depolama / iOS ipucu
  const info = [];
  if (isIos && !isStandalone()) {
    info.push('iPhone/iPad: Safari, ana ekrana eklenmemiş sitelerin verilerini bir süre kullanılmazsa silebilir. Paylaş → “Ana Ekrana Ekle” ile uygulamayı yükleyin.');
  }
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) {
      info.push('Bu tarayıcı verilerinizi kalıcı olarak saklıyor; yer açmak için otomatik silmez. Yine de “tarayıcı verilerini temizle” işlemine karşı yedek alın.');
    }
  } catch { /* yoksay */ }
  $('#persistInfo').textContent = info.join(' ');
  $('#persistInfo').hidden = !info.length;
}

function setupBackup() {
  $('#linkBtn').addEventListener('click', shareBackupLink);
  $('#exportBtn').addEventListener('click', saveBackupFile);
  $('#bannerBackup').addEventListener('click', shareBackupLink);
  $('#bannerLater').addEventListener('click', () => {
    setMeta({ snoozeUntil: Date.now() + SNOOZE_DAYS * DAY });
    updateBackupUi();
  });

  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      restoreFrom(JSON.parse(await file.text()), 'Yedek dosyasında');
    } catch {
      toast('Dosya okunamadı. Geçerli bir GANO yedeği seçin.');
    }
  });

  window.addEventListener('hashchange', importFromHash);
}

/* ================= Müfredat paketleri ================= */

function packageLabel(p) {
  return `${p.program} · ${p.university}`;
}

function packageCourseCount(p) {
  return Object.values(p.terms).reduce((n, list) => n + list.length, 0);
}

function renderPackages() {
  for (const sel of document.querySelectorAll('.pkg-select')) {
    const current = sel.value;
    sel.replaceChildren(...PACKAGES.map((p) => el('option', { value: p.id, text: packageLabel(p) })));
    if (current) sel.value = current;
  }
  for (const info of document.querySelectorAll('.pkg-info')) {
    const sel = info.closest('.pkg-card').querySelector('.pkg-select');
    const p = PACKAGES.find((x) => x.id === sel.value);
    info.replaceChildren();
    if (!p) continue;
    info.append(`${p.faculty} · ${packageCourseCount(p)} ders · `);
    if (p.source) info.append(el('a', { href: p.source, target: '_blank', rel: 'noopener', text: 'Kaynak: ders kataloğu' }));
  }
}

function askPackageMode() {
  const dlg = $('#pkgDialog');
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
  });
}

async function applyPackage(id) {
  const p = PACKAGES.find((x) => x.id === id);
  if (!p) return;
  let mode = 'replace';
  if (courseCount()) {
    mode = await askPackageMode();
    if (mode !== 'replace' && mode !== 'merge') return;
  }
  let added = 0;
  if (mode === 'replace') state.terms = {};
  for (const t of TERMS) {
    const list = p.terms[t.key] || [];
    const existing = new Set(coursesOf(t.key).map(repeatKey));
    for (const pc of list) {
      const course = { id: uid(), name: pc.n, credit: pc.uk, akts: pc.akts ?? '', grade: '' };
      if (pc.c) course.code = pc.c;
      if (pc.s) course.elective = true;
      if (mode === 'merge' && existing.has(repeatKey(course))) continue;
      coursesOf(t.key).push(course);
      added++;
    }
  }
  save();
  openTerms.clear();
  openTerms.add('y1');
  renderTerms();
  document.querySelector('.tab[data-tab="terms"]').click();
  toast(added ? `${added} ders eklendi. Notlarınızı girdikçe ortalamanız hesaplanır.` : 'Bu paketteki bütün dersler zaten ekli.');
}

function setupPackages() {
  document.addEventListener('change', (e) => {
    if (e.target.matches('.pkg-select')) {
      for (const sel of document.querySelectorAll('.pkg-select')) sel.value = e.target.value;
      renderPackages();
    }
  });
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.pkg-apply');
    if (btn) applyPackage(btn.closest('.pkg-card').querySelector('.pkg-select').value);
  });
  if (!PACKAGES.length) for (const c of document.querySelectorAll('.card.pkg-card')) c.hidden = true;
}

/* ================= İlk açılış ================= */

function maybeWelcome(openedWithBackup) {
  if (getMeta().welcomed || courseCount() || openedWithBackup) return;
  const dlg = $('#welcomeDialog');
  const hasPkg = PACKAGES.length > 0;
  $('.welcome-pkg', dlg).hidden = !hasPkg;
  $('#welcomeAdd').hidden = !hasPkg;
  $('#welcomeSkip').textContent = hasPkg ? 'Hayır, dersleri kendim ekleyeceğim' : 'Başla';
  dlg.addEventListener('close', () => {
    setMeta({ welcomed: true });
    if (dlg.returnValue === 'add') applyPackage($('.pkg-select', dlg).value);
  }, { once: true });
  dlg.showModal();
}

/* ================= Sekmeler ================= */

/** Dönemler sekmesine geçip yarıyılı açar ve ona kaydırır. */
function goToTerm(key) {
  openTerms.add(key);
  document.querySelector('.tab[data-tab="terms"]').click();
  renderTerms();
  document.querySelector(`.term[data-term="${key}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setupTabs() {
  const tabs = document.querySelectorAll('.tab');
  tabs.forEach((tab) =>
    tab.addEventListener('click', () => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', String(on));
        $('#tab-' + t.dataset.tab).hidden = !on;
      });
      document.dispatchEvent(new CustomEvent('tabchange', { detail: tab.dataset.tab }));
    }),
  );
}

/* ================= Başka sekmede değişiklik ================= */

window.addEventListener('storage', (e) => {
  if (e.key !== STORAGE_KEY) return;
  state = loadState();
  renderAll();
  if (!$('#tab-goal').hidden) renderGoal(true);
});

/* ================= PWA ================= */

function setupPwa() {
  let deferred;
  const btn = $('#installBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
  });
  btn.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    btn.hidden = true;
  });
  window.addEventListener('appinstalled', () => (btn.hidden = true));

  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;

  // Yalnızca kullanıcı "Güncelle"ye bastığında yenile (ilk kurulumdaki devralma sayfayı yenilemesin)
  let updateRequested = false;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested || refreshing) return;
    refreshing = true;
    location.reload();
  });

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      const offerUpdate = (worker) =>
        toast('Yeni sürüm hazır.', { label: 'Güncelle', sticky: true, run: () => { updateRequested = true; worker.postMessage('skipWaiting'); } });

      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
        });
      });
    } catch (err) {
      console.warn('Service worker kaydedilemedi', err);
    }
  });
}

/* ================= Başlat ================= */

function renderAll() {
  renderPackages();
  renderScale();
  renderTerms();
}

setupTabs();
setupTermEvents();
setupCourseDialog();
setupScaleEvents();
setupSettingsEvents();
setupBackup();
setupPackages();
setupPwa();
renderAll();
const openedWithBackup = location.hash.startsWith(LINK_PREFIX);
importFromHash();
maybeWelcome(openedWithBackup);
