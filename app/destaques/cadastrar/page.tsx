/**
 * app/destaques/cadastrar/page.tsx — Frente C: submissão de projeto ao
 * Ranking Semanal.
 *
 * Utilizador autenticado (sem sessão → /login). Formulário: nome,
 * descrição, imagem (URL — o upload fica pendente, NÃO implementado),
 * categoria (lista `categories`), site/URL, cidade/país, contacto do
 * responsável (nome, email, telefone opcional), checkbox de termos +
 * consentimento de publicação dos dados DO PROJETO (nunca do contacto),
 * honeypot invisível «website» e opção «já é uma montra VitrinePro»
 * (escolher uma das MINHAS montras por business_id — reutiliza o
 * cadastro, sem duplicados).
 *
 * Submissão: POST /api/ranking/projects (rota pública da Frente B).
 * A validação no servidor é da responsabilidade dessa API; aqui faz-se
 * a validação no cliente.
 * Após submeter: «Em moderação — publicamos após aprovação humana».
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/app/context/SupabaseAuthContext";
import { supabase } from "@/app/lib/supabase";

interface Category {
  id: string;
  name: string;
}
interface MyBusiness {
  id: string;
  name: string;
  slug: string | null;
  description: string | null;
  logo_url: string | null;
}

const inputCls =
  "w-full px-3 py-2.5 bg-white/5 border border-white/10 rounded-lg text-sm text-white placeholder:text-slate-500 focus:border-[#C8A96B] outline-none";
const labelCls = "block text-xs font-semibold text-slate-300 mb-1.5";

export default function CadastrarProjetoPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [myBusinesses, setMyBusinesses] = useState<MyBusiness[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    title: "",
    description: "",
    imageUrl: "",
    category: "",
    url: "",
    city: "",
    country: "Portugal",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    businessId: "",
    terms: false,
    consent: false,
    website: "", // honeypot — tem de ficar vazio
  });

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data: cats } = await supabase
        .from("categories")
        .select("id, name")
        .eq("is_active", true)
        .order("name");
      if (cats) setCategories(cats as Category[]);
      const { data: biz } = await supabase
        .from("businesses")
        .select("id, name, slug, description, logo_url")
        .eq("user_id", user.id)
        .order("name");
      if (biz) setMyBusinesses(biz as MyBusiness[]);
    })();
  }, [user]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function onPickBusiness(businessId: string) {
    set("businessId", businessId);
    const b = myBusinesses.find((x) => x.id === businessId);
    if (!b) return;
    // Reutiliza o cadastro: pré-preenche a partir da montra (editável).
    setForm((f) => ({
      ...f,
      title: f.title || b.name,
      description: f.description || b.description || "",
      imageUrl: f.imageUrl || b.logo_url || "",
      url: f.url || (b.slug ? `${window.location.origin}/vitrine/${b.slug}` : ""),
    }));
  }

  function validate(): string | null {
    if (form.title.trim().length < 3) return "O nome do projeto é obrigatório (mín. 3 caracteres).";
    if (form.description.trim().length < 20) return "A descrição é obrigatória (mín. 20 caracteres).";
    if (form.imageUrl.trim() && !/^https?:\/\/.+\..+/.test(form.imageUrl.trim()))
      return "A imagem tem de ser um URL válido (https://…).";
    if (!form.category) return "Escolhe uma categoria.";
    if (form.url.trim() && !/^https?:\/\/.+\..+/.test(form.url.trim()))
      return "O site tem de ser um URL válido (https://…).";
    if (!form.city.trim()) return "A cidade é obrigatória.";
    if (!form.country.trim()) return "O país é obrigatório.";
    if (form.contactName.trim().length < 2) return "O nome do responsável é obrigatório.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail.trim()))
      return "O email do responsável é obrigatório e tem de ser válido.";
    if (form.contactPhone.trim() && form.contactPhone.trim().length < 6)
      return "O telefone, se indicado, tem de ter pelo menos 6 caracteres.";
    if (!form.terms) return "Tens de aceitar os termos de utilização.";
    if (!form.consent) return "Tens de consentir a publicação dos dados do projeto.";
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const err = validate();
    if (err) {
      setError(err);
      return;
    }
    // Honeypot preenchido = bot: finge sucesso sem enviar nada.
    if (form.website.trim()) {
      setSubmitted(true);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/ranking/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title.trim(),
          description: form.description.trim(),
          image_url: form.imageUrl.trim() || null,
          category: form.category,
          url: form.url.trim() || null,
          city: form.city.trim(),
          country: form.country.trim(),
          contactName: form.contactName.trim(),
          contactEmail: form.contactEmail.trim(),
          contactPhone: form.contactPhone.trim() || null,
          business_id: form.businessId || null,
          termsAccepted: form.terms,
          website: form.website, // honeypot (servidor rejeita se preenchido)
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        throw new Error(
          "A submissão ainda não está ativa — aplica primeiro a migration 20261130000031_ranking_discovery.sql. Tenta mais tarde."
        );
      }
      if (!res.ok) throw new Error(data.error || "Não foi possível enviar a submissão.");
      setSubmitted(true);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : "Não foi possível enviar a submissão.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050816] text-slate-100 flex items-center justify-center">
        <p className="text-sm text-slate-400">A carregar…</p>
      </div>
    );
  }
  if (!user) return null;

  return (
    <div className="min-h-screen bg-[#050816] text-slate-100 flex flex-col font-sans">
      {/* Header (mesmo padrão do /explorar e /pedir-orcamento) */}
      <header className="border-b border-white/5 bg-[#0F172A]/70 backdrop-blur sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link href="/destaques" className="text-xs text-slate-400 hover:text-white transition-all border border-white/5 hover:border-slate-600 px-3 py-1.5 rounded-lg">
            ← Ranking Semanal
          </Link>
          <Link href="/" className="flex items-center hover:opacity-90 transition-opacity">
            <img src="/brand/logo-horizontal-transparent.png" alt="VitrinePro" className="h-10 w-auto object-contain" />
          </Link>
          <Link href="/explorar" className="text-xs text-[#C8A96B] hover:text-[#D4BB82] transition-all border border-[#C8A96B]/15 hover:border-[#C8A96B]/30 px-3 py-1.5 rounded-lg">
            Explorar
          </Link>
        </div>
      </header>

      <main className="flex-grow max-w-3xl w-full mx-auto px-4 py-8">
        <div className="text-center py-4 space-y-2">
          <span className="text-[10px] font-bold text-[#C8A96B] uppercase tracking-widest bg-[#C8A96B]/5 px-3 py-1.5 rounded-full border border-[#C8A96B]/15">
            🏆 Ranking Semanal
          </span>
          <h1 className="text-3xl md:text-5xl font-bold font-display text-[#F5F0E8] leading-tight">
            Cadastrar <span className="text-[#C8A96B]">Projeto</span>
          </h1>
          <p className="text-[#A9B1C3] text-sm md:text-base font-light max-w-xl mx-auto">
            Propõe o teu projeto digital para o ranking semanal. Todas as submissões passam por moderação humana —
            nada é publicado automaticamente.
          </p>
        </div>

        {submitted ? (
          <div className="bg-[#0F172A] border border-[#C8A96B]/30 rounded-2xl p-8 text-center space-y-3 mt-8">
            <p className="text-4xl">✅</p>
            <h2 className="font-display text-2xl font-bold text-[#F5F0E8]">Em moderação</h2>
            <p className="text-sm text-[#A9B1C3]">
              Obrigado! Recebemos o teu projeto. Publicamos após aprovação humana — vais ser avisado quando estiver
              no ranking.
            </p>
            <Link href="/destaques" className="inline-block px-5 py-2.5 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-sm font-bold rounded-lg">
              Ver o ranking
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="bg-[#0F172A] border border-gray-800 rounded-2xl p-6 space-y-5 mt-8">
            {error && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">{error}</p>}

            {/* Montra existente */}
            <div>
              <label htmlFor="business" className={labelCls}>
                Este projeto já é uma montra VitrinePro? (opcional)
              </label>
              <select
                id="business"
                value={form.businessId}
                onChange={(e) => onPickBusiness(e.target.value)}
                className={inputCls}
              >
                <option value="">Não — é um projeto novo</option>
                {myBusinesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {form.businessId && (
                <p className="text-xs text-slate-400 mt-1.5">
                  Vamos reutilizar os dados da tua montra — sem criar um projeto duplicado.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="title" className={labelCls}>Nome do projeto *</label>
              <input id="title" value={form.title} onChange={(e) => set("title", e.target.value)} className={inputCls} placeholder="Ex.: Exemplo Digital — Loja de Artesanato" maxLength={120} />
            </div>

            <div>
              <label htmlFor="description" className={labelCls}>Descrição *</label>
              <textarea id="description" value={form.description} onChange={(e) => set("description", e.target.value)} className={inputCls} rows={4} placeholder="O que faz o projeto, para quem é, o que o distingue…" maxLength={1000} />
            </div>

            <div>
              <label htmlFor="imageUrl" className={labelCls}>Imagem (URL) — opcional</label>
              <input id="imageUrl" value={form.imageUrl} onChange={(e) => set("imageUrl", e.target.value)} className={inputCls} placeholder="https://…" inputMode="url" />
              <p className="text-xs text-slate-500 mt-1.5">
                Cola o URL de uma imagem do projeto. O carregamento de ficheiros (upload) fica pendente — ainda não
                está implementado.
              </p>
              {form.imageUrl.trim() && /^https?:\/\//.test(form.imageUrl.trim()) && (
                <img src={form.imageUrl.trim()} alt="Pré-visualização" className="mt-3 max-h-48 rounded-lg border border-white/10 object-cover" />
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="category" className={labelCls}>Categoria *</label>
                <select id="category" value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
                  <option value="">Escolhe…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="url" className={labelCls}>Site / URL — opcional</label>
                <input id="url" value={form.url} onChange={(e) => set("url", e.target.value)} className={inputCls} placeholder="https://…" inputMode="url" />
              </div>
              <div>
                <label htmlFor="city" className={labelCls}>Cidade *</label>
                <input id="city" value={form.city} onChange={(e) => set("city", e.target.value)} className={inputCls} placeholder="Ex.: Lisboa" maxLength={80} />
              </div>
              <div>
                <label htmlFor="country" className={labelCls}>País *</label>
                <input id="country" value={form.country} onChange={(e) => set("country", e.target.value)} className={inputCls} placeholder="Ex.: Portugal" maxLength={80} />
              </div>
            </div>

            <fieldset className="border border-white/10 rounded-lg p-4 space-y-4">
              <legend className="text-xs font-semibold text-slate-300 px-2">Contacto do responsável (só para moderação — nunca é publicado)</legend>
              <div>
                <label htmlFor="contactName" className={labelCls}>Nome *</label>
                <input id="contactName" value={form.contactName} onChange={(e) => set("contactName", e.target.value)} className={inputCls} maxLength={120} autoComplete="name" />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="contactEmail" className={labelCls}>Email *</label>
                  <input id="contactEmail" type="email" value={form.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} className={inputCls} autoComplete="email" />
                </div>
                <div>
                  <label htmlFor="contactPhone" className={labelCls}>Telefone — opcional</label>
                  <input id="contactPhone" type="tel" value={form.contactPhone} onChange={(e) => set("contactPhone", e.target.value)} className={inputCls} autoComplete="tel" />
                </div>
              </div>
            </fieldset>

            {/* Honeypot invisível: humanos nunca o veem nem preenchem. */}
            <div aria-hidden="true" className="absolute -left-[9999px] top-0 h-px w-px overflow-hidden opacity-0">
              <label htmlFor="website">Website</label>
              <input id="website" name="website" value={form.website} onChange={(e) => set("website", e.target.value)} tabIndex={-1} autoComplete="off" />
            </div>

            <div className="space-y-3 text-sm">
              <label className="flex items-start gap-2 text-slate-300 cursor-pointer">
                <input type="checkbox" checked={form.terms} onChange={(e) => set("terms", e.target.checked)} className="mt-0.5 accent-[#C8A96B]" />
                <span>Li e aceito os <Link href="/termos-de-servico" className="text-[#C8A96B] underline">termos de utilização</Link> da VitrinePro. *</span>
              </label>
              <label className="flex items-start gap-2 text-slate-300 cursor-pointer">
                <input type="checkbox" checked={form.consent} onChange={(e) => set("consent", e.target.checked)} className="mt-0.5 accent-[#C8A96B]" />
                <span>
                  Consinto a publicação dos dados do projeto (nome, descrição, imagem, categoria, cidade, país e
                  site) no ranking público. Os dados de contacto do responsável NÃO são publicados. *
                </span>
              </label>
            </div>

            <button type="submit" disabled={busy} className="w-full px-5 py-3 bg-[#C8A96B] hover:bg-[#D4BB82] text-[#0F172A] text-sm font-bold rounded-lg disabled:opacity-50">
              {busy ? "A enviar…" : "Enviar para moderação"}
            </button>
          </form>
        )}
      </main>

      <footer className="bg-[#050816] border-t border-white/5 py-12 mt-20 text-center text-slate-400 text-xs">
        <p>© 2026 VitrinePro · Portugal · Todos os direitos reservados</p>
      </footer>
    </div>
  );
}
