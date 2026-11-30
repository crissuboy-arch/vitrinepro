/**
 * lib/auth-redirect.ts — A6.5 Parte A (redirects por intenção) + correção pós-login
 *
 * Destino pós-auth puro e testável. Regras de intenção:
 *
 *   1. `next` explícito (deep link ou "Tenho um negócio" → next=/onboarding)
 *      vence — MAS só quando for um caminho interno seguro (isSafeNextPath).
 *      URLs externas, `//`, esquemas e `next=/admin` para não-admin são rejeitados.
 *   2. Admin (veredito server-side via /api/auth/is-admin) → "/admin".
 *   3. Merchant (hasBusiness) → "/dashboard" (ABSOLUTO — antes era "dashboard"
 *      relativo, que quebrava via /auth/callback → /auth/dashboard).
 *   4. Consumidor (sem next válido, sem businesses) → "/explorar".
 *      NUNCA forçado a /onboarding.
 *
 * Cobertura: tests/a65-intent-redirects.test.ts, tests/post-auth-redirect.test.ts
 */

export interface PostAuthTargetInput {
  /** ?next= do URL de login — intenção explícita (ex.: "/vitrine/x", "/onboarding"). */
  nextPath?: string | null;
  /** O utilizador autenticado possui ≥1 negócio? */
  hasBusiness: boolean;
  /**
   * Veredito server-side (GET /api/auth/is-admin). Nunca decidir admin
   * apenas com o email exibido no frontend.
   */
  isAdmin?: boolean;
}

/**
 * Verdadeiro só para caminhos internos seguros:
 * - começa com "/" simples (não "//" = protocol-relative);
 * - sem esquema (http:, javascript:, ...), sem "\" e sem espaços;
 * - mínimo de 2 chars ("/" sozinho não é destino útil).
 */
export function isSafeNextPath(p: string | null | undefined): boolean {
  if (typeof p !== "string") return false;
  const t = p.trim();
  if (t.length < 2) return false;
  if (!t.startsWith("/")) return false;
  if (t.startsWith("//")) return false;
  if (/[\s\\]/.test(t)) return false;
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(t)) return false;
  return true;
}

function wantsAdminArea(next: string): boolean {
  return next === "/admin" || next.startsWith("/admin/");
}

/**
 * Resolve para onde enviar o utilizador logo após login/signup.
 * Pura: sem IO, sem router — testável com node:test.
 */
export function resolvePostAuthTarget({
  nextPath,
  hasBusiness,
  isAdmin = false,
}: PostAuthTargetInput): string {
  const next = (nextPath ?? "").trim();

  // next seguro e autorizado vence. /admin só para admin (veredito server-side).
  if (next && isSafeNextPath(next)) {
    if (!wantsAdminArea(next) || isAdmin) return next;
  }

  if (isAdmin) return "/admin";
  if (hasBusiness) return "/dashboard"; // absoluto: router.push relativo quebrava no /auth/callback
  return "/explorar";
}

/**
 * Destino "home" por tipo de conta AUTENTICADA (correção definitiva da
 * navegação — utilizadores autenticados nunca ficam na landing comercial):
 *
 *   admin      → "/admin"
 *   merchant   → "/dashboard"
 *   consumidor → "/explorar"
 *
 * Usado por `/` e `/login` para redirecionar quem já tem sessão.
 * Pura e testável; o veredito admin vem sempre do servidor
 * (GET /api/auth/is-admin), nunca só do email no frontend.
 */
export function resolveHomeTarget({
  hasBusiness,
  isAdmin = false,
}: {
  hasBusiness: boolean;
  isAdmin?: boolean;
}): string {
  return resolvePostAuthTarget({ hasBusiness, isAdmin });
}

/**
 * Veredito admin no cliente via API server-side.
 * Nunca decidir privilégios apenas com o email exibido no frontend.
 */
export async function fetchIsAdminClient(): Promise<boolean> {
  try {
    const r = await fetch("/api/auth/is-admin");
    if (!r.ok) return false;
    const j = await r.json();
    return j?.isAdmin === true;
  } catch {
    return false;
  }
}

/**
 * Intenção pós-auth via sessionStorage (correção login ?next= → produção).
 *
 * O Supabase Auth só aceita redirectTo EXATOS na allowlist
 * (Authentication → URL Configuration). Um redirectTo com query
 * (?next=/admin) não casa e o Supabase volta ao Site URL
 * (vitrinepro.digital) — por isso o login a partir de /login?next=/admin
 * caía na produção. A intenção (next/plan) viaja agora em sessionStorage
 * (mesma aba, morre com a aba) e o redirectTo fica limpo:
 * `${origin}/auth/callback`. A query continua a ser aceite no callback
 * (compatibilidade com links antigos).
 *
 * Cobertura: tests/ranking-auth-redirect.test.ts
 */
export const POST_AUTH_INTENT_KEY = "vp-post-auth-intent";

export interface PostAuthIntent {
  next: string | null;
  plan: string | null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function intentStorage(): StorageLike | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    return sessionStorage;
  } catch {
    return null;
  }
}

/** Guarda a intenção antes do signInWithOAuth (falha silenciosa sem storage). */
export function savePostAuthIntent(
  nextPath: string | null | undefined,
  plan: string | null | undefined,
  storage: StorageLike | null = intentStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(
      POST_AUTH_INTENT_KEY,
      JSON.stringify({ next: nextPath ?? null, plan: plan ?? null })
    );
  } catch {
    /* sem storage — o callback resolve sem next/plan */
  }
}

/** Lê e consome a intenção guardada (null quando não há ou é inválida). */
export function readPostAuthIntent(
  storage: StorageLike | null = intentStorage()
): PostAuthIntent | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(POST_AUTH_INTENT_KEY);
    storage.removeItem(POST_AUTH_INTENT_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const next = (parsed as Record<string, unknown>).next;
    const plan = (parsed as Record<string, unknown>).plan;
    return {
      next: typeof next === "string" ? next : null,
      plan: typeof plan === "string" ? plan : null,
    };
  } catch {
    return null;
  }
}

/** redirectTo limpo para o OAuth — SEM query (a allowlist do Supabase é exata). */
export function buildOAuthCallbackUrl(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/auth/callback`;
}

/**
 * Intenção final no callback: a query vence (compatibilidade com links
 * antigos); sem query, vale a intenção guardada em sessionStorage.
 */
export function mergePostAuthIntent(
  queryNext: string | null | undefined,
  queryPlan: string | null | undefined,
  stored: PostAuthIntent | null
): PostAuthIntent {
  return {
    next: queryNext ?? stored?.next ?? null,
    plan: queryPlan ?? stored?.plan ?? null,
  };
}
