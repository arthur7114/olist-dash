// Orquestra Olist, rascunhos no banco e Mercado Livre para o conector de anúncios.

import { and, eq, inArray } from "drizzle-orm"
import { getDb } from "@/lib/db/client"
import { anuncioRascunhos } from "@/lib/db/schema"
import { mlCredentialStoreFor } from "@/lib/db/mlUserCredentials"
import { getMlUserAccessToken, type MlConta } from "@/lib/ml-user-token"
import { getOlistAccessToken } from "@/lib/olist-token"
import { fetchProductFull, fetchProductIdBySku, updateProductFull, type TinyProductFull } from "@/lib/olist-v3"
import { buildPutBody } from "@/lib/olist-catalog-fill"
import { MOLDES, type Formato, type Molde } from "./molde"
import { checarFicha, embalagemDoFormato, familiasDeVeiculo, lotesDeCompatibilidade, montarDescricao, montarItem, montarTitulo, type Ficha, type ItemMl } from "./montar"
import { adicionarCompatibilidades, buscarAnunciosDaLoja, contarVeiculos, criarItem, definirDescricao, lerCategoria, lerDescricao, lerItem, validarItem } from "./ml"
import { checarFichaModelo, montarItemModelo, montarModelo, normalizarMlb, nomeEhKit, ranquearCandidatos, termosDeBusca, type Candidato, type FichaModelo, type ModeloAnuncio } from "./modelo"

export const CONTAS: MlConta[] = ["atual", "sp"]
export const FORMATOS: Formato[] = ["unidade", "par"]
export const MAX_POR_PUBLICACAO = 60

export type ProdutoOlist = { id: number; sku: string; gtin: string | null; estoque: number; produto: TinyProductFull }

export function skuDoFormato(molde: Molde, formato: Formato, sku: string): string {
  return `${sku.trim()}${molde.formatos[formato].skuSufixo}`
}

export async function buscarNaOlist(conta: MlConta, sku: string): Promise<ProdutoOlist | null> {
  const token = await getOlistAccessToken(conta)
  const id = await fetchProductIdBySku(token, sku)
  if (!id) return null
  const p = await fetchProductFull(token, id)
  if (p.situacao && p.situacao !== "A") return null
  return { id, sku: p.sku ?? sku, gtin: p.gtin?.trim() || null, estoque: Number(p.estoque?.quantidade ?? 0), produto: p }
}

export function moldeDe(familia = "amortecedor-tampa"): Molde {
  const m = MOLDES[familia]
  if (!m) throw new Error(`Não há molde para a família "${familia}". Existe: ${Object.keys(MOLDES).join(", ")}.`)
  return m
}

export type Preparo = { sku: string; travas: string[]; perguntas: string[]; olist: Record<string, string> }

export async function prepararLote(fichas: Ficha[], familia?: string): Promise<Preparo[]> {
  const molde = moldeDe(familia)
  const out: Preparo[] = []
  for (const ficha of fichas) {
    const { travas, perguntas } = checarFicha(ficha)
    const olist: Record<string, string> = {}
    for (const conta of CONTAS) {
      for (const formato of FORMATOS) {
        const sku = skuDoFormato(molde, formato, ficha.sku)
        try {
          const p = await buscarNaOlist(conta, sku)
          olist[`${conta}/${formato}`] = p ? `${p.estoque} un` : "não cadastrado"
        } catch (e) {
          olist[`${conta}/${formato}`] = `erro: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`
        }
      }
    }
    out.push({ sku: ficha.sku, travas, perguntas, olist })
  }
  return out
}

type Linha = typeof anuncioRascunhos.$inferSelect

export async function gerarRascunhos(lote: string, fichas: Ficha[], familia?: string): Promise<Linha[]> {
  const molde = moldeDe(familia)
  const db = getDb()
  for (const ficha of fichas) {
    const { travas, perguntas } = checarFicha(ficha)
    for (const conta of CONTAS) {
      for (const formato of FORMATOS) {
        const sku = skuDoFormato(molde, formato, ficha.sku)
        let status = "rascunho"
        let motivo: string | null = null
        let item: ItemMl | null = null
        let descricao: string | null = null
        if (travas.length || perguntas.length) {
          status = "bloqueado"
          motivo = `Falta na ficha: ${[...travas, ...perguntas].join("; ")}`
        } else {
          const titulo = montarTitulo(molde, formato, ficha)
          const p = await buscarNaOlist(conta, sku).catch(() => null)
          if (!titulo) {
            status = "bloqueado"
            motivo = "O título não cabe em 60 caracteres com o OEM; ajuste o título à mão."
          } else if (!p) {
            status = "bloqueado"
            motivo = `SKU ${sku} não está cadastrado (ou está inativo) na Olist ${conta === "sp" ? "SP" : "atual"}.`
          } else {
            item = montarItem(molde, formato, ficha, { sku, gtin: p.gtin, estoque: p.estoque }, titulo)
            descricao = montarDescricao(molde, formato, ficha)
            if (p.estoque <= 0) motivo = "Estoque zero na Olist: o anúncio sai sem unidades."
          }
        }
        const values = { lote, familia: molde.familia, sku, formato, conta, status, ficha, item, descricao, motivo, itemId: null, atualizadoEm: new Date() }
        await db
          .insert(anuncioRascunhos)
          .values(values)
          .onConflictDoUpdate({ target: [anuncioRascunhos.lote, anuncioRascunhos.sku, anuncioRascunhos.formato, anuncioRascunhos.conta], set: values })
      }
    }
  }
  return listarLote(lote)
}

export async function listarLote(lote: string): Promise<Linha[]> {
  return getDb().select().from(anuncioRascunhos).where(eq(anuncioRascunhos.lote, lote)).orderBy(anuncioRascunhos.id)
}

export async function lerRascunho(id: number): Promise<Linha | null> {
  const [r] = await getDb().select().from(anuncioRascunhos).where(eq(anuncioRascunhos.id, id)).limit(1)
  return r ?? null
}

export async function ajustarRascunho(id: number, mudanca: { titulo?: string; preco?: number; descricao?: string }): Promise<Linha> {
  const r = await lerRascunho(id)
  if (!r) throw new Error(`Rascunho ${id} não existe.`)
  if (r.status === "publicado") throw new Error("Esse anúncio já foi publicado; mude direto no Mercado Livre.")
  if (!r.item) throw new Error(`Rascunho ${id} está bloqueado: ${r.motivo ?? "sem anúncio montado"}.`)
  const item = { ...(r.item as ItemMl) }
  if (mudanca.titulo !== undefined) {
    if (mudanca.titulo.length > 60) throw new Error("O título passa de 60 caracteres.")
    item.family_name = mudanca.titulo
  }
  if (mudanca.preco !== undefined) item.price = mudanca.preco
  const [novo] = await getDb()
    .update(anuncioRascunhos)
    .set({ item, descricao: mudanca.descricao ?? r.descricao, status: "rascunho", atualizadoEm: new Date() })
    .where(eq(anuncioRascunhos.id, id))
    .returning()
  return novo
}

async function tokenMl(conta: string): Promise<string> {
  const c = conta as MlConta
  return getMlUserAccessToken({ store: mlCredentialStoreFor(c), conta: c })
}

export type ResultadoPublicacao = { id: number; sku: string; formato: string; conta: string; resultado: string; itemId?: string }

// Sem confirmar: só valida no ML (não publica). Com confirmar: valida, publica, descrição,
// compatibilidades e medidas na Olist. Rascunho já publicado nunca é publicado de novo.
export async function publicar(ids: number[], confirmar: boolean): Promise<ResultadoPublicacao[]> {
  if (ids.length > MAX_POR_PUBLICACAO) throw new Error(`No máximo ${MAX_POR_PUBLICACAO} anúncios por vez.`)
  const db = getDb()
  const linhas = await db.select().from(anuncioRascunhos).where(inArray(anuncioRascunhos.id, ids)).orderBy(anuncioRascunhos.id)
  const out: ResultadoPublicacao[] = []
  for (const r of linhas) {
    const base = { id: r.id, sku: r.sku, formato: r.formato, conta: r.conta }
    if (r.status === "publicado") {
      out.push({ ...base, resultado: "já publicado", itemId: r.itemId ?? undefined })
      continue
    }
    if (!r.item || r.status === "bloqueado") {
      out.push({ ...base, resultado: `bloqueado: ${r.motivo ?? "sem anúncio montado"}` })
      continue
    }
    const set = (v: Partial<Linha>) => db.update(anuncioRascunhos).set({ ...v, atualizadoEm: new Date() }).where(eq(anuncioRascunhos.id, r.id))
    try {
      const token = await tokenMl(r.conta)
      const item = r.item as ItemMl
      const v = await validarItem(token, item)
      if (!v.ok) {
        await set({ status: "erro", motivo: v.erros.join("; ") })
        out.push({ ...base, resultado: `recusado na validação: ${v.erros.join("; ")}` })
        continue
      }
      if (!confirmar) {
        await set({ status: "validado", motivo: null })
        out.push({ ...base, resultado: "validado (não publicado)" })
        continue
      }
      const itemId = await criarItem(token, item)
      await set({ status: "publicado", itemId, motivo: null })
      const pendencias = await completarPublicacao(token, itemId, r)
      if (pendencias.length) await set({ motivo: pendencias.join("; ") })
      out.push({ ...base, itemId, resultado: pendencias.length ? `publicado, com pendência: ${pendencias.join("; ")}` : "publicado" })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await set({ status: "erro", motivo: msg })
      out.push({ ...base, resultado: `erro: ${msg}` })
    }
  }
  return out
}

// Depois do POST: descrição, compatibilidades e medidas na Olist. Falha aqui não desfaz o anúncio.
async function completarPublicacao(token: string, itemId: string, r: Linha): Promise<string[]> {
  const pend: string[] = []
  const porModelo = r.familia.startsWith(PREFIXO_MODELO)
  const ficha = r.ficha as Ficha | FichaModelo
  const posicao = porModelo ? null : moldeDe(r.familia).formatos[r.formato as Formato].posicao
  if (r.descricao) await definirDescricao(token, itemId, r.descricao).catch((e) => pend.push(`descrição: ${(e as Error).message}`))
  const aplicacoes = ficha.aplicacoes ?? []
  if (aplicacoes.length) {
    try {
      const familias = []
      for (const f of familiasDeVeiculo(aplicacoes)) familias.push({ ...f, veiculos: await contarVeiculos(token, f) })
      const lotes = lotesDeCompatibilidade(familias)
      if (!lotes.length) pend.push("compatibilidades: nenhum veículo encontrado no catálogo do ML para a aplicação")
      for (const l of lotes) await adicionarCompatibilidades(token, itemId, l, posicao)
    } catch (e) {
      pend.push(`compatibilidades: ${(e as Error).message}`)
    }
  }
  if (porModelo || r.formato === "unidade") {
    await gravarMedidasOlist(r.conta as MlConta, r.sku, ficha as Ficha).catch((e) => pend.push(`medidas na Olist: ${(e as Error).message}`))
  }
  return pend
}

// ---- Qualquer peça, a partir de um anúncio modelo ----

export const PREFIXO_MODELO = "modelo:"

// Lê o modelo com o token da conta atual; se o anúncio for da outra conta e a leitura falhar, tenta a SP.
export async function lerModelo(mlb: string): Promise<ModeloAnuncio> {
  const id = normalizarMlb(mlb)
  if (!/^MLB\d+$/.test(id)) throw new Error(`"${mlb}" não parece um código de anúncio (MLB seguido de números).`)
  let ultimoErro: unknown = null
  for (const conta of CONTAS) {
    try {
      const token = await tokenMl(conta)
      const item = await lerItem(token, id)
      const [descricao, categoria] = await Promise.all([lerDescricao(token, id), lerCategoria(token, item.category_id)])
      return montarModelo(item, descricao, categoria)
    } catch (e) {
      ultimoErro = e
    }
  }
  throw ultimoErro instanceof Error ? ultimoErro : new Error(`Não consegui ler o anúncio ${id}.`)
}

async function modelosDe(fichas: FichaModelo[]): Promise<Map<string, ModeloAnuncio | Error>> {
  const out = new Map<string, ModeloAnuncio | Error>()
  for (const f of fichas) {
    const id = normalizarMlb(f.modelo ?? "")
    if (out.has(id)) continue
    out.set(id, await lerModelo(id).catch((e) => (e instanceof Error ? e : new Error(String(e)))))
  }
  return out
}

export async function prepararLoteModelo(fichas: FichaModelo[]): Promise<Preparo[]> {
  const modelos = await modelosDe(fichas)
  const out: Preparo[] = []
  for (const ficha of fichas) {
    const modelo = modelos.get(normalizarMlb(ficha.modelo ?? ""))!
    const { travas, perguntas } = modelo instanceof Error ? { travas: [`anúncio modelo: ${modelo.message}`], perguntas: [] } : checarFichaModelo(ficha, modelo)
    const olist: Record<string, string> = {}
    for (const conta of CONTAS) {
      try {
        const p = await buscarNaOlist(conta, ficha.sku.trim())
        olist[conta] = p ? `${p.estoque} un` : "não cadastrado"
      } catch (e) {
        olist[conta] = `erro: ${e instanceof Error ? e.message.slice(0, 80) : "?"}`
      }
    }
    out.push({ sku: ficha.sku, travas, perguntas, olist })
  }
  return out
}

export async function gerarRascunhosModelo(lote: string, fichas: FichaModelo[]): Promise<Linha[]> {
  const modelos = await modelosDe(fichas)
  const db = getDb()
  for (const ficha of fichas) {
    const id = normalizarMlb(ficha.modelo ?? "")
    const modelo = modelos.get(id)!
    const sku = ficha.sku.trim()
    for (const conta of CONTAS) {
      let status = "rascunho"
      let motivo: string | null = null
      let item: ItemMl | null = null
      let descricao: string | null = null
      if (modelo instanceof Error) {
        status = "bloqueado"
        motivo = `Anúncio modelo: ${modelo.message}`
      } else {
        const { travas, perguntas } = checarFichaModelo(ficha, modelo)
        const p = travas.length || perguntas.length ? null : await buscarNaOlist(conta, sku).catch(() => null)
        if (travas.length || perguntas.length) {
          status = "bloqueado"
          motivo = `Falta na ficha: ${[...travas, ...perguntas].join("; ")}`
        } else if (!p) {
          status = "bloqueado"
          motivo = `SKU ${sku} não está cadastrado (ou está inativo) na Olist ${conta === "sp" ? "SP" : "atual"}.`
        } else {
          item = montarItemModelo(modelo, ficha, { sku, gtin: p.gtin, estoque: p.estoque })
          descricao = ficha.descricao.trim()
          if (p.estoque <= 0) motivo = "Estoque zero na Olist: o anúncio sai sem unidades."
        }
      }
      const values = { lote, familia: `${PREFIXO_MODELO}${id}`, sku, formato: "item", conta, status, ficha, item, descricao, motivo, itemId: null, atualizadoEm: new Date() }
      await db
        .insert(anuncioRascunhos)
        .values(values)
        .onConflictDoUpdate({ target: [anuncioRascunhos.lote, anuncioRascunhos.sku, anuncioRascunhos.formato, anuncioRascunhos.conta], set: values })
    }
  }
  return listarLote(lote)
}

// Só preenche medidas vazias no produto unitário da Olist da mesma conta.
async function gravarMedidasOlist(conta: MlConta, sku: string, ficha: Ficha): Promise<void> {
  const p = await buscarNaOlist(conta, sku)
  if (!p) return
  const d = p.produto.dimensoes ?? {}
  const emb = embalagemDoFormato("unidade", ficha)
  const vazio = (n: unknown) => !(Number(n) > 0)
  if (![d.largura, d.altura, d.comprimento, d.pesoBruto].some(vazio)) return
  const body = buildPutBody(p.produto, {
    dimensoes: { largura: emb.larguraCm, altura: emb.alturaCm, comprimento: emb.comprimentoCm, pesoBruto: emb.pesoKg },
  })
  const dims = (body.dimensoes ?? {}) as Record<string, unknown>
  if (vazio(dims.pesoLiquido)) dims.pesoLiquido = emb.pesoKg
  body.dimensoes = dims
  await updateProductFull(await getOlistAccessToken(conta), p.id, body)
}

export async function rascunhosPorStatus(lote: string, status: string[]): Promise<Linha[]> {
  return getDb()
    .select()
    .from(anuncioRascunhos)
    .where(and(eq(anuncioRascunhos.lote, lote), inArray(anuncioRascunhos.status, status)))
    .orderBy(anuncioRascunhos.id)
}

export type ProdutoConsultado = {
  conta: MlConta
  achou: boolean
  nome?: string
  marca?: string | null
  categoria?: string | null
  gtin?: string | null
  estoque?: number
  preco?: number | null
  embalagem?: { larguraCm?: number | null; alturaCm?: number | null; comprimentoCm?: number | null; pesoKg?: number | null }
  fornecedores?: string[]
  fotos?: string[]
  descricaoComplementar?: string | null
  erro?: string
}

// O que a Olist já sabe do SKU, nas duas contas: ajuda a preencher a ficha sem perguntar à toa.
export async function consultarProduto(sku: string): Promise<ProdutoConsultado[]> {
  const out: ProdutoConsultado[] = []
  for (const conta of CONTAS) {
    try {
      const p = await buscarNaOlist(conta, sku.trim())
      if (!p) {
        out.push({ conta, achou: false })
        continue
      }
      const d = p.produto.dimensoes ?? {}
      out.push({
        conta,
        achou: true,
        nome: p.produto.descricao,
        marca: p.produto.marca?.nome ?? null,
        categoria: p.produto.categoria?.nome ?? null,
        gtin: p.gtin,
        estoque: p.estoque,
        preco: p.produto.precos?.preco ?? null,
        embalagem: { larguraCm: d.largura, alturaCm: d.altura, comprimentoCm: d.comprimento, pesoKg: d.pesoBruto ?? d.pesoLiquido },
        fornecedores: (p.produto.fornecedores ?? []).map((f) => [f.nome, f.codigoProdutoNoFornecedor].filter(Boolean).join(": ")).filter(Boolean),
        fotos: (p.produto.anexos ?? []).map((a) => a.url ?? "").filter((u) => /^https?:\/\//.test(u)),
        descricaoComplementar: p.produto.descricaoComplementar?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400) || null,
      })
    } catch (e) {
      out.push({ conta, achou: false, erro: e instanceof Error ? e.message.slice(0, 120) : String(e) })
    }
  }
  return out
}

// Sugere o anúncio modelo sem a pessoa precisar saber o código: parte do nome do produto na Olist
// (ou de um texto) e procura nos anúncios ativos das duas contas, do termo mais específico ao mais amplo.
export async function sugerirModelos(entrada: { sku?: string; texto?: string }): Promise<{ nome: string | null; buscas: string[]; candidatos: Candidato[] }> {
  let nome = entrada.texto?.trim() || null
  const kit = /\s-\s*(PAR|KIT)\s*$/i.test(entrada.sku ?? "")
  if (!nome && entrada.sku) {
    // O kit pode não ter nome bom (ou nem existir) na Olist: cai para o SKU unitário.
    const skus = [...new Set([entrada.sku.trim(), entrada.sku.replace(/\s*-\s*(PAR|KIT)\s*$/i, "").trim()])]
    busca: for (const sku of skus) {
      for (const conta of CONTAS) {
        const p = await buscarNaOlist(conta, sku).catch(() => null)
        if (p?.produto.descricao) {
          nome = p.produto.descricao
          break busca
        }
      }
    }
  }
  if (!nome) return { nome: null, buscas: [], candidatos: [] }
  const buscas = termosDeBusca(nome)
  const achados: Candidato[] = []
  const usadas: string[] = []
  for (const busca of buscas) {
    usadas.push(busca)
    for (const conta of CONTAS) {
      try {
        const token = await tokenMl(conta)
        for (const a of await buscarAnunciosDaLoja(token, busca, 50)) {
          achados.push({ id: a.id, titulo: a.title, preco: a.price, categoriaId: a.category_id, vendidos: a.sold_quantity ?? 0, link: a.permalink, conta, busca })
        }
      } catch {
        // conta sem token ou busca recusada: segue com a outra
      }
    }
    if (achados.length >= 3) break
  }
  return { nome, buscas: usadas, candidatos: ranquearCandidatos(achados, 5, kit || nomeEhKit(nome)) }
}
