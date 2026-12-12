# OEM Precificação ML

Extensão interna Chrome/Edge para exibir avaliações de preço e promoção nas telas comerciais do Mercado Livre. O cálculo permanece no OEM Dash; a extensão só lê o DOM, consulta a API protegida e apresenta o resultado.

## Desenvolvimento

```bash
pnpm --filter @oem/ml-pricing-extension test
pnpm --filter @oem/ml-pricing-extension typecheck
pnpm --filter @oem/ml-pricing-extension build
```

Carregue `apps/extension/dist` em `chrome://extensions` com o modo do desenvolvedor ativado. Na página de opções, configure a URL do OEM Dash e a `EXTENSION_API_KEY`.

A build de produção autoriza `https://olist-dash.vercel.app`; para desenvolvimento, `http://localhost` pode ser autorizado sob demanda. Outros domínios exigem uma build com a origem OEM explicitamente declarada no manifesto.

O backend precisa de `DATABASE_URL`, `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `OLIST_SYNC_SECRET` e `EXTENSION_API_KEY`. A chave da extensão deve ser longa, aleatória, diferente do segredo de sincronização e configurada também pelos usuários na página de opções.

## Pacote de produção

```bash
pnpm --filter @oem/ml-pricing-extension package
```

O ZIP é criado em `apps/extension/release/`. O build valida Manifest V3, permissões, ausência de source maps e padrões comuns de segredo.

## Vínculo automático na Olist

Anúncio novo publicado pelo conector de anúncios precisa ser importado e relacionado no Olist Hub, que não tem API pública. A extensão faz isso no navegador de quem está logado na Olist:

- A cada 10 minutos o service worker pergunta ao dash (`/api/extension/hub/pendentes`) se há anúncio publicado sem vínculo. Se houver e o Hub não estiver aberto, abre `hub.olist.com` numa aba em segundo plano e fecha ao terminar.
- O content script do Hub importa cada MLB (`create-import-intention`), relaciona com o produto de **SKU exato** (`relate-product`) e devolve o resultado ao dash (`/api/extension/hub/resultado`). Nunca usa o "relacionar em massa", que cruza pelo título; nunca troca um vínculo existente.
- Sem login na Olist, pausa 2 horas e mostra "!" no ícone.
- Cada Olist (atual e SP) é um login. A integração do ML de cada uma no Hub é mapeada no dash por `HUB_INTEGRACAO_ATUAL` (padrão 10746) e `HUB_INTEGRACAO_SP`.

## Limites de segurança

- Não existe chave embutida no bundle.
- A extensão não altera preços nem adere/remove anúncios de promoções.
- O service worker envia apenas requisições à API OEM configurada.
- As permissões são `storage` e `alarms`; o acesso de rede é limitado aos domínios declarados no manifesto.
- No Olist Hub a extensão só importa anúncio pelo MLB e relaciona produto; a sessão da Olist nunca sai do navegador.
