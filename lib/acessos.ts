import { onlyDigits } from "@/lib/cpf"
import { dependenciaLabel, ehTitular, nascimentoInformado } from "@/lib/types"

/**
 * PD-09: dashboard de acessos a partir da tabela `passages` (leituras das catracas).
 * - user_id com 11 dígitos = CPF do dependente (UserID cadastrado pelo sistema na catraca)
 * - card_no "4" + RE com 13 dígitos (ex.: 40000000006106) = colaborador de RE 6106
 * - crachá físico: card_no curto igual ao RE (confirmado pelo nome) ou o nome gravado na catraca = colaborador
 * - o resto (sócios, terceiros, CPF que não está mais no cadastro) entra como "outro"
 */

export type Passagem = {
  user_id: string | null
  user_name: string | null
  card_no: string | null
  similarity: number | null
  timestamp: string | null
  recorded_at: string | null
  device_ip: string | null
  /** "Entry"/"Exit" informado pela catraca (as do evento mandam sempre "Entry": o sentido vem do IP) */
  type?: string | null
}

export type DependenteBase = {
  id: string
  cpf: string
  nome_completo: string
  dependencia: string
  genero: string | null
  data_nascimento: string | null
  foto_aceita: boolean | null
  colaborador: { re: string; nome_completo: string } | null
}

/** cpf: junta o colaborador com a foto que ele mesmo tem no cadastro (PJ, ou dependente de outro colaborador) */
export type ColaboradorBase = { id: string; re: string; nome_completo: string; cpf?: string | null }

/** "pj": prestador PJ, que tirou a própria foto (no cadastro é o titular, dependente de si mesmo) */
export type TipoPessoa = "dependente" | "colaborador" | "pj" | "outro"
export type Sentido = "entrada" | "saida"
export type Genero = "Masculino" | "Feminino"

export type Pessoa = {
  tipo: TipoPessoa
  nome: string
  cpf: string | null
  re: string | null
  dependencia: string | null
  /** Para dependente: o colaborador responsável */
  colaborador: { nome: string; re: string } | null
  /** false quando a catraca conhece a pessoa mas o cadastro não (ex.: removida na atualização da planilha) */
  cadastrado: boolean
  /** Só dependentes têm sexo e nascimento no cadastro (colaboradores não) */
  genero: Genero | null
  nascimento: string | null
}

export type Acesso = {
  /** chave em `pessoas` */
  p: string
  /** primeira leitura do acesso (ISO) */
  em: string
  /** quantas leituras de rosto formaram este acesso */
  leituras: number
  catraca: string
  sentido: Sentido
  similaridade: number | null
}

export type Apto = {
  p: string
  nome: string
  cpf: string
  dependencia: string
  colaborador: { nome: string; re: string } | null
  /** Prestador PJ (titular), para o filtro por tipo */
  pj: boolean
}

/** Leituras da mesma pessoa com até 2 min de intervalo contam como um único acesso */
export const JANELA_ACESSO_MS = 2 * 60 * 1000

const PREFIXO_COLABORADOR = /^4\d{13}$/
/** Crachá físico cujo número pode ser o próprio RE */
const CRACHA_RE = /^\d{3,5}$/

export const normalizaRe = (re: string | null | undefined) => {
  const d = onlyDigits(String(re ?? ""))
  return d ? String(Number(d)) : ""
}

export const normalizaIp = (ip: string | null | undefined) => (ip ?? "").replace(/^::ffff:/i, "").trim() || "—"

/** "ip=valor;ip=valor" -> { ip: valor } */
function lerPares(valor: string): Record<string, string> {
  const pares: Record<string, string> = {}
  for (const par of valor.split(/[;,]/)) {
    const [ip, ...resto] = par.split("=")
    const v = resto.join("=").trim()
    if (ip?.trim() && v) pares[normalizaIp(ip)] = v
  }
  return pares
}

// Catracas do evento: a 192.168.9.74 é a entrada e a 192.168.9.75 é a saída
const SENTIDO_PADRAO: Record<string, Sentido> = { "192.168.9.74": "entrada", "192.168.9.75": "saida" }
const NOME_PADRAO: Record<string, string> = { "192.168.9.74": "Entrada", "192.168.9.75": "Saída" }

/** CATRACAS_SENTIDO="192.168.9.74=entrada;192.168.9.75=saida" (substitui o padrão) */
export function sentidosCatracas(valor = process.env.CATRACAS_SENTIDO ?? ""): Record<string, Sentido> {
  const lidos = lerPares(valor)
  const sentidos: Record<string, Sentido> = Object.keys(lidos).length ? {} : { ...SENTIDO_PADRAO }
  for (const [ip, s] of Object.entries(lidos)) sentidos[ip] = /^sa/i.test(s) ? "saida" : "entrada"
  return sentidos
}

/** CATRACAS_NOMES="12.0.0.83=Catraca 1;12.0.0.84=Catraca 2" (soma ao padrão: Entrada/Saída) */
export function nomesCatracas(valor = process.env.CATRACAS_NOMES ?? ""): Record<string, string> {
  return { ...NOME_PADRAO, ...lerPares(valor) }
}

/** "feminino" / "Masculino" / "F" -> Genero */
export function normalizaGenero(g: string | null | undefined): Genero | null {
  const v = String(g ?? "").trim().toLowerCase()
  if (v.startsWith("f")) return "Feminino"
  if (v.startsWith("m")) return "Masculino"
  return null
}

/** CPF com os zeros à esquerda (a planilha às vezes os perde; a catraca guarda os 11 dígitos) */
const cpf11 = (cpf: string) => onlyDigits(cpf).padStart(11, "0")

/**
 * Os crachás antigos têm o nome cortado em 24 ou 26 letras, conforme o sistema que gravou ("NATAN SOUZA SILVA DOS SA").
 * 23 porque o corte pode cair logo depois de um espaço, que some.
 */
const NOME_CORTADO_MIN = 23
const PARTICULAS = new Set(["DE", "DA", "DO", "DAS", "DOS", "E"])
const chaveNome = (nome: string) =>
  nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim()
/** "EDNALDO ABREU DE OLIVEIRA" -> "EDNALDO ABREU OLIVEIRA" */
const semParticulas = (chave: string) => chave.split(" ").filter((w) => !PARTICULAS.has(w)).join(" ")

/**
 * Colaborador pelo nome gravado na catraca, para os crachás físicos (o card_no não traz o RE).
 * Do mais seguro ao menos: nome igual; igual sem "de/da/dos"; nome cortado que é o começo do nome do cadastro.
 * Se mais de um colaborador serve, fica de fora (null) para não atribuir errado.
 */
function indicePorNome(colaboradores: ColaboradorBase[]) {
  const nomes = colaboradores.map((c) => {
    const completo = chaveNome(c.nome_completo)
    return { c, completo, curto: semParticulas(completo) }
  })
  const buscar = (nome: string): ColaboradorBase | null => {
    const completo = chaveNome(nome)
    if (completo.split(" ").length < 2) return null
    const curto = semParticulas(completo)
    const regras: Array<(n: (typeof nomes)[number]) => boolean> = [(n) => n.completo === completo, (n) => n.curto === curto]
    if (nome.trim().length >= NOME_CORTADO_MIN) {
      // O corte pode deixar um pedaço de "da/dos" no fim ("... SANTOS D"): sem ele, compara só as palavras inteiras
      const semResto = curto.replace(/ D$/, "")
      regras.push((n) => n.completo.startsWith(completo), (n) => n.curto.startsWith(semResto))
    }
    for (const regra of regras) {
      const achados = nomes.filter(regra)
      if (achados.length) return achados.length === 1 ? achados[0].c : null
    }
    return null
  }
  // A mesma pessoa aparece em várias leituras: procura cada nome uma vez só
  const achados = new Map<string, ColaboradorBase | null>()
  return (nome: string | null) => {
    if (!nome) return null
    if (!achados.has(nome)) achados.set(nome, buscar(nome))
    return achados.get(nome)!
  }
}

/** Ao menos duas palavras em comum: confirma que o cartão com o número do RE é mesmo daquele colaborador */
function nomesParecidos(a: string | null, b: string) {
  const palavras = new Set(semParticulas(chaveNome(a ?? "")).split(" ").filter(Boolean))
  return semParticulas(chaveNome(b)).split(" ").filter((w) => palavras.has(w)).length >= 2
}

/** Diferença maior que isso não é relógio errado: é leitura entregue com atraso (catraca reenviando) */
const MAX_ACERTO_RELOGIO_MS = 10 * 60 * 1000

const chaveRelogio = (ps: Passagem) => `${normalizaIp(ps.device_ip)}|${(ps.timestamp ?? "").slice(0, 10)}`

/**
 * Cada catraca tem relógio próprio, e eles não batem (em 13/12/2026 a entrada estava 1min38s adiantada e a saída,
 * 40s). Quem entrava e saía em seguida ficava com a saída "antes" da entrada e aparecia como no clube.
 * O coletor anota quando recebeu cada leitura (recorded_at), num relógio só para todas. A diferença típica (mediana)
 * de cada catraca no dia acerta os horários dela; a ordem das leituras da mesma catraca não muda.
 * Devolve "ip|dia" -> milissegundos a somar no timestamp.
 */
export function acertosDeRelogio(passagens: Passagem[]): Map<string, number> {
  const diferencas = new Map<string, number[]>()
  for (const ps of passagens) {
    if (!ps.timestamp || !ps.recorded_at) continue
    const d = Date.parse(ps.recorded_at) - Date.parse(ps.timestamp)
    if (!Number.isFinite(d)) continue
    const k = chaveRelogio(ps)
    const lista = diferencas.get(k) ?? []
    lista.push(d)
    diferencas.set(k, lista)
  }
  const acertos = new Map<string, number>()
  for (const [k, lista] of diferencas) {
    lista.sort((a, b) => a - b)
    const mediana = lista[Math.floor(lista.length / 2)]
    if (Math.abs(mediana) <= MAX_ACERTO_RELOGIO_MS) acertos.set(k, mediana)
  }
  return acertos
}

export function montarAcessos(
  passagens: Passagem[],
  dependentes: DependenteBase[],
  colaboradores: ColaboradorBase[],
  sentidos: Record<string, Sentido> = sentidosCatracas(),
) {
  const depPorCpf = new Map(dependentes.map((d) => [cpf11(d.cpf), d]))
  const colPorRe = new Map(colaboradores.map((c) => [normalizaRe(c.re), c]))
  const colPorNome = indicePorNome(colaboradores)
  const acertos = acertosDeRelogio(passagens)

  const pessoas: Record<string, Pessoa> = {}
  const leiturasPorPessoa = new Map<string, Array<{ t: number; catraca: string; sentido: Sentido; sim: number | null }>>()
  // Sentido pelo IP da catraca; sem IP conhecido, vale o "type" informado por ela
  const sentidoDe = (ps: Passagem): Sentido => sentidos[normalizaIp(ps.device_ip)] ?? (ps.type === "Exit" ? "saida" : "entrada")
  const semPerfil = { genero: null, nascimento: null }
  const colPorCpf = new Map(colaboradores.filter((c) => c.cpf).map((c) => [cpf11(c.cpf!), c]))

  /** Quem tem foto no cadastro. Devolve a chave em `pessoas` */
  const registrarDependente = (dep: DependenteBase) => {
    const chave = `d:${dep.id}`
    // Prestador PJ: cadastrado como "dependente" de si mesmo, mas conta à parte nos relatórios
    const titular = ehTitular(dep)
    // Colaborador que também é dependente de outro (ex.: casal que trabalha no clube): conta como colaborador
    const proprio = titular ? undefined : colPorCpf.get(cpf11(dep.cpf))
    pessoas[chave] ??= {
      tipo: titular ? "pj" : proprio ? "colaborador" : "dependente",
      nome: proprio?.nome_completo ?? dep.nome_completo,
      cpf: cpf11(dep.cpf),
      re: proprio ? normalizaRe(proprio.re) : null,
      dependencia: dependenciaLabel(dep.dependencia, dep.genero),
      colaborador: !titular && dep.colaborador ? { nome: dep.colaborador.nome_completo, re: dep.colaborador.re } : null,
      cadastrado: true,
      genero: normalizaGenero(dep.genero),
      nascimento: nascimentoInformado(dep.data_nascimento) ? dep.data_nascimento!.slice(0, 10) : null,
    }
    return chave
  }
  /** Se o colaborador também tem foto própria (mesmo CPF), usa a mesma chave: crachá e foto são uma pessoa só */
  const registrarColaborador = (col: ColaboradorBase) => {
    const dep = col.cpf ? depPorCpf.get(cpf11(col.cpf)) : undefined
    if (dep) return registrarDependente(dep)
    const chave = `c:${col.id}`
    pessoas[chave] ??= {
      tipo: "colaborador",
      nome: col.nome_completo,
      cpf: null,
      re: normalizaRe(col.re),
      dependencia: null,
      colaborador: null,
      cadastrado: true,
      ...semPerfil,
    }
    return chave
  }

  for (const ps of passagens) {
    const bruto = ps.timestamp ?? ps.recorded_at
    if (!bruto) continue
    // Horário da catraca acertado pelo relógio do coletor (sem timestamp, recorded_at já é desse relógio)
    const t = Date.parse(bruto) + (ps.timestamp ? acertos.get(chaveRelogio(ps)) ?? 0 : 0)
    if (!Number.isFinite(t)) continue
    const userId = onlyDigits(ps.user_id ?? "")
    const card = (ps.card_no ?? "").trim()
    let chave: string

    const dep = userId.length === 11 ? depPorCpf.get(userId) : undefined
    const reCartao = PREFIXO_COLABORADOR.test(card) ? normalizaRe(card.slice(1)) : null
    const donoCracha = CRACHA_RE.test(card) ? colPorRe.get(normalizaRe(card)) : undefined
    const col =
      reCartao != null
        ? colPorRe.get(reCartao)
        : donoCracha && nomesParecidos(ps.user_name, donoCracha.nome_completo)
          ? donoCracha
          : colPorNome(ps.user_name)
    if (dep) {
      chave = registrarDependente(dep)
    } else if (col) {
      chave = registrarColaborador(col)
    } else if (reCartao != null) {
      chave = `re:${reCartao}`
      pessoas[chave] ??= {
        tipo: "colaborador",
        nome: ps.user_name ?? `RE ${reCartao}`,
        cpf: null,
        re: reCartao,
        dependencia: null,
        colaborador: null,
        cadastrado: false,
        ...semPerfil,
      }
    } else {
      const id = userId || card || ps.user_name || "?"
      chave = `o:${id}`
      pessoas[chave] ??= {
        tipo: "outro",
        nome: ps.user_name?.trim() || "Sem nome",
        // CPF que a catraca ainda tem, mas que saiu do cadastro
        cpf: userId.length === 11 ? userId : null,
        re: null,
        dependencia: null,
        colaborador: null,
        cadastrado: false,
        ...semPerfil,
      }
    }

    const lista = leiturasPorPessoa.get(chave) ?? []
    lista.push({ t, catraca: normalizaIp(ps.device_ip), sentido: sentidoDe(ps), sim: ps.similarity })
    leiturasPorPessoa.set(chave, lista)
  }

  // Agrupa as leituras repetidas (a catraca lê o rosto várias vezes em poucos segundos).
  // Trocou de sentido (entrou e saiu em seguida) = acesso novo, mesmo dentro da janela
  const acessos: Acesso[] = []
  for (const [p, lista] of leiturasPorPessoa) {
    lista.sort((a, b) => a.t - b.t)
    let atual: Acesso | null = null
    let ultimaLeitura = 0
    for (const l of lista) {
      if (atual && atual.sentido === l.sentido && l.t - ultimaLeitura <= JANELA_ACESSO_MS) {
        atual.leituras++
        if (l.sim != null && (atual.similaridade == null || l.sim > atual.similaridade)) atual.similaridade = l.sim
      } else {
        atual = { p, em: new Date(l.t).toISOString(), leituras: 1, catraca: l.catraca, sentido: l.sentido, similaridade: l.sim }
        acessos.push(atual)
      }
      ultimaLeitura = l.t
    }
  }
  acessos.sort((a, b) => b.em.localeCompare(a.em))

  // Dependentes com foto aceita pela catraca: base para "não passaram"
  const aptos: Apto[] = dependentes
    .filter((d) => d.foto_aceita === true)
    .map((d) => ({
      p: `d:${d.id}`,
      nome: d.nome_completo,
      cpf: cpf11(d.cpf),
      dependencia: dependenciaLabel(d.dependencia, d.genero),
      // O PJ é responsável por si mesmo: não repete o próprio nome como "colaborador"
      colaborador: !ehTitular(d) && d.colaborador ? { nome: d.colaborador.nome_completo, re: d.colaborador.re } : null,
      pj: ehTitular(d),
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))

  return { pessoas, acessos, aptos }
}
