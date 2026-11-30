/**
 * GET /api/ranking — ranking público da semana (negócios + projetos).
 * POST /api/ranking — votar (1 voto por utilizador, por alvo, por semana).
 *
 * Ranking & Discovery — Frente B. Semanas: segunda a domingo,
 * Europe/Lisbon (lib/ranking-week.ts, Frente A). RLS ativa sem policies
 * nas tabelas ranking_* — todo o acesso passa pelo service client aqui.
 * Nunca se devolvem user_ids nem contactos.
 *
 * Sem a migration 20261130000031 aplicada, a API degrada com
 * 503 { ready:false } em vez de rebentar (padrão communities).
 */

import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/admin-auth";
import { isMissingTableError } from "@/lib/gestor-auth";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { getCurrentWeek, getSecondsToWeekEnd, getWeekEnd, getWeekStart } from "@/lib/ranking-week";
import { createClient as createServerSupabase } from "@/lib/supabase-server";

export const runtime = "nodejs";

const MAX_LIMIT = 50;
const FETCH_CAP = 500; // teto de leitura por lista (a plataforma é pequena)
const VOTES_CAP = 20000;

const VOTE_LIMIT_PER_USER = 20;
const VOTE_LIMIT_PER_IP = 100;
const VOTE_WINDOW_MS = 60 * 60_000; // por hora

type Svc = NonNullable<ReturnType<typeof getServiceClient>>;

function notReady() {
  return NextResponse.json(
    { ready: false, error: "O ranking ainda não está ativo." },
    { status: 503 }
  );
}

/** Normaliza qualquer data YYYY-MM-DD para a segunda da sua semana. */
function normalizeWeekStart(ymd: string): { weekStart: string; weekEnd: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const probe = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(probe.getTime())) return null;
  return { weekStart: getWeekStart(probe), weekEnd: getWeekEnd(probe) };
}

interface WeekRow {
  id: string;
  week_start: string;
  week_end: string;
  status: string;
}

/** Semana corrente (cria-a se ainda não existir — lazy-create). */
async function getOrCreateCurrentWeek(svc: Svc): Promise<WeekRow> {
  const { weekStart, weekEnd } = getCurrentWeek();
  const { data } = await svc
    .from("ranking_weeks")
    .select("id, week_start, week_end, status")
    .eq("week_start", weekStart)
    .maybeSingle();
  if (data) return data as WeekRow;
  await svc
    .from("ranking_weeks")
    .upsert(
      { week_start: weekStart, week_end: weekEnd, status: "open" },
      { onConflict: "week_start", ignoreDuplicates: true }
    );
  const { data: created } = await svc
    .from("ranking_weeks")
    .select("id, week_start, week_end, status")
    .eq("week_start", weekStart)
    .maybeSingle();
  if (!created) throw new Error("Não foi possível criar a semana corrente.");
  return created as WeekRow;
}

/** Semana pedida (?week=) — sem criar linhas para semanas passadas. */
async function getRequestedWeek(
  svc: Svc,
  weekStart: string
): Promise<WeekRow | null> {
  const { data } = await svc
    .from("ranking_weeks")
    .select("id, week_start, week_end, status")
    .eq("week_start", weekStart)
    .maybeSingle();
  return (data as WeekRow | null) ?? null;
}

function normalizeForSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export async function GET(request: Request) {
  const svc = getServiceClient();
  if (!svc) return notReady();

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type");
  const weekParam = (searchParams.get("week") || "").trim();
  const category = (searchParams.get("category") || "").trim().slice(0, 80);
  const city = (searchParams.get("city") || "").trim().slice(0, 80);
  const q = (searchParams.get("q") || "").trim().slice(0, 80);
  const rawLimit = Number(searchParams.get("limit") ?? "");
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(rawLimit)))
    : MAX_LIMIT;

  try {
    const current = getCurrentWeek();
    let weekRow: WeekRow | null = null;
    let weekStart = current.weekStart;
    let weekEnd = current.weekEnd;

    if (weekParam) {
      const norm = normalizeWeekStart(weekParam);
      if (!norm) {
        return NextResponse.json({ error: "Parâmetro week inválido (YYYY-MM-DD)." }, { status: 400 });
      }
      weekStart = norm.weekStart;
      weekEnd = norm.weekEnd;
      weekRow = await getRequestedWeek(svc, weekStart);
    } else {
      weekRow = await getOrCreateCurrentWeek(svc);
    }

    const weekId = weekRow?.id ?? null;
    const weekStatus = weekRow?.status ?? (weekStart === current.weekStart ? "open" : "closed");
    const secondsToEnd =
      weekStart === current.weekStart ? getSecondsToWeekEnd() : 0;

    // Votos da semana (agregação em memória — nunca devolver user_ids).
    const voteCounts = new Map<string, number>();
    let totalVotes = 0;
    if (weekId) {
      const { data: votes, error: votesError } = await svc
        .from("ranking_votes")
        .select("project_id, business_id")
        .eq("week_id", weekId)
        .limit(VOTES_CAP);
      if (votesError) throw votesError;
      for (const v of votes ?? []) {
        totalVotes += 1;
        const key = v.project_id
          ? `project:${v.project_id as string}`
          : v.business_id
            ? `business:${v.business_id as string}`
            : null;
        if (key) voteCounts.set(key, (voteCounts.get(key) ?? 0) + 1);
      }
    }

    const qNorm = q ? normalizeForSearch(q) : "";
    const matchesQ = (haystack: string) =>
      !qNorm || normalizeForSearch(haystack).includes(qNorm);

    let businesses: Record<string, unknown>[] = [];
    let projects: Record<string, unknown>[] = [];

    if (!type || type === "businesses") {
      const { data, error } = await svc
        .from("businesses")
        .select("id, name, slug, description, category, city, country, logo_url, cover_url, created_at")
        .eq("published", true)
        .eq("show_in_explore", true)
        .order("created_at", { ascending: false })
        .limit(FETCH_CAP);
      if (error) throw error;
      const filtered = (data ?? []).filter((b) => {
        if (category && String(b.category ?? "").toLowerCase() !== category.toLowerCase()) return false;
        if (city && String(b.city ?? "").toLowerCase() !== city.toLowerCase()) return false;
        if (!matchesQ(`${b.name ?? ""} ${b.description ?? ""} ${b.category ?? ""}`)) return false;
        return true;
      });
      businesses = filtered
        .map((b) => ({
          id: b.id,
          name: b.name,
          slug: b.slug,
          description: b.description ?? "",
          category: b.category ?? "",
          city: b.city ?? "",
          country: b.country ?? "",
          logo_url: b.logo_url ?? null,
          cover_url: b.cover_url ?? null,
          votes: voteCounts.get(`business:${b.id as string}`) ?? 0,
        }))
        .sort((a, b) => (b.votes as number) - (a.votes as number) || String(a.name).localeCompare(String(b.name)))
        .slice(0, limit);
    }

    if (!type || type === "projects") {
      const { data, error } = await svc
        .from("ranking_projects")
        .select("id, business_id, title, description, url, image_url, category, city, country, created_at, approved_at")
        .eq("status", "approved")
        .order("approved_at", { ascending: false })
        .limit(FETCH_CAP);
      if (error) throw error;
      const rows = (data ?? []).filter((p) => {
        if (category && String(p.category ?? "").toLowerCase() !== category.toLowerCase()) return false;
        if (city && String(p.city ?? "").toLowerCase() !== city.toLowerCase()) return false;
        if (!matchesQ(`${p.title ?? ""} ${p.description ?? ""} ${p.category ?? ""}`)) return false;
        return true;
      });
      // Slug da montra ligada (para o projeto apontar para a vitrine).
      const bizIds = [...new Set(rows.map((p) => p.business_id).filter(Boolean))] as string[];
      let slugById = new Map<string, string>();
      if (bizIds.length > 0) {
        const { data: biz } = await svc
          .from("businesses")
          .select("id, slug")
          .in("id", bizIds);
        slugById = new Map((biz ?? []).map((b) => [b.id as string, b.slug as string]));
      }
      projects = rows
        .map((p) => ({
          id: p.id,
          business_id: p.business_id ?? null,
          business_slug: p.business_id ? (slugById.get(p.business_id as string) ?? null) : null,
          title: p.title,
          description: p.description ?? "",
          url: p.url ?? null,
          image_url: p.image_url ?? null,
          category: p.category ?? "",
          city: p.city ?? "",
          country: p.country ?? "",
          approved_at: p.approved_at ?? null,
          votes: voteCounts.get(`project:${p.id as string}`) ?? 0,
        }))
        .sort(
          (a, b) =>
            (b.votes as number) - (a.votes as number) ||
            String(b.approved_at ?? "").localeCompare(String(a.approved_at ?? ""))
        )
        .slice(0, limit);
    }

    // Os meus votos desta semana (só com sessão; nunca de terceiros).
    let myVotes: { projects: string[]; businesses: string[] } | undefined;
    try {
      const supabase = await createServerSupabase();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user && weekId) {
        const { data: mine } = await svc
          .from("ranking_votes")
          .select("project_id, business_id")
          .eq("week_id", weekId)
          .eq("user_id", user.id)
          .limit(500);
        myVotes = {
          projects: (mine ?? []).map((v) => v.project_id).filter(Boolean) as string[],
          businesses: (mine ?? []).map((v) => v.business_id).filter(Boolean) as string[],
        };
      }
    } catch {
      // myVotes é um extra — nunca quebra o ranking público.
    }

    return NextResponse.json({
      ready: true,
      week: { weekStart, weekEnd, status: weekStatus, secondsToEnd },
      businesses,
      projects,
      totals: { businesses: businesses.length, projects: projects.length, votes: totalVotes },
      ...(myVotes ? { myVotes } : {}),
    });
  } catch (err) {
    if (isMissingTableError(err)) return notReady();
    console.error("[RANKING] GET falhou:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Não foi possível carregar o ranking." }, { status: 500 });
  }
}

// ─── Voto ────────────────────────────────────────────────────────────

export interface CastVoteInput {
  userId: string;
  ip: string;
  userAgent: string | null;
  targetType: "project" | "business";
  targetId: string;
}

export interface CastVoteResult {
  ok: boolean;
  status: number;
  error?: string;
  voteId?: string;
  count?: number;
}

function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex");
}

async function auditVote(
  svc: Svc,
  row: {
    vote_id: string | null;
    user_id: string;
    week_id: string;
    project_id: string | null;
    business_id: string | null;
    ip_hash: string;
    user_agent: string | null;
    action: string;
  }
): Promise<void> {
  // Best-effort: a auditoria nunca bloqueia o voto.
  try {
    await svc.from("ranking_vote_audit").insert(row);
  } catch {
    // ignora — erro de auditoria não se propaga
  }
}

/**
 * Lógica única de voto (rota POST + server action da página de detalhe).
 * Semana aberta obrigatória; alvo tem de existir e estar publicável;
 * duplicado (23505) → 409. Nunca confiar no frontend.
 */
export async function castRankingVote(input: CastVoteInput): Promise<CastVoteResult> {
  const svc = getServiceClient();
  if (!svc) return { ok: false, status: 503, error: "Serviço indisponível de momento." };
  const { userId, ip, userAgent, targetType, targetId } = input;
  const isProject = targetType === "project";
  const projectId = isProject ? targetId : null;
  const businessId = isProject ? null : targetId;

  try {
    const week = await getOrCreateCurrentWeek(svc);
    if (week.status !== "open") {
      await auditVote(svc, {
        vote_id: null,
        user_id: userId,
        week_id: week.id,
        project_id: projectId,
        business_id: businessId,
        ip_hash: hashIp(ip),
        user_agent: userAgent,
        action: "rejected_closed",
      });
      return { ok: false, status: 422, error: "A votação desta semana já fechou." };
    }

    // O alvo tem de existir e estar publicável.
    if (isProject) {
      const { data } = await svc
        .from("ranking_projects")
        .select("id")
        .eq("id", targetId)
        .eq("status", "approved")
        .maybeSingle();
      if (!data) return { ok: false, status: 404, error: "Projeto não encontrado." };
    } else {
      const { data } = await svc
        .from("businesses")
        .select("id")
        .eq("id", targetId)
        .eq("published", true)
        .eq("show_in_explore", true)
        .maybeSingle();
      if (!data) return { ok: false, status: 404, error: "Negócio não encontrado." };
    }

    const { data: vote, error: insertError } = await svc
      .from("ranking_votes")
      .insert({
        week_id: week.id,
        project_id: projectId,
        business_id: businessId,
        user_id: userId,
      })
      .select("id")
      .single();

    if (insertError || !vote) {
      const code = (insertError as { code?: string } | null)?.code;
      if (code === "23505") {
        await auditVote(svc, {
          vote_id: null,
          user_id: userId,
          week_id: week.id,
          project_id: projectId,
          business_id: businessId,
          ip_hash: hashIp(ip),
          user_agent: userAgent,
          action: "rejected_duplicate",
        });
        return { ok: false, status: 409, error: "duplicate" };
      }
      if (isMissingTableError(insertError)) {
        return { ok: false, status: 503, error: "O ranking ainda não está ativo." };
      }
      console.error("[RANKING] Insert do voto falhou:", insertError?.message);
      return { ok: false, status: 500, error: "Não foi possível registar o voto." };
    }

    await auditVote(svc, {
      vote_id: vote.id as string,
      user_id: userId,
      week_id: week.id,
      project_id: projectId,
      business_id: businessId,
      ip_hash: hashIp(ip),
      user_agent: userAgent,
      action: "cast",
    });

    const { count } = await svc
      .from("ranking_votes")
      .select("id", { count: "exact", head: true })
      .eq("week_id", week.id)
      .eq(isProject ? "project_id" : "business_id", targetId);

    return { ok: true, status: 201, voteId: vote.id as string, count: count ?? 1 };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { ok: false, status: 503, error: "O ranking ainda não está ativo." };
    }
    console.error("[RANKING] Voto falhou:", err instanceof Error ? err.message : err);
    return { ok: false, status: 500, error: "Não foi possível registar o voto." };
  }
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Entra com a tua conta para votar." }, { status: 401 });
  }

  const ip = getClientIp(request);
  const rlUser = rateLimit(`ranking-vote:user:${user.id}`, VOTE_LIMIT_PER_USER, VOTE_WINDOW_MS);
  if (!rlUser.allowed) {
    return NextResponse.json(
      { error: "Muitos votos seguidos. Tenta novamente dentro de uma hora." },
      { status: 429 }
    );
  }
  const rlIp = rateLimit(`ranking-vote:ip:${ip}`, VOTE_LIMIT_PER_IP, VOTE_WINDOW_MS);
  if (!rlIp.allowed) {
    return NextResponse.json(
      { error: "Muitos votos seguidos. Tenta novamente dentro de uma hora." },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const targetType = body.targetType;
  const targetId = typeof body.targetId === "string" ? body.targetId.trim() : "";
  if ((targetType !== "project" && targetType !== "business") || !targetId) {
    return NextResponse.json({ error: "Alvo do voto inválido." }, { status: 400 });
  }

  const result = await castRankingVote({
    userId: user.id,
    ip,
    userAgent: request.headers.get("user-agent"),
    targetType,
    targetId,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error ?? "Não foi possível registar o voto." }, { status: result.status });
  }
  return NextResponse.json(
    {
      vote: { id: result.voteId, targetType, targetId },
      count: result.count ?? 1,
    },
    { status: 201 }
  );
}
