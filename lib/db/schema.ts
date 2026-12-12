import { pgTable, text, integer, numeric, date, timestamp, jsonb, index, primaryKey, serial, uniqueIndex } from "drizzle-orm/pg-core"

// Pedidos sincronizados da Olist. Espelha o tipo `Pedido` (lib/data.ts) + bookkeeping.
export const orders = pgTable(
  "orders",
  {
    olistId: text("olist_id").primaryKey(),
    numeroPedido: text("numero_pedido").notNull().default(""),
    numeroNf: text("numero_nf").notNull().default("-"),
    sku: text("sku").notNull().default(""),
    produto: text("produto").notNull().default(""),
    canal: text("canal").notNull().default(""),
    vendedor: text("vendedor").notNull().default(""),
    formaPagamento: text("forma_pagamento").notNull().default("Não informado"),
    statusPagamento: text("status_pagamento").notNull().default("Pendente"),
    valorVenda: numeric("valor_venda", { precision: 14, scale: 2 }).notNull().default("0"),
    valorFrete: numeric("valor_frete", { precision: 14, scale: 2 }).notNull().default("0"),
    devolucao: numeric("devolucao", { precision: 14, scale: 2 }).notNull().default("0"),
    taxaComissao: numeric("taxa_comissao", { precision: 14, scale: 2 }).notNull().default("0"),
    custoTotal: numeric("custo_total", { precision: 14, scale: 2 }).notNull().default("0"),
    valorNota: numeric("valor_nota", { precision: 14, scale: 2 }),
    dataNota: date("data_nota"),
    quantidade: integer("quantidade").notNull().default(1),
    data: date("data").notNull(),
    situacao: integer("situacao"),
    detailLevel: text("detail_level").notNull().default("summary"),
    raw: jsonb("raw"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    dataIdx: index("orders_data_idx").on(t.data),
    dataNotaIdx: index("orders_data_nota_idx").on(t.dataNota),
  }),
)

// Itens de pedido, extraídos do JSON `raw` de orders. 1 linha por item.
// `data` e denormalizada do pedido p/ filtrar por período sem join.
export const orderItems = pgTable(
  "order_items",
  {
    id: text("id").primaryKey(), // `${olistId}:${indice}`
    olistId: text("olist_id").notNull(),
    sku: text("sku").notNull().default("sem-sku"),
    produtoOlistId: integer("produto_olist_id"),
    descricao: text("descricao").notNull().default(""),
    quantidade: integer("quantidade").notNull().default(1),
    valorUnitario: numeric("valor_unitario", { precision: 14, scale: 2 }).notNull().default("0"),
    custoUnitario: numeric("custo_unitario", { precision: 14, scale: 2 }).notNull().default("0"),
    data: date("data").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    olistIdx: index("order_items_olist_idx").on(t.olistId),
    dataIdx: index("order_items_data_idx").on(t.data),
    skuIdx: index("order_items_sku_idx").on(t.sku),
  }),
)

// Custos reais por pedido vindos da API do Mercado Livre (sale_fee + frete do vendedor).
// Join com orders via olist_id; ml_order_id = raw.ecommerce.numeroPedidoEcommerce.
export const mlOrderCosts = pgTable("ml_order_costs", {
  mlOrderId: text("ml_order_id").primaryKey(),
  olistId: text("olist_id").notNull().unique(),
  saleFee: numeric("sale_fee", { precision: 14, scale: 2 }).notNull().default("0"),
  shippingCost: numeric("shipping_cost", { precision: 14, scale: 2 }).notNull().default("0"),
  listingType: text("listing_type"),
  mlStatus: text("ml_status"),
  raw: jsonb("raw"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
})

// Conciliação Mercado Pago → Olist: liberação do dinheiro (money_release) por
// pedido ML e estado da baixa no contas a receber. 1 linha por pedido Olist;
// é o que torna o job idempotente (não rebaixa o que já foi baixado).
export const mpReleases = pgTable(
  "mp_releases",
  {
    olistId: text("olist_id").primaryKey(),
    mlOrderId: text("ml_order_id").notNull(),
    releaseStatus: text("release_status").notNull().default("unknown"), // released | pending | no_payments | not_found
    releaseDate: timestamp("release_date", { withTimezone: true }),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
    // Detalhamento financeiro do MP (net_received_amount; tarifa = bruto − líquido).
    netAmount: numeric("net_amount", { precision: 14, scale: 2 }),
    feeAmount: numeric("fee_amount", { precision: 14, scale: 2 }),
    // charges_details do MP por pagamento, preservado para auditoria.
    charges: jsonb("charges"),
    receivableId: integer("receivable_id"),
    baixaStatus: text("baixa_status").notNull().default("pending"), // pending | done | already_paid | receivable_not_found | divergence | error
    // 'gross' = legado (baixa pelo bruto, sem tarifa); 'net_fee' = esquema atual
    // (valorPago=líquido + taxa=tarifa + contaDestino + categoria). Separa eras;
    // linhas 'gross' nunca são retocadas.
    baixaScheme: text("baixa_scheme"),
    baixaAt: timestamp("baixa_at", { withTimezone: true }),
    // Carimbo do POST /notas/{id}/lancar-contas (pedidos Full sem conta): garante
    // que a geração de contas da NF acontece no máximo uma vez por pedido.
    contasLancadasAt: timestamp("contas_lancadas_at", { withTimezone: true }),
    lastError: text("last_error"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index("mp_releases_status_idx").on(t.releaseStatus, t.baixaStatus),
  }),
)

// Agregado mensal direto do Mercado Livre para a visão Evolução de produtos.
// Mantém as duas bases lado a lado para a alternância ser instantânea no cliente.
export const mlProductMonthlyMetrics = pgTable(
  "ml_product_monthly_metrics",
  {
    month: date("month").notNull(),
    productKey: text("product_key").notNull(),
    title: text("title").notNull().default(""),
    itemIds: jsonb("item_ids").$type<string[]>().notNull().default([]),
    createdOrders: integer("created_orders").notNull().default(0),
    createdUnits: integer("created_units").notNull().default(0),
    createdRevenue: numeric("created_revenue", { precision: 16, scale: 2 }).notNull().default("0"),
    paidOrders: integer("paid_orders").notNull().default(0),
    paidUnits: integer("paid_units").notNull().default(0),
    paidRevenue: numeric("paid_revenue", { precision: 16, scale: 2 }).notNull().default("0"),
    visits: integer("visits"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.month, t.productKey] }),
    monthIdx: index("ml_product_monthly_metrics_month_idx").on(t.month),
  }),
)

export const mlProductEvolutionSyncState = pgTable("ml_product_evolution_sync_state", {
  id: integer("id").primaryKey().default(1),
  status: text("status").notNull().default("idle"),
  cursorMonth: text("cursor_month"),
  coveredMonths: jsonb("covered_months").$type<string[]>().notNull().default([]),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
})

// Cache de custo de produto, persistente entre cold starts. ref = "id:123" ou "sku:ABC".
export const productCosts = pgTable("product_costs", {
  ref: text("ref").primaryKey(),
  custo: numeric("custo", { precision: 14, scale: 2 }).notNull().default("0"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

// Estado do sync (1 linha, id=1).
export const syncState = pgTable("sync_state", {
  id: integer("id").primaryKey().default(1),
  cursorData: date("cursor_data"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  status: text("status"),
  lastError: text("last_error"),
  ordersSynced: integer("orders_synced").notNull().default(0),
})

// Credencial OAuth da conta Olist (1 linha, id=1). Tokens cifrados em repouso.
export const olistCredentials = pgTable("olist_credentials", {
  id: integer("id").primaryKey().default(1),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token"),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

// Token de usuário do Mercado Livre (escrita em promoções), 1 linha (id=1). Tokens cifrados.
// Só o dash renova (lib/ml-user-token.ts): o refresh do ML é de uso único.
export const mlUserCredentials = pgTable("ml_user_credentials", {
  id: integer("id").primaryKey().default(1),
  mlUserId: text("ml_user_id").notNull(),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token").notNull(),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
  scope: text("scope"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

// Catálogo comercial do Mercado Livre usado pela calculadora e pela extensão.
export const mlItems = pgTable(
  "ml_items",
  {
    itemId: text("item_id").primaryKey(),
    sellerSku: text("seller_sku"),
    title: text("title").notNull().default(""),
    categoryId: text("category_id"),
    listingTypeId: text("listing_type_id"),
    currencyId: text("currency_id").notNull().default("BRL"),
    currentPrice: numeric("current_price", { precision: 16, scale: 2 }),
    status: text("status").notNull().default("unknown"),
    shippingMode: text("shipping_mode"),
    logisticType: text("logistic_type"),
    freeShipping: integer("free_shipping").notNull().default(0),
    raw: jsonb("raw"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    skuIdx: index("ml_items_seller_sku_idx").on(t.sellerSku),
    statusIdx: index("ml_items_status_idx").on(t.status),
  }),
)

export const mlPromotions = pgTable(
  "ml_promotions",
  {
    key: text("key").primaryKey(),
    itemId: text("item_id").notNull(),
    promotionId: text("promotion_id").notNull(),
    offerId: text("offer_id"),
    type: text("type").notNull(),
    status: text("status").notNull().default("unknown"),
    name: text("name").notNull().default(""),
    originalPrice: numeric("original_price", { precision: 16, scale: 2 }),
    candidatePrice: numeric("candidate_price", { precision: 16, scale: 2 }),
    minPrice: numeric("min_price", { precision: 16, scale: 2 }),
    maxPrice: numeric("max_price", { precision: 16, scale: 2 }),
    suggestedPrice: numeric("suggested_price", { precision: 16, scale: 2 }),
    feeReduction: numeric("fee_reduction", { precision: 16, scale: 2 }).notNull().default("0"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    raw: jsonb("raw"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    itemIdx: index("ml_promotions_item_id_idx").on(t.itemId),
    statusIdx: index("ml_promotions_status_idx").on(t.status),
    syncedIdx: index("ml_promotions_synced_at_idx").on(t.syncedAt),
  }),
)

export const pricingSettings = pgTable("pricing_settings", {
  id: integer("id").primaryKey().default(1),
  taxRateBps: integer("tax_rate_bps"),
  adsRateBps: integer("ads_rate_bps").notNull().default(0),
  fixedCost: numeric("fixed_cost", { precision: 16, scale: 2 }).notNull().default("0"),
  minimumMarginBps: integer("minimum_margin_bps"),
  targetMarginBps: integer("target_margin_bps"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

export const pricingOverrides = pgTable("pricing_overrides", {
  key: text("key").primaryKey(),
  scope: text("scope").notNull().default("item"),
  itemId: text("item_id"),
  sellerSku: text("seller_sku"),
  productCost: numeric("product_cost", { precision: 16, scale: 2 }),
  shippingCost: numeric("shipping_cost", { precision: 16, scale: 2 }),
  taxRateBps: integer("tax_rate_bps"),
  adsRateBps: integer("ads_rate_bps"),
  fixedCost: numeric("fixed_cost", { precision: 16, scale: 2 }),
  minimumMarginBps: integer("minimum_margin_bps"),
  targetMarginBps: integer("target_margin_bps"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

export const mlCommercialSyncState = pgTable("ml_commercial_sync_state", {
  id: integer("id").primaryKey().default(1),
  status: text("status").notNull().default("idle"),
  cursor: text("cursor"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  itemsSynced: integer("items_synced").notNull().default(0),
  promotionsSynced: integer("promotions_synced").notNull().default(0),
})

// Conexão com a loja Shopee (linha única). Tokens cifrados com encryptSecret; o refresh
// token é de uso único e rotaciona a cada renovação.
export const shopeeCredentials = pgTable("shopee_credentials", {
  id: integer("id").primaryKey().default(1),
  shopId: text("shop_id").notNull(),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token"),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

// Eventos da carteira Shopee já vistos pela conciliação (lib/shopee-reconcile.ts).
// key: income:<order_sn> | withdrawal:<withdrawal_id> | other:<tipo>:<...>.
export const shopeeWalletEvents = pgTable(
  "shopee_wallet_events",
  {
    key: text("key").primaryKey(),
    kind: text("kind").notNull(), // income | withdrawal | other
    transactionType: text("transaction_type").notNull(),
    orderSn: text("order_sn"),
    withdrawalId: text("withdrawal_id"),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
    fee: numeric("fee", { precision: 14, scale: 2 }).notNull().default("0"),
    txnTime: timestamp("txn_time", { withTimezone: true }).notNull(),
    walletState: text("wallet_state").notNull(), // ready | waiting | cancelled | ignored
    // pending | done | already_paid | receivable_not_found | divergence | error | ignored
    status: text("status").notNull().default("pending"),
    receivableId: integer("receivable_id"),
    caixaSaidaId: integer("caixa_saida_id"),
    caixaEntradaId: integer("caixa_entrada_id"),
    detail: jsonb("detail"),
    raw: jsonb("raw"),
    lastError: text("last_error"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index("shopee_wallet_events_status_idx").on(t.status, t.kind),
  }),
)

// Rascunhos de anúncio do conector (claude.ai): um por SKU × formato × conta dentro de um lote.
// status: rascunho → validado → publicado; bloqueado quando falta algo (ex.: SKU fora da Olist da conta); erro.
export const anuncioRascunhos = pgTable(
  "anuncio_rascunhos",
  {
    id: serial("id").primaryKey(),
    lote: text("lote").notNull(),
    familia: text("familia").notNull(),
    sku: text("sku").notNull(),
    formato: text("formato").notNull(),
    conta: text("conta").notNull(),
    status: text("status").notNull().default("rascunho"),
    ficha: jsonb("ficha").notNull(),
    item: jsonb("item"),
    descricao: text("descricao"),
    motivo: text("motivo"),
    itemId: text("item_id"),
    // Vínculo do anúncio publicado com o produto no Olist Hub (feito pela extensão no navegador).
    // null = ainda não tentado; "vinculado" | "erro".
    hubStatus: text("hub_status"),
    hubMotivo: text("hub_motivo"),
    hubEm: timestamp("hub_em", { withTimezone: true }),
    criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
    atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    unico: uniqueIndex("anuncio_rascunhos_unico").on(t.lote, t.sku, t.formato, t.conta),
    loteIdx: index("anuncio_rascunhos_lote_idx").on(t.lote),
  }),
)
