/* base.js — страница «База»: сохранённые карточки + отправка открыток через Telegram Business.
 * Старт — только сохранение карточек; PRO — видно владельцев (owner в data); Ultra —
 * кнопка «собрать макет» → после сборки «отправить открытку» (sendPhoto через
 * business_connection_id бота Fracs, нужен Telegram Premium). Шаблоны сообщений — localStorage. */
(function(){
  var $=function(id){return document.getElementById(id);};
  var esc=window.esc||function(s){return (s==null?'':String(s)).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
  var FEATS=window.FRACS_FEATURES||[];
  var hasUltra=function(){return FEATS.indexOf('business')>=0||FEATS.indexOf('fracs_ai')>=0||FEATS.indexOf('ai')>=0;};
  var hasOwners=function(){return FEATS.indexOf('owners')>=0;};

  var css=document.createElement('style');
  css.textContent=[
    '.base-side{padding:14px;display:flex;flex-direction:column;gap:14px;overflow-y:auto}',
    '.base-side h3{margin:0 0 6px;font-size:12px;color:#94a3b8;text-transform:uppercase;letter-spacing:.04em}',
    '.base-side .box{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:10px}',
    '.base-side .btn{display:inline-block;padding:8px 14px;border-radius:6px;background:#2563eb;color:#fff;border:none;cursor:pointer;font-size:13px;font-weight:600}',
    '.base-side .btn.ghost{background:rgba(255,255,255,.06);color:#e2e8f0}',
    '.base-side .hint{font-size:12px;color:#94a3b8;line-height:1.5;margin-top:8px}',
    '.base-side .tpl-row{display:flex;gap:6px;margin-bottom:6px}',
    '.base-side .tpl-row textarea{flex:1;min-height:38px;resize:vertical;background:rgba(0,0,0,.2);border:1px solid rgba(255,255,255,.1);border-radius:4px;color:#e2e8f0;padding:6px;font-size:12px;font-family:inherit}',
    '.base-side .tpl-row button{flex:0 0 auto;background:rgba(255,255,255,.06);color:#94a3b8;border:none;border-radius:4px;padding:0 10px;cursor:pointer;font-size:16px}',
    '.tg-bs-state{font-size:13px;line-height:1.5}',
    '.tg-bs-state .ok{color:#34d399;font-weight:600}',
    '.tg-bs-state .bad{color:#f87171;font-weight:600}',
    '.base-main{padding:14px;overflow-y:auto;height:100%}',
    '.base-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px}',
    '.base-card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:5px}',
    '.base-card h4{margin:0;font-size:15px;color:#e2e8f0;line-height:1.3}',
    '.base-card .meta{font-size:12px;color:#94a3b8;line-height:1.4}',
    '.base-card .owner{font-size:12px;color:#34d399}',
    '.base-card .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}',
    '.base-card .acts button{padding:6px 10px;border-radius:5px;border:none;cursor:pointer;font-size:12px;font-weight:600}',
    '.base-card .mk{background:#2563eb;color:#fff}',
    '.base-card .send{background:#16a34a;color:#fff}',
    '.base-card .del{background:rgba(255,255,255,.06);color:#f87171}',
    '.base-empty{text-align:center;padding:50px 20px;color:#94a3b8;font-size:14px}',
    '.send-modal{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px}',
    '.send-modal .box{background:#1e293b;border-radius:10px;padding:20px;max-width:440px;width:100%;color:#e2e8f0}',
    '.send-modal h3{margin:0 0 12px;font-size:16px}',
    '.send-modal label{display:block;font-size:12px;color:#94a3b8;margin:10px 0 4px}',
    '.send-modal input,.send-modal select,.send-modal textarea{width:100%;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.12);border-radius:5px;color:#e2e8f0;padding:8px;font-size:13px;font-family:inherit;box-sizing:border-box}',
    '.send-modal textarea{min-height:74px;resize:vertical}',
    '.send-modal .acts{display:flex;gap:8px;margin-top:14px;justify-content:flex-end}',
    '.send-modal .acts button{padding:8px 16px;border-radius:6px;border:none;cursor:pointer;font-weight:600;font-size:13px}',
    '.send-modal .acts .cancel{background:rgba(255,255,255,.06);color:#e2e8f0}',
    '.send-modal .acts .go{background:#16a34a;color:#fff}',
    '.send-modal .err{color:#f87171;font-size:12px;margin-top:8px;min-height:14px}',
    '.toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#1e293b;color:#e2e8f0;padding:10px 18px;border-radius:6px;font-size:13px;z-index:99999;box-shadow:0 4px 12px rgba(0,0,0,.4)}',
    'button.savebtn{background:rgba(37,99,235,.15);color:#93c5fd;border:1px solid rgba(37,99,235,.3);border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11px;font-weight:600}',
    'button.savebtn:hover{background:rgba(37,99,235,.25)}'
  ].join('\n');
  document.head.appendChild(css);

  var TPL_KEY='base_msg_templates';
  function loadTpl(){try{return JSON.parse(localStorage.getItem(TPL_KEY)||'')||[]}catch(e){return [];}}
  function saveTpl(a){localStorage.setItem(TPL_KEY,JSON.stringify(a||[]));}
  function ensureTpl(){var a=loadTpl();if(!a.length)a=['Здравствуйте! Сделали для вас сайт-визитку — открытка с QR внутри, открывает видеообзор.'];saveTpl(a);return a;}

  function toast(msg){var t=document.createElement('div');t.className='toast';t.textContent=msg;document.body.appendChild(t);setTimeout(function(){t.remove();},2600);}

  var sideEl=null, mainEl=null, loaded=false;

  function buildSide(){
    if(!sideEl)return;
    sideEl.className='base-side';
    var ultra=hasUltra();
    sideEl.innerHTML=
      '<div class="box">'+
        '<button class="btn" id="baseRefresh">↻ Обновить базу</button>'+
        '<div class="hint">Карточки сохраняйте кнопкой «в Базу» в результатах парсинга. '+
        (hasOwners()?'На вашем тарифе видна информация о владельцах.':'На тарифе PRO будет видна информация о владельцах после парсинга.')+'</div>'+
      '</div>'+
      '<div>'+
        '<h3>Telegram Business</h3>'+
        '<div class="box"><div class="tg-bs-state" id="bsState">Загрузка…</div></div>'+
      '</div>'+
      (ultra?
        '<div>'+
          '<h3>Шаблоны сообщений</h3>'+
          '<div class="box" id="tplBox"></div>'+
          '<div class="hint">Подставляйте {company} — заменится на название. Один шаблон — одно поле.</div>'+
        '</div>':'');
    var ref=$('baseRefresh'); if(ref)ref.onclick=function(){load();};
    renderTpl();
    loadBsState();
  }

  function renderTpl(){
    var box=$('tplBox'); if(!box)return;
    var tpls=ensureTpl();
    box.innerHTML=tpls.map(function(t,i){
      return '<div class="tpl-row"><textarea data-i="'+i+'">'+esc(t)+'</textarea><button data-del="'+i+'" title="Удалить">×</button></div>';
    }).join('')+'<button class="btn ghost" id="tplAdd" style="margin-top:6px">+ Добавить</button>';
    box.querySelectorAll('textarea').forEach(function(ta){
      ta.onblur=function(){var i=+ta.getAttribute('data-i');var a=loadTpl();a[i]=ta.value;saveTpl(a);};
    });
    box.querySelectorAll('button[data-del]').forEach(function(b){
      b.onclick=function(){var i=+b.getAttribute('data-del');var a=loadTpl();a.splice(i,1);if(!a.length)a=[''];saveTpl(a);renderTpl();};
    });
    var add=$('tplAdd'); if(add)add.onclick=function(){var a=loadTpl();a.push('');saveTpl(a);renderTpl();};
  }

  function loadBsState(){
    var el=$('bsState'); if(!el)return;
    fetch('/api/business/state').then(function(r){return r.json()}).then(function(d){
      if(!d||!d.ok){el.innerHTML='<span class="bad">Не удалось загрузить статус.</span>';return;}
      var bot=d.botUsername?('@'+d.botUsername):'бота Fracs';
      if(d.connected && d.isPremium){
        el.innerHTML='<span class="ok">✓ Подключено</span> (Premium). Открытки отправляются от вашего имени через '+bot+'.';
      }else if(d.connected && !d.isPremium){
        el.innerHTML='<span class="bad">✗ Нет Premium</span>. Telegram Business требует Telegram Premium. Оформите Premium и переподключите '+bot+' в настройках Telegram → Business.';
      }else{
        el.innerHTML='Не подключено. '+(d.hasUltra?'Откройте Telegram → Настройки → Business → подключите '+bot+' (нужен Telegram Premium).':'Подключение бота доступно на тарифе Ultra.');
      }
    }).catch(function(){el.innerHTML='<span class="bad">Нет связи с сервером.</span>';});
  }

  function load(){
    if(!mainEl)return;
    loaded=true;
    mainEl.className='base-main';
    mainEl.innerHTML='<div class="base-empty">Загрузка базы…</div>';
    fetch('/api/cards').then(function(r){return r.json()}).then(function(d){
      if(!d||!d.ok){mainEl.innerHTML='<div class="base-empty">'+((d&&d.message)||'Не удалось загрузить базу. Проверьте подписку.')+'</div>';return;}
      FEATS=d.features||FEATS;
      window.FRACS_FEATURES=FEATS;
      renderCards(d.cards||[]);
    }).catch(function(){mainEl.innerHTML='<div class="base-empty">Нет связи с сервером.</div>';});
  }

  function renderCards(cards){
    if(!cards.length){mainEl.innerHTML='<div class="base-empty">База пуста.<br><br>Сохраняйте карточки кнопкой «в Базу» в результатах парсинга — они появятся здесь.</div>';return;}
    var ultra=hasUltra();
    var html='<div class="base-grid">'+cards.map(function(c){
      var d=c.data||{}, ow=d.owner||{}, contacts=d.contacts||{};
      var ownerHtml=(hasOwners()&&(ow.name||ow.phone||ow.email))?'<div class="owner">👤 '+esc([ow.name,ow.phone,ow.email].filter(Boolean).join(' · '))+'</div>':'';
      var acts='';
      if(ultra){
        acts=c.postcardBuilt
          ? '<button class="send" data-id="'+esc(c.id)+'" data-name="'+esc(d.name||'')+'">Отправить открытку</button>'
          : '<button class="mk" data-id="'+esc(c.id)+'">Собрать макет</button>';
      }
      acts+='<button class="del" data-del="'+esc(c.id)+'">Удалить</button>';
      var conn=[];
      if(contacts.phone)conn.push(esc(contacts.phone));
      if(contacts.telegram)conn.push('TG '+esc(contacts.telegram));
      if(contacts.email)conn.push(esc(contacts.email));
      return '<div class="base-card">'+
        '<h4>'+esc(d.name||'—')+'</h4>'+
        (d.rubrics&&d.rubrics.length?'<div class="meta">'+esc(d.rubrics.join(' · '))+'</div>':'')+
        (d.address?'<div class="meta">'+esc([d.address,d.city].filter(Boolean).join(', '))+'</div>':'')+
        (conn.length?'<div class="meta">'+conn.join(' · ')+'</div>':'')+
        ownerHtml+
        '<div class="acts">'+acts+'</div>'+
      '</div>';
    }).join('')+'</div>';
    mainEl.innerHTML=html;
    mainEl.querySelectorAll('button[data-id]').forEach(function(b){
      b.onclick=function(){
        var id=b.getAttribute('data-id');
        if(b.className.indexOf('mk')>=0){assembleCard(id);}
        else if(b.className.indexOf('send')>=0){openSendModal(id,b.getAttribute('data-name')||'');}
      };
    });
    mainEl.querySelectorAll('button[data-del]').forEach(function(b){
      b.onclick=function(){delCard(b.getAttribute('data-del'));};
    });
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
    fetch('/api/cards/'+id,{method:'DELETE'}).then(function(r){return r.json()}).then(function(d){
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
  document.addEventListener('click',function(e){
    var btn=e.target.closest && e.target.closest('.rail button[data-tab="base"]');
    if(btn && !loaded){load();}
  });

  // ── Модал отправки открытки ──
  function openSendModal(cardId, name){
    var tpls=ensureTpl();
    var overlay=document.createElement('div'); overlay.className='send-modal';
    overlay.innerHTML='<div class="box">'+
      '<h3>Отправить открытку</h3>'+
      '<label>Кому (@username получателя)</label>'+
      '<input id="smRcpt" placeholder="@username" autocomplete="off">'+
      '<label>Шаблон сообщения</label>'+
      '<select id="smTpl">'+tpls.map(function(t,i){return '<option value="'+i+'">'+esc(t.slice(0,50))+(t.length>50?'…':'')+'</option>';}).join('')+'</select>'+
      '<label>Текст (можно править, {company} → название)</label>'+
      '<textarea id="smMsg"></textarea>'+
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
      if(!r){err.textContent='Укажите получателя (@username).';return;}
      if(!m){err.textContent='Введите сообщение.';return;}
      var goBtn=overlay.querySelector('.go'); goBtn.disabled=true; goBtn.textContent='Отправка…';
      fetch('/api/cards/'+cardId+'/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({recipient:r,message:m})})
        .then(function(res){return res.json()}).then(function(d){
          if(d&&d.ok){overlay.remove();toast('Открытка отправлена');load();}
          else{goBtn.disabled=false;goBtn.textContent='Отправить';err.textContent=(d&&d.message)||(d&&d.error)||'Не удалось отправить.';}
        }).catch(function(){goBtn.disabled=false;goBtn.textContent='Отправить';err.textContent='Нет связи с сервером.';});
    };
    rcpt.focus();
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
