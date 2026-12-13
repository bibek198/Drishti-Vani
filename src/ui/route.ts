import { useSyncExternalStore } from 'react';

/** The app lives behind this hash; everything else is the home page. Hash routing needs no
 *  server rewrites, so it works on GitHub Pages and the Docker build alike. */
export const APP_HASH = '#/app';

export type Route = 'home' | 'app';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => {
    window.removeEventListener('hashchange', onChange);
  };
}

function current(): Route {
  return window.location.hash.startsWith(APP_HASH) ? 'app' : 'home';
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, current);
}
