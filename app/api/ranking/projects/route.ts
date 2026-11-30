/**
 * POST /api/ranking/projects — submeter um projeto ao ranking.
 * GET  /api/ranking/projects — as MINHAS submissões (autenticado).
 *
 * Ranking & Discovery — Frente B. O projeto nasce 'pending' (moderação
 * humana antes de publicar); o contacto vai para a tabela isolada
 * ranking_project_contacts (PII — nunca exposta). Honeypot 'website':
 * se preenchido, finge sucesso sem gravar (padrão quotes).
 * A página pública de submissão é da Frente C — esta rota é só a API.
 */

import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/admin-auth";
import { isMissingTableError } from "@/lib/gestor-auth";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { createClient as createServerSupabase } from "@/lib/supabase-server";

export const runtime = "nodejs";

const SUBMIT_LIMIT_PER_USER = 5;
const SUBMIT_LIMIT_PER_IP = 20;
const SUBMIT_WINDOW_MS = 60 * 60_000; // por hora

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function isValidHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

interface Submission {
  title: string;
  description: string;
  url: string | null;
  image_url: string | null;
  category: string | null;
  city: string | null;
  country: string | null;
  business_id: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string | null;
}

function validateSubmission(body: Record<string, unknown>): { ok: true; value: Submission } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const title = str(body.title);
  const description = str(body.description);
  const url = str(body.url);
  const imageUrl = str(body.image_url);
  const category = str(body.category);
  const city = str(body.city);
  const country = str(body.country);
  const businessId = str(body.business_id);
  const contactName = str(body.contactName);
  const contactEmail = str(body.contactEmail);
  const contactPhone = str(body.contactPhone);

  if (title.length < 3 || title.length > 120) errors.push("O título deve ter entre 3 e 120 caracteres.");
  if (description.length < 20 || description.length > 2000) errors.push("A descrição deve ter entre 20 e 2000 caracteres.");
  if (url && !isValidHttpUrl(url)) errors.push("A ligação do projeto tem de ser um URL http(s) válido.");
  if (imageUrl && !isValidHttpUrl(imageUrl)) errors.push("A ligação da imagem tem de ser um URL http(s) válido.");
  if (category.length > 80) errors.push("A categoria é demasiado longa.");
  if (city.length > 80) errors.push("A cidade é demasiado longa.");
  if (country.length > 80) errors.push("O país é demasiado longo.");
  if (contactName.length < 2 || contactName.length > 120) errors.push("Indica o teu nome (2–120 caracteres).");
  if (!EMAIL_RE.test(contactEmail)) errors.push("Indica um email válido.");
  if (contactPhone && contactPhone.length > 30) errors.push("O telefone é demasiado longo.");
  if (body.termsAccepted !== true) errors.push("Tens de aceitar os termos para submeter o projeto.");

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title,
      description,
      url: url || null,
      image_url: imageUrl || null,
      category: category || null,
      city: city || null,
      country: country || null,
      business_id: businessId || null,
      contactName,
      contactEmail,
      contactPhone: contactPhone || null,
    },
  };
}

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Entra com a tua conta para submeter um projeto." }, { status: 401 });
  }

  const ip = getClientIp(request);
  const rlUser = rateLimit(`ranking-submit:user:${user.id}`, SUBMIT_LIMIT_PER_USER, SUBMIT_WINDOW_MS);
  if (!rlUser.allowed) {
    return NextResponse.json(
      { error: "Muitas submissões seguidas. Tenta novamente dentro de uma hora." },
      { status: 429 }
    );
  }
  const rlIp = rateLimit(`ranking-submit:ip:${ip}`, SUBMIT_LIMIT_PER_IP, SUBMIT_WINDOW_MS);
  if (!rlIp.allowed) {
    return NextResponse.json(
      { error: "Muitas submissões seguidas. Tenta novamente dentro de uma hora." },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  // Honeypot: campo invisível que só bots preenchem. Fingimos sucesso
  // e não gravamos nada.
  if (typeof body.website === "string" && body.website.trim() !== "") {
    return NextResponse.json({ ok: true, status: "pending" }, { status: 201 });
  }

  const validation = validateSubmission(body);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.errors[0] || "Dados inválidos.", errors: validation.errors },
      { status: 422 }
    );
  }
  const v = validation.value;

  const svc = getServiceClient();
  if (!svc) {
    return NextResponse.json({ error: "Serviço indisponível de momento." }, { status: 503 });
  }

  // Montra reutilizada: tem de existir, pertencer ao utilizador e ainda
  // não ter projeto aprovado/pending (evitar duplicados).
  if (v.business_id) {
    const { data: biz, error: bizError } = await svc
      .from("businesses")
      .select("id, user_id")
      .eq("id", v.business_id)
      .maybeSingle();
    if (bizError) {
      if (isMissingTableError(bizError)) {
        return NextResponse.json({ error: "O ranking ainda não está ativo.", ready: false }, { status: 503 });
      }
      return NextResponse.json({ error: "Não foi possível verificar a montra." }, { status: 500 });
    }
    if (!biz) {
      return NextResponse.json({ error: "Montra não encontrada." }, { status: 404 });
    }
    if (biz.user_id !== user.id) {
      return NextResponse.json(
        { error: "Só podes associar uma montra que te pertence." },
        { status: 403 }
      );
    }
    const { data: existing } = await svc
      .from("ranking_projects")
      .select("id")
      .eq("business_id", v.business_id)
      .in("status", ["pending", "approved"])
      .limit(1);
    if (existing && existing.length > 0) {
      return NextResponse.json(
        { error: "Esta montra já tem um projeto submetido ou aprovado." },
        { status: 409 }
      );
    }
  }

  const { data: created, error: insertError } = await svc
    .from("ranking_projects")
    .insert({
      business_id: v.business_id,
      title: v.title,
      description: v.description,
      url: v.url,
      image_url: v.image_url,
      category: v.category,
      city: v.city,
      country: v.country ?? "Portugal",
      submitted_by: user.id,
      status: "pending",
      origin: "submission",
    })
    .select("id")
    .single();

  if (insertError || !created) {
    if (isMissingTableError(insertError)) {
      return NextResponse.json({ error: "O ranking ainda não está ativo.", ready: false }, { status: 503 });
    }
    console.error("[RANKING] Insert do projeto falhou:", insertError?.message);
    return NextResponse.json({ error: "Não foi possível registar o projeto." }, { status: 500 });
  }

  const { error: contactError } = await svc.from("ranking_project_contacts").insert({
    project_id: created.id,
    contact_name: v.contactName,
    contact_email: v.contactEmail,
    contact_phone: v.contactPhone,
  });

  if (contactError) {
    // Sem contacto o projeto não serve — desfaz a criação.
    await svc.from("ranking_projects").delete().eq("id", created.id);
    console.error("[RANKING] Insert do contacto falhou:", contactError.message);
    return NextResponse.json({ error: "Não foi possível registar o projeto." }, { status: 500 });
  }

  return NextResponse.json({ id: created.id, status: "pending" }, { status: 201 });
}

export async function GET() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Entra com a tua conta para ver as tuas submissões." }, { status: 401 });
  }

  const svc = getServiceClient();
  if (!svc) {
    return NextResponse.json({ ready: false, error: "O ranking ainda não está ativo." }, { status: 503 });
  }

  try {
    const { data, error } = await svc
      .from("ranking_projects")
      .select("id, business_id, title, description, url, image_url, category, city, country, status, rejection_reason, origin, created_at, approved_at")
      .eq("submitted_by", user.id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    // Sem contactos: a tabela ranking_project_contacts nunca é lida aqui.
    return NextResponse.json({ ready: true, projects: data ?? [] });
  } catch (err) {
    if (isMissingTableError(err)) {
      return NextResponse.json({ ready: false, error: "O ranking ainda não está ativo." }, { status: 503 });
    }
    console.error("[RANKING] Minhas submissões falharam:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Não foi possível carregar as tuas submissões." }, { status: 500 });
  }
}
