'use strict';
/* Админ-панель Fracs — Telegram Mini App. Все запросы к /api/admin/* идут
   с заголовком x-tg-initdata; сервер проверяет HMAC и ADMIN_TG_ID. */
(function () {
  var TG = window.Telegram && window.Telegram.WebApp;
  var initData = (TG && TG.initData) || '';
  if (TG) { TG.ready(); TG.expand(); }

  var me = document.getElementById('me');
  try {
    var u = initData ? JSON.parse(new URLSearchParams(initData).get('user') || '{}') : {};
    me.textContent = u.first_name ? (u.first_name + (u.username ? ' · @' + u.username : '')) : 'админ';
  } catch (e) { me.textContent = 'админ'; }

  var toastEl = document.getElementById('toast');
  var toastTimer = null;
  var IC = {
    ok:   '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    ban:  '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>',
    none: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>'
  };
  function toast(msg, err) {
    toastEl.innerHTML = (err ? IC.ban : IC.ok) + '<span>' + esc(msg) + '</span>';
    toastEl.classList.toggle('err', !!err);
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  async function api(path, body) {
    var opt = { method: 'GET', headers: { 'x-tg-initdata': initData } };
    if (body !== undefined) {
      opt.method = 'POST';
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    var r = await fetch('/api/admin' + path, opt);
    var data = null;
    try { data = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error((data && (data.message || data.error)) || ('HTTP ' + r.status));
    return data;
  }

  // Keep the same id across refresh/network retries. A response may be lost after
  // the server has committed the action; a fresh id would duplicate it.
  var localOps = {};
  function operationId(kind, input) {
    var key = 'fracs-admin-op:' + kind + ':' + JSON.stringify(input);
    var id = localOps[key];
    try { id = localStorage.getItem(key) || id; } catch (_) {}
    if (!id) {
      id = crypto.randomUUID(); localOps[key] = id;
      try { localStorage.setItem(key, id); } catch (_) {}
    }
    return { key:key, id:id };
  }
  function operationDone(op) {
    delete localOps[op.key];
    try { localStorage.removeItem(op.key); } catch (_) {}
  }

  // Табы
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  var panels = Array.prototype.slice.call(document.querySelectorAll('.panel'));
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      tabs.forEach(function (x) { x.classList.toggle('active', x === t); });
      panels.forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab); });
      // На мобилке вкладки прокручиваются горизонтально — покажем активную.
      if (t.scrollIntoView) t.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    });
  });

  // Форматирование даты
  function fmt(iso) { return iso ? new Date(iso).toLocaleDateString('ru-RU') : '—'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ── тарифы (нужны для select'а выдачи и для вкладки) ── */
  var PLANS = [];
  async function loadPlans() {
    var data = await api('/plans');
    PLANS = data.plans;
    var sel = document.getElementById('g-plan');
    sel.innerHTML = PLANS.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.title) + ' — ' + p.priceRub.toLocaleString('ru-RU') + ' ₽</option>';
    }).join('');
    var taskPlan = document.getElementById('task-plan');
    if (taskPlan) taskPlan.innerHTML = PLANS.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.title) + '</option>'; }).join('');
    renderPlans();
  }
  function renderPlans() {
    var box = document.getElementById('p-list');
    box.innerHTML = PLANS.map(function (p) {
      return '<div class="card" data-plan="' + esc(p.id) + '">' +
        '<h3>Тариф «' + esc(p.title) + '» <span class="pill">' + esc(p.id) + '</span></h3>' +
        '<div class="row"><div><label>Название</label><input data-k="title" value="' + esc(p.title) + '"></div>' +
        '<div><label>Цена, ₽</label><input data-k="priceRub" type="number" value="' + p.priceRub + '"></div></div>' +
        '<div class="row"><div><label>Дней</label><input data-k="days" type="number" value="' + p.days + '"></div>' +
        '<div><label>Бейдж</label><input data-k="badge" value="' + esc(p.badge) + '"></div></div>' +
        '<label>Описание</label><textarea data-k="description">' + esc(p.description) + '</textarea>' +
        '<button class="btn primary sm" data-act="save" style="margin-top:10px">Сохранить</button>' +
        '</div>';
    }).join('');
  }
  document.getElementById('p-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act="save"]');
    if (!b) return;
    var card = b.closest('[data-plan]');
    var id = card.getAttribute('data-plan');
    var body = { id: id };
    card.querySelectorAll('[data-k]').forEach(function (inp) {
      var k = inp.getAttribute('data-k');
      body[k] = k === 'priceRub' || k === 'days' ? Number(inp.value) : inp.value;
    });
    b.disabled = true;
    try {
      var data = await api('/plan', body);
      var idx = PLANS.findIndex(function (p) { return p.id === id; });
      if (idx >= 0) PLANS[idx] = data.plan;
      renderPlans(); loadPlans();
      toast('Тариф «' + data.plan.title + '» сохранён');
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });
  document.getElementById('p-reset').addEventListener('click', async function () {
    if (!confirm('Сбросить все тарифы к стандартным? Текущие цены и описания будут потеряны.')) return;
    try {
      var data = await api('/plans/reset', {});
      PLANS = data.plans;
      renderPlans();
      var sel = document.getElementById('g-plan');
      sel.innerHTML = PLANS.map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(p.title) + ' — ' + p.priceRub.toLocaleString('ru-RU') + ' ₽</option>';
      }).join('');
      toast('Тарифы сброшены к стандартным');
    } catch (err) { toast(err.message, true); }
  });

  /* ── пользователи ── */
  var USERS = [];
  var TOKEN_PACKS = [];
  async function loadTokenPacks() {
    var data = await api('/token-packs');
    TOKEN_PACKS = (data && data.packs) || [];
    var sel = document.getElementById('tk-pack');
    var amt = document.getElementById('tk-amount');
    if (!sel) return;
    sel.innerHTML = TOKEN_PACKS.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.title) + ' — ' + Number(p.priceRub || 0).toLocaleString('ru-RU') + ' ₽</option>';
    }).join('') + '<option value="custom">Своё количество…</option>';
    if (TOKEN_PACKS.length && amt) amt.value = String(TOKEN_PACKS[0].tokens);
  }
  async function loadUsers() {
    var data = await api('/users');
    USERS = data.users;
    renderUsers();
  }
  function renderUsers() {
    var q = (document.getElementById('u-search').value || '').trim().toLowerCase();
    var list = USERS.filter(function (u) {
      if (!q) return true;
      return String(u.tgId || '').includes(q) || (u.username || '').toLowerCase().includes(q) ||
        (u.firstName || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q);
    });
    var box = document.getElementById('u-list');
    if (!list.length) { box.innerHTML = '<div class="empty">Никого не найдено. Пользователь должен сначала войти в кабинет (бот или код с почты).</div>'; return; }
    box.innerHTML = list.map(function (u) {
      var on = u.active;
      var isEmail = u.tgId == null || u.tgId === 0;
      var ident = isEmail
        ? '<span class="sub"><span class="pill">почта</span> ' + esc(u.email || '—') + '</span>'
        : '<span class="sub">@' + esc(u.username || '—') + ' <span class="pill">id ' + esc(u.tgId) + '</span></span>';
      var aiBal = Number(u.tokenBalance || 0).toLocaleString('ru-RU');
      return '<div class="card" data-uid="' + esc(u.id) + '">' +
        '<div class="uhead"><span class="name">' + esc(u.firstName || 'без имени') + '</span>' + ident + '</div>' +
        '<div class="ustatus ' + (on ? 'on' : 'off') + '">' +
        (on ? IC.ok + '<span>Подписка до ' + fmt(u.subscriptionUntil) + (u.planId ? ' · ' + esc(u.planId) : '') + '</span>' : IC.none + '<span>нет подписки</span>') +
        '<span class="pill">AI: ' + esc(aiBal) + ' ток.</span></div>' +
        '<div class="grid2">' +
        '<button class="btn primary sm" data-act="g" data-plan="start" data-days="30">Start 30д</button>' +
        '<button class="btn primary sm" data-act="g" data-plan="pro" data-days="30">PRO 30д</button>' +
        '<button class="btn primary sm" data-act="g" data-plan="ultra" data-days="30">Ultra 30д</button>' +
        '<button class="btn danger sm" data-act="r">Снять</button>' +
        '</div>' +
        '<div class="grid2" style="margin-top:6px">' +
        '<button class="btn sm" data-act="gt" data-tokens="25000">+25к ток.</button>' +
        '<button class="btn sm" data-act="gt" data-tokens="50000">+50к ток.</button>' +
        '</div><div style="margin-top:6px"><button class="btn sm" data-act="potok" data-enabled="' + (u.potokAccess ? 'false' : 'true') + '">' + (u.potokAccess ? '✓ Поток V2 · снять доступ' : 'Выдать Поток V2') + '</button></div></div>';
    }).join('');
  }
  document.getElementById('u-search').addEventListener('input', renderUsers);
  document.getElementById('u-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    var card = b.closest('[data-uid]');
    var uid = card.getAttribute('data-uid');
    var idx = USERS.findIndex(function (u) { return u.id === uid; });
    b.disabled = true;
    try {
      if (b.dataset.act === 'g') {
        var grantBody = { id: uid, days: Number(b.dataset.days), planId: b.dataset.plan };
        var grantOp = operationId('grant', grantBody); grantBody.requestId = grantOp.id;
        var data = await api('/grant', grantBody); operationDone(grantOp);
        if (idx >= 0) USERS[idx] = Object.assign({}, USERS[idx], data.user);
        renderUsers();
        toast('Выдано ' + b.dataset.plan.toUpperCase() + ' ' + b.dataset.days + ' дн.');
      } else if (b.dataset.act === 'potok') {
        var enabled = b.dataset.enabled === 'true';
        if (!enabled && !confirm('Снять доступ к Потоку V2?')) return;
        await api('/potok/access', {id:uid, enabled:enabled});
        if (idx >= 0) USERS[idx].potokAccess = enabled;
        renderUsers(); toast(enabled ? 'Доступ к Потоку V2 выдан' : 'Доступ к Потоку V2 снят');
      } else if (b.dataset.act === 'gt') {
        var addTokens = Number(b.dataset.tokens || 0);
        var dt = await api('/tokens/grant', { id: uid, tokens: addTokens });
        if (idx >= 0) USERS[idx] = Object.assign({}, USERS[idx], dt.user);
        renderUsers();
        toast('Начислено ' + addTokens.toLocaleString('ru-RU') + ' токенов (баланс: ' + Number(dt.tokenBalance || 0).toLocaleString('ru-RU') + ')');
      } else if (b.dataset.act === 'r') {
        if (!confirm('Снять подписку у этого пользователя?')) return;
        var d2 = await api('/revoke', { id: uid });
        if (idx >= 0) USERS[idx] = Object.assign({}, USERS[idx], d2.user);
        renderUsers();
        toast('Подписка снята');
      }
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });

  // Выдача по Telegram ID или email (форма)
  document.getElementById('g-go').addEventListener('click', async function () {
    var who = (document.getElementById('g-who').value || '').trim();
    var days = Number(document.getElementById('g-days').value);
    var planId = document.getElementById('g-plan').value;
    var isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(who.toLowerCase());
    var isTg = /^\d+$/.test(who) && Number(who) > 0;
    if (!isEmail && !isTg) { toast('Введите числовой Telegram ID или адрес эл. почты', true); return; }
    if (!(days > 0 && days <= 3650)) { toast('Дней: 1–3650', true); return; }
    var b = this; b.disabled = true;
    try {
      var body = isEmail ? { email: who.toLowerCase(), days: days, planId: planId } : { tgId: Number(who), days: days, planId: planId };
      var grantOp = operationId('grant', body); body.requestId = grantOp.id;
      var data = await api('/grant', body); operationDone(grantOp);
      var idx = USERS.findIndex(function (u) { return u.id === data.user.id; });
      if (idx >= 0) USERS[idx] = Object.assign({}, USERS[idx], data.user); else await loadUsers();
      renderUsers();
      toast('Выдано ' + planId.toUpperCase() + ' ' + days + ' дн. до ' + fmt(data.user.subscriptionUntil));
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });

  async function courseByIdentifier(enabled, button) {
    var who = (document.getElementById('course-who').value || '').trim();
    var isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(who.toLowerCase());
    var isTg = /^\d+$/.test(who) && Number(who) > 0;
    if (!isEmail && !isTg) { toast('Введите Telegram ID или адрес эл. почты', true); return; }
    if (!enabled && !confirm('Снять доступ к Потоку V2?')) return;
    button.disabled = true;
    try { var body = isEmail ? {email:who.toLowerCase(), enabled:enabled} : {tgId:Number(who), enabled:enabled}; await api('/potok/access',body); await loadUsers(); toast(enabled ? 'Доступ к Потоку V2 выдан' : 'Доступ к Потоку V2 снят'); }
    catch (err) { toast(err.message, true); } finally { button.disabled=false; }
  }
  document.getElementById('course-grant').addEventListener('click',function(){courseByIdentifier(true,this);});
  document.getElementById('course-revoke').addEventListener('click',function(){courseByIdentifier(false,this);});

  var marketReviewsLoad=document.getElementById('market-reviews-load');
  var marketReviewsBox=document.getElementById('market-reviews');
  if (marketReviewsLoad && marketReviewsBox) marketReviewsLoad.addEventListener('click',async function(){
    var button=this;button.disabled=true;
    try {
      var data=await api('/market/payment-reviews');
      marketReviewsBox.innerHTML=(data.reviews||[]).map(function(r){
        var p=r.payments||{},reason=r.reason==='quote_missing'?'Не найдена сохранённая сумма счёта':'Сумма, валюта или данные счёта не совпадают';
        return '<div class="row" style="margin-top:8px"><span>'+esc(r.provider)+' — '+esc(reason)+'<br>Платёж: '+esc(r.payment_id)+'<br>Пользователь: '+esc(p.user_id||'—')+' · '+esc(p.amount_rub||'—')+' ₽ · '+esc(p.status||'—')+'</span></div>';
      }).join('')||'Платежей на проверке нет.';
    } catch(err){toast(err.message,true)}finally{button.disabled=false}
  });

  var marketRequestsBox=document.getElementById('market-requests');
  var marketRequestsLoad=document.getElementById('market-requests-load');
  if (marketRequestsLoad && marketRequestsBox) {
    marketRequestsLoad.addEventListener('click',async function () {
      var button=this;button.disabled=true;
      try {
        var data=await api('/market/topups');
        marketRequestsBox.innerHTML=(data.requests||[]).map(function (r) {
          var user=r.users||{},label=(user.first_name||'Пользователь')+(user.username?' · @'+user.username:'')+(user.tg_id?' · ID '+user.tg_id:'');
          return '<div class="row" style="margin-top:8px"><span>'+esc(label)+' — '+esc((r.amount_kopecks/100).toLocaleString('ru-RU'))+' ₽<br>Код перевода: '+esc(r.id)+'</span><button class="btn primary market-approve" data-id="'+esc(r.id)+'" data-label="'+esc(label)+'" data-amount="'+esc(r.amount_kopecks)+'">Подтвердить</button></div>';
        }).join('')||'Заявок нет.';
      } catch(err) { toast(err.message,true); } finally {button.disabled=false;}
    });
    marketRequestsBox.addEventListener('click',async function(e) {
      var b=e.target.closest('.market-approve');if(!b)return;
      if(!confirm('Сверили оплату и код перевода?\n\n'+b.dataset.label+'\nСумма: '+(Number(b.dataset.amount)/100).toLocaleString('ru-RU')+' ₽\nКод: '+b.dataset.id))return;
      b.disabled=true;
      try {var data=await api('/market/topups/approve',{requestId:b.dataset.id});toast(data.credited?'Платёж подтверждён':'Заявка уже подтверждена');marketRequestsLoad.click();}
      catch(err){toast(err.message,true);b.disabled=false;}
    });
  }

  // A resolved UUID, not an ambiguous username, is bound to each confirmed credit.
  var marketCreditGo = document.getElementById('market-credit-go');
  if (marketCreditGo) marketCreditGo.addEventListener('click', async function () {
    var who = (document.getElementById('market-credit-who').value || '').trim();
    var raw = (document.getElementById('market-credit-amount').value || '').trim();
    var match = raw.match(/^(\d{1,7})(?:[.,](\d{1,2}))?$/);
    if (!who || !match) { toast('Введите получателя и сумму в рублях', true); return; }
    var amountKopecks = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
    if (!Number.isSafeInteger(amountKopecks) || amountKopecks < 100 || amountKopecks > 100000000) { toast('Сумма: от 1 до 1 000 000 ₽', true); return; }
    var button=this; button.disabled=true;
    try {
      var result=await api('/market/lookup',{identifier:who}); var user=result.recipient;
      var label=user.firstName + (user.username ? ' · @'+user.username : '') + (user.tgId ? ' · Telegram ID '+user.tgId : '');
      if (!confirm('Начислить '+(amountKopecks/100).toLocaleString('ru-RU',{minimumFractionDigits:2})+' ₽ на баланс API?\n\n'+label+'\n\nПодтвердите только после проверки оплаты.')) return;
      var op=operationId('market-credit',{id:user.id,amountKopecks:amountKopecks});
      var data=await api('/market/topup',{id:user.id,amountKopecks:amountKopecks,requestId:op.id});
      operationDone(op); toast('Баланс API: '+(data.balanceKopecks/100).toLocaleString('ru-RU')+' ₽');
    } catch(err) { toast(err.message,true); } finally { button.disabled=false; }
  });

  // Выдача токенов Fracs AI по Telegram ID или email (после оплаты по реквизитам)
  var tkPackEl = document.getElementById('tk-pack');
  var tkAmtEl = document.getElementById('tk-amount');
  if (tkPackEl && tkAmtEl) {
    tkPackEl.addEventListener('change', function () {
      var val = tkPackEl.value;
      if (val === 'custom') { tkAmtEl.focus(); return; }
      var p = TOKEN_PACKS.find(function (x) { return x.id === val; });
      if (p) tkAmtEl.value = String(p.tokens);
    });
  }
  var tkGoEl = document.getElementById('tk-go');
  if (tkGoEl) {
    tkGoEl.addEventListener('click', async function () {
      var who = (document.getElementById('tk-who').value || '').trim();
      var amount = Math.floor(Number((tkAmtEl && tkAmtEl.value) || 0));
      var packVal = tkPackEl ? tkPackEl.value : 'custom';
      var isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(who.toLowerCase());
      var isTg = /^\d+$/.test(who) && Number(who) > 0;
      if (!isEmail && !isTg) { toast('Введите числовой Telegram ID или адрес эл. почты', true); return; }
      if (!(amount >= 1 && amount <= 50000000)) { toast('Токенов: 1–50 000 000', true); return; }
      var b = this; b.disabled = true;
      try {
        var body = isEmail ? { email: who.toLowerCase() } : { tgId: Number(who) };
        var selPack = TOKEN_PACKS.find(function (x) { return x.id === packVal; });
        if (selPack && selPack.tokens === amount) body.packId = selPack.id;
        else body.tokens = amount;
        var data = await api('/tokens/grant', body);
        var idx = USERS.findIndex(function (u) { return u.id === data.user.id; });
        if (idx >= 0) USERS[idx] = Object.assign({}, USERS[idx], data.user); else await loadUsers();
        renderUsers();
        toast('Выдано ' + Number(data.addedTokens || amount).toLocaleString('ru-RU') + ' токенов (баланс: ' + Number(data.tokenBalance || 0).toLocaleString('ru-RU') + ')');
      } catch (err) { toast(err.message, true); }
      finally { b.disabled = false; }
    });
  }

  /* ── обучение ── */
  var LESSONS = [];
  async function loadTraining() {
    var data = await api('/training');
    LESSONS = data.lessons;
    renderTraining();
  }
  function renderTraining() {
    var box = document.getElementById('t-list');
    if (!LESSONS.length) { box.innerHTML = '<div class="empty">Уроков пока нет. Добавьте первый выше.</div>'; return; }
    box.innerHTML = LESSONS.map(function (l) {
      return '<div class="card" data-id="' + esc(l.id) + '">' +
        '<input data-k="title" value="' + esc(l.title) + '">' +
        '<label>Текст</label><textarea data-k="body">' + esc(l.body) + '</textarea>' +
        '<div class="row" style="margin-top:10px">' +
        '<button class="btn primary sm" data-act="save">Сохранить</button>' +
        '<button class="btn danger sm" data-act="del">Удалить</button></div></div>';
    }).join('');
  }
  document.getElementById('t-add').addEventListener('click', async function () {
    var title = document.getElementById('t-title').value.trim();
    var body = document.getElementById('t-body').value;
    if (!title) { toast('Укажите заголовок', true); return; }
    var b = this; b.disabled = true;
    try {
      var data = await api('/training/save', { title: title, body: body });
      LESSONS.unshift(data.lesson);
      renderTraining();
      document.getElementById('t-title').value = '';
      document.getElementById('t-body').value = '';
      toast('Урок добавлен');
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });
  document.getElementById('t-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    var card = b.closest('[data-id]');
    var id = card.getAttribute('data-id');
    if (b.dataset.act === 'del') {
      if (!confirm('Удалить урок?')) return;
      b.disabled = true;
      try { await api('/training/delete', { id: id }); LESSONS = LESSONS.filter(function (l) { return l.id !== id; }); renderTraining(); toast('Урок удалён'); }
      catch (err) { toast(err.message, true); } finally { b.disabled = false; }
      return;
    }
    if (b.dataset.act === 'save') {
      var body = { id: id };
      card.querySelectorAll('[data-k]').forEach(function (inp) { body[inp.getAttribute('data-k')] = inp.value; });
      b.disabled = true;
      try {
        var data = await api('/training/save', body);
        var idx = LESSONS.findIndex(function (l) { return l.id === id; });
        if (idx >= 0) LESSONS[idx] = data.lesson;
        renderTraining();
        toast('Урок сохранён');
      } catch (err) { toast(err.message, true); }
      finally { b.disabled = false; }
    }
  });

  /* ── каналы и группы (публичные, закрытые, группы) ── */
  var CHANNELS = [];
  var KIND_OPTIONS = [
    ['channel', 'Канал'],
    ['private', 'Закрытый канал'],
    ['group', 'Группа'],
  ];
  function newCh() { return { chat: '', kind: 'channel', title: '', invite: '' }; }
  function toEntry(raw) {
    if (raw && typeof raw === 'object') {
      return {
        chat: String(raw.chat || ''),
        kind: (raw.kind === 'group' || raw.kind === 'private') ? raw.kind : 'channel',
        title: String(raw.title || ''),
        invite: String(raw.invite || ''),
      };
    }
    var s = String(raw || '').trim();
    var e = newCh();
    var m = s.match(/t\.me\/c\/(\d+)/i);
    if (m) { e.chat = '-100' + m[1]; e.kind = 'private'; return e; }
    if (/^-\d+$/.test(s)) { e.chat = s; e.kind = /^-100\d+$/.test(s) ? 'private' : 'group'; return e; }
    e.chat = s.replace(/^@/, '');
    return e;
  }
  async function loadChannels() {
    var data = await api('/channels');
    CHANNELS = (data.channels || []).map(toEntry);
    if (!CHANNELS.length) CHANNELS = [newCh()];
    renderChannels();
  }
  function kindSelect(e, i) {
    return '<select class="ch-kind" data-i="' + i + '" style="flex:0 0 auto">' +
      KIND_OPTIONS.map(function (o) {
        return '<option value="' + o[0] + '"' + (e.kind === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>';
  }
  function renderChannels() {
    var box = document.getElementById('ch-list');
    box.innerHTML = CHANNELS.map(function (e, i) {
      return '<div class="ch-row" data-i="' + i + '" style="margin-bottom:8px">' +
        '<div class="row" style="align-items:flex-start;margin-bottom:4px">' +
        kindSelect(e, i) +
        '<input class="ch-in" value="' + esc(e.chat) + '" placeholder="@username, -100… или t.me/c/…">' +
        '<button class="btn sm ch-check" data-act="check">Проверить</button>' +
        '<button class="btn danger sm ch-del" data-act="del" style="flex:0 0 auto">×</button></div>' +
        '<div class="row" style="align-items:flex-start;margin-bottom:2px">' +
        '<input class="ch-title" value="' + esc(e.title) + '" placeholder="Название (необязательно, для кнопки в боте)">' +
        '<input class="ch-invite" value="' + esc(e.invite) + '" placeholder="Ссылка-приглашение t.me/+… (для закрытых)"></div>' +
        '<div class="ch-status" style="font-size:12px;color:var(--muted);margin:-2px 0 10px"></div></div>';
    }).join('');
  }
  document.getElementById('ch-list').addEventListener('input', function (e) {
    var row = e.target.closest('.ch-row'); if (!row) return;
    var i = Number(row.getAttribute('data-i'));
    var en = CHANNELS[i]; if (!en) return;
    if (e.target.classList.contains('ch-in')) en.chat = e.target.value;
    else if (e.target.classList.contains('ch-title')) en.title = e.target.value;
    else if (e.target.classList.contains('ch-invite')) {
      en.invite = e.target.value;
      // t.me/c/<id>/<msg> → числовой ID -100<id>; сама ссылка не приглашение (открывается только участникам)
      var m = en.invite.match(/t\.me\/c\/(\d+)/i);
      if (m) {
        if (!en.chat.trim()) en.chat = '-100' + m[1];
        en.kind = en.kind === 'group' ? 'group' : 'private';
        en.invite = ''; e.target.value = '';
        var inp1 = row.querySelector('.ch-in'); if (inp1) inp1.value = en.chat;
        var sel = row.querySelector('.ch-kind'); if (sel) sel.value = en.kind;
      }
    }
  });
  document.getElementById('ch-list').addEventListener('change', function (e) {
    var row = e.target.closest('.ch-row'); if (!row) return;
    var i = Number(row.getAttribute('data-i'));
    if (e.target.classList.contains('ch-kind') && CHANNELS[i]) CHANNELS[i].kind = e.target.value;
  });
  document.getElementById('ch-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var row = b.closest('.ch-row'); if (!row) return;
    var i = Number(row.getAttribute('data-i'));
    var status = row.querySelector('.ch-status');
    if (b.dataset.act === 'del') {
      CHANNELS.splice(i, 1);
      if (!CHANNELS.length) CHANNELS = [newCh()];
      renderChannels();
      return;
    }
    if (b.dataset.act === 'check') {
      var en = CHANNELS[i] || newCh();
      var id = (en.chat || '').trim();
      if (!id) {
        toast(en.invite.trim() ? 'Ссылку t.me/+… проверить нельзя — перешлите сообщение из канала/группы боту и укажите его числовой ID' : 'Введите канал или ID', true);
        return;
      }
      b.disabled = true; status.textContent = 'Проверяем…';
      try {
        var info = await api('/channels/check', { id: id });
        if (info.ok) {
          // Уточняем тип по ответу Telegram: channel → канал, supergroup → закрытый канал,
          // group → группа (публичный супергрупп с @username считаем каналом).
          // channel: публичный → «канал», без @username → «закрытый канал»; группы/супергруппы → «группа».
          if (info.type === 'group' || info.type === 'supergroup') en.kind = 'group';
          else if (info.type === 'channel') en.kind = info.username ? 'channel' : 'private';
          if (info.id && /^-?\d+$/.test(info.id) && !info.username) { en.chat = info.id; var inp0 = row.querySelector('.ch-in'); if (inp0) inp0.value = en.chat; }
          // Обновляем строку точечно, БЕЗ renderChannels(): после перерисовки
          // узел status отрывается от документа и текст не виден.
          var sel = row.querySelector('.ch-kind'); if (sel) sel.value = en.kind;
          if (info.username) {
            en.chat = info.username.replace(/^@/, '');
            var inp = row.querySelector('.ch-in'); if (inp) inp.value = en.chat;
          }
          status.innerHTML = esc(info.title || id) + (info.username ? ' · ' + esc(info.username) : '') +
            ' · тип: ' + esc(info.type || '?') +
            (info.botIsAdmin ? ' · <span style="color:var(--accent)">✓ бот-админ</span>' : ' · <span style="color:var(--danger)">✗ бот не админ / не участник</span>');
        } else {
          status.innerHTML = '<span style="color:var(--danger)">✗ ' + esc(info.error || 'не найден') + '</span>';
        }
      } catch (err) { status.innerHTML = '<span style="color:var(--danger)">✗ ' + esc(err.message) + '</span>'; }
      finally { b.disabled = false; }
    }
  });
  document.getElementById('ch-add').addEventListener('click', function () {
    CHANNELS.push(newCh()); renderChannels();
    var rows = document.querySelectorAll('.ch-row');
    var last = rows[rows.length - 1]; if (last) last.querySelector('.ch-in').focus();
  });
  document.getElementById('ch-save').addEventListener('click', async function () {
    var list = CHANNELS
      .map(function (en) {
        return {
          chat: (en.chat || '').trim(),
          kind: en.kind || 'channel',
          title: (en.title || '').trim(),
          invite: (en.invite || '').trim(),
        };
      })
      .filter(function (en) { return en.chat; });
    if (!list.length && !confirm('Список пуст: обязательные подписки будут отключены. Сохранить?')) return;
    var b = this; b.disabled = true;
    try {
      var data = await api('/channels', { channels: list });
      var saved = data.channels || [];
      CHANNELS = saved.map(toEntry);
      if (!CHANNELS.length) CHANNELS = [newCh()];
      renderChannels();
      if (data.warnings && data.warnings.length) {
        toast('Сохранено, но: ' + data.warnings.join('; '), true);
      } else if (saved.length < list.length) {
        toast('Сохранено ' + saved.length + ' из ' + list.length + ' — записи без числового ID/@username и дубли отброшены', true);
      } else {
        toast('Каналы сохранены: ' + saved.length);
      }
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });

  /* ── промокоды ── */
  var PROMOS = [];
  var PR_EDIT_ID = null;
  async function loadPromocodes() {
    var data = await api('/promocodes');
    PROMOS = (data.promocodes || []).slice();
    renderPromocodes();
  }
  function fmtDate(s) { return s ? new Date(s).toLocaleDateString('ru-RU') : '—'; }
  function renderPromocodes() {
    var box = document.getElementById('pr-list');
    if (!PROMOS.length) {
      box.innerHTML = '<div class="card" style="text-align:center;color:var(--muted)">Промокодов пока нет. Создайте первый выше.</div>';
      return;
    }
    box.innerHTML = PROMOS.map(function (p) {
      var expired = p.validUntil && Date.parse(p.validUntil) < Date.now();
      var exhausted = p.maxUses > 0 && p.usedCount >= p.maxUses;
      var status = (!p.active ? 'выключен' : expired ? 'истёк' : exhausted ? 'исчерпан' : 'активен');
      var statusColor = (p.active && !expired && !exhausted) ? 'var(--accent)' : 'var(--muted)';
      return '<div class="card" data-id="' + esc(p.id) + '">' +
        '<div class="uhead"><span class="name">' + esc(p.code) + '</span>' +
        '<span class="sub"><span class="pill">−' + p.discountPercent + '%</span> ' + (p.maxUses > 0 ? p.usedCount + '/' + p.maxUses : p.usedCount + ' раз') + '</span></div>' +
        '<div class="ustatus" style="color:' + statusColor + '">● ' + status + ' · до ' + fmtDate(p.validUntil) + '</div>' +
        (p.note ? '<div style="font-size:12px;color:var(--muted);margin:4px 0">' + esc(p.note) + '</div>' : '') +
        '<div class="grid2" style="margin-top:8px">' +
        '<button class="btn sm" data-act="edit">Изменить</button>' +
        '<button class="btn sm" data-act="toggle">' + (p.active ? 'Выключить' : 'Включить') + '</button>' +
        '<button class="btn danger sm" data-act="del">Удалить</button>' +
        '</div></div>';
    }).join('');
  }
  function prResetForm() {
    PR_EDIT_ID = null;
    document.getElementById('pr-form-title').textContent = 'Новый промокод';
    document.getElementById('pr-save').textContent = 'Создать промокод';
    document.getElementById('pr-cancel').style.display = 'none';
    document.getElementById('pr-code').value = '';
    document.getElementById('pr-discount').value = '20';
    document.getElementById('pr-maxuses').value = '0';
    document.getElementById('pr-validuntil').value = '';
    document.getElementById('pr-note').value = '';
  }
  function prFillForm(p) {
    PR_EDIT_ID = p.id;
    document.getElementById('pr-form-title').textContent = 'Изменить промокод «' + p.code + '»';
    document.getElementById('pr-save').textContent = 'Сохранить';
    document.getElementById('pr-cancel').style.display = '';
    document.getElementById('pr-code').value = p.code;
    document.getElementById('pr-discount').value = p.discountPercent;
    document.getElementById('pr-maxuses').value = p.maxUses;
    document.getElementById('pr-validuntil').value = p.validUntil ? p.validUntil.slice(0, 10) : '';
    document.getElementById('pr-note').value = p.note || '';
  }
  document.getElementById('pr-save').addEventListener('click', async function () {
    var body = {
      code: document.getElementById('pr-code').value,
      discountPercent: Number(document.getElementById('pr-discount').value),
      maxUses: Number(document.getElementById('pr-maxuses').value),
      validUntil: document.getElementById('pr-validuntil').value || null,
      active: true,
      note: document.getElementById('pr-note').value,
    };
    var wasEdit = Boolean(PR_EDIT_ID);
    if (wasEdit) body.id = PR_EDIT_ID;
    var b = this; b.disabled = true;
    try {
      await api('/promocodes/save', body);
      prResetForm();
      await loadPromocodes();
      toast(wasEdit ? 'Промокод обновлён' : 'Промокод создан');
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });
  document.getElementById('pr-cancel').addEventListener('click', prResetForm);
  document.getElementById('pr-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var card = b.closest('[data-id]'); if (!card) return;
    var id = card.getAttribute('data-id');
    var p = PROMOS.find(function (x) { return x.id === id; });
    if (b.dataset.act === 'edit' && p) { prFillForm(p); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (b.dataset.act === 'del') {
      if (!confirm('Удалить промокод «' + (p ? p.code : id) + '»?')) return;
      try { await api('/promocodes/delete', { id: id }); await loadPromocodes(); toast('Промокод удалён'); }
      catch (err) { toast(err.message, true); }
      return;
    }
    if (b.dataset.act === 'toggle') {
      try { await api('/promocodes/toggle', { id: id }); await loadPromocodes(); }
      catch (err) { toast(err.message, true); }
      return;
    }
  });

  /* ── Звёзды и подарки за подписку ── */
  async function loadStars() {
    var d = await api('/stars');
    document.getElementById('st-balance').textContent = (d.balance || 0) + '⭐';
    document.getElementById('st-gift').textContent = d.gift
      ? 'Подарок: ' + d.gift.title + ' (' + d.gift.price + '⭐). Подпись: «Спасибо, что выбрали лучший парсер клиентов! 🐻»'
      : 'Подарок: не найден (getAvailableGifts недоступен)';
    var pend = d.pending || [];
    document.getElementById('st-pending').innerHTML = pend.length
      ? pend.map(function (p) {
          return '<div class="card" style="margin-bottom:8px"><b>' + esc(p.name || 'без имени') + '</b> · tgId ' + esc(p.tgId) + ' — ожидает отправки</div>';
        }).join('')
      : '<div style="color:var(--muted);font-size:13px">Очередь пуста.</div>';
    var attention = d.attention || [];
    document.getElementById('st-attention').innerHTML = attention.length
      ? attention.map(function(p) { return '<div class="card" style="margin-bottom:8px"><b>' + esc(p.name || 'без имени') + '</b> · tgId ' + esc(p.tg_id) + ' · ' + esc(p.status) + '<br>' + esc(p.last_error || 'Проверьте результат отправки в Telegram. Не повторяйте вслепую.') + '</div>'; }).join('')
      : '<div style="color:var(--muted);font-size:13px">Нет подарков, требующих проверки.</div>';
    document.getElementById('st-stats').textContent =
      'Подарено: ' + (d.sentCount || 0) + ' · В очереди: ' + pend.length + ' · Баланс: ' + (d.balance || 0) + '⭐';
  }
  document.getElementById('st-topup').addEventListener('click', async function () {
    var amount = Math.floor(Number(document.getElementById('st-amount').value));
    if (!(amount >= 1)) { toast('Укажите сумму в звёздах', true); return; }
    try {
      var r = await api('/stars/topup', { amount: amount });
      toast(r.message || 'Счёт выставлен');
    } catch (err) { toast(err.message, true); }
  });

  /* ── Сообщения бота: правка текстов + premium-эмодзи ── */
  var TEXTS = [];
  var EMOJIS = []; // [{emoji, id}] из пака (EMOJI_PACK, по умолчанию FracsPars)
  var lastTextArea = null; // куда вставлять эмодзи

  async function loadBotTexts() {
    var data = await api('/texts');
    TEXTS = data.texts || [];
    renderTexts();
  }
  async function loadEmojiPack() {
    var box = document.getElementById('bt-emoji');
    try {
      var data = await api('/emoji-pack');
      EMOJIS = data.emojis || [];
      document.getElementById('bt-pack').textContent = data.pack || '';
      box.innerHTML = EMOJIS.length
        ? EMOJIS.map(function (e, i) {
            return '<button type="button" class="btn" data-emoji-i="' + i + '" style="padding:0;font-size:22px;line-height:1;aspect-ratio:1">' + esc(e.emoji) + '</button>';
          }).join('')
        : '<span style="font-size:12px;color:var(--muted)">Пак пуст или недоступен.</span>';
    } catch (err) {
      box.innerHTML = '<span style="font-size:12px;color:var(--muted)">Пак не загрузился: ' + esc(err.message) + '</span>';
    }
  }
  function renderTexts() {
    var box = document.getElementById('bt-list');
    box.innerHTML = TEXTS.map(function (t) {
      return '<div class="card" data-key="' + esc(t.key) + '">' +
        '<div class="uhead"><span class="name">' + esc(t.title) + '</span>' +
        (t.custom ? '<span class="pill" style="color:var(--accent)">изменено</span>' : '<span class="pill">стандарт</span>') + '</div>' +
        (t.vars ? '<div style="font-size:12px;color:var(--muted);margin:4px 0">Переменные: ' + esc(t.vars) + '</div>' : '') +
        '<textarea data-ta="1">' + esc(t.text) + '</textarea>' +
        '<div class="row" style="margin-top:8px">' +
        '<button class="btn primary sm" data-act="save">Сохранить</button>' +
        '<button class="btn sm" data-act="reset">Сбросить</button></div></div>';
    }).join('');
  }
  // Куда вставлять premium-эмодзи: последнее поле, где был курсор.
  document.getElementById('bt-list').addEventListener('focusin', function (e) {
    if (e.target.matches('textarea')) lastTextArea = e.target;
  });
  document.getElementById('bt-emoji').addEventListener('click', function (e) {
    var b = e.target.closest('[data-emoji-i]');
    if (!b) return;
    var item = EMOJIS[Number(b.dataset.emojiI)];
    var ta = lastTextArea;
    if (!item || !ta) { toast('Сначала поставьте курсор в текст сообщения', true); return; }
    var marker = '{' + item.emoji + '|' + item.id + '}';
    var at = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
    ta.value = ta.value.slice(0, at) + marker + ta.value.slice(ta.selectionEnd || at);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = at + marker.length;
  });
  document.getElementById('bt-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    var card = b.closest('[data-key]');
    var key = card.getAttribute('data-key');
    var t = TEXTS.find(function (x) { return x.key === key; });
    b.disabled = true;
    try {
      if (b.dataset.act === 'save') {
        var text = card.querySelector('textarea').value;
        var data = await api('/texts/save', { key: key, text: text });
        TEXTS = data.texts || [];
        renderTexts();
        toast('Сообщение сохранено');
      } else if (b.dataset.act === 'reset') {
        if (!confirm('Вернуть сообщение к стандартному тексту?')) { b.disabled = false; return; }
        var d2 = await api('/texts/save', { key: key, text: '' });
        TEXTS = d2.texts || [];
        renderTexts();
        toast('Возвращён стандартный текст');
      }
    } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; }
  });

  /* ── Tasks ── */
  async function loadTasks() {
    var box = document.getElementById('task-list');
    try {
      var data = await api('/tasks');
      box.innerHTML = (data.items || []).map(function (t) {
        return '<div class="card" style="margin-top:8px"><strong>' + esc(t.title) + '</strong><p style="color:var(--muted);font-size:13px">' + esc(t.reward_days) + ' дн. ' + esc(t.reward_plan) + (t.active ? ' · активно' : ' · скрыто') + '</p><button class="btn sm" data-task-id="' + esc(t.id) + '" data-active="' + (t.active ? 'false' : 'true') + '">' + (t.active ? 'Скрыть' : 'Включить') + '</button></div>';
      }).join('') || '<div class="empty">Заданий пока нет.</div>';
    } catch (err) { box.textContent = err.message; }
  }
  document.querySelector('[data-tab="tasks"]').addEventListener('click', loadTasks);
  document.getElementById('task-create').addEventListener('click', async function () {
    var button = this;
    var body = { title:document.getElementById('task-title').value, description:document.getElementById('task-description').value, url:document.getElementById('task-url').value, rewardPlan:document.getElementById('task-plan').value, rewardDays:Number(document.getElementById('task-days').value) };
    button.disabled = true;
    try { await api('/tasks/create',body); document.getElementById('task-title').value=''; document.getElementById('task-description').value=''; document.getElementById('task-url').value=''; await loadTasks(); toast('Задание создано'); }
    catch (err) { toast(err.message,true); } finally { button.disabled=false; }
  });
  document.getElementById('task-list').addEventListener('click', async function (e) {
    var b=e.target.closest('[data-task-id]'); if (!b) return; b.disabled=true;
    try { await api('/tasks/active',{id:b.dataset.taskId,active:b.dataset.active==='true'}); await loadTasks(); } catch(err) { toast(err.message,true); b.disabled=false; }
  });

  /* ── старт ── */
  (async function init() {
    if (!initData) {
      me.textContent = 'нет доступа';
      toast('Откройте панель через бота командой /admin', true);
      document.querySelectorAll('.panel').forEach(function (p) { p.classList.remove('active'); });
      return;
    }
    try {
      await api('/me');
    } catch (err) {
      // Не админ (панель открыта не из чата админа): API вернул 403 — глушим весь интерфейс.
      me.textContent = 'нет доступа';
      document.querySelectorAll('.panel').forEach(function (p) { p.classList.remove('active'); });
      document.querySelectorAll('.tab').forEach(function (t) { t.disabled = true; t.style.opacity = '.4'; });
      toast('Доступ только для администратора.', true);
      return;
    }
    try {
      await Promise.all([loadPlans(), loadTokenPacks(), loadUsers(), loadTraining(), loadChannels(), loadPromocodes(), loadStars(), loadBotTexts(), loadEmojiPack()]);
    } catch (err) {
      toast(err.message, true);
    }
  })();
})();
