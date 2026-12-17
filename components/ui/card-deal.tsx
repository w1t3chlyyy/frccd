"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

export type DealCard = {
  content: ReactNode;
  label: string;
};

type Props = {
  cards: DealCard[];
  columns?: number;
  aspect?: number;
  radius?: number;
  length?: number;
  tint?: string;
  tintInk?: string;
  curl?: number;
  headroom?: number;
  footroom?: number;
  /** Follow the pointer with the light behind the cards. */
  interactiveLight?: boolean;
  children?: ReactNode;
  className?: string;
};

// Fewer strips keep the curl smooth while reducing the amount of DOM work per frame.
const SEG = 16;
const HALF = SEG / 2;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

function Face({ card }: { card: DealCard }) {
  return (
    <>
      <div className="absolute inset-0">{card.content}</div>
      <div
        className="absolute inset-0"
        style={{
          ["--deal-bg" as string]: "var(--tint)",
          ["--deal-ink" as string]: "var(--tint-ink)",
          ["--deal-mute" as string]: "color-mix(in srgb, var(--tint-ink) 72%, transparent)",
          maskImage: "radial-gradient(circle at 100% 0%, #000 calc(var(--fill) * 150% - 40%), transparent calc(var(--fill) * 150%))",
          WebkitMaskImage: "radial-gradient(circle at 100% 0%, #000 calc(var(--fill) * 150% - 40%), transparent calc(var(--fill) * 150%))",
        }}
      >
        {card.content}
      </div>
      <span className="pointer-events-none absolute inset-0" style={{ background: "var(--shade)", opacity: "var(--sh)" }} />
      <span className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(270deg, var(--shade), transparent 45%)", opacity: "var(--edge-r)" }} />
      <span className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(90deg, var(--shade), transparent 45%)", opacity: "var(--edge-l)" }} />
    </>
  );
}

function Strip({ card, side, k }: { card: DealCard; side: 1 | -1; k: number }) {
  const a = side > 0 ? 0.5 + k / SEG : 0.5 - (k + 1) / SEG;
  const b = 1 - a - 1 / SEG;
  const pct = (v: number) => `calc(${(v * 100).toFixed(3)}% - 1px)`;
  const turn = side > 0
    ? `rotateY(calc(var(--r) * ${k === 0 ? 0.5 : 1}deg))`
    : `rotateY(calc(var(--l) * ${k === 0 ? -0.5 : -1}deg))`;

  return (
    <div
      className="absolute top-0 h-full [transform-style:preserve-3d]"
      style={{
        width: k === 0 ? `${100 / SEG}%` : "100%",
        ...(side > 0
          ? { left: k === 0 ? "50%" : "100%", transformOrigin: "0 50%" }
          : { right: k === 0 ? "50%" : "100%", transformOrigin: "100% 50%" }),
        transform: turn,
      }}
    >
      <div
        className="absolute top-0 h-full overflow-hidden"
        style={{
          left: `${(-a * SEG * 100).toFixed(3)}%`,
          width: `${SEG * 100}%`,
          borderRadius: "var(--radius)",
          clipPath: `inset(0 ${pct(b)} 0 ${pct(a)})`,
        }}
      >
        <Face card={card} />
      </div>
      {k + 1 < HALF && (
        <div className="absolute inset-0 [transform-style:preserve-3d]">
          <Strip card={card} side={side} k={k + 1} />
        </div>
      )}
    </div>
  );
}

export function CardDeal({
  cards,
  columns = 2,
  aspect = 0.6,
  radius = 24,
  length = 3.6,
  tint = "#F26522",
  tintInk = "#ffffff",
  curl = 100,
  headroom = 0.16,
  footroom = 0.12,
  interactiveLight = true,
  children,
  className = "",
}: Props) {
  const section = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const settings = useRef({ columns, aspect, length, curl, headroom, footroom, interactiveLight });

  useEffect(() => {
    settings.current = { columns, aspect, length, curl, headroom, footroom, interactiveLight };
  }, [columns, aspect, length, curl, headroom, footroom, interactiveLight]);

  useEffect(() => {
    const sec = section.current;
    const pane = panel.current;
    if (!sec || !pane) return;
    const els = [...pane.querySelectorAll<HTMLDivElement>("[data-card]")];
    const light = pane.querySelector<HTMLDivElement>("[data-light]");
    if (!light) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const n = els.length;
    let raf = 0;
    let then = performance.now();
    let p = -1;
    let w = 0;
    let h = 0;
    let size = { w: 0, h: 0 };
    let grid: { x: number; y: number }[] = [];
    let overflow = 0;
    let side: number[] = [];
    let box = { x: 0, y: 0, w: 0, h: 0 };
    const glow = { x: 0, y: 0, tx: 0, ty: 0 };

    const layout = () => {
      w = pane.clientWidth;
      h = pane.clientHeight;
      const { columns, aspect, length, headroom, footroom } = settings.current;
      const phone = w < 640;
      const cols = phone ? 1 : Math.min(columns, Math.max(1, n));
      const rows = Math.ceil(n / cols);
      const gap = phone ? 14 : Math.min(22, Math.max(12, w * 0.014));
      const availW = Math.min(w * 0.9, 1100);
      const availH = h * (1 - headroom - footroom);
      const cardW = phone
        ? Math.min(availW, 520)
        : Math.min((availW - gap * (cols - 1)) / cols, (availH - gap * (rows - 1)) / rows / aspect);
      size = { w: cardW, h: cardW * aspect };
      const totalW = cols * cardW + (cols - 1) * gap;
      const totalH = rows * size.h + (rows - 1) * gap;
      overflow = Math.max(0, totalH - availH);
      const top = h * headroom + Math.max(0, (availH - totalH) / 2) - h / 2;
      side = els.map((_, i) => cols === 1 ? (i % 2 ? 1 : -1) : i % cols < cols / 2 ? -1 : 1);
      grid = els.map((_, i) => {
        const row = Math.floor(i / cols);
        const col = i % cols;
        return { x: -totalW / 2 + col * (cardW + gap) + cardW / 2, y: top + row * (size.h + gap) + size.h / 2 };
      });
      box = { x: -totalW / 2, y: top, w: totalW, h: totalH };
      els.forEach((el) => {
        el.style.width = `${cardW}px`;
        el.style.height = `${size.h}px`;
        el.style.margin = `${-size.h / 2}px 0 0 ${-cardW / 2}px`;
      });
      pane.style.perspective = `${Math.max(900, w * 1.1)}px`;
      sec.style.height = `calc(${length} * 100svh + ${Math.round(overflow * 1.6)}px)`;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      const { curl } = settings.current;
      const rect = sec.getBoundingClientRect();
      const target = reduced ? 1 : clamp(-rect.top / Math.max(1, rect.height - h));
      p = p < 0 ? target : p + (target - p) * (1 - Math.exp(-dt * 7));
      pane.style.setProperty("--p", p.toFixed(4));

      const start = 0.04;
      const flight = n > 1 ? (0.8 - start) / (1 + (n - 1) * 0.32) : 0.76;
      const step = flight * 0.32;
      const pt = clamp((p - (start + flight * 0.8)) / (0.95 - (start + flight * 0.8)));
      const pan = overflow * smooth(pt);
      pane.style.setProperty("--pan", pan.toFixed(1));
      let landed = 0;

      els.forEach((el, i) => {
        const g = { x: grid[i].x, y: grid[i].y - pan };
        const s = side[i] as -1 | 1;
        const run = reduced ? 9 : (p - start - i * step) / flight;
        const t = clamp(run);
        const e = 1 - (1 - t) ** 1.45;
        const u = 1 - e;
        const from = { x: g.x + s * w * 0.2, y: h / 2 + size.h * 0.75 + h * 0.08 };
        const via = { x: g.x + s * w * 0.03, y: g.y + h * 0.3 };
        const x = u * u * from.x + 2 * u * e * via.x + e * e * g.x;
        const y = u * u * from.y + 2 * u * e * via.y + e * e * g.y;
        const z = Math.sin(Math.PI * t) * 140;
        const v = (1 - t) ** 1.5;
        const rx = 28 * v;
        const ry = -s * 62 * v ** 1.3;
        const rz = -s * 58 * v ** 1.2;
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg)`;
        el.style.visibility = t <= 0 ? "hidden" : "visible";

        const bend = reduced ? 0 : curl * (1 - t) ** 1.2;
        const inner = bend / HALF;
        const outer = (bend * 0.08) / HALF;
        const flat = bend < 0.25;
        (el.children[0] as HTMLElement).style.visibility = flat ? "hidden" : "";
        (el.children[1] as HTMLElement).style.visibility = flat ? "" : "hidden";
        el.style.setProperty("--r", (s < 0 ? inner : outer).toFixed(3));
        el.style.setProperty("--l", (s < 0 ? outer : inner).toFixed(3));
        const face = Math.cos((ry * Math.PI) / 180) * Math.cos((rx * Math.PI) / 180);
        el.style.setProperty("--sh", (0.35 * (1 - face * face)).toFixed(3));
        const edge = Math.min(0.32, bend / 320).toFixed(3);
        el.style.setProperty("--edge-r", s < 0 ? edge : "0");
        el.style.setProperty("--edge-l", s < 0 ? "0" : edge);
        el.style.setProperty("--fill", (reduced ? 0 : smooth(clamp(t / 0.55)) * (1 - smooth(clamp((run - 0.95) / 0.4)))).toFixed(3));
        landed += smooth(clamp((t - 0.6) / 0.4)) / Math.max(1, n);
      });
      pane.style.setProperty("--form", landed.toFixed(3));
      const k = 1 - Math.exp(-dt * 6);
      glow.x += (glow.tx - glow.x) * k;
      glow.y += (glow.ty - glow.y) * k;
      light.style.setProperty("--gx", `${(w / 2 + glow.x).toFixed(1)}px`);
      light.style.setProperty("--gy", `${(h / 2 + glow.y).toFixed(1)}px`);
      const moving = Math.abs(target - p) > 1e-4 || Math.abs(glow.tx - glow.x) + Math.abs(glow.ty - glow.y) > 0.5;
      if (visible && moving) raf = requestAnimationFrame(frame);
      else running = false;
    };

    let running = false;
    let visible = true;
    const wake = () => {
      if (running || !visible) return;
      running = true;
      then = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const io = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }, { rootMargin: "100px" });
    io.observe(sec);
    addEventListener("scroll", wake, { passive: true });
    layout();
    const ro = new ResizeObserver(() => { layout(); wake(); });
    ro.observe(pane);
    wake();
    const onMove = (event: PointerEvent) => {
      const rect = pane.getBoundingClientRect();
      glow.tx = event.clientX - rect.left - rect.width / 2;
      glow.ty = event.clientY - rect.top - rect.height / 2;
      wake();
    };
    const onLeave = () => { glow.tx = 0; glow.ty = box.y + box.h / 2; wake(); };
    if (interactiveLight) {
      onLeave();
      pane.addEventListener("pointermove", onMove);
      pane.addEventListener("pointerleave", onLeave);
    } else {
      glow.tx = 0;
      glow.ty = 0;
    }
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      removeEventListener("scroll", wake);
      ro.disconnect();
      if (interactiveLight) {
        pane.removeEventListener("pointermove", onMove);
        pane.removeEventListener("pointerleave", onLeave);
      }
    };
  }, [cards.length, interactiveLight]);

  return (
    <section ref={section} className={`relative ${className}`} style={{ height: `calc(${length} * 100svh)` }}>
      <div
        ref={panel}
        className="sticky top-0 h-svh overflow-hidden"
        style={{
          "--tint": tint,
          "--tint-ink": tintInk,
          "--shade": "#100803",
          "--radius": `${radius}px`,
          "--p": 0,
          "--form": 0,
          "--pan": 0,
        } as CSSProperties}
      >
        {children}
        <div
          data-light
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ opacity: "var(--form)", background: "radial-gradient(circle 34vmax at var(--gx, 50%) var(--gy, 50%), color-mix(in srgb, var(--tint) 88%, white) 0%, color-mix(in srgb, var(--tint) 42%, transparent) 38%, transparent 70%)" }}
        />
        <div className="pointer-events-none absolute top-1/2 left-1/2 h-0 w-0 [transform-style:preserve-3d]" aria-hidden="true">
          {cards.map((card, i) => (
            <div key={i} data-card className="absolute top-0 left-0 will-change-transform [transform-style:preserve-3d]" style={{ visibility: "hidden" }}>
              <div data-strips className="absolute inset-0 [transform-style:preserve-3d]"><Strip card={card} side={1} k={0} /><Strip card={card} side={-1} k={0} /></div>
              <div data-flat className="absolute inset-0 overflow-hidden" style={{ borderRadius: "var(--radius)", visibility: "hidden" }}><Face card={card} /></div>
            </div>
          ))}
        </div>
        <ul className="sr-only">{cards.map((card, i) => <li key={i}>{card.label}</li>)}</ul>
      </div>
    </section>
  );
}

export default CardDeal;
