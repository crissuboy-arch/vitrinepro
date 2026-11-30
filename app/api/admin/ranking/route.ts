/**
 * /api/admin/ranking — Frente C (Ranking & Discovery).
 *
 * GET  ?section=submissions|votes|history|metrics|winners|projects&week=YYYY-MM-DD
 * PATCH { action: "approve"|"reject", projectId, reason? }
 *       { action: "close-week", weekStart }
 * DELETE { projectId } — apaga o projeto + contactos + votos + auditoria
 *        (qualquer estado; negócios e utilizadores NUNCA são apagados)
 *
 * Acesso SÓ via service client (as tabelas ranking_* não têm policies —
 * RLS sem policies). Contactos (PII) só saem por aqui, nunca em rotas
 * públicas.
 *
 * NOTA — Frente A: a migration 20261130000031_ranking_discovery.sql e
 * lib/ranking-week.ts (getCurrentWeek/formatWeekRangePt) já existem no
 * repo. A semana corrente usa getCurrentWeek(); os intervalos usam
 * formatWeekRangePt() no painel. Se as tabelas ainda não estiverem
 * aplicadas na base, as leituras devolvem 503 «por ativar» (mesmo padrão
 * das comunidades).
 */
import { NextResponse } from "next/server";
import { requireAdmin, getServiceClient, adminLog } from "@/lib/admin-auth";
import { isMissingTableError } from "@/lib/gestor-auth";
import { getCurrentWeek, getWeekEnd } from "@/lib/ranking-week";

type Svc = NonNullable<ReturnType<typeof getServiceClient>>;

function notReadyResponse() {
  return NextResponse.json(
    {
      error:
        "Ranking ainda não está ativo. Aplica primeiro a migration 20261130000031_ranking_discovery.sql no Supabase (SQL Editor).",
    },
    { status: 503 }
  );
}

/** Domingo (YYYY-MM-DD) da semana que começa em `weekStart`. */
function weekEndOf(weekStart: string): string {
  return getWeekEnd(new Date(`${weekStart}T12:00:00Z`));
}

function isValidWeekStart(v: string | null): v is string {
  return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

async function currentWeekStart(client: Svc): Promise<string> {
  const today = getCurrentWeek().weekStart;
  const { data } = await client
    .from("ranking_weeks")
    .select("week_start")
    .eq("status", "open")
    .order("week_start", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.week_start as string | undefined) ?? today;
}

async function weekIdFor(client: Svc, weekStart: string): Promise<string | null> {
  const { data } = await client
    .from("ranking_weeks")
    .select("id")
    .eq("week_start", weekStart)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

export async function GET(req: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const client = getServiceClient();
  if (!client) return notReadyResponse();

  const url = new URL(req.url);
  const section = url.searchParams.get("section") ?? "metrics";
  const weekParam = url.searchParams.get("week");

  try {
    if (section === "submissions") {
      const { data, error } = await client
        .from("ranking_projects")
        .select(
          "id, business_id, title, description, url, image_url, category, city, country, submitted_by, status, rejection_reason, origin, created_at, approved_at"
        )
        .eq("status", "pending")
        .order("created_at", { ascending: true });
      if (error) throw error;
      const ids = (data ?? []).map((p) => p.id as string);
      let contacts: Record<string, { contact_name: string | null; contact_email: string | null; contact_phone: string | null }> = {};
      if (ids.length > 0) {
        const { data: cData, error: cErr } = await client
          .from("ranking_project_contacts")
          .select("project_id, contact_name, contact_email, contact_phone")
          .in("project_id", ids);
        if (cErr) throw cErr;
        contacts = Object.fromEntries(
          (cData ?? []).map((c) => [c.project_id as string, { contact_name: c.contact_name, contact_email: c.contact_email, contact_phone: c.contact_phone }])
        );
      }
      return NextResponse.json({
        submissions: (data ?? []).map((p) => ({ ...p, contact: contacts[p.id as string] ?? null })),
      });
    }

    if (section === "projects") {
      // Todos os projetos, qualquer estado — para o apagar no painel.
      // Sem contactos (PII): o apagar não precisa deles.
      const { data, error } = await client
        .from("ranking_projects")
        .select("id, title, status, category, city, created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return NextResponse.json({ projects: data ?? [] });
    }

    if (section === "votes") {
      const weekStart = isValidWeekStart(weekParam) ? weekParam : await currentWeekStart(client);
      const weekId = await weekIdFor(client, weekStart);
      if (!weekId) return NextResponse.json({ weekStart, suspicious: [], totalVotes: 0 });
      const { data, error } = await client
        .from("ranking_vote_audit")
        .select("vote_id, user_id, week_id, project_id, business_id, ip_hash, user_agent, action, created_at")
        .eq("week_id", weekId)
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      const rows = data ?? [];
      // Deteção APENAS descritiva (nunca apaga votos): mesmo ip_hash em
      // volume anómalo (≥5 votos/semana) ou rajada (≥3 votos em 60 s).
      const byIp = new Map<string, typeof rows>();
      for (const r of rows) {
        const list = byIp.get(r.ip_hash as string) ?? [];
        list.push(r);
        byIp.set(r.ip_hash as string, list);
      }
      const suspicious = [...byIp.entries()]
        .map(([ipHash, list]) => {
          const sorted = [...list].sort(
            (a, b) => new Date(a.created_at as string).getTime() - new Date(b.created_at as string).getTime()
          );
          let maxBurst = 1;
          let burstStart = 0;
          for (let i = 0; i < sorted.length; i++) {
            const t0 = new Date(sorted[i].created_at as string).getTime();
            let j = i;
            while (j < sorted.length && new Date(sorted[j].created_at as string).getTime() - t0 <= 60_000) j++;
            maxBurst = Math.max(maxBurst, j - i);
            if (j - i === maxBurst) burstStart = i;
          }
          const burstWindow =
            maxBurst >= 3
              ? { from: sorted[burstStart].created_at, to: sorted[burstStart + maxBurst - 1].created_at }
              : null;
          return {
            ipHash,
            votes: list.length,
            distinctUsers: new Set(list.map((r) => r.user_id)).size,
            maxBurst,
            burstWindow,
            firstVote: sorted[0]?.created_at ?? null,
            lastVote: sorted[sorted.length - 1]?.created_at ?? null,
            flaggedVolume: list.length >= 5,
            flaggedBurst: maxBurst >= 3,
          };
        })
        .filter((s) => s.flaggedVolume || s.flaggedBurst)
        .sort((a, b) => b.votes - a.votes);
      return NextResponse.json({ weekStart, totalVotes: rows.length, suspicious });
    }

    if (section === "history" || section === "winners") {
      const { data: weeks, error: wErr } = await client
        .from("ranking_weeks")
        .select("id, week_start, week_end, status")
        .order("week_start", { ascending: false })
        .limit(12);
      if (wErr) throw wErr;
      const weekStart = isValidWeekStart(weekParam)
        ? weekParam
        : ((weeks?.[0]?.week_start as string | undefined) ?? getCurrentWeek().weekStart);
      const week = (weeks ?? []).find((w) => w.week_start === weekStart) ?? null;
      let ranking: { projectId: string | null; businessId: string | null; title: string; votes: number }[] = [];
      if (week) {
        const { data: votes, error: vErr } = await client
          .from("ranking_votes")
          .select("project_id, business_id")
          .eq("week_id", week.id as string);
        if (vErr) throw vErr;
        const counts = new Map<string, { projectId: string | null; businessId: string | null; votes: number }>();
        for (const v of votes ?? []) {
          const key = `${v.project_id ?? ""}|${v.business_id ?? ""}`;
          const cur = counts.get(key) ?? { projectId: v.project_id, businessId: v.business_id, votes: 0 };
          cur.votes++;
          counts.set(key, cur);
        }
        const projectIds = [...counts.values()].map((c) => c.projectId).filter((x): x is string => !!x);
        let titles: Record<string, string> = {};
        if (projectIds.length > 0) {
          const { data: projs } = await client.from("ranking_projects").select("id, title").in("id", projectIds);
          titles = Object.fromEntries((projs ?? []).map((p) => [p.id as string, p.title as string]));
        }
        ranking = [...counts.values()]
          .map((c) => ({ ...c, title: c.projectId ? (titles[c.projectId] ?? "(projeto removido)") : "(montra)" }))
          .sort((a, b) => b.votes - a.votes);
      }
      const top10 = ranking.slice(0, 10);
      return NextResponse.json({
        weeks: weeks ?? [],
        weekStart,
        weekEnd: week ? (week.week_end as string) : weekEndOf(weekStart),
        weekStatus: week ? (week.status as string) : "inexistente",
        top10,
        winners: top10.slice(0, 3),
      });
    }

    // metrics (default)
    const weekStart = isValidWeekStart(weekParam) ? weekParam : await currentWeekStart(client);
    const weekId = await weekIdFor(client, weekStart);
    const [subRes, apprRes, votesRes, votersRes] = await Promise.all([
      client.from("ranking_projects").select("id", { count: "exact", head: true }),
      client.from("ranking_projects").select("id", { count: "exact", head: true }).eq("status", "approved"),
      weekId
        ? client.from("ranking_votes").select("id", { count: "exact", head: true }).eq("week_id", weekId)
        : Promise.resolve({ count: 0, error: null }),
      weekId
        ? client.from("ranking_votes").select("user_id").eq("week_id", weekId)
        : Promise.resolve({ data: [], error: null }),
    ]);
    for (const r of [subRes, apprRes, votesRes, votersRes]) if (r.error) throw r.error;
    const uniqueVoters = new Set(((votersRes.data ?? []) as { user_id: string }[]).map((v) => v.user_id)).size;
    return NextResponse.json({
      weekStart,
      weekEnd: weekEndOf(weekStart),
      submissionsTotal: subRes.count ?? 0,
      approvedTotal: apprRes.count ?? 0,
      votesThisWeek: votesRes.count ?? 0,
      uniqueVoters,
      // Não existe tabela de visitas ao ranking: nunca inventar o número.
      visits: null,
    });
  } catch (err) {
    if (isMissingTableError(err)) return notReadyResponse();
    console.error("[admin/ranking] GET falhou:", err);
    return NextResponse.json({ error: "Não foi possível carregar os dados do ranking." }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const client = getServiceClient();
  if (!client) return notReadyResponse();

  let body: { action?: unknown; projectId?: unknown; reason?: unknown; weekStart?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }

  try {
    if (body.action === "approve" || body.action === "reject") {
      const projectId = typeof body.projectId === "string" ? body.projectId : "";
      if (!projectId) return NextResponse.json({ error: "projectId é obrigatório." }, { status: 400 });
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
      if (body.action === "reject" && !reason) {
        return NextResponse.json({ error: "O motivo da rejeição é obrigatório." }, { status: 400 });
      }
      const patch =
        body.action === "approve"
          ? { status: "approved", approved_at: new Date().toISOString(), approved_by: auth.userId ?? null, rejection_reason: null }
          : { status: "rejected", rejection_reason: reason };
      const { data, error } = await client
        .from("ranking_projects")
        .update(patch)
        .eq("id", projectId)
        .eq("status", "pending")
        .select("id, status")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return NextResponse.json(
          { error: "Projeto não encontrado ou já moderado." },
          { status: 409 }
        );
      }
      adminLog(`ranking:${body.action}`, { projectId, by: auth.email });
      return NextResponse.json({ ok: true, project: data });
    }

    if (body.action === "close-week") {
      const weekStart = typeof body.weekStart === "string" ? body.weekStart : "";
      if (!isValidWeekStart(weekStart)) {
        return NextResponse.json({ error: "weekStart inválido (YYYY-MM-DD)." }, { status: 400 });
      }
      const { data, error } = await client
        .from("ranking_weeks")
        .update({ status: "closed" })
        .eq("week_start", weekStart)
        .eq("status", "open")
        .select("id, week_start, status")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return NextResponse.json(
          { error: "Semana não encontrada ou já fechada (não há reabertura)." },
          { status: 409 }
        );
      }
      adminLog("ranking:close-week", { weekStart, by: auth.email });
      return NextResponse.json({ ok: true, week: data });
    }

    return NextResponse.json({ error: "Ação desconhecida." }, { status: 400 });
  } catch (err) {
    if (isMissingTableError(err)) return notReadyResponse();
    console.error("[admin/ranking] PATCH falhou:", err);
    return NextResponse.json({ error: "A operação falhou." }, { status: 500 });
  }
}

/**
 * DELETE { projectId } — apaga UM projeto do ranking (qualquer estado)
 * com TUDO o que lhe pertence: contactos (PII), votos e auditoria.
 *
 * Cascades na migration 20261130000031: ranking_votes.project_id e
 * ranking_project_contacts.project_id têm ON DELETE CASCADE — apagar o
 * projeto chegaria; os deletes explícitos tornam a operação determinista
 * (e são obrigatórios para ranking_vote_audit, que NÃO tem FK).
 * Negócios e utilizadores NUNCA são apagados aqui.
 */
export async function DELETE(req: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const client = getServiceClient();
  if (!client) return notReadyResponse();

  let body: { projectId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  if (!projectId) {
    return NextResponse.json({ error: "projectId é obrigatório." }, { status: 400 });
  }

  try {
    const [auditRes, votesRes, contactsRes] = await Promise.all([
      client.from("ranking_vote_audit").delete({ count: "exact" }).eq("project_id", projectId),
      client.from("ranking_votes").delete({ count: "exact" }).eq("project_id", projectId),
      client.from("ranking_project_contacts").delete({ count: "exact" }).eq("project_id", projectId),
    ]);
    for (const r of [auditRes, votesRes, contactsRes]) if (r.error) throw r.error;

    const { data, error } = await client
      .from("ranking_projects")
      .delete()
      .eq("id", projectId)
      .select("id, title")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return NextResponse.json({ error: "Projeto não encontrado." }, { status: 404 });
    }
    adminLog("ranking:delete-project", {
      projectId,
      title: data.title,
      auditRows: auditRes.count ?? 0,
      votes: votesRes.count ?? 0,
      by: auth.email,
    });
    return NextResponse.json({
      ok: true,
      deleted: {
        projectId,
        title: data.title,
        auditRows: auditRes.count ?? 0,
        votes: votesRes.count ?? 0,
        contacts: contactsRes.count ?? 0,
      },
    });
  } catch (err) {
    if (isMissingTableError(err)) return notReadyResponse();
    console.error("[admin/ranking] DELETE falhou:", err);
    return NextResponse.json({ error: "A operação falhou." }, { status: 500 });
  }
}
