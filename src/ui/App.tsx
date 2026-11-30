import type { SystemState } from '../contracts';

export function App() {
  const systemState: SystemState = 'STATE_INITIALIZING';

  return (
    <main id="app-root" className="bg-surface text-text min-h-screen">
      <header className="border-border flex items-center justify-between border-b p-3">
        <h1 className="text-primary text-xl font-extrabold tracking-wide">DRISHTI-VANI</h1>
      </header>
      <section aria-live="polite" className="p-3">
        <div
          role="status"
          data-state={systemState}
          className="bg-surface-alt text-primary w-full rounded-xl px-4 py-3 text-center text-xl font-extrabold"
        >
          INITIALIZING SENSORS &amp; MODELS...
        </div>
      </section>
    </main>
  );
}
