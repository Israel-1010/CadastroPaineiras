import { type NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase/server"
import { clientIp, getColaboradorId, unauthorized } from "@/lib/auth"
import { ehPj, termoAceito } from "@/lib/aceite"
import { termoPara } from "@/lib/termo"

/** PD-04: registra o aceite da versão atual do termo (com data, IP e aparelho). PJ aceita o termo próprio. */
export async function POST(request: NextRequest) {
  try {
    const colaboradorId = await getColaboradorId()
    if (!colaboradorId) return unauthorized()

    const pj = await ehPj(colaboradorId)
    const { versao } = termoPara(pj)
    const body = await request.json().catch(() => ({}))
    // A tela manda a versão que exibiu: se o termo mudou nesse meio-tempo, o colaborador lê de novo
    if (body?.versao !== versao) {
      return NextResponse.json({ error: "O termo foi atualizado. Leia a nova versão.", versao }, { status: 409 })
    }

    if (!(await termoAceito(colaboradorId, pj))) {
      const { error } = await supabaseAdmin.from("aceites_termo").insert({
        colaborador_id: colaboradorId,
        versao,
        ip: clientIp(request),
        dispositivo: (request.headers.get("user-agent") ?? "").slice(0, 300),
      })
      if (error) throw new Error(error.message)
    }
    return NextResponse.json({ ok: true, versao })
  } catch (error) {
    console.error("[termo] erro ao registrar aceite:", (error as Error).message)
    return NextResponse.json({ error: "Erro ao registrar o aceite" }, { status: 500 })
  }
}
