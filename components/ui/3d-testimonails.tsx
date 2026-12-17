import React, {
  ComponentPropsWithoutRef,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { cn } from '@/lib/utils';

interface MarqueeProps extends ComponentPropsWithoutRef<'div'> {
  className?: string;
  reverse?: boolean;
  pauseOnHover?: boolean;
  children: React.ReactNode;
  vertical?: boolean;
  repeat?: number;
  autoFill?: boolean;
  /** Длительность одного цикла, сек (меньше — быстрее). */
  duration?: number;
  /** Смещение старта в секундах; отрицательное значение начинает анимацию с середины цикла. */
  delay?: number;
  ariaLabel?: string;
  ariaLive?: 'off' | 'polite' | 'assertive';
  ariaRole?: string;
}

export function Marquee({
  className,
  reverse = false,
  pauseOnHover = false,
  children,
  vertical = false,
  repeat = 4,
  autoFill = false,
  duration,
  delay,
  ariaLabel,
  ariaLive = 'off',
  ariaRole = 'marquee',
  style,
  ...props
}: MarqueeProps) {
  const marqueeRef = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState(Math.max(1, Math.floor(repeat)));
  const requestedCopies = Math.max(1, Math.floor(repeat));

  useEffect(() => {
    if (!autoFill) {
      setCopies(requestedCopies);
      return;
    }
    const marquee = marqueeRef.current;
    if (!marquee) return;

    const measure = () => {
      const first = marquee.firstElementChild as HTMLElement | null;
      if (!first) return;
      const viewport = vertical ? marquee.clientHeight : marquee.clientWidth;
      const content = vertical ? first.scrollHeight : first.scrollWidth;
      if (viewport > 0 && content > 0) {
        setCopies(Math.max(requestedCopies, Math.ceil(viewport / content) + 1));
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(marquee);
    return () => observer.disconnect();
  }, [autoFill, requestedCopies, vertical, children]);

  const tracks = useMemo(
    () =>
      Array.from({ length: autoFill ? copies : requestedCopies }, (_, i) => (
      <div
        key={i}
        aria-hidden={i > 0 ? true : undefined}
        style={delay !== undefined ? { animationDelay: `${delay}s` } : undefined}
          className={cn(
            !vertical ? 'flex-row [gap:var(--gap)]' : 'flex-col [gap:var(--gap)]',
            'flex shrink-0 justify-around',
            // Анимацию задаём лонгхендами, а не переменную --animate-* из @theme:
            // она вычисляется на :root, где --duration не определена, и рассыпается.
            !vertical &&
              '[animation-name:marquee] [animation-duration:var(--duration,40s)] [animation-timing-function:linear] [animation-iteration-count:infinite]',
            vertical &&
              '[animation-name:marquee-vertical] [animation-duration:var(--duration,40s)] [animation-timing-function:linear] [animation-iteration-count:infinite]',
            pauseOnHover && 'group-hover:[animation-play-state:paused]',
            reverse && '[animation-direction:reverse]',
          )}
        >
          {children}
        </div>
      )),
    [autoFill, copies, requestedCopies, children, vertical, pauseOnHover, reverse, delay],
  );

  return (
    <div
      {...props}
      ref={marqueeRef}
      data-slot="marquee"
      style={duration !== undefined ? { ...style, '--duration': `${duration}s` } as React.CSSProperties : style}
      className={cn(
        'group flex overflow-hidden p-2 [--duration:40s] [--gap:1rem] [gap:var(--gap)]',
        vertical ? 'flex-col' : 'flex-row',
        className,
      )}
      aria-label={ariaLabel}
      aria-live={ariaLive}
      role={ariaRole}
      tabIndex={0}
    >
      {tracks}
    </div>
  );
}

export default Marquee;