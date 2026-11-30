/**
 * tests/ranking-week.test.ts — Ranking & Discovery (Frente A)
 * Semana de votação (segunda a domingo, Europe/Lisbon).
 *
 * Os instantes de teste usam desvios explícitos (+00:00 no inverno,
 * +01:00 no verão) para o resultado não depender do fuso do runner.
 * Os dias da semana foram confirmados à mão com `date` (Europe/Lisbon).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getWeekStart,
  getWeekEnd,
  getCurrentWeek,
  getWeekEndDateTime,
  getSecondsToWeekEnd,
  isDateInWeek,
  formatWeekRangePt,
} from "../lib/ranking-week.ts";

describe("ranking-week — semana base (nov/dez 2026)", () => {
  it("segunda 2026-11-30 → weekStart 2026-11-30, weekEnd 2026-12-06", () => {
    const monday = new Date("2026-11-30T12:00:00+00:00");
    assert.equal(getWeekStart(monday), "2026-11-30");
    assert.equal(getWeekEnd(monday), "2026-12-06");
    assert.deepEqual(getCurrentWeek(monday), {
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
    });
  });

  it("domingo 2026-12-06 pertence à mesma semana (30 nov – 6 dez)", () => {
    const sunday = new Date("2026-12-06T12:00:00+00:00");
    assert.equal(getWeekStart(sunday), "2026-11-30");
    assert.equal(getWeekEnd(sunday), "2026-12-06");
  });

  it("sábado 2026-11-28 → semana anterior (23 – 29 nov)", () => {
    const saturday = new Date("2026-11-28T12:00:00+00:00");
    assert.equal(getWeekStart(saturday), "2026-11-23");
    assert.equal(getWeekEnd(saturday), "2026-11-29");
  });

  it("isDateInWeek distingue dentro/fora da semana", () => {
    assert.equal(isDateInWeek(new Date("2026-12-02T09:00:00+00:00"), "2026-11-30"), true);
    assert.equal(isDateInWeek(new Date("2026-12-07T09:00:00+00:00"), "2026-11-30"), false);
    assert.equal(isDateInWeek(new Date("2026-11-29T09:00:00+00:00"), "2026-11-30"), false);
  });
});

describe("ranking-week — mudança de ano", () => {
  it("segunda 2026-12-28 → semana 2026-12-28; sexta 2027-01-01 na mesma semana", () => {
    assert.equal(getWeekStart(new Date("2026-12-28T12:00:00+00:00")), "2026-12-28");
    const newYearDay = new Date("2027-01-01T12:00:00+00:00");
    assert.equal(getWeekStart(newYearDay), "2026-12-28");
    assert.equal(getWeekEnd(newYearDay), "2027-01-03");
    assert.deepEqual(getCurrentWeek(newYearDay), {
      weekStart: "2026-12-28",
      weekEnd: "2027-01-03",
    });
  });
});

describe("ranking-week — DST (Europe/Lisbon)", () => {
  it("entrada no horário de verão: domingo 29 mar 2026 → semana 23 – 29 mar", () => {
    // 29 mar 2026: às 01:00 UTC os relógios avançam (WET → WEST).
    // Antes da transição (00:30 WET) e depois (03:30 WEST): o mesmo domingo.
    assert.equal(getWeekStart(new Date("2026-03-23T12:00:00+00:00")), "2026-03-23");
    assert.equal(getWeekStart(new Date("2026-03-29T00:30:00Z")), "2026-03-23");
    assert.equal(getWeekStart(new Date("2026-03-29T01:30:00Z")), "2026-03-23");
    assert.equal(getWeekEnd(new Date("2026-03-29T12:00:00+01:00")), "2026-03-29");
  });

  it("saída do horário de verão: domingo 25 out 2026 → semana 19 – 25 out", () => {
    // 25 out 2026: às 01:00 UTC os relógios recuam (WEST → WET);
    // a 01:30 local acontece duas vezes — em ambas é o mesmo domingo.
    assert.equal(getWeekStart(new Date("2026-10-19T12:00:00+01:00")), "2026-10-19");
    assert.equal(getWeekStart(new Date("2026-10-25T00:30:00Z")), "2026-10-19");
    assert.equal(getWeekStart(new Date("2026-10-25T01:30:00Z")), "2026-10-19");
    assert.equal(getWeekEnd(new Date("2026-10-25T12:00:00+00:00")), "2026-10-25");
  });

  it("getWeekEndDateTime respeita o desvio: inverno 23:59:59Z, verão 22:59:59Z", () => {
    // Semana de inverno: domingo 6 dez 2026, 23:59:59 WET (= UTC).
    assert.equal(
      getWeekEndDateTime("2026-11-30").toISOString(),
      "2026-12-06T23:59:59.000Z"
    );
    // Semana de verão: domingo 5 jul 2026, 23:59:59 WEST (= 22:59:59Z).
    assert.equal(getWeekStart(new Date("2026-06-29T12:00:00+01:00")), "2026-06-29");
    assert.equal(
      getWeekEndDateTime("2026-06-29").toISOString(),
      "2026-07-05T22:59:59.000Z"
    );
  });
});

describe("ranking-week — segundos até ao fim da semana", () => {
  it("segunda 00:00 → 604799 s (6 dias + 23:59:59); positivo e < 7 dias", () => {
    const seconds = getSecondsToWeekEnd(new Date("2026-11-30T00:00:00Z"));
    assert.equal(seconds, 6 * 86400 + 86399);
    assert.ok(seconds > 0);
    assert.ok(seconds < 7 * 86400);
  });

  it("domingo 23:59:00 → 59 s", () => {
    assert.equal(getSecondsToWeekEnd(new Date("2026-12-06T23:59:00Z")), 59);
  });
});

describe("ranking-week — formato pt-PT", () => {
  it("intervalo entre meses: '30 nov – 6 dez 2026'", () => {
    assert.equal(formatWeekRangePt("2026-11-30", "2026-12-06"), "30 nov – 6 dez 2026");
  });

  it("intervalo no mesmo mês: '7 – 13 dez 2026'", () => {
    assert.equal(formatWeekRangePt("2026-12-07", "2026-12-13"), "7 – 13 dez 2026");
  });

  it("intervalo entre anos: '28 dez – 3 jan 2027'", () => {
    assert.equal(formatWeekRangePt("2026-12-28", "2027-01-03"), "28 dez – 3 jan 2027");
  });

  it("mês em pt-PT (nov/dez/jan), sem formato numérico", () => {
    const range = formatWeekRangePt("2026-11-30", "2026-12-06");
    assert.match(range, /nov/);
    assert.match(range, /dez/);
    assert.doesNotMatch(range, /\d+\/\d+/);
  });
});
