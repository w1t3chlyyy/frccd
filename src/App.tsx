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

/* ───────── секции ───────── */

function Sources() {
  const cards = [
    {
      num: '01',
      title: 'Карты 2ГИС',
      desc: 'Компании, у которых в карточке не указан сайт. Им уже нужен сайт, реклама или SEO. Вы звоните первым, пока они не нашли агентство.',
      badge: 'B2B холодная база',
      metric: 'от 1 200 новых фирм/нед.',
      img: IMG.maps,
      alt: '2ГИС база компаний без сайта',
      cta: 'Смотреть выборку по городам',
    },
    {
      num: '02',
      title: 'Telegram-чаты',
      desc: 'Сообщения из 350+ профильных чатов. Поиск по ключевым словам («ищу дизайнера», «нужен таргетолог», «разработка сайта»). Ссылка на автора сообщения сразу в кабинете.',
      badge: 'Горячие B2C/B2B лиды',
      metric: 'обновление каждые 15 мин',
      img: IMG.tg,
      alt: 'Telegram чаты с заявками',
      cta: 'Открыть ленту заявок',
    },
    {
      num: '03',
      title: 'Авито Услуги',
      desc: 'Исполнители и заказчики с Авито с открытыми номерами. Фильтр по городам и категориям — выгружайте готовые базы для звонков и рассылок.',
      badge: 'Скоро в сервисе',
      metric: 'в разработке',
      img: IMG.shop,
      alt: 'Авито база исполнителей',
      cta: 'Узнать о запуске',
      soon: true,
    },
  ];

  return (
    <section id="sources" className="py-24 sm:py-32 px-5 sm:px-8 max-w-7xl mx-auto">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-16">
        <div>
          <Eyebrow>Откуда лиды</Eyebrow>
          <h2 className="font-heading text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-white mt-4">
            Два источника. <span className="font-serif italic font-normal text-[#F26522]">Тысячи контактов</span> ежедневно.
          </h2>
        </div>
        <p className="text-[#888] max-w-md text-[15px] leading-relaxed">
          Собираем открытые данные с карт и из открытых Telegram-чатов. Фильтруем дубли, проверяем актуальность, отдаём в удобном виде.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {cards.map((c) => (
          <div
            key={c.num}
            className={`ember-card rounded-2xl p-6 sm:p-7 flex flex-col justify-between relative overflow-hidden group ${c.soon ? 'opacity-70' : ''}`}
          >
            <div>
              <div className="flex items-center justify-between mb-6">
                <span className="font-mono text-xs text-[#F26522] tracking-wider">{c.num}</span>
                <span className="text-[11px] font-medium uppercase tracking-wider text-[#999] px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08]">
                  {c.badge}
                </span>
              </div>

              <div className="rounded-xl overflow-hidden mb-6 aspect-[16/10] bg-black/40 border border-white/5 relative">
                <img
                  src={c.img}
                  alt={c.alt}
                  className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
                  loading="lazy"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0e0a08] via-transparent to-transparent opacity-60" />
              </div>

              <h3 className="font-heading text-2xl font-semibold text-white tracking-tight mb-3">
                {c.title}
              </h3>
              <p className="text-[#888] text-[14px] leading-relaxed mb-6">
                {c.desc}
              </p>
            </div>

            <div className="pt-4 border-t border-white/5 flex items-center justify-between">
              <span className="text-xs text-[#bbb] font-mono">{c.metric}</span>
              <a
                href="/app"
                className="text-xs font-semibold text-[#F26522] hover:text-[#ff7d42] inline-flex items-center gap-1 group-hover:gap-2 transition-all"
              >
                {c.cta} →
              </a>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    {
      num: '01',
      title: 'Выберите нишу и город',
      desc: 'Например: «Автосервисы в Казани» или «Сообщения по слову сайт в Telegram».',
    },
    {
      num: '02',
      title: 'Получите свежую базу',
      desc: 'Сервис покажет компании с телефонами, адресами и пометкой «Сайт: нет», либо посты с контактами авторов.',
    },
    {
      num: '03',
      title: 'Напишите или позвоните',
      desc: 'Используйте готовые скрипты из нашего обучения — конверсия первого звонка вырастает в 2–3 раза.',
    },
    {
      num: '04',
      title: 'Закройте сделку',
      desc: 'Предложите сайт, таргет, чат-бота или SEO. Клиенту это нужно прямо сейчас.',
    },
  ];

  return (
    <section id="how" className="py-24 px-5 sm:px-8 max-w-7xl mx-auto border-t border-white/5">
      <div className="text-center max-w-2xl mx-auto mb-16">
        <Eyebrow>Простой процесс</Eyebrow>
        <h2 className="font-heading text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-white mt-4">
          От регистрации до первого лида — <span className="font-serif italic font-normal text-[#F26522]">3 минуты</span>
        </h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        {steps.map((s, i) => (
          <div key={s.num} className="ember-card rounded-2xl p-6 relative">
            <div className="w-10 h-10 rounded-full bg-[#F26522]/10 border border-[#F26522]/30 flex items-center justify-center font-mono text-sm font-semibold text-[#F26522] mb-5">
              {s.num}
            </div>
            <h3 className="font-heading text-lg font-semibold text-white tracking-tight mb-2">
              {s.title}
            </h3>
            <p className="text-[#888] text-[13px] leading-relaxed">
              {s.desc}
            </p>
            {i < steps.length - 1 && (
              <div className="hidden lg:block absolute -right-3 top-1/2 -translate-y-1/2 text-white/20 z-10">
                →
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Stats() {
  const stats = [
    { val: '350+', label: 'Telegram-чатов в мониторинге', hint: 'Фриланс, диджитал, бизнес, стройка' },
    { val: '80+', label: 'Городов России на картах', hint: 'Все миллионники и крупные центры' },
    { val: '15 мин', label: 'Интервал обновления Telegram', hint: 'Горячие заявки не успевают остыть' },
    { val: 'CSV', label: 'Экспорт в один клик', hint: 'Для CRM, рассылок и таблиц' },
  ];

  return (
    <section className="py-20 px-5 sm:px-8 max-w-7xl mx-auto">
      <div className="ember-card rounded-3xl p-8 sm:p-12 relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-[#F26522]/10 via-transparent to-transparent opacity-50" />
        <div className="relative grid grid-cols-2 lg:grid-cols-4 gap-8">
          {stats.map((s) => (
            <div key={s.label}>
              <p className="font-heading text-3xl sm:text-4xl lg:text-5xl font-bold text-white tracking-tight mb-2">
                {s.val}
              </p>
              <p className="text-[14px] font-medium text-[#ccc] mb-1">{s.label}</p>
              <p className="text-[12px] text-[#777]">{s.hint}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Calculator() {
  const [leadsPerDay, setLeadsPerDay] = useState(20);
  const [conversion, setConversion] = useState(5);
  const [avgCheck, setAvgCheck] = useState(25000);

  const monthlyDeals = Math.round((leadsPerDay * 22 * (conversion / 100)));
  const monthlyRevenue = monthlyDeals * avgCheck;

  return (
    <section className="py-24 px-5 sm:px-8 max-w-7xl mx-auto border-t border-white/5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-5">
          <Eyebrow>Окупаемость</Eyebrow>
          <h2 className="font-heading text-3xl sm:text-4xl font-semibold tracking-tight text-white mt-4 mb-4">
            Посчитайте, сколько принесёт <span className="font-serif italic font-normal text-[#F26522]">одна база</span>
          </h2>
          <p className="text-[#888] text-[15px] leading-relaxed mb-6">
            Даже при консервативной конверсии в 5% одна подписка окупается с первого же закрытого клиента.
          </p>
          <Cta href="/app">Начать зарабатывать</Cta>
        </div>

        <div className="lg:col-span-7 ember-card rounded-3xl p-6 sm:p-8 space-y-6">
          <div>
            <div className="flex justify-between text-sm mb-2">
              <span className="text-[#bbb]">Контактов обрабатываете в день</span>
              <span className="text-white font-mono font-semibold">{leadsPerDay}</span>
            </div>
            <input
              type="range"
              min="5"
              max="100"
              step="5"
              value={leadsPerDay}
              onChange={(e) => setLeadsPerDay(+e.target.value)}
              className="w-full accent-[#F26522]"
            />
          </div>

          <div>
            <div className="flex justify-between text-sm mb-2">
              <span className="text-[#bbb]">Конверсия в оплату</span>
              <span className="text-white font-mono font-semibold">{conversion}%</span>
            </div>
            <input
              type="range"
              min="1"
              max="20"
              step="1"
              value={conversion}
              onChange={(e) => setConversion(+e.target.value)}
              className="w-full accent-[#F26522]"
            />
          </div>

          <div>
            <div className="flex justify-between text-sm mb-2">
              <span className="text-[#bbb]">Ваш средний чек</span>
              <span className="text-white font-mono font-semibold">{avgCheck.toLocaleString('ru-RU')} ₽</span>
            </div>
            <input
              type="range"
              min="5000"
              max="150000"
              step="5000"
              value={avgCheck}
              onChange={(e) => setAvgCheck(+e.target.value)}
              className="w-full accent-[#F26522]"
            />
          </div>

          <div className="pt-6 border-t border-white/10 grid grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-[#888] uppercase tracking-wider mb-1">Сделок в месяц</p>
              <p className="font-heading text-2xl sm:text-3xl font-bold text-white font-mono">≈ {monthlyDeals}</p>
            </div>
            <div>
              <p className="text-xs text-[#888] uppercase tracking-wider mb-1">Потенциальная выручка</p>
              <p className="font-heading text-2xl sm:text-3xl font-bold text-[#F26522] font-mono">
                {monthlyRevenue.toLocaleString('ru-RU')} ₽
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────── Тарифы и Обучение (в табах на десктопе, рельс на мобиле) ───────── */

interface Plan {
  id: string;
  name: string;
  price: number;
  period: string;
  popular?: boolean;
  desc: string;
  badge?: string;
  features: string[];
}

interface SiteConfig {
  plans?: Plan[];
  education?: {
    price?: number;
    oldPrice?: number;
    title?: string;
    desc?: string;
  };
}

const FALLBACK_PLANS: Plan[] = [
  {
    id: 'start',
    name: 'Старт',
    price: 1260,
    period: '30 дней',
    desc: 'Для фрилансеров и новичков. Быстрый старт в поиске клиентов.',
    features: [
      'Доступ к базе 2ГИС (до 5 городов)',
      'Telegram-чаты (задержка 1 час)',
      'Выгрузка до 300 контактов/день',
      'Базовые фильтры по нишам',
      'Поддержка в Telegram',
    ],
  },
  {
    id: 'pro',
    name: 'Про',
    price: 2100,
    period: '30 дней',
    popular: true,
    badge: 'Хит продаж',
    desc: 'Для активных специалистов и небольших студий. Полный фарш.',
    features: [
      'Все 80+ городов 2ГИС без ограничений',
      'Telegram в реальном времени (без задержки)',
      'Выгрузка до 1 500 контактов/день',
      'Экспорт в CSV / Excel',
      'Уведомления о новых лидах в Telegram-бота',
      'Приоритетная поддержка',
    ],
  },
  {
    id: 'ultra',
    name: 'Ультра',
    price: 3150,
    period: '30 дней',
    desc: 'Для агентств и отделов продаж с командой менеджеров.',
    features: [
      'Всё из тарифа «Про»',
      'Неограниченная выгрузка контактов',
      '3 рабочих места в одном аккаунте',
      'API-доступ к базе данных',
      'Персональный менеджер',
      'Ранний доступ к базе Авито',
    ],
  },
];

async function loadSiteConfig(): Promise<SiteConfig> {
  try {
    const r = await fetch('/api/config');
    if (!r.ok) return {};
    return await r.json();
  } catch {
    return {};
  }
}

const COMPARISON_ROWS = [
  'Все города 2ГИС',
  'Telegram в реальном времени',
  'Лимит выгрузки / день',
  'Экспорт в CSV',
  'Telegram-бот с уведомлениями',
  'Командный доступ (места)',
  'API-доступ',
];

function planRows(plans: Plan[], i: number): { text: string; on: boolean }[] {
  const p = plans[i] || FALLBACK_PLANS[i];
  if (i === 0) {
    return [
      { text: '5 городов', on: true },
      { text: 'Задержка 1 ч', on: false },
      { text: '300 шт.', on: true },
      { text: 'Базовый', on: true },
      { text: 'Нет', on: false },
      { text: '1', on: true },
      { text: 'Нет', on: false },
    ];
  }
  if (i === 1) {
    return [
      { text: 'Все 80+', on: true },
      { text: 'Мгновенно', on: true },
      { text: '1 500 шт.', on: true },
      { text: 'Да', on: true },
      { text: 'Да', on: true },
      { text: '1', on: true },
      { text: 'Нет', on: false },
    ];
  }
  return [
    { text: 'Все 80+', on: true },
    { text: 'Мгновенно', on: true },
    { text: 'Без лимита', on: true },
    { text: 'Да', on: true },
    { text: 'Да', on: true },
    { text: '3 места', on: true },
    { text: 'Да', on: true },
  ];
}

function Pricing({ rail = false }: { rail?: boolean }) {
  const [plans, setPlans] = useState<Plan[]>(FALLBACK_PLANS);

  useEffect(() => {
    loadSiteConfig().then((cfg) => {
      if (cfg.plans && cfg.plans.length >= 3) {
        setPlans(cfg.plans);
      }
    });
  }, []);

  return (
    <div className={rail ? '' : 'max-w-7xl mx-auto'}>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {plans.map((p, idx) => (
          <div
            key={p.id}
            className={`ember-card rounded-2xl p-6 sm:p-8 flex flex-col justify-between relative ${p.popular ? 'ring-2 ring-[#F26522] shadow-[0_0_40px_rgba(242,101,34,0.15)]' : ''}`}
          >
            {p.popular && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#F26522] text-white text-[11px] font-bold uppercase tracking-wider px-3 py-0.5 rounded-full">
                {p.badge || 'Популярный'}
              </span>
            )}

            <div>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-heading text-2xl font-bold text-white tracking-tight">{p.name}</h3>
                <span className="text-xs text-[#888] font-mono">{p.period}</span>
              </div>

              <p className="text-[#888] text-[13px] leading-relaxed mb-6 min-h-[38px]">{p.desc}</p>

              <div className="mb-6 pb-6 border-b border-white/5">
                <div className="flex items-baseline gap-1">
                  <span className="font-heading text-4xl font-bold text-white font-mono tracking-tight">
                    {p.price.toLocaleString('ru-RU')}
                  </span>
                  <span className="text-lg text-[#888]">₽</span>
                  <span className="text-xs text-[#666] ml-2">/ {p.period}</span>
                </div>
              </div>

              <ul className="space-y-3 mb-8">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5 text-[13px] text-[#ccc]">
                    <Check className="w-4 h-4 text-[#F26522] shrink-0 mt-0.5" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>

            <a
              href={`/app?plan=${p.id}`}
              className={`w-full py-3 rounded-xl text-center text-sm font-semibold transition-all ${p.popular ? 'bg-[#F26522] hover:bg-[#e05a1a] text-white shadow-lg shadow-[#F26522]/20' : 'bg-white/5 hover:bg-white/10 text-white border border-white/10'}`}
            >
              Выбрать {p.name}
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}

function Education({ rail = false }: { rail?: boolean }) {
  const [edu, setEdu] = useState({
    price: 879,
    oldPrice: 1380,
    title: 'Курс: Как продавать сайты и услуги холодным клиентам',
    desc: 'Пошаговая система: от первого звонка по базе 2ГИС до закрытия чека на 50 000+ ₽. Скрипты, шаблоны КП, записи реальных диалогов.',
  });

  useEffect(() => {
    loadSiteConfig().then((cfg) => {
      if (cfg.education?.price) {
        setEdu((prev) => ({
          ...prev,
          price: cfg.education?.price || prev.price,
          oldPrice: cfg.education?.oldPrice || prev.oldPrice,
          title: cfg.education?.title || prev.title,
          desc: cfg.education?.desc || prev.desc,
        }));
      }
    });
  }, []);

  const lessons = [
    { num: '01', title: 'Анализ карточки 2ГИС', time: '15 мин', desc: 'Как за 30 секунд понять, что предложить клиенту и сколько он готов заплатить.' },
    { num: '02', title: 'Скрипт первого звонка / сообщения', time: '25 мин', desc: 'Убираем страх отказа. Дословный скрипт без «втюхивания», который открывает диалог.' },
    { num: '03', title: 'Быстрое КП за 10 минут', time: '20 мин', desc: 'Шаблон коммерческого предложения, которое закрывает 4 из 10 клиентов.' },
    { num: '04', title: 'Дожим и работа с возражениями', time: '30 мин', desc: '«У нас есть сайт в соцсетях», «дорого», «подумаем» — готовые ответы на частые сомнения.' },
  ];

  return (
    <div className={rail ? '' : 'max-w-7xl mx-auto'}>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 space-y-4">
          {lessons.map((l) => (
            <div key={l.num} className="ember-card rounded-2xl p-5 sm:p-6 flex items-start gap-4">
              <span className="font-mono text-sm font-bold text-[#F26522] px-2.5 py-1 rounded bg-[#F26522]/10 border border-[#F26522]/20">
                {l.num}
              </span>
              <div className="flex-1">
                <div className="flex items-center justify-between mb-1">
                  <h4 className="font-heading text-base font-semibold text-white">{l.title}</h4>
                  <span className="text-xs text-[#777] font-mono">{l.time}</span>
                </div>
                <p className="text-[#888] text-[13px] leading-relaxed">{l.desc}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="lg:col-span-5 ember-card rounded-2xl p-6 sm:p-8 sticky top-24">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F26522] uppercase tracking-wider mb-3">
            <Flame className="w-4 h-4" /> Интенсивный курс
          </div>
          <h3 className="font-heading text-2xl font-bold text-white mb-3 tracking-tight">{edu.title}</h3>
          <p className="text-[#888] text-[13px] leading-relaxed mb-6">{edu.desc}</p>

          <div className="p-4 rounded-xl bg-black/40 border border-white/5 mb-6">
            <div className="flex items-baseline gap-2 mb-1">
              <span className="font-heading text-3xl font-bold text-white font-mono">
                {edu.price.toLocaleString('ru-RU')} ₽
              </span>
              {edu.oldPrice && (
                <span className="text-base text-[#666] line-through font-mono">
                  {edu.oldPrice.toLocaleString('ru-RU')} ₽
                </span>
              )}
            </div>
            <p className="text-[12px] text-[#22c55e]">Доступ навсегда + обновления</p>
          </div>

          <a
            href="/app?buy=education"
            className="w-full py-3.5 rounded-xl bg-[#F26522] hover:bg-[#e05a1a] text-white text-center font-semibold text-sm transition-colors block shadow-lg shadow-[#F26522]/20"
          >
            Купить курс за {edu.price} ₽
          </a>
        </div>
      </div>
    </div>
  );
}

function PricingEducationRail() {
  const [tab, setTab] = useState<'pricing' | 'edu'>('pricing');

  return (
    <section id="pricing" className="py-24 sm:py-32 px-5 sm:px-8 max-w-7xl mx-auto border-t border-white/5">
      <div className="text-center max-w-2xl mx-auto mb-12">
        <Eyebrow>Инвестиция в результат</Eyebrow>
        <h2 className="font-heading text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-white mt-4 mb-6">
          Тарифы и <span className="font-serif italic font-normal text-[#F26522]">обучение</span>
        </h2>

        {/* Переключатель тарифов / обучения */}
        <div className="inline-flex p-1.5 rounded-full bg-white/5 border border-white/10">
          <button
            onClick={() => setTab('pricing')}
            className={`px-6 py-2 rounded-full text-sm font-semibold transition-all ${tab === 'pricing' ? 'bg-[#F26522] text-white shadow-md' : 'text-[#888] hover:text-white'}`}
          >
            Базы лидов
          </button>
          <button
            onClick={() => setTab('edu')}
            className={`px-6 py-2 rounded-full text-sm font-semibold transition-all ${tab === 'edu' ? 'bg-[#F26522] text-white shadow-md' : 'text-[#888] hover:text-white'}`}
          >
            Обучение продажам
          </button>
        </div>
      </div>

      {tab === 'pricing' ? <Pricing /> : <Education />}
    </section>
  );
}

function Faq() {
  const [open, setOpen] = useState<number | null>(0);

  const faqs = [
    {
      q: 'Законно ли собирать и использовать эти контакты?',
      a: 'Да. Мы собираем только общедоступные данные, которые компании сами опубликовали в открытых источниках (2ГИС, открытые чаты Telegram). Это не нарушает 152-ФЗ, так как данные юридических лиц и публичные сообщения не являются скрытой персональной информацией.',
    },
    {
      q: 'Как часто обновляется база 2ГИС?',
      a: 'Парсинг 2ГИС обновляется еженедельно. Мы проверяем свежесть карточек и убираем компании, которые добавили сайт или закрылись.',
    },
    {
      q: 'Из каких Telegram-чатов идут заявки?',
      a: 'В мониторинге более 350 открытых чатов по фрилансу, веб-разработке, дизайну, маркетингу, бизнесу и строительству. Алгоритм фильтрует спам и рекламу, оставляя только реальные запросы на услуги.',
    },
    {
      q: 'Можно ли выгрузить данные в CRM?',
      a: 'Да. Доступен экспорт в CSV / Excel за любой выбранный период. Файл легко импортируется в amoCRM, Bitrix24 или Google Таблицы.',
    },
    {
      q: 'Что делать, если я никогда не продавал в холодную?',
      a: 'Для этого мы создали отдельный блок обучения. Там есть пошаговые скрипты, записи звонков и шаблоны сообщений. Начните с них — это снимет 90% страха первого контакта.',
    },
  ];

  return (
    <section id="faq" className="py-24 px-5 sm:px-8 max-w-4xl mx-auto border-t border-white/5">
      <div className="text-center mb-16">
        <Eyebrow>Частые вопросы</Eyebrow>
        <h2 className="font-heading text-3xl sm:text-4xl font-semibold tracking-tight text-white mt-4">
          Всё, что нужно знать перед стартом
        </h2>
      </div>

      <div className="space-y-4">
        {faqs.map((f, i) => (
          <div key={f.q} className="ember-card rounded-2xl overflow-hidden">
            <button
              onClick={() => setOpen(open === i ? null : i)}
              className="w-full p-6 text-left flex items-center justify-between gap-4 text-white hover:text-[#F26522] transition-colors"
            >
              <span className="font-heading text-lg font-semibold">{f.q}</span>
              <span className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center shrink-0">
                {open === i ? <Minus className="w-4 h-4 text-[#F26522]" /> : <Plus className="w-4 h-4" />}
              </span>
            </button>
            {open === i && (
              <div className="px-6 pb-6 text-[#888] text-[14px] leading-relaxed border-t border-white/5 pt-4">
                {f.a}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className="py-24 sm:py-32 px-5 sm:px-8 max-w-5xl mx-auto text-center">
      <div className="ember-card rounded-3xl p-8 sm:p-16 relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-t from-[#F26522]/15 via-transparent to-transparent opacity-60" />
        <div className="relative z-10 max-w-2xl mx-auto">
          <Eyebrow>Начните сегодня</Eyebrow>
          <h2 className="font-heading text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-white mt-4 mb-6">
            Ваши будущие клиенты прямо сейчас ищут подрядчика
          </h2>
          <p className="text-[#888] text-[15px] sm:text-[16px] leading-relaxed mb-8">
            Не ждите сарафанного радио. Возьмите готовую базу и закройте первую сделку уже на этой неделе.
          </p>
          <Cta href="/app">Получить доступ к сервису</Cta>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="py-12 px-5 sm:px-8 max-w-7xl mx-auto border-t border-white/5 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#666]">
      <div className="flex items-center gap-2">
        <img src="/assets/aistudio/image_a4a02fc4.png" alt="Fracs" className="w-5 h-5 rounded-full" />
        <span className="font-heading font-semibold text-white">Fracs</span>
        <span>© {new Date().getFullYear()}</span>
      </div>
      <div className="flex gap-6">
        <a href="/offer" className="hover:text-white transition-colors">Оферта</a>
        <a href="/privacy" className="hover:text-white transition-colors">Конфиденциальность</a>
        <a href="https://t.me" className="hover:text-white transition-colors">Поддержка в Telegram</a>
      </div>
    </footer>
  );
}

/* ───────── Главный компонент страницы ───────── */

export default function App() {
  const [menu, setMenu] = useState(false);

  const links = [
    ['Источники', '#sources'],
    ['Как работает', '#how'],
    ['Тарифы', '#pricing'],
    ['Вопросы', '#faq'],
  ];

  return (
    <div className="min-h-screen bg-[#0e0a08] text-white selection:bg-[#F26522] selection:text-white">
      {/* Навигация / Хедер */}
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
