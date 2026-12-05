// Conector de anúncios novos (claude.ai): ficha do SKU → rascunhos → validação → publicação
// nas duas contas do Mercado Livre. Separado do conector de promoções, que só consulta.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import type { ItemMl } from "@/lib/anuncios/montar"
import {
  ajustarRascunho,
  consultarProduto,
  gerarRascunhos,
  gerarRascunhosModelo,
  lerModelo,
  sugerirModelos,
  lerRascunho,
  listarLote,
  MAX_POR_PUBLICACAO,
  prepararLote,
  prepararLoteModelo,
  publicar,
} from "@/lib/anuncios/servico"

const instrucoes = (paginaFotos?: string) => `Você cria anúncios novos de autopeças da OEM Parts no Mercado Livre, nas duas contas (atual e SP). Serve para qualquer peça.
Quem conversa com você NÃO é técnico: fale em português comum, nunca em token, API ou MCP.

Regras que não se quebram:
- Nunca invente código OEM, similares, medidas, anos ou preço. Esses dados vêm da pessoa, das imagens que ela mandar ou da Olist (consultar_produto). Faltou, pergunte.
- Validar não publica. Publicar (confirmar=true) só depois de um "sim" explícito da pessoa.
- No primeiro lote do dia, valide e publique um SKU sozinho antes dos outros.
- Depois de publicar, entregue o checklist do Olist Hub de status_lote: importar cada anúncio pelo código MLB e "relacionar produto" com o SKU certo. Não use "relacionar anúncios" em massa: ele cruza pelo título.

Caminho padrão, qualquer peça (anúncio modelo):
1. Peça só o SKU. Chame sugerir_modelo com ele: o conector procura nos anúncios da própria loja um do mesmo tipo de peça. Mostre o primeiro candidato e peça um "ok" (ou que escolha outro da lista). Se não achar nada, peça à pessoa o nome da peça (sugerir_modelo com texto) ou o link de um anúncio parecido.
2. consultar_produto com o SKU: nome, marca, GTIN, estoque, preço, embalagem e fotos que a Olist já tem. Use para não perguntar o que já está lá, e mostre para a pessoa conferir.
3. ler_modelo com o anúncio modelo: categoria, atributos que vão copiados, atributos que são de cada produto (com o valor do modelo só como exemplo), obrigatórios da categoria, fotos e descrição do modelo.
4. Monte a ficha: título no mesmo padrão do título do modelo, com os veículos e o OEM, até 60 caracteres; descrição no mesmo padrão da do modelo, trocando só o que é do produto (nome, aplicações, similares, OEM) e mantendo o texto padrão da loja; atributos de cada produto que a pessoa informou, pelo código do atributo (ex.: {"EXTENDED_LENGTH": "32 cm"}); fotos na ordem do anúncio. Fotos genéricas do modelo (banner, selo, "evite erro na compra") podem ser reaproveitadas pelo link que ler_modelo mostra; foto do produto ou do carro tem de ser do produto novo.
5. preparar_lote_modelo → responder o que faltar → gerar_rascunhos_modelo → mostrar a tabela → publicar sem confirmar (só valida) → mostrar o resultado → com o "sim", publicar com confirmar=true.
Kit ou par: é outro SKU (ex.: "SW0888 - PAR") com o próprio anúncio modelo de kit, numa ficha à parte no mesmo lote.

Atalho, só amortecedor da tampa traseira (molde pronto, monta título, descrição e o par sozinho): preparar_lote → gerar_rascunhos. Modelo de ficha para esse atalho:
SKU: <SKU unitário>
OEM: <código OEM original>
Aplicação: <marca> <modelo> <ano inicial> a <ano final ou "em diante">
Aberto <cm>, fechado <cm>
Embalagem da unidade <largura> x <altura> x <profundidade> cm, <peso> kg
Cofap <código> / Nakata <código> (se tiver)
Fotos: carro com 1 <link> · carro com o par <link> · medidas <link> · aplicação <link>

Fotos: imagem colada na conversa serve para você ler os dados (OEM, medidas, similares), mas não vai para o anúncio. O anúncio precisa do link de cada foto, que abra a imagem direto (.jpg, .png ou .webp). Link de pasta do Drive não serve.${paginaFotos ? `
Se a pessoa não tiver os links (foto só no computador ou no celular), mande esta página: ${paginaFotos}?sku=<SKU>. Ela solta as fotos na ordem do anúncio (a primeira é a capa), pode reordenar, e a página devolve a linha "Fotos (na ordem): …" para colar de volta na conversa. No atalho do amortecedor, peça a ordem: carro com 1, carro com o par, medidas, aplicação. Não mostre essa página fora da conversa com a equipe.` : ""}

Rascunho da conta SP bloqueado por "SKU não cadastrado na Olist SP" é esperado enquanto o cadastro da Olist SP não for copiado: siga só com a conta atual.
O aviso "User has not mode me1" é do frete e não impede publicar.

Formato de toda resposta: uma frase com a conclusão; uma tabela curta; até 3 ações começando com verbo.`

const texto = (t: string) => ({ content: [{ type: "text" as const, text: t }] })
const celula = (v: unknown) => String(v ?? "").replace(/\|/g, "/").replace(/\n/g, " ")
function tabela(cab: string[], linhas: unknown[][]): string {
  return [`| ${cab.join(" | ")} |`, `| ${cab.map(() => "---").join(" | ")} |`, ...linhas.map((l) => `| ${l.map(celula).join(" | ")} |`)].join("\n")
}
const brl = (n: number | undefined) => (n == null ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }))
const contaNome = (c: string) => (c === "sp" ? "SP" : "atual")

const aplicacoesSchema = z
  .array(z.object({ marca: z.string(), modelo: z.string(), anoInicio: z.number().int(), anoFim: z.number().int().nullish() }))
  .describe("Veículos: marca, modelo, ano inicial e, se houver, ano final")

const embalagemSchema = z
  .object({ larguraCm: z.number().nullish(), alturaCm: z.number().nullish(), comprimentoCm: z.number().nullish(), pesoKg: z.number().nullish() })
  .nullish()

const fichaModeloSchema = z.object({
  sku: z.string().describe("SKU exato na Olist (o do kit, se for kit), ex.: SW0888 ou SW0888 - PAR"),
  modelo: z.string().describe("Código ou link do anúncio modelo, ex.: MLB5184042761"),
  titulo: z.string().describe("Título no padrão do modelo, com veículos e OEM, até 60 caracteres"),
  preco: z.number().nullish().describe("Preço de venda; nunca copie o do modelo sem a pessoa confirmar"),
  oem: z.string().describe("Código OEM original, como está na imagem ou na fala da pessoa"),
  aplicacoes: aplicacoesSchema.nullish(),
  atributos: z.record(z.string(), z.string()).nullish().describe('Atributos de cada produto pelo código, ex.: {"EXTENDED_LENGTH": "32 cm", "PART_NUMBER": "…"}'),
  embalagem: embalagemSchema.describe("Embalagem deste SKU"),
  fotos: z.array(z.string()).describe("Links das fotos na ordem do anúncio; a primeira é a capa"),
  descricao: z.string().describe("Descrição completa, no padrão da descrição do modelo"),
})

const fichaSchema = z.object({
  sku: z.string().describe("SKU do produto unitário na Olist, ex.: SW0888"),
  oem: z.string().describe("Código OEM original, como está na imagem ou na fala da pessoa"),
  aplicacoes: z
    .array(z.object({ marca: z.string(), modelo: z.string(), anoInicio: z.number().int(), anoFim: z.number().int().nullish() }))
    .describe("Veículos: marca, modelo, ano inicial e, se houver, ano final"),
  comprimentoAbertoCm: z.number().nullish(),
  comprimentoFechadoCm: z.number().nullish(),
  forcaKgf: z.number().nullish(),
  embalagem: z
    .object({ larguraCm: z.number().nullish(), alturaCm: z.number().nullish(), comprimentoCm: z.number().nullish(), pesoKg: z.number().nullish() })
    .nullish()
    .describe("Embalagem da UNIDADE; o par é calculado"),
  similares: z.object({ cofap: z.string().nullish(), nakata: z.string().nullish() }).nullish(),
  fotos: z
    .object({ carro: z.string().nullish(), carroPar: z.string().nullish(), medidas: z.string().nullish(), aplicacao: z.string().nullish() })
    .nullish()
    .describe("Links públicos das 4 fotos que trocam por SKU"),
})

export function criarServidorAnuncios(opcoes: { paginaFotos?: string } = {}): McpServer {
  const server = new McpServer({ name: "oem-anuncios", version: "1.0.0" }, { instructions: instrucoes(opcoes.paginaFotos) })

  server.registerTool(
    "consultar_produto",
    {
      title: "Consultar o produto na Olist",
      description: "Mostra o que a Olist tem do SKU nas duas contas: nome, marca, GTIN, estoque, preço, embalagem, fornecedores e fotos. Não grava nada.",
      inputSchema: { sku: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ sku }) => {
      const r = await consultarProduto(sku)
      const partes = r.map((p) => {
        const nome = `**Olist ${contaNome(p.conta)}**`
        if (!p.achou) return `${nome}: ${p.erro ? `erro (${p.erro})` : "SKU não cadastrado ou inativo"}`
        const e = p.embalagem ?? {}
        return [
          nome,
          tabela(
            ["Campo", "Valor"],
            [
              ["Nome", p.nome],
              ["Marca", p.marca ?? "—"],
              ["Categoria", p.categoria ?? "—"],
              ["GTIN", p.gtin ?? "—"],
              ["Estoque", p.estoque],
              ["Preço na Olist", brl(p.preco ?? undefined)],
              ["Embalagem", `${e.larguraCm ?? "?"} x ${e.alturaCm ?? "?"} x ${e.comprimentoCm ?? "?"} cm, ${e.pesoKg ?? "?"} kg`],
              ["Fornecedores", p.fornecedores?.join("; ") || "—"],
              ["Obs.", p.descricaoComplementar ?? "—"],
            ],
          ),
          p.fotos?.length ? `Fotos na Olist: ${p.fotos.map((u, i) => `[${i + 1}](${u})`).join(" ")}` : "Sem fotos na Olist.",
        ].join("\n\n")
      })
      return texto(partes.join("\n\n"))
    },
  )

  server.registerTool(
    "sugerir_modelo",
    {
      title: "Sugerir o anúncio modelo",
      description: "Procura nos anúncios ativos das duas contas um do mesmo tipo de peça, a partir do nome do produto na Olist (sku) ou de um texto. Devolve até 5 candidatos, o mais provável primeiro. Não grava nada.",
      inputSchema: {
        sku: z.string().optional().describe("SKU do produto na Olist; o nome dele vira a busca"),
        texto: z.string().optional().describe("Nome da peça, quando não há SKU ou a busca pelo SKU não achou nada"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ sku, texto: nomePeca }) => {
      if (!sku?.trim() && !nomePeca?.trim()) return texto("Mande o SKU ou o nome da peça.")
      const r = await sugerirModelos({ sku, texto: nomePeca })
      if (!r.nome) return texto(`Não achei o SKU ${sku} nas Olists. Peça o nome da peça e chame de novo com texto.`)
      if (!r.candidatos.length) return texto(`Nenhum anúncio ativo da loja parecido com "${r.nome}" (buscas: ${r.buscas.join(", ")}). Peça o link de um anúncio parecido ou tente outro nome.`)
      return texto(
        `Produto: ${r.nome}\n\n` +
          tabela(
            ["#", "Anúncio", "Título", "Preço", "Vendidos", "Conta", "Categoria"],
            r.candidatos.map((c, i) => [i + 1, c.link ? `[${c.id}](${c.link})` : c.id, c.titulo, brl(c.preco), c.vendidos, contaNome(c.conta), c.categoriaId]),
          ) +
          "\n\nO 1 é o mais provável. Com o ok da pessoa, use ler_modelo com ele.",
      )
    },
  )

  server.registerTool(
    "ler_modelo",
    {
      title: "Ler o anúncio modelo",
      description: "Lê um anúncio que já vende (código MLB ou link): categoria, atributos copiados, atributos de cada produto, obrigatórios da categoria, fotos e descrição. Não grava nada.",
      inputSchema: { modelo: z.string().describe("Código ou link do anúncio modelo") },
      annotations: { readOnlyHint: true },
    },
    async ({ modelo }) => {
      const m = await lerModelo(modelo)
      return texto(
        [
          `**${m.itemId}** · ${m.titulo} · ${brl(m.preco)} · categoria ${m.categoriaNome} (${m.categoriaId}) · ${m.tipoAnuncio === "gold_pro" ? "Premium" : m.tipoAnuncio === "gold_special" ? "Clássico" : m.tipoAnuncio} · frete grátis: ${m.freteGratis ? "sim" : "não"}`,
          "**Vão copiados para o anúncio novo:**\n" + tabela(["Código", "Atributo", "Valor"], m.fixos.map((a) => [a.id, a.nome, a.valor])),
          m.porProduto.length
            ? "**São de cada produto (o valor do modelo é só exemplo; a ficha traz o do produto novo):**\n" +
              tabela(["Código", "Atributo", "Valor no modelo"], m.porProduto.map((a) => [a.id, a.nome, a.valor]))
            : "",
          m.obrigatorios.length ? `**Obrigatórios da categoria:** ${m.obrigatorios.map((o) => `${o.nome} (${o.id})`).join(", ")}` : "",
          `**Fotos do modelo (${m.fotos.length}):** ${m.fotos.map((u, i) => `${i + 1} ${u}`).join(" · ")}`,
          "**Descrição do modelo:**\n```\n" + (m.descricao || "(sem descrição)") + "\n```",
        ]
          .filter(Boolean)
          .join("\n\n"),
      )
    },
  )

  server.registerTool(
    "preparar_lote_modelo",
    {
      title: "Conferir fichas (qualquer peça)",
      description: "Confere cada ficha contra o anúncio modelo (o que trava, o que perguntar, obrigatórios da categoria) e se o SKU existe nas duas Olists, com estoque. Não grava nada.",
      inputSchema: { fichas: z.array(fichaModeloSchema).min(1).max(30) },
      annotations: { readOnlyHint: true },
    },
    async ({ fichas }) => {
      const r = await prepararLoteModelo(fichas)
      return texto(
        tabela(
          ["SKU", "Trava", "Perguntar", "Olist atual", "Olist SP"],
          r.map((p) => [p.sku, p.travas.join("; ") || "—", p.perguntas.join("; ") || "—", p.olist.atual, p.olist.sp]),
        ) + "\n\nSKU sem cadastro numa Olist fica bloqueado naquela conta até ser cadastrado lá.",
      )
    },
  )

  server.registerTool(
    "gerar_rascunhos_modelo",
    {
      title: "Gerar rascunhos (qualquer peça)",
      description: "Monta o anúncio de cada ficha a partir do anúncio modelo, para as duas contas, e guarda como rascunho. Gerar de novo no mesmo lote substitui o rascunho. Não publica.",
      inputSchema: { lote: z.string().optional().describe("Nome do lote; padrão: data de hoje"), fichas: z.array(fichaModeloSchema).min(1).max(30) },
    },
    async ({ lote, fichas }) => {
      const nome = lote?.trim() || new Date().toISOString().slice(0, 10)
      const linhas = await gerarRascunhosModelo(nome, fichas)
      return texto(
        `Lote ${nome}: ${linhas.length} rascunhos.\n\n` +
          tabela(
            ["Id", "SKU", "Conta", "Título", "Preço", "Estoque", "Situação"],
            linhas.map((l) => {
              const it = l.item as ItemMl | null
              return [l.id, l.sku, contaNome(l.conta), it?.family_name ?? "—", brl(it?.price), it?.available_quantity ?? "—", l.motivo ? `${l.status}: ${l.motivo}` : l.status]
            }),
          ) +
          "\n\nPara ver um anúncio inteiro, use ver_rascunho. Para validar sem publicar, use publicar com confirmar=false.",
      )
    },
  )

  server.registerTool(
    "preparar_lote",
    {
      title: "Conferir fichas do amortecedor",
      description: "Só amortecedor da tampa traseira. Confere cada ficha (o que trava, o que perguntar) e se o SKU unitário e o kit PAR existem nas duas Olists, com estoque. Não grava nada.",
      inputSchema: { fichas: z.array(fichaSchema).min(1).max(30) },
      annotations: { readOnlyHint: true },
    },
    async ({ fichas }) => {
      const r = await prepararLote(fichas)
      return texto(
        tabela(
          ["SKU", "Trava", "Perguntar", "Olist atual (un / par)", "Olist SP (un / par)"],
          r.map((p) => [
            p.sku,
            p.travas.join("; ") || "—",
            p.perguntas.join("; ") || "—",
            `${p.olist["atual/unidade"]} / ${p.olist["atual/par"]}`,
            `${p.olist["sp/unidade"]} / ${p.olist["sp/par"]}`,
          ]),
        ) + "\n\nSKU sem cadastro numa Olist fica bloqueado naquela conta até ser cadastrado lá.",
      )
    },
  )

  server.registerTool(
    "gerar_rascunhos",
    {
      title: "Gerar rascunhos do amortecedor",
      description: "Só amortecedor da tampa traseira. Monta unitário e par para as duas contas a partir do molde (amortecedor da tampa traseira) e guarda como rascunho. Gerar de novo no mesmo lote substitui o rascunho. Não publica.",
      inputSchema: { lote: z.string().optional().describe("Nome do lote; padrão: data de hoje"), fichas: z.array(fichaSchema).min(1).max(30) },
    },
    async ({ lote, fichas }) => {
      const nome = lote?.trim() || new Date().toISOString().slice(0, 10)
      const linhas = await gerarRascunhos(nome, fichas)
      return texto(
        `Lote ${nome}: ${linhas.length} rascunhos.\n\n` +
          tabela(
            ["Id", "SKU", "Conta", "Título", "Preço", "Estoque", "Situação"],
            linhas.map((l) => {
              const it = l.item as ItemMl | null
              return [l.id, l.sku, contaNome(l.conta), it?.family_name ?? "—", brl(it?.price), it?.available_quantity ?? "—", l.motivo ? `${l.status}: ${l.motivo}` : l.status]
            }),
          ) +
          "\n\nPara ver um anúncio inteiro, use ver_rascunho. Para validar sem publicar, use publicar com confirmar=false.",
      )
    },
  )

  server.registerTool(
    "ver_rascunho",
    {
      title: "Ver um rascunho inteiro",
      description: "Mostra título, preço, estoque, atributos, fotos, descrição e veículos de um rascunho, como vão ao Mercado Livre.",
      inputSchema: { id: z.number().int() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const r = await lerRascunho(id)
      if (!r) return texto(`Não existe rascunho ${id}.`)
      const it = r.item as ItemMl | null
      if (!it) return texto(`Rascunho ${id} (${r.sku}, conta ${contaNome(r.conta)}) está bloqueado: ${r.motivo}`)
      return texto(
        [
          `**${it.family_name}** · ${brl(it.price)} · ${it.available_quantity} un · conta ${contaNome(r.conta)} · ${r.status}${r.itemId ? ` · ${r.itemId}` : ""}`,
          r.motivo ? `Aviso: ${r.motivo}` : "",
          tabela(["Atributo", "Valor"], it.attributes.map((a) => [a.id, a.value_name])),
          `Fotos (${it.pictures.length}): ${it.pictures.map((p, i) => `[${i + 1}](${p.source})`).join(" ")}`,
          "Descrição:\n```\n" + (r.descricao ?? "") + "\n```",
        ]
          .filter(Boolean)
          .join("\n\n"),
      )
    },
  )

  server.registerTool(
    "ajustar_rascunho",
    {
      title: "Ajustar um rascunho",
      description: "Troca título (até 60 caracteres, com o OEM), preço ou descrição de um rascunho ainda não publicado. Volta o status para rascunho.",
      inputSchema: { id: z.number().int(), titulo: z.string().optional(), preco: z.number().positive().optional(), descricao: z.string().optional() },
    },
    async ({ id, titulo, preco, descricao }) => {
      const r = await ajustarRascunho(id, { titulo, preco, descricao })
      const it = r.item as ItemMl
      return texto(`Rascunho ${id} ajustado: ${it.family_name} · ${brl(it.price)}. Valide de novo antes de publicar.`)
    },
  )

  server.registerTool(
    "publicar",
    {
      title: "Validar ou publicar",
      description: `Com confirmar=false (padrão) só valida no Mercado Livre, sem publicar. Com confirmar=true publica, grava descrição e veículos e preenche as medidas vazias na Olist. Use confirmar=true só depois de um "sim" explícito da pessoa. Até ${MAX_POR_PUBLICACAO} por vez.`,
      inputSchema: { ids: z.array(z.number().int()).min(1).max(MAX_POR_PUBLICACAO), confirmar: z.boolean().default(false) },
      annotations: { destructiveHint: true },
    },
    async ({ ids, confirmar }) => {
      const r = await publicar(ids, confirmar)
      return texto(
        (confirmar ? "Publicação:" : "Validação (nada foi publicado):") +
          "\n\n" +
          tabela(["Id", "SKU", "Conta", "Resultado", "Anúncio"], r.map((x) => [x.id, x.sku, contaNome(x.conta), x.resultado, x.itemId ?? "—"])),
      )
    },
  )

  server.registerTool(
    "status_lote",
    {
      title: "Situação do lote e checklist do Hub",
      description: "Lista os rascunhos de um lote com status e código MLB, e o checklist de vínculo no Olist Hub para os publicados.",
      inputSchema: { lote: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ lote }) => {
      const linhas = await listarLote(lote)
      if (!linhas.length) return texto(`Não há rascunhos no lote ${lote}.`)
      const pub = linhas.filter((l) => l.status === "publicado" && l.itemId)
      const hub = pub.length
        ? "\n\n**Vincular no Olist Hub** (Cadastros > Anúncios > Mercado Livre > importar anúncios > Importação por identificador externo):\n" +
          pub.map((l) => `- [ ] Olist ${contaNome(l.conta)}: importar ${l.itemId} e relacionar com o produto ${l.sku}`).join("\n")
        : ""
      return texto(tabela(["Id", "SKU", "Conta", "Status", "Anúncio", "Aviso"], linhas.map((l) => [l.id, l.sku, contaNome(l.conta), l.status, l.itemId ?? "—", l.motivo ?? "—"])) + hub)
    },
  )

  return server
}
