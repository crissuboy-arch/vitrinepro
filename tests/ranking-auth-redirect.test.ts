/**
 * tests/ranking-auth-redirect.test.ts — Ranking & Discovery (correções 30/11)
 *
 * Intenção pós-auth via sessionStorage: o redirectTo OAuth tem de ser
 * limpo (sem query) porque a allowlist do Supabase é exata — com ?next=
 * o login caía na produção. A intenção (next/plan) viaja em
 * sessionStorage e é lida pelo /auth/callback.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  POST_AUTH_INTENT_KEY,
  savePostAuthIntent,
  readPostAuthIntent,
  buildOAuthCallbackUrl,
  mergePostAuthIntent,
} from "../lib/auth-redirect.ts";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe("buildOAuthCallbackUrl — redirectTo limpo, sem query", () => {
  it("origem simples → /auth/callback sem query", () => {
    assert.equal(
      buildOAuthCallbackUrl("https://vitrinepro-5lj3qnjmf-crissuboy-9102s-projects.vercel.app"),
      "https://vitrinepro-5lj3qnjmf-crissuboy-9102s-projects.vercel.app/auth/callback"
    );
  });

  it("nunca inclui ?next= nem ?plan=", () => {
    const url = buildOAuthCallbackUrl("https://vitrinepro.digital");
    assert.ok(!url.includes("?"), "sem query string");
    assert.ok(!url.includes("next="), "sem next");
  });

  it("remove barras finais da origem", () => {
    assert.equal(buildOAuthCallbackUrl("https://vitrinepro.digital/"), "https://vitrinepro.digital/auth/callback");
  });
});

describe("save/readPostAuthIntent — intenção em sessionStorage", () => {
  it("round-trip guarda next e plan", () => {
    const s = fakeStorage();
    savePostAuthIntent("/admin", "business", s);
    assert.equal(s.map.get(POST_AUTH_INTENT_KEY), JSON.stringify({ next: "/admin", plan: "business" }));
    assert.deepEqual(readPostAuthIntent(s), { next: "/admin", plan: "business" });
  });

  it("ler consome a intenção (2.ª leitura → null)", () => {
    const s = fakeStorage();
    savePostAuthIntent("/onboarding", null, s);
    assert.deepEqual(readPostAuthIntent(s), { next: "/onboarding", plan: null });
    assert.equal(readPostAuthIntent(s), null);
    assert.equal(s.map.has(POST_AUTH_INTENT_KEY), false);
  });

  it("sem nada guardado → null", () => {
    assert.equal(readPostAuthIntent(fakeStorage()), null);
  });

  it("JSON inválido → null (e consome)", () => {
    const s = fakeStorage();
    s.setItem(POST_AUTH_INTENT_KEY, "{não-json");
    assert.equal(readPostAuthIntent(s), null);
    assert.equal(s.map.has(POST_AUTH_INTENT_KEY), false);
  });

  it("valores não-string são ignorados", () => {
    const s = fakeStorage();
    s.setItem(POST_AUTH_INTENT_KEY, JSON.stringify({ next: 42, plan: ["x"] }));
    assert.deepEqual(readPostAuthIntent(s), { next: null, plan: null });
  });

  it("storage null → save/read não rebentam", () => {
    savePostAuthIntent("/admin", null, null);
    assert.equal(readPostAuthIntent(null), null);
  });
});

describe("mergePostAuthIntent — query vence, sessionStorage é fallback", () => {
  it("query presente vence a guardada", () => {
    assert.deepEqual(
      mergePostAuthIntent("/admin", "business", { next: "/onboarding", plan: null }),
      { next: "/admin", plan: "business" }
    );
  });

  it("sem query vale a guardada", () => {
    assert.deepEqual(mergePostAuthIntent(null, null, { next: "/admin", plan: "business" }), {
      next: "/admin",
      plan: "business",
    });
  });

  it("sem query nem guardada → nulls", () => {
    assert.deepEqual(mergePostAuthIntent(null, undefined, null), { next: null, plan: null });
  });

  it("mistura: next da query, plan da guardada", () => {
    assert.deepEqual(mergePostAuthIntent("/explorar", null, { next: "/admin", plan: "pro" }), {
      next: "/explorar",
      plan: "pro",
    });
  });
});
