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
  const rubNum = minor => {
    const frac = Math.abs(minor) % 100 !== 0;
    return (Math.abs(minor) / 100).toLocaleString('ru-RU', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 });
  };
  const rub = minor => rubNum(minor) + ' ₽';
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
    valueMode: null,
  };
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
    renderHome(s); renderStrip(s); renderRecent(); renderList(); renderStats(s);
  }

  function renderHome(s) {
    const dim = new Date(state.year, state.month + 1, 0).getDate();
    const cur = isCurrentMonth();
    $('spentSum').textContent = rub(s.spent);
    $('budgetSum').textContent = state.budget ? rub(state.budget) : 'Не задан';
    if (!state.budget) {
      $('leftLabel').textContent = 'Потрачено за месяц';
      $('leftSum').innerHTML = `${rubNum(s.spent)}<small>₽</small>`;
      $('leftHint').innerHTML = 'Задайте бюджет, чтобы видеть остаток. Нажмите на «Бюджет месяца».';
      return;
    }
    const left = state.budget - s.spent;
    $('leftLabel').textContent = left >= 0 ? (cur ? 'Осталось до конца месяца' : 'Не потрачено из бюджета') : 'Бюджет превышен на';
    $('leftSum').innerHTML = `${rubNum(left)}<small>₽</small>`;
    const daysAfterToday = dim - now.getDate();
    if (cur && left > 0 && daysAfterToday > 0) {
      $('leftHint').innerHTML = `Можно тратить <b>${esc(rub(Math.floor(left / daysAfterToday / 100) * 100))} в день</b>`;
    } else if (left < 0) {
      $('leftHint').innerHTML = `Потрачено <b>${esc(rub(s.spent))}</b> при бюджете ${esc(rub(state.budget))}`;
    } else $('leftHint').textContent = '';
  }

  function renderStrip(s) {
    const dim = new Date(state.year, state.month + 1, 0).getDate();
    const cur = isCurrentMonth();
    const future = new Date(state.year, state.month, 1) > now;
    const today = cur ? now.getDate() : (future ? 0 : dim);
    const max = Math.max(1, ...Object.values(s.byDay));
    let h = '';
    for (let d = 1; d <= dim; d++) {
      if (d > today) { h += '<div class="day future"></div>'; continue; }
      const m = s.byDay[d] || 0;
      const px = m ? Math.max(m / max * 110, 3) : 0;
      h += `<div class="day ${cur && d === today ? 'today' : ''}"><div class="stack" style="--i:${d}">` +
        `<i class="m" style="height:${px}px;border-radius:3px 3px 2px 2px"></i></div></div>`;
    }
    $('strip').innerHTML = h;
    $('axisA').textContent = `1 ${MON[state.month]}`;
    $('axisB').textContent = cur ? `сегодня, ${now.getDate()}` : '';
    $('axisC').textContent = `${dim} ${MON[state.month]}`;
  }

  function opRow(o, interactive) {
    const title = o.note || catName(o.category_id);
    const sub = o.note ? catName(o.category_id) : '';
    const inc = o.kind === 'income';
    const inner = `<i class="bar"></i>
      <div><div class="t">${esc(title)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}</div>
      <div class="a ${inc ? 'in' : ''}">${inc ? '+' : '−'}${esc(rub(o.amount_minor))}</div>`;
    const style = `style="--c:${inc ? 'var(--lemon)' : 'var(--me)'}"`;
    return interactive
      ? `<button class="row btn" ${style} data-id="${esc(o.id)}" aria-label="Изменить: ${esc(title)}">${inner}</button>`
      : `<div class="row" ${style}>${inner}</div>`;
  }
  const emptyText = 'В этом месяце пока нет операций. Нажмите «+», чтобы добавить первую.';
  function renderRecent() {
    $('recent').innerHTML = state.ops.length ? state.ops.slice(0, 4).map(o => opRow(o, false)).join('') : `<p class="empty">${emptyText}</p>`;
  }
  function dayLabel(iso) {
    const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    const short = `${d.getDate()} ${MON[d.getMonth()]}`;
    const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - d) / 864e5);
    return diff === 0 ? `Сегодня, ${short}` : diff === 1 ? `Вчера, ${short}` : short;
  }
  function renderList() {
    const f = state.filter;
    const list = state.ops.filter(o => f === 'all' || (f === 'in' ? o.kind === 'income' : o.kind === 'expense'));
    if (!list.length) { $('all').innerHTML = `<p class="empty">${state.ops.length ? 'Здесь ничего нет.' : emptyText}</p>`; return; }
    const groups = new Map();
    list.forEach(o => { if (!groups.has(o.occurred_on)) groups.set(o.occurred_on, []); groups.get(o.occurred_on).push(o); });
    $('all').innerHTML = [...groups].map(([d, ops]) => {
      const sum = ops.filter(o => o.kind === 'expense').reduce((a, o) => a + o.amount_minor, 0);
      return `<div class="dayhead"><b>${esc(dayLabel(d))}</b>${sum ? `<span>−${esc(rub(sum))}</span>` : ''}</div>${ops.map(o => opRow(o, true)).join('')}`;
    }).join('');
  }
  function renderStats(s) {
    $('split').innerHTML = (s.income || s.spent)
      ? `<div class="split"><i style="--c:var(--lemon);flex:${s.income || 0.001}"></i><i style="--c:var(--me);flex:${s.spent || 0.001}"></i></div>
         <div class="split-legend"><span style="font-weight:600">Доход ${esc(rub(s.income))}</span><span style="color:var(--me);font-weight:600">Расход ${esc(rub(s.spent))}</span></div>`
      : `<p class="empty" style="margin-top:12px">${emptyText}</p>`;

    const rows = Object.entries(s.byCat).map(([id, spent]) => {
      const c = state.cats.find(x => x.id === id);
      return { id, name: c ? c.name : 'Без категории', spent, limit: c ? Number(c.monthly_limit_minor) : 0, editable: !!c };
    }).sort((a, b) => b.spent - a.spent);
    const maxSpent = Math.max(1, ...rows.map(r => r.spent));
    $('cats').innerHTML = rows.map(r => {
      const pct = r.limit ? Math.min(100, r.spent / r.limit * 100) : r.spent / maxSpent * 100;
      const over = r.limit && r.spent > r.limit, near = r.limit && !over && r.spent > r.limit * .8;
      const note = r.limit
        ? `из ${esc(rub(r.limit))}${over ? '<span class="warn">лимит превышен</span>' : near ? '<span class="warn">почти лимит</span>' : ''}`
        : (r.editable ? 'Задать лимит' : '');
      const body = `<div class="line"><span>${esc(r.name)}</span><b>${esc(rub(r.spent))}</b></div>
        <div class="track"><i style="width:${pct}%"></i></div>${note ? `<div class="note">${note}</div>` : ''}`;
      return r.editable ? `<button class="cat" data-cat="${esc(r.id)}">${body}</button>` : `<div class="cat">${body}</div>`;
    }).join('') || '';
    $('acct').textContent = state.user ? `Вы вошли как ${state.user.email}` : '';
  }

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
    state.year = d.getFullYear(); state.month = d.getMonth();
    try { await loadMonth(); } catch (err) { toast(dbMessage(err, 'Не удалось загрузить месяц.'), 6000); }
  }
  $('prevMonth').onclick = () => shiftMonth(-1);
  $('nextMonth').onclick = () => shiftMonth(1);

  $('filters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('#filters button').forEach(x => x.setAttribute('aria-pressed', x === b));
    state.filter = b.dataset.f; renderList();
  });

  // нажатие на операцию открывает правку
  $('all').addEventListener('click', e => {
    const b = e.target.closest('.row.btn'); if (!b) return;
    const o = state.ops.find(x => x.id === b.dataset.id);
    if (o) openAdd(o);
  });
  $('delBtn').onclick = async () => {
    const o = state.ops.find(x => x.id === state.editId); if (!o) return;
    if (!confirm(`Удалить «${o.note || catName(o.category_id)}», ${rub(o.amount_minor)}?`)) return;
    const { error } = await db.from('transactions').delete().eq('id', o.id);
    if (error) { showMsg($('addErr'), dbMessage(error, 'Не удалось удалить.')); return; }
    closeAdd(); toast('Удалено'); loadMonth();
  };

  // ---------- добавление ----------
  const overlay = $('overlay');
  function renderPicker() {
    $('catPick').innerHTML = state.cats.map(c => `<button type="button" aria-pressed="${c.id === state.catId}" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('');
  }
  function setKind(k) {
    state.kind = k;
    document.querySelectorAll('#kind button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k));
    $('catBlock').hidden = k === 'income';
  }
  $('kind').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setKind(b.dataset.k); });
  $('catPick').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    state.catId = b.dataset.id; renderPicker();
  });
  // op задан — правка существующей операции, иначе новая
  function openAdd(op) {
    state.editId = op ? op.id : null;
    $('sheetTitle').textContent = op ? 'Изменить операцию' : 'Новая операция';
    $('save').textContent = op ? 'Сохранить' : 'Добавить';
    $('delBtn').hidden = !op;
    $('amount').value = op ? String(op.amount_minor / 100).replace('.', ',') : '';
    $('note').value = op ? (op.note || '') : '';
    $('date').value = op ? op.occurred_on : ymd(now);
    if (op && op.category_id) state.catId = op.category_id;
    showMsg($('addErr'), ''); setKind(op ? op.kind : 'expense'); renderPicker();
    overlay.classList.add('open'); $('amount').focus();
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
    state.year = +date.slice(0, 4); state.month = +date.slice(5, 7) - 1;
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
    if (Number.isNaN(v)) { showMsg($('valueErr'), 'Введите сумму, например 60000.'); return; }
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
