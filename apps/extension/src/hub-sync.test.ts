import { describe, expect, it } from "vitest"
import { vincularUm, type HubFetch, type Integracao, type Pendente } from "./hub-sync"

const integ: Integracao = { id: 10746, companyId: "c1", nome: "Mercado Livre" }
const p: Pendente = { id: 7, conta: "atual", itemId: "MLB8134959778", sku: "4000" }
const semEspera = { esperar: async () => {}, intervaloImportMs: 0, tentativasImport: 3 }

function fakeHub(estado: { anuncio: Record<string, unknown> | null; aparecerDepoisDe?: number }) {
  const chamadas: { path: string; method: string; body?: unknown }[] = []
  let buscas = 0
  const hub: HubFetch = async (path, init) => {
    const method = init?.method ?? "GET"
    chamadas.push({ path, method, body: init?.body })
    if (path.startsWith("/list-listings/related-products")) {
      return { produtos: [{ id: 111, codigo: "40001", nro_variacoes: 0 }, { id: 222, codigo: "4000", nro_variacoes: 0 }] }
    }
    if (path.startsWith("/list-listings?")) {
      buscas++
      const visivel = estado.anuncio && buscas > (estado.aparecerDepoisDe ?? 0)
      return { results: visivel ? [estado.anuncio] : [] }
    }
    if (path === "/list-listings/create-import-intention") return { data: [{ id: "x", integration_id: 10746 }] }
    if (path.endsWith("/relate-product")) return { ok: true }
    throw new Error(`inesperado: ${method} ${path}`)
  }
  return { hub, chamadas }
}

describe("vínculo automático no Hub", () => {
  it("importa pelo MLB quando o anúncio não está no Hub e relaciona com o SKU exato", async () => {
    const { hub, chamadas } = fakeHub({
      anuncio: { id: "h1", external_id: "MLB8134959778", product_id: null, integration: { integration_id: 10746 } },
      aparecerDepoisDe: 2,
    })
    const r = await vincularUm(p, integ, { hub, ...semEspera })
    expect(r).toEqual({ id: 7, status: "vinculado" })
    const imp = chamadas.find((c) => c.path === "/list-listings/create-import-intention")
    expect(imp?.body).toEqual({ integration_ids: [10746], company_id: "c1", external_id: "MLB8134959778" })
    const rel = chamadas.find((c) => c.path === "/list-listings/h1/relate-product")
    expect(rel?.body).toEqual({ hub_integration_id: 10746, id_produto: 222, vinculos_filhos: [] })
  })

  it("não reimporta nem relaciona de novo o que já está vinculado ao produto certo", async () => {
    const { hub, chamadas } = fakeHub({ anuncio: { id: "h1", external_id: "MLB8134959778", product_id: 222 } })
    expect(await vincularUm(p, integ, { hub, ...semEspera })).toEqual({ id: 7, status: "vinculado" })
    expect(chamadas.some((c) => c.method === "POST")).toBe(false)
  })

  it("acusa vínculo com outro produto em vez de trocar", async () => {
    const { hub, chamadas } = fakeHub({ anuncio: { id: "h1", external_id: "MLB8134959778", product_id: 999 } })
    const r = await vincularUm(p, integ, { hub, ...semEspera })
    expect(r.status).toBe("erro")
    expect(chamadas.some((c) => c.method === "POST")).toBe(false)
  })

  it("não vincula por aproximação quando o SKU não existe", async () => {
    const { hub } = fakeHub({ anuncio: null })
    const r = await vincularUm({ ...p, sku: "400" }, integ, { hub, ...semEspera })
    expect(r).toMatchObject({ status: "erro" })
  })

  it("dá erro se o import não aparecer no Hub", async () => {
    const { hub } = fakeHub({ anuncio: null })
    const r = await vincularUm(p, integ, { hub, ...semEspera })
    expect(r).toMatchObject({ status: "erro", motivo: expect.stringContaining("não apareceu") })
  })
})
