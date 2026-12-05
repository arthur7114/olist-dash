// Anúncio a partir de um anúncio modelo: serve para qualquer peça. O modelo é um anúncio que já vende
// do mesmo tipo de peça; dele vêm a categoria, o tipo de anúncio, o frete, a garantia e os atributos
// fixos. O que muda por produto (OEM, medidas, SKU, GTIN, título, fotos, descrição) vem da ficha.
// Regra do Samuel continua: código OEM, medidas e anos nunca são inventados.

import type { AtributoCategoriaMl, AtributoItemMl, ItemModeloMl } from "./ml"
import type { Aplicacao, DadosOlist, ItemMl } from "./montar"
import { TITULO_MAX } from "./montar"

export type AtributoModelo = { id: string; nome: string; valor: string }

export type ModeloAnuncio = {
  itemId: string
  titulo: string
  categoriaId: string
  categoriaNome: string
  preco: number
  tipoAnuncio: string
  freteGratis: boolean
  garantia: Array<{ id: string; value_name: string }>
  fotos: string[]
  descricao: string
  fixos: AtributoModelo[] // copiados para o anúncio novo
  porProduto: AtributoModelo[] // do modelo, só como exemplo: a ficha traz o valor de cada produto
  obrigatorios: Array<{ id: string; nome: string; valores?: string[] }>
  idsCategoria: string[]
}

export type FichaModelo = {
  sku: string
  modelo: string
  titulo: string
  preco?: number | null
  oem: string
  aplicacoes?: Aplicacao[] | null
  atributos?: Record<string, string> | null
  embalagem?: { larguraCm?: number | null; alturaCm?: number | null; comprimentoCm?: number | null; pesoKg?: number | null } | null
  fotos: string[]
  descricao: string
}

// Atributos que são de cada produto: nunca saem do modelo para o anúncio novo.
const POR_PRODUTO = new Set(["OEM", "PART_NUMBER", "MODEL", "ALPHANUMERIC_MODEL", "GTIN", "EMPTY_GTIN_REASON", "SELLER_SKU", "MPN"])
// Preenchidos pelo próprio fluxo (embalagem da ficha, SKU e GTIN da Olist).
const DO_FLUXO = /^(SELLER_SKU|GTIN|EMPTY_GTIN_REASON|SELLER_PACKAGE_(LENGTH|WIDTH|HEIGHT|WEIGHT|TYPE))$/

const valorDe = (a: AtributoItemMl) => (a.value_name ?? (a.value_struct ? `${a.value_struct.number} ${a.value_struct.unit}` : "") ?? "").trim()

// Medida (número com unidade) é sempre do produto: o amortecedor de 32 cm do modelo não serve para o novo.
function ehPorProduto(a: AtributoItemMl, cat?: AtributoCategoriaMl): boolean {
  if (POR_PRODUTO.has(a.id) || DO_FLUXO.test(a.id)) return true
  if (a.value_struct) return true
  return cat?.value_type === "number_unit"
}

const tag = (c: AtributoCategoriaMl | undefined, t: string) => Boolean(c?.tags && (c.tags as Record<string, unknown>)[t])

export function montarModelo(item: ItemModeloMl, descricao: string, categoria: { nome: string; atributos: AtributoCategoriaMl[] }): ModeloAnuncio {
  const porId = new Map(categoria.atributos.map((c) => [c.id, c]))
  const fixos: AtributoModelo[] = []
  const porProduto: AtributoModelo[] = []
  for (const a of item.attributes ?? []) {
    const valor = valorDe(a)
    if (!valor) continue
    const cat = porId.get(a.id)
    if (porId.size && !cat) continue // atributo que a categoria não aceita mais
    if (tag(cat, "read_only")) continue
    const linha = { id: a.id, nome: cat?.name ?? a.name ?? a.id, valor }
    if (ehPorProduto(a, cat)) {
      if (!DO_FLUXO.test(a.id)) porProduto.push(linha)
    } else fixos.push(linha)
  }
  const obrigatorios = categoria.atributos
    .filter((c) => tag(c, "required") && !tag(c, "read_only") && !DO_FLUXO.test(c.id))
    .map((c) => ({ id: c.id, nome: c.name, valores: c.values?.length && c.values.length <= 12 ? c.values.map((v) => v.name) : undefined }))
  return {
    itemId: item.id,
    titulo: item.family_name || item.title,
    categoriaId: item.category_id,
    categoriaNome: categoria.nome,
    preco: item.price,
    tipoAnuncio: item.listing_type_id,
    freteGratis: item.shipping?.free_shipping ?? true,
    garantia: (item.sale_terms ?? [])
      .filter((t) => (t.id === "WARRANTY_TYPE" || t.id === "WARRANTY_TIME") && t.value_name)
      .map((t) => ({ id: t.id, value_name: String(t.value_name) })),
    fotos: (item.pictures ?? []).map((p) => p.secure_url || p.url || "").filter(Boolean),
    descricao,
    fixos,
    porProduto,
    obrigatorios,
    idsCategoria: categoria.atributos.map((c) => c.id),
  }
}

// Aceita o código (MLB123…) ou o link do anúncio (…/MLB-123…-titulo).
export function normalizarMlb(s: string): string {
  const m = s.toUpperCase().match(/MLB-?(\d{6,})/)
  return m ? `MLB${m[1]}` : s.trim().toUpperCase()
}

const positivo = (n: number | null | undefined) => typeof n === "number" && Number.isFinite(n) && n > 0
const url = (s: string | null | undefined) => typeof s === "string" && /^https?:\/\/\S+$/.test(s.trim())
const semEspaco = (s: string) => s.replace(/[\s.\-/]/g, "").toUpperCase()

// Atributos da ficha, com o OEM no atributo OEM quando a categoria tem esse campo.
function atributosDaFicha(f: FichaModelo, modelo: ModeloAnuncio): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [id, v] of Object.entries(f.atributos ?? {})) if (typeof v === "string" && v.trim()) out[id.trim().toUpperCase()] = v.trim()
  if (f.oem?.trim() && modelo.idsCategoria.includes("OEM") && !out.OEM) out.OEM = f.oem.trim()
  return out
}

export function checarFichaModelo(f: FichaModelo, modelo: ModeloAnuncio, anoAtual = new Date().getFullYear()): { travas: string[]; perguntas: string[] } {
  const travas: string[] = []
  const perguntas: string[] = []
  if (!f.sku?.trim()) travas.push("SKU")
  if (!f.oem?.trim()) travas.push("código OEM original")
  const titulo = f.titulo?.trim() ?? ""
  if (!titulo) travas.push("título")
  else {
    if (titulo.length > TITULO_MAX) travas.push(`título com ${titulo.length} caracteres (máximo ${TITULO_MAX})`)
    if (f.oem?.trim() && !semEspaco(titulo).includes(semEspaco(f.oem))) travas.push("o título precisa ter o código OEM")
  }
  if (!f.descricao?.trim()) travas.push("descrição")
  const fotos = f.fotos ?? []
  if (!fotos.length) travas.push("fotos (pelo menos 1 link)")
  fotos.forEach((u, i) => {
    if (!url(u)) travas.push(`foto ${i + 1} não é um link`)
  })
  if (fotos.length > 12) travas.push("no máximo 12 fotos")
  for (const [i, a] of (f.aplicacoes ?? []).entries()) {
    const n = (f.aplicacoes?.length ?? 0) > 1 ? ` ${i + 1}` : ""
    if (!a.marca?.trim() || !a.modelo?.trim()) travas.push(`marca e modelo da aplicação${n}`)
    if (!Number.isInteger(a.anoInicio) || a.anoInicio < 1980 || a.anoInicio > anoAtual + 1) travas.push(`ano inicial da aplicação${n}`)
    if (a.anoFim != null && (!Number.isInteger(a.anoFim) || a.anoFim < a.anoInicio)) travas.push(`ano final da aplicação${n}`)
  }
  if (!positivo(f.preco)) perguntas.push(`preço (o modelo vende a ${modelo.preco.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })})`)
  const e = f.embalagem ?? {}
  if (!positivo(e.larguraCm) || !positivo(e.alturaCm) || !positivo(e.comprimentoCm)) perguntas.push("embalagem: largura × altura × profundidade (cm)")
  if (!positivo(e.pesoKg)) perguntas.push("peso da embalagem (kg)")
  const preenchidos = new Set([...modelo.fixos.map((a) => a.id), ...Object.keys(atributosDaFicha(f, modelo))])
  const faltam = modelo.obrigatorios.filter((o) => !preenchidos.has(o.id))
  for (const o of faltam) perguntas.push(`${o.nome} (${o.id})${o.valores ? `: ${o.valores.join(", ")}` : ""}`)
  const desconhecidos = Object.keys(f.atributos ?? {}).filter((id) => modelo.idsCategoria.length && !modelo.idsCategoria.includes(id.trim().toUpperCase()))
  if (desconhecidos.length) travas.push(`atributo que a categoria não tem: ${desconhecidos.join(", ")}`)
  return { travas, perguntas }
}

const cm = (n: number) => `${Math.round(n * 10) / 10} cm`

export function montarItemModelo(modelo: ModeloAnuncio, f: FichaModelo, olist: DadosOlist): ItemMl {
  const attrs = new Map<string, string>()
  for (const a of modelo.fixos) attrs.set(a.id, a.valor)
  for (const [id, v] of Object.entries(atributosDaFicha(f, modelo))) attrs.set(id, v)
  attrs.set("SELLER_SKU", olist.sku)
  const e = f.embalagem ?? {}
  if (positivo(e.comprimentoCm)) attrs.set("SELLER_PACKAGE_LENGTH", cm(e.comprimentoCm!))
  if (positivo(e.larguraCm)) attrs.set("SELLER_PACKAGE_WIDTH", cm(e.larguraCm!))
  if (positivo(e.alturaCm)) attrs.set("SELLER_PACKAGE_HEIGHT", cm(e.alturaCm!))
  if (positivo(e.pesoKg)) attrs.set("SELLER_PACKAGE_WEIGHT", `${Math.round(e.pesoKg! * 1000)} g`)
  const unidades = Number(attrs.get("UNITS_PER_PACK") ?? 1)
  if (!attrs.has("GTIN") && !attrs.has("EMPTY_GTIN_REASON")) {
    if (olist.gtin && unidades <= 1) attrs.set("GTIN", olist.gtin)
    else attrs.set("EMPTY_GTIN_REASON", unidades > 1 ? "O produto é um kit ou pack" : "O produto não tem código cadastrado")
  }
  return {
    family_name: f.titulo.trim(),
    category_id: modelo.categoriaId,
    price: Number(f.preco),
    currency_id: "BRL",
    available_quantity: Math.max(0, Math.floor(olist.estoque)),
    buying_mode: "buy_it_now",
    condition: "new",
    listing_type_id: modelo.tipoAnuncio,
    sale_terms: modelo.garantia.length
      ? modelo.garantia
      : [
          { id: "WARRANTY_TYPE", value_name: "Garantia do vendedor" },
          { id: "WARRANTY_TIME", value_name: "30 dias" },
        ],
    shipping: { mode: "me2", free_shipping: modelo.freteGratis, local_pick_up: false },
    pictures: f.fotos.map((source) => ({ source: source.trim() })),
    attributes: [...attrs].map(([id, value_name]) => ({ id, value_name })),
  }
}

// ---- Sugestão de anúncio modelo ----

// Palavras que não dizem o tipo da peça: códigos, números, conectivos e marcas de carro comuns.
const RUIDO = new Set(
  "de da do das dos para com sem e em a o kit par jogo unidade unidades original novo novos nova peca pecas pcs ref sw oem lado esquerdo direito".split(" "),
)

// Do nome do produto na Olist às buscas, da mais específica à mais ampla:
// "AMORTECEDOR TAMPA TRASEIRA ARGO 2018 SW0888" → ["amortecedor tampa traseira", "amortecedor tampa", "amortecedor"].
export function termosDeBusca(nome: string, maxPalavras = 3): string[] {
  const palavras = nome
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9/]+/)
    .filter((p) => p.length >= 3 && !/\d/.test(p) && !RUIDO.has(p))
  const base = palavras.slice(0, maxPalavras)
  const out: string[] = []
  for (let n = base.length; n >= 1; n--) out.push(base.slice(0, n).join(" "))
  return out
}

export type Candidato = { id: string; titulo: string; preco: number; categoriaId: string; vendidos: number; link?: string; conta: string; busca: string }

const ehKit = (t: string) => /^(par|kit|jogo)\b|\b(par|kit|jogo)\s+(de\s+)?\d*\s*[a-z]/i.test(t.trim()) || /\s-\s*(par|kit)\b/i.test(t)

// Produto unitário pede modelo unitário; par ou kit pede modelo de par ou kit.
export function nomeEhKit(nome: string): boolean {
  return ehKit(nome)
}

// Mesmo formato (unitário x par/kit) primeiro; depois a categoria mais comum; depois o mais vendido. Sem repetir.
export function ranquearCandidatos(cands: Candidato[], max = 5, kit = false): Candidato[] {
  const unicos = [...new Map(cands.map((c) => [c.id, c])).values()]
  const porCategoria = new Map<string, number>()
  for (const c of unicos) porCategoria.set(c.categoriaId, (porCategoria.get(c.categoriaId) ?? 0) + 1)
  const formato = (c: Candidato) => (ehKit(c.titulo) === kit ? 1 : 0)
  return unicos
    .sort((a, b) => formato(b) - formato(a) || porCategoria.get(b.categoriaId)! - porCategoria.get(a.categoriaId)! || b.vendidos - a.vendidos)
    .slice(0, max)
}

// ---- Dados que a Olist já tem ----

export type DoOlist = {
  embalagem?: { larguraCm?: number | null; alturaCm?: number | null; comprimentoCm?: number | null; pesoKg?: number | null } | null
  fotos?: string[] | null
}

// Completa o que a ficha não trouxe com o cadastro da Olist: embalagem campo a campo e as fotos,
// só quando a ficha não tem nenhuma. O que a pessoa informou nunca é trocado.
export function completarComOlist(f: FichaModelo, o: DoOlist | null): FichaModelo {
  if (!o) return f
  const e = f.embalagem ?? {}
  const oe = o.embalagem ?? {}
  const pega = (a: number | null | undefined, b: number | null | undefined) => (positivo(a) ? a : positivo(b) ? b : a)
  return {
    ...f,
    embalagem: {
      larguraCm: pega(e.larguraCm, oe.larguraCm),
      alturaCm: pega(e.alturaCm, oe.alturaCm),
      comprimentoCm: pega(e.comprimentoCm, oe.comprimentoCm),
      pesoKg: pega(e.pesoKg, oe.pesoKg),
    },
    fotos: f.fotos?.length ? f.fotos : (o.fotos ?? []).filter((u) => url(u)).slice(0, 12),
  }
}
