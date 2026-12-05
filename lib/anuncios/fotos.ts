// Fotos do anúncio: a página sobe cada uma para o Vercel Blob e devolve o link público,
// que é o que o Mercado Livre aceita. Serve para qualquer peça: a ordem das fotos é a do anúncio.

export const MAX_FOTOS = 12
export const TIPOS_FOTO = ["image/jpeg", "image/png", "image/webp"]
export const MAX_FOTO_BYTES = 15 * 1024 * 1024

// anuncios/<SKU>/<nome>.<ext>: o caminho é montado no navegador e conferido aqui no servidor.
const CAMINHO = /^anuncios\/[A-Z0-9-]{2,40}\/[a-z0-9-]{1,24}\.(jpg|png|webp)$/

export function caminhoFotoValido(caminho: string): boolean {
  return CAMINHO.test(caminho)
}

export function normalizarSku(sku: string): string {
  return sku.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "")
}

export function extensaoDoTipo(tipo: string): "jpg" | "png" | "webp" | null {
  if (tipo === "image/jpeg") return "jpg"
  if (tipo === "image/png") return "png"
  if (tipo === "image/webp") return "webp"
  return null
}

// Linha pronta para colar na conversa: os links na ordem em que vão ao anúncio.
export function linhaDeFotos(links: string[]): string {
  return "Fotos (na ordem): " + (links.length ? links.map((u, i) => `${i + 1} ${u}`).join(" · ") : "<links>")
}
