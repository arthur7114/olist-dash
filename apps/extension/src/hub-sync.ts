// Vínculo automático no Olist Hub: para cada anúncio publicado pelo dash, importa pelo MLB e
// relaciona com o produto de SKU exato. Roda na página do Hub, com a sessão de quem está logado.
// Formato das chamadas lido no próprio Hub em 12/12/2026 (hub-bff.olist.com/bff/hub/v1).

export const HUB_BFF = "https://hub-bff.olist.com/bff/hub/v1"

const STATUS_TODOS = "published,paused,waiting_confirmation,ready,channel_moderation,publish_error,deactivated,forbidden"

export type Pendente = { id: number; conta: string; itemId: string; sku: string }
export type Resultado = { id: number; status: "vinculado" | "erro"; motivo?: string }

type Json = Record<string, unknown>
export type HubFetch = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>

export type Integracao = { id: number; companyId: string | number; nome: string }

export type Dependencias = {
  hub: HubFetch
  esperar?: (ms: number) => Promise<void>
  tentativasImport?: number
  intervaloImportMs?: number
}

export function lista(v: unknown, ...chaves: string[]): Json[] {
  if (Array.isArray(v)) return v as Json[]
  if (v && typeof v === "object") {
    const o = v as Json
    for (const k of chaves) if (Array.isArray(o[k])) return o[k] as Json[]
    if (o.data && typeof o.data === "object") return lista(o.data, ...chaves)
  }
  return []
}

export async function lerIntegracoes(hub: HubFetch): Promise<Integracao[]> {
  const r = await hub("/list-integrations")
  return lista(r, "results", "integrations")
    .map((i) => ({ id: Number(i.id), companyId: i.company_id as string | number, nome: String(i.name ?? i.platform_slug ?? "") }))
    .filter((i) => Number.isInteger(i.id) && i.id > 0)
}

const norm = (s: unknown) => String(s ?? "").trim().toUpperCase()

export async function acharAnuncio(hub: HubFetch, mlb: string): Promise<Json | null> {
  const q = new URLSearchParams({ limit: "5", offset: "0", search: mlb, search_field: "external_id", status: STATUS_TODOS })
  const achados = lista(await hub(`/list-listings?${q}`), "results")
  return achados.find((a) => norm(a.external_id) === norm(mlb)) ?? (achados.length === 1 ? achados[0] : null)
}

export async function acharProduto(hub: HubFetch, integracaoId: number, sku: string): Promise<Json | null> {
  const q = new URLSearchParams({ integration_id: String(integracaoId), pesquisa: sku, pagina: "1" })
  const produtos = lista(await hub(`/list-listings/related-products?${q}`), "produtos", "results", "items")
  return produtos.find((p) => norm(p.codigo) === norm(sku)) ?? null
}

const integracaoDoAnuncio = (a: Json, padrao: number) =>
  Number((a.integration as Json | undefined)?.integration_id ?? a.integration_id ?? padrao)

export async function vincularUm(p: Pendente, integ: Integracao, deps: Dependencias): Promise<Resultado> {
  const { hub } = deps
  const esperar = deps.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  try {
    const produto = await acharProduto(hub, integ.id, p.sku)
    if (!produto) return { id: p.id, status: "erro", motivo: `SKU ${p.sku} não encontrado na Olist desta conta` }
    if (Number(produto.nro_variacoes ?? 0) > 0) return { id: p.id, status: "erro", motivo: `SKU ${p.sku} tem variações; vincular à mão` }

    let anuncio = await acharAnuncio(hub, p.itemId)
    if (!anuncio) {
      await hub("/list-listings/create-import-intention", {
        method: "POST",
        body: { integration_ids: [integ.id], company_id: integ.companyId, external_id: norm(p.itemId) },
      })
      const tentativas = deps.tentativasImport ?? 12
      for (let i = 0; i < tentativas && !anuncio; i++) {
        await esperar(deps.intervaloImportMs ?? 5_000)
        anuncio = await acharAnuncio(hub, p.itemId)
      }
      if (!anuncio) return { id: p.id, status: "erro", motivo: `import do ${p.itemId} não apareceu no Hub` }
    }

    const atual = anuncio.product_id
    if (atual != null && atual !== "") {
      if (String(atual) === String(produto.id)) return { id: p.id, status: "vinculado" }
      return { id: p.id, status: "erro", motivo: `${p.itemId} já está vinculado a outro produto no Hub` }
    }

    await hub(`/list-listings/${encodeURIComponent(String(anuncio.id))}/relate-product`, {
      method: "POST",
      body: { hub_integration_id: integracaoDoAnuncio(anuncio, integ.id), id_produto: produto.id, vinculos_filhos: [] },
    })
    return { id: p.id, status: "vinculado" }
  } catch (e) {
    return { id: p.id, status: "erro", motivo: e instanceof Error ? e.message : String(e) }
  }
}
