import { Suspense, lazy, useEffect } from 'react';
import { HomePage } from './home/HomePage';
import { useRoute } from './route';

// The document's own language and theme colour, restored whenever the app is showing.
const APP_LANG = document.documentElement.lang || 'hi';
const APP_THEME =
  document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '#E6E6E3';

// The app (camera, vision, voice) is its own chunk: the home page never downloads it.
const App = lazy(() => import('./App').then((m) => ({ default: m.App })));

function Starting() {
  return (
    <div className="dv-screen flex min-h-dvh items-center justify-center" role="status">
      <p className="font-dot m-0 text-[28px] font-black tracking-[1px] text-screen-text">
        STARTING…
      </p>
    </div>
  );
}

/**
 * Home page first; the app (and with it the camera, microphone and vision model) mounts only
 * at #/app. Going back to the home page unmounts the app, which disposes the runtime.
 */
export function Root() {
  const route = useRoute();

  useEffect(() => {
    const app = route === 'app';
    document.title = app ? 'Drishti-Vani' : 'Drishti-Vani · Voice agent that sees for you';
    // The home page is written in English; the app keeps the document's own language.
    document.documentElement.lang = app ? APP_LANG : 'en';
    // Phone browser chrome matches the top of each screen: the home page starts black.
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', app ? APP_THEME : '#0E0E0E');
    window.scrollTo(0, 0);
  }, [route]);

  if (route === 'app') {
    return (
      <Suspense fallback={<Starting />}>
        <App />
      </Suspense>
    );
  }
  return <HomePage />;
}
