import HalftoneWordmarkFooter from "../components/ui/halftone-wordmark-footer"
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, MapPin, Menu, X, Send, Plus, Minus, Check, Flame, Search, Monitor, Mail } from 'lucide-react';
import HalftoneFlowHero from './HalftoneFlowHero';
import { CardDeal, type DealCard } from '../components/ui/card-deal';
import { DriveWidgets } from '../components/ui/drive-widgets';
import { Marquee } from '../components/ui/3d-testimonails';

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

/** Заголовок секции: первая строка белая, вторая оранжевая; справа — пояснение. */
const SectionHead = ({ eyebrow, line1, line2, aside, children, className = "mb-10 lg:mb-14" }: { eyebrow: string; line1: string; line2: string; aside?: string; children?: React.ReactNode; className?: string }) => (
  <div className={`${className} grid grid-cols-1 gap-6 lg:grid-cols-[1fr_auto] lg:items-end`}>
    <div>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="font-heading font-medium mt-5 text-white">
        {line1}
        <br />
        <span className="text-[#F26522]">{line2}</span>
      </h2>
    </div>
    {children ?? (aside && <p className="max-w-[26rem] text-[15px] leading-relaxed text-[#8a8a8a]">{aside}</p>)}
  </div>
);

/* ───────── 1. Источники ───────── */

type Row = { title: string; meta: string; hidden: string };

const SOURCES: { icon: React.ElementType; tag: string; badge: string; title: string; text: string; rows: Row[]; cta: string; dark: boolean }[] = [
  {
    icon: MapPin,
    tag: 'Карты 2ГИС',
    badge: 'без сайта',
    title: 'Компании, которым нужен сайт',
    text: 'Название, адрес, телефон, рейтинг и ссылка на карточку.',
    rows: [
      { title: 'Автосервис «Мотор»', meta: 'Казань · ★ 4.7', hidden: '+7 843 ••• •• ••' },
      { title: 'Стоматология «Дента+»', meta: 'Казань · ★ 4.9', hidden: '+7 843 ••• •• ••' },
      { title: 'Клининг «Чисто»', meta: 'Казань · ★ 4.5', hidden: '+7 987 ••• •• ••' },
    ],
    cta: 'Найти компании',
    dark: false,
  },
  {
    icon: Send,
    tag: 'Telegram-чаты',
    badge: 'за 1–3 дня',
    title: 'Люди, которые ищут вас сейчас',
    text: 'Автор, чат, текст сообщения и ссылка, чтобы написать.',
    rows: [
      { title: '«Нужен сайт для салона, кто делает?»', meta: 'Бизнес Казань · 2 ч назад', hidden: '@user_••••' },
      { title: '«Ищу бухгалтера на ИП, недорого»', meta: 'Предприниматели РТ · 5 ч', hidden: '@user_••••' },
      { title: '«Посоветуйте подрядчика на ремонт»', meta: 'Соседи ЖК · вчера', hidden: '@user_••••' },
    ],
    cta: 'Найти людей',
    dark: true,
  },
];

function Sources() {
  return (
    <section id="sources" className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead eyebrow="Источники" line1="Два источника клиентов" line2="в одном кабинете" aside="Пример выдачи — так результаты выглядят в кабинете до оплаты." />
        <div className="grid grid-cols-1 gap-6 lg:gap-8 lg:grid-cols-2">
          {SOURCES.map(({ icon: Icon, tag, badge, title, text, rows, cta, dark }) => (
            <article key={tag} className="fx-card min-w-0 rounded-[32px] lg:rounded-[40px] p-6 sm:p-9 flex flex-col">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#141414] px-4 py-2 text-[14px] text-[#d6d6d6]">
                  <Icon className="w-4 h-4 text-[#F26522]" />
                  {tag}
                </span>
                <span className="rounded-full bg-[#F26522]/12 px-3 py-1 text-[12px] text-[#F26522]">{badge}</span>
              </div>
              <h3 className="font-heading font-medium mt-9 text-white">{title}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-[#8a8a8a]">{text}</p>
              <ul className="mt-8 space-y-3">
                {rows.map((r) => (
                  <li key={r.title} className="flex items-center justify-between gap-4 rounded-[20px] bg-[#151515] px-5 py-4">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-white">{r.title}</p>
                      <p className="mt-0.5 text-[13px] text-[#8a8a8a]">{r.meta}</p>
                    </div>
                    <span aria-hidden="true" className="shrink-0 select-none text-[13px] text-[#9a9a9a] blur-[5px]">{r.hidden}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-8 pt-1">
                <Cta dark={dark}>{cta}</Cta>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────── 2. Как это работает ───────── */

const PROCESS_CARDS: DealCard[] = [
  {
    label: 'Шаг 1. Парсинг компаний без сайта на картах 2ГИС.',
    content: (
      <div className="h-full w-full bg-[var(--deal-bg,#111)] text-[var(--deal-ink,#fff)] [container-type:size]">
        <div className="flex h-full flex-col justify-between p-[8cqw]">
          <div className="flex items-start justify-between">
            <span className="rounded-full border border-white/15 bg-black/20 px-[4cqw] py-[2cqw] text-[3.5cqw] text-white/70">01 · ИСТОЧНИКИ</span>
            <Search className="h-[9cqw] w-[9cqw] text-[#F26522]" aria-hidden="true" />
          </div>
          <div>
            <p className="text-[9cqw] font-medium leading-[1.02] tracking-[-.04em]">Парсинг</p>
            <p className="mt-[4cqw] max-w-[78%] text-[3.8cqw] leading-[1.35] text-[var(--deal-mute,rgba(255,255,255,0.6))]">Находим компании без сайта и собираем контакты в одну базу.</p>
          </div>
        </div>
      </div>
    ),
  },
  {
    label: 'Шаг 2. Поиск в Telegram по фразам, которые используют потенциальные клиенты.',
    content: (
      <div className="h-full w-full bg-[var(--deal-bg,#111)] text-[var(--deal-ink,#fff)] [container-type:size]">
        <div className="flex h-full flex-col justify-between p-[8cqw]">
          <div className="flex items-start justify-between">
            <span className="rounded-full border border-white/15 bg-black/20 px-[4cqw] py-[2cqw] text-[3.5cqw] text-white/70">02 · СИГНАЛ</span>
            <Send className="h-[9cqw] w-[9cqw] text-[#F26522]" aria-hidden="true" />
          </div>
          <div>
            <p className="max-w-[80%] text-[9cqw] font-medium leading-[1.02] tracking-[-.04em]">Поиск в Telegram</p>
            <p className="mt-[4cqw] max-w-[78%] text-[3.8cqw] leading-[1.35] text-[var(--deal-mute,rgba(255,255,255,0.6))]">Ищем живые запросы по фразам, а не случайные списки компаний.</p>
          </div>
        </div>
      </div>
    ),
  },
  {
    label: 'Шаг 3. Сборка сайта и публикация понятного предложения.',
    content: (
      <div className="h-full w-full bg-[var(--deal-bg,#111)] text-[var(--deal-ink,#fff)] [container-type:size]">
        <div className="flex h-full flex-col justify-between p-[8cqw]">
          <div className="flex items-start justify-between">
            <span className="rounded-full border border-white/15 bg-black/20 px-[4cqw] py-[2cqw] text-[3.5cqw] text-white/70">03 · ПРОДУКТ</span>
            <Monitor className="h-[9cqw] w-[9cqw] text-[#F26522]" aria-hidden="true" />
          </div>
          <div>
            <p className="max-w-[80%] text-[9cqw] font-medium leading-[1.02] tracking-[-.04em]">Сборка сайта</p>
            <p className="mt-[4cqw] max-w-[78%] text-[3.8cqw] leading-[1.35] text-[var(--deal-mute,rgba(255,255,255,0.6))]">Превращаем найденный запрос в аккуратное предложение и публикуем его.</p>
          </div>
        </div>
      </div>
    ),
  },
  {
    label: 'Шаг 4. Рассылка персональных открыток владельцам.',
    content: (
      <div className="h-full w-full bg-[var(--deal-bg,#111)] text-[var(--deal-ink,#fff)] [container-type:size]">
        <div className="flex h-full flex-col justify-between p-[8cqw]">
          <div className="flex items-start justify-between">
            <span className="rounded-full border border-white/15 bg-black/20 px-[4cqw] py-[2cqw] text-[3.5cqw] text-white/70">04 · КОНТАКТ</span>
            <Mail className="h-[9cqw] w-[9cqw] text-[#F26522]" aria-hidden="true" />
          </div>
          <div>
            <p className="max-w-[80%] text-[9cqw] font-medium leading-[1.02] tracking-[-.04em]">Рассылка открыток</p>
            <p className="mt-[4cqw] max-w-[78%] text-[3.8cqw] leading-[1.35] text-[var(--deal-mute,rgba(255,255,255,0.6))]">Готовим персональное касание владельцам — без массового спама.</p>
          </div>
        </div>
      </div>
    ),
  },
];

function HowItWorks() {
  return (
    <section id="how" className="fx-section pt-24 lg:pt-36 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead className="mb-4 lg:mb-5" eyebrow="Как это работает" line1="От поиска до" line2="первого контакта" aside="Fracs проводит лид через четыре понятных этапа — от сбора сигнала до аккуратного обращения к владельцу." />
      </div>
      {/* Карточки разлетаются по сетке на скролле: CardsDeal несёт их из нижних углов и подсвечивает оранжевым.
          Карточки уменьшены относительно сетки (scale 0.8), стиль самих карточек прежний; свет за сеткой
          статичный, без слежения за курсором. */}
      <CardDeal
        cards={PROCESS_CARDS}
        columns={2}
        aspect={0.68}
        radius={26}
        length={2.8}
        tint="#F26522"
        tintInk="#ffffff"
        curl={100}
        scale={0.8}
        headroom={0.02}
        footroom={0.14}
        interactiveLight={false}
      />
      <div className="max-w-[1320px] mx-auto pb-24 lg:pb-36">
        <div className="mt-7 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <p className="max-w-[42rem] text-[15px] leading-relaxed text-[#8a8a8a]">
            Сначала находим спрос, затем упаковываем его в действие: результат можно проверить, выгрузить и использовать в своей работе.
          </p>
          <Cta>Попробовать поиск</Cta>
        </div>
      </div>
    </section>
  );
}

/* ───────── 3. Цифры ───────── */

const STATS: [string, string][] = [
  ['27.3k', 'найдено бизнесов'],
  ['1–3 дня', 'свежесть сообщений в чатах'],
  ['1200+', 'людей выбрали нас'],
  ['420k', 'общий резервный банк'],
];

function Stats() {
  return (
    <section className="px-5 sm:px-8 lg:px-12 py-16 lg:py-24">
      <div className="max-w-[1320px] mx-auto grid grid-cols-2 lg:grid-cols-4 border-y border-white/8">
        {STATS.map(([big, small], i) => (
          <div key={big} className={`py-9 lg:py-12 px-5 sm:px-8 lg:px-10 border-white/8 ${i % 2 === 1 ? 'border-l' : ''} ${i > 1 ? 'border-t lg:border-t-0' : ''} ${i > 0 ? 'lg:border-l' : ''}`}>
            <p className="font-heading font-normal text-[clamp(2rem,4vw,3.4rem)] leading-none text-white whitespace-nowrap">{big}</p>
            <p className="mt-5 lg:mt-8 text-[13px] text-[#8a8a8a]">{small}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ───────── 4. Расчёт — навигатор к клиенту ───────── */

function Calculator() {
  return (
    <section id="calc" className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto">
        <SectionHead eyebrow="Расчёт" line1="Ваш клиент" line2="уже близко" aside="Пока вы читаете это, система ведёт лид от сигнала до оплаты — а заработок растёт." />
        {/* Карточки растянуты на всю ширину контейнера: края совпадают с заголовком и подзаголовком секции */}
        <DriveWidgets className="mt-12 w-full" />
      </div>
    </section>
  );
}

/* ───────── 5. Отзывы ───────── */

type PublicReview = {
  id: string;
  authorLine: string;
  text: string;
  imageUrl: string;
  createdAt: string;
};

function ReviewCard({ review, variant = 0 }: { review: PublicReview; variant?: 0 | 1 }) {
  return (
    <a
      href={review.imageUrl}
      target="_blank"
      rel="noreferrer"
      className={`block w-full rounded-[24px] border border-white/10 bg-[#141414]/95 text-left shadow-[0_18px_50px_rgba(0,0,0,.35)] transition-colors hover:border-[#F26522]/60 hover:bg-[#191919] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F26522] ${variant === 1 ? 'p-4 sm:p-5' : 'p-5 sm:p-6'}`}
      aria-label={`Открыть скриншот отзыва: ${review.authorLine}`}
    >
      <div className="flex items-start gap-3">
        <span className={`flex shrink-0 items-center justify-center rounded-full bg-[#F26522] font-heading font-medium text-white ${variant === 1 ? 'size-8 text-base' : 'size-10 text-lg'}`}>
          {review.authorLine.trim().charAt(0).toUpperCase() || '•'}
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold text-white">{review.authorLine}</p>
          {variant === 1 && (
            <p className="mt-1 text-[11px] uppercase tracking-[.12em] text-[#777]">
              {new Date(review.createdAt).toLocaleDateString('ru-RU')}
            </p>
          )}
        </div>
      </div>
      <blockquote className={`mt-4 text-[14px] leading-relaxed text-[#d2d2d2] ${variant === 1 ? 'line-clamp-4' : 'line-clamp-6'}`}>
        «{review.text}»
      </blockquote>
      <p className="mt-6 border-t border-white/8 pt-4 text-[11px] uppercase tracking-[.12em] text-[#777]">
        Нажмите, чтобы открыть скриншот
      </p>
    </a>
  );
}

/* Перемешивание с детерминированным сидом — у каждой колонки свой порядок карточек. */
function shuffleSeeded<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = (seed * 9301 + 49297) % 233280;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* У каждой колонки своя скорость, своё смещение старта и своё направление. */
const COLUMN_SETUP: { duration: number; delay: number; reverse: boolean }[] = [
  { duration: 46, delay: -7, reverse: false },
  { duration: 58, delay: -21, reverse: true },
  { duration: 37, delay: -13, reverse: false },
  { duration: 51, delay: -34, reverse: true },
];

function Reviews() {
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    fetch('/api/reviews')
      .then((response) => {
        if (!response.ok) throw new Error('reviews');
        return response.json() as Promise<{ items?: PublicReview[] }>;
      })
      .then((payload) => {
        setReviews(Array.isArray(payload.items) ? payload.items : []);
        setState('ready');
      })
      .catch(() => setState('error'));
  }, []);

  return (
    <section id="reviews" className="fx-section px-5 py-24 sm:px-8 lg:px-12 lg:py-36">
      <div className="mx-auto max-w-[1320px]">
        <SectionHead
          eyebrow="Отзывы"
          line1="Не обещаем за клиентов —"
          line2="показываем результат"
          aside="Каждая карточка ведёт к исходному скриншоту. Мы публикуем только отзывы с подтверждённым результатом."
        />
        {state === 'error' && (
          <div className="px-1 py-8 text-[15px] text-[#8a8a8a]">
            Отзывы временно недоступны. Попробуйте обновить страницу позже.
          </div>
        )}
        {state === 'ready' && reviews.length === 0 && (
          <div className="px-1 py-8 text-[15px] text-[#8a8a8a]">
            Первые отзывы появятся здесь после добавления через Telegram.
          </div>
        )}
        {state === 'loading' && (
          <div className="h-[420px] animate-pulse bg-black/20" aria-label="Отзывы загружаются" />
        )}
        {state === 'ready' && reviews.length > 0 && (
          <div className="relative overflow-hidden">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_45%,rgba(242,101,34,.16),transparent_60%)]" />
            <div className="relative flex h-[470px] items-center justify-center overflow-hidden [perspective:900px] sm:h-[580px]">
              <div className="flex h-[128%] -translate-y-4 gap-2 sm:gap-4 [transform:rotateX(13deg)_rotateY(-16deg)_rotateZ(7deg)_scale(.88)] sm:[transform:rotateX(13deg)_rotateY(-16deg)_rotateZ(7deg)_scale(.94)]">
                {COLUMN_SETUP.map(({ duration, delay, reverse }, index) => (
                  <Marquee
                    key={index}
                    vertical
                    reverse={reverse}
                    pauseOnHover
                    repeat={3}
                    duration={duration}
                    delay={delay}
                    ariaLabel={`Лента отзывов ${index + 1}`}
                    className={`h-full shrink-0 ${index > 1 ? 'hidden sm:flex' : 'flex'} ${index % 2 === 1 ? 'w-[204px] sm:w-[248px]' : 'w-[218px] sm:w-[270px]'}`}
                  >
                    {shuffleSeeded(reviews, index + 1).map((review, cardIndex) => (
                      <ReviewCard key={`${index}-${review.id}`} review={review} variant={((cardIndex + index) % 2) as 0 | 1} />
                    ))}
                  </Marquee>
                ))}
              </div>
              <div className="pointer-events-none absolute inset-x-0 top-0 h-1/4 bg-gradient-to-b from-[#090909] via-[#090909]/70 to-transparent" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-[#090909] via-[#090909]/70 to-transparent" />
              <div className="pointer-events-none absolute inset-y-0 left-0 w-1/5 bg-gradient-to-r from-[#090909] to-transparent" />
              <div className="pointer-events-none absolute inset-y-0 right-0 w-1/5 bg-gradient-to-l from-[#090909] to-transparent" />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ───────── общий конфиг (/api/config): один запрос на всю страницу ───────── */

type EducationCfg = { priceRub: number; oldPriceRub: number; links: { vk: string; rutube: string; youtube: string } };
type SiteConfig = { plans?: Plan[]; education?: EducationCfg; supportUsername?: string };

let configPromise: Promise<SiteConfig> | null = null;
function loadSiteConfig(): Promise<SiteConfig> {
  if (!configPromise) {
    configPromise = fetch('/api/config', { credentials: 'same-origin' })
      .then((r) => { if (!r.ok) throw new Error('config'); return r.json(); })
      .catch((e) => { configPromise = null; throw e; });
  }
  return configPromise;
}

/* ───────── 5. Тарифы ───────── */


type Plan = { id: string; title: string; days: number; priceRub: number; badge?: string; description?: string; features?: string[] };

const NEW_FEATURES: [string, string][] = [
  ['export_pro', 'Выгрузка XLSX и JSON'],
  ['owners', 'Владельцы компаний'],
  ['training', 'Обучение'],
  ['ai_provider', 'AI-агент и «Собрать макет» (свой API)'],
  ['ai_phrases', 'Генерация фраз FracsAI'],
  ['fracs_ai', 'Встроенный Fracs AI'],
  ['tg_broadcast', 'Открытки и рассылка в Telegram Business'],
  ['team_invite', 'Команда по реф-ссылке (до 3 чел.)'],
  ['unlimited_parse', 'Парсинг без интервалов и лимитов'],
];
const LOCKED_LABEL: Record<string, string> = { owners: 'Владельцы компаний', ai_provider: 'AI-агент и макеты' };
const PLAN_SUB: Record<string, string> = { start: 'Карты и Telegram', pro: 'Для отдела продаж', ultra: 'AI и публикация сайтов', business: 'Для стартапов и агентств' };

function planRows(plans: Plan[], i: number): { text: string; on: boolean }[] {
  const feats = plans[i].features ?? [];
  const prev = i > 0 ? plans[i - 1].features ?? [] : [];
  const rows: { text: string; on: boolean }[] = i === 0
    ? [{ text: 'Контакты компаний и людей', on: true }, { text: 'Выгрузка CSV и HTML', on: true }]
    : [{ text: `Всё из ${plans[i - 1].title}`, on: true }];
  const hidden = plans[i].id === 'business' ? ['export_pro', 'ai_phrases'] : [];
  NEW_FEATURES.forEach(([code, label]) => { if (!hidden.includes(code) && feats.includes(code) && !prev.includes(code)) rows.push({ text: label, on: true }); });
  if (plans[i].id === 'ultra') rows.push({ text: 'Публикация сайтов на fracs.pro на 30 дней', on: true });
  if (i === 0) Object.entries(LOCKED_LABEL).forEach(([code, label]) => { if (!feats.includes(code)) rows.push({ text: label, on: false }); });
  return rows;
}

function Pricing({
  rail = false,
  bizSlotRef,
  bizInnerRef,
}: {
  rail?: boolean;
  bizSlotRef?: { current: HTMLDivElement | null };
  bizInnerRef?: { current: HTMLDivElement | null };
}) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    loadSiteConfig()
      .then((j) => { setPlans(j.plans || []); setState('ok'); })
      .catch(() => setState('error'));
  }, []);

  const topPlans = plans.filter((p) => p.id !== 'business');
  const bottomPlans = plans.filter((p) => p.id === 'business');
  useEffect(() => {
    const slot = bizSlotRef?.current, inner = bizInnerRef?.current;
    if (rail || !slot || !inner || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    inner.style.transition = 'opacity .6s ease, transform .6s ease';
    inner.style.opacity = '0';
    inner.style.transform = 'translate3d(0, 48px, 0)';
    const show = () => { inner.style.opacity = ''; inner.style.transform = ''; };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { show(); io.disconnect(); } }, { rootMargin: '0px 0px -33% 0px' });
    io.observe(slot);
    return () => { io.disconnect(); inner.style.transition = ''; show(); };
  }, [rail, plans]);

  return (
    <section id={rail ? undefined : 'pricing'} className={rail ? RAIL_PANEL : 'fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12'}>
      <div data-rail-inner className="plan-layout w-full max-w-[1320px] mx-auto my-auto">
        <div className="mb-5 lg:mb-6 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <Eyebrow>Тарифы</Eyebrow>
            <h2 className="font-heading font-medium mt-2.5 text-white">
              Одна подписка и  <span className="text-[#F26522]">море возможностей</span>
            </h2>
          </div>
          <p className="max-w-[26rem] text-[15px] leading-relaxed text-[#8a8a8a]">От поиска первых клиентов до работы всей команды.</p>
        </div>
        <div className="flex flex-col">
                {bottomPlans.length > 0 && (
          <div
            ref={bizSlotRef}
            className={
              rail
                ? 'relative z-0 overflow-hidden'
                : 'mb-4 lg:mb-5'
            }
            style={rail ? { height: 0 } : undefined}
          >
            <div
              ref={bizInnerRef}
              className={rail ? 'pb-4 lg:pb-5 will-change-transform' : 'space-y-4'}
              style={rail ? { opacity: 0, transform: 'translate3d(0, 100%, 0)' } : undefined}
            >
              {bottomPlans.map((p) => {
                const i = plans.indexOf(p);
                const sub = PLAN_SUB[p.id] ?? p.badge ?? '';
                return (
                  <article
                    key={p.id}
                    className="plan-card plan-business relative min-w-0 grid grid-cols-1 md:grid-cols-[1fr_1fr] lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.25fr)_auto] gap-4 lg:gap-8 md:items-center"
                  >
                    <div>
                      <h3 className="font-heading font-medium text-white">{p.title}</h3>
                      {sub && <p className="mt-0.5 text-[13px] text-[#8a8a8a]">{sub}</p>}
                    </div>
                    <ul className="space-y-1.5 text-[14.5px] leading-snug">
                      {planRows(plans, i).map((r) => (
                        <li key={r.text} className={`flex items-start gap-2.5 ${r.on ? 'text-[#e6e6e6]' : 'text-[#5f5f5f]'}`}>
                          {r.on ? <Check className="w-4 h-4 mt-0.5 shrink-0 text-[#F26522]" aria-hidden="true" /> : <Minus className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />}
                          <span>{r.text}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap items-center justify-between gap-5 md:col-span-2 lg:col-span-1 lg:flex-nowrap lg:justify-end">
                      <p className="fx-num font-heading font-normal text-white tabular-nums whitespace-nowrap">
                        {p.priceRub.toLocaleString('ru-RU')} ₽
                        <span className="ml-2 font-sans text-[15px] text-[#8a8a8a] font-normal">/ {p.days} дн.</span>
                      </p>
                      <Cta dark>Выбрать {p.title}</Cta>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
        <div className="relative z-10 grid grid-cols-1 gap-4 lg:gap-5 md:grid-cols-3 items-stretch">
          {topPlans.map((p) => {
            const i = plans.indexOf(p);
            const hot = p.id === 'ultra';
            const sub = PLAN_SUB[p.id] ?? p.badge ?? '';
            return (
              <article key={p.id} className={`plan-card relative min-w-0 flex flex-col ${hot ? 'plan-featured' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-heading font-medium text-white">{p.title}</h3>
                  {hot && <span className="plan-label">Популярный</span>}
                </div>
                {sub && <p className="mt-1 text-[13px] text-[#8a8a8a]">{sub}</p>}
                <p className="fx-num mt-4 font-heading font-normal text-white tabular-nums">
                  {p.priceRub.toLocaleString('ru-RU')} ₽
                  <span className="ml-2 font-sans text-[15px] text-[#8a8a8a] font-normal">/ {p.days} дн.</span>
                </p>
                <ul className="mt-4 space-y-2 text-[14.5px] leading-snug">
                  {planRows(plans, i).map((r) => (
                    <li key={r.text} className={`flex items-start gap-2.5 ${r.on ? 'text-[#e6e6e6]' : 'text-[#5f5f5f]'}`}>
                      {r.on ? <Check className="w-4 h-4 mt-0.5 shrink-0 text-[#F26522]" aria-hidden="true" /> : <Minus className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />}
                      <span>{r.text}{!r.on && <span className="sr-only"> — недоступно в этом тарифе</span>}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto pt-5"><Cta dark={!hot}>Выбрать {p.title}</Cta></div>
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
      </div>
    </section>
  );
}

/* ───────── 5а. Обучение ───────── */

const EDU_DEFAULT: EducationCfg = { priceRub: 879, oldPriceRub: 1380, links: { vk: '', rutube: '', youtube: '' } };
const fmtRub = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}₽`;

const VIDEO_LINKS: Record<keyof EducationCfg['links'], string> = {
  vk: 'https://vkvideo.ru/video-243891143_456239017',
  rutube: 'https://rutube.ru/video/1a4a4fc2e530ea7a1fa5a369c2c93eb9/',
  youtube: 'https://www.youtube.com/watch?v=4TIfbx92Zc0&t=40s',
};

const VIDEO_ICONS: Record<keyof EducationCfg['links'], string> = {
  vk: '/assets/education/vk-video.png',
  rutube: '/assets/education/rutube.png',
  youtube: '/assets/education/youtube.png',
};

function Education({ rail = false }: { rail?: boolean }) {
  const [edu, setEdu] = useState<EducationCfg>(EDU_DEFAULT);
  const [support, setSupport] = useState('HelpManage');
  useEffect(() => {
    loadSiteConfig()
      .then((j) => {
        if (j.education) setEdu({ ...EDU_DEFAULT, ...j.education, links: { ...EDU_DEFAULT.links, ...j.education.links } });
        if (j.supportUsername) setSupport(j.supportUsername);
      })
      .catch(() => { /* остаются значения по умолчанию */ });
  }, []);

  // После покупки человека перенаправляет на саппорт (@HelpManage, SUPPORT_TG_USERNAME).
  const buyUrl = `https://t.me/${support.replace(/^@/, '')}`;
  const videos: { key: keyof EducationCfg['links']; label: string }[] = [
    { key: 'vk', label: 'VK Видео' },
    { key: 'rutube', label: 'RuTube' },
    { key: 'youtube', label: 'YouTube' },
  ];
  const iconBox = 'block h-14 sm:h-[71px] shrink-0 transition-transform duration-300';

  return (
    <section id={rail ? undefined : 'education'} className={rail ? RAIL_PANEL : 'fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12'}>
      <div data-rail-inner className="w-full max-w-[1320px] mx-auto my-auto">
        <SectionHead eyebrow="Обучение" line1="Без знаний —" line2="нет смысла" aside="Прозрачные тарифы. Никаких сюрпризов в чеке. Только знания, практика и поддержка." />
        <div className="grid grid-cols-1 gap-6 lg:gap-8 lg:grid-cols-[0.85fr_1fr] items-stretch">
          {/* Поток V2 */}
          <article className="relative min-w-0 rounded-[32px] lg:rounded-[56px] border-2 border-[#F26522] bg-black p-7 sm:p-10 lg:p-12 flex flex-col">
            <h3 className="fx-num font-heading font-medium text-white tracking-tight">Поток V2</h3>
            <p className="mt-5 max-w-[34rem] text-[15px] sm:text-[17px] leading-snug text-white/80">
              Полный курс с наставником. В программу входит: настройка правильного общения с клиентами ( теория + практика ), оформление профилей, правильный выход на ЛПР, разбор хуков, настройка речи и немного психологии
            </p>
            <div className="mt-auto pt-12 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
              <div>
                {edu.oldPriceRub > 0 && (
                  <p className="font-heading font-normal tabular-nums text-[28px] sm:text-[36px] leading-none text-white/35 line-through decoration-2">
                    <span className="sr-only">Старая цена: </span>{fmtRub(edu.oldPriceRub)}
                  </p>
                )}
                <p className="mt-2 flex items-center gap-2 sm:gap-3 font-heading font-normal tabular-nums text-white leading-none text-[48px] sm:text-[64px]">
                  <Flame className="w-8 h-8 sm:w-11 sm:h-11 text-[#F26522] shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span><span className="sr-only">Цена: </span>{fmtRub(edu.priceRub)}</span>
                </p>
              </div>
              <a
                href={buyUrl}
                target="_blank"
                rel="noreferrer"
                className="group inline-flex items-center gap-4 rounded-full px-1 py-2 text-[16px] sm:text-[18px] font-medium text-white hover:text-[#F26522] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F26522]"
              >
                Приобрести
                <ArrowRight className="w-8 h-8 transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
              </a>
            </div>
          </article>

          {/* Бесплатный видеообзор */}
          <article
            className="relative min-w-0 overflow-hidden rounded-[32px] lg:rounded-[56px] p-7 sm:p-10 lg:p-12 flex flex-col min-h-[420px]"
            style={{
              background:
                'radial-gradient(70% 75% at 100% 100%, #c2501f 0%, rgba(194,80,31,0.55) 38%, rgba(194,80,31,0) 72%), radial-gradient(60% 55% at 100% 0%, rgba(120,50,20,0.75) 0%, rgba(120,50,20,0) 70%), #050403',
            }}
          >
            <span className="absolute top-7 right-7 sm:top-9 sm:right-9 rounded-full border border-white/10 bg-white/[0.08] px-6 py-3 text-[16px] sm:text-[18px] font-medium text-white backdrop-blur-sm">Бесплатно</span>
            <h3 className="fx-num font-heading font-medium text-white tracking-tight mt-14 sm:mt-0 sm:max-w-[70%]">Видеообзор парсера</h3>
            <p className="mt-5 max-w-[28rem] text-[15px] sm:text-[17px] leading-snug text-white/80">Показали как выжать с парсера максимум и получить качественную информацию о клиентах</p>
            <div className="mt-auto pt-12 flex flex-wrap items-center gap-x-5 gap-y-4">
              <p className="flex items-center gap-3 text-[15px] sm:text-[17px] font-medium leading-tight text-white">
                <span className="max-w-[7.5rem]">Смотрите где угодно</span>
                <ArrowRight className="w-7 h-7 shrink-0" aria-hidden="true" />
              </p>
              <ul className="flex items-center gap-3 sm:gap-5">
                {videos.map(({ key, label }) => (
                  <li key={key}>
                    <a
                      href={VIDEO_LINKS[key]}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Смотреть видеообзор: ${label}`}
                      className={`${iconBox} hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white`}
                    >
                      <img src={VIDEO_ICONS[key]} alt="" className="h-full w-auto" draggable={false} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ───────── Рельс: тарифы → (вправо) → обучение → дальше вниз ─────────
   На ПК (≥1024px) секции закрепляются на экране, а вертикальная прокрутка двигает их
   по горизонтали: тарифы уезжают влево, справа выезжает «Обучение», затем страница
   продолжает идти вниз. На мобильных, при «уменьшении движения» и на очень низких окнах
   секции просто идут друг под другом. */

const RAIL_PANEL = 'w-1/2 shrink-0 h-full overflow-y-auto flex flex-col px-8 xl:px-12 py-4';

function PricingEducationRail() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const bizSlotRef = useRef<HTMLDivElement>(null);
  const bizInnerRef = useRef<HTMLDivElement>(null);

  const [rail, setRail] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Чисто горизонтальный рельс (sticky top-0) всегда включён на ПК (≥1024px) без уменьшения блоков.
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const evaluate = () => {
      const w = document.documentElement.clientWidth;
      const h = window.innerHeight;
      setRail(w >= 1280 && h >= 900 && !reduce.matches);
      setSize((o) => (o.w === w && o.h === h ? o : { w, h }));
    };
    evaluate();
    window.addEventListener('resize', evaluate);
    reduce.addEventListener('change', evaluate);
    return () => { window.removeEventListener('resize', evaluate); reduce.removeEventListener('change', evaluate); };
  }, []);

  const preTrigger = Math.round(size.h * 0.34);
  const revealDist = Math.round(size.h * 0.62);
  const hStart = Math.max(0, revealDist - preTrigger);
  const totalScroll = hStart + size.w;

  // Фаза 1: при прокрутке к 2/3 блока тарифов карточка Business плавно выезжает из-под Start/PRO/Ultra,
  // сдвигая заголовок выше без наложения. Фаза 2: строго горизонтальный сдвиг к «Обучению».
  useEffect(() => {
    const wrap = wrapRef.current;
    const track = trackRef.current;
    if (!wrap || !track) return;
    if (!rail) {
      track.style.transform = '';
      if (bizSlotRef.current) bizSlotRef.current.style.height = '';
      if (bizInnerRef.current) {
        bizInnerRef.current.style.opacity = '';
        bizInnerRef.current.style.transform = '';
      }
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const rect = wrap.getBoundingClientRect();
      const scrolled = Math.max(0, -rect.top);

      // Непрерывный прогресс раскрытия Business от rect.top = preTrigger (0) до rect.top = preTrigger - revealDist (1).
      const rOffset = Math.max(0, preTrigger - rect.top);
      const pReveal = Math.min(1, Math.max(0, rOffset / Math.max(1, revealDist)));
      const re = pReveal * pReveal * (3 - 2 * pReveal);

      const slot = bizSlotRef.current;
      const inner = bizInnerRef.current;
      if (slot && inner) {
        const fullH = inner.offsetHeight;
        slot.style.height = `${Math.round(fullH * re)}px`;
        inner.style.opacity = `${re.toFixed(3)}`;
        inner.style.transform = `translate3d(0, ${((1 - re) * 100).toFixed(2)}%, 0)`;
        inner.style.pointerEvents = re > 0.6 ? 'auto' : 'none';
      }

      const hProg = size.w > 0 ? Math.min(1, Math.max(0, (scrolled - hStart) / Math.max(1, totalScroll - hStart))) : 0;
      const e = hProg * hProg * (3 - 2 * hProg);
      track.style.transform = `translate3d(${-e * 50}%,0,0)`;
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    const mo = new MutationObserver(onScroll);
    mo.observe(wrap, { childList: true, subtree: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
    if (ro && bizInnerRef.current) ro.observe(bizInnerRef.current);
    (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready?.then(onScroll).catch(() => {});
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      mo.disconnect();
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rail, size.w, size.h, preTrigger, revealDist, hStart, totalScroll]);

  return (
    <div ref={wrapRef} className="relative" style={rail ? { height: size.h + totalScroll } : undefined}>
      {rail && (
        <>
          {/* Якоря меню: #pricing — начало рельса, #education — конец горизонтального хода */}
          <div id="pricing" aria-hidden="true" className="absolute left-0 top-0 h-px w-px pointer-events-none" />
          <div id="education" aria-hidden="true" className="absolute left-0 h-px w-px pointer-events-none" style={{ top: totalScroll }} />
        </>
      )}
      <div className={rail ? 'sticky top-0 overflow-hidden' : undefined} style={rail ? { height: size.h } : undefined}>
        <div ref={trackRef} className={rail ? 'flex h-full w-[200%] will-change-transform' : undefined}>
          <Pricing rail={rail} bizSlotRef={bizSlotRef} bizInnerRef={bizInnerRef} />
          <Education rail={rail} />
        </div>
      </div>
    </div>
  );
}

/* ───────── 6. Вопросы ───────── */

const FAQ: [string, string][] = [
  ['Откуда берутся данные?', 'Из открытых источников: карточки компаний на картах и публичные Telegram-чаты. Мы ничего не выдумываем: если данные получить не удалось, вы увидите сообщение об ошибке, а не пустые цифры.'],
  ['Что я увижу без подписки?', 'Количество найденных компаний или людей и три строки с замаскированными данными. Контакты и выгрузка CSV открываются после оплаты.'],
  ['Как быстро открывается доступ после оплаты?', 'Оплата проходит через CryptoBot, xRocket или по реквизитам через поддержку @HelpManage. Как только платёж подтверждён, подписка включается автоматически, а в Telegram приходит уведомление.'],
  ['Как запросить возврат?', 'Напишите в поддержку @HelpManage, укажите аккаунт Fracs, дату и сумму оплаты и, при желании, причину обращения. Условия отказа и возврата описаны в оферте; обращения рассматриваются в соответствии с законодательством РФ.'],
  ['Как проверяется, что сайта нет?', 'В выдачу попадают компании, у которых в открытых данных сайт не указан. Данные бывают неполными, поэтому перед звонком стоит быстро проверить компанию самостоятельно.'],
  ['Сколько запросов можно делать?', 'Действуют суточные лимиты, они нужны для стабильной работы сервиса. Актуальный остаток виден в личном кабинете.'],
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="fx-section py-24 lg:py-36 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1320px] mx-auto grid grid-cols-1 gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <Eyebrow>Вопросы</Eyebrow>
          <h2 className="font-heading font-medium mt-5 text-white">
            Частые
            <br />
            <span className="text-[#F26522]">вопросы</span>
          </h2>
          <p className="mt-6 max-w-[26rem] text-[15px] leading-relaxed text-[#8a8a8a]">Не нашли ответ? Напишите нам в Telegram — отвечаем в течение дня.</p>
          <div className="mt-8">
            <Cta dark href="https://t.me/HelpManage" external>Написать в Telegram</Cta>
          </div>
        </div>
        <div className="border-t border-white/8 lg:border-t-0">
          {FAQ.map(([q, a], i) => {
            const isOpen = open === i;
            return (
              <div key={q} className="border-b border-white/8 first:lg:border-t-0">
                <h3>
                  <button type="button" id={`faq-q-${i}`} aria-expanded={isOpen} aria-controls={`faq-a-${i}`} onClick={() => setOpen(isOpen ? null : i)} className="w-full py-6 sm:py-7 flex items-center justify-between gap-6 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F26522]">
                    <span className="font-heading font-medium text-white">{q}</span>
                    {isOpen ? <Minus className="w-5 h-5 shrink-0 text-[#F26522]" aria-hidden="true" /> : <Plus className="w-5 h-5 shrink-0 text-[#F26522]" aria-hidden="true" />}
                  </button>
                </h3>
                <div id={`faq-a-${i}`} role="region" aria-labelledby={`faq-q-${i}`} className={`grid transition-[grid-template-rows] duration-300 ${isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                  <div className="overflow-hidden">
                    <p className="pb-7 max-w-[40rem] text-[15px] leading-relaxed text-[#8a8a8a]">{a}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ───────── 7. Финальный призыв и подвал ───────── */

function Closing() {
  return (
    <section className="fx-section px-5 sm:px-8 lg:px-12 py-20 lg:py-28">
      <div className="w-full max-w-[1320px] mx-auto fx-final rounded-[32px] lg:rounded-[40px] p-8 sm:p-12 lg:p-16 grid grid-cols-1 gap-10 lg:grid-cols-[1.6fr_1fr] lg:items-end">
        <h2 className="font-heading font-medium text-white">
          Клиенты уже ищут&nbsp;вас.
          <br />
          Осталось их найти.
        </h2>
        <div>
          <p className="max-w-[28rem] text-[15px] leading-relaxed text-[#f1d9c9]">Первый поиск — бесплатно: увидите количество и примеры контактов ещё до оплаты.</p>
          <div className="mt-7">
            <Cta dark>Попробовать поиск</Cta>
          </div>
        </div>
      </div>
    </section>
  );
}

const FOOTER_COLUMNS = [
  { title: 'Продукт', links: [
    { label: 'Источники', href: '#sources' },
    { label: 'Как это работает', href: '#how' },
    { label: 'Тарифы', href: '#pricing' },
    { label: 'Личный кабинет', href: '/app' },
  ] },
  { title: 'Информация', links: [
    { label: 'Обучение', href: '#education' },
    { label: 'Вопросы и ответы', href: '#faq' },
    { label: 'Оферта', href: '/offer' },
    { label: 'Конфиденциальность', href: '/privacy' },
    { label: 'Условия', href: '/terms' },
  ] },
  { title: 'Поддержка', links: [
    { label: 'Telegram · @HelpManage', href: 'https://t.me/HelpManage' },
  ] },
];

/* ───────── страница ───────── */

export default function App() {
  const [menu, setMenu] = useState(false);
  const links = [['Источники', '#sources'], ['Как это работает', '#how'], ['Расчёт', '#calc'], ['Тарифы', '#pricing'], ['Обучение', '#education'], ['Вопросы', '#faq']];
  return (
    <div className="fx-landing fx-bg min-h-screen text-white font-sans antialiased selection:bg-[#F26522] selection:text-white">
      <section className="fx-section fx-hero relative">
        <header className="absolute top-4 sm:top-6 inset-x-0 z-30 w-full max-w-[1440px] mx-auto px-4 sm:px-6">
          <nav className="ember-glass rounded-full p-[4px] flex items-center justify-between">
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
          description="Поиск тёплых лидов в 2ГИС и Telegram, сборка и публикация сайтов с Fracs AI, API нейросетей и рассылки владельцам — в одном кабинете."
          prompts={[
            'найти компании без сайта в 2ГИС…',
            'собрать сайт для клиента через Fracs AI…',
            'кто сегодня ищет подрядчика в Telegram…',
            'опубликовать лендинг на .fracs.pro…',
          ]}
          ctaLabel="Начать работу"
          onSubmit={() => { window.location.href = '/app'; }}
          proof="Поиск лидов, Fracs AI, API нейросетей и хостинг — единая платформа"
          avatars={['АП', 'МК', 'ДВ']}
          palette="ember"
          height="100svh"
        />
      </section>

      <Sources />
      <HowItWorks />
      <Stats />
      <Calculator />
      <Reviews />
      <PricingEducationRail />
      <Faq />
      <Closing />
      <HalftoneWordmarkFooter
        wordmark="fracs"
        label="Fracs"
        meta="Самозанятый Мурзин Семен Константинович · ИНН 920004048610"
        columns={FOOTER_COLUMNS}
        palette={{ background: '#0b0908', ink: '#f3e6dc', warm: '#F26522' }}
        crop={0}
      />
    </div>
  );
}
