/**
 * lib/ranking.ts — A2.5
 *
 * /explorar ranking algorithm (extracted as a pure, testable function).
 * Formula is UNCHANGED from the pre-A2.5 design — it just never worked
 * correctly because displayBusinesses dropped `plan` (and the engagement
 * counters) before the score ran:
 *
 *   score = (paid tier ? 200 : 0)
 *         + view_count * 1
 *         + like_count * 5
 *         + favorite_count * 10
 *         + share_count * 3
 *         + round(rating_average * 20)
 *
 * Do not invent a new algorithm here — that is A3 territory.
 */
import { isPaidTier } from "./plans.ts";

export interface RankableBusiness {
  plan?: string | null;
  view_count?: number | null;
  like_count?: number | null;
  favorite_count?: number | null;
  share_count?: number | null;
  rating_average?: number | null;
}

export function scoreBusiness(b: RankableBusiness | null | undefined): number {
  if (!b) return 0;
  return (
    (isPaidTier(b.plan) ? 200 : 0) +
    (b.view_count ?? 0) * 1 +
    (b.like_count ?? 0) * 5 +
    (b.favorite_count ?? 0) * 10 +
    (b.share_count ?? 0) * 3 +
    Math.round((b.rating_average ?? 0) * 20)
  );
}

/**
 * Vencedor de uma lista já ordenada por votos (desc) — Ranking & Discovery.
 *
 * Só há vencedor quando o primeiro tem votos > 0. Sem votos, a API
 * devolve na mesma o primeiro aprovado ordenado por nome (votos da semana
 * = 0) e ele NÃO é vencedor — mostrar «Sem vencedor registado» em vez
 * de um vencedor com 0 votos. Usado por /destaques («Vencedores
 * anteriores») para negócios e projetos.
 *
 * Cobertura: tests/ranking-winners.test.ts
 */
export function pickWinner<T extends { votes: number | null | undefined }>(
  ranked: readonly T[] | null | undefined
): T | null {
  const first = ranked?.[0];
  return first && (first.votes ?? 0) > 0 ? first : null;
}
