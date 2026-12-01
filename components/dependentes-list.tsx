"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Calendar, Award as IdCard, Users, Send, Loader2, CheckCircle2, AlertCircle, ShieldCheck, DoorOpen } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { NovoDependenteModal } from "@/components/novo-dependente-modal"
import { PhotoUpload } from "@/components/photo-upload"
import { TermoModal } from "@/components/termo-modal"
import { GENERO_NAO_INFORMADO, dependenciaLabel, ehTitular, normalizeDependencia, type Dependente } from "@/lib/types"
import { ORIENTACAO_FOTO } from "@/lib/mensagens"

type EstadoEnvio = { status: "enviando" | "ok" | "erro"; mensagem?: string }

interface DependentesListProps {
  dependentes: Dependente[]
  colaboradorId: string
  /** PD-04: aceite da versão atual do termo de consentimento */
  termoAceito: boolean
  /** Prestador PJ: o próprio cadastro é o titular; a tela fala em "sua foto" */
  pj?: boolean
}

export function DependentesList({ dependentes: initialDependentes, colaboradorId, termoAceito, pj = false }: DependentesListProps) {
  const [dependentes, setDependentes] = useState(initialDependentes)
  const [isNewModalOpen, setIsNewModalOpen] = useState(false)
  // Sem aceite: câmera, galeria e envio bloqueados; o termo abre sozinho na primeira vez
  const [aceito, setAceito] = useState(termoAceito)
  const [termoAberto, setTermoAberto] = useState(!termoAceito && initialDependentes.length > 0)
  // Situação do envio às catracas, por dependente
  const [envio, setEnvio] = useState<Record<string, EstadoEnvio>>({})
  // Foto nova escolhida e ainda não enviada, por dependente
  const [pendente, setPendente] = useState<Record<string, string>>({})

  // Foto escolhida e não enviada se perde ao atualizar/fechar a página: o navegador pergunta antes
  const temPendente = Object.keys(pendente).length > 0
  useEffect(() => {
    if (!temPendente) return
    const aviso = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", aviso)
    return () => window.removeEventListener("beforeunload", aviso)
  }, [temPendente])

  const formatDateTime = (iso: string) => {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ""
    return d
      .toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
      .replace(", ", " às ")
  }

  const getInitials = (name: string) =>
    name
      .trim()
      .split(/\s+/)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2)

  // pills com identidade do clube
  const getDependenciaClass = (dependencia: string) => {
    const d = normalizeDependencia(dependencia)
    if (["Filho", "Filha", "Enteado"].includes(d)) return "bg-[var(--accent)] text-[var(--accent-foreground)] border border-transparent"
    if (["Conjuge", "Companheiro", "Esposa", "Esposo"].includes(d)) return "bg-[var(--secondary)] text-[var(--accent-foreground)] border border-[var(--border)]"
    return "bg-[var(--secondary)] text-[var(--accent-foreground)] border border-[var(--border)]"
  }

  const getGeneroClass = (genero: string) => {
    const g = String(genero ?? "").toLowerCase()
    if (g === "feminino") return "bg-[var(--secondary)] text-[var(--accent-foreground)] border border-[var(--border)]"
    if (g === "masculino") return "bg-[var(--secondary)] text-[var(--accent-foreground)] border border-[var(--border)]"
    return "bg-[var(--secondary)] text-[var(--accent-foreground)] border border-[var(--border)]"
  }

  const setEnvioDe = (id: string, estado: EstadoEnvio) => setEnvio((prev) => ({ ...prev, [id]: estado }))

  /**
   * Foto nova tirada ou escolhida (já no S3): mostra no cartão e já envia às catracas.
   * Se o envio não completar (sem conexão, termo novo), ela fica pendente e o botão permite tentar de novo.
   */
  const handleNovaFoto = (dependente: Dependente, fotoUrl: string) => {
    setPendente((prev) => ({ ...prev, [dependente.id]: fotoUrl }))
    void handleEnviar(dependente, fotoUrl)
  }

  const descartarPendente = (id: string) =>
    setPendente((prev) => {
      const { [id]: _, ...resto } = prev
      return resto
    })

  /**
   * Envia às catracas a foto nova (se houver) ou reenvia a já salva.
   * O servidor só grava a foto nova se o facial aceitar e registra o resultado em foto_aceita.
   */
  const handleEnviar = async (dependente: Dependente, fotoNova: string | undefined = pendente[dependente.id]) => {
    setEnvioDe(dependente.id, { status: "enviando" })
    const resp = await fetch(`/api/dependentes/${dependente.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fotoNova ? { foto_url: fotoNova } : {}),
    }).catch(() => null)
    const json = await resp?.json().catch(() => ({}))
    if (json?.termo_pendente) {
      // Termo novo ou aceite não registrado: pede o aceite e mantém a foto escolhida
      setEnvio((prev) => {
        const { [dependente.id]: _, ...resto } = prev
        return resto
      })
      setAceito(false)
      setTermoAberto(true)
      return
    }
    if (json?.passou_facial_em) {
      // Passou pelo facial enquanto a tela estava aberta: trava o cartão e descarta a foto escolhida
      descartarPendente(dependente.id)
      setEnvio((prev) => {
        const { [dependente.id]: _, ...resto } = prev
        return resto
      })
      handleSaveDependente({ ...dependente, passou_facial_em: json.passou_facial_em })
      return
    }
    if (json?.dependente) handleSaveDependente({ ...dependente, ...json.dependente })
    if (!resp?.ok) {
      // Recusada: a foto não vale mais para envio (fica só no histórico do admin), então é preciso tirar outra
      if (json?.descartada) descartarPendente(dependente.id)
      const mensagem =
        resp?.status === 401
          ? "Sessão expirada. Faça login novamente."
          : json?.error || "Não foi possível enviar a foto (erro de conexão). Tente novamente."
      return setEnvioDe(dependente.id, { status: "erro", mensagem })
    }
    descartarPendente(dependente.id)
    // Mesma confirmação dos acessos seguintes: com data e hora do envio (registradas pelo servidor)
    const enviadaEm = json?.dependente?.foto_enviada_em
    setEnvioDe(dependente.id, {
      status: "ok",
      mensagem: `Foto enviada às catracas${enviadaEm ? ` em ${formatDateTime(enviadaEm)}` : ""}`,
    })
  }

  const handleSaveDependente = (updatedDependente: Dependente) => {
    setDependentes((prev) => prev.map((dep) => (dep.id === updatedDependente.id ? updatedDependente : dep)))
  }

  const handleAddDependente = (novoDependente: Dependente) => {
    setDependentes((prev) => [...prev, novoDependente])
  }

  const handleOpenNewModal = () => setIsNewModalOpen(true)

  // PJ: o próprio cadastro (titular) vem primeiro e o título fala em "sua foto"
  const lista = [...dependentes].sort((a, b) => Number(ehTitular(b)) - Number(ehTitular(a)))
  const titulo = pj ? (dependentes.length > 1 ? "Fotos" : "Sua foto") : "Dependentes"
  const subtitulo = pj
    ? dependentes.length > 1
      ? `Você e ${dependentes.length - 1} dependente${dependentes.length > 2 ? "s" : ""}`
      : "Tire ou escolha uma foto do seu rosto para entrar na festa pelo reconhecimento facial"
    : dependentes.length === 0
      ? "Nenhum dependente cadastrado"
      : `${dependentes.length} dependente${dependentes.length > 1 ? "s" : ""} cadastrado${dependentes.length > 1 ? "s" : ""}`

  return (
    <div className="space-y-6">
      {/* Cabeçalho da seção */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-[var(--color-foreground)] tracking-tight">{titulo}</h2>
          <p className="text-sm text-[var(--muted-foreground)]">{subtitulo}</p>
        </div>
      </div>

      {!aceito && dependentes.length > 0 && (
        <Alert className="border-amber-300 bg-amber-50">
          <ShieldCheck className="h-4 w-4 text-amber-700" />
          <AlertDescription className="flex flex-col gap-2 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
            <span>Antes de tirar e enviar as fotos, leia e aceite o termo de consentimento.</span>
            <Button size="sm" onClick={() => setTermoAberto(true)} className="bg-[var(--primary)] text-white hover:opacity-90">
              Ler e aceitar
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <TermoModal open={termoAberto} onOpenChange={setTermoAberto} onAceito={() => setAceito(true)} pj={pj} />

      {/* Estado vazio */}
      {dependentes.length === 0 ? (
        <Card className="rounded-2xl border-[var(--border)] bg-white text-center shadow-sm">
          <CardContent className="py-12">
            <Users className="w-16 h-16 text-[var(--border)] mx-auto mb-4" />
            <h3 className="text-lg font-medium text-[var(--color-foreground)] mb-2">Nenhum dependente cadastrado</h3>
            <p className="text-[var(--muted-foreground)] mb-6">Comece adicionando informações dos seus dependentes</p>
           
          </CardContent>
        </Card>
      ) : (
        // Grid responsivo
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {lista.map((dependente) => (
            <Card
              key={dependente.id}
              className="rounded-2xl border-[var(--border)] hover:shadow-[0_16px_36px_-14px_rgba(236,0,139,.25)] transition-shadow bg-white"
            >
              <CardHeader className="pb-3">
                <div className="flex items-center gap-4">
                  <Avatar className="w-20 h-20 shrink-0 ring-2 ring-[var(--accent)]">
                    <AvatarImage
                      src={pendente[dependente.id] || dependente.foto_url || "/placeholder.svg"}
                      alt={dependente.nome_completo}
                      className="object-cover"
                    />
                    <AvatarFallback className="bg-[var(--secondary)] text-[var(--primary)] text-xl font-semibold">
                      {getInitials(dependente.nome_completo)}
                    </AvatarFallback>
                  </Avatar>

                  <div className="min-w-0 flex-1">
                    <CardTitle className="text-base sm:text-lg leading-tight break-words">
                      {dependente.nome_completo}
                    </CardTitle>

                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge className={getDependenciaClass(dependente.dependencia)}>{ehTitular(dependente) ? "Você" : dependenciaLabel(dependente.dependencia, dependente.genero)}</Badge>
                      {dependente.genero && dependente.genero !== GENERO_NAO_INFORMADO && (
                        <Badge variant="outline" className={getGeneroClass(dependente.genero)}>
                          {dependente.genero}
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3">
                <div className="flex items-center gap-2 text-sm text-[var(--accent-foreground)]">
                  <IdCard className="w-4 h-4 text-[var(--primary)]" />
                  {/* CPF e nascimento já chegam mascarados do servidor (PD-01) */}
                  <span className="truncate">CPF: {dependente.cpf}</span>
                </div>

                {/* PJ sem nascimento na planilha: o servidor manda vazio */}
                {dependente.data_nascimento && (
                  <div className="flex items-center gap-2 text-sm text-[var(--accent-foreground)]">
                    <Calendar className="w-4 h-4 text-[var(--primary)]" />
                    <span className="truncate">Nascimento: {dependente.data_nascimento}</span>
                  </div>
                )}

                <div className="pt-2 space-y-2">
                  {/* Já passou pelo facial com a foto atual: sem câmera, galeria nem envio */}
                  {dependente.passou_facial_em ? (
                    <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
                      <DoorOpen className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-medium">Passou pelo facial em {formatDateTime(dependente.passou_facial_em)}</p>
                        <p className="text-green-700">A foto já foi usada na entrada e não pode mais ser trocada.</p>
                      </div>
                    </div>
                  ) : (
                  <>
                  {dependente.foto_url || pendente[dependente.id] ? (
                    <p className="text-xs text-[var(--muted-foreground)]">Trocar foto (a nova vai direto para as catracas):</p>
                  ) : (
                    <p className="text-xs text-amber-600">
                      Sem foto. Tire ou escolha uma foto {ehTitular(dependente) ? "do seu rosto" : "do dependente"}; ela vai direto
                      para as catracas:
                    </p>
                  )}
                  <PhotoUpload
                    variant="buttons"
                    disabled={!aceito || envio[dependente.id]?.status === "enviando"}
                    userName={dependente.nome_completo}
                    confirmLabel="Enviar esta foto"
                    onPhotoChange={(url) => url && handleNovaFoto(dependente, url)}
                  />

                  {(() => {
                    const estado = envio[dependente.id]?.status
                    const fotoPendente = Boolean(pendente[dependente.id])
                    // Enviada pelo próprio colaborador e aceita: botão verde até ele trocar a foto
                    if (
                      !pendente[dependente.id] &&
                      dependente.foto_aceita === true &&
                      dependente.foto_enviada_por === "colaborador"
                    ) {
                      return (
                        <Button disabled className="w-full bg-green-600 text-white disabled:opacity-100">
                          <CheckCircle2 className="w-4 h-4 mr-2" /> Foto enviada
                        </Button>
                      )
                    }
                    // Sem foto nenhuma: a foto tirada ou escolhida já é enviada, não há botão
                    if (!fotoPendente && !dependente.foto_url) return null
                    // Foto nova que não chegou às catracas (sem conexão, termo novo) ou foto já salva
                    // (inclusive enviada pela carga do admin): pode enviar
                    return (
                      <Button
                        className="w-full bg-[var(--primary)] text-white hover:opacity-90"
                        onClick={() => handleEnviar(dependente)}
                        disabled={!aceito || estado === "enviando"}
                      >
                        {estado === "enviando" ? (
                          <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Enviando às catracas...</>
                        ) : fotoPendente && estado === "erro" ? (
                          <><Send className="w-4 h-4 mr-2" /> Tentar enviar de novo</>
                        ) : (
                          <><Send className="w-4 h-4 mr-2" /> Enviar foto</>
                        )}
                      </Button>
                    )
                  })()}

                  {/* Foto nova parada nesta tela (ex.: termo novo para aceitar): some ao atualizar se não for enviada */}
                  {pendente[dependente.id] && !envio[dependente.id] && (
                    <p className="flex items-start gap-1.5 text-sm text-amber-700">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      Foto nova ainda não enviada. Clique em &quot;Enviar foto&quot;: ela só fica salva se a catraca aceitar.
                    </p>
                  )}

                  {/* Sucesso só quando o próprio colaborador enviou (a carga do admin não mostra aviso);
                      some quando há resultado novo nesta tela */}
                  {!envio[dependente.id] &&
                    !pendente[dependente.id] &&
                    dependente.foto_aceita === true &&
                    dependente.foto_enviada_por === "colaborador" && (
                    <p className="flex items-center gap-1.5 text-sm text-green-700">
                      <CheckCircle2 className="w-4 h-4 shrink-0" /> Foto enviada às catracas
                      {dependente.foto_enviada_em ? ` em ${formatDateTime(dependente.foto_enviada_em)}` : ""}
                    </p>
                  )}
                  {!envio[dependente.id] && !pendente[dependente.id] && dependente.foto_aceita === false && (
                    <p className="flex items-start gap-1.5 text-sm text-red-600">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      {/* Sem foto salva (a primeira foto foi recusada): não há o que reenviar */}
                      {dependente.foto_url
                        ? `A catraca recusou o último envio. ${ORIENTACAO_FOTO} Envie de novo ou tire outra foto.`
                        : `A catraca recusou a foto enviada. ${ORIENTACAO_FOTO} Tire outra foto.`}
                    </p>
                  )}
                  {envio[dependente.id]?.status === "ok" && (
                    <p className="flex items-center gap-1.5 text-sm text-green-700">
                      <CheckCircle2 className="w-4 h-4 shrink-0" /> {envio[dependente.id].mensagem}
                    </p>
                  )}
                  {envio[dependente.id]?.status === "erro" && (
                    <p className="flex items-start gap-1.5 text-sm text-red-600">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {envio[dependente.id].mensagem}
                    </p>
                  )}
                  </>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Modal de novo dependente */}
      <NovoDependenteModal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        onSave={handleAddDependente}
        colaboradorId={colaboradorId}
      />
    </div>
  )
}
