/**
 * /ranking — endereço antigo/curto do ranking.
 * Redireciona para a página pública /destaques (Frente B).
 */
import { redirect } from "next/navigation";

export default function RankingRedirectPage() {
  redirect("/destaques");
}
