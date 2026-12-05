import { describe, expect, it } from "vitest"
import { checarFichaModelo, montarItemModelo, montarModelo, normalizarMlb, type FichaModelo } from "@/lib/anuncios/modelo"
import type { AtributoCategoriaMl, ItemModeloMl } from "@/lib/anuncios/ml"
import { linhaDeFotos, caminhoFotoValido } from "@/lib/anuncios/fotos"

const categoria: { nome: string; atributos: AtributoCategoriaMl[] } = {
  nome: "Acessórios para Veículos > Peças > Pastilhas de Freio",
  atributos: [
    { id: "BRAND", name: "Marca", tags: { required: true } },
    { id: "MODEL", name: "Modelo", tags: { required: true } },
    { id: "OEM", name: "Código OEM" },
    { id: "PART_NUMBER", name: "Número de peça" },
    { id: "THICKNESS", name: "Espessura", value_type: "number_unit" },
    { id: "AUTOMOTIVE_PLACEMENT_TYPE", name: "Posição", tags: { required: true }, values: [{ id: "1", name: "Dianteira" }, { id: "2", name: "Traseira" }] },
    { id: "ITEM_CONDITION", name: "Condição" },
    { id: "SALE_FORMAT", name: "Formato de venda" },
    { id: "UNITS_PER_PACK", name: "Unidades por kit" },
    { id: "GTIN", name: "Código universal" },
    { id: "SELLER_SKU", name: "SKU" },
    { id: "SHIPMENT_PACKING", name: "Embalagem de envio", tags: { read_only: true } },
  ],
}

const item: ItemModeloMl = {
  id: "MLB111111111",
  title: "Pastilha Freio Dianteira Gol G5 5U0698151",
  category_id: "MLB22693",
  price: 89.9,
  listing_type_id: "gold_pro",
  shipping: { mode: "me2", free_shipping: true },
  sale_terms: [
    { id: "WARRANTY_TYPE", value_name: "Garantia do vendedor" },
    { id: "WARRANTY_TIME", value_name: "90 dias" },
    { id: "INVOICE", value_name: "Nota fiscal" },
  ],
  pictures: [{ secure_url: "https://http2.mlstatic.com/D_1-O.jpg" }, { url: "http://http2.mlstatic.com/D_2-O.jpg" }],
  attributes: [
    { id: "BRAND", name: "Marca", value_name: "SW" },
    { id: "MODEL", name: "Modelo", value_name: "Pastilha Gol" },
    { id: "OEM", name: "Código OEM", value_name: "5U0698151" },
    { id: "THICKNESS", name: "Espessura", value_name: "17 mm", value_struct: { number: 17, unit: "mm" } },
    { id: "AUTOMOTIVE_PLACEMENT_TYPE", name: "Posição", value_name: "Dianteira" },
    { id: "ITEM_CONDITION", name: "Condição", value_name: "Novo" },
    { id: "UNITS_PER_PACK", name: "Unidades", value_name: "1" },
    { id: "SELLER_SKU", name: "SKU", value_name: "SW0100" },
    { id: "SHIPMENT_PACKING", name: "Embalagem", value_name: "Caixa" },
    { id: "LEGACY", name: "Antigo", value_name: "x" },
  ],
}

const modelo = montarModelo(item, "PASTILHA ... texto padrão", categoria)

const ficha: FichaModelo = {
  sku: "SW0200",
  modelo: "MLB111111111",
  titulo: "Pastilha Freio Dianteira Onix 52098765",
  preco: 99.9,
  oem: "52098765",
  aplicacoes: [{ marca: "Chevrolet", modelo: "Onix", anoInicio: 2013, anoFim: 2019 }],
  atributos: { MODEL: "Pastilha Onix", THICKNESS: "16 mm" },
  embalagem: { larguraCm: 12, alturaCm: 5, comprimentoCm: 15, pesoKg: 0.8 },
  fotos: ["https://x/1.jpg", "https://http2.mlstatic.com/D_2-O.jpg"],
  descricao: "PASTILHA FREIO ONIX 52098765",
}

describe("montarModelo", () => {
  it("separa atributos fixos dos que são de cada produto", () => {
    expect(modelo.fixos.map((a) => a.id)).toEqual(["BRAND", "AUTOMOTIVE_PLACEMENT_TYPE", "ITEM_CONDITION", "UNITS_PER_PACK"])
    expect(modelo.porProduto.map((a) => a.id)).toEqual(["MODEL", "OEM", "THICKNESS"])
  })
  it("ignora atributo fora da categoria, somente leitura e SKU do modelo", () => {
    const ids = [...modelo.fixos, ...modelo.porProduto].map((a) => a.id)
    expect(ids).not.toContain("LEGACY")
    expect(ids).not.toContain("SHIPMENT_PACKING")
    expect(ids).not.toContain("SELLER_SKU")
  })
  it("copia garantia, fotos e obrigatórios", () => {
    expect(modelo.garantia).toEqual([
      { id: "WARRANTY_TYPE", value_name: "Garantia do vendedor" },
      { id: "WARRANTY_TIME", value_name: "90 dias" },
    ])
    expect(modelo.fotos).toHaveLength(2)
    expect(modelo.obrigatorios.map((o) => o.id)).toEqual(["BRAND", "MODEL", "AUTOMOTIVE_PLACEMENT_TYPE"])
    expect(modelo.obrigatorios[2].valores).toEqual(["Dianteira", "Traseira"])
  })
})

describe("checarFichaModelo", () => {
  it("ficha completa passa", () => {
    expect(checarFichaModelo(ficha, modelo, 2026)).toEqual({ travas: [], perguntas: [] })
  })
  it("pergunta o obrigatório que falta e o preço, sem copiar o do modelo", () => {
    const r = checarFichaModelo({ ...ficha, atributos: {}, preco: null }, modelo, 2026)
    expect(r.perguntas.some((p) => p.startsWith("preço (o modelo vende a"))).toBe(true)
    expect(r.perguntas.some((p) => p.includes("(MODEL)"))).toBe(true)
  })
  it("trava título sem OEM, longo, foto sem link e atributo que a categoria não tem", () => {
    const r = checarFichaModelo(
      { ...ficha, titulo: "Pastilha de freio dianteira para Chevrolet Onix e Prisma 2013", fotos: ["foto.jpg"], atributos: { ...ficha.atributos, COR: "preta" } },
      modelo,
      2026,
    )
    expect(r.travas).toContain("o título precisa ter o código OEM")
    expect(r.travas.some((t) => t.startsWith("título com"))).toBe(true)
    expect(r.travas).toContain("foto 1 não é um link")
    expect(r.travas).toContain("atributo que a categoria não tem: COR")
  })
  it("aceita o OEM com pontos ou espaços diferentes no título", () => {
    expect(checarFichaModelo({ ...ficha, oem: "520.987-65" }, modelo, 2026).travas).toEqual([])
  })
})

describe("montarItemModelo", () => {
  const it2 = montarItemModelo(modelo, ficha, { sku: "SW0200", gtin: "7890000000001", estoque: 4 })
  const attr = Object.fromEntries(it2.attributes.map((a) => [a.id, a.value_name]))
  it("usa categoria, tipo, garantia e frete do modelo; título, preço e fotos da ficha", () => {
    expect(it2).toMatchObject({ category_id: "MLB22693", listing_type_id: "gold_pro", price: 99.9, available_quantity: 4, family_name: ficha.titulo })
    expect(it2.sale_terms.find((t) => t.id === "WARRANTY_TIME")?.value_name).toBe("90 dias")
    expect(it2.shipping.free_shipping).toBe(true)
    expect(it2.pictures.map((p) => p.source)).toEqual(ficha.fotos)
  })
  it("nunca leva o OEM, o modelo ou a medida do anúncio modelo", () => {
    expect(attr.OEM).toBe("52098765")
    expect(attr.MODEL).toBe("Pastilha Onix")
    expect(attr.THICKNESS).toBe("16 mm")
    expect(attr.BRAND).toBe("SW")
    expect(attr.SELLER_SKU).toBe("SW0200")
  })
  it("embalagem e GTIN", () => {
    expect(attr.SELLER_PACKAGE_WEIGHT).toBe("800 g")
    expect(attr.SELLER_PACKAGE_LENGTH).toBe("15 cm")
    expect(attr.GTIN).toBe("7890000000001")
  })
  it("kit sai sem GTIN, com o motivo", () => {
    const kit = montarItemModelo({ ...modelo, fixos: modelo.fixos.map((a) => (a.id === "UNITS_PER_PACK" ? { ...a, valor: "2" } : a)) }, ficha, { sku: "SW0200 - PAR", gtin: "789", estoque: 1 })
    const a = Object.fromEntries(kit.attributes.map((x) => [x.id, x.value_name]))
    expect(a.GTIN).toBeUndefined()
    expect(a.EMPTY_GTIN_REASON).toBe("O produto é um kit ou pack")
  })
})

describe("normalizarMlb", () => {
  it("aceita código e link", () => {
    expect(normalizarMlb("mlb5184042761")).toBe("MLB5184042761")
    expect(normalizarMlb("https://produto.mercadolivre.com.br/MLB-5184042761-amortecedor-_JM")).toBe("MLB5184042761")
  })
})

describe("fotos", () => {
  it("linha na ordem e caminho genérico", () => {
    expect(linhaDeFotos(["https://a/1.jpg", "https://a/2.jpg"])).toBe("Fotos (na ordem): 1 https://a/1.jpg · 2 https://a/2.jpg")
    expect(caminhoFotoValido("anuncios/SW0200/m1abc-0.jpg")).toBe(true)
    expect(caminhoFotoValido("anuncios/SW0200/../x.jpg")).toBe(false)
  })
})

describe("sugestão de modelo", () => {
  it("tira código, ano, marca da loja e conectivos do nome da Olist", async () => {
    const { termosDeBusca } = await import("@/lib/anuncios/modelo")
    expect(termosDeBusca("AMORTECEDOR DA TAMPA TRASEIRA ARGO 2018 SW0888")).toEqual(["amortecedor tampa traseira", "amortecedor tampa", "amortecedor"])
    expect(termosDeBusca("Pastilha de Freio Dianteira - Onix")).toEqual(["pastilha freio dianteira", "pastilha freio", "pastilha"])
    expect(termosDeBusca("SW0888 2018")).toEqual([])
    expect(termosDeBusca("KIT COM 2 PEÇAS - AMORTECEDOR TAMPA TRASEIRA PEUGEOT 206 - REF SW0888")[0]).toBe("amortecedor tampa traseira")
  })
  it("categoria mais comum primeiro, depois o mais vendido, sem repetir", async () => {
    const { ranquearCandidatos } = await import("@/lib/anuncios/modelo")
    const c = (id: string, categoriaId: string, vendidos: number) => ({ id, titulo: id, preco: 1, categoriaId, vendidos, conta: "atual", busca: "x" })
    const r = ranquearCandidatos([c("A", "CAT1", 500), c("B", "CAT2", 10), c("C", "CAT2", 50), c("C", "CAT2", 50)])
    expect(r.map((x) => x.id)).toEqual(["C", "B", "A"])
  })
  it("unitário prefere modelo unitário e par prefere par", async () => {
    const { ranquearCandidatos, nomeEhKit } = await import("@/lib/anuncios/modelo")
    const c = (id: string, titulo: string, vendidos: number) => ({ id, titulo, preco: 1, categoriaId: "CAT", vendidos, conta: "atual", busca: "x" })
    const lista = [c("P", "Par Amortecedor Tampa Mala Traseira Hb20", 53), c("U", "Amortecedor Tampa Mala Traseira Uno", 19)]
    expect(ranquearCandidatos(lista)[0].id).toBe("U")
    expect(ranquearCandidatos(lista, 5, true)[0].id).toBe("P")
    expect(nomeEhKit("AMORTECEDOR TAMPA TRASEIRA PEUGEOT 206 - REF SW0888")).toBe(false)
    expect(nomeEhKit("PAR AMORTECEDOR TAMPA TRASEIRA PEUGEOT 206")).toBe(true)
    expect(nomeEhKit("Kit 4 velas de ignição")).toBe(true)
  })
})

describe("completarComOlist", () => {
  it("preenche embalagem campo a campo e fotos só quando a ficha não tem", async () => {
    const { completarComOlist } = await import("@/lib/anuncios/modelo")
    const r = completarComOlist(
      { ...ficha, embalagem: { larguraCm: 9, alturaCm: null }, fotos: [] },
      { embalagem: { larguraCm: 5, alturaCm: 2, comprimentoCm: 36, pesoKg: 0.17 }, fotos: ["https://olist/1.jpg", "nao-e-link"] },
    )
    expect(r.embalagem).toEqual({ larguraCm: 9, alturaCm: 2, comprimentoCm: 36, pesoKg: 0.17 })
    expect(r.fotos).toEqual(["https://olist/1.jpg"])
    expect(completarComOlist(ficha, { fotos: ["https://olist/1.jpg"] }).fotos).toEqual(ficha.fotos)
    expect(completarComOlist(ficha, null)).toBe(ficha)
  })
})
