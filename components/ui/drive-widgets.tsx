"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useAnimationFrame, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import { ArrowRight, ArrowUp, Check, CornerUpLeft, CornerUpRight, Flag, MapPin, Pause, Zap, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/*  Типы                                                                      */
/* -------------------------------------------------------------------------- */

export interface NearClient {
  name: string;
  /** Расстояние до клиента, км */
  distance: number;
  /** Например "чек 60 000 ₽" */
  power?: string;
}

export interface DriveWidgetsProps {
  /** Стартовый прогресс к цели месяца, 0–100 */
  defaultLevel?: number;
  /** Цель месяца, ₽ */
  goal?: number;
  client?: NearClient;
  /** Куда ведёт маршрут */
  destination?: string;
  /** Лимит скорости на бейдже, км/ч */
  speedLimit?: number;
  /** До какой отметки доезжает оплата клиента, % цели */
  chargeTo?: number;
  /** % цели в секунду в пути (скорость демо) */
  incomePerSecond?: number;
  /** % цели в секунду во время оплаты (скорость демо) */
  payPerSecond?: number;
  className?: string;
}

type Target = "trip" | "client";
type Dir = "left" | "right" | "straight";
type Pt = [number, number];
type Route = { d: string; samples: Pt[]; cum: number[]; total: number; turns: { at: number; dir: Dir; street: string }[]; end: Pt };

/* -------------------------------------------------------------------------- */
/*  Тон — весь блок в стиле сайта: чёрно-белый + оранжевый                    */
/* -------------------------------------------------------------------------- */

const TONE = "#F26522";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rub = (n: number) => Math.round(n).toLocaleString("ru-RU");

const CARD =
  "relative mx-auto h-[444px] w-full max-w-[352px] shrink-0 select-none overflow-hidden rounded-[34px] bg-[#0f0f11] text-white ring-1 ring-white/[0.08] lg:max-w-none " +
  "shadow-[0_40px_80px_-36px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.09)] " +
  "before:pointer-events-none before:absolute before:inset-0 before:bg-[radial-gradient(120%_70%_at_0%_0%,rgba(255,255,255,0.07),transparent_60%)]";

/* -------------------------------------------------------------------------- */
/*  Карточка заработка                                                        */
/* -------------------------------------------------------------------------- */

const BW = 280, BH = 128, CELLS = 5, GAP = 7, CW = (BW - GAP * (CELLS - 1)) / CELLS;

interface EarnCardProps {
  level: number;
  goal: number;
  charging: boolean;
  minutesLeft: number;
  chargeTo: number;
  client: NearClient;
  routing: boolean;
  onLevel: (level: number) => void;
  onToggleCharging: () => void;
  onRoute: () => void;
}

function EarnCard({ level, goal, charging, minutesLeft, chargeTo, client, routing, onLevel, onToggleCharging, onRoute }: EarnCardProps) {
  const uid = useId().replace(/:/g, "");
  const reduce = useReducedMotion();
  const spring = useSpring(level, { stiffness: 170, damping: 26, mass: 0.6 });
  useEffect(() => spring.set(level), [level, spring]);
  const earned = useTransform(spring, (v) => rub((v / 100) * goal));
  const left = useTransform(spring, (v) => rub(((100 - v) / 100) * goal));
  const fillW = useTransform(spring, (v) => (clamp(v, 0, 100) / 100) * BW);
  const handleX = useTransform(fillW, (v) => clamp(v, 4, BW - 4) - 1.5);
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(false);

  const fromPointer = (e: ReactPointerEvent) => {
    const r = track.current!.getBoundingClientRect();
    onLevel(clamp(Math.round(((e.clientX - r.left) / r.width) * 100), 1, 100));
  };
  const onKey = (e: ReactKeyboardEvent) => {
    const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0);
    if (step) { e.preventDefault(); onLevel(clamp(Math.round(level) + step, 1, 100)); }
  };
  const nearGoal = level >= 80;

  return (
    <section className={cn(CARD, "flex flex-col p-5")} aria-label="Заработок за месяц">
      {/* мягкое оранжевое свечение в углу карточки */}
      <motion.div aria-hidden className="pointer-events-none absolute -left-10 top-24 h-48 w-48 rounded-full bg-[#F26522] blur-3xl" animate={{ opacity: charging ? 0.3 : 0.16 }} transition={{ duration: 0.6 }} />

      <header className="relative flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[13px] text-white/50">
          <Zap className="size-3.5" strokeWidth={2} />
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={charging ? "c" : nearGoal ? "g" : "b"} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
              {charging ? `Оплата · ${Math.max(1, minutesLeft)} мин до цели` : nearGoal ? "Клиент уже близко" : "Заработок за месяц"}
            </motion.span>
          </AnimatePresence>
        </div>
        <motion.button
          type="button"
          onClick={onToggleCharging}
          aria-pressed={charging}
          aria-label={charging ? "Остановить оплату" : "Отметить оплату клиента"}
          whileTap={{ scale: 0.9 }}
          className="relative inline-flex size-8 items-center justify-center rounded-full bg-white/[0.07] text-white/70 outline-none ring-1 ring-white/10 transition-colors hover:bg-white/[0.12] focus-visible:ring-2 focus-visible:ring-white/60"
          style={charging ? { backgroundColor: TONE, color: "#0f0f11" } : undefined}
        >
          <Zap className="size-4" fill={charging ? "currentColor" : "none"} strokeWidth={2} />
          {charging && !reduce && <motion.span className="absolute inset-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${TONE}` }} animate={{ scale: [1, 1.7], opacity: [0.7, 0] }} transition={{ duration: 1.2, repeat: Infinity, ease: "easeOut" }} />}
        </motion.button>
      </header>

      <div className="relative mt-3 flex items-end justify-between">
        <p className="text-[44px] font-medium leading-[0.9] tracking-[-0.04em] tabular-nums">
          <motion.span>{earned}</motion.span>
          <span className="ml-0.5 text-[24px] tracking-normal text-white/45">₽</span>
        </p>
        <p className="pb-0.5 text-right leading-tight">
          <span className="block text-[16px] font-medium tabular-nums tracking-tight"><motion.span>{left}</motion.span> ₽</span>
          <span className="block text-[12.5px] text-white/45">до цели</span>
        </p>
      </div>

      {/* прогресс к цели — тоже слайдер: тяните, кликайте или используйте стрелки */}
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Прогресс к цели месяца"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(level)}
        aria-valuetext={`${Math.round(level)} процентов цели`}
        onKeyDown={onKey}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(true); fromPointer(e); }}
        onPointerMove={(e) => drag && fromPointer(e)}
        onPointerUp={() => setDrag(false)}
        onPointerCancel={() => setDrag(false)}
        className="group relative mt-5 cursor-ew-resize touch-none rounded-[24px] outline-none focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:ring-offset-4 focus-visible:ring-offset-[#0f0f11]"
      >
        <svg viewBox={`0 0 ${BW} ${BH}`} className="block w-full overflow-visible" aria-hidden>
          <defs>
            <clipPath id={`${uid}c`}>{Array.from({ length: CELLS }, (_, i) => <rect key={i} x={i * (CW + GAP)} width={CW} height={BH} rx={22} />)}</clipPath>
            <clipPath id={`${uid}f`}><motion.rect width={fillW} height={BH} /></clipPath>
            <filter id={`${uid}g`} x="-40%" y="-60%" width="180%" height="220%"><feGaussianBlur stdDeviation="16" /></filter>
            <linearGradient id={`${uid}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.34" /><stop offset="0.45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.22" /></linearGradient>
            <linearGradient id={`${uid}w`} x1="0" x2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.5" stopColor="#fff" stopOpacity="0.5" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
            <pattern id={`${uid}d`} width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.65" fill="#000" opacity="0.2" /></pattern>
          </defs>
          <motion.rect y={10} height={BH - 20} width={fillW} filter={`url(#${uid}g)`} animate={{ fill: TONE, opacity: charging ? 0.75 : 0.5 }} transition={{ duration: 0.6 }} />
          {Array.from({ length: CELLS }, (_, i) => <rect key={i} x={i * (CW + GAP) + 0.5} y={0.5} width={CW - 1} height={BH - 1} rx={21.5} fill="rgba(255,255,255,0.035)" stroke="rgba(255,255,255,0.09)" />)}
          <g clipPath={`url(#${uid}c)`}>
            <motion.rect width={fillW} height={BH} fill={TONE} />
            <motion.rect width={fillW} height={BH} fill={`url(#${uid}d)`} />
            <motion.rect width={fillW} height={BH} fill={`url(#${uid}s)`} />
            {charging && !reduce && (
              <g clipPath={`url(#${uid}f)`}>
                <motion.rect y={0} width={90} height={BH} fill={`url(#${uid}w)`} initial={{ x: -90 }} animate={{ x: BW }} transition={{ duration: 1.3, repeat: Infinity, ease: "linear" }} />
              </g>
            )}
          </g>
          <motion.rect x={handleX} y={BH / 2 - 22} width={3} height={44} rx={1.5} fill="#fff" className={cn("transition-opacity duration-200", drag ? "opacity-90" : "opacity-0 group-hover:opacity-60 group-focus-visible:opacity-90")} />
        </svg>
        <div className="mt-2.5 flex justify-between px-0.5 text-[10.5px] tabular-nums text-white/35" aria-hidden>
          {[0, 20, 40, 60, 80, 100].map((n) => <span key={n} className={cn("transition-colors", Math.round(level) >= n && n > 0 && "text-white/70")}>{n}</span>)}
        </div>
      </div>

      <footer className="relative mt-auto border-t border-white/[0.07] pt-3.5">
        <p className="flex items-center gap-1.5 text-[12px] text-white/40"><MapPin className="size-3" /> Ближайший клиент{client.power && ` · ${client.power}`}</p>
        <div className="mt-2 flex items-center gap-2.5">
          <span className="rounded-[9px] bg-white/[0.08] px-2 py-1 text-[12px] font-medium tabular-nums text-white/85 ring-1 ring-white/[0.06]">{client.distance} км</span>
          <span className="min-w-0 flex-1 truncate text-[14.5px]">{client.name}</span>
          <motion.button
            type="button"
            onClick={onRoute}
            aria-pressed={routing}
            aria-label={routing ? "Отменить маршрут к клиенту" : "Проложить маршрут к клиенту"}
            whileTap={{ scale: 0.9 }}
            className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-[#0f0f11] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0f0f11]"
            style={routing ? { backgroundColor: TONE } : undefined}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={routing ? "on" : "off"} initial={{ scale: 0.4, opacity: 0, rotate: -40 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} exit={{ scale: 0.4, opacity: 0, rotate: 40 }} transition={{ duration: 0.18 }}>
                {routing ? <Check className="size-4" strokeWidth={2.8} /> : <ArrowRight className="size-4" strokeWidth={2.4} />}
              </motion.span>
            </AnimatePresence>
            {nearGoal && !routing && !charging && !reduce && <motion.span className="absolute inset-0 rounded-full ring-2 ring-white" animate={{ scale: [1, 1.6], opacity: [0.6, 0] }} transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }} />}
          </motion.button>
        </div>
      </footer>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Карточка навигатора — «ваш клиент уже близко»                             */
/* -------------------------------------------------------------------------- */

const VW = 352, VH = 444, CX = 176, CY = 270;
const M_PER_PX = 3.6; // метров на пиксель карты
const TIME = 9; // карта движется во столько раз быстрее реального времени, чтобы демо жило

/** Маршрут в пространстве карты, для каждого отрезка — его «улица» (этап воронки). */
const TRIP: Pt[] = [[600, 1100], [600, 860], [790, 860], [790, 610], [650, 470], [650, 250]];
const TRIP_STREETS = ["Спрос", "Карты 2ГИС", "Telegram-чат", "Предложение", "Договор"];
/** Где сидит ближайший клиент относительно каждого отрезка. */
const DETOURS: Pt[][] = [[[420, 860], [420, 760]], [[900, 860], [900, 760]], [[900, 610], [900, 470]], [[510, 470], [510, 360]], [[510, 250], [510, 360]]];

function buildRoute(pts: Pt[], streets: string[], r = 30): Route {
  const s: Pt[] = [pts[0]];
  const marks: { i: number; dir: Dir; street: string }[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], [cx, cy] = pts[i + 1];
    const l1 = Math.hypot(bx - ax, by - ay), l2 = Math.hypot(cx - bx, cy - by);
    if (l1 < 1 || l2 < 1) continue;
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const p1: Pt = [bx - ((bx - ax) / l1) * rr, by - ((by - ay) / l1) * rr], p2: Pt = [bx + ((cx - bx) / l2) * rr, by + ((cy - by) / l2) * rr];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx), dot = ((bx - ax) * (cx - bx) + (by - ay) * (cy - by)) / (l1 * l2);
    for (let k = 0; k <= 8; k++) {
      const t = k / 8, u = 1 - t;
      s.push([u * u * p1[0] + 2 * u * t * bx + t * t * p2[0], u * u * p1[1] + 2 * u * t * by + t * t * p2[1]]);
      if (k === 4) marks.push({ i: s.length - 1, dir: dot > 0.94 ? "straight" : cross > 0 ? "right" : "left", street: streets[i] ?? "" });
    }
  }
  s.push(pts[pts.length - 1]);
  const cum = [0];
  for (let i = 1; i < s.length; i++) cum.push(cum[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
  return { d: "M" + s.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L"), samples: s, cum, total: cum[cum.length - 1], turns: marks.map((m) => ({ at: cum[m.i], dir: m.dir, street: m.street })), end: pts[pts.length - 1] };
}

function pointAt(route: Route, d: number) {
  const { samples: s, cum } = route;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const span = cum[i] - cum[i - 1] || 1, t = clamp((d - cum[i - 1]) / span, 0, 1);
  return { x: s[i - 1][0] + (s[i][0] - s[i - 1][0]) * t, y: s[i - 1][1] + (s[i][1] - s[i - 1][1]) * t, angle: (Math.atan2(s[i][1] - s[i - 1][1], s[i][0] - s[i - 1][0]) * 180) / Math.PI };
}

const HOME = buildRoute(TRIP, TRIP_STREETS);
const GRID_X = [60, 180, 300, 420, 510, 600, 700, 790, 900, 1010, 1130];
const GRID_Y = [130, 250, 360, 470, 610, 760, 860, 960, 1100, 1220];
const TURN_ICON: Record<Dir, LucideIcon> = { left: CornerUpLeft, right: CornerUpRight, straight: ArrowUp };
const TURN_TEXT: Record<Dir, string> = { left: "Поверните налево", right: "Поверните направо", straight: "Продолжайте путь" };

interface NavCardProps {
  target: Target;
  /** Пнуть, чтобы начать маршрут заново */
  run: number;
  moving: boolean;
  charging: boolean;
  speedLimit: number;
  destination: string;
  clientName: string;
  chargeTo: number;
  minutesLeft: number;
  onToggle: () => void;
  onDrive: (seconds: number) => void;
  onArrive: (target: Target) => void;
}

function NavCard({ target, run, moving, charging, speedLimit, destination, clientName, chargeTo, minutesLeft, onToggle, onDrive, onArrive }: NavCardProps) {
  const uid = useId().replace(/:/g, "");
  const reduce = useReducedMotion();
  const world = useRef<SVGGElement>(null);
  const ahead = useRef<SVGPathElement>(null);
  const glow = useRef<SVGPathElement>(null);
  const sim = useRef({ d: 0, heading: null as number | null, speed: 0, t: 0, done: false, tick: 0, key: "" });
  const [route, setRoute] = useState<Route>(HOME);
  const [trip, setTrip] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const [hud, setHud] = useState({ turn: 0, dist: 0, speed: 0, eta: 0, rem: 0, done: false, last: false });
  const [clock, setClock] = useState("");
  const live = useRef({ route, target, onDrive, onArrive });
  live.current = { route, target, onDrive, onArrive };

  // новая цель или перезапуск маршрута меняет путь
  const prev = useRef({ target, run });
  useEffect(() => {
    const s = sim.current;
    if (prev.current.target === target && prev.current.run === run) return; // первый монтаж
    const restarted = prev.current.run !== run;
    prev.current = { target, run };
    if (target === "client") {
      // сходим с маршрута на ближайшем перекрёстке и едем к клиенту
      const onTrip = live.current.route === HOME && !s.done;
      const leg = onTrip ? clamp(HOME.turns.filter((t) => t.at <= s.d).length, 0, TRIP.length - 2) : 0;
      const here = onTrip ? pointAt(HOME, s.d) : { x: TRIP[0][0], y: TRIP[0][1] };
      setRoute(buildRoute([[here.x, here.y], TRIP[leg + 1], ...DETOURS[leg]], ["", "Договор", "Договор"]));
      setFlash("Перенаправляем к клиенту");
    } else {
      setRoute(HOME);
      setTrip((n) => n + 1);
      s.heading = null;
      if (!restarted) setFlash("Снова в маршруте");
    }
    s.d = 0;
    s.done = false;
  }, [target, run]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1900);
    return () => clearTimeout(t);
  }, [flash]);

  useAnimationFrame((_, delta) => {
    const s = sim.current, r = live.current.route;
    const dt = Math.min(delta, 60) / 1000;
    s.t += dt;
    const next = r.turns.find((t) => t.at > s.d + 0.5);
    const toTurn = (next ? next.at : r.total) - s.d, toEnd = r.total - s.d;
    const cruise = speedLimit * 0.96 + speedLimit * 0.22 * Math.sin(s.t * 0.55) + speedLimit * 0.07 * Math.sin(s.t * 1.9);
    const want = !moving || s.done ? 0 : Math.min(cruise, 20 + toTurn * 0.75, 10 + toEnd * 0.7);
    s.speed += (want - s.speed) * Math.min(1, dt * 2.4);
    if (moving && !s.done) {
      s.d = Math.min(r.total, s.d + ((s.speed / 3.6) * dt * TIME) / M_PER_PX);
      s.tick += dt;
      if (s.tick > 0.2) { live.current.onDrive(s.tick); s.tick = 0; }
      if (s.d >= r.total - 0.5) { s.done = true; live.current.onArrive(live.current.target); }
    }
    const p = pointAt(r, s.d);
    const want2 = -90 - p.angle;
    if (s.heading == null) s.heading = want2;
    else s.heading += ((((want2 - s.heading) % 360) + 540) % 360 - 180) * Math.min(1, dt * 5.5);
    world.current?.setAttribute("transform", `translate(${CX} ${CY}) rotate(${s.heading.toFixed(2)}) translate(${(-p.x).toFixed(1)} ${(-p.y).toFixed(1)})`);
    const dash = `${Math.max(0.01, r.total - s.d).toFixed(1)} ${(r.total + 20).toFixed(1)}`;
    for (const el of [ahead.current, glow.current]) { el?.setAttribute("stroke-dasharray", dash); el?.setAttribute("stroke-dashoffset", (-s.d).toFixed(1)); }

    const turn = Math.max(0, r.turns.findIndex((t) => t.at > s.d + 0.5));
    const m = toTurn * M_PER_PX;
    const dist = m >= 1000 ? Math.round(m / 100) * 100 : m >= 100 ? Math.round(m / 10) * 10 : Math.round(m / 5) * 5;
    const h = { turn, dist, speed: Math.round(s.speed), eta: Math.max(1, Math.ceil((toEnd * M_PER_PX) / (speedLimit / 3.6) / 60)), rem: Math.round((toEnd * M_PER_PX) / 100) / 10, done: s.done, last: !next };
    const key = `${h.turn}|${h.dist}|${h.speed}|${h.eta}|${h.rem}|${h.done}|${h.last}`;
    if (key !== s.key) { s.key = key; setHud(h); }
  });

  // время прибытия = «сейчас + ETA»; считаем после монтажа, чтобы разметка совпала
  useEffect(() => {
    const t = new Date(Date.now() + hud.eta * 60000);
    setClock(`${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")}`);
  }, [hud.eta]);

  const streets = useMemo(
    () => (
      <g stroke="#fff" strokeLinecap="round" fill="none">
        <path d="M-200 700 C 200 640, 330 560, 420 420 S 760 160, 1500 120" stroke="#F26522" strokeOpacity="0.08" strokeWidth="46" />
        {GRID_X.slice(1).map((x, i) => <line key={`mx${x}`} x1={(x + GRID_X[i]) / 2} x2={(x + GRID_X[i]) / 2} y1={GRID_Y[(i * 3) % 7]} y2={GRID_Y[((i * 3) % 7) + 3]} strokeOpacity="0.035" strokeWidth="4" />)}
        {GRID_Y.slice(1).map((y, i) => <line key={`my${y}`} y1={(y + GRID_Y[i]) / 2} y2={(y + GRID_Y[i]) / 2} x1={GRID_X[(i * 2) % 7]} x2={GRID_X[((i * 2) % 7) + 4]} strokeOpacity="0.035" strokeWidth="4" />)}
        {GRID_X.map((x, i) => <line key={`x${x}`} x1={x} x2={x} y1={-300} y2={1600} strokeOpacity={i % 3 === 0 ? 0.1 : 0.065} strokeWidth={i % 3 === 0 ? 10 : 7} />)}
        {GRID_Y.map((y, i) => <line key={`y${y}`} y1={y} y2={y} x1={-300} x2={1600} strokeOpacity={i % 3 === 1 ? 0.1 : 0.065} strokeWidth={i % 3 === 1 ? 10 : 7} />)}
        <line x1={1070} y1={890} x2={370} y2={190} strokeOpacity="0.06" strokeWidth="9" />
        <line x1={-100} y1={1000} x2={500} y2={1400} strokeOpacity="0.045" strokeWidth="7" />
      </g>
    ),
    [],
  );

  const turn = route.turns[hud.turn];
  const lastLeg = hud.last || !turn;
  const goal = target === "client" ? clientName : destination;
  const Icon = hud.done ? (target === "client" ? Zap : Flag) : lastLeg ? ArrowUp : TURN_ICON[turn.dir];
  const iconKey = hud.done ? "done" : lastLeg ? "ahead" : `${hud.turn}${turn.dir}`;
  const label = charging ? "Сделка закрывается" : hud.done ? (target === "client" ? "Клиент ваш" : "План выполняется") : lastLeg ? "Ваш клиент уже близко" : TURN_TEXT[turn.dir];
  const big = charging || hud.done ? null : hud.dist >= 1000 ? [(hud.dist / 1000).toFixed(1), "км"] : [String(hud.dist), "м"];
  const sub = charging ? `Выходим на ${chargeTo}% цели` : hud.done ? (target === "client" ? "" : `новый ${destination.toLowerCase()}`) : lastLeg ? `до ${goal}` : `на ${turn.street}`;
  const over = hud.speed > speedLimit;
  const ring = 2 * Math.PI * 23;

  return (
    <section className={CARD} aria-label="Навигатор к клиенту">
      <motion.svg key={trip} viewBox={`0 0 ${VW} ${VH}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.7 }}>
        <defs>
          <filter id={`${uid}b`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7" /></filter>
          <linearGradient id={`${uid}h`} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor={TONE} stopOpacity="0.32" /><stop offset="1" stopColor={TONE} stopOpacity="0" /></linearGradient>
          <radialGradient id={`${uid}v`} cx="50%" cy="60%" r="70%"><stop offset="0.45" stopColor="#0f0f11" stopOpacity="0" /><stop offset="1" stopColor="#0f0f11" stopOpacity="0.9" /></radialGradient>
        </defs>
        <g ref={world}>
          {streets}
          <path d={route.d} fill="none" stroke="#fff" strokeOpacity="0.16" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
          <path ref={glow} d={route.d} fill="none" stroke={TONE} strokeOpacity="0.7" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round" filter={`url(#${uid}b)`} />
          <path ref={ahead} d={route.d} fill="none" stroke={TONE} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
          <g transform={`translate(${route.end[0]} ${route.end[1]})`}>
            <circle r="13" fill="#0f0f11" stroke={TONE} strokeWidth="3" />
            <circle r="4.5" fill="#fff" />
          </g>
        </g>
        <rect width={VW} height={VH} fill={`url(#${uid}v)`} />
        {/* машина закреплена на экране, карта крутится под ней */}
        <g transform={`translate(${CX} ${CY})`}>
          {moving && !reduce && <motion.circle fill="none" stroke={TONE} strokeWidth="2" initial={{ r: 14, opacity: 0.7 }} animate={{ r: [14, 36], opacity: [0.7, 0] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }} />}
          <motion.path d="M-7 -8 L-46 -128 Q0 -146 46 -128 L7 -8 Z" fill={`url(#${uid}h)`} animate={{ opacity: moving ? 1 : 0 }} transition={{ duration: 0.5 }} />
          <circle r="24" fill={TONE} opacity="0.16" />
          <path d="M0 -17 L13.5 13 Q0 5.5 -13.5 13 Z" fill="#fff" stroke="#fff" strokeWidth="3" strokeLinejoin="round" style={{ filter: "drop-shadow(0 4px 10px rgba(0,0,0,.55))" }} />
        </g>
      </motion.svg>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[168px] bg-gradient-to-b from-[#0f0f11] via-[#0f0f11]/75 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[150px] bg-gradient-to-t from-[#0f0f11] via-[#0f0f11]/80 to-transparent" />

      <button type="button" onClick={onToggle} aria-label={moving ? "Поставить навигацию на паузу" : "Продолжить движение"} className="absolute inset-0 rounded-[34px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/50" />

      <div className="pointer-events-none relative flex h-full flex-col justify-between p-5">
        <div className="flex items-start justify-between gap-3">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={`${iconKey}${charging}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22 }} className="min-w-0">
              <p className="text-[14px] text-white/55">{label}</p>
              {big ? (
                <p className="mt-1 text-[44px] font-medium leading-none tracking-[-0.04em] tabular-nums">{big[0]}<span className="ml-1.5 text-[18px] tracking-normal text-white/50">{big[1]}</span></p>
              ) : (
                <p className="mt-1.5 truncate text-[30px] font-medium leading-none tracking-[-0.03em]">{charging && target === "trip" ? "Оплата идёт" : goal}</p>
              )}
              <p className="mt-2 h-4 truncate text-[12.5px] text-white/40">{sub}</p>
            </motion.div>
          </AnimatePresence>
          <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white/[0.08] ring-1 ring-white/10 backdrop-blur-md">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={`${iconKey}${charging}`} initial={{ opacity: 0, scale: 0.5, rotate: -30 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 0.5, rotate: 30 }} transition={{ duration: 0.2 }}>
                <Icon className="size-6" strokeWidth={2.2} style={hud.done || charging ? { color: TONE } : undefined} />
              </motion.span>
            </AnimatePresence>
          </div>
        </div>

        <div className="absolute inset-x-0 top-[138px] flex justify-center" aria-live="polite">
          <AnimatePresence mode="wait">
            {(flash || (!moving && !charging && !hud.done && !reduce)) && (
              <motion.div key={flash ?? "paused"} initial={{ opacity: 0, y: 10, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.96 }} transition={{ type: "spring", stiffness: 380, damping: 28 }} className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#0f0f11] shadow-lg">
                {flash ? <span className="size-1.5 rounded-full" style={{ background: TONE }} /> : <Pause className="size-3" fill="currentColor" />}
                {flash ?? "Клиент ждёт · нажмите, чтобы продолжить"}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex items-end justify-between">
          <div>
            <p className="text-[14px] text-white/55">{charging ? "Сделка через" : target === "client" ? "Клиент через" : "Цель через"}</p>
            <p className="mt-1 text-[36px] font-medium leading-none tracking-[-0.04em] tabular-nums">{charging ? Math.max(1, minutesLeft) : hud.done ? 0 : hud.eta}<span className="ml-1.5 text-[16px] tracking-normal text-white/50">мин</span></p>
            <p className="mt-2 text-[12.5px] tabular-nums text-white/40">{charging ? `затем ${destination.toLowerCase()}` : `${hud.rem.toFixed(1)} км${clock ? ` · ${clock}` : ""}`}</p>
          </div>
          <div className="relative flex size-[58px] items-center justify-center" role="img" aria-label={`${hud.speed} километров в час, лимит ${speedLimit}`}>
            <svg viewBox="0 0 58 58" className="absolute inset-0 -rotate-90">
              <circle cx="29" cy="29" r="23" fill="rgba(15,15,17,0.7)" stroke="rgba(255,255,255,0.12)" strokeWidth="3.5" />
              <circle cx="29" cy="29" r="23" fill="none" stroke={over ? TONE : "#fff"} strokeWidth="3.5" strokeLinecap="round" strokeDasharray={ring} strokeDashoffset={ring * (1 - clamp(hud.speed / (speedLimit * 1.3), 0, 1))} style={{ transition: "stroke-dashoffset .35s linear, stroke .3s" }} />
            </svg>
            <span className="relative text-center leading-none">
              <span className="block text-[17px] font-semibold tabular-nums">{hud.speed}</span>
              <span className="mt-0.5 block text-[8px] font-medium uppercase tracking-wide text-white/55">км/ч</span>
            </span>
            <span className="absolute -right-1 -top-1 flex size-[22px] items-center justify-center rounded-full bg-white text-[9.5px] font-bold tabular-nums text-[#0f0f11] ring-2 ring-[#F26522]">{speedLimit}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  3D-наклон карточки за курсором                                            */
/* -------------------------------------------------------------------------- */

function Tilt({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rotateX = useSpring(useTransform(my, [-0.5, 0.5], [7, -7]), { stiffness: 240, damping: 22 });
  const rotateY = useSpring(useTransform(mx, [-0.5, 0.5], [-7, 7]), { stiffness: 240, damping: 22 });
  if (reduce) return <>{children}</>;
  return (
    <div
      ref={ref}
      onPointerMove={(e) => {
        const r = ref.current!.getBoundingClientRect();
        mx.set((e.clientX - r.left) / r.width - 0.5);
        my.set((e.clientY - r.top) / r.height - 0.5);
      }}
      onPointerLeave={() => { mx.set(0); my.set(0); }}
      className="[perspective:1100px]"
    >
      <motion.div style={{ rotateX, rotateY, transformStyle: "preserve-3d" }}>{children}</motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Карточка карты — адрес клиента и точки других клиентов                    */
/* -------------------------------------------------------------------------- */

const MAP_VW = 352, MAP_VH = 444;
/** Точка «адрес клиента» — центр карты. */
const CLIENT_PT = { x: 176, y: 196 };
/** Соседние клиенты проявляются вокруг адреса по одному. */
const NEARBY: { x: number; y: number; name: string; dist: string; deal: string }[] = [
  { x: 80, y: 148, name: "Детейлин-студия", dist: "2,1 км", deal: "чек 38 000 ₽" },
  { x: 282, y: 140, name: "Кофейня «Зерно»", dist: "3,4 км", deal: "чек 22 000 ₽" },
  { x: 64, y: 262, name: "Шиномонтаж", dist: "4,8 км", deal: "чек 17 000 ₽" },
  { x: 286, y: 258, name: "Автостоянка", dist: "6,2 км", deal: "чек 14 000 ₽" },
];

function MapMarker({
  x, y, main = false, title, sub, shown,
}: {
  x: number; y: number; main?: boolean; title: string; sub: string; shown: boolean;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className="absolute"
      style={{ left: `${(x / MAP_VW) * 100}%`, top: `${(y / MAP_VH) * 100}%` }}
      initial={false}
      animate={{ opacity: shown ? 1 : 0, scale: shown ? 1 : 0.4 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
    >
      <div className="relative -translate-x-1/2 -translate-y-1/2">
        <div className="flex w-max flex-col items-center gap-2">
          <span className="relative flex items-center justify-center">
            {main && !reduce && (
              <motion.span
                className="absolute size-3.5 rounded-full"
                style={{ boxShadow: `0 0 0 2px ${TONE}` }}
                animate={{ scale: [1, 2.4], opacity: [0.7, 0] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
              />
            )}
            <span
              className={cn("block rounded-full", main ? "size-3.5" : "size-2")}
              style={main
                ? { background: TONE, boxShadow: "0 0 0 5px rgba(242, 101, 34, 0.16)" }
                : { background: "rgba(255,255,255,0.55)" }}
            />
          </span>
          <span className="whitespace-nowrap rounded-lg bg-black/55 px-2 py-1 text-center ring-1 ring-white/10 backdrop-blur-sm">
            <span className={cn("block leading-tight", main ? "text-[11px] font-medium text-white" : "text-[10.5px] text-white/85")}>{title}</span>
            <span className="block text-[10px] leading-tight text-white/40 tabular-nums">{sub}</span>
          </span>
        </div>
      </div>
    </motion.div>
  );
}

function MapCard({ client }: { client: NearClient }) {
  const reduce = useReducedMotion();
  const [count, setCount] = useState(reduce ? NEARBY.length : 0);
  useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => setCount((n) => (n >= NEARBY.length ? 0 : n + 1)), 1400);
    return () => clearInterval(t);
  }, [reduce]);
  const found = 8 + count;

  return (
    <section className={CARD} aria-label="Клиенты рядом">
      {/* та же абстрактная карта улиц, что и в навигаторе */}
      <svg viewBox={`0 0 ${MAP_VW} ${MAP_VH}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <radialGradient id="map-halo" cx="50%" cy="53%" r="62%">
            <stop offset="0.4" stopColor={TONE} stopOpacity="0.13" />
            <stop offset="1" stopColor={TONE} stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width={MAP_VW} height={MAP_VH} fill="url(#map-halo)" />
        <g stroke="#fff" strokeLinecap="round" fill="none">
          {GRID_X.filter((x) => x < 380).map((x, i) => <line key={`gx${x}`} x1={x - 60} x2={x + 40} y1={-40} y2={484} strokeOpacity={i % 3 === 0 ? 0.1 : 0.06} strokeWidth={i % 3 === 0 ? 9 : 6} />)}
          {GRID_Y.filter((y) => y < 460).map((y, i) => <line key={`gy${y}`} y1={y - 40} y2={y + 40} x1={-60} x2={412} strokeOpacity={i % 3 === 1 ? 0.1 : 0.06} strokeWidth={i % 3 === 1 ? 9 : 6} />)}
          <line x1={360} y1={-30} x2={10} y2={480} strokeOpacity="0.06" strokeWidth="8" />
        </g>
      </svg>

      {/* точки клиентов поверх карты */}
      <div className="absolute inset-0">
        <MapMarker x={CLIENT_PT.x} y={CLIENT_PT.y} main title="ул. Автозаводская, 42" sub={client.name} shown />
        {NEARBY.map((c, i) => (
          <MapMarker key={c.name} x={c.x} y={c.y} title={c.name} sub={`${c.dist} · ${c.deal}`} shown={i < count} />
        ))}
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 h-[150px] bg-gradient-to-b from-[#0f0f11] via-[#0f0f11]/75 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[190px] bg-gradient-to-t from-[#0f0f11] via-[#0f0f11]/85 to-transparent" />

      <div className="pointer-events-none relative flex h-full flex-col justify-between p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[14px] text-white/55">Клиенты рядом</p>
            <p className="mt-1 text-[44px] font-medium leading-none tracking-[-0.04em] tabular-nums">
              {found}
              <span className="ml-1.5 text-[18px] tracking-normal text-white/50">клиентов</span>
            </p>
            <p className="mt-2 h-4 whitespace-nowrap text-[12.5px] text-white/40">в радиусе 5 км · поиск вживую</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10">
            <span className="relative flex size-1.5">
              {!reduce && <motion.span className="absolute inline-flex size-1.5 rounded-full" style={{ background: TONE }} animate={{ scale: [1, 2.2], opacity: [0.6, 0] }} transition={{ duration: 1.2, repeat: Infinity, ease: "easeOut" }} />}
              <span className="relative inline-flex size-1.5 rounded-full" style={{ background: TONE }} />
            </span>
            <span className="text-[10px] font-medium uppercase tracking-wider text-white/60">Live</span>
          </div>
        </div>

        <footer className="relative">
          <p className="flex items-center gap-1.5 text-[12px] text-white/40"><MapPin className="size-3" /> Адрес клиента · {client.distance} км · {client.power}</p>
          <p className="mt-2 truncate text-[20px] font-medium tracking-[-0.02em]">{client.name}</p>
          <p className="mt-0.5 text-[12.5px] text-white/45">ул. Автозаводская, 42, стр. 1</p>
          <motion.div className="mt-3 h-px origin-left bg-gradient-to-r from-[#F26522]/60 via-[#F26522]/25 to-transparent" initial={{ scaleX: 0.25 }} animate={{ scaleX: 1 }} transition={{ duration: 0.9, ease: "easeOut" }} />
        </footer>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Пара карточек                                                             */
/* -------------------------------------------------------------------------- */

export function DriveWidgets({
  defaultLevel = 14,
  goal = 300000,
  client = { name: "Автосервис «Мотор»", distance: 1.2, power: "чек 60 000 ₽" },
  destination = "План месяца",
  speedLimit = 60,
  chargeTo = 80,
  incomePerSecond = 0.55,
  payPerSecond = 9,
  className,
}: DriveWidgetsProps) {
  const reduce = useReducedMotion();
  const [level, setLevel] = useState(defaultLevel);
  const [charging, setCharging] = useState(false);
  const [target, setTarget] = useState<Target>("trip");
  const [driving, setDriving] = useState(true);
  const [run, setRun] = useState(0);
  const goalPct = level >= chargeTo ? 100 : chargeTo;
  const state = useRef({ level, target, goalPct });
  state.current = { level, target, goalPct };

  // оплата клиента быстро доводит цель, затем маршрут продолжается
  useEffect(() => {
    if (!charging) return;
    const until = state.current.goalPct;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(now - last, 80) / 1000;
      last = now;
      const next = Math.min(until, state.current.level + payPerSecond * dt);
      setLevel(next);
      if (next >= until) {
        setCharging(false);
        if (state.current.target === "client") setTarget("trip");
        setDriving(true);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [charging, payPerSecond]);

  const onDrive = useCallback((seconds: number) => setLevel((l) => {
    // заработок растёт в пути; у цели месяц начинается заново — новая цель
    const next = l + incomePerSecond * seconds;
    return next >= 100 ? defaultLevel : next;
  }), [incomePerSecond, defaultLevel]);
  const onArrive = useCallback((t: Target) => {
    if (t === "client") setCharging(true);
    else setTimeout(() => setRun((n) => n + 1), 2400);
  }, []);

  return (
    <div className={cn("grid grid-cols-1 gap-5 lg:grid-cols-3 lg:items-stretch", className)}>
      <Tilt>
        <EarnCard
          level={level}
          goal={goal}
          charging={charging}
          minutesLeft={Math.ceil((goalPct - level) * 0.45)}
          chargeTo={goalPct}
          client={client}
          routing={target === "client"}
          onLevel={setLevel}
          onToggleCharging={() => {
            if (charging && target === "client") setTarget("trip");
            setCharging(!charging);
            setDriving(true);
          }}
          onRoute={() => {
            setCharging(false);
            setTarget(target === "client" ? "trip" : "client");
            setDriving(true);
          }}
        />
      </Tilt>
      <Tilt>
        <NavCard
          target={target}
          run={run}
          moving={driving && !charging && !reduce}
          charging={charging}
          speedLimit={speedLimit}
          destination={destination}
          clientName={client.name}
          chargeTo={goalPct}
          minutesLeft={Math.ceil((goalPct - level) * 0.45)}
          onToggle={() => !charging && setDriving((d) => !d)}
          onDrive={onDrive}
          onArrive={onArrive}
        />
      </Tilt>
      <Tilt>
        <MapCard client={client} />
      </Tilt>
    </div>
  );
}

export default DriveWidgets;
