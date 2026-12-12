// Content script do Olist Hub: pega a fila do dash e vincula cada anúncio com a sessão aberta.
// Nada sai do navegador além do resultado (id do rascunho, vinculado/erro, motivo).

import { HUB_BFF, lerIntegracoes, vincularUm, type HubFetch, type Pendente, type Resultado } from "./hub-sync"
import type { ExtensionReply } from "./types"

const INTERVALO_MS = 10 * 60 * 1000
const TRAVA = "oem-hub-sync-em"

type Fila = { integracoes: { id: number; conta: string }[]; naoMapeadas: number[]; itens: Pendente[] }

void rodada()
setInterval(() => void rodada(), INTERVALO_MS)

function tokenDaSessao(): string | null {
  for (const store of [sessionStorage, localStorage]) {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (!k?.startsWith("oidc.user:")) continue
      try {
        const v = JSON.parse(store.getItem(k) ?? "null")
        if (v?.access_token && (!v.expires_at || v.expires_at * 1000 > Date.now())) return v.access_token
      } catch {
        /* chave de outro formato */
      }
    }
  }
  return null
}

const hubFetch: HubFetch = async (path, init) => {
  const token = tokenDaSessao()
  if (!token) throw new Error("sessão do Hub expirada")
  const r = await fetch(`${HUB_BFF}${path}`, {
    method: init?.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
    body: init?.body == null ? undefined : JSON.stringify(init.body),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`Hub respondeu ${r.status} em ${path.split("?")[0]}`)
  return data
}

function dash<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  return chrome.runtime.sendMessage({ type: "oem:request", path, init }).then((r: ExtensionReply<T>) => {
    if (!r.ok) throw new Error(r.error)
    return r.data
  })
}

async function rodada() {
  const ultima = Number(sessionStorage.getItem(TRAVA) ?? 0)
  if (Date.now() - ultima < 2 * 60 * 1000) return
  sessionStorage.setItem(TRAVA, String(Date.now()))
  let resumo = "sem pendências"
  try {
    await esperarSessao()
    if (!tokenDaSessao()) {
      resumo = "faça login na Olist"
      return
    }
    const integracoes = await lerIntegracoes(hubFetch)
    if (!integracoes.length) {
      resumo = "nenhuma integração no Hub"
      return
    }
    const fila = await dash<Fila>(`/api/extension/hub/pendentes?integracoes=${integracoes.map((i) => i.id).join(",")}`)
    if (!fila.itens.length) return
    selo(`OEM: vinculando ${fila.itens.length} anúncio(s) na Olist…`)
    const resultados: Resultado[] = []
    for (const p of fila.itens) {
      const mapa = fila.integracoes.find((i) => i.conta === p.conta)
      const integ = mapa && integracoes.find((i) => i.id === mapa.id)
      if (!integ) continue
      const r = await vincularUm(p, integ, { hub: hubFetch })
      resultados.push(r)
      await dash("/api/extension/hub/resultado", { method: "POST", body: r }).catch(() => undefined)
    }
    const ok = resultados.filter((r) => r.status === "vinculado").length
    const erros = resultados.length - ok
    resumo = `${ok} vinculado(s)${erros ? `, ${erros} com erro` : ""}`
    selo(`OEM: ${resumo} na Olist.`, 8_000)
  } catch (e) {
    resumo = e instanceof Error ? e.message : String(e)
    selo(`OEM: vínculo na Olist falhou (${resumo}).`, 10_000)
  } finally {
    void chrome.runtime.sendMessage({ type: "oem:hub-done", resumo }).catch(() => undefined)
  }
}

// O Hub grava a sessão depois de carregar; espera alguns segundos antes de desistir.
async function esperarSessao() {
  for (let i = 0; i < 10 && !tokenDaSessao(); i++) await new Promise((r) => setTimeout(r, 1_000))
}

function selo(texto: string, someEm?: number) {
  let el = document.getElementById("oem-hub-selo")
  if (!el) {
    el = document.createElement("div")
    el.id = "oem-hub-selo"
    el.setAttribute(
      "style",
      "position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#06181C;color:#F4F6F7;font:13px/1.4 Inter,system-ui,sans-serif;padding:10px 14px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.25)",
    )
    document.body.append(el)
  }
  el.textContent = texto
  if (someEm) setTimeout(() => el?.remove(), someEm)
}
