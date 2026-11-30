"use client";

/**
 * /destaques — Ranking & Discovery (Frente B).
 *
 * Duas classificações independentes, nunca misturadas: "Negócios locais"
 * e "Projetos digitais". Dados SEMPRE via GET /api/ranking (o browser
 * nunca lê o Supabase direto para contagens). Voto só com sessão:
 * 1 voto por projeto/negócio por semana (garantido na BD).
 *
 * Partilha: WhatsApp, Facebook e copiar ligação. Instagram NÃO incluído:
 * não existe endpoint web de partilha do Instagram sem SDK/app — um
 * botão fingido seria desonesto.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "../context/SupabaseAuthContext";
import {
  getCurrentWeek,
  getSecondsToWeekEnd,
  formatWeekRangePt,
} from "@/lib/ranking-week";
import { pickWinner } from "@/lib/ranking";

interface RankedBusiness {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  city: string;
  country: string;
  logo_url: string | null;
  cover_url: string | null;
  votes: number;
}

interface RankedProject {
  id: string;
  business_id: string | null;
  business_slug: string | null;
  title: string;
  description: string;
  url: string | null;
  image_url: string | null;
  category: string;
  city: string;
  country: string;
  votes: number;
}

interface WeekInfo {
  weekStart: string;
  weekEnd: string;
  status: string;
  secondsToEnd: number;
}

interface RankingResponse {
  ready?: boolean;
  week: WeekInfo;
  businesses: RankedBusiness[];
  projects: RankedProject[];
  totals: { businesses: number; projects: number; votes: number };
  myVotes?: { projects: string[]; businesses: string[] };
}

interface WinnerWeek {
  weekStart: string;
  weekEnd: string;
  business: RankedBusiness | null;
  project: RankedProject | null;
}

type Tab = "businesses" | "projects";

const PAGE_STEP = 10;
const MAX_ITEMS = 50;

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${d}d ${h}h ${m}m ${sec}s`;
}

/** Segunda-feira há `weeksBack` semanas (a partir da semana corrente). */
function mondayWeeksAgo(weekStart: string, weeksBack: number): { weekStart: string; weekEnd: string } {
  const [y, mo, d] = weekStart.split("-").map(Number);
  const startMs = Date.UTC(y, mo - 1, d) - weeksBack * 7 * 24 * 60 * 60 * 1000;
  const endMs = startMs + 6 * 24 * 60 * 60 * 1000;
  const fmt = (ms: number) => {
    const dt = new Date(ms);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  };
  return { weekStart: fmt(startMs), weekEnd: fmt(endMs) };
}

function normalizeForSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function DestaquesPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("businesses");
  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [notReady, setNotReady] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [myVotedProjects, setMyVotedProjects] = useState<Set<string>>(new Set());
  const [myVotedBusinesses, setMyVotedBusinesses] = useState<Set<string>>(new Set());
  const [votingId, setVotingId] = useState<string | null>(null);
  const [voteNotice, setVoteNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [winners, setWinners] = useState<WinnerWeek[]>([]);
  const [winnersLoading, setWinnersLoading] = useState(true);

  // Filtros independentes por separador (nunca misturar).
  const [bizQ, setBizQ] = useState("");
  const [bizCategory, setBizCategory] = useState("");
  const [bizCity, setBizCity] = useState("");
  const [bizVisible, setBizVisible] = useState(PAGE_STEP);
  const [projQ, setProjQ] = useState("");
  const [projCategory, setProjCategory] = useState("");
  const [projCity, setProjCity] = useState("");
  const [projVisible, setProjVisible] = useState(PAGE_STEP);

  const loadRanking = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    setNotReady(false);
    try {
      const res = await fetch("/api/ranking?limit=50");
      if (res.status === 503) {
        setNotReady(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as RankingResponse;
      setData(json);
      setMyVotedProjects(new Set(json.myVotes?.projects ?? []));
      setMyVotedBusinesses(new Set(json.myVotes?.businesses ?? []));
      // Contagem regressiva real até domingo 23:59:59 (Europe/Lisbon).
      setSecondsLeft(getSecondsToWeekEnd());
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      await loadRanking();
    })();
  }, [loadRanking]);

  // Vencedores anteriores: as 4 semanas anteriores, via ?week=.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const current = getCurrentWeek();
        const weeks = [1, 2, 3, 4].map((k) => mondayWeeksAgo(current.weekStart, k));
        const results = await Promise.all(
          weeks.map(async (w) => {
            try {
              const res = await fetch(`/api/ranking?week=${w.weekStart}&limit=1`);
              if (!res.ok) return { ...w, business: null, project: null };
              const json = (await res.json()) as RankingResponse;
              // Só há vencedor com votos > 0 — sem votos, o primeiro da
              // lista (0 votos) NÃO é vencedor (pickWinner → null).
              return {
                ...w,
                business: pickWinner(json.businesses),
                project: pickWinner(json.projects),
              };
            } catch {
              return { ...w, business: null, project: null };
            }
          })
        );
        if (!cancelled) setWinners(results);
      } finally {
        if (!cancelled) setWinnersLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Tique-taque da contagem regressiva (1 s).
  useEffect(() => {
    const t = setInterval(() => {
      setSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const businesses = useMemo(() => data?.businesses ?? [], [data]);
  const projects = useMemo(() => data?.projects ?? [], [data]);
  const week = data?.week ?? null;

  const bizCategories = useMemo(
    () => [...new Set(businesses.map((b) => b.category).filter(Boolean))].sort(),
    [businesses]
  );
  const bizCities = useMemo(
    () => [...new Set(businesses.map((b) => b.city).filter(Boolean))].sort(),
    [businesses]
  );
  const projCategories = useMemo(
    () => [...new Set(projects.map((p) => p.category).filter(Boolean))].sort(),
    [projects]
  );
  const projCities = useMemo(
    () => [...new Set(projects.map((p) => p.city).filter(Boolean))].sort(),
    [projects]
  );

  const filteredBusinesses = useMemo(() => {
    const q = normalizeForSearch(bizQ.trim());
    return businesses.filter((b) => {
      if (bizCategory && b.category !== bizCategory) return false;
      if (bizCity && b.city !== bizCity) return false;
      if (q && !normalizeForSearch(`${b.name} ${b.description} ${b.category}`).includes(q)) return false;
      return true;
    });
  }, [businesses, bizQ, bizCategory, bizCity]);

  const filteredProjects = useMemo(() => {
    const q = normalizeForSearch(projQ.trim());
    return projects.filter((p) => {
      if (projCategory && p.category !== projCategory) return false;
      if (projCity && p.city !== projCity) return false;
      if (q && !normalizeForSearch(`${p.title} ${p.description} ${p.category}`).includes(q)) return false;
      return true;
    });
  }, [projects, projQ, projCategory, projCity]);

  const activeList = tab === "businesses" ? filteredBusinesses : filteredProjects;
  const visibleCount = tab === "businesses" ? bizVisible : projVisible;
  const visibleItems = activeList.slice(0, Math.min(visibleCount, MAX_ITEMS));
  const podium = activeList.slice(0, 3);
  const rest = visibleItems.slice(3);
  const weekLabel = week ? formatWeekRangePt(week.weekStart, week.weekEnd) : "";

  async function vote(targetType: "project" | "business", targetId: string) {
    if (!user) {
      setVoteNotice("Entra com a tua conta para votar.");
      return;
    }
    setVotingId(targetId);
    setVoteNotice(null);
    try {
      const res = await fetch("/api/ranking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetType, targetId }),
      });
      if (res.status === 401) {
        setVoteNotice("Entra com a tua conta para votar.");
        return;
      }
      if (res.status === 409) {
        // Já votaste (o servidor é a fonte da verdade).
        if (targetType === "project") setMyVotedProjects((s) => new Set(s).add(targetId));
        else setMyVotedBusinesses((s) => new Set(s).add(targetId));
        setVoteNotice("Já votaste neste elemento esta semana.");
        return;
      }
      if (res.status === 422) {
        setVoteNotice("A votação desta semana já fechou.");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { count?: number };
      const count = typeof json.count === "number" ? json.count : null;
      setData((prev) => {
        if (!prev) return prev;
        function bump<T extends { id: string; votes: number }>(list: T[]): T[] {
          return list.map((item) =>
            item.id === targetId ? { ...item, votes: count ?? item.votes + 1 } : item
          );
        }
        return {
          ...prev,
          businesses: targetType === "business" ? bump(prev.businesses) : prev.businesses,
          projects: targetType === "project" ? bump(prev.projects) : prev.projects,
        };
      });
      if (targetType === "project") setMyVotedProjects((s) => new Set(s).add(targetId));
      else setMyVotedBusinesses((s) => new Set(s).add(targetId));
      setVoteNotice("Voto registado. Obrigado!");
    } catch {
      setVoteNotice("Não foi possível registar o voto. Tenta novamente.");
    } finally {
      setVotingId(null);
    }
  }

  async function copyLink(url: string, id: string) {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Fallback antigo: seleciona via prompt.
      window.prompt("Copia a ligação:", url);
      return;
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
  }

  function shareUrl(kind: "business" | "project", id: string, slug?: string | null): string {
    if (typeof window === "undefined") return "";
    if (kind === "business") return `${window.location.origin}/vitrine/${slug}`;
    return `${window.location.origin}/destaques/projeto/${id}`;
  }

  function hasVoted(kind: "business" | "project", id: string): boolean {
    return kind === "business" ? myVotedBusinesses.has(id) : myVotedProjects.has(id);
  }

  const medal = ["🥇", "🥈", "🥉"];

  return (
    <div className="min-h-screen bg-[#0F172A] text-white flex flex-col font-sans">
      <header className="border-b border-gray-800 bg-[#0F172A]/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center shrink-0">
            <img src="/brand/logo-horizontal-transparent.png" alt="VitrinePro" className="h-10 w-auto object-contain" />
          </Link>
          <nav className="flex items-center gap-4 sm:gap-6 text-sm overflow-x-auto whitespace-nowrap">
            <Link href="/explorar" className="text-gray-200 hover:text-white">Explorar</Link>
            <Link href="/radar" className="text-gray-200 hover:text-white">Radar Local</Link>
            <Link href="/destaques" className="text-[#C8A96B] font-bold">Destaques</Link>
            <Link href="/comunidades" className="text-gray-200 hover:text-white">Comunidades</Link>
          </nav>
        </div>
      </header>

      <main className="flex-grow max-w-7xl w-full mx-auto px-4 py-10 space-y-10">
        {/* Hero premium */}
        <section className="text-center space-y-4">
          <span className="inline-block px-3 py-1 bg-[#C8A96B] text-[#0F172A] text-xs font-bold rounded-full">
            🏆 DESTAQUES DA SEMANA
          </span>
          <h1 className="font-display text-4xl sm:text-5xl font-bold leading-tight">
            Descubra os negócios e projetos que estão a conquistar a comunidade
          </h1>
          <p className="text-gray-300 max-w-2xl mx-auto">
            Todas as semanas, a comunidade vota nos seus negócios locais e
            projetos digitais favoritos. Um voto por pessoa, por elemento, por
            semana — o pódio é decidido por quem usa a VitrinePro.
          </p>
          {week && (
            <p className="text-sm text-gray-300">
              Semana de {weekLabel} ·{" "}
              {week.status === "open" ? (
                <span className="text-[#C8A96B] font-bold">Termina em {formatCountdown(secondsLeft)}</span>
              ) : (
                <span className="font-bold">Votação fechada</span>
              )}
            </p>
          )}
        </section>

        {loading && <p className="text-center text-gray-300 py-10">A carregar destaques…</p>}
        {notReady && (
          <p className="text-center text-gray-300 py-10">
            O ranking ainda está a ser ativado. Volta em breve!
          </p>
        )}
        {loadError && (
          <div className="text-center py-10 space-y-3">
            <p className="text-gray-200 font-semibold">Não foi possível carregar o ranking.</p>
            <p className="text-sm text-gray-400">Verifica a tua ligação e tenta novamente.</p>
            <button
              onClick={() => void loadRanking()}
              className="px-5 py-2.5 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-sm font-bold rounded-lg"
            >
              Tentar novamente
            </button>
          </div>
        )}

        {!loading && !notReady && !loadError && data && (
          <>
            {/* Separadores independentes */}
            <div className="flex gap-2 justify-center" role="tablist" aria-label="Rankings">
              <button
                role="tab"
                aria-selected={tab === "businesses"}
                onClick={() => setTab("businesses")}
                className={`px-5 py-2.5 rounded-full text-sm font-bold border transition-colors ${
                  tab === "businesses"
                    ? "bg-[#C8A96B] text-[#0F172A] border-[#C8A96B]"
                    : "bg-white/5 text-gray-200 border-white/10 hover:border-[#C8A96B]/60"
                }`}
              >
                🏪 Negócios locais ({data.totals.businesses})
              </button>
              <button
                role="tab"
                aria-selected={tab === "projects"}
                onClick={() => setTab("projects")}
                className={`px-5 py-2.5 rounded-full text-sm font-bold border transition-colors ${
                  tab === "projects"
                    ? "bg-[#C8A96B] text-[#0F172A] border-[#C8A96B]"
                    : "bg-white/5 text-gray-200 border-white/10 hover:border-[#C8A96B]/60"
                }`}
              >
                💻 Projetos digitais ({data.totals.projects})
              </button>
            </div>

            {voteNotice && (
              <p className="text-center text-sm text-[#C8A96B]" role="status">
                {voteNotice}{" "}
                {!user && (
                  <Link href="/login" className="underline font-bold">
                    Entrar
                  </Link>
                )}
              </p>
            )}

            {/* Filtros do separador ativo */}
            <section className="bg-[#0B1120] border border-gray-800 rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Pesquisa
                  </label>
                  <input
                    type="text"
                    placeholder="Nome ou categoria…"
                    value={tab === "businesses" ? bizQ : projQ}
                    onChange={(e) =>
                      tab === "businesses" ? setBizQ(e.target.value) : setProjQ(e.target.value)
                    }
                    className="w-full px-4 py-3 bg-[#0F172A] border border-gray-800 focus:border-[#C8A96B]/60 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    {tab === "businesses" ? "Categoria" : "Tipo de projeto"}
                  </label>
                  <select
                    value={tab === "businesses" ? bizCategory : projCategory}
                    onChange={(e) =>
                      tab === "businesses"
                        ? setBizCategory(e.target.value)
                        : setProjCategory(e.target.value)
                    }
                    className="w-full px-4 py-3 bg-[#0F172A] border border-gray-800 focus:border-[#C8A96B]/60 rounded-xl text-sm text-white focus:outline-none cursor-pointer"
                  >
                    <option value="">Todas</option>
                    {(tab === "businesses" ? bizCategories : projCategories).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Cidade / distrito
                  </label>
                  <select
                    value={tab === "businesses" ? bizCity : projCity}
                    onChange={(e) =>
                      tab === "businesses" ? setBizCity(e.target.value) : setProjCity(e.target.value)
                    }
                    className="w-full px-4 py-3 bg-[#0F172A] border border-gray-800 focus:border-[#C8A96B]/60 rounded-xl text-sm text-white focus:outline-none cursor-pointer"
                  >
                    <option value="">Todas</option>
                    {(tab === "businesses" ? bizCities : projCities).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            {activeList.length === 0 ? (
              <p className="text-center text-gray-300 py-10">
                {tab === "businesses"
                  ? "Ainda não há negócios locais neste ranking."
                  : "Ainda não há projetos digitais neste ranking."}
              </p>
            ) : (
              <>
                {/* Pódio Top 3 */}
                <section aria-label="Pódio">
                  <div className="grid sm:grid-cols-3 gap-4 items-end">
                    {podium.map((item, i) => {
                      const isBiz = tab === "businesses";
                      const b = item as RankedBusiness;
                      const p = item as RankedProject;
                      const title = isBiz ? b.name : p.title;
                      const image = isBiz ? (b.cover_url || b.logo_url) : p.image_url;
                      const href = isBiz ? `/vitrine/${b.slug}` : `/destaques/projeto/${p.id}`;
                      return (
                        <article
                          key={item.id}
                          className={`bg-[#0B1120] border rounded-2xl p-5 space-y-3 flex flex-col ${
                            i === 0 ? "border-[#C8A96B] sm:-translate-y-2" : "border-gray-800"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-3xl" aria-label={`${i + 1}º lugar`}>
                              {medal[i]}
                            </span>
                            <span className="text-xs font-bold text-[#C8A96B]">
                              {i + 1}º lugar · {item.votes} {item.votes === 1 ? "voto" : "votos"}
                            </span>
                          </div>
                          {image && (
                            <img src={image} alt="" className="w-full h-32 object-cover rounded-xl" />
                          )}
                          <h2 className="font-display text-lg font-bold leading-tight">
                            <Link href={href} className="hover:text-[#C8A96B]">
                              {title}
                            </Link>
                          </h2>
                          <p className="text-xs text-gray-400">
                            {item.category || "Sem categoria"}
                            {item.city ? ` · ${item.city}` : ""}
                          </p>
                          <div className="flex gap-2 pt-1">
                            <Link
                              href={href}
                              className="flex-grow text-center px-4 py-2.5 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-sm font-bold rounded-lg"
                            >
                              Ver
                            </Link>
                            <button
                              onClick={() => void vote(isBiz ? "business" : "project", item.id)}
                              disabled={votingId === item.id || hasVoted(isBiz ? "business" : "project", item.id) || week?.status !== "open"}
                              className="px-4 py-2.5 border border-[#C8A96B]/60 text-[#C8A96B] text-sm font-bold rounded-lg disabled:opacity-50"
                            >
                              {hasVoted(isBiz ? "business" : "project", item.id)
                                ? "✓ Já votaste"
                                : votingId === item.id
                                  ? "A votar…"
                                  : "Votar"}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>

                {/* Restante Top 10 → Top 50 */}
                {rest.length > 0 && (
                  <section className="space-y-4">
                    <h2 className="font-display font-semibold text-lg text-white px-1">
                      {visibleCount >= MAX_ITEMS || visibleCount >= activeList.length
                        ? "Top 50"
                        : "Top 10"}{" "}
                      <span className="text-sm text-gray-400 font-sans">
                        · a mostrar {visibleItems.length} de {activeList.length}
                      </span>
                    </h2>
                    <ol className="space-y-3">
                      {rest.map((item, idx) => {
                        const isBiz = tab === "businesses";
                        const b = item as RankedBusiness;
                        const p = item as RankedProject;
                        const title = isBiz ? b.name : p.title;
                        const href = isBiz ? `/vitrine/${b.slug}` : `/destaques/projeto/${p.id}`;
                        const url = shareUrl(isBiz ? "business" : "project", item.id, isBiz ? b.slug : null);
                        const rank = idx + 4;
                        return (
                          <li
                            key={item.id}
                            className="bg-[#0B1120] border border-gray-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-4"
                          >
                            <span className="font-display text-2xl font-bold text-[#C8A96B] w-10 shrink-0">
                              {rank}º
                            </span>
                            <div className="flex-grow min-w-0">
                              <Link href={href} className="font-bold hover:text-[#C8A96B] leading-tight block truncate">
                                {title}
                              </Link>
                              <p className="text-xs text-gray-400 truncate">
                                {item.category || "Sem categoria"}
                                {item.city ? ` · ${item.city}` : ""}
                              </p>
                              {item.description && (
                                <p className="text-sm text-gray-300 line-clamp-2 mt-1">{item.description}</p>
                              )}
                            </div>
                            <span className="text-sm font-bold text-white shrink-0">
                              {item.votes} {item.votes === 1 ? "voto" : "votos"}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                onClick={() => void vote(isBiz ? "business" : "project", item.id)}
                                disabled={votingId === item.id || hasVoted(isBiz ? "business" : "project", item.id) || week?.status !== "open"}
                                className="px-3 py-2 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-xs font-bold rounded-lg disabled:opacity-50"
                              >
                                {hasVoted(isBiz ? "business" : "project", item.id)
                                  ? "✓ Já votaste"
                                  : votingId === item.id
                                    ? "A votar…"
                                    : "Votar"}
                              </button>
                              <a
                                href={`https://wa.me/?text=${encodeURIComponent(`${title} — ${url}`)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Partilhar ${title} no WhatsApp`}
                                className="px-3 py-2 border border-gray-700 rounded-lg text-xs hover:border-[#C8A96B]/60"
                              >
                                WhatsApp
                              </a>
                              <a
                                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Partilhar ${title} no Facebook`}
                                className="px-3 py-2 border border-gray-700 rounded-lg text-xs hover:border-[#C8A96B]/60"
                              >
                                Facebook
                              </a>
                              <button
                                onClick={() => void copyLink(url, item.id)}
                                className="px-3 py-2 border border-gray-700 rounded-lg text-xs hover:border-[#C8A96B]/60"
                              >
                                {copiedId === item.id ? "✓ Copiado" : "Copiar ligação"}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                    {activeList.length > visibleItems.length && (
                      <div className="text-center pt-2">
                        <button
                          onClick={() =>
                            tab === "businesses"
                              ? setBizVisible((v) => Math.min(v + PAGE_STEP, MAX_ITEMS))
                              : setProjVisible((v) => Math.min(v + PAGE_STEP, MAX_ITEMS))
                          }
                          className="px-6 py-3 border border-[#C8A96B]/60 text-[#C8A96B] text-sm font-bold rounded-lg hover:bg-[#C8A96B]/10"
                        >
                          Ver mais
                        </button>
                      </div>
                    )}
                  </section>
                )}
              </>
            )}

            {/* Regras de classificação */}
            <section className="bg-[#0B1120] border border-gray-800 rounded-2xl p-6 space-y-2">
              <h2 className="font-display text-xl font-bold">Como funciona o ranking</h2>
              <ul className="text-sm text-gray-300 space-y-1 list-disc list-inside">
                <li>A semana de votação vai de segunda a domingo, 23:59 (hora de Lisboa).</li>
                <li>Um voto por pessoa, por projeto ou negócio, por semana — votos duplicados são rejeitados.</li>
                <li>Só contam votos de contas autenticadas; o vencedor é quem tiver mais votos válidos no domingo às 23:59.</li>
                <li>Os projetos entram no ranking depois de aprovados pela equipa; os negócios têm de estar publicados e visíveis no Explorar.</li>
                <li>Em caso de empate, vence o elemento aprovado há mais tempo.</li>
              </ul>
            </section>

            {/* Vencedores anteriores */}
            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold">Vencedores anteriores</h2>
              {winnersLoading ? (
                <p className="text-sm text-gray-400">A carregar histórico…</p>
              ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {winners.map((w) => (
                    <article key={w.weekStart} className="bg-[#0B1120] border border-gray-800 rounded-2xl p-5 space-y-2">
                      <p className="text-xs font-bold text-[#C8A96B]">
                        {formatWeekRangePt(w.weekStart, w.weekEnd)}
                      </p>
                      {w.business ? (
                        <p className="text-sm">
                          🏪{" "}
                          <Link href={`/vitrine/${w.business.slug}`} className="font-bold hover:text-[#C8A96B]">
                            {w.business.name}
                          </Link>{" "}
                          <span className="text-gray-400">({w.business.votes} votos)</span>
                        </p>
                      ) : (
                        <p className="text-sm text-gray-400">🏪 Sem vencedor registado</p>
                      )}
                      {w.project ? (
                        <p className="text-sm">
                          💻{" "}
                          <Link href={`/destaques/projeto/${w.project.id}`} className="font-bold hover:text-[#C8A96B]">
                            {w.project.title}
                          </Link>{" "}
                          <span className="text-gray-400">({w.project.votes} votos)</span>
                        </p>
                      ) : (
                        <p className="text-sm text-gray-400">💻 Sem vencedor registado</p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      <footer className="border-t border-gray-800 py-8 text-center text-gray-400 text-xs">
        Destaques · VitrinePro
      </footer>
    </div>
  );
}
