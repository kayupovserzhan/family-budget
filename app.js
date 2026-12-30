(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const DEFAULT_CATS = ['Продукты', 'Дом и ЖКХ', 'Транспорт', 'Кафе', 'Одежда', 'Отдых', 'Здоровье', 'Другое'];

  // ---------- вспомогательные ----------
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const amountText = minor => {
    const frac = Math.abs(minor) % 100 !== 0;
    return (Math.abs(minor) / 100).toLocaleString('ru-RU', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 });
  };
  const money = minor => amountText(minor) + ' ₸';
  function parseMoney(str) {
    const s = String(str).replace(/\s/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
    return Math.round(parseFloat(s) * 100);
  }
  function showMsg(el, text) { el.textContent = text; el.hidden = !text; }
  let toastTimer;
  function toast(text, ms = 1800) {
    const t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
  // Понятное сообщение об ошибке базы; подробности остаются в консоли браузера
  function dbMessage(err, fallback) {
    console.error(err);
    const code = (err && err.code) || '', msg = (err && err.message) || '';
    if (code === 'PGRST205' || code === '42P01') return 'В базе нет нужных таблиц. Выполните supabase/schema.sql в SQL Editor.';
    if (code === '42501' || /row-level security/i.test(msg)) return 'База отклонила запись из-за правил доступа. Проверьте, что schema.sql выполнен целиком.';
    if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'Нет связи с Supabase. Проверьте интернет и адрес проекта в config.js.';
    return `${fallback} Код ошибки: ${code || msg || 'неизвестен'}.`;
  }
  function setView(v) { document.querySelectorAll('[data-v]').forEach(el => { el.hidden = el.dataset.v !== v; }); }

  // ---------- подключение ----------
  const cfg = window.APP_CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) { setView('setup'); return; }
  if (!window.supabase) {
    $('setupText').textContent = 'Не удалось загрузить библиотеку Supabase. Проверьте интернет и обновите страницу.';
    setView('setup'); return;
  }
  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  // ---------- состояние ----------
  const now = new Date();
  const state = {
    user: null, cats: [], budget: 0, ops: [],
    year: now.getFullYear(), month: now.getMonth(),
    filter: 'all', kind: 'expense', catId: null, editId: null,
    valueMode: null, day: null, hideIncome: false,
  };
  // настройка хранится на устройстве; в приватном режиме хранилище может быть недоступно
  try { state.hideIncome = localStorage.getItem('hideIncome') === '1'; } catch {}
  const incomeText = minor => state.hideIncome ? '•••••• ₸' : money(minor);
  const opAmount = o => o.kind === 'income' ? incomeText(o.amount_minor) : money(o.amount_minor);
  const catName = id => (state.cats.find(c => c.id === id) || {}).name || 'Без категории';
  const isCurrentMonth = () => state.year === now.getFullYear() && state.month === now.getMonth();

  // ---------- вход ----------
  let authMode = 'in';
  function setAuthMode(m) {
    authMode = m;
    $('authTitle').textContent = m === 'in' ? 'Войдите в свой бюджет' : 'Создайте аккаунт';
    $('authSubmit').textContent = m === 'in' ? 'Войти' : 'Создать аккаунт';
    $('authSwitch').textContent = m === 'in' ? 'Создать аккаунт' : 'У меня уже есть аккаунт';
    $('password').autocomplete = m === 'in' ? 'current-password' : 'new-password';
    showMsg($('authMsg'), '');
  }
  $('authSwitch').onclick = () => setAuthMode(authMode === 'in' ? 'up' : 'in');

  function authError(err) {
    const m = (err.message || '').toLowerCase();
    if (m.includes('invalid login')) return 'Неверная почта или пароль.';
    if (m.includes('already registered')) return 'Эта почта уже зарегистрирована. Нажмите «У меня уже есть аккаунт».';
    if (m.includes('password should')) return 'Пароль должен быть не короче 6 символов.';
    if (m.includes('rate limit') || m.includes('too many')) return 'Слишком много попыток. Подождите минуту.';
    if (m.includes('email not confirmed')) return 'Почта не подтверждена. Откройте ссылку из письма.';
    if (m.includes('valid email') || m.includes('invalid email')) return 'Проверьте адрес почты.';
    return 'Не получилось. Попробуйте ещё раз.';
  }
  $('authForm').addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('email').value.trim(), password = $('password').value;
    const msg = $('authMsg'); msg.classList.add('err');
    if (!email || !password) { showMsg(msg, 'Введите почту и пароль.'); return; }
    const btn = $('authSubmit'); btn.disabled = true; showMsg(msg, '');
    try {
      if (authMode === 'in') {
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) showMsg(msg, authError(error));
      } else {
        const { data, error } = await db.auth.signUp({ email, password });
        if (error) showMsg(msg, authError(error));
        else if (!data.session) {
          setAuthMode('in');
          msg.classList.remove('err');
          showMsg(msg, `Мы отправили письмо на ${email}. Откройте ссылку в письме, затем войдите.`);
        }
      }
    } finally { btn.disabled = false; }
  });
  $('logout').onclick = () => db.auth.signOut();

  let loadedFor = null;
  async function onSession(session) {
    if (!session) {
      loadedFor = null; state.user = null; state.cats = []; state.ops = []; state.budget = 0;
      setView('auth'); return;
    }
    if (loadedFor === session.user.id) return;
    loadedFor = session.user.id; state.user = session.user;
    setView('main'); go('home');
    try { await loadBase(); await loadMonth(); }
    catch (err) { toast(dbMessage(err, 'Не удалось загрузить данные.'), 6000); }
  }
  db.auth.onAuthStateChange((_event, session) => { setTimeout(() => onSession(session), 0); });

  // ---------- данные ----------
  async function loadBase() {
    let [c, p] = await Promise.all([
      db.from('categories').select('id,name,monthly_limit_minor,sort_order').order('sort_order'),
      db.from('profiles').select('monthly_budget_minor').maybeSingle(),
    ]);
    if (c.error) throw c.error;
    if (p.error) throw p.error;
    if (!p.data) {
      const ins = await db.from('profiles').insert({ user_id: state.user.id }).select('monthly_budget_minor').single();
      if (ins.error) throw ins.error;
      p = ins;
    }
    if (!c.data.length) {
      const ins = await db.from('categories')
        .insert(DEFAULT_CATS.map((name, i) => ({ name, sort_order: i + 1 })))
        .select('id,name,monthly_limit_minor,sort_order').order('sort_order');
      if (ins.error) throw ins.error;
      c = ins;
    }
    state.cats = c.data;
    state.budget = Number(p.data.monthly_budget_minor);
    if (!state.catId || !state.cats.some(x => x.id === state.catId)) state.catId = state.cats[0] && state.cats[0].id;
  }
  async function loadMonth() {
    const from = ymd(new Date(state.year, state.month, 1));
    const to = ymd(new Date(state.year, state.month + 1, 1));
    const { data, error } = await db.from('transactions')
      .select('id,category_id,kind,amount_minor,occurred_on,note')
      .gte('occurred_on', from).lt('occurred_on', to)
      .order('occurred_on', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error;
    state.ops = data.map(o => ({ ...o, amount_minor: Number(o.amount_minor) }));
    renderAll();
  }

  // ---------- отрисовка ----------
  function sums() {
    let spent = 0, income = 0;
    const byDay = {}, byCat = {};
    for (const o of state.ops) {
      if (o.kind === 'expense') {
        spent += o.amount_minor;
        const day = Number(o.occurred_on.slice(8, 10));
        byDay[day] = (byDay[day] || 0) + o.amount_minor;
        byCat[o.category_id || ''] = (byCat[o.category_id || ''] || 0) + o.amount_minor;
      } else income += o.amount_minor;
    }
    return { spent, income, byDay, byCat };
  }

  function renderAll() {
    $('monthTitle').innerHTML = `${MONTHS[state.month]}<span>${state.year}</span>`;
    const s = sums();
    renderHome(s); renderCalendar(s); renderList(); renderStats(s);
  }

  const emptyText = 'В этом месяце пока нет операций. Нажмите «+», чтобы добавить первую.';
  const emptyRow = text => `<p class="empty">${text}</p>`;
  const daysInMonth = () => new Date(state.year, state.month + 1, 0).getDate();
  function dayWord(iso) {
    const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - d) / 864e5);
    return diff === 0 ? 'сегодня' : diff === 1 ? 'вчера' : `${d.getDate()} ${MON[d.getMonth()]}`;
  }
  function dayLabel(iso) {
    const word = dayWord(iso), short = `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`;
    return word === 'сегодня' || word === 'вчера' ? `${word[0].toUpperCase()}${word.slice(1)}, ${short}` : short;
  }

  function opRow(o, withDate) {
    const title = o.note || (o.kind === 'income' ? 'Доход' : catName(o.category_id));
    const sub = [o.note ? (o.kind === 'income' ? 'Доход' : catName(o.category_id)) : '', withDate ? dayWord(o.occurred_on) : ''].filter(Boolean).join(', ');
    const inc = o.kind === 'income';
    return `<button class="op" data-id="${esc(o.id)}" aria-label="Изменить: ${esc(title)}, ${inc && state.hideIncome ? 'сумма скрыта' : esc(money(o.amount_minor))}">
      <span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <span class="a ${inc ? 'in' : ''}">${inc ? '+' : '−'}${esc(opAmount(o))}</span></button>`;
  }

  function categoryRows(s) {
    return Object.entries(s.byCat).map(([id, spent]) => {
      const c = state.cats.find(x => x.id === id);
      return { id, name: c ? c.name : 'Без категории', spent, limit: c ? Number(c.monthly_limit_minor) : 0, editable: !!c };
    }).sort((a, b) => b.spent - a.spent);
  }

  function renderHome(s) {
    const cur = isCurrentMonth();
    const left = state.budget - s.spent;
    const bar = $('budgetBar');
    bar.hidden = !state.budget;
    $('leftSum').classList.toggle('neg', !!state.budget && left < 0);
    $('budgetBtn').textContent = state.budget ? `из ${money(state.budget)}` : 'Задать бюджет';
    $('budgetBtn').setAttribute('aria-label', state.budget ? `Изменить бюджет месяца: ${money(state.budget)}` : 'Задать бюджет месяца');
    $('leftHint').textContent = '';
    if (!state.budget) {
      $('leftLabel').textContent = 'Потрачено за месяц';
      $('leftSum').textContent = money(s.spent);
      $('spentSum').textContent = 'Бюджет не задан';
    } else {
      $('leftLabel').textContent = left >= 0 ? 'Остаток' : 'Бюджет превышен на';
      $('leftSum').textContent = money(left);
      $('spentSum').textContent = `Потрачено ${money(s.spent)}`;
      const fill = bar.firstElementChild;
      fill.style.width = Math.min(100, s.spent / state.budget * 100) + '%';
      fill.className = left < 0 ? 'over' : '';
      const daysAfterToday = daysInMonth() - now.getDate();
      if (cur && left > 0 && daysAfterToday > 0) {
        $('leftHint').textContent = `Можно тратить ${money(Math.floor(left / daysAfterToday / 100) * 100)} в день`;
      }
    }
    const top = categoryRows(s).slice(0, 3);
    $('homeCatsTitle').hidden = !top.length;
    $('homeCats').innerHTML = top.map(r => `<div class="op"><span>${esc(r.name)}</span><span class="a">${esc(money(r.spent))}</span></div>`).join('');
    $('recent').innerHTML = state.ops.length
      ? state.ops.slice(0, 4).map(o => opRow(o, true)).join('') + '<button class="link" data-go="list">Все операции</button>'
      : emptyRow(emptyText);
  }

  // выбранный в календаре день: заданный пользователем, иначе сегодня или последний день с операциями
  function selectedDay() {
    if (state.day) return Math.min(state.day, daysInMonth());
    if (isCurrentMonth()) return now.getDate();
    return state.ops.length ? +state.ops[0].occurred_on.slice(8, 10) : 1;
  }
  const isoDay = d => ymd(new Date(state.year, state.month, d));

  function renderCalendar(s) {
    const dim = daysInMonth(), sel = selectedDay(), todayIso = ymd(now);
    const offset = (new Date(state.year, state.month, 1).getDay() + 6) % 7; // неделя с понедельника
    const max = Math.max(1, ...Object.values(s.byDay));
    let h = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(d => `<span class="wd">${d}</span>`).join('') + '<span></span>'.repeat(offset);
    for (let d = 1; d <= dim; d++) {
      const spent = s.byDay[d] || 0, iso = isoDay(d);
      const level = spent ? Math.max(1, Math.ceil(spent / max * 4)) : 0;
      const cls = [level ? 'l' + level : (iso > todayIso ? 'future' : ''), iso === todayIso ? 'today' : ''].filter(Boolean).join(' ');
      h += `<button class="${cls}" data-day="${d}" aria-pressed="${d === sel}" aria-label="${d} ${MON[state.month]}, ${spent ? 'потрачено ' + money(spent) : 'трат нет'}">${d}</button>`;
    }
    $('cal').innerHTML = h;

    const ops = state.ops.filter(o => +o.occurred_on.slice(8, 10) === sel);
    const sum = s.byDay[sel] || 0;
    $('dayTitle').innerHTML = `${esc(dayLabel(isoDay(sel)))}${sum ? `<span>−${esc(money(sum))}</span>` : ''}`;
    $('dayOps').innerHTML = (ops.length ? ops.map(o => opRow(o, false)).join('') : emptyRow('В этот день операций нет.'))
      + '<button class="link" data-add-day>Добавить за этот день</button>';
  }

  function renderList() {
    const f = state.filter;
    const list = state.ops.filter(o => f === 'all' || (f === 'in' ? o.kind === 'income' : o.kind === 'expense'));
    if (!list.length) {
      $('all').innerHTML = `<h2></h2><div class="box">${emptyRow(state.ops.length ? 'Здесь ничего нет.' : emptyText)}</div>`;
      return;
    }
    const groups = new Map();
    list.forEach(o => { if (!groups.has(o.occurred_on)) groups.set(o.occurred_on, []); groups.get(o.occurred_on).push(o); });
    $('all').innerHTML = [...groups].map(([d, ops]) => {
      const sum = ops.filter(o => o.kind === 'expense').reduce((a, o) => a + o.amount_minor, 0);
      return `<h2>${esc(dayLabel(d))}${sum ? `<span>−${esc(money(sum))}</span>` : ''}</h2><div class="box">${ops.map(o => opRow(o, false)).join('')}</div>`;
    }).join('');
  }

  function renderStats(s) {
    $('split').innerHTML = (s.income || s.spent)
      ? `<div class="op"><span>Доходы</span><span class="a in">${esc(incomeText(s.income))}</span></div>
         <div class="op"><span>Расходы</span><span class="a">${esc(money(s.spent))}</span></div>`
      : emptyRow(emptyText);
    const rows = categoryRows(s);
    const maxSpent = Math.max(1, ...rows.map(r => r.spent));
    $('cats').innerHTML = rows.map(r => {
      const pct = r.limit ? Math.min(100, r.spent / r.limit * 100) : r.spent / maxSpent * 100;
      const over = r.limit && r.spent > r.limit, near = r.limit && !over && r.spent > r.limit * .8;
      const note = r.limit
        ? `<span class="note">из ${esc(money(r.limit))}${over ? '<span class="over">лимит превышен</span>' : near ? '<span class="near">почти лимит</span>' : ''}</span>`
        : (r.editable ? '<span class="note set">Задать лимит</span>' : '');
      const body = `<span class="line"><span>${esc(r.name)}</span><span>${esc(money(r.spent))}</span></span>
        <span class="bar" style="display:block"><i class="${over ? 'over' : ''}" style="width:${pct}%"></i></span>${note}`;
      return r.editable ? `<button class="cat" data-cat="${esc(r.id)}">${body}</button>` : `<div class="cat">${body}</div>`;
    }).join('') || emptyRow('Расходов пока нет.');
    $('acct').textContent = state.user ? `Вы вошли как ${state.user.email}` : '';
  }

  // ---------- скрытие доходов ----------
  const eye = $('hideIncome');
  const showEyeState = () => {
    eye.setAttribute('aria-pressed', state.hideIncome);
    eye.setAttribute('aria-label', state.hideIncome ? 'Показать доходы' : 'Скрыть доходы');
  };
  showEyeState();
  eye.onclick = () => {
    state.hideIncome = !state.hideIncome;
    try { localStorage.setItem('hideIncome', state.hideIncome ? '1' : '0'); } catch {}
    showEyeState(); renderAll();
    toast(state.hideIncome ? 'Доходы скрыты' : 'Доходы показаны');
  };

  // ---------- навигация ----------
  function go(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
    document.querySelectorAll('nav .tab').forEach(b => {
      if (b.dataset.go === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('scroll').scrollTop = 0;
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });

  async function shiftMonth(delta) {
    const d = new Date(state.year, state.month + delta, 1);
    state.year = d.getFullYear(); state.month = d.getMonth(); state.day = null;
    try { await loadMonth(); } catch (err) { toast(dbMessage(err, 'Не удалось загрузить месяц.'), 6000); }
  }
  $('prevMonth').onclick = () => shiftMonth(-1);
  $('nextMonth').onclick = () => shiftMonth(1);

  $('filters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('#filters button').forEach(x => x.setAttribute('aria-pressed', x === b));
    state.filter = b.dataset.f; renderList();
  });

  // нажатия внутри экранов: операция открывает правку, день в календаре выбирается
  $('scroll').addEventListener('click', e => {
    const row = e.target.closest('button.op[data-id]');
    if (row) { const o = state.ops.find(x => x.id === row.dataset.id); if (o) openAdd(o); return; }
    const day = e.target.closest('[data-day]');
    if (day) { state.day = +day.dataset.day; renderCalendar(sums()); $('cal').querySelector(`[data-day="${state.day}"]`).focus(); return; }
    if (e.target.closest('[data-add-day]')) openAdd(null, isoDay(selectedDay()));
  });
  $('delBtn').onclick = async () => {
    const o = state.ops.find(x => x.id === state.editId); if (!o) return;
    if (!confirm(`Удалить «${o.note || (o.kind === 'income' ? 'Доход' : catName(o.category_id))}», ${opAmount(o)}?`)) return;
    const { error } = await db.from('transactions').delete().eq('id', o.id);
    if (error) { showMsg($('addErr'), dbMessage(error, 'Не удалось удалить.')); return; }
    closeAdd(); toast('Удалено'); loadMonth();
  };

  // ---------- добавление ----------
  const overlay = $('overlay');
  function renderPicker() {
    $('catPick').innerHTML = state.cats.map(c => `<button type="button" aria-pressed="${c.id === state.catId}" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('')
      + '<button type="button" class="new-cat" data-new>+ Своя</button>';
  }
  function closeNewCat() { $('newCat').hidden = true; $('newCatName').value = ''; showMsg($('newCatErr'), ''); }
  async function createCategory() {
    const name = $('newCatName').value.trim().replace(/\s+/g, ' ');
    const err = $('newCatErr'), btn = $('newCatSave');
    if (btn.disabled) return;
    if (!name) { showMsg(err, 'Введите название категории.'); return; }
    // такая уже есть — просто выбираем её
    let cat = state.cats.find(c => c.name.toLocaleLowerCase('ru') === name.toLocaleLowerCase('ru'));
    if (!cat) {
      btn.disabled = true; showMsg(err, '');
      const sort_order = Math.max(0, ...state.cats.map(c => c.sort_order)) + 1;
      const { data, error } = await db.from('categories').insert({ name, sort_order })
        .select('id,name,monthly_limit_minor,sort_order').single();
      btn.disabled = false;
      if (error) { showMsg(err, dbMessage(error, 'Не удалось создать категорию.')); return; }
      cat = data; state.cats.push(cat);
    }
    state.catId = cat.id; closeNewCat(); renderPicker();
  }
  $('newCatSave').onclick = createCategory;
  $('newCatName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); createCategory(); } });
  function setKind(k) {
    state.kind = k;
    document.querySelectorAll('#kind button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k));
    $('catBlock').hidden = k === 'income';
  }
  $('kind').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setKind(b.dataset.k); });
  $('catPick').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-new')) { $('newCat').hidden = false; $('newCatName').focus(); return; }
    state.catId = b.dataset.id; closeNewCat(); renderPicker();
  });
  // op задан — правка существующей операции, иначе новая
  function openAdd(op, date) {
    state.editId = op ? op.id : null;
    $('sheetTitle').textContent = op ? 'Изменить операцию' : 'Новая операция';
    $('save').textContent = op ? 'Сохранить' : 'Добавить';
    $('delBtn').hidden = !op;
    $('amount').value = op ? String(op.amount_minor / 100).replace('.', ',') : '';
    $('note').value = op ? (op.note || '') : '';
    $('date').value = op ? op.occurred_on : (date || ymd(now));
    if (op && op.category_id) state.catId = op.category_id;
    closeNewCat(); showMsg($('addErr'), ''); setKind(op ? op.kind : 'expense'); renderPicker();
    overlay.classList.add('open');
    const sheet = overlay.querySelector('.sheet'); sheet.scrollTop = 0; sheet.focus({ preventScroll: true });
  }
  const closeAdd = () => { overlay.classList.remove('open'); $('addBtn').focus(); };
  $('addBtn').onclick = () => openAdd();
  $('close').onclick = closeAdd;
  overlay.addEventListener('click', e => { if (e.target === overlay) closeAdd(); });

  $('save').onclick = async () => {
    const amount = parseMoney($('amount').value);
    const date = $('date').value;
    if (!(amount > 0)) { showMsg($('addErr'), 'Введите сумму, например 450 или 99,90.'); return; }
    if (!date) { showMsg($('addErr'), 'Выберите дату.'); return; }
    const btn = $('save'); btn.disabled = true; showMsg($('addErr'), '');
    const row = {
      kind: state.kind, amount_minor: amount, occurred_on: date,
      note: $('note').value.trim() || null,
      category_id: state.kind === 'expense' ? state.catId : null,
    };
    const editing = !!state.editId;
    const { error } = editing
      ? await db.from('transactions').update(row).eq('id', state.editId)
      : await db.from('transactions').insert(row);
    btn.disabled = false;
    if (error) { showMsg($('addErr'), dbMessage(error, editing ? 'Не удалось сохранить.' : 'Не удалось добавить.')); return; }
    closeAdd(); toast(editing ? 'Сохранено' : 'Добавлено');
    state.year = +date.slice(0, 4); state.month = +date.slice(5, 7) - 1; state.day = +date.slice(8, 10);
    loadMonth();
  };

  // ---------- бюджет и лимиты ----------
  const vOverlay = $('valueOverlay');
  function openValue(mode, title, hint, current) {
    state.valueMode = mode;
    $('valueTitle').textContent = title; $('valueHint').textContent = hint;
    $('valueInput').value = current ? String(current / 100).replace('.', ',') : '';
    showMsg($('valueErr'), ''); vOverlay.classList.add('open'); $('valueInput').focus();
  }
  const closeValue = () => vOverlay.classList.remove('open');
  $('budgetBtn').onclick = () => openValue('budget', 'Бюджет месяца', 'Сколько вы планируете тратить за месяц. Бюджет действует на все месяцы.', state.budget);
  $('cats').addEventListener('click', e => {
    const b = e.target.closest('button.cat'); if (!b) return;
    const c = state.cats.find(x => x.id === b.dataset.cat); if (!c) return;
    openValue('cat:' + c.id, `Лимит: ${c.name}`, 'Лимит на месяц. Чтобы убрать лимит, оставьте поле пустым.', Number(c.monthly_limit_minor));
  });
  $('valueClose').onclick = closeValue;
  vOverlay.addEventListener('click', e => { if (e.target === vOverlay) closeValue(); });
  $('valueSave').onclick = async () => {
    const raw = $('valueInput').value.trim();
    const v = raw === '' ? 0 : parseMoney(raw);
    if (Number.isNaN(v)) { showMsg($('valueErr'), 'Введите сумму, например 300000.'); return; }
    const btn = $('valueSave'); btn.disabled = true;
    let error;
    if (state.valueMode === 'budget') {
      ({ error } = await db.from('profiles').update({ monthly_budget_minor: v }).eq('user_id', state.user.id));
      if (!error) state.budget = v;
    } else {
      const id = state.valueMode.slice(4);
      ({ error } = await db.from('categories').update({ monthly_limit_minor: v }).eq('id', id));
      if (!error) { const c = state.cats.find(x => x.id === id); if (c) c.monthly_limit_minor = v; }
    }
    btn.disabled = false;
    if (error) { showMsg($('valueErr'), dbMessage(error, 'Не удалось сохранить.')); return; }
    closeValue(); toast('Сохранено'); renderAll();
  };

  // ---------- установка как приложение ----------
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('installBtn').hidden = false; });
  window.addEventListener('appinstalled', () => { installEvent = null; $('installBtn').hidden = true; toast('Приложение установлено'); });
  $('installBtn').onclick = async () => {
    if (!installEvent) return;
    installEvent.prompt(); await installEvent.userChoice;
    installEvent = null; $('installBtn').hidden = true;
  };
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW:', err)));
  }

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (vOverlay.classList.contains('open')) closeValue();
    else if (overlay.classList.contains('open')) closeAdd();
  });
})();
