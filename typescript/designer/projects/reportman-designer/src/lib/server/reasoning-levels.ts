/**
 * How much the model of an Agent reasons: the rules every client of Reportman AI follows (the .NET, Delphi and Lazarus
 * designers have the same ones). The codes are the ones the API takes; `none` is without reasoning.
 */
const ALL: readonly string[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** The ones of a model that is only turned on or off, and of an Agent that does not say its levels. */
export const ON_OFF: readonly string[] = ['none', 'medium'];

/** The levels an Agent said, the known ones once each and from less to more; {@link ON_OFF} when it said none. */
export function knownLevels(said: readonly string[] | null | undefined): readonly string[] {
  const levels = ALL.filter((l) => said?.includes(l));
  return levels.length ? levels : ON_OFF;
}

/** The level asked for if the model takes it, else the closest one above it, else its highest one. */
export function closestLevel(asked: string, levels: readonly string[]): string {
  if (levels.includes(asked) || levels.length === 0) return asked;
  const rank = ALL.includes(asked) ? ALL.indexOf(asked) : ALL.indexOf('medium');
  const sorted = [...levels].sort((a, b) => ALL.indexOf(a) - ALL.indexOf(b));
  return sorted.find((l) => ALL.indexOf(l) > rank) ?? sorted[sorted.length - 1];
}

/** The one a model uses unless another is chosen. */
export function defaultLevel(levels: readonly string[], said?: string | null): string {
  return said && levels.includes(said) ? said : closestLevel('medium', levels);
}

/** The level of who had «Fast» (the lowest one) or «Reasoning» (the model's own). */
export function levelForSwitch(thinking: boolean, levels: readonly string[], said?: string | null): string {
  if (!thinking) return closestLevel('none', levels);
  const own = defaultLevel(levels, said);
  return own !== 'none' ? own : closestLevel('low', levels);
}

/** Whether it counts as «Reasoning»: all but without reasoning, and the lowest one of a model that cannot stop. */
export function isReasoningLevel(level: string, levels: readonly string[]): boolean {
  return level !== 'none' && (levels.length < 2 || closestLevel('none', levels) !== level);
}

/** The key of its name in the translations. With only on and off, the other one is «With reasoning». */
export function levelNameKey(level: string, levels: readonly string[]): string {
  const onOff = levels.length === 2 && levels.includes('none') && levels.includes('medium');
  return level !== 'none' && onOff ? 'AiReasoning_on' : 'AiReasoning_' + level;
}
