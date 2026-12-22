// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { CATEGORY, evaluate, is235, type Evaluation } from './evaluate';
import type { HandCards } from './protocol';

function compareEvaluations(x: Evaluation, y: Evaluation): number {
  if (x.category !== y.category) return x.category - y.category;
  for (let i = 0; i < x.ranks.length; i++) {
    if (x.ranks[i] !== y.ranks[i]) return x.ranks[i] - y.ranks[i];
  }
  return 0;
}

export function duel(
  challenger: HandCards,
  target: HandCards,
  rule235: boolean,
): 'challenger' | 'target' {
  const a = evaluate(challenger);
  const b = evaluate(target);
  if (rule235) {
    if (is235(challenger) && b.category === CATEGORY.TRIPLE) return 'challenger';
    if (is235(target) && a.category === CATEGORY.TRIPLE) return 'target';
  }
  return compareEvaluations(a, b) > 0 ? 'challenger' : 'target';
}

export function showdown(hands: Map<number, HandCards>, rule235: boolean): number[] {
  let best: Evaluation | null = null;
  let winners: number[] = [];
  for (const [seat, cards] of hands) {
    const value = evaluate(cards);
    const diff = best ? compareEvaluations(value, best) : 1;
    if (diff > 0) {
      best = value;
      winners = [seat];
    } else if (diff === 0) {
      winners.push(seat);
    }
  }
  if (rule235 && best?.category === CATEGORY.TRIPLE) {
    const killers = [...hands].filter(([, cards]) => is235(cards)).map(([seat]) => seat);
    if (killers.length) return killers;
  }
  return winners;
}
