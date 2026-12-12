// Fila do vínculo no Olist Hub. O Hub não tem API pública: quem importa e relaciona é a
// extensão, no navegador de quem está logado na Olist. O dash só diz o que falta e guarda o resultado.

import { and, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm"
import { getDb } from "@/lib/db/client"
import { anuncioRascunhos } from "@/lib/db/schema"
import type { MlConta } from "@/lib/ml-user-token"

// Integração do Mercado Livre dentro do Hub de cada Olist. A da conta atual foi lida no Hub
// em 12/12/2026; a de SP entra por variável quando a Olist SP for integrada ao Hub.
export function integracoesHub(env: Record<string, string | undefined> = process.env): Map<number, MlConta> {
  const mapa = new Map<number, MlConta>()
  const atual = Number(env.HUB_INTEGRACAO_ATUAL ?? 10746)
  if (atual) mapa.set(atual, "atual")
  const sp = Number(env.HUB_INTEGRACAO_SP ?? 0)
  if (sp) mapa.set(sp, "sp")
  return mapa
}

// Erro volta para a fila depois desse tempo (o import do Hub às vezes demora a aparecer).
export const REPETIR_ERRO_MS = 30 * 60 * 1000
export const MAX_POR_RODADA = 20

export type PendenteHub = { id: number; conta: MlConta; itemId: string; sku: string }

export async function pendentesHub(contas: MlConta[], agora = new Date()): Promise<PendenteHub[]> {
  if (!contas.length) return []
  const limite = new Date(agora.getTime() - REPETIR_ERRO_MS)
  const linhas = await getDb()
    .select({ id: anuncioRascunhos.id, conta: anuncioRascunhos.conta, itemId: anuncioRascunhos.itemId, sku: anuncioRascunhos.sku })
    .from(anuncioRascunhos)
    .where(
      and(
        eq(anuncioRascunhos.status, "publicado"),
        isNotNull(anuncioRascunhos.itemId),
        inArray(anuncioRascunhos.conta, contas),
        or(isNull(anuncioRascunhos.hubStatus), and(eq(anuncioRascunhos.hubStatus, "erro"), lt(anuncioRascunhos.hubEm, limite))),
      ),
    )
    .orderBy(anuncioRascunhos.id)
    .limit(MAX_POR_RODADA)
  return linhas.map((l) => ({ id: l.id, conta: l.conta as MlConta, itemId: l.itemId!, sku: l.sku }))
}

export type ResultadoHub = { id: number; status: "vinculado" | "erro"; motivo?: string | null }

export async function registrarHub(r: ResultadoHub, agora = new Date()): Promise<boolean> {
  const feito = await getDb()
    .update(anuncioRascunhos)
    .set({ hubStatus: r.status, hubMotivo: r.status === "erro" ? (r.motivo ?? "erro sem detalhe").slice(0, 500) : null, hubEm: agora })
    .where(and(eq(anuncioRascunhos.id, r.id), eq(anuncioRascunhos.status, "publicado")))
    .returning({ id: anuncioRascunhos.id })
  return feito.length > 0
}

// Texto curto para o conector: o que o operador vê na coluna "Olist" do lote.
export function rotuloHub(l: { status: string; itemId: string | null; hubStatus: string | null; hubMotivo: string | null }): string {
  if (l.status !== "publicado" || !l.itemId) return "—"
  if (l.hubStatus === "vinculado") return "vinculado"
  if (l.hubStatus === "erro") return `erro: ${l.hubMotivo ?? "sem detalhe"}`
  return "na fila"
}
