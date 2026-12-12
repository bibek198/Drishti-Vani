import { DRISHTI_CONFIG } from '../../config/constants';
import type { ConversationSubject } from './types';

export interface ConversationTurn {
  user: string;
  assistant: string;
  /** The object the answer was about, if any. */
  subject: ConversationSubject | null;
  at: number;
}

/** Follow-ups older than this no longer refer to the previous answer. */
const SUBJECT_TTL_MS = 2 * 60_000;

/** Last N question/answer pairs, for follow-ups and the cloud prompt. Never persisted. */
export class ConversationMemory {
  private turns: ConversationTurn[] = [];
  private readonly maxTurns: number;

  constructor(maxTurns: number = DRISHTI_CONFIG.MEMORY.CONVERSATION_TURNS) {
    this.maxTurns = maxTurns;
  }

  push(turn: ConversationTurn): void {
    if (turn.assistant.trim() === '') return; // silent replies are not conversation
    this.turns.push(turn);
    if (this.turns.length > this.maxTurns) this.turns = this.turns.slice(-this.maxTurns);
  }

  recent(): ConversationTurn[] {
    return [...this.turns];
  }

  /** The most recent answer's object, if it is still recent enough to refer back to. */
  lastSubject(now: number): ConversationSubject | null {
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const t = this.turns[i];
      if (!t || now - t.at > SUBJECT_TTL_MS) return null;
      if (t.subject) return t.subject;
    }
    return null;
  }

  clear(): void {
    this.turns = [];
  }
}
