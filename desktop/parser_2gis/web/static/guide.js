/* Fracs interactive introduction. Actions are demonstrations, not live operations. */
(function(){
'use strict';
var welcome=document.getElementById('guide-welcome'), shell=document.querySelector('.shell');
if(!welcome||!shell)return;
var start=document.getElementById('guide-start'), skip=document.getElementById('guide-skip'), error=document.getElementById('guide-welcome-error');
var seenKey='fracs-guide-welcome-shown-v1', pendingKey='fracs-guide-after-license-v1';
function get(k){try{return sessionStorage.getItem(k)}catch(e){return null}}
function put(k,v){try{sessionStorage.setItem(k,v)}catch(e){}}
function del(k){try{sessionStorage.removeItem(k)}catch(e){}}
var english=document.documentElement.lang==='en';
if(english){document.getElementById('guide-welcome-title').textContent='Welcome';welcome.querySelector('.guide-welcome-content > p').textContent='Fracs helps you find customers, save leads and work with them. Take a quick tour of the features available in your plan.';start.textContent='How to use the parser';skip.textContent='Continue without a tour'}
var requestId=0;
var wasInert=shell.inert, root=null, steps=[], idx=0, running=false, savedDetails={}, originalTab='parse', resizeTimer;
function lock(){shell.inert=true} function unlock(){shell.inert=wasInert}
function hideWelcome(){welcome.hidden=true}
if(get(seenKey)){hideWelcome()} else {lock()}
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function visible(el){if(!el)return false;var r=el.getBoundingClientRect(),s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0}
function has(f,n){return f.indexOf(n)!==-1}
function makeSteps(f){
 var a=[]; function add(sel,title,text,opts){a.push(Object.assign({sel:sel,title:title,text:text},opts||{}))}
 add('#gen summary','Создадим ссылку','Выберите страну, город и нишу — Fracs соберёт ссылку 2ГИС для поиска клиентов.',{open:'gen'});
 add('#genQuery','Направление поиска','Здесь вводится ниша. Город, район и рубрику можно выбрать выше; затем добавьте ссылки в список.',{detail:'gen'});
 add('#urls','Ссылки для поиска','Можно вставить готовые ссылки 2ГИС: по одной на строку, в том числе для разных городов и ниш.');
 add('#filt summary','Настроим фильтры','Отберите компании по контактам, наличию сайта, рейтингу и отзывам, а также исключите повторы.');
 add('#params summary','Параметры парсинга','По умолчанию собирается до 40 записей; максимум — 50 за один запуск по всем ссылкам.',{open:'params'});
 add('#maxrec','Количество записей','Введите нужный предел от 1 до 50. Программа остановится, когда достигнет общего лимита.',{detail:'params'});
 add('#adv summary','Расширенные настройки','Здесь находятся настройки браузера, скорости, столбцов и сохранения данных.');
 add('#run','Запуск парсинга','После ввода ссылок нажмите «Запустить». Сейчас мы только показываем кнопку — поиск не начнётся.');
 add('#hist summary','История','Завершённые парсинги хранятся здесь; их можно открыть позже.');
 add('#search','Поиск и сортировка','Ищите по результатам, сортируйте их, отмечайте избранное и сохраняйте карточки в базу.');
 add('#dlbar','Выгрузка результатов',has(f,'export_pro')?'Сохраните результаты в HTML, CSV, XLSX или JSON после завершения поиска.':'Сохраните результаты в доступные вашему тарифу HTML или CSV после завершения поиска.');
 add('#yandex','Проверка в Яндекс Картах','После парсинга можно дополнительно искать сайты и телефоны и отфильтровать результаты.');
 if(has(f,'owners'))add('#owners','Поиск владельцев','Найдите информацию о владельцах компаний после парсинга или включите автоматический поиск.');
 if(has(f,'telegram')){
  add('.rail button[data-tab="tg"]','Поиск в Telegram','Здесь можно искать потенциальных клиентов по ключевым фразам в Telegram.',{navigate:'tg'});
  add('#tgPhrase','Ключевые фразы','Введите фразы, которые могут использовать ваши клиенты. Выберите период поиска ниже.');
  if(has(f,'ai_phrases'))add('#tgGen summary','Подбор фраз с ИИ','ИИ поможет подготовить дополнительные поисковые фразы. Сейчас генерация не запускается.');
  add('#tgGo','Запуск поиска','Когда фразы и период готовы, нажмите запуск. В обучении поиск не запускается.');
 }
 if(has(f,'training'))add('.rail button[data-tab="learn"]','Материалы и обучение','В этом разделе доступны уроки и материалы по работе с сервисом.',{navigate:'learn'});
 if(has(f,'ai_provider')||has(f,'fracs_ai')){
  add('.rail button[data-tab="ai"]','AI-Агент','В этом разделе можно работать с ИИ и создавать материалы или сайт.',{navigate:'ai'});
  add('#aiNewChat','Чаты с ИИ','Создавайте отдельные чаты для разных задач и возвращайтесь к предыдущим.');
  add('#aiSiteName','Название макета','Необязательно укажите название, чтобы сформировать ссылку на макет.');
  add('#aiPrompt','Запрос для ИИ','Опишите задачу и нужный результат. Запросы в этом обучении не отправляются.');
  add('#aiAttach','Вложения','При необходимости прикрепите файл к запросу; изображение или текст помогут уточнить задачу.');
  add('#aiSend','Отправка запроса','После подготовки запроса отправьте его этой кнопкой. Готовый макет можно просмотреть и скачать. Сейчас отправки не будет.');
  add('.ai-cfg-link','Настройки ИИ','Здесь подключается доступный провайдер и настраивается агент. Во время обучения настройки не открываются.');
 }
 add('.rail button[data-tab="base"]','База клиентов','Сохраняйте карточки из результатов в базу и возвращайтесь к ним позже.',{navigate:'base'});
 add('#baseSearch','Поиск по базе','Ищите сохранённые карточки и обновляйте список, когда это нужно.');
 add('#tplBox','Шаблоны сообщений','Подготовьте тексты для работы с клиентами; {company} подставит название компании.');
 if(has(f,'tg_broadcast')||has(f,'business')){
  add('#bsState','Бот Telegram (без Premium)','Здесь подключается встроенный бот Fracs или ваш бот из @BotFather. Подписка Telegram Premium больше не нужна — достаточно «Автоматизации чатов» (Business Mode).');
  add('#baseBulk','Рассылка открыток','Подготовьте рассылку владельцам из базы. При обучении сообщения не отправляются.');
 }
 add('.btn-settings','Настройки','Параметры программы и провайдеров ИИ находятся здесь. В обучение переходить не нужно.');
 add('#rail-lic','Лицензия','Здесь можно проверить подписку и срок её действия.');
 if(english){
  var en={
   'Создадим ссылку':['Create a link','Choose a country, city and niche. Fracs will create a 2GIS search link.'],
   'Направление поиска':['Search query','Enter a niche here. Choose a city, district and category above, then add the links to the list.'],
   'Ссылки для поиска':['Search links','Paste 2GIS links, one per line. You can use different cities and niches.'],
   'Настроим фильтры':['Set filters','Filter businesses by contacts, website, rating and reviews, and remove duplicates.'],
   'Параметры парсинга':['Parser settings','The default is 40 records; the maximum is 50 per run across all links.'],
   'Количество записей':['Record limit','Set a limit from 1 to 50. The parser stops once the overall limit is reached.'],
   'Расширенные настройки':['Advanced settings','Configure the browser, speed, columns and data export here.'],
   'Запуск парсинга':['Start parsing','Once your links are ready, press Start. This tour will not start a search.'],
   'История':['History','Completed searches are saved here so you can open them later.'],
   'Поиск и сортировка':['Search and sort','Search and sort results, mark favorites, and save cards to the database.'],
   'Выгрузка результатов':['Export results',has(f,'export_pro')?'Save results as HTML, CSV, XLSX or JSON once parsing is complete.':'Save results as HTML or CSV once parsing is complete.'],
   'Проверка в Яндекс Картах':['Yandex Maps','After parsing, look for websites and phone numbers on Yandex Maps and filter results.'],
   'Поиск владельцев':['Find owners','Find business owners after parsing or enable automatic lookup.'],
   'Поиск в Telegram':['Telegram search','Find potential clients in Telegram by keyword phrases.'],
   'Ключевые фразы':['Keywords','Enter phrases potential customers might use, then choose a search period.'],
   'Подбор фраз с ИИ':['Generate phrases with AI','AI can suggest additional search phrases. This tour will not generate them.'],
   'Запуск поиска':['Start the search','Once the phrases and period are ready, press Start. The tour will not start a search.'],
   'Материалы и обучение':['Learning materials','Find lessons and materials on using the service here.'],
   'AI-Агент':['AI Agent','Use AI here to create content or a website.'],
   'Чаты с ИИ':['AI chats','Create separate chats for different tasks and return to earlier conversations.'],
   'Название макета':['Layout name','Optionally enter a name to create a link to the layout.'],
   'Запрос для ИИ':['Your AI prompt','Describe the task and desired result. This tour will not submit a prompt.'],
   'Вложения':['Attachments','You can attach a file to clarify your request with text or an image.'],
   'Отправка запроса':['Send a prompt','Submit when ready. You can preview and download a finished layout. Nothing is sent during the tour.'],
   'Настройки ИИ':['AI settings','Connect an available provider and configure the agent here. The tour will not open settings.'],
   'База клиентов':['Client database','Save cards from results and return to them later.'],
   'Поиск по базе':['Search the database','Search saved cards and refresh the list when needed.'],
   'Шаблоны сообщений':['Message templates','Prepare messages for clients. {company} inserts the business name.'],
   'Бот Telegram (без Premium)':['Telegram Bot (no Premium)','Connect the built-in Fracs bot or your own @BotFather bot. Telegram Premium is no longer required — use Chat Automation / Business Mode.'],
   'Рассылка открыток':['Send postcards','Prepare a broadcast to owners in your database. No messages are sent during the tour.'],
   'Настройки':['Settings','Program and AI provider settings are here. The tour will not open them.'],
   'Лицензия':['License','Check your subscription and expiration date here.']};
  a.forEach(function(s){if(en[s.title]){s.text=en[s.title][1];s.title=en[s.title][0]}});
 }
 return a;
}
function tab(t){if(t==='base'){var b=document.querySelector('.rail button[data-tab="base"]');if(b)b.click()}else if(window.setTab)window.setTab(t,{guide:true})}
function close(finished){
 if(!running){hideWelcome();unlock();return}
 running=false;window.clearTimeout(resizeTimer);if(root)root.remove();root=null;
 Object.keys(savedDetails).forEach(function(id){var d=document.getElementById(id);if(d)d.open=savedDetails[id]});
 tab(originalTab);unlock(); if(finished){var n=document.createElement('div');n.className='guide-finished';n.textContent=english?'Done! You can now use Fracs.':'Готово! Теперь можно пользоваться Fracs.';n.style.cssText='position:fixed;right:24px;bottom:24px;z-index:9000;background:#222;color:white;border:1px solid #444;border-radius:14px;padding:14px 18px;font:600 13px system-ui;box-shadow:0 8px 30px #0008';document.body.appendChild(n);setTimeout(function(){n.remove()},3500)}
}
function shade(el,x,y,w,h){el.style.left=x+'px';el.style.top=y+'px';el.style.width=Math.max(0,w)+'px';el.style.height=Math.max(0,h)+'px'}
function layout(){
 if(!running||!root)return;
 var step=steps[idx],target=document.querySelector(step.sel);if(!visible(target)){advance();return}
 var r=target.getBoundingClientRect(), W=innerWidth,H=innerHeight,p=3;
 var x=Math.max(0,r.left-p),y=Math.max(0,r.top-p),x2=Math.min(W,r.right+p),y2=Math.min(H,r.bottom+p);
 if(x2<=x||y2<=y){target.scrollIntoView({block:'center',inline:'nearest'});return}
 var masks=root.querySelectorAll('.guide-shade');shade(masks[0],0,0,W,y);shade(masks[1],0,y,x,y2-y);shade(masks[2],x2,y,W-x2,y2-y);shade(masks[3],0,y2,W,H-y2);
 var spot=root.querySelector('.guide-spot');shade(spot,x,y,x2-x,y2-y);
 var msg=root.querySelector('.guide-message'); var mw=msg.offsetWidth,mh=msg.offsetHeight,gap=30,l,t;
 if(W-x2>=mw+gap+10){l=x2+gap;t=(y+y2-mh)/2}
 else if(x>=mw+gap+10){l=x-mw-gap;t=(y+y2-mh)/2}
 else {l=Math.max(12,Math.min((x+x2-mw)/2,W-mw-12));t=(H-y2>=mh+gap)?y2+gap:y-mh-gap}
 l=Math.max(12,Math.min(l,W-mw-12));t=Math.max(12,Math.min(t,H-mh-12));msg.style.left=l+'px';msg.style.top=t+'px';
 var cx=(x+x2)/2,cy=(y+y2)/2, ex=Math.max(l,Math.min(cx,l+mw)),ey=Math.max(t,Math.min(cy,t+mh));
 if(cx>=l&&cx<=l+mw&&cy>=t&&cy<=t+mh){ex=l;ey=t}
 var bx=cx<l?x2:cx>l+mw?x:cx, by=cy<t?y2:cy>t+mh?y:cy;
 var svg=root.querySelector('.guide-pointer');svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.innerHTML='<defs><marker id="guide-arrow" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#ff6b00"/></marker></defs><path d="M '+ex+' '+ey+' L '+bx+' '+by+'" stroke="#ff6b00" stroke-width="2" fill="none" marker-end="url(#guide-arrow)"/>';
}
function showStep(){
 if(!running)return;
 if(idx>=steps.length){close(true);return}
 var s=steps[idx]; if(s.detail){var d=document.getElementById(s.detail);if(d)d.open=true}
 var target=document.querySelector(s.sel);
 if(!visible(target)){idx++;showStep();return}
 target.scrollIntoView({block:'center',inline:'nearest',behavior:'auto'});
 var ducks=['new_nod','new_thinking','new_detective','new_shrug','new_surprised','mini_1'], name=ducks[idx%ducks.length];
 var msg=root.querySelector('.guide-message');msg.innerHTML='<div class="guide-card" role="dialog" aria-label="Guide"><div class="guide-step">'+(english?'STEP ':'ШАГ ')+(idx+1)+(english?' OF ':' ИЗ ')+steps.length+'</div><h2>'+esc(s.title)+'</h2><p>'+esc(s.text)+'</p><p class="guide-hint">'+(english?'Click the highlighted element':'Нажмите на выделенный элемент')+'</p><div class="guide-actions"><button type="button" class="guide-next">'+(english?'Next':'Далее')+'</button><button type="button" class="guide-quit">'+(english?'Skip tour':'Пропустить обучение')+'</button></div></div><picture class="guide-duck"><source media="(prefers-reduced-motion: reduce)" srcset="/static/guide-ducks/'+name+'.png"><img src="/static/guide-ducks/'+name+'.png" data-fox-still="/static/guide-ducks/'+name+'.png" data-fox-motion="/static/guide-ducks/'+name+'.webp" alt="" style="width:100%;height:100%;object-fit:contain"></picture>';
 msg.querySelector('.guide-next').onclick=advance;msg.querySelector('.guide-quit').onclick=function(){close(false)};
 var spot=root.querySelector('.guide-spot');spot.setAttribute('aria-label',(english?'Next: ':'Далее: ')+s.title);spot.onclick=advance;
 requestAnimationFrame(function(){requestAnimationFrame(layout)});
}
function advance(){if(!running)return;var s=steps[idx];if(s.open){var d=document.getElementById(s.open);if(d)d.open=true}if(s.navigate)tab(s.navigate);idx++;showStep()}
function begin(f){
 originalTab=(document.querySelector('.rail button.on[data-tab]')||{}).dataset?.tab||'parse';
 ['gen','params','filt','adv','hist','tgGen'].forEach(function(id){var d=document.getElementById(id);if(d)savedDetails[id]=d.open});
 steps=makeSteps(f);idx=0;running=true;lock();tab('parse');
 root=document.createElement('div');root.id='fracs-guide';root.innerHTML='<div class="guide-shade"></div><div class="guide-shade"></div><div class="guide-shade"></div><div class="guide-shade"></div><svg class="guide-pointer" aria-hidden="true"></svg><button class="guide-spot" type="button"></button><div class="guide-message"></div>';document.body.appendChild(root);showStep();
}
async function startGuide(){
 var req=++requestId; start.disabled=true;error.hidden=true;
 try{
  var response=await fetch('/api/license',{cache:'no-store'});if(!response.ok)throw Error('license');var st=await response.json();if(req!==requestId)return;
  if(st.update_required){hideWelcome();unlock();del(pendingKey);if(window.fracsRefreshLicense)window.fracsRefreshLicense();return}
  if(!st.ok){put(pendingKey,'1');hideWelcome();unlock();if(window.fracsRefreshLicense)window.fracsRefreshLicense();return}
  if(!Array.isArray(st.features))throw Error('features');
  put(seenKey,'1');del(pendingKey);if(window.applyFracsFeatures)window.applyFracsFeatures(st.features);
  if(document.getElementById('fracs-update-modal')){hideWelcome();unlock();return}
  var gate=document.getElementById('lic');if(gate)gate.style.display='none';
  hideWelcome();begin(st.features);
 }catch(e){if(req!==requestId)return;del(pendingKey);welcome.hidden=false;error.textContent=english?'Could not check your available features. Check your connection and try again.':'Не удалось проверить доступные функции. Проверьте соединение и попробуйте ещё раз.';error.hidden=false}finally{start.disabled=false}
}
start.onclick=startGuide;
skip.onclick=function(){requestId++;put(seenKey,'1');del(pendingKey);hideWelcome();unlock()};
if(get(pendingKey))lock();
window.addEventListener('resize',function(){if(running){clearTimeout(resizeTimer);resizeTimer=setTimeout(layout,50)}});
window.addEventListener('scroll',function(){if(running)layout()},true);
document.addEventListener('keydown',function(e){
 if((!welcome.hidden||running)&&e.key==='Escape'){e.preventDefault();if(running)close(false);else skip.click();return}
 if((!welcome.hidden||running)&&e.key==='Tab'){
  var host=running?root:welcome;var buttons=Array.from(host.querySelectorAll('button')).filter(function(b){return !b.disabled&&visible(b)});if(!buttons.length)return;
  var i=buttons.indexOf(document.activeElement);if(i<0||(e.shiftKey&&i===0)||(!e.shiftKey&&i===buttons.length-1)){e.preventDefault();buttons[e.shiftKey?buttons.length-1:0].focus()}
 }
});
function licenseChanged(st){
 if(!st)return;
 if(st.ok && !st.update_required){
  if(get(pendingKey) && !running && !start.disabled){lock();startGuide()}
  else if(!get(seenKey) && !running && !get(pendingKey)){lock();welcome.hidden=false}
  return;
 }
 // Do not let the welcome or a running guide obscure an expired license or update.
 requestId++;hideWelcome();if(running)close(false);else unlock();
}
window.addEventListener('fracs-license-status',function(e){licenseChanged(e.detail)});
if(window.FRACS_LICENSE_STATUS)licenseChanged(window.FRACS_LICENSE_STATUS);
/* A newly required update or expired license always takes priority. */
setInterval(function(){if(!running)return;var lic=document.getElementById('lic'),update=document.getElementById('fracs-update-modal');if((lic&&getComputedStyle(lic).display!=='none')||update)close(false)},1000);
})();
