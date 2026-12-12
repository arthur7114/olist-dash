import { extensionConfigSchema, type ExtensionConfig } from "@oem/contracts"
import { isAllowedApiRequest } from "./request-policy"
import type { ExtensionMessage, ExtensionReply } from "./types"

const DEFAULT_CONFIG: ExtensionConfig = { apiBaseUrl: "https://olist-dash.vercel.app", apiKey: "" }

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse: (response: ExtensionReply) => void) => {
  if (message.type === "oem:hub-done") {
    void hubTerminou(sender.tab?.id, message.resumo).then(() => sendResponse({ ok: true, data: null }))
    return true
  }
  void handleMessage(message).then(sendResponse)
  return true
})

// Vínculo na Olist: a cada 10 min pergunta ao dash se há anúncio publicado sem vínculo e, se houver,
// abre o Hub numa aba em segundo plano. O content script do Hub faz o trabalho e avisa ao terminar.
const ALARME_HUB = "oem-hub"
const HUB_URL = "https://hub.olist.com/anuncios"
const PAUSA_SEM_LOGIN_MS = 2 * 60 * 60 * 1000

chrome.runtime.onInstalled.addListener(() => void agendarHub())
chrome.runtime.onStartup.addListener(() => void agendarHub())
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARME_HUB) void verificarHub()
})

async function agendarHub() {
  await chrome.alarms.create(ALARME_HUB, { periodInMinutes: 10, delayInMinutes: 1 })
}

async function verificarHub() {
  try {
    const config = await getConfig()
    if (!config.apiKey) return
    const { hubSemLoginAte = 0 } = await chrome.storage.local.get("hubSemLoginAte")
    if (Date.now() < Number(hubSemLoginAte)) return
    // Aba que abrimos e não terminou (o Hub caiu na tela de login): fecha e pausa.
    const { hubAbaAberta } = await chrome.storage.session.get("hubAbaAberta")
    if (hubAbaAberta != null) {
      await chrome.storage.session.remove("hubAbaAberta")
      await chrome.tabs.remove(Number(hubAbaAberta)).catch(() => undefined)
      await hubTerminou(undefined, "faça login na Olist")
      return
    }
    const r = await handleMessage({ type: "oem:request", path: "/api/extension/hub/pendentes" })
    if (!r.ok || !((r.data as { total?: number }).total ?? 0)) return
    // Hub já aberto por alguém: o content script daquela aba roda sozinho a cada 10 min.
    if ((await chrome.tabs.query({ url: "https://hub.olist.com/*" })).length) return
    const tab = await chrome.tabs.create({ url: HUB_URL, active: false })
    if (tab.id != null) await chrome.storage.session.set({ hubAbaAberta: tab.id })
  } catch {
    /* tenta de novo no próximo alarme */
  }
}

async function hubTerminou(tabId: number | undefined, resumo: string) {
  if (resumo === "faça login na Olist") {
    await chrome.storage.local.set({ hubSemLoginAte: Date.now() + PAUSA_SEM_LOGIN_MS })
    await chrome.action.setBadgeText({ text: "!" })
    await chrome.action.setTitle({ title: "OEM: faça login na Olist para vincular os anúncios novos" })
  } else {
    await chrome.storage.local.remove("hubSemLoginAte")
    await chrome.action.setBadgeText({ text: "" })
    await chrome.action.setTitle({ title: `OEM · Olist: ${resumo}` })
  }
  const { hubAbaAberta } = await chrome.storage.session.get("hubAbaAberta")
  if (tabId != null && tabId === hubAbaAberta) {
    await chrome.storage.session.remove("hubAbaAberta")
    await chrome.tabs.remove(tabId).catch(() => undefined)
  }
}

async function handleMessage(message: ExtensionMessage): Promise<ExtensionReply> {
  try {
    if (message.type === "oem:get-config") return { ok: true, data: await getConfig() }
    if (message.type === "oem:save-config") {
      const config = extensionConfigSchema.parse(message.config)
      await chrome.storage.local.set({ oemConfig: config })
      return { ok: true, data: config }
    }
    if (message.type === "oem:request") {
      const config = await getConfig()
      if (!config.apiKey) throw new Error("Configure a chave da extensão.")
      const method = message.init?.method?.toUpperCase() ?? "GET"
      if (!isAllowedApiRequest(message.path, method)) throw new Error("Requisição não permitida pela extensão.")
      const response = await fetch(new URL(message.path, config.apiBaseUrl), {
        method,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: message.init?.body == null ? undefined : JSON.stringify(message.init.body),
        cache: "no-store",
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok === false) throw new Error(data.error ?? `API retornou ${response.status}.`)
      return { ok: true, data }
    }
    return { ok: false, error: "Mensagem desconhecida." }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function getConfig(): Promise<ExtensionConfig> {
  const stored = await chrome.storage.local.get("oemConfig")
  const parsed = extensionConfigSchema.safeParse(stored.oemConfig)
  return parsed.success ? parsed.data : DEFAULT_CONFIG
}
