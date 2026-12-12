import { requireExtensionAuthorization, privateJson } from "@/lib/extension-auth"
import { hasDatabase } from "@/lib/db/client"
import { integracoesHub, pendentesHub } from "@/lib/anuncios/hub"

export const runtime = "nodejs"

// GET ?integracoes=10746,123: anúncios publicados que ainda falta vincular no Hub, só das
// integrações que esta sessão do Hub enxerga. Sem parâmetro, devolve só a contagem (o service
// worker usa para decidir se abre o Hub).
export async function GET(request: Request) {
  const denied = requireExtensionAuthorization(request)
  if (denied) return denied
  if (!hasDatabase()) return privateJson({ ok: false, error: "DATABASE_URL não configurado." }, { status: 503 })
  const mapa = integracoesHub()
  const param = new URL(request.url).searchParams.get("integracoes")
  if (param == null) {
    const itens = await pendentesHub([...new Set(mapa.values())])
    return privateJson({ ok: true, total: itens.length })
  }
  const ids = param.split(",").map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0)
  const integracoes = ids.filter((id) => mapa.has(id)).map((id) => ({ id, conta: mapa.get(id)! }))
  const naoMapeadas = ids.filter((id) => !mapa.has(id))
  const itens = await pendentesHub(integracoes.map((i) => i.conta))
  return privateJson({ ok: true, integracoes, naoMapeadas, itens })
}
