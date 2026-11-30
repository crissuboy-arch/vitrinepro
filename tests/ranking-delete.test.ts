/**
 * tests/ranking-delete.test.ts — Ranking & Discovery (correções 30/11)
 *
 * Apagar projeto no admin: análise estática do código (mesmo padrão de
 * tests/admin-security.test.ts — as rotas não são importadas em testes
 * node puros). Valida: DELETE só com requireAdmin, apaga projeto +
 * contactos + votos + auditoria, e o painel tem o botão com confirmação.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

const ROUTE = "app/api/admin/ranking/route.ts";
const PANEL = "components/admin/RankingPanel.tsx";

function deleteSection(src: string): string {
  const i = src.indexOf("export async function DELETE");
  assert.ok(i >= 0, "DELETE existe na rota admin");
  return src.slice(i);
}

describe("DELETE /api/admin/ranking — só admin, apaga tudo do projeto", () => {
  it("existe o handler DELETE", () => {
    assert.ok(read(ROUTE).includes("export async function DELETE"));
  });

  it("requireAdmin é a primeira verificação do DELETE", () => {
    const del = deleteSection(read(ROUTE));
    const authAt = del.indexOf("requireAdmin()");
    const svcAt = del.indexOf("getServiceClient()");
    assert.ok(authAt >= 0, "requireAdmin chamado");
    assert.ok(svcAt >= 0, "service client usado");
    assert.ok(authAt < svcAt, "admin verificado ANTES de tocar na base");
    assert.ok(del.includes("if (!auth.ok) return auth.response;"), "não-admin é recusado");
  });

  it("apaga auditoria (sem FK), votos, contactos e o projeto", () => {
    const del = deleteSection(read(ROUTE));
    for (const table of [
      "ranking_vote_audit",
      "ranking_votes",
      "ranking_project_contacts",
      "ranking_projects",
    ]) {
      assert.ok(del.includes(`from("${table}")`), `apaga de ${table}`);
    }
    assert.ok(del.includes('.eq("project_id", projectId)'), "apagados limitados ao projectId");
    assert.ok(del.includes('.eq("id", projectId)'), "projeto apagado pelo id");
  });

  it("não apaga negócios nem utilizadores", () => {
    const del = deleteSection(read(ROUTE));
    assert.ok(!del.includes('from("businesses")'), "nunca toca em businesses");
    assert.ok(!del.includes('from("profiles")'), "nunca toca em profiles");
    assert.ok(!del.includes('from("auth.users")'), "nunca toca em utilizadores");
  });

  it("404 quando o projeto não existe; regista a ação no audit log", () => {
    const del = deleteSection(read(ROUTE));
    assert.ok(del.includes("Projeto não encontrado."), "404 com mensagem");
    assert.ok(del.includes('adminLog("ranking:delete-project"'), "adminLog regista o apagar");
  });

  it("GET tem secção projects (todos os estados) para o painel", () => {
    const src = read(ROUTE);
    assert.ok(src.includes('section === "projects"'), "secção projects existe");
    assert.ok(src.includes('.select("id, title, status, category, city, created_at")'), "lista com estado");
  });
});

describe("RankingPanel — botão Apagar com confirmação", () => {
  it("lista os projetos e tem botão Apagar por projeto", () => {
    const src = read(PANEL);
    assert.ok(src.includes("section=projects"), "carrega a secção projects");
    assert.ok(src.includes("Projetos do ranking"), "secção visível");
    assert.ok(src.includes("Apagar"), "botão Apagar existe");
  });

  it("pede confirmação (window.confirm) antes de apagar", () => {
    const src = read(PANEL);
    assert.ok(src.includes("window.confirm("), "confirmação antes do DELETE");
    assert.ok(src.includes('method: "DELETE"'), "chama DELETE");
    assert.ok(src.includes("projectId: p.id"), "apaga o projeto da linha");
  });

  it("avisa que a ação é irreversível e apaga contactos/votos/auditoria", () => {
    const src = read(PANEL);
    assert.ok(src.includes("não pode ser desfeita"), "aviso de irreversível");
    assert.ok(src.includes("contactos, os votos e a auditoria"), "âmbito do apagar explicado");
  });
});
