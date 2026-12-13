import SiteFooter from "../components/site-footer"
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowLeft, MapPin, Menu, X, Send, Plus, Minus, Check, Flame } from 'lucide-react';
import HalftoneFlowHero from './HalftoneFlowHero';

const IMG = {
  maps: '/assets/aistudio/image_27a85a5c.png',
  tg: '/assets/aistudio/image_504e11d1.png',
  shop: '/assets/aistudio/image_5fa4b296.png',
};

/* ───────── базовые элементы ───────── */

const Cta = ({ children, dark = false, href = '/app', external = false }: { children: React.ReactNode; dark?: boolean; href?: string; external?: boolean }) => (
  <a
    href={href}
    {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
    className={`group inline-flex items-center gap-3 rounded-full pl-6 pr-1.5 py-1.5 text-[14px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F26522] ${dark ? 'bg-white hover:bg-[#f1f1f1] text-black' : 'bg-[#F26522] hover:bg-[#e05a1a] text-white'}`}
  >
    {children}
    <span className={`w-9 h-9 rounded-full flex items-center justify-center transition-transform duration-300 group-hover:-rotate-45 ${dark ? 'bg-black text-white' : 'bg-white text-[#F26522]'}`}>
      <ArrowRight className="w-4 h-4" />
    </span>
  </a>
);

const Eyebrow = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-center gap-2.5 text-[12px] sm:text-[13px] font-medium uppercase tracking-[0.16em] text-[#F26522]">
    <span className="w-1.5 h-1.5 rounded-full bg-[#F26522]" />
    {children}
  </p>
);

const SectionHead = ({ eyebrow, line1, line2, aside }: { eyebrow: string; line1: string; line2: string; aside?: string }) => (
  <div className="mb-14 sm:mb-20 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
    <div>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="mt-4 font-heading font-medium tracking-[-0.03em] text-white text-3xl sm:text-4xl lg:text-5xl">
        {line1} <span className="font-serif italic font-normal text-[#F26522]">{line2}</span>
      </h2>
    </div>
    {aside && <p className="max-w-md text-[15px] sm:text-[16px] text-[#8a8a8a] leading-relaxed">{aside}</p>}
  </div>
);

/* ───────── 01 Источники ───────── */

const SOURCES = [
  {
    num: '01',
    tag: 'Карты 2ГИС',
    title: 'Компании без сайта',
    desc: 'Организации с заполненным профилем, адресом и телефоном, но без сайта. Им уже нужны клиенты — предложите сайт, рекламу или продвижение.',
    stat: '150 000+',
    statLabel: 'компаний в базе',
    img: IMG.maps,
  },
  {
    num: '02',
    tag: 'Telegram',
    title: 'Заявки из 350+ чатов',
    desc: 'Живые сообщения людей, которые прямо сейчас ищут разработчика, дизайнера или маркетолога. Фильтруем по ключевым словам и минус-словам.',
    stat: '2 400+',
    statLabel: 'сообщений в день',
    img: IMG.tg,
  },
  {
    num: '03',
    tag: 'Авито',
    title: 'Исполнители и заказчики',
    desc: 'Контакты специалистов и компаний с открытыми номерами телефонов. Готовая база для B2B-предложений и холодного обзвона.',
    stat: 'Скоро',
    statLabel: 'в разработке',
    img: IMG.shop,
    soon: true,
  },
];

function Sources() {
  return (
    <section id="sources" className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead eyebrow="Источники данных" line1="Где мы находим" line2="ваших клиентов" aside="Собираем открытые данные, структурируем и обновляем каждый день." />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
          {SOURCES.map((s) => (
            <article key={s.num} className="fx-card rounded-[32px] p-7 sm:p-9 flex flex-col justify-between relative overflow-hidden group">
              <div>
                <div className="flex items-center justify-between mb-8">
                  <span className="font-mono text-[13px] text-[#F26522]">{s.num}</span>
                  <span className="text-[12px] uppercase tracking-wider text-[#8a8a8a] px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.08]">{s.tag}</span>
                </div>
                <h3 className="font-heading text-2xl sm:text-3xl font-medium text-white mb-3">{s.title}</h3>
                <p className="text-[15px] text-[#8a8a8a] leading-relaxed mb-8">{s.desc}</p>
              </div>
              <div className="pt-6 border-t border-white/[0.08] flex items-baseline justify-between">
                <div>
                  <span className="font-heading text-2xl font-medium text-white">{s.stat}</span>
                  <span className="ml-2 text-[13px] text-[#8a8a8a]">{s.statLabel}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────── 02 Как это работает ───────── */

const STEPS = [
  { num: '01', title: 'Выбираете нишу и город', desc: 'Укажите сферу (например, «автосервисы» или «стоматологии») и нужные города из 80+ доступных.' },
  { num: '02', title: 'Получаете готовую базу', desc: 'Сервис мгновенно выдает контакты с номерами телефонов, адресами и ссылками на соцсети.' },
  { num: '03', title: 'Выгружаете в CSV или CRM', desc: 'Экспортируйте данные в один клик для звонков, рассылок или передачи в отдел продаж.' },
];

function HowItWorks() {
  return (
    <section id="how" className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12 border-t border-white/[0.06]">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead eyebrow="Процесс" line1="Три шага до" line2="первых лидов" aside="Никаких сложных настроек. Зарегистрировались — получили базу." />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
          {STEPS.map((st) => (
            <div key={st.num} className="fx-card rounded-[32px] p-7 sm:p-9 flex flex-col justify-between">
              <div>
                <span className="font-mono text-[13px] text-[#F26522] block mb-8">{st.num}</span>
                <h3 className="font-heading text-2xl font-medium text-white mb-3">{st.title}</h3>
                <p className="text-[15px] text-[#8a8a8a] leading-relaxed">{st.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────── 03 Статистика ───────── */

const STATS = [
  { val: '80+', label: 'городов России', hint: 'Все миллионники и крупные центры' },
  { val: '350+', label: 'Telegram-чатов', hint: 'Непрерывный парсинг сообщений' },
  { val: '15 мин', label: 'обновление данных', hint: 'Свежие лиды каждый день' },
  { val: 'CSV / XLS', label: 'удобный экспорт', hint: 'Готово для любой CRM' },
];

function Stats() {
  return (
    <section className="fx-section py-16 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto fx-card rounded-[40px] p-8 sm:p-14">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-12">
          {STATS.map((s) => (
            <div key={s.label}>
              <p className="font-heading text-3xl sm:text-4xl lg:text-5xl font-medium text-white tracking-tight">{s.val}</p>
              <p className="mt-2 text-[14px] text-white font-medium">{s.label}</p>
              <p className="mt-0.5 text-[12px] text-[#8a8a8a]">{s.hint}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────── 04 Калькулятор ───────── */

const fmt = (n: number) => Math.round(n).toLocaleString('ru-RU');

function Calculator() {
  const [contacts, setContacts] = useState(20);
  const [conv, setConv] = useState(5);
  const [check, setCheck] = useState(30000);

  const deals = Math.max(1, Math.round((contacts * 22 * conv) / 100));
  const rev = deals * check;

  return (
    <section className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12 border-t border-white/[0.06]">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead eyebrow="Окупаемость" line1="Сколько вы заработаете" line2="на одной базе" aside="Посчитайте потенциальный доход при ваших конверсиях и среднем чеке." />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 fx-card rounded-[32px] p-7 sm:p-10 space-y-8">
            <div>
              <div className="flex justify-between text-[14px] mb-3">
                <span className="text-[#8a8a8a]">Контактов в день</span>
                <span className="text-white font-mono font-medium">{contacts} шт.</span>
              </div>
              <input type="range" min="5" max="100" step="5" value={contacts} onChange={(e) => setContacts(+e.target.value)} className="w-full accent-[#F26522]" />
            </div>
            <div>
              <div className="flex justify-between text-[14px] mb-3">
                <span className="text-[#8a8a8a]">Конверсия в оплату</span>
                <span className="text-white font-mono font-medium">{conv}%</span>
              </div>
              <input type="range" min="1" max="20" step="1" value={conv} onChange={(e) => setConv(+e.target.value)} className="w-full accent-[#F26522]" />
            </div>
            <div>
              <div className="flex justify-between text-[14px] mb-3">
                <span className="text-[#8a8a8a]">Средний чек услуги</span>
                <span className="text-white font-mono font-medium">{fmt(check)} ₽</span>
              </div>
              <input type="range" min="5000" max="150000" step="5000" value={check} onChange={(e) => setCheck(+e.target.value)} className="w-full accent-[#F26522]" />
            </div>
          </div>
          <div className="lg:col-span-5 fx-card rounded-[32px] p-7 sm:p-10 flex flex-col justify-between h-full">
            <div>
              <p className="text-[13px] text-[#8a8a8a] uppercase tracking-wider mb-2">Прогноз на месяц</p>
              <p className="font-heading text-4xl sm:text-5xl font-medium text-white">{fmt(rev)} ₽</p>
              <p className="mt-2 text-[14px] text-[#8a8a8a]">≈ {deals} закрытых сделок при работе 22 дня в месяц</p>
            </div>
            <div className="pt-8 mt-8 border-t border-white/[0.08]">
              <Cta>Получить базу</Cta>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────── 05 Тарифы и Обучение ───────── */

interface Plan {
  id: string;
  title: string;
  priceRub: number;
  days: number;
  badge?: string;
  features?: string[];
}

interface SiteConfig {
  plans?: Plan[];
  education?: Array<{ id: string; title: string }>;
}

async function loadSiteConfig(): Promise<SiteConfig> {
  const r = await fetch('/api/config');
  if (!r.ok) throw new Error('config failed');
  return r.json();
}

const NEW_FEATURES: [string, string][] = [
  ['gis', 'База 2ГИС'],
  ['tg', 'Парсинг Telegram-чатов'],
  ['csv', 'Экспорт CSV / Excel'],
  ['api', 'API доступ'],
];

const LOCKED_LABEL: Record<string, string> = {
  api: 'API доступ',
};

const RAIL_PANEL = 'w-full shrink-0 flex items-center justify-center';

const PLAN_SUB: Record<string, string> = { start: 'Карты и Telegram', pro: 'Для отдела продаж', ultra: 'Всё включено' };

function planRows(plans: Plan[], i: number): { text: string; on: boolean }[] {
  const feats = plans[i].features ?? [];
  const prev = i > 0 ? plans[i - 1].features ?? [] : [];
  const rows: { text: string; on: boolean }[] = i === 0
    ? [{ text: 'Контакты компаний и людей', on: true }, { text: 'Выгрузка CSV и HTML', on: true }]
    : [{ text: `Всё из ${plans[i - 1].title}`, on: true }];
  NEW_FEATURES.forEach(([code, label]) => { if (feats.includes(code) && !prev.includes(code)) rows.push({ text: label, on: true }); });
  if (i === 0) Object.entries(LOCKED_LABEL).forEach(([code, label]) => { if (!feats.includes(code)) rows.push({ text: label, on: false }); });
  return rows;
}

function Pricing({ rail = false }: { rail?: boolean }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    loadSiteConfig()
      .then((j) => { setPlans(j.plans || []); setState('ok'); })
      .catch(() => setState('error'));
  }, []);
  return (
    <section id={rail ? undefined : 'pricing'} className={rail ? RAIL_PANEL : 'fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12'}>
      <div data-rail-inner className="w-full max-w-[1320px] mx-auto" style={rail ? { transform: 'scale(var(--rail-scale, 1))' } : undefined}>
        <SectionHead eyebrow="Тарифы" line1="Одна подписка —" line2="все контакты" aside="Цены и состав — те же, что в личном кабинете." />
        <div className="grid grid-cols-1 gap-6 lg:gap-8 md:grid-cols-3 items-stretch">
          {plans.map((p, i) => {
            const hot = p.id === 'pro';
            const sub = PLAN_SUB[p.id] ?? p.badge ?? '';
            return (
              <article key={p.id} className={`relative min-w-0 rounded-[32px] lg:rounded-[40px] p-7 sm:p-9 flex flex-col ${hot ? 'fx-card-hot' : 'fx-card'}`}>
                {hot && <span className="absolute top-7 right-7 rounded-full bg-[#F26522]/15 px-3 py-1 text-[12px] text-[#F26522]">Популярный</span>}
                <h3 className="font-heading font-medium text-white">{p.title}</h3>
                {sub && <p className="mt-1.5 text-[13px] text-[#8a8a8a]">{sub}</p>}
                <p className="fx-num mt-10 font-heading font-normal text-white tabular-nums">
                  {p.priceRub.toLocaleString('ru-RU')} ₽
                  <span className="ml-2 font-sans text-[15px] text-[#8a8a8a] font-normal">/ {p.days} дн.</span>
                </p>
                <ul className="mt-9 space-y-4 text-[15px]">
                  {planRows(plans, i).map((r) => (
                    <li key={r.text} className={`flex items-center gap-3 ${r.on ? 'text-[#e6e6e6]' : 'text-[#5f5f5f]'}`}>
                      {r.on ? <Check className="w-4 h-4 shrink-0 text-[#F26522]" aria-hidden="true" /> : <Minus className="w-4 h-4 shrink-0" aria-hidden="true" />}
                      <span>{r.text}{!r.on && <span className="sr-only"> — недоступно в этом тарифе</span>}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto pt-10"><Cta dark={!hot}>Оформить</Cta></div>
              </article>
            );
          })}
          {state === 'loading' && <p className="text-[#8a8a8a] text-[15px] md:col-span-3">Тарифы загружаются…</p>}
          {state === 'error' && (
            <p className="text-[#8a8a8a] text-[15px] md:col-span-3">
              Не удалось загрузить тарифы. Актуальные цены — <a href="/app" className="text-[#F26522] underline underline-offset-4">в личном кабинете</a>.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

const LESSONS = [
  { num: '01', title: 'Холодные звонки по 2ГИС', desc: 'Пошаговый скрипт разговора с ЛПР без секретарей и отказов.' },
  { num: '02', title: 'Сообщения в Telegram', desc: 'Шаблоны первых сообщений с конверсией в ответ выше 40%.' },
  { num: '03', title: 'Коммерческое за 10 минут', desc: 'Простая структура КП, которая закрывает сделки без долгих согласований.' },
];

function Education({ rail = false }: { rail?: boolean }) {
  return (
    <section id={rail ? undefined : 'education'} className={rail ? RAIL_PANEL : 'fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12 border-t border-white/[0.06]'}>
      <div data-rail-inner className="w-full max-w-[1320px] mx-auto" style={rail ? { transform: 'scale(var(--rail-scale, 1))' } : undefined}>
        <SectionHead eyebrow="Обучение" line1="Как продавать" line2="холодным клиентам" aside="Короткий практический курс для тех, кто хочет закрывать больше сделок." />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
          {LESSONS.map((l) => (
            <div key={l.num} className="fx-card rounded-[32px] p-7 sm:p-9 flex flex-col justify-between">
              <div>
                <span className="font-mono text-[13px] text-[#F26522] block mb-8">{l.num}</span>
                <h3 className="font-heading text-2xl font-medium text-white mb-3">{l.title}</h3>
                <p className="text-[15px] text-[#8a8a8a] leading-relaxed">{l.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function PricingEducationRail() {
  const [tab, setTab] = useState<'pricing' | 'edu'>('pricing');

  return (
    <div>
      <div className="flex justify-center my-8">
        <div className="inline-flex p-1.5 rounded-full bg-white/5 border border-white/10">
          <button
            onClick={() => setTab('pricing')}
            className={`px-6 py-2 rounded-full text-sm font-semibold transition-all ${tab === 'pricing' ? 'bg-[#F26522] text-white shadow-md' : 'text-[#888] hover:text-white'}`}
          >
            Тарифы
          </button>
          <button
            onClick={() => setTab('edu')}
            className={`px-6 py-2 rounded-full text-sm font-semibold transition-all ${tab === 'edu' ? 'bg-[#F26522] text-white shadow-md' : 'text-[#888] hover:text-white'}`}
          >
            Обучение
          </button>
        </div>
      </div>
      {tab === 'pricing' ? <Pricing /> : <Education />}
    </div>
  );
}

/* ───────── 06 FAQ ───────── */

const FAQS = [
  { q: 'Законно ли использовать эту базу?', a: 'Да, все данные собраны из открытых публичных источников (2ГИС, открытые чаты в Telegram) в соответствии с законодательством РФ.' },
  { q: 'Как часто обновляются контакты?', a: 'Telegram-чаты парсятся непрерывно (каждые 15 минут). База 2ГИС актуализируется регулярно.' },
  { q: 'В каком формате можно выгрузить базу?', a: 'Доступен экспорт в CSV и Excel, который легко загрузить в любую CRM-систему или Google Таблицы.' },
  { q: 'Что если у меня возникнут вопросы?', a: 'Наша поддержка на связи в Telegram и готова помочь с любыми вопросами по работе сервиса.' },
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12 border-t border-white/[0.06]">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead eyebrow="FAQ" line1="Часто задаваемые" line2="вопросы" />
        <div className="max-w-3xl space-y-4">
          {FAQS.map((f, i) => (
            <div key={f.q} className="fx-card rounded-[24px] overflow-hidden">
              <button
                onClick={() => setOpen(open === i ? null : i)}
                className="w-full p-6 text-left flex items-center justify-between gap-4 text-white hover:text-[#F26522] transition-colors"
              >
                <span className="font-heading text-lg font-medium">{f.q}</span>
                <span className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center shrink-0">
                  {open === i ? <Minus className="w-4 h-4 text-[#F26522]" /> : <Plus className="w-4 h-4" />}
                </span>
              </button>
              {open === i && (
                <div className="px-6 pb-6 text-[#8a8a8a] text-[15px] leading-relaxed border-t border-white/[0.06] pt-4">
                  {f.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────── 07 Closing CTA ───────── */

function Closing() {
  return (
    <section className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto fx-card rounded-[40px] p-8 sm:p-16 text-center relative overflow-hidden">
        <div className="relative z-10 max-w-2xl mx-auto">
          <Eyebrow>Начать работу</Eyebrow>
          <h2 className="mt-4 font-heading font-medium tracking-[-0.03em] text-white text-3xl sm:text-4xl lg:text-5xl">
            Получите доступ к базе <span className="font-serif italic font-normal text-[#F26522]">прямо сейчас</span>
          </h2>
          <p className="mt-4 text-[15px] sm:text-[16px] text-[#8a8a8a] leading-relaxed mb-8">
            Тысячи потенциальных клиентов уже ждут ваших предложений. Начните поиск за 1 минуту.
          </p>
          <Cta>Попробовать бесплатно</Cta>
        </div>
      </div>
    </section>
  );
}

/* ───────── Главный компонент ───────── */

export default function App() {
  const [menu, setMenu] = useState(false);
  const links = [
    ['Источники', '#sources'],
    ['Как работает', '#how'],
    ['Тарифы', '#pricing'],
    ['FAQ', '#faq'],
  ];

  return (
    <div className="min-h-screen bg-[#0e0a08] text-white selection:bg-[#F26522] selection:text-white">
      <section className="relative">
        <header className="absolute top-0 left-0 right-0 z-30 px-4 sm:px-8 py-4 sm:py-6">
          <nav className="max-w-7xl mx-auto ember-glass rounded-full px-4 sm:px-6 py-2.5 flex items-center justify-between">
            <div className="flex items-center gap-5">
              <a href="#" className="flex items-center gap-2 group">
                <img src="/assets/aistudio/image_a4a02fc4.png" alt="Fracs" className="w-8 h-8 rounded-full object-cover ring-1 ring-white/10 group-hover:scale-105 transition-transform shrink-0" />
                <span className="font-heading text-[15px] font-semibold tracking-tight text-white">Fracs</span>
              </a>
              <div className="hidden md:flex gap-4 lg:gap-5">{links.map(([l, h]) => <a key={h} href={h} className="text-[13px] font-medium text-[#bbb] hover:text-white transition-colors">{l}</a>)}</div>
            </div>
            <div className="hidden md:block pr-1"><a href="/app" className="rounded-full bg-[#F26522] hover:bg-[#e05a1a] text-white text-[12px] font-medium px-4 py-2 transition-colors">Личный кабинет</a></div>
            <button onClick={() => setMenu(!menu)} aria-label="Меню" aria-expanded={menu} className="md:hidden w-8 h-8 mr-1 bg-[#F26522] hover:bg-[#e05a1a] text-white rounded-full flex items-center justify-center transition-colors">{menu ? <X className="w-3.5 h-3.5" /> : <Menu className="w-3.5 h-3.5" />}</button>
          </nav>
          {menu && (
            <div className="ember-glass md:hidden mt-2 rounded-2xl p-5 flex flex-col gap-3">
              {links.map(([l, h]) => <a key={h} href={h} onClick={() => setMenu(false)} className="font-heading text-xl text-white">{l}</a>)}
              <a href="/app" onClick={() => setMenu(false)} className="font-heading text-xl text-white">Личный кабинет</a>
            </div>
          )}
        </header>
        <HalftoneFlowHero
          title={"Мы знаем кому\n*нужны ваши услуги*"}
          description="Компании без сайта на картах 2ГИС и люди, которые сегодня ищут подрядчика в Telegram-чатах. Контакты — в личном кабинете, выгрузка в CSV."
          prompts={['найти клиентов без сайта в Казани…', 'кто ищет подрядчика в Telegram…', 'собрать контакты автосервисов…']}
          ctaLabel="Попробовать поиск"
          onSubmit={() => { window.location.href = '/app'; }}
          proof="Тысячи контактов еженедельно — карты 2ГИС и Telegram"
          avatars={['АП', 'МК', 'ДВ']}
          palette="ember"
          height="100svh"
        />
      </section>

      <Sources />
      <HowItWorks />
      <Stats />
      <Calculator />
      <PricingEducationRail />
      <Faq />
      <Closing />
      <SiteFooter />
    </div>
  );
}
