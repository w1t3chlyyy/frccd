/* base.js — страница «База»: сохранённые карточки + настройки Telegram + рассылка открыток.
 * Старт — только сохранение карточек; PRO — видно владельцев (owner в data) и кнопка
 * «собрать макет» (сборка только через СВОЙ AI API-ключ: если он не подключён в
 * AI-Агенте — показываем сообщение об этом); Ultra — то же на встроенном Fracs AI,
 * плюс рассылка открыток владельцам: «Отправить открытку» на карточке и «Разослать
 * владельцам» в шапке Базы — sendPhoto/sendMessage через Chat Automation / Business Bot API
 * (встроенного бота Fracs или собственного бота из @BotFather — БЕЗ подписки Telegram Premium).
 * Получатель — @username или ID чата, откуда было входящее сообщение за последние 24 часа.
 * Шаблоны сообщений — localStorage.
 *
 * ВАЖНО: панель сохраняет классы side-panel / work-panel — по ним переключаются вкладки.
 */
(function(){
  var $=function(id){return document.getElementById(id);};
  var esc=window.esc||function(s){return (s==null?'':String(s)).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
  var safeUrl=function(u){u=(u==null?'':String(u)).trim();return /^https?:\/\//i.test(u)?u:'';};
  var FEATS=window.FRACS_FEATURES||[];
  /* «Собрать макет» — на PRO и Ultra: PRO собирает только через СВОЙ AI API-ключ
     (проверка ключа и сообщение — в aiRunFromCard), Ultra — на встроенном Fracs AI. */
  var hasLayout=function(){return FEATS.indexOf('ai_provider')>=0||FEATS.indexOf('fracs_ai')>=0||FEATS.indexOf('ai')>=0;};
  /* «Отправить открытку» и рассылка через Telegram Business — только Ultra (tg_broadcast). */
  var hasBroadcast=function(){return FEATS.indexOf('tg_broadcast')>=0||FEATS.indexOf('business')>=0;};
  var hasFracsAi=function(){return FEATS.indexOf('fracs_ai')>=0||FEATS.indexOf('ai')>=0;};
  var hasOwners=function(){return FEATS.indexOf('owners')>=0;};

  var ICON={
    db:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/></svg>',
    refresh:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    user:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
    send:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>',
    layout:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>',
    trash:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>'
  };

  var css=document.createElement('style');
  css.textContent=[
    '/* ── База: боковая панель ── */',
    '.base-side{padding:16px;padding-bottom:16px;flex-direction:column;gap:14px;overflow-y:auto}',
    '.base-side .tab-pill{margin-bottom:2px}',
    '.base-side h3{margin:0 0 2px;font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}',
    '.base-side .box{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:9px}',
    '.base-side .box-title{font-size:12.5px;font-weight:650;color:var(--text)}',
    '.base-side .btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:11px 14px;border-radius:10px;background:var(--primary);color:#fff;border:none;cursor:pointer;font:inherit;font-size:13.5px;font-weight:650;transition:background .15s}',
    '.base-side .btn:hover{background:var(--primary-dark)}',
    '.base-side .btn.ghost{background:var(--surface2);color:var(--text);border:1px solid var(--line)}',
    '.base-side .btn.ghost:hover{background:var(--surface3)}',
    '.base-side .btn svg{width:15px;height:15px}',
    '.base-side .hint{font-size:12px;color:var(--muted);line-height:1.5}',
    '.base-side .field{display:flex;flex-direction:column;gap:5px}',
    '.base-side .field span{font-size:12px;color:var(--muted)}',
    '.base-side select{width:100%;font:inherit;background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:10px;padding:9px 11px;color:var(--text);outline:none}',
    '.base-side select:focus{border-color:var(--primary);box-shadow:0 0 0 4px rgba(242,101,34,.16)}',
    '.base-side select option{background:#111111;color:var(--text)}',
    '.base-side .tpl-row{display:flex;gap:6px;margin-bottom:6px}',
    '.base-side .tpl-row textarea{flex:1;min-height:74px;resize:vertical;background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:8px;color:var(--text);padding:7px 9px;font:inherit;font-size:12.5px;line-height:1.4}',
    '.base-side .tpl-row textarea:focus{border-color:var(--primary);box-shadow:0 0 0 4px rgba(242,101,34,.16);outline:none}',
    '.base-side .tpl-row button{flex:0 0 auto;width:30px;background:var(--surface2);color:var(--muted);border:1px solid var(--line);border-radius:8px;cursor:pointer;font-size:16px;line-height:1;padding:0}',
    '.base-side .tpl-row button:hover{color:var(--danger);border-color:rgba(248,113,113,.35)}',
    '.tg-bs-state{font-size:12.5px;line-height:1.55;color:var(--muted)}',
    '.tg-bs-state .ok{color:var(--ok);font-weight:600}',
    '.tg-bs-state .bad{color:var(--danger);font-weight:600}',
    '.tg-bs-state .warn{color:var(--warn);font-weight:600}',
    '.tg-bs-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}',
    '.tg-bs-actions button{flex:1 1 auto;padding:7px 10px;border-radius:8px;border:1px solid var(--line);background:var(--surface2);color:var(--text);cursor:pointer;font:inherit;font-size:11.5px;font-weight:600;transition:background .15s}',
    '.tg-bs-actions button:hover{background:var(--surface3)}',
    '.tg-bs-actions button.primary{background:var(--primary);color:#fff;border-color:transparent}',
    '.tg-bs-actions button.primary:hover{background:var(--primary-dark)}',
    '.tg-bs-actions button.danger{color:var(--danger)}',
    '.tg-bs-actions button:disabled{opacity:.5;cursor:not-allowed}',
    '.tg-custom-det{margin-top:8px;border-top:1px dashed var(--line);padding-top:8px}',
    '.tg-custom-det summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--text);list-style:none}',
    '.tg-custom-det summary::-webkit-details-marker{display:none}',
    '.tg-custom-det input[type=password]{width:100%;margin-top:7px;background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:8px;color:var(--text);padding:8px 9px;font:inherit;font-size:12px;box-sizing:border-box;outline:none}',
    '.tg-custom-det input[type=password]:focus{border-color:var(--primary);box-shadow:0 0 0 3px rgba(242,101,34,.16)}',
    '.tg-bs-steps{margin:6px 0 0;padding-left:16px;font-size:11.5px;color:var(--muted);line-height:1.45}',
    '.tg-bs-msg{margin-top:6px;font-size:11.5px;line-height:1.4}',
    '.tg-bs-msg.ok{color:var(--ok)}',
    '.tg-bs-msg.bad{color:var(--danger)}',

    '/* ── База: основная область ── */',
    '.base-main{padding:0}',
    '.base-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:2px}',
    '.base-head h2{margin:0;font-size:22px;font-weight:700;letter-spacing:-.02em;color:var(--text)}',
    '.base-head p{margin:4px 0 0;font-size:13px;color:var(--muted)}',
    '.base-tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '.base-count{font-size:13px;color:var(--muted);white-space:nowrap}',
    '#baseSearch{width:min(280px,100%);padding:9px 13px;border:1px solid var(--line);border-radius:999px;background:rgba(0,0,0,.25);color:var(--text);font:inherit;font-size:13px;outline:none}',
    '#baseSearch:focus{border-color:var(--primary);box-shadow:0 0 0 4px rgba(242,101,34,.16)}',
    '.base-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}',
    '.base-card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px;box-shadow:var(--shadow);display:flex;flex-direction:column;gap:6px;transition:transform .12s,border-color .12s}',
    '.base-card:hover{transform:translateY(-2px);border-color:rgba(255,255,255,.22)}',
    '.base-card h4{margin:0;font-size:15.5px;font-weight:650;color:var(--text);line-height:1.3}',
    '.base-card .rubrics{font-size:12.5px;color:var(--primary);font-weight:500}',
    '.base-card .meta{font-size:12.5px;color:var(--muted);line-height:1.45}',
    '.base-card .owner-btn{display:inline-flex;align-items:center;gap:6px;margin-top:3px;align-self:flex-start;padding:6px 10px;border-radius:9px;background:rgba(74,222,128,.10);color:var(--ok);border:1px solid rgba(74,222,128,.30);cursor:pointer;font:inherit;font-size:12px;font-weight:600;text-align:left;max-width:100%}',
    '.base-card .owner-btn:hover{background:rgba(74,222,128,.18);border-color:rgba(74,222,128,.5)}',
    '.base-card .owner-btn svg{width:13px;height:13px;flex:none}',
    '.base-card .owner-btn span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.base-card .acts a.lnk{display:inline-flex;align-items:center;padding:7px 12px;border-radius:9px;font:inherit;font-size:12px;font-weight:650;text-decoration:none;border:1px solid var(--line);background:var(--surface2);color:var(--text);transition:filter .12s,background .15s,border-color .15s}',
    '.base-card .acts a.lnk:hover{filter:brightness(1.3)}',
    '.base-card .acts a.lnk.gis{color:var(--primary);border-color:rgba(242,101,34,.4);background:rgba(242,101,34,.10)}',
    '.base-card .acts a.lnk.ya{color:#ff5c5c;border-color:rgba(255,92,92,.30);background:rgba(255,92,92,.08)}',
    'button.savebtn:disabled{opacity:.4;cursor:not-allowed;filter:grayscale(.5)}',
    '.owner-modal .orow{display:flex;gap:10px;align-items:baseline;padding:8px 0;border-bottom:1px dashed var(--line);font-size:13.5px}',
    '.owner-modal .orow:last-of-type{border-bottom:none}',
    '.owner-modal .orow .k{flex:0 0 96px;color:var(--muted);font-size:12px}',
    '.owner-modal .orow .v{color:var(--text);word-break:break-word}',
    '.owner-modal .orow a{color:var(--primary);text-decoration:none}',
    '.owner-modal .orow a:hover{text-decoration:underline}',
    '.base-card .acts{display:flex;gap:7px;flex-wrap:wrap;margin-top:8px;padding-top:10px;border-top:1px dashed var(--line)}',
    '.base-card .acts button{display:inline-flex;align-items:center;gap:5px;padding:7px 12px;border-radius:9px;border:1px solid transparent;cursor:pointer;font:inherit;font-size:12px;font-weight:650;transition:filter .12s,background .15s,border-color .15s}',
    '.base-card .acts button svg{width:13px;height:13px}',
    '.base-card .mk{background:rgba(242,101,34,.14);color:var(--primary);border-color:rgba(242,101,34,.4)}',
    '.base-card .mk:hover{background:var(--primary);color:#fff;border-color:transparent}',
    '.base-card .send{background:var(--primary);color:#fff;border-color:transparent}',
    '.base-card .send:hover{background:var(--primary-dark)}',
    '.base-card .del{background:var(--surface2);color:var(--danger);border-color:var(--line)}',
    '.base-card .del:hover{background:rgba(248,113,113,.12);border-color:rgba(248,113,113,.3)}',
    '.base-empty{text-align:center;padding:60px 20px;color:var(--muted);font-size:14px;line-height:1.65}',
    '.base-empty .big{display:flex;align-items:center;justify-content:center;margin-bottom:10px}',
    '.base-empty .big svg{width:56px;height:56px;opacity:.45}',

    '/* ── Модал отправки открытки ── */',
    '.send-modal{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px}',
    '.send-modal .box{background:var(--surface2);border:1px solid var(--line);border-radius:20px;padding:22px;max-width:440px;width:100%;color:var(--text);box-shadow:0 24px 70px rgba(0,0,0,.5)}',
    '.send-modal h3{margin:0 0 14px;font-size:18px;font-weight:700;color:var(--text)}',
    '.send-modal label{display:block;font-size:12px;color:var(--muted);margin:10px 0 4px}',
    '.send-modal input,.send-modal select,.send-modal textarea{width:100%;background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:8px;color:var(--text);padding:8px 10px;font:inherit;font-size:13px;box-sizing:border-box;outline:none}',
    '.send-modal input:focus,.send-modal select:focus,.send-modal textarea:focus{border-color:var(--primary);box-shadow:0 0 0 4px rgba(242,101,34,.16)}',
    '.send-modal select option{background:#111111;color:var(--text)}',
    '.send-modal textarea{min-height:84px;resize:vertical}',
    '.send-modal .acts{display:flex;gap:8px;margin-top:14px;justify-content:flex-end}',
    '.send-modal .acts button{padding:9px 18px;border-radius:9px;border:1px solid transparent;cursor:pointer;font:inherit;font-weight:650;font-size:13px}',
    '.send-modal .acts .cancel{background:var(--surface3);color:var(--text)}',
    '.send-modal .acts .cancel:hover{filter:brightness(1.15)}',
    '.send-modal .acts .go{background:var(--primary);color:#fff}',
    '.send-modal .acts .go:hover{background:var(--primary-dark)}',
    '.send-modal .err{color:var(--danger);font-size:12px;margin-top:8px;min-height:14px}',

    '/* ── Тост ── */',
    '.toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:var(--surface3);border:1px solid var(--line);color:var(--text);padding:11px 18px;border-radius:999px;font-size:13px;z-index:99999;box-shadow:0 12px 32px rgba(0,0,0,.45)}',

    '/* ── Массовая рассылка владельцам (Ultra) ── */',
    '.base-tools button.bulk{display:inline-flex;align-items:center;padding:8px 14px;border-radius:999px;border:1px solid rgba(242,101,34,.4);background:rgba(242,101,34,.10);color:var(--primary);cursor:pointer;font:inherit;font-size:12.5px;font-weight:650;transition:background .15s}',
    '.base-tools button.bulk:hover{background:var(--primary);color:#fff;border-color:transparent}',
    '.send-modal .bulk-report{margin-top:10px;display:flex;flex-direction:column;gap:6px}',
    '.send-modal .bulk-report:empty{display:none}',
    '.send-modal .bulk-report .rr{font-size:13.5px;font-weight:650}',
    '.send-modal .bulk-report .rr.ok{color:var(--ok)}',
    '.send-modal .bulk-report .rr.bad{color:var(--danger)}',
    '.send-modal .bulk-report .rlist{max-height:180px;overflow:auto;font-size:12px;color:var(--muted);line-height:1.5;border:1px solid var(--line);border-radius:8px;padding:8px 10px}',
    '.send-modal .bulk-report .rlist b{color:var(--text);font-weight:600}',

    '/* ── Кнопка «в Базу» в карточках парсинга ── */',
    'button.savebtn{background:rgba(242,101,34,.14);color:var(--primary);border:1px solid rgba(242,101,34,.35);border-radius:8px;padding:6px 11px;cursor:pointer;font:inherit;font-size:11.5px;font-weight:650}',
    'button.savebtn:hover{background:var(--primary);color:#fff;border-color:transparent}'
  ].join('\n');
  document.head.appendChild(css);

  var TPL_KEY='base_msg_templates';
  function loadTpl(){try{return JSON.parse(localStorage.getItem(TPL_KEY)||'')||[]}catch(e){return [];}}
  function saveTpl(a){localStorage.setItem(TPL_KEY,JSON.stringify(a||[]));}
  function ensureTpl(){var a=loadTpl();if(!a.length)a=['Здравствуйте! Сделали для вас сайт-визитку — открытка с QR внутри, открывает видеообзор.'];saveTpl(a);return a;}

  function toast(msg){var t=document.createElement('div');t.className='toast';t.textContent=msg;document.body.appendChild(t);setTimeout(function(){t.remove();},2600);}

  var sideEl=null, mainEl=null, allCards=[], searchTerm='';

  function plural(n){
    var n10=n%10, n100=n%100;
    if(n10===1&&n100!==11)return 'карточка';
    if(n10>=2&&n10<=4&&(n100<12||n100>14))return 'карточки';
    return 'карточек';
  }

  function buildSide(){
    if(!sideEl)return;
    FEATS=window.FRACS_FEATURES||FEATS||[];
    /* Класс side-panel обязателен: по нему переключаются вкладки. */
    sideEl.className='side-panel base-side';
    sideEl.innerHTML=
      '<span class="tab-pill">'+ICON.db+'База</span>'+
      '<div class="box">'+
        '<button class="btn" id="baseRefresh">'+ICON.refresh+'Обновить базу</button>'+
        '<div class="hint">Карточки сохраняйте кнопкой «в Базу» в результатах парсинга. '+
        (hasOwners()?'На вашем тарифе видна информация о владельцах.':'Информация о владельцах доступна на тарифах PRO и Ultra.')+'</div>'+
      '</div>'+
      '<div class="base-sec">'+
        '<h3>Telegram</h3>'+
        '<div class="box"><div class="box-title">Бот для рассылки (без Premium)</div><div class="tg-bs-state" id="bsState">Загрузка…</div></div>'+
        '<label class="field"><span>Открывать в</span>'+
          '<select id="baseWaMode"><option value="web">Telegram Web (в браузере)</option><option value="app">Приложение (t.me)</option></select></label>'+
        '<div class="box"><div class="box-title">Шаблоны сообщений</div><div id="tplBox"></div>'+
          '<div class="hint">Подставляйте {company} — заменится на название. Один шаблон — одно поле.</div></div>'+
      '</div>';
    var ref=$('baseRefresh'); if(ref)ref.onclick=function(){load();};
    var mode=$('baseWaMode');
    if(mode){
      try{var m=localStorage.getItem('wa_mode'); if(m)mode.value=m;}catch(e){}
      mode.onchange=function(){
        try{localStorage.setItem('wa_mode',mode.value);}catch(e){}
        var w=document.getElementById('waMode'); if(w)w.value=mode.value;
      };
    }
    renderTpl();
    loadBsState();
  }

  function renderTpl(){
    var box=$('tplBox'); if(!box)return;
    var tpls=ensureTpl();
    box.innerHTML=tpls.map(function(t,i){
      return '<div class="tpl-row"><textarea data-i="'+i+'" placeholder="Текст сообщения…">'+esc(t)+'</textarea><button type="button" data-del="'+i+'" title="Удалить">×</button></div>';
    }).join('')+'<button type="button" class="btn ghost" id="tplAdd">+ Добавить</button>';
    box.querySelectorAll('textarea').forEach(function(ta){
      ta.onblur=function(){var i=+ta.getAttribute('data-i');var a=loadTpl();a[i]=ta.value;saveTpl(a);};
      var grow=function(){ta.style.height='auto';ta.style.height=Math.max(74,ta.scrollHeight+4)+'px';};
      ta.addEventListener('input',grow);
      grow();
      if(window.requestAnimationFrame)requestAnimationFrame(grow);
    });
    box.querySelectorAll('button[data-del]').forEach(function(b){
      b.onclick=function(){var i=+b.getAttribute('data-del');var a=loadTpl();a.splice(i,1);if(!a.length)a=[''];saveTpl(a);renderTpl();};
    });
    var add=$('tplAdd'); if(add)add.onclick=function(){var a=loadTpl();a.push('');saveTpl(a);renderTpl();};
  }

  function renderBsState(d, noteText, noteOk){
    var el=$('bsState'); if(!el)return;
    var bot=d.botUsername?('@'+esc(d.botUsername)):'бота Fracs';
    var cb=d.customBot||{};
    var html='';
    if(cb.connected){
      var cbMode=cb.isPremium?'Telegram Business':'без Premium · Автоматизация чатов';
      html+='<span class="ok">✓ Свой бот @'+esc(cb.botUsername)+' подключён</span> ('+cbMode+').<br>'+
        'Активных чатов за 24 ч: <b>'+Number(cb.recentChatsCount||0)+'</b>.';
    }else if(d.fracsConnected||(!d.customBot&&d.connected)){
      var modeLabel=d.isPremium?'Telegram Business':'без Premium · Автоматизация чатов';
      html+='<span class="ok">✓ Подключено через '+bot+'</span> ('+modeLabel+').<br>'+
        'Можно отвечать в личных чатах с входящим сообщением за последние 24 часа.';
    }else if(cb.configured){
      html+='<span class="warn">Ожидает привязки в Telegram</span> (@'+esc(cb.botUsername)+').<br>'+
        'Добавьте бота в <b>Настройки → Автоматизация чатов</b> (или Telegram Business → Чат-боты) и нажмите «Проверить связь».';
    }else{
      html+='Не подключено. '+(d.hasUltra
        ?'<b>Telegram Premium не нужен:</b> подключите '+bot+' или своего бота из @BotFather в <b>Настройки → Автоматизация чатов</b> (или Telegram Business → Чат-боты) и разрешите личные чаты.'
        :'Подключение бота доступно на тарифе Ultra.');
    }
    html+='<div class="tg-bs-actions">'+
      '<button type="button" id="bsRefreshBtn">Обновить статус</button>'+
      (cb.configured?'<button type="button" id="bsSyncBtn">Проверить связь</button>':'')+
    '</div>';
    if(d.hasUltra){
      html+='<details class="tg-custom-det"'+(cb.configured?' open':'')+'>'+
        '<summary>'+(cb.configured?('Свой бот: @'+esc(cb.botUsername)+' ('+esc(cb.tokenMasked||'сохранён')+')'):'▸ Подключить своего бота (@BotFather)')+'</summary>'+
        '<ol class="tg-bs-steps">'+
          '<li>В <b>@BotFather</b> → /mybots → Bot Settings → <b>Business Mode → Turn On</b>.</li>'+
          '<li>В Telegram → <b>Настройки → Автоматизация чатов</b> (или Telegram Business → Чат-боты) добавьте бота.</li>'+
          '<li>Вставьте токен ниже — он хранится только на вашем компьютере.</li>'+
        '</ol>'+
        '<input type="password" id="bsCustomToken" placeholder="123456789:ABC… (токен из @BotFather)" autocomplete="off" spellcheck="false">'+
        '<div class="tg-bs-actions">'+
          '<button type="button" class="primary" id="bsCustomSave">'+(cb.configured?'Обновить токен':'Подключить бота')+'</button>'+
          (cb.configured?'<button type="button" class="danger" id="bsCustomDel">Отключить</button>':'')+
        '</div>'+
      '</details>';
    }
    if(noteText){
      html+='<div class="tg-bs-msg '+(noteOk?'ok':'bad')+'">'+esc(noteText)+'</div>';
    }
    el.innerHTML=html;

    var refBtn=$('bsRefreshBtn');
    if(refBtn)refBtn.onclick=function(){loadBsState();};

    var syncBtn=$('bsSyncBtn');
    if(syncBtn)syncBtn.onclick=function(){
      syncBtn.disabled=true; syncBtn.textContent='Проверка…';
      fetch('/api/business/custom-bot/sync',{method:'POST'})
        .then(function(r){return r.json()})
        .then(function(res){
          var merged=Object.assign({},d,{customBot:res.customBot||cb,connected:Boolean(d.fracsConnected||(res.customBot&&res.customBot.connected))});
          renderBsState(merged,res.message||(res.ok?'Связь обновлена.':'Не удалось проверить связь.'),Boolean(res.ok));
        })
        .catch(function(){renderBsState(d,'Нет связи с программой.',false);});
    };

    var saveBtn=$('bsCustomSave');
    if(saveBtn)saveBtn.onclick=function(){
      var inp=$('bsCustomToken');
      var tok=inp?inp.value.trim():'';
      if(!tok){renderBsState(d,'Вставьте токен бота из @BotFather.',false);return;}
      saveBtn.disabled=true; saveBtn.textContent='Подключаю…';
      fetch('/api/business/custom-bot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:tok})})
        .then(function(r){return r.json()})
        .then(function(res){
          if(inp)inp.value='';
          if(!res.ok){renderBsState(d,res.message||'Не удалось подключить бота.',false);return;}
          var merged=Object.assign({},d,{customBot:res.customBot||{},connected:Boolean(d.fracsConnected||(res.customBot&&res.customBot.connected))});
          renderBsState(merged,res.message||'Бот подключён.',true);
        })
        .catch(function(){renderBsState(d,'Нет связи с программой.',false);});
    };

    var delBtn=$('bsCustomDel');
    if(delBtn)delBtn.onclick=function(){
      delBtn.disabled=true;
      fetch('/api/business/custom-bot',{method:'DELETE'})
        .then(function(r){return r.json()})
        .then(function(res){
          var merged=Object.assign({},d,{customBot:res.customBot||{},connected:Boolean(d.fracsConnected)});
          renderBsState(merged,'Свой бот отключён.',true);
        })
        .catch(function(){renderBsState(d,'Не удалось отключить бота.',false);});
    };
  }

  function loadBsState(){
    var el=$('bsState'); if(!el)return;
    fetch('/api/business/state').then(function(r){return r.json()}).then(function(d){
      if(!d||!d.ok){el.innerHTML='<span class="bad">Не удалось загрузить статус.</span>';return;}
      renderBsState(d);
    }).catch(function(){el.innerHTML='<span class="bad">Нет связи с сервером.</span>';});
  }

  function load(){
    if(!mainEl)return;
    FEATS=window.FRACS_FEATURES||FEATS||[];
    /* Класс work-panel обязателен: по нему переключаются вкладки. */
    mainEl.className='work-panel base-main';
    mainEl.innerHTML=renderHead(0)+'<div class="base-empty" id="baseEmpty">Загрузка базы…</div><div class="base-grid" id="baseGrid"></div>';
    var s=$('baseSearch');
    if(s)s.addEventListener('input',function(){searchTerm=this.value;applyFilter();});
    var bb=$('baseBulk'); if(bb)bb.onclick=openBulkModal;
    fetch('/api/cards').then(function(r){return r.json()}).then(function(d){
      if(!d||!d.ok){var e=$('baseEmpty');if(e)e.innerHTML=esc((d&&d.message)||'Не удалось загрузить базу. Проверьте подписку.');return;}
      FEATS=d.features||FEATS;
      window.FRACS_FEATURES=FEATS;
      renderCards(d.cards||[]);
    }).catch(function(){var e=$('baseEmpty');if(e)e.textContent='Нет связи с сервером.';});
  }

  function renderHead(count){
    var bulk=(typeof hasBroadcast==='function'&&hasBroadcast())
      ?'<button type="button" class="bulk" id="baseBulk" title="Отправить открытку/сообщение всем владельцам из Базы">Разослать владельцам</button>':'';
    return '<div class="base-head">'+
      '<div><h2>База</h2><p>Сохранённые карточки'+(hasBroadcast()?' и рассылка открыток через Telegram':'')+'</p></div>'+
      '<div class="base-tools">'+bulk+
      '<span class="base-count" id="baseCount">'+count+' '+plural(count)+'</span>'+
      '<input id="baseSearch" type="search" placeholder="Поиск по базе…" autocomplete="off" value="'+esc(searchTerm||'')+'"></div>'+
    '</div>';
  }

  function renderCards(cards){ allCards=cards||[]; applyFilter(); }

  function cardHtml(c){
    var d=c.data||{}, ow=d.owner||{}, contacts=d.contacts||{};
    /* Владелец — поп-апом: кнопка на карточке открывает окно с полными данными.
       Только на тарифах с фичей owners (PRO и Ultra); на Start данные владельцев скрыты. */
    var hasOwner=Boolean(ow.name||ow.phone||ow.email||ow.inn);
    var ownerHtml=(hasOwner&&hasOwners())
      ? '<button class="owner-btn" data-owner="'+esc(c.id)+'" title="Показать данные владельца">'+ICON.user+
        '<span>Владелец'+(ow.name?(' · '+esc(ow.name)):(' · '+esc(ow.phone||ow.email||ow.inn||'')))+'</span></button>'
      : '';
    /* Кнопки «2ГИС» и «Яндекс» — быстрый просмотр исходных карточек бизнеса.
       «Собрать макет» — PRO и Ultra (на PRO сборка идёт только через свой API-ключ,
       если он не подключён — AI-Агент покажет сообщение). «Отправить открытку» —
       только Ultra (Telegram Business). */
    var acts='', gisHref=safeUrl(d.url), ymapsHref=safeUrl(d.ymaps);
    if(gisHref)acts+='<a class="lnk gis" target="_blank" rel="noopener" href="'+esc(gisHref)+'" title="Открыть карточку в 2ГИС">2ГИС</a>';
    if(ymapsHref)acts+='<a class="lnk ya" target="_blank" rel="noopener" href="'+esc(ymapsHref)+'" title="Открыть карточку на Яндекс Картах">Яндекс</a>';
    if(hasLayout()){
      if(hasBroadcast()&&c.postcardBuilt){
        acts+='<button class="send" data-id="'+esc(c.id)+'" data-name="'+esc(d.name||'')+'">'+ICON.send+'Отправить открытку</button>';
      }else{
        acts+='<button class="mk" data-id="'+esc(c.id)+'" title="AI соберёт макет сайта по этой карточке'
          +(hasFracsAi()?' (Fracs AI)':' — только через ваш собственный API-ключ (Настроить → в AI-Агенте)')+'">'+ICON.layout+'Собрать макет</button>';
      }
    }
    acts+='<button class="del" data-del="'+esc(c.id)+'">'+ICON.trash+'Удалить</button>';
    var conn=[];
    if(contacts.phone)conn.push(esc(contacts.phone));
    if(contacts.telegram)conn.push('TG '+esc(contacts.telegram));
    if(contacts.email)conn.push(esc(contacts.email));
    return '<article class="base-card">'+
      '<h4>'+esc(d.name||'—')+'</h4>'+
      (d.rubrics&&d.rubrics.length?'<div class="rubrics">'+esc(d.rubrics.join(' · '))+'</div>':'')+
      (d.address?'<div class="meta">'+esc([d.address,d.city].filter(Boolean).join(', '))+'</div>':'')+
      (conn.length?'<div class="meta">'+conn.join(' · ')+'</div>':'')+
      ownerHtml+
      '<div class="acts">'+acts+'</div>'+
    '</article>';
  }

  function applyFilter(){
    var grid=$('baseGrid'), empty=$('baseEmpty'), countEl=$('baseCount');
    if(!grid||!empty)return;
    var term=(searchTerm||'').trim().toLowerCase();
    var list=allCards.filter(function(c){
      if(!term)return true;
      var d=c.data||{}, ow=(hasOwners()?d.owner:null)||{}, ct=d.contacts||{};
      var blob=[d.name,d.address,d.city,(d.rubrics||[]).join(' '),ct.phone,ct.telegram,ct.email,ow.name,ow.phone].join(' ').toLowerCase();
      return blob.indexOf(term)>=0;
    });
    grid.innerHTML=list.map(cardHtml).join('');
    if(!allCards.length){
      empty.style.display='block';
      empty.innerHTML='<div class="big">'+ICON.db+'</div>База пуста.<br><br>Сохраняйте карточки кнопкой «в Базу» в результатах парсинга — они появятся здесь.';
    }else if(!list.length){
      empty.style.display='block';
      empty.textContent='Ничего не найдено по запросу.';
    }else{
      empty.style.display='none';
      empty.innerHTML='';
    }
    if(countEl)countEl.textContent=allCards.length+' '+plural(allCards.length);
    wireCards();
  }

  function wireCards(){
    var grid=$('baseGrid'); if(!grid)return;
    grid.querySelectorAll('button[data-id]').forEach(function(b){
      b.onclick=function(){
        var id=b.getAttribute('data-id');
        if(b.classList.contains('mk'))assembleCard(id);
        else if(b.classList.contains('send'))openSendModal(id,b.getAttribute('data-name')||'');
      };
    });
    grid.querySelectorAll('button[data-owner]').forEach(function(b){
      b.onclick=function(){openOwnerModal(b.getAttribute('data-owner'));};
    });
    grid.querySelectorAll('button[data-del]').forEach(function(b){
      b.onclick=function(){delCard(b.getAttribute('data-del'));};
    });
  }

  /* Поп-ап «Владелец»: полные данные из открытых реестров (owner в data карточки). */
  function openOwnerModal(cardId){
    var card=null;
    allCards.forEach(function(x){if(x.id===cardId)card=x;});
    if(!card)return;
    var d=card.data||{}, ow=d.owner||{};
    function row(k,v){return '<div class="orow"><span class="k">'+k+'</span><span class="v">'+v+'</span></div>';}
    var rows='';
    if(ow.name)rows+=row('Имя',esc(ow.name));
    if(ow.role)rows+=row('Должность',esc(ow.role));
    if(ow.inn)rows+=row('ИНН',esc(ow.inn));
    if(ow.phone){var tel=String(ow.phone).replace(/[^+\d]/g,'');rows+=row('Телефон','<a href="tel:'+esc(tel)+'">'+esc(ow.phone)+'</a>');}
    if(ow.email)rows+=row('E-mail','<a href="mailto:'+esc(ow.email)+'">'+esc(ow.email)+'</a>');
    if(ow.source)rows+=row('Источник',esc(ow.source));
    if(!rows)rows=row('','Данные владельца не найдены.');
    var overlay=document.createElement('div');
    overlay.className='send-modal owner-modal';
    overlay.innerHTML='<div class="box"><h3>Владелец — '+esc(d.name||'')+'</h3>'+rows+
      '<div class="acts"><button class="cancel">Закрыть</button></div></div>';
    document.body.appendChild(overlay);
    overlay.addEventListener('click',function(e){if(e.target===overlay)overlay.remove();});
    overlay.querySelector('.cancel').onclick=function(){overlay.remove();};
  }

  function assembleCard(id){
    // В Базе rec уже сохранён на сервере. card.data — это и есть rec в формате результатов
    // парсинга; aiRunFromCard ожидает именно его. cardId передаётся, чтобы после сборки
    // poll-done hook загрузил postcard.png на /api/cards/:id/postcard.
    fetch('/api/cards').then(function(r){return r.json()}).then(function(d){
      if(!d||!d.ok){toast('Не удалось загрузить карточку');return;}
      var card=(d.cards||[]).find(function(c){return c.id===id;});
      if(!card){toast('Карточка не найдена');return;}
      var rec=card.data||{};
      if(window.aiRunFromCard)window.aiRunFromCard(rec, id);
      else toast('AI-Агент недоступен');
    }).catch(function(){toast('Нет связи с сервером');});
  }

  function delCard(id){
    if(!confirm('Удалить карточку из Базы?'))return;
    fetch('/api/cards/'+encodeURIComponent(id),{method:'DELETE'}).then(function(r){return r.json()}).then(function(d){
      if(d&&d.ok){toast('Удалено');load();}else{toast('Не удалось удалить');}
    }).catch(function(){toast('Нет связи');});
  }

  // Обработчик кнопки «в Базу» в результатах парсинга (event delegation).
  // rec кэшируется в window.__recsById в renderCard (index.html).
  document.addEventListener('click',function(e){
    var b=e.target.closest && e.target.closest('.savebtn'); if(!b)return;
    if(b.dataset.busy)return;
    var id=b.getAttribute('data-id');
    var rec=(window.__recsById||{})[id];
    if(!rec){toast('Карточка не найдена');return;}
    b.dataset.busy='1'; b.textContent='Сохраняю…';
    fetch('/api/cards',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:rec})})
      .then(function(r){return r.json()}).then(function(d){
        if(d&&d.ok){b.textContent='✓ В Базе';toast('Сохранено в Базу');}
        else{delete b.dataset.busy;b.textContent='в Базу';toast((d&&d.message)||'Не удалось сохранить');}
      }).catch(function(){delete b.dataset.busy;b.textContent='в Базу';toast('Нет связи');});
  });

  // Загрузка при первом показе таба «База» (rail кнопка).
  function growTemplates(){
    var box=$('tplBox'); if(!box)return;
    box.querySelectorAll('textarea').forEach(function(ta){
      ta.style.height='auto';
      ta.style.height=Math.max(74,ta.scrollHeight+4)+'px';
    });
  }
  document.addEventListener('click',function(e){
    var btn=e.target.closest && e.target.closest('.rail button[data-tab="base"]');
    if(!btn)return;
    // Перерисовываем панель под текущий тариф: на старте features ещё не загрузились.
    if(sideEl)buildSide();
    load();
    setTimeout(growTemplates,0);
  });

  // ── Модал отправки открытки ──
  /* Telegram-контакт из строки: @username или ссылка t.me → '@username'. */
  function tgHandle(raw){
    raw=String(raw||'').trim();
    var m=raw.match(/(?:t\.me|telegram\.me)\/(@?[A-Za-z0-9_]{4,32})(?:[/?#]|$)/i)||raw.match(/^@?([A-Za-z0-9_]{4,32})$/);
    return m?('@'+m[1].replace(/^@/,'')):'';
  }
  /* Получатель для карточки: Telegram из контактов/владельца, иначе телефон (если
     он зарегистрирован в Telegram — Telegram найдёт чат; иначе сервер вернёт ошибку). */
  function recipientOf(card){
    var d=(card&&card.data)||{}, ct=d.contacts||{}, ow=d.owner||{};
    var h=tgHandle(ct.telegram)||tgHandle(ow.telegram);
    if(h)return h;
    var ph=String(ct.phone||ow.phone||'').trim();
    return ph;
  }
  function cardById(id){var r=null;allCards.forEach(function(c){if(c.id===id)r=c;});return r;}

  function openSendModal(cardId, name){
    var tpls=ensureTpl();
    var card=cardById(cardId);
    var prefill=recipientOf(card)||'';
    var overlay=document.createElement('div'); overlay.className='send-modal';
    overlay.innerHTML='<div class="box">'+
      '<h3>Отправить открытку</h3>'+
      '<label>Кому (@username или числовой ID чата)</label>'+
      '<input id="smRcpt" placeholder="@username или ID" autocomplete="off" value="'+esc(prefill)+'">'+
      '<label>Шаблон сообщения</label>'+
      '<select id="smTpl">'+tpls.map(function(t,i){return '<option value="'+i+'">'+esc(t.slice(0,50))+(t.length>50?'…':'')+'</option>';}).join('')+'</select>'+
      '<label>Текст (можно править, {company} → название)</label>'+
      '<textarea id="smMsg"></textarea>'+
      '<div class="hint">Telegram позволяет отвечать только в доступном личном чате с входящим сообщением за последние 24 часа. По номеру найти человека нельзя.</div>'+
      '<div class="acts"><button class="cancel">Отмена</button><button class="go">Отправить</button></div>'+
      '<div class="err" id="smErr"></div>'+
      '</div>';
    document.body.appendChild(overlay);
    var rcpt=overlay.querySelector('#smRcpt'), tpl=overlay.querySelector('#smTpl'),
        msg=overlay.querySelector('#smMsg'), err=overlay.querySelector('#smErr');
    function fillMsg(){var t=tpls[+tpl.value]||'';msg.value=t.replace(/\{company\}/g,name);}
    tpl.onchange=fillMsg; fillMsg();
    overlay.querySelector('.cancel').onclick=function(){overlay.remove();};
    overlay.querySelector('.go').onclick=function(){
      err.textContent='';
      var r=rcpt.value.trim(), m=msg.value.trim();
      if(!r){err.textContent='Укажите @username или числовой ID доступного чата.';return;}
      if(!m){err.textContent='Введите сообщение.';return;}
      var goBtn=overlay.querySelector('.go'); goBtn.disabled=true; goBtn.textContent='Отправка…';
      fetch('/api/cards/'+encodeURIComponent(cardId)+'/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({recipient:r,message:m})})
        .then(function(res){return res.json()}).then(function(d){
          if(d&&d.ok){overlay.remove();toast(d.message||'Открытка отправлена');load();}
          else{goBtn.disabled=false;goBtn.textContent='Отправить';err.textContent=(d&&d.message)||(d&&d.error)||'Не удалось отправить.';}
        }).catch(function(){goBtn.disabled=false;goBtn.textContent='Отправить';err.textContent='Нет связи с сервером.';});
    };
    rcpt.focus();
  }

  /* ── Массовая рассылка владельцам (только Ultra) ──
     Проходим по карточкам Базы с контактом владельца (Telegram или телефон) и шлём
     каждому открытку (если собрана) или сообщение со ссылкой. Ошибки (номер не в
     Telegram, «нельзя написать первым») не прерывают рассылку — попадают в отчёт. */
  function openBulkModal(){
    var tpls=ensureTpl();
    var list=allCards.filter(function(c){return Boolean(recipientOf(c));});
    if(!list.length){toast('В Базе нет карточек с контактом владельца');return;}
    var busy=false;
    var overlay=document.createElement('div'); overlay.className='send-modal';
    overlay.innerHTML='<div class="box">'+
      '<h3>Разослать владельцам</h3>'+
      '<div class="hint">Получателей: <b>'+list.length+'</b> из '+allCards.length+' карточек (у остальных нет Telegram или телефона). Каждому уйдёт открытка, а если макет ещё не собран — сообщение со ссылкой. Только чаты, где собеседник написал вам за последние 24 часа и бот получил сообщение. По номеру телефона Telegram не находит личный чат.</div>'+
      '<label>Шаблон сообщения ({company} → название)</label>'+
      '<select id="smTpl">'+tpls.map(function(t,i){return '<option value="'+i+'">'+esc(t.slice(0,50))+(t.length>50?'…':'')+'</option>';}).join('')+'</select>'+
      '<textarea id="smMsg"></textarea>'+
      '<div class="acts"><button class="cancel">Отмена</button><button class="go">Разослать</button></div>'+
      '<div class="err" id="smErr"></div>'+
      '<div class="bulk-report" id="smReport"></div>'+
      '</div>';
    document.body.appendChild(overlay);
    var tpl=overlay.querySelector('#smTpl'), msg=overlay.querySelector('#smMsg'),
        err=overlay.querySelector('#smErr'), rep=overlay.querySelector('#smReport');
    function fillMsg(){var t=tpls[+tpl.value]||'';msg.value=t;}
    tpl.onchange=fillMsg; fillMsg();
    overlay.querySelector('.cancel').onclick=function(){if(!busy)overlay.remove();};
    overlay.querySelector('.go').onclick=function(){
      if(busy)return;
      var m=msg.value.trim();
      if(!m){err.textContent='Введите сообщение.';return;}
      busy=true;
      var goBtn=overlay.querySelector('.go'), cancelBtn=overlay.querySelector('.cancel');
      goBtn.disabled=true; goBtn.textContent='Отправка…'; cancelBtn.style.display='none';
      var sent=[], failed=[];
      (function next(i){
        if(i>=list.length){
          goBtn.disabled=false; goBtn.textContent='Закрыть'; goBtn.onclick=function(){overlay.remove();}; busy=false;
          var html='<div class="rr ok">Отправлено: '+sent.length+'</div><div class="rr bad">Ошибок: '+failed.length+'</div>';
          if(failed.length)html+='<div class="rlist">'+failed.map(function(f){return '<div><b>'+esc(f.name)+'</b> — '+esc(f.reason)+'</div>';}).join('')+'</div>';
          rep.innerHTML=html;
          load();
          /* Отчёт о рассылке дублируем в бота: итоги + кнопка «Открыть базу» (миниапп). */
          fetch('/api/cards/send-report',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({total:list.length,sent:sent.length,failed:failed})}).then(function(r){return r.json();}).then(function(d){if(!d.reportDelivered && !d.skipped)err.textContent='Итог не удалось отправить в бота; результаты выше.';}).catch(function(){err.textContent='Итог не удалось отправить в бота; результаты выше.';});
          return;
        }
        var c=list[i], d=c.data||{};
        var name=d.name||'без названия';
        goBtn.textContent='Отправка… ('+(i+1)+'/'+list.length+')';
        var tplText=m.replace(/\{company\}/g,name);
        fetch('/api/cards/'+encodeURIComponent(c.id)+'/send',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({recipient:recipientOf(c),message:tplText})})
          .then(function(res){return res.json()}).then(function(r){
            if(r&&r.ok)sent.push(name);
            else failed.push({name:name,reason:(r&&r.message)||(r&&r.error)||'ошибка'});
          }).catch(function(){failed.push({name:name,reason:'Ответ не получен: проверьте диалог перед повторной отправкой'});})
          .then(function(){setTimeout(function(){next(i+1);},700);});   // пауза: Telegram не любит очереди
      })(0);
    };
  }

  function init(){
    sideEl=document.querySelector('.side-panel[data-panel="base"]');
    mainEl=document.querySelector('.work-panel[data-panel="base"]');
    if(sideEl)buildSide();
    // mainEl заполняется лениво при первом показе таба (click handler выше).
  }

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
})();
