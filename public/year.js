const tg=window.Telegram?.WebApp, $=s=>document.querySelector(s)
tg?.ready()
tg?.expand()
tg?.setHeaderColor?.('#080808')
const closeYear=()=>tg?.initData?tg.close():location.replace('/app')
$('header button').onclick=closeYear
function notice(text,retry=false){
 $('nav').replaceChildren()
 $('section').textContent=text
 $('footer').innerHTML='<button></button>'
 $('footer button').textContent=retry?'Повторить':'Закрыть'
 $('footer button').onclick=retry?()=>location.reload():closeYear
}
async function start(){
 const expired=()=>notice('Итоги 2026 года завершены')
 if(Date.now()>=Date.parse('2026-12-31T21:00:00Z'))return expired()
 if(!tg?.initData)return notice('Откройте итоги через /start в боте Fracs')
 const r=await fetch('/api/year',{headers:{'x-tg-initdata':tg.initData},cache:'no-store'})
 if(r.status===410)return expired()
 if(r.status===401)return notice('Откройте итоги заново через /start')
 if(!r.ok)throw Error()
 const {owner,values,remaining}=await r.json()
 const until=Date.now()+remaining
 let ended=false
 function check(){
  if(Date.now()<until)return true
  ended=true
  expired()
  return false
 }
 function tick(){if(check())setTimeout(tick,Math.min(86400000,until-Date.now()))}
 tick()
 document.addEventListener('visibilitychange',check)
 const pages=owner?[
 ['base','Поиск Fracs','Найдено заведений'],['team','Сообщество','Пользователи программы'],
 ['app','Развитие Fracs','Выпущено обновлений'],['balance','Финансовый результат','Заработано за год']
 ]:[['base','Твоя база','Сохранённые карточки'],['demo','Твои проекты','Макеты в коллекции'],
 ['bonus','Твои материалы','Открытки в базе'],['publication','Твой хостинг','Опубликованные сайты']]
 let index=0
 function show(i){
  if(ended||!check())return
  index=Math.max(0,i)
  if(index>=pages.length)return closeYear()
  const [art,label,title]=pages[index]
  $('nav').innerHTML=pages.map((_,j)=>j<=index?'<i class="on"></i>':'<i></i>').join('')
  $('section').innerHTML='<figure><img alt=""></figure><article aria-live="polite"><small></small><strong></strong><h1></h1></article>'
  $('img').src='/cabinet-art/'+art+'.webp'
  $('small').textContent='✦  '+label
  $('strong').textContent=values[index].toLocaleString('ru-RU')+(owner&&index===3?' ₽':'')
  $('h1').textContent=title
  $('footer').innerHTML='<button></button>'
  $('footer button').textContent=index===3?'Завершить':'Дальше'
  $('footer button').onclick=()=>show(index+1)
 }
 let x
 $('section').onpointerdown=e=>x=e.clientX
 $('section').onpointerup=e=>show(index+(Math.abs(e.clientX-x)>36?(e.clientX<x?1:-1):(e.clientX<innerWidth*.35?-1:1)))
 show(0)
}
start().catch(()=>notice('Не удалось загрузить итоги',true))
