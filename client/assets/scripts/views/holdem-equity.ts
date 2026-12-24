import { compareHoldem, evaluateHoldem } from '../shared/holdem-evaluate';
import { decodeCard, encodeCard, type Card } from '../shared/protocol';

/** Expected share of a showdown, not chip payouts from individual side pots. */
export function showdownEquity(
  players: readonly { seat: number; status: string }[],
  viewer: number | undefined,
  revealed: readonly { seat: number; cards: Card[] }[],
  board: readonly number[],
  dead: readonly number[] = [],
): Map<number, number> | undefined {
  const live = players.filter((p) => p.status === 'active' || p.status === 'allin');
  if (live.length < 2 || !live.some((p) => p.seat === viewer) ||
      live.filter((p) => p.status === 'active').length > 1 ||
      ![0, 3, 4, 5].includes(board.length)) return;

  const used = new Set(board);
  const community = board.map(decodeCard);
  const hands: Card[][] = [];
  for (const { seat } of live) {
    const cards = revealed.find((h) => h.seat === seat)?.cards;
    if (cards?.length !== 2) return;
    for (const card of cards) used.add(encodeCard(card));
    hands.push([...cards, ...community]);
  }
  if (used.size !== board.length + live.length * 2) return;
  for (const code of dead) used.add(code);
  const deck = Array.from({ length: 52 }, (_, i) => i).filter((i) => !used.has(i)).map(decodeCard);
  const shares = live.map(() => 0);
  const winners: number[] = [];
  let trials = 0;
  function score() {
    trials++;
    winners.length = 0;
    let best = evaluateHoldem(hands[0]);
    winners.push(0);
    for (let i = 1; i < hands.length; i++) {
      const value = evaluateHoldem(hands[i]);
      const cmp = compareHoldem(value, best);
      if (cmp < 0) continue;
      if (cmp > 0) {
        best = value;
        winners.length = 0;
      }
      winners.push(i);
    }
    for (const i of winners) shares[i] += 1 / winners.length;
  }

  if (!board.length) {
    // Fixed seed keeps the bounded preflop estimate stable across clients and reconnects.
    let seed = 0x41f00d;
    for (let trial = 0; trial < 1500; trial++) {
      for (let i = 0; i < 5; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const j = i + Math.floor((seed / 0x100000000) * (deck.length - i));
        [deck[i], deck[j]] = [deck[j], deck[i]];
        for (const hand of hands) hand[2 + i] = deck[i];
      }
      score();
    }
  } else {
    // At most 990 unordered turn/river pairs from the flop.
    function complete(start: number, slot: number) {
      if (slot === 7) return score();
      for (let i = start; i < deck.length; i++) {
        for (const hand of hands) hand[slot] = deck[i];
        complete(i + 1, slot + 1);
      }
    }
    complete(0, 2 + board.length);
  }
  return new Map(live.map(({ seat }, i) => [seat, shares[i] / trials]));
}
