"use client";

/**
 * components/admin/RankingPanel.tsx — Frente C: tab «Ranking» do admin.
 *
 * Secções: (a) submissões pendentes (aprovar/rejeitar com motivo);
 * (b) deteção de votos suspeitos — APENAS apresenta os dados, nunca
 * apaga votos automaticamente; (c) histórico por semana (Top 10);
 * (d) métricas reais das tabelas (visitas: não existe tabela — mostra
 * «por implementar», nunca inventa); (e) visibilidade da página
 * /destaques — estado LOCAL do painel; a flag persistente fica pendente
 * (não existe tabela de configuração; não se inventa persistência);
 * (f) relatório de vencedores (Top 3 + exportar JSON);
 * (g) projetos — apagar (qualquer estado) com confirmação: apaga o
 * projeto + contactos + votos + auditoria. Negócios e utilizadores
 * nunca são apagados aqui.
 *
 * Todos os dados via /api/admin/ranking. Contactos (PII) só aparecem
 * aqui (rota admin); nunca em rotas públicas.
 */
import { useCallback, useEffect, useState } from "react";
import { formatWeekRangePt } from "@/lib/ranking-week";

interface Contact {
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
}
interface Submission {
  id: string;
  business_id: string | null;
  title: string;
  description: string | null;
  url: string | null;
  image_url: string | null;
  category: string | null;
  city: string | null;
  country: string | null;
  submitted_by: string | null;
  status: string;
  rejection_reason: string | null;
  origin: string;
  created_at: string;
  contact: Contact | null;
}
interface Suspicious {
  ipHash: string;
  votes: number;
  distinctUsers: number;
  maxBurst: number;
  burstWindow: { from: string; to: string } | null;
  firstVote: string | null;
  lastVote: string | null;
  flaggedVolume: boolean;
  flaggedBurst: boolean;
}
interface ProjectRow {
  id: string;
  title: string;
  status: string;
  category: string | null;
  city: string | null;
  created_at: string;
}
interface WeekRow {
  id: string;
  week_start: string;
  week_end: string;
  status: string;
}
interface Ranked {
  projectId: string | null;
  businessId: string | null;
  title: string;
  votes: number;
}
interface Metrics {
  weekStart: string;
  weekEnd: string;
  submissionsTotal: number;
  approvedTotal: number;
  votesThisWeek: number;
  uniqueVoters: number;
  visits: number | null;
}

const inputCls =
  "w-full px-3 py-2.5 bg-white border border-[#E5E7EB] rounded-lg text-sm text-[#0F172A] placeholder:text-slate-500 focus:border-[#A88B4F] outline-none";
const btnGold =
  "px-4 py-2.5 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-sm font-bold rounded-lg transition-colors disabled:opacity-50";
const btnGhost =
  "px-3 py-1.5 border border-[#E5E7EB] text-slate-600 hover:text-slate-900 hover:bg-slate-100 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50";
const btnDanger =
  "px-3 py-1.5 border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50";

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-PT");
}
function fmtWeekRange(start: string, end: string): string {
  return formatWeekRangePt(start, end);
}

export default function RankingPanel() {
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [suspicious, setSuspicious] = useState<Suspicious[]>([]);
  const [totalVotes, setTotalVotes] = useState(0);
  const [weeks, setWeeks] = useState<WeekRow[]>([]);
  const [selectedWeek, setSelectedWeek] = useState("");
  const [top10, setTop10] = useState<Ranked[]>([]);
  const [weekStatus, setWeekStatus] = useState("");
  const [weekRange, setWeekRange] = useState("");
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  // (e) Visibilidade — estado LOCAL do painel. Não existe tabela de
  // configuração: a flag persistente fica PENDENTE (documentado no
  // relatório da Frente C). Desligar aqui NÃO desliga /destaques.
  const [destaquesVisible, setDestaquesVisible] = useState(true);

  const load = useCallback(async (week?: string) => {
    try {
      const [sRes, vRes, mRes, pRes] = await Promise.all([
        fetch("/api/admin/ranking?section=submissions"),
        fetch(`/api/admin/ranking?section=votes${week ? `&week=${week}` : ""}`),
        fetch("/api/admin/ranking?section=metrics"),
        fetch("/api/admin/ranking?section=projects"),
      ]);
      if (sRes.status === 503 || vRes.status === 503 || mRes.status === 503 || pRes.status === 503) {
        setNotReady(true);
        return;
      }
      const sData = await sRes.json().catch(() => ({}));
      if (sRes.ok) setSubmissions(sData.submissions ?? []);
      const vData = await vRes.json().catch(() => ({}));
      if (vRes.ok) {
        setSuspicious(vData.suspicious ?? []);
        setTotalVotes(vData.totalVotes ?? 0);
      }
      const mData = await mRes.json().catch(() => ({}));
      if (mRes.ok) setMetrics(mData as Metrics);
      const pData = await pRes.json().catch(() => ({}));
      if (pRes.ok) setProjects(pData.projects ?? []);
    } catch {
      setError("Erro ao carregar o ranking.");
    }
  }, []);

  const loadHistory = useCallback(async (week?: string) => {
    try {
      const res = await fetch(`/api/admin/ranking?section=history${week ? `&week=${week}` : ""}`);
      if (res.status === 503) {
        setNotReady(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Não foi possível carregar o histórico.");
      setWeeks(data.weeks ?? []);
      setTop10(data.top10 ?? []);
      setWeekStatus(data.weekStatus ?? "");
      setWeekRange(fmtWeekRange(data.weekStart, data.weekEnd));
      if (!week && data.weekStart) setSelectedWeek(data.weekStart);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar o histórico.");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await load();
      if (!alive) return;
      await loadHistory();
    })();
    return () => {
      alive = false;
    };
  }, [load, loadHistory]);

  async function act(fn: () => Promise<Response>, okMsg: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "A operação falhou.");
      setNotice(okMsg);
      await load(selectedWeek || undefined);
      await loadHistory(selectedWeek || undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "A operação falhou.");
    } finally {
      setBusy(false);
    }
  }

  function exportWinnersJson() {
    const payload = {
      weekStart: selectedWeek,
      weekRange,
      weekStatus,
      generatedAt: new Date().toISOString(),
      winners: top10.slice(0, 3).map((r, i) => ({ place: i + 1, title: r.title, votes: r.votes })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vencedores-ranking-${selectedWeek || "semana"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (notReady) {
    return (
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-8">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-2">Ranking — a ser ativado</h3>
        <p className="text-sm text-slate-600">
          Aplica primeiro a migration{" "}
          <code className="font-mono text-[#8A6F3E]">20261130000031_ranking_discovery.sql</code> no Supabase (SQL
          Editor). Sem as tabelas <code className="font-mono text-[#8A6F3E]">ranking_*</code>, o painel mostra este
          aviso em vez de dados inventados.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {error && <p className="text-sm text-red-700">{error}</p>}
      {notice && <p className="text-sm text-emerald-800">{notice}</p>}

      {/* (d) Métricas reais */}
      {metrics && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            ["Submissões (total)", metrics.submissionsTotal],
            ["Projetos aprovados", metrics.approvedTotal],
            ["Votos na semana", metrics.votesThisWeek],
            ["Participantes únicos (semana)", metrics.uniqueVoters],
          ].map(([label, value]) => (
            <div key={label as string} className="bg-white rounded-xl border border-[#E5E7EB] p-4">
              <p className="text-2xl font-bold text-[#0F172A]">{value as number}</p>
              <p className="text-xs text-[#4B5563]">{label as string}</p>
            </div>
          ))}
          <div className="bg-white rounded-xl border border-[#E5E7EB] p-4 col-span-2 lg:col-span-4">
            <p className="text-sm text-[#0F172A]">
              <strong>Visitas à página /destaques:</strong> por implementar — não existe tabela de visitas; o número
              não é estimado nem inventado.
            </p>
          </div>
        </div>
      )}

      {/* (e) Visibilidade — estado local, sem persistência */}
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-6">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-2">Visibilidade da página /destaques</h3>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => setDestaquesVisible((v) => !v)}
            className={destaquesVisible ? btnDanger : btnGold}
            disabled={busy}
          >
            {destaquesVisible ? "Desligar página (só neste painel)" : "Ligar página (só neste painel)"}
          </button>
          <span className="text-sm text-slate-600">
            Estado atual (local): <strong>{destaquesVisible ? "visível" : "oculta"}</strong>
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-3">
          ⚠️ Isto é apenas estado local do painel — não há persistência. A flag persistente fica pendente (não existe
          tabela de configuração; criar uma é trabalho à parte). Desligar aqui NÃO desliga a página pública
          /destaques.
        </p>
      </div>

      {/* (a) Submissões pendentes */}
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-6">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-3">
          Submissões pendentes ({submissions.length})
        </h3>
        {submissions.length === 0 && <p className="text-sm text-slate-600">Sem submissões pendentes. 🎉</p>}
        <div className="space-y-4">
          {submissions.map((s) => (
            <div key={s.id} className="border border-[#E5E7EB] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap gap-4">
                {s.image_url && (
                  <img
                    src={s.image_url}
                    alt={s.title}
                    className="w-32 h-24 object-cover rounded-lg border border-[#E5E7EB]"
                  />
                )}
                <div className="min-w-0 flex-grow">
                  <p className="font-bold text-[#0F172A]">{s.title}</p>
                  <p className="text-sm text-slate-600">{s.description || "(sem descrição)"}</p>
                  <p className="text-xs text-[#4B5563] mt-1">
                    {s.category || "sem categoria"}
                    {s.city ? ` · ${s.city}` : ""}
                    {s.country ? `, ${s.country}` : ""} · origem: {s.origin} · {fmtDateTime(s.created_at)}
                  </p>
                  {s.url && (
                    <a href={s.url} target="_blank" rel="noreferrer" className="text-xs text-[#8A6F3E] underline break-all">
                      {s.url}
                    </a>
                  )}
                  {s.business_id && (
                    <p className="text-xs text-[#4B5563]">Montra VitrinePro associada: {s.business_id}</p>
                  )}
                </div>
              </div>
              {s.contact && (
                <p className="text-xs text-[#4B5563] bg-[#FAF7F2] rounded-lg px-3 py-2">
                  Contacto do responsável (só admin — nunca público):{" "}
                  <strong>{s.contact.contact_name ?? "—"}</strong>
                  {s.contact.contact_email ? ` · ${s.contact.contact_email}` : ""}
                  {s.contact.contact_phone ? ` · ${s.contact.contact_phone}` : ""}
                </p>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <button
                  onClick={() =>
                    act(
                      () =>
                        fetch("/api/admin/ranking", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "approve", projectId: s.id }),
                        }),
                      "Projeto aprovado."
                    )
                  }
                  disabled={busy}
                  className={btnGold}
                >
                  Aprovar
                </button>
                <input
                  value={rejectReason[s.id] ?? ""}
                  onChange={(e) => setRejectReason({ ...rejectReason, [s.id]: e.target.value })}
                  className={`${inputCls} max-w-xs`}
                  placeholder="Motivo da rejeição (obrigatório)"
                />
                <button
                  onClick={() =>
                    act(
                      () =>
                        fetch("/api/admin/ranking", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "reject", projectId: s.id, reason: rejectReason[s.id] ?? "" }),
                        }),
                      "Projeto rejeitado."
                    )
                  }
                  disabled={busy || !(rejectReason[s.id] ?? "").trim()}
                  className={btnDanger}
                >
                  Rejeitar
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* (g) Projetos — apagar (qualquer estado) */}
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-6">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-2">
          Projetos do ranking ({projects.length})
        </h3>
        <p className="text-xs text-slate-500 mb-3">
          Apagar remove o projeto, os contactos, os votos e a auditoria desse projeto. Negócios e utilizadores nunca
          são apagados aqui. Ação irreversível — pede confirmação.
        </p>
        {projects.length === 0 && <p className="text-sm text-slate-600">Sem projetos no ranking.</p>}
        <ol className="space-y-2">
          {projects.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-3 py-1.5 border-b border-slate-100 last:border-0 text-sm"
            >
              <span className="flex-grow text-[#0F172A]">
                <strong>{p.title}</strong>{" "}
                <span className="text-[#4B5563]">
                  · {p.status}
                  {p.category ? ` · ${p.category}` : ""}
                  {p.city ? ` · ${p.city}` : ""} · {fmtDateTime(p.created_at)}
                </span>
              </span>
              <button
                onClick={() => {
                  if (
                    !window.confirm(
                      `Apagar o projeto "${p.title}"? Remove também os contactos, os votos e a auditoria desse projeto. Esta ação não pode ser desfeita.`
                    )
                  )
                    return;
                  void act(
                    () =>
                      fetch("/api/admin/ranking", {
                        method: "DELETE",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ projectId: p.id }),
                      }),
                    "Projeto apagado."
                  );
                }}
                disabled={busy}
                className={btnDanger}
              >
                Apagar
              </button>
            </li>
          ))}
        </ol>
      </div>

      {/* (b) Votos suspeitos — só leitura, nunca apaga */}
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-6">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-2">
          Votos suspeitos — semana atual ({suspicious.length} padrões · {totalVotes} votos auditados)
        </h3>
        <p className="text-xs text-slate-500 mb-3">
          Sinalizados: mesmo ip_hash com ≥5 votos na semana, ou rajada de ≥3 votos em 60 segundos. Isto é apenas
          deteção — nenhum voto é apagado automaticamente; a decisão é humana, caso a caso.
        </p>
        {suspicious.length === 0 && <p className="text-sm text-slate-600">Sem padrões suspeitos nesta semana.</p>}
        <div className="space-y-2">
          {suspicious.map((s) => (
            <div key={s.ipHash} className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-sm">
              <p className="font-mono text-xs text-[#0F172A] break-all">ip_hash: {s.ipHash}</p>
              <p className="text-[#4B5563]">
                {s.votes} votos · {s.distinctUsers} utilizador(es) distinto(s) · maior rajada: {s.maxBurst} em 60 s
                {s.burstWindow ? ` (${fmtDateTime(s.burstWindow.from)} – ${fmtDateTime(s.burstWindow.to)})` : ""} ·{" "}
                {fmtDateTime(s.firstVote)} → {fmtDateTime(s.lastVote)}
              </p>
              <p className="text-xs text-amber-800">
                {s.flaggedVolume ? "⚠️ volume anómalo " : ""}
                {s.flaggedBurst ? "⚠️ rajada" : ""}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* (c) Histórico por semana */}
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-6">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-3">Histórico de rankings por semana</h3>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <select
            value={selectedWeek}
            onChange={(e) => {
              setSelectedWeek(e.target.value);
              void loadHistory(e.target.value);
              void load(e.target.value);
            }}
            className={inputCls + " max-w-xs"}
            aria-label="Semana"
          >
            {weeks.map((w) => (
              <option key={w.id} value={w.week_start}>
                {fmtWeekRange(w.week_start, w.week_end)} — {w.status === "open" ? "aberta" : "fechada"}
              </option>
            ))}
            {weeks.length === 0 && <option value="">Sem semanas registadas</option>}
          </select>
          <span className="text-sm text-slate-600">
            {weekRange} · {weekStatus === "open" ? "aberta" : weekStatus === "closed" ? "fechada" : weekStatus}
          </span>
          {weekStatus === "open" && selectedWeek && (
            <button
              onClick={() =>
                act(
                  () =>
                    fetch("/api/admin/ranking", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "close-week", weekStart: selectedWeek }),
                    }),
                  "Semana fechada (sem reabertura)."
                )
              }
              disabled={busy}
              className={btnGhost}
            >
              Fechar semana
            </button>
          )}
        </div>
        {top10.length === 0 && <p className="text-sm text-slate-600">Sem votos nesta semana.</p>}
        <ol className="space-y-2">
          {top10.map((r, i) => (
            <li key={`${r.projectId ?? "biz"}-${r.businessId ?? ""}-${i}`} className="flex items-center gap-3 py-1.5 border-b border-slate-100 last:border-0 text-sm">
              <span className="w-8 font-bold text-[#0F172A]">{i + 1}.º</span>
              <span className="flex-grow text-[#0F172A]">{r.title}</span>
              <span className="text-[#4B5563]">{r.votes} voto{r.votes !== 1 ? "s" : ""}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* (f) Relatório de vencedores */}
      <div className="bg-white rounded-xl border border-[#E5E7EB] p-6">
        <h3 className="font-display text-lg font-bold text-[#0F172A] mb-3">
          Relatório de vencedores — Top 3 {weekRange && `(${weekRange})`}
        </h3>
        {top10.length === 0 && <p className="text-sm text-slate-600">Sem vencedores nesta semana.</p>}
        <ol className="space-y-2 mb-4">
          {top10.slice(0, 3).map((r, i) => (
            <li key={`w-${i}`} className="flex items-center gap-3 text-sm">
              <span className="text-lg">{i === 0 ? "🥇" : i === 1 ? "🥈" : "🥉"}</span>
              <span className="flex-grow font-bold text-[#0F172A]">{r.title}</span>
              <span className="text-[#4B5563]">{r.votes} votos</span>
            </li>
          ))}
        </ol>
        <button onClick={exportWinnersJson} disabled={busy || top10.length === 0} className={btnGold}>
          Exportar JSON (Top 3)
        </button>
      </div>
    </div>
  );
}
