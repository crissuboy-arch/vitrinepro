/**
 * /destaques/projeto/[id] — detalhe público de um projeto aprovado.
 *
 * Server Component: generateMetadata (Open Graph) + JSON-LD + 404 se o
 * projeto estiver pending/rejected ou não existir. Voto via server action
 * (usa a MESMA lógica da rota POST /api/ranking — castRankingVote),
 * sem JavaScript no cliente. Partilha por ligações (WhatsApp/Facebook)
 * + URL legível para copiar.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getServiceClient } from "@/lib/admin-auth";
import { createClient as createServerSupabase } from "@/lib/supabase-server";
import { getCurrentWeek } from "@/lib/ranking-week";
import { castRankingVote } from "@/app/api/ranking/route";

export const revalidate = 300;

interface ProjectRow {
  id: string;
  business_id: string | null;
  title: string;
  description: string;
  url: string | null;
  image_url: string | null;
  category: string | null;
  city: string | null;
  country: string | null;
  status: string;
  created_at: string;
  approved_at: string | null;
}

async function getProject(id: string): Promise<ProjectRow | null> {
  const svc = getServiceClient();
  if (!svc) return null;
  const { data } = await svc
    .from("ranking_projects")
    .select("id, business_id, title, description, url, image_url, category, city, country, status, created_at, approved_at")
    .eq("id", id)
    .maybeSingle();
  return (data as ProjectRow | null) ?? null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const project = await getProject(id);
  if (!project || project.status !== "approved") {
    return {
      title: "Projeto não encontrado | VitrinePro",
      robots: { index: false, follow: false },
    };
  }
  const title = `${project.title} | Destaques VitrinePro`;
  const description = (project.description || "").slice(0, 160) || "Projeto em destaque na VitrinePro.";
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      ...(project.image_url ? { images: [{ url: project.image_url }] } : {}),
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(project.image_url ? { images: [project.image_url] } : {}),
    },
  };
}

export default async function ProjetoDetalhePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ votado?: string; erro?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const project = await getProject(id);
  if (!project || project.status !== "approved") notFound();

  // Slug da montra ligada (se houver).
  let businessSlug: string | null = null;
  if (project.business_id) {
    const svc = getServiceClient();
    const { data } = await svc
      ?.from("businesses")
      .select("slug")
      .eq("id", project.business_id)
      .maybeSingle() ?? { data: null };
    businessSlug = (data as { slug?: string } | null)?.slug ?? null;
  }

  // Estado do meu voto esta semana (servidor — sem fiar no frontend).
  let alreadyVoted = false;
  let authed = false;
  {
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    authed = !!user;
    if (user) {
      const svc = getServiceClient();
      const { weekStart } = getCurrentWeek();
      const { data: week } = await svc
        ?.from("ranking_weeks")
        .select("id")
        .eq("week_start", weekStart)
        .maybeSingle() ?? { data: null };
      if (week) {
        const { data: vote } = await svc
          ?.from("ranking_votes")
          .select("id")
          .eq("week_id", (week as { id: string }).id)
          .eq("project_id", id)
          .eq("user_id", user.id)
          .maybeSingle() ?? { data: null };
        alreadyVoted = !!vote;
      }
    }
  }

  // Contagem de votos desta semana (servidor).
  let votes = 0;
  {
    const svc = getServiceClient();
    const { weekStart } = getCurrentWeek();
    const { data: week } = await svc
      ?.from("ranking_weeks")
      .select("id")
      .eq("week_start", weekStart)
      .maybeSingle() ?? { data: null };
    if (week) {
      const { count } = await svc
        ?.from("ranking_votes")
        .select("id", { count: "exact", head: true })
        .eq("week_id", (week as { id: string }).id)
        .eq("project_id", id) ?? { count: 0 };
      votes = count ?? 0;
    }
  }

  async function voteAction() {
    "use server";
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/login");
    const h = await headers();
    const forwarded = h.get("x-forwarded-for");
    const ip = forwarded?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
    const result = await castRankingVote({
      userId: user.id,
      ip,
      userAgent: h.get("user-agent"),
      targetType: "project",
      targetId: id,
    });
    revalidatePath(`/destaques/projeto/${id}`);
    redirect(
      `/destaques/projeto/${id}?${result.ok || result.status === 409 ? "votado=1" : "erro=1"}`
    );
  }

  const pageUrl = `https://vitrinepro.digital/destaques/projeto/${id}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    name: project.title,
    description: project.description,
    ...(project.url ? { url: project.url } : {}),
    ...(project.image_url ? { image: project.image_url } : {}),
  };

  return (
    <div className="min-h-screen bg-[#0F172A] text-white flex flex-col font-sans">
      <header className="border-b border-gray-800 bg-[#0F172A]/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center shrink-0">
            <img src="/brand/logo-horizontal-transparent.png" alt="VitrinePro" className="h-10 w-auto object-contain" />
          </Link>
          <nav className="flex items-center gap-4 sm:gap-6 text-sm overflow-x-auto whitespace-nowrap">
            <Link href="/destaques" className="text-[#C8A96B] font-bold">Destaques</Link>
            <Link href="/explorar" className="text-gray-200 hover:text-white">Explorar</Link>
            <Link href="/comunidades" className="text-gray-200 hover:text-white">Comunidades</Link>
          </nav>
        </div>
      </header>

      <main className="flex-grow max-w-3xl w-full mx-auto px-4 py-10 space-y-8">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <p>
          <Link href="/destaques" className="text-sm text-gray-300 hover:text-white">
            ← Voltar aos Destaques
          </Link>
        </p>

        {query.votado === "1" && (
          <p className="bg-[#C8A96B]/15 border border-[#C8A96B]/40 text-[#C8A96B] text-sm font-bold rounded-xl px-4 py-3" role="status">
            Voto registado. Obrigado!
          </p>
        )}
        {query.erro === "1" && (
          <p className="bg-red-500/10 border border-red-500/40 text-red-300 text-sm font-bold rounded-xl px-4 py-3" role="alert">
            Não foi possível registar o voto. Tenta novamente.
          </p>
        )}

        <article className="bg-[#0B1120] border border-gray-800 rounded-2xl p-6 sm:p-8 space-y-5">
          {project.image_url && (
            <img src={project.image_url} alt={project.title} className="w-full h-64 object-cover rounded-xl" />
          )}
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 bg-[#C8A96B] text-[#0F172A] text-xs font-bold rounded-full">
              💻 PROJETO DIGITAL
            </span>
            <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight">{project.title}</h1>
            <p className="text-sm text-gray-400">
              {project.category || "Sem categoria"}
              {project.city ? ` · ${project.city}` : ""}
              {project.country ? ` · ${project.country}` : ""}
            </p>
          </div>
          <p className="text-gray-200 leading-relaxed whitespace-pre-line">{project.description}</p>
          <p className="text-sm font-bold text-white">
            {votes} {votes === 1 ? "voto" : "votos"} esta semana
          </p>

          <div className="flex flex-wrap gap-2 pt-1">
            <form action={voteAction}>
              <button
                type="submit"
                disabled={alreadyVoted}
                className="px-5 py-2.5 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-sm font-bold rounded-lg disabled:opacity-50"
              >
                {alreadyVoted ? "✓ Já votaste" : "Votar neste projeto"}
              </button>
            </form>
            {!authed && (
              <Link
                href="/login"
                className="px-5 py-2.5 border border-gray-700 rounded-lg text-sm hover:border-[#C8A96B]/60"
              >
                Entra para votar
              </Link>
            )}
            {project.url && (
              <a
                href={project.url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-5 py-2.5 border border-gray-700 rounded-lg text-sm hover:border-[#C8A96B]/60"
              >
                Visitar o projeto ↗
              </a>
            )}
            {businessSlug && (
              <Link
                href={`/vitrine/${businessSlug}`}
                className="px-5 py-2.5 border border-gray-700 rounded-lg text-sm hover:border-[#C8A96B]/60"
              >
                Ver a montra ↗
              </Link>
            )}
          </div>

          <div className="border-t border-gray-800 pt-5 space-y-3">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Partilhar</p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`${project.title} — ${pageUrl}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 border border-gray-700 rounded-lg text-sm hover:border-[#C8A96B]/60"
              >
                WhatsApp
              </a>
              <a
                href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(pageUrl)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 border border-gray-700 rounded-lg text-sm hover:border-[#C8A96B]/60"
              >
                Facebook
              </a>
            </div>
            <label className="block text-xs text-gray-400" htmlFor="detail-share-url">
              Ligação para copiar:
            </label>
            <input
              id="detail-share-url"
              type="text"
              readOnly
              value={pageUrl}
              onFocus={(e) => e.target.select()}
              className="w-full px-4 py-2.5 bg-[#0F172A] border border-gray-800 rounded-lg text-sm text-gray-200 focus:outline-none focus:border-[#C8A96B]/60"
            />
          </div>
        </article>
      </main>

      <footer className="border-t border-gray-800 py-8 text-center text-gray-400 text-xs">
        Destaques · VitrinePro
      </footer>
    </div>
  );
}
