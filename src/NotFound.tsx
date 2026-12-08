import { useCallback } from 'react';
import { ArrowLeft } from 'lucide-react';
import PlugSocket from '@/components/ui/plug-socket';

/** Страница 404: макет Frame 140 — «Упс... 404», подсказка, «Назад» и розетка. */
export default function NotFound() {
  const back = useCallback(() => {
    // На прошлую страницу, если история есть, иначе — на главную.
    if (window.history.length > 1) window.history.back();
    else window.location.href = '/';
  }, []);

  return (
    <div className="min-h-screen bg-black text-white font-sans antialiased selection:bg-[#F26522] selection:text-white flex flex-col items-center justify-center px-4 py-10 text-center">
      <h1 className="font-heading font-semibold tracking-[-0.02em] text-[#F26522] leading-none text-[clamp(3.5rem,12vw,6.5rem)]">
        Упс... 404
      </h1>
      <p className="mt-4 max-w-[30rem] text-[15px] sm:text-[16px] leading-relaxed text-[#8a8a8a]">
        Кажется ты не туда нажал или эта страница недоступна, вернись на сайт
      </p>
      <button
        onClick={back}
        className="mt-10 inline-flex items-center gap-2.5 font-heading text-[20px] sm:text-[22px] font-medium text-white hover:text-[#F26522] transition-colors"
      >
        <ArrowLeft className="w-5 h-5" aria-hidden /> Назад
      </button>
      <div className="mt-14 sm:mt-20 flex w-full items-center justify-center">
        <PlugSocket
          style={{ width: 280, maxWidth: '80vw' }}
          aria-label="Розетка на стене и валяющаяся на полу вилка — шнур не дотягивается"
        />
      </div>
    </div>
  );
}
