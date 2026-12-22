/** What a start waits for, in this order. */
export const START_STEPS = ['app', 'connect', 'accounts', 'chats'] as const;
export type StartStep = (typeof START_STEPS)[number];

export const START_WORDS: Record<StartStep, string> = {
  app: 'Starting Lanner…',
  connect: 'Opening your messages…',
  accounts: 'Reading your account…',
  chats: 'Opening your chats…',
};

/** How long each step took last time, on this computer. */
export type Took = Record<StartStep, number>;
const KEY = 'lanner-start-ms';

export function lastStart(): Took | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Took> | null;
    return kept && START_STEPS.every((s) => Number.isFinite(kept[s]) && kept[s]! >= 0) ? (kept as Took) : null;
  } catch {
    return null;
  }
}

export function keepStart(took: Took): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(took));
  } catch {
    // Without it the next start shows its steps alone
  }
}

/**
 * Where the bar stands when a step begins and how far it may run while the step lasts.
 * The width of a step is the time it took last time. It never runs into the next one:
 * that begins when the step is really over.
 */
export function spanOf(step: StartStep, last: Took | null): { from: number; to: number; ms: number } {
  const at = START_STEPS.indexOf(step);
  // At least a little for each, so that every step can be seen to end
  const width = (s: StartStep) => (last ? Math.max(last[s], 60) : 1);
  const all = START_STEPS.reduce((sum, s) => sum + width(s), 0);
  const from = START_STEPS.slice(0, at).reduce((sum, s) => sum + width(s), 0) / all;
  const own = width(step) / all;
  return last ? { from, to: from + own * 0.94, ms: width(step) } : { from, to: from + own * 0.5, ms: 400 };
}

/** What is left if it goes as last time, in ms; null when that isn't known or is over. */
export function leftOf(step: StartStep, inStep: number, last: Took | null): number | null {
  if (!last) return null;
  const rest = START_STEPS.slice(START_STEPS.indexOf(step) + 1).reduce((sum, s) => sum + last[s], 0);
  return inStep > last[step] + 500 ? null : Math.max(0, last[step] - inStep) + rest;
}
