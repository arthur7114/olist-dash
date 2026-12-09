"use client"

import { useRef, useState, type DragEvent } from "react"
import { upload } from "@vercel/blob/client"
import { ArrowLeft, ArrowRight, Check, Copy, ImageUp, LoaderCircle, TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { extensaoDoTipo, linhaDeFotos, MAX_FOTO_BYTES, MAX_FOTOS, normalizarSku } from "@/lib/anuncios/fotos"

type Foto = {
  id: string
  previa: string
  fase: "subindo" | "pronto" | "erro"
  pct: number
  url?: string
  msg?: string
}

let seq = 0
const novoId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`

export function FotosUploader({ chave, skuInicial }: { chave: string; skuInicial: string }) {
  const [sku, setSku] = useState(normalizarSku(skuInicial))
  const [fotos, setFotos] = useState<Foto[]>([])
  const [aviso, setAviso] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [sobre, setSobre] = useState(false)
  const entrada = useRef<HTMLInputElement>(null)

  const atualizar = (id: string, mud: Partial<Foto>) => setFotos((fs) => fs.map((f) => (f.id === id ? { ...f, ...mud } : f)))

  async function subirUma(foto: Foto, arquivo: File, ext: string) {
    try {
      const blob = await upload(`anuncios/${sku}/${foto.id}.${ext}`, arquivo, {
        access: "public",
        handleUploadUrl: "/api/anuncios/fotos",
        clientPayload: chave,
        onUploadProgress: ({ percentage }) => atualizar(foto.id, { pct: Math.round(percentage) }),
      })
      atualizar(foto.id, { fase: "pronto", url: blob.url, pct: 100 })
    } catch (e) {
      const motivo = e instanceof Error ? e.message.replace(/^Vercel Blob:\s*/, "") : ""
      atualizar(foto.id, { fase: "erro", msg: `Não consegui subir. Remova e tente de novo.${motivo ? ` (${motivo})` : ""}` })
    }
  }

  function adicionar(arquivos: FileList | File[]) {
    setAviso(null)
    const lista = Array.from(arquivos)
    const vagas = MAX_FOTOS - fotos.length
    if (lista.length > vagas) setAviso(`O anúncio aceita até ${MAX_FOTOS} fotos; entraram só ${Math.max(0, vagas)}.`)
    const novas: Array<[Foto, File, string]> = []
    for (const arquivo of lista.slice(0, Math.max(0, vagas))) {
      const ext = extensaoDoTipo(arquivo.type)
      const base = { id: novoId(), previa: URL.createObjectURL(arquivo), pct: 0 }
      if (!ext) novas.push([{ ...base, fase: "erro", msg: "Use JPG, PNG ou WEBP." }, arquivo, ""])
      else if (arquivo.size > MAX_FOTO_BYTES) novas.push([{ ...base, fase: "erro", msg: "Foto maior que 15 MB." }, arquivo, ""])
      else novas.push([{ ...base, fase: "subindo" }, arquivo, ext])
    }
    setFotos((fs) => [...fs, ...novas.map(([f]) => f)])
    for (const [f, arquivo, ext] of novas) if (f.fase === "subindo") void subirUma(f, arquivo, ext)
  }

  function remover(id: string) {
    setFotos((fs) => {
      const f = fs.find((x) => x.id === id)
      if (f) URL.revokeObjectURL(f.previa)
      return fs.filter((x) => x.id !== id)
    })
  }

  function mover(i: number, delta: number) {
    setFotos((fs) => {
      const j = i + delta
      if (j < 0 || j >= fs.length) return fs
      const nova = [...fs]
      ;[nova[i], nova[j]] = [nova[j], nova[i]]
      return nova
    })
  }

  const links = fotos.filter((f) => f.fase === "pronto" && f.url).map((f) => f.url!)
  const subindo = fotos.some((f) => f.fase === "subindo")
  const linha = linhaDeFotos(links)

  async function copiar() {
    await navigator.clipboard.writeText(`SKU: ${sku}\n${linha}`)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }

  function trocarSku(valor: string) {
    const novo = normalizarSku(valor)
    if (novo !== sku && fotos.length) {
      fotos.forEach((f) => URL.revokeObjectURL(f.previa))
      setFotos([])
    }
    setSku(novo)
  }

  function soltar(e: DragEvent) {
    e.preventDefault()
    setSobre(false)
    if (skuOk && e.dataTransfer.files?.length) adicionar(e.dataTransfer.files)
  }

  const skuOk = sku.length >= 2
  const cheio = fotos.length >= MAX_FOTOS

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor="sku">SKU do produto</Label>
        <Input id="sku" value={sku} onChange={(e) => trocarSku(e.target.value)} placeholder="Ex.: SW0888" className="max-w-xs font-mono uppercase" autoComplete="off" />
        {!skuOk && <p className="text-xs text-muted-foreground">Escreva o SKU para liberar as fotos.</p>}
      </div>

      <button
        type="button"
        disabled={!skuOk || cheio}
        onClick={() => entrada.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          if (skuOk && !cheio) setSobre(true)
        }}
        onDragLeave={() => setSobre(false)}
        onDrop={soltar}
        className={cn(
          "flex min-h-36 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-4 text-center text-sm text-muted-foreground transition-colors",
          skuOk && !cheio && "hover:border-primary hover:text-foreground",
          sobre && "border-primary bg-primary/5",
          (!skuOk || cheio) && "cursor-not-allowed opacity-60",
        )}
      >
        <ImageUp className="h-6 w-6" />
        {cheio ? `Chegou ao limite de ${MAX_FOTOS} fotos.` : "Solte as fotos aqui (pode ser várias de uma vez) ou clique para escolher"}
        <span className="text-xs">A ordem das fotos é a do anúncio: a primeira é a capa.</span>
      </button>
      <input
        ref={entrada}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) adicionar(e.target.files)
          e.target.value = ""
        }}
      />
      {aviso && <p className="text-xs text-destructive">{aviso}</p>}

      {fotos.length > 0 && (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {fotos.map((f, i) => (
            <li key={f.id} className={cn("flex flex-col gap-1.5 rounded-lg border border-border bg-card p-2", f.fase === "erro" && "border-destructive")}>
              <div className="relative aspect-square overflow-hidden rounded-md bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.previa} alt={`Foto ${i + 1}`} className="absolute inset-0 h-full w-full object-contain" />
                <span className="absolute left-1.5 top-1.5 rounded bg-background/90 px-1.5 py-0.5 font-mono text-xs text-foreground">{i === 0 ? "1 · capa" : i + 1}</span>
                {f.fase === "subindo" && (
                  <span className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-center gap-1.5 rounded bg-background/90 py-1 text-xs text-foreground">
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> {f.pct}%
                  </span>
                )}
                {f.fase === "pronto" && <Check className="absolute bottom-1.5 right-1.5 h-5 w-5 rounded-full bg-primary p-0.5 text-primary-foreground" />}
              </div>
              {f.fase === "erro" && (
                <p className="flex items-start gap-1 text-xs text-destructive">
                  <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" /> {f.msg}
                </p>
              )}
              <div className="flex items-center justify-between">
                <div className="flex">
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => mover(i, -1)} disabled={i === 0} aria-label="Mover para antes">
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => mover(i, 1)} disabled={i === fotos.length - 1} aria-label="Mover para depois">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => remover(f.id)} disabled={f.fase === "subindo"} aria-label="Remover foto">
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-foreground">
            Linha para colar na conversa <span className="text-muted-foreground">({links.length} {links.length === 1 ? "foto" : "fotos"})</span>
          </p>
          <Button type="button" size="sm" onClick={copiar} disabled={!skuOk || links.length === 0 || subindo}>
            {copiado ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copiado ? "Copiado" : "Copiar"}
          </Button>
        </div>
        <pre className="whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-muted-foreground">{`SKU: ${sku || "<SKU>"}\n${linha}`}</pre>
        {subindo && <p className="text-xs text-muted-foreground">Espere terminar de subir para copiar.</p>}
      </div>
    </div>
  )
}
