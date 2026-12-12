import { useCallback, useSyncExternalStore } from 'react';
import type { LanguageTag } from '../../contracts';
import { cloudConsent, type ConsentRecord, type ConsentStore } from '../../engine/privacy/consent';
import { privacyNoticeLines } from '../../engine/privacy/privacyPhrases';

export interface CloudConsentHandle {
  record: ConsentRecord | null;
  granted: boolean;
  /** False until the user answers the current notice version (shows the first-run card). */
  decided: boolean;
  grant: () => void;
  withdraw: () => void;
  /**
   * Reads the full notice aloud, one ≤ 20-word line at a time, then opens the short window
   * in which a spoken "haan" counts as consent. Stops if a line is interrupted.
   */
  listen: () => Promise<void>;
}

type Speak = (text: string, language: LanguageTag) => Promise<string> | undefined;

/** React view of the app-wide consent store. */
export function useCloudConsent(
  speak: Speak,
  language: LanguageTag,
  store: ConsentStore = cloudConsent,
): CloudConsentHandle {
  const record = useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.get(),
    () => store.get(),
  );
  const grant = useCallback(() => {
    store.grant('button');
  }, [store]);
  const withdraw = useCallback(() => {
    store.withdraw('button');
  }, [store]);
  const listen = useCallback(async () => {
    for (const line of privacyNoticeLines(language)) {
      const outcome = await speak(line, language);
      if (outcome !== undefined && outcome !== 'COMPLETED') return;
    }
    store.markPrompted(Date.now());
  }, [speak, language, store]);

  const granted = record?.granted === true && record.version === store.version;
  const decided = record !== null && record.version === store.version;
  return { record, granted, decided, grant, withdraw, listen };
}
