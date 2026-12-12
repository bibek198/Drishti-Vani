import type { LanguageTag } from '../../contracts';
import type { CapturedFrame } from '../cloud/frameCapture';
import { cloudConsent, type ConsentStore } from './consent';
import { getDefaultFaceRedactor } from './faceRedaction';
import { recognizeTextLocally } from './localOcr';
import { composeSensitiveDocumentAnswer, privacyPhrase } from './privacyPhrases';
import { classifySensitiveText } from './sensitiveText';

/**
 * The privacy hooks the QueryEngine calls around the cloud path. Every method returns a
 * spoken reply when it handles or blocks something, or null to let the query continue.
 */
export interface PrivacyHooks {
  /** True when the utterance is a privacy command (so the acoustic gate's reject is rescued). */
  isCommand(text: string): boolean;
  /** Consent answers and commands ("haan", "cloud band karo"). null = not a privacy command. */
  handleCommand(text: string, language: LanguageTag): string | null;
  /** Before any capture: null = cloud allowed, else the consent prompt to speak. */
  checkCloudAllowed(language: LanguageTag): string | null;
  /**
   * After capture, before upload: null = safe to upload, else a local reply (ID document
   * found, or a privacy check could not run) and nothing is uploaded.
   */
  screenBeforeUpload(
    frame: CapturedFrame,
    query: string,
    language: LanguageTag,
    signal?: AbortSignal,
  ): Promise<string | null>;
}

// ───────────────────────────── voice commands ─────────────────────────────

/** "cloud band karo", "cloud off", "stop cloud", "क्लाउड बंद करो", "anumati wapas". */
const WITHDRAW =
  /\b(cloud|klaud)\s*(reading\s*)?(band|bandh|off|stop|mat|nahi)\b|\bstop\s+(the\s+)?cloud\b|\bwithdraw\s+(my\s+)?consent\b|\banumati\s+(wapas|vapas|radd)\b|क्लाउड\s*बंद|अनुमति\s*वापस|ક્લાઉડ\s*બંધ/iu;
/** "cloud chalu karo", "cloud on", "start cloud": asks for consent (never grants by itself). */
const ENABLE =
  /\b(cloud|klaud)\s*(reading\s*)?(chalu|chaalu|on|shuru|start)\b|\bstart\s+(the\s+)?cloud\b|क्लाउड\s*चालू|ક્લાઉડ\s*ચાલુ/iu;
/** "Privacy batao" / "privacy notice": speaks the full notice. */
const NOTICE =
  /\bprivacy\s*(notice|policy|batao|bataiye|suchna|jaankari|kaho)\b|प्राइवेसी\s*(बताओ|सूचना)|ગોપનીયતા/iu;
const YES =
  /^(haan|han|haa|ha|ji|ji haan|haan ji|yes|yeah|yep|ok|okay|theek hai|thik hai|sahmat|manzoor|agree|i agree|accha|hanji|हाँ|हां|जी|जी हाँ|ठीक है|सहमत|હા|હાજી|બરાબર)( (hai|karo|kar do|ji))?$/iu;
const NO = /^(nahi|nahin|na|naa|no|nope|mat|nako|nathi|नहीं|ना|ના|નહીં)( (ji|chahiye))?$/iu;

/** How long "haan" counts as an answer to the consent prompt. */
export const CONSENT_ANSWER_WINDOW_MS = 20_000;

// ───────────────────────────── document intent ─────────────────────────────

/**
 * Reading / document questions, plus open "what is this" questions (the user may be holding
 * a card). These get local OCR before upload. Currency, colour and find-object questions do
 * not, to keep their latency low.
 */
const DOCUMENT_QUERY =
  /\b(read|reading|padho|padhiye|padh|padhna|parho|likha|likhaa|vancho|vaancho|vanch|text|card|aadhaar|aadhar|adhar|pan|document|kagaz|kaagaz|kagad|letter|chitthi|form|certificate|id|licence|license|passport|bill|number|what is this|what's this|what is that|what am i holding|yeh kya hai|ye kya hai|yah kya hai|aa su che|aa shu che|aa shu chhe|a shu chhe)\b|पढ़|पढो|लिखा|आधार|कार्ड|कागज|यह क्या है|ये क्या है|વાંચ|લખ્યું|આધાર|કાર્ડ|આ શું છે/iu;

export function shouldScreenForDocuments(query: string): boolean {
  return DOCUMENT_QUERY.test(query);
}

// ───────────────────────────── guard ─────────────────────────────

export interface PrivacyGuardOptions {
  consent: ConsentStore;
  /** On-device OCR of the frame; rejects when OCR cannot run. */
  ocr: (frame: CapturedFrame, signal?: AbortSignal) => Promise<string>;
  now?: () => number;
  /** Called after consent is granted by voice (e.g. warm the face model). */
  onConsentGranted?: () => void;
}

export class PrivacyGuard implements PrivacyHooks {
  private readonly opts: PrivacyGuardOptions;
  private readonly now: () => number;

  constructor(options: PrivacyGuardOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
  }

  /** "haan" counts as consent only shortly after the question was asked. */
  private awaitingAnswer(): boolean {
    const at = this.opts.consent.getPromptedAt();
    return at !== null && this.now() - at <= CONSENT_ANSWER_WINDOW_MS;
  }

  private markPrompted(): void {
    this.opts.consent.markPrompted(this.now());
  }

  isCommand(text: string): boolean {
    const t = text.trim();
    if (WITHDRAW.test(t) || ENABLE.test(t) || NOTICE.test(t)) return true;
    return this.awaitingAnswer() && (YES.test(t) || NO.test(t));
  }

  handleCommand(text: string, language: LanguageTag): string | null {
    const t = text.trim();
    const awaiting = this.awaitingAnswer();
    const consent = this.opts.consent;
    consent.clearPrompt(); // any utterance ends the answer window

    if (WITHDRAW.test(t)) {
      if (!consent.hasConsent()) {
        if (!consent.isDecided()) consent.withdraw('voice');
        return privacyPhrase('ALREADY_OFF', language);
      }
      consent.withdraw('voice');
      return privacyPhrase('CONSENT_WITHDRAWN', language);
    }
    if (NOTICE.test(t)) {
      if (consent.hasConsent()) return privacyPhrase('NOTICE_SHORT', language);
      this.markPrompted();
      return privacyPhrase('CONSENT_PROMPT', language);
    }
    if (ENABLE.test(t)) {
      if (consent.hasConsent()) return privacyPhrase('ALREADY_ON', language);
      this.markPrompted();
      return privacyPhrase('CONSENT_PROMPT', language);
    }
    if (awaiting && YES.test(t)) {
      consent.grant('voice');
      this.opts.onConsentGranted?.();
      return privacyPhrase('CONSENT_GRANTED', language);
    }
    if (awaiting && NO.test(t)) {
      consent.withdraw('voice');
      return privacyPhrase('CONSENT_DECLINED', language);
    }
    return null;
  }

  checkCloudAllowed(language: LanguageTag): string | null {
    if (this.opts.consent.hasConsent()) return null;
    this.markPrompted();
    return privacyPhrase('CONSENT_PROMPT', language);
  }

  async screenBeforeUpload(
    frame: CapturedFrame,
    query: string,
    language: LanguageTag,
    signal?: AbortSignal,
  ): Promise<string | null> {
    // Fail closed: face redaction could not run, so the frame was never encoded.
    if (!frame.redaction || frame.redaction.status !== 'redacted' || frame.base64 === '') {
      return privacyPhrase('FACE_CHECK_UNAVAILABLE', language);
    }
    if (!shouldScreenForDocuments(query)) return null;
    let text: string;
    try {
      text = await this.opts.ocr(frame, signal);
    } catch {
      // Fail closed: a reading question we could not screen is not uploaded.
      return privacyPhrase('DOCUMENT_CHECK_UNAVAILABLE', language);
    }
    const result = classifySensitiveText(text);
    const finding = result.findings[0];
    return finding ? composeSensitiveDocumentAnswer(finding, language) : null;
  }
}

/** The app's guard: localStorage consent + tesseract.js OCR; warms BlazeFace on consent. */
export function createDefaultPrivacyGuard(): PrivacyGuard {
  return new PrivacyGuard({
    consent: cloudConsent,
    ocr: (frame, signal) =>
      recognizeTextLocally(`data:image/jpeg;base64,${frame.base64}`, signal ? { signal } : {}),
    onConsentGranted: () => {
      void getDefaultFaceRedactor().preload();
    },
  });
}
