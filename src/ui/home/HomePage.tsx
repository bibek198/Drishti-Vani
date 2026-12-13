import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { APP_HASH } from '../route';
import { DotWord } from './DotWord';
import { HeroScreen } from './HeroScreen';
import { Intro } from './Intro';

const QUERY = '(prefers-reduced-motion: reduce)';
const SOURCE_URL = 'https://github.com/bibek198/Drishti-Vani';

function useMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia(QUERY);
    const onChange = (): void => {
      setReduced(mql.matches);
    };
    mql.addEventListener('change', onChange);
    return () => {
      mql.removeEventListener('change', onChange);
    };
  }, []);
  return !reduced;
}

const LANGUAGES = [
  { native: 'हिन्दी', name: 'Hindi', lang: 'hi' },
  { native: 'ગુજરાતી', name: 'Gujarati', lang: 'gu' },
  { native: 'मराठी', name: 'Marathi', lang: 'mr' },
  { native: 'தமிழ்', name: 'Tamil', lang: 'ta' },
  { native: 'తెలుగు', name: 'Telugu', lang: 'te' },
  { native: 'বাংলা', name: 'Bengali', lang: 'bn' },
  { native: 'ಕನ್ನಡ', name: 'Kannada', lang: 'kn' },
  { native: 'മലയാളം', name: 'Malayalam', lang: 'ml' },
  { native: 'ਪੰਜਾਬੀ', name: 'Punjabi', lang: 'pa' },
  { native: 'English', name: 'and code-mixed', lang: 'en' },
] as const;

/** Flat keycaps, drawn like the phone's side keys (not buttons: nothing here is clickable). */
function Keys({ press, hold }: { press: readonly ('up' | 'down')[]; hold?: string }) {
  return (
    <span aria-hidden="true" className="flex items-center gap-1.5">
      {press.map((k, i) => (
        <span
          key={i}
          className={`flex h-8 items-center justify-center rounded-[7px] border-[1.5px] border-ink-2 font-mono text-[13px] font-bold text-ink ${
            hold ? 'gap-2 px-3' : 'px-2'
          }`}
        >
          VOL{k === 'up' ? '+' : '−'}
          {hold && <span className="font-normal text-ink-2">{hold}</span>}
        </span>
      ))}
    </span>
  );
}

const CONTROLS: readonly { term: string; keys: ReactNode; body: string }[] = [
  {
    term: 'Ask',
    keys: <Keys press={['down', 'down', 'down']} />,
    body: 'On Android, press volume down three times and Drishti-Vani opens Wispr Flow for you. On a computer, use the Wispr Flow hotkey or Alt + A.',
  },
  {
    term: 'Hear it again',
    keys: <Keys press={['up', 'up', 'up']} />,
    body: 'Press volume up three times to repeat the last answer.',
  },
  {
    term: 'Call for help',
    keys: <Keys press={['down']} hold="3 s" />,
    body: 'Hold volume down for three seconds. Your location goes by SMS to your emergency contacts; press volume up within ten seconds to call 112.',
  },
];

/** The one call to action, same words everywhere. `quiet` is the outlined nav version. */
function OpenLink({ quiet = false }: { quiet?: boolean }) {
  return (
    <a
      href={APP_HASH}
      className={`dv-press inline-flex items-center justify-center gap-2.5 rounded-full whitespace-nowrap no-underline transition-colors ${
        quiet
          ? 'min-h-11 border border-[#4a4a4a] px-4 text-[15px] font-medium text-screen-text hover:border-screen-text'
          : 'dv-disc dv-t min-h-14 px-7 text-[17px] font-semibold text-ink'
      }`}
    >
      Open the app
      <span aria-hidden="true">→</span>
    </a>
  );
}

const BAND = 'px-[max(16px,5vw)]';
const INNER = 'mx-auto w-full max-w-[1180px]';
const H2 =
  'm-0 text-balance text-[clamp(28px,3.4vw,42px)] leading-[1.08] font-semibold tracking-[-0.6px]';
const BODY = 'm-0 text-pretty text-[17px] leading-[1.6] text-ink-2';

/** Light section: heading column on the left, content on the right, the same on every section. */
function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={`${BAND} border-t border-line-strong py-16 first:border-t-0 sm:py-24`}
    >
      <div className={`${INNER} grid gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16`}>
        <div className="flex flex-col gap-4">
          <h2 id={id} className={H2}>
            {title}
          </h2>
          {intro && <p className={`${BODY} max-w-[40ch]`}>{intro}</p>}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}

/** A key figure: big dot-matrix number, its unit in words beside it. */
function Figure({ value, unit, red = false }: { value: string; unit: string; red?: boolean }) {
  return (
    <p className="m-0 flex items-end gap-3">
      <span
        className={`font-dot text-[clamp(76px,8vw,112px)] leading-[0.82] font-black ${red ? 'text-red-strong' : ''}`}
      >
        {value}
      </span>
      <span className={`pb-1 text-[17px] font-medium ${red ? 'text-red-text' : 'text-ink-2'}`}>
        {unit}
      </span>
    </p>
  );
}

const FOOT_LINK =
  'inline-flex min-h-11 items-center text-screen-text underline decoration-[#5a5a5a] underline-offset-4 hover:decoration-screen-text';

/**
 * The page in front of the app. Thesis first, then the device itself, working; everything
 * below is quiet type. The camera only starts once the visitor opens the app (#/app).
 */
export function HomePage() {
  const motion = useMotion();

  return (
    <div className="min-h-dvh bg-ground text-ink">
      <Intro />
      <header
        className={`dv-dark ${BAND} bg-[#0E0E0E] pt-[max(18px,var(--dv-safe-top))] text-screen-text`}
      >
        <nav
          aria-label="Drishti-Vani"
          className={`${INNER} flex items-center justify-between gap-4`}
        >
          <span className="flex items-baseline gap-1 leading-none">
            <span className="font-dot text-[22px] font-black tracking-[1px] sm:text-[26px]">
              DRISHTI·
            </span>
            <span className="relative -top-[3px] sm:hidden">
              <DotWord text="वाणी" lang="hi" height={31} pitch={1.95} threshold={0.42} />
            </span>
            <span className="relative -top-[7px] hidden sm:inline">
              <DotWord text="वाणी" lang="hi" height={37} pitch={2.3} threshold={0.42} />
            </span>
          </span>
          <OpenLink quiet />
        </nav>
      </header>

      <main>
        {/* ─── Thesis, then the device working ─── */}
        <section
          aria-labelledby="title"
          className={`dv-dark ${BAND} bg-[#0E0E0E] pt-10 pb-14 text-screen-text sm:pt-14 sm:pb-20`}
        >
          <div className={`${INNER} flex flex-col gap-10`}>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-12">
              <h1
                id="title"
                className="m-0 max-w-[17ch] text-[clamp(34px,5vw,56px)] leading-[1.04] font-semibold tracking-[-1px] text-balance"
              >
                It listens. It looks. It tells you.
              </h1>
              <div className="flex flex-col items-start gap-6">
                <p className="m-0 max-w-[44ch] text-[17px] leading-[1.6] text-screen-muted">
                  A voice agent that sees for blind and low-vision people in India. Ask in your own
                  language and it answers in a few spoken words, then goes quiet. The only time it
                  speaks first is when a vehicle closes in fast.
                </p>
                <OpenLink />
              </div>
            </div>
            <HeroScreen motion={motion} />
          </div>
        </section>

        <div className="dv-ground">
          {/* ─── When it speaks ─── */}
          <Section
            id="speaks"
            title="It speaks in two situations and is quiet the rest of the time."
          >
            <div className="grid gap-12 md:grid-cols-2 md:gap-0">
              <div className="flex flex-col gap-4 md:border-r md:border-line-strong md:pr-10">
                <Figure value="20" unit="words, at most" />
                <h3 className="m-0 mt-2 text-[22px] font-semibold">When you ask</h3>
                <p className={BODY}>
                  The answer comes in the language you asked in. Then it goes quiet again within 85
                  ms, so it never talks over the street.
                </p>
              </div>
              <div className="flex flex-col gap-4 md:pl-10">
                <Figure value="880" unit="Hz tone" red />
                <h3 className="m-0 mt-2 text-[22px] font-semibold">
                  When a vehicle closes in fast
                </h3>
                <p className={BODY}>
                  A tone, then a warning of six words or fewer. The phone decides on its own, so the
                  warning never waits for the network. A parked car does not set it off.
                </p>
              </div>
            </div>
          </Section>

          {/* ─── Languages ─── */}
          <Section
            id="languages"
            title="Ask in the language you think in."
            intro={
              <>
                Native script, Romanized, or mixed with English the way people actually talk: “Yeh
                note kitne ka hai?” The answer comes back the same way.
              </>
            }
          >
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-8 gap-y-7 p-0">
              {LANGUAGES.map((l) => (
                <li key={l.lang} className="flex flex-col gap-1">
                  <span
                    lang={l.lang}
                    className="text-[clamp(26px,2.2vw,32px)] leading-[1.3] whitespace-nowrap"
                  >
                    {l.native}
                  </span>
                  <span className="text-[14px] text-ink-2">{l.name}</span>
                </li>
              ))}
            </ul>
          </Section>

          {/* ─── Without looking ─── */}
          <Section id="controls" title="Everything works without looking at the screen.">
            <dl className="m-0 flex flex-col">
              {CONTROLS.map((c) => (
                <div
                  key={c.term}
                  className="grid gap-3 border-b border-line py-6 first:pt-0 last:border-b-0 md:grid-cols-[170px_minmax(0,1fr)] md:gap-8"
                >
                  <dt className="text-[20px] font-semibold">{c.term}</dt>
                  <dd className="m-0 flex flex-col gap-3">
                    {c.keys}
                    <span className={`${BODY} max-w-[58ch]`}>{c.body}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>
      </main>

      {/* ─── Open it, and what stays private ─── */}
      <footer className={`dv-dark ${BAND} bg-[#0E0E0E] py-16 text-screen-text sm:py-20`}>
        <div className={`${INNER} flex flex-col gap-14`}>
          <div className="grid gap-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16">
            <div className="flex flex-col items-start gap-6">
              <h2 className={H2}>Open it and point the camera ahead.</h2>
              <p className="m-0 max-w-[48ch] text-[17px] leading-[1.6] text-screen-muted">
                Allow the camera and microphone when your browser asks, then tap once to turn on
                voice.
              </p>
              <OpenLink />
            </div>
            <div
              id="privacy"
              className="flex flex-col gap-3 lg:border-l lg:border-[#2a2a2a] lg:pl-10"
            >
              <h3 className="m-0 text-[20px] font-semibold">What stays on the phone</h3>
              <p className="m-0 text-[16px] leading-[1.6] text-screen-muted">
                Vision runs on the phone. Reading a note or a medicine strip uses the cloud only
                after you agree, and faces are blurred before the photo leaves the phone. Parda
                draws a curtain over the camera view.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-[#2a2a2a] pt-6">
            <p className="m-0 flex items-baseline gap-4">
              <span className="font-dot text-[20px] font-black">DRISHTI·VANI</span>
              <span lang="hi" className="text-[19px] text-screen-muted">
                दृष्टि-वाणी
              </span>
            </p>
            <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0 text-[15px]">
              <li>
                <a href={SOURCE_URL} className={FOOT_LINK}>
                  Source code on GitHub
                </a>
              </li>
              <li>
                <a href="#privacy" className={FOOT_LINK}>
                  Privacy
                </a>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
