import { z } from "zod"
import { requireExtensionAuthorization, privateJson } from "@/lib/extension-auth"
import { hasDatabase } from "@/lib/db/client"
import { registrarHub } from "@/lib/anuncios/hub"

export const runtime = "nodejs"

const corpo = z.object({
  id: z.number().int().positive(),
  status: z.enum(["vinculado", "erro"]),
  motivo: z.string().max(500).nullish(),
})

export async function POST(request: Request) {
  const denied = requireExtensionAuthorization(request)
  if (denied) return denied
  if (!hasDatabase()) return privateJson({ ok: false, error: "DATABASE_URL não configurado." }, { status: 503 })
  const parsed = corpo.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return privateJson({ ok: false, error: "Corpo inválido." }, { status: 400 })
  const gravou = await registrarHub(parsed.data)
  if (!gravou) return privateJson({ ok: false, error: "Rascunho não encontrado ou não publicado." }, { status: 404 })
  return privateJson({ ok: true })
}
