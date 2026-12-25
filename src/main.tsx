import {Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Блокируем pinch-zoom на iOS Safari и мультитач-зум на мобильных устройствах.
if (typeof document !== 'undefined') {
  const blockZoom = (e: Event) => { e.preventDefault(); };
  document.addEventListener('gesturestart', blockZoom, { passive: false });
  document.addEventListener('gesturechange', blockZoom, { passive: false });
  document.addEventListener('gestureend', blockZoom, { passive: false });
  document.addEventListener('touchmove', (e: TouchEvent) => {
    if (e.touches.length > 1) e.preventDefault();
  }, { passive: false });
}

const Cabinet = lazy(() => import('./cabinet/Cabinet.tsx'));
const Offer = lazy(() => import('./Offer.tsx'));
const Privacy = lazy(() => import('./Privacy.tsx'));
const Terms = lazy(() => import('./Terms.tsx'));
const NotFound = lazy(() => import('./NotFound.tsx'));
const pathname = window.location.pathname;
const isCabinet = pathname.startsWith('/app');
const isOffer = pathname.startsWith('/offer');
const isPrivacy = pathname.startsWith('/privacy');
const isTerms = pathname.startsWith('/terms');
// Всё, что не главная и не известный раздел, — 404.
const isNotFound = pathname !== '/' && !isCabinet && !isOffer && !isPrivacy && !isTerms;

createRoot(document.getElementById('root')!).render(
  <>
    {isCabinet ? (
      <Suspense fallback={null}>
        <Cabinet />
      </Suspense>
    ) : isOffer ? (
      <Suspense fallback={null}>
        <Offer />
      </Suspense>
    ) : isPrivacy ? (
      <Suspense fallback={null}>
        <Privacy />
      </Suspense>
    ) : isTerms ? (
      <Suspense fallback={null}>
        <Terms />
      </Suspense>
    ) : isNotFound ? (
      <Suspense fallback={null}>
        <NotFound />
      </Suspense>
    ) : (
      <App />
    )}
  </>,
);
