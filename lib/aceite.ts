// PD-04 (servidor): o colaborador só tira e envia fotos depois de aceitar a versão atual do termo.
// O prestador PJ aceita um termo próprio (TERMO_PJ_VERSAO), sobre a própria foto.
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase/server"
import { termoPara } from "@/lib/termo"

/** Prestador PJ: tem o próprio cadastro como titular (dependência "Titular") */
export async function ehPj(colaboradorId: string) {
  const { data, error } = await supabaseAdmin
    .from("dependentes")
    .select("id")
    .eq("colaborador_id", colaboradorId)
    .eq("dependencia", "Titular")
    .limit(1)
  if (error) throw new Error(error.message)
  return Boolean(data?.length)
}

/** Aceitou a versão atual do termo certo (colaborador ou PJ)? Quem já sabe se é PJ passa `pj` e evita a consulta */
export async function termoAceito(colaboradorId: string, pj?: boolean) {
  const { versao } = termoPara(pj ?? (await ehPj(colaboradorId)))
  const { data, error } = await supabaseAdmin
    .from("aceites_termo")
    .select("id")
    .eq("colaborador_id", colaboradorId)
    .eq("versao", versao)
    .limit(1)
  if (error) throw new Error(error.message)
  return Boolean(data?.length)
}

/** Resposta padrão quando falta o aceite: a tela abre o termo ao receber termo_pendente */
export const termoPendente = () =>
  NextResponse.json(
    { error: "Aceite o termo de consentimento antes de enviar fotos.", termo_pendente: true },
    { status: 403 },
  )
