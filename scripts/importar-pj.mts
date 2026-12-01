// Importa os prestadores PJ de uma planilha (colunas Nome e CPF) para que façam login e tirem a própria foto.
//
// Cada PJ vira:
//   - um colaborador com RE = 5 primeiros dígitos do CPF (é o que ele digita no campo RE do login);
//   - um "dependente" dele mesmo, com parentesco "Titular", sexo "Não informado" e nascimento não informado
//     (a planilha não tem esses dados e o banco exige os campos; o RH pode completar em Gerenciar Dependentes).
//
// Uso (na raiz do projeto, com o .env.local):
//   npx tsx scripts/importar-pj.mts pj.xlsx            -> só simula e mostra o que faria
//   npx tsx scripts/importar-pj.mts pj.xlsx --gravar   -> grava no banco
//
// Pode rodar de novo: quem já foi importado é pulado. CPF inválido, CPF que já é dependente de outra pessoa
// e RE que já pertence a outro colaborador são pulados e listados para o RH conferir.
import { readFileSync } from "node:fs"
import ExcelJS from "exceljs"
import { createClient } from "@supabase/supabase-js"
import { isValidCPF, onlyDigits } from "../lib/cpf"
import { GENERO_NAO_INFORMADO, NASCIMENTO_NAO_INFORMADO } from "../lib/types"

for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}

const arquivo = process.argv[2]
const gravar = process.argv.includes("--gravar")
if (!arquivo || arquivo.startsWith("--")) {
  console.error("Uso: npx tsx scripts/importar-pj.mts <planilha.xlsx> [--gravar]")
  process.exit(1)
}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
})

const texto = (v: unknown): string => {
  if (v && typeof v === "object") {
    const o = v as { text?: unknown; result?: unknown; richText?: Array<{ text: string }> }
    if (o.richText) return o.richText.map((r) => r.text).join("")
    return String(o.text ?? o.result ?? "")
  }
  return String(v ?? "")
}
const nomeLimpo = (v: unknown) => texto(v).replace(/\s+/g, " ").trim().toLocaleUpperCase("pt-BR")
const cpf11 = (v: unknown) => onlyDigits(texto(v)).padStart(11, "0")
const mascarar = (cpf: string) => `***.${cpf.slice(3, 6)}.***-**`

// ---- Planilha: acha a linha de cabeçalho com "nome" e "cpf" -------------------------------------------
const wb = new ExcelJS.Workbook()
await wb.xlsx.readFile(arquivo)
const ws = wb.worksheets[0]
let colNome = 0
let colCpf = 0
let linhaCabecalho = 0
ws.eachRow((row, n) => {
  if (linhaCabecalho) return
  row.eachCell((c, i) => {
    const t = texto(c.value).trim().toLowerCase()
    if (t === "nome" || t.startsWith("nome ")) colNome = i
    if (t === "cpf") colCpf = i
  })
  if (colNome && colCpf) linhaCabecalho = n
})
if (!linhaCabecalho) {
  console.error("Não achei as colunas Nome e CPF na primeira aba da planilha.")
  process.exit(1)
}

type Linha = { linha: number; nome: string; cpf: string }
const linhas: Linha[] = []
ws.eachRow((row, n) => {
  if (n <= linhaCabecalho) return
  const nome = nomeLimpo(row.getCell(colNome).value)
  const cpfBruto = texto(row.getCell(colCpf).value).trim()
  if (!nome && !cpfBruto) return
  linhas.push({ linha: n, nome, cpf: cpf11(cpfBruto) })
})

// ---- Banco: o que já existe -----------------------------------------------------------------------
async function todos<T>(tabela: string, colunas: string): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from(tabela).select(colunas).range(i, i + 999)
    if (error) throw new Error(`${tabela}: ${error.message}`)
    out.push(...(data as T[]))
    if (data.length < 1000) break
  }
  return out
}
const colaboradores = await todos<{ id: string; re: string; cpf: string }>("colaboradores", "id, re, cpf")
const dependentes = await todos<{ cpf: string; colaborador_id: string; dependencia: string }>(
  "dependentes",
  "cpf, colaborador_id, dependencia",
)
const colPorCpf = new Map(colaboradores.map((c) => [cpf11(c.cpf), c]))
const colPorRe = new Map(colaboradores.map((c) => [String(c.re).trim(), c]))
const depPorCpf = new Map(dependentes.map((d) => [cpf11(d.cpf), d]))

// ---- Classifica cada linha ------------------------------------------------------------------------
const problemas: string[] = []
const jaImportados: Linha[] = []
const novos: Array<Linha & { re: string }> = []
const vistosCpf = new Set<string>()
const vistosRe = new Map<string, Linha>()

for (const l of linhas) {
  const onde = `linha ${l.linha}: ${l.nome || "(sem nome)"} (${mascarar(l.cpf)})`
  if (!l.nome) { problemas.push(`${onde} — sem nome`); continue }
  if (!isValidCPF(l.cpf)) { problemas.push(`${onde} — CPF inválido`); continue }
  if (vistosCpf.has(l.cpf)) { problemas.push(`${onde} — CPF repetido na planilha`); continue }
  vistosCpf.add(l.cpf)

  const re = l.cpf.slice(0, 5)
  const col = colPorCpf.get(l.cpf)
  const dep = depPorCpf.get(l.cpf)
  if (col && dep && dep.colaborador_id === col.id && dep.dependencia === "Titular") { jaImportados.push(l); continue }
  if (col) { problemas.push(`${onde} — já é colaborador (RE ${col.re}); confira com o RH`); continue }
  if (dep) { problemas.push(`${onde} — já é dependente de outro colaborador; confira com o RH`); continue }
  const dono = colPorRe.get(re)
  if (dono) { problemas.push(`${onde} — o RE ${re} já é de outro colaborador`); continue }
  const outro = vistosRe.get(re)
  if (outro) { problemas.push(`${onde} — mesmo RE (${re}) da linha ${outro.linha}`); continue }
  vistosRe.set(re, l)
  novos.push({ ...l, re })
}

console.log(`Planilha: ${linhas.length} linhas | novos: ${novos.length} | já importados: ${jaImportados.length} | com problema: ${problemas.length}`)
for (const p of problemas) console.log(`  ! ${p}`)

if (!gravar) {
  console.log("\nSimulação: nada foi gravado. Rode de novo com --gravar para importar.")
  process.exit(0)
}

// ---- Grava ----------------------------------------------------------------------------------------
let ok = 0
for (const n of novos) {
  const { data: col, error: colErr } = await sb
    .from("colaboradores")
    .insert({ re: n.re, cpf: n.cpf, nome_completo: n.nome, email: null })
    .select("id")
    .single()
  if (colErr || !col) { console.log(`  ✗ linha ${n.linha} (${n.nome}): colaborador não gravado — ${colErr?.message}`); continue }

  const { error: depErr } = await sb.from("dependentes").insert({
    colaborador_id: col.id,
    nome_completo: n.nome,
    cpf: n.cpf,
    dependencia: "Titular",
    genero: GENERO_NAO_INFORMADO,
    data_nascimento: NASCIMENTO_NAO_INFORMADO,
  })
  if (depErr) {
    // Sem o titular o PJ entraria sem nada para fotografar: desfaz o colaborador
    await sb.from("colaboradores").delete().eq("id", col.id)
    console.log(`  ✗ linha ${n.linha} (${n.nome}): titular não gravado — ${depErr.message}`)
    continue
  }
  ok++
}
console.log(`\nImportados: ${ok} de ${novos.length}.`)
