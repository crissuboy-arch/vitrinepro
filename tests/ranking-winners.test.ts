/**
 * tests/ranking-winners.test.ts — Ranking & Discovery (correções 30/11)
 *
 * «Vencedores anteriores» só tem vencedor quando o primeiro da lista tem
 * votos > 0. Sem votos, a API devolve na mesma o primeiro aprovado
 * ordenado por nome (0 votos) — e ele NÃO é vencedor.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickWinner } from "../lib/ranking.ts";

const biz = (name: string, votes: number) => ({ name, votes });
const proj = (title: string, votes: number) => ({ title, votes });

describe("pickWinner — só há vencedor com votos > 0", () => {
  it("primeiro com 0 votos → null (negócio)", () => {
    assert.equal(pickWinner([biz("Cantinho da Lu", 0), biz("Zafix", 0)]), null);
  });

  it("primeiro com 0 votos → null (projeto)", () => {
    assert.equal(pickWinner([proj("TESTE — Projeto Ranking", 0)]), null);
  });

  it("primeiro com 1 voto → esse vencedor", () => {
    assert.deepEqual(pickWinner([proj("Projeto A", 1), proj("Projeto B", 0)]), proj("Projeto A", 1));
  });

  it("primeiro com vários votos → esse vencedor", () => {
    assert.deepEqual(pickWinner([biz("Objetiva Metal", 5), biz("Zafix", 3)]), biz("Objetiva Metal", 5));
  });

  it("lista vazia → null", () => {
    assert.equal(pickWinner([]), null);
  });

  it("null/undefined → null", () => {
    assert.equal(pickWinner(null), null);
    assert.equal(pickWinner(undefined), null);
  });

  it("votes null conta como 0 → null", () => {
    assert.equal(pickWinner([{ name: "X", votes: null }]), null);
  });
});
