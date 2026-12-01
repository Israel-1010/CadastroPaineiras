import { z } from "zod"
import { isValidCPF, onlyDigits } from "@/lib/cpf"
import { DEPENDENCIAS, GENERO_NAO_INFORMADO, GENEROS, NASCIMENTO_NAO_INFORMADO, normalizeDependencia } from "@/lib/types"

/** "YYYY-MM-DD" válida, entre 1900-01-01 e hoje */
export function isValidBirthDate(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return false
  return y >= 1900 && date.getTime() <= Date.now()
}

const nome = z
  .string()
  .trim()
  .min(3, "Nome deve ter pelo menos 3 caracteres")
  .max(150, "Nome muito longo")

export const cpfSchema = z
  .string()
  .transform(onlyDigits)
  .refine(isValidCPF, "CPF inválido")

const dependenteCampos = z.object({
  nome_completo: nome,
  cpf: cpfSchema,
  genero: z.enum([...GENEROS, GENERO_NAO_INFORMADO], { errorMap: () => ({ message: "Gênero inválido" }) }),
  dependencia: z
    .string()
    .transform(normalizeDependencia)
    .pipe(z.enum(DEPENDENCIAS, { errorMap: () => ({ message: "Dependência inválida" }) })),
  data_nascimento: z.string().refine(isValidBirthDate, "Data de nascimento inválida"),
  foto_url: z.string().url().max(1000).nullish(),
})

/** Sexo e nascimento "não informados" só valem para o titular PJ (a planilha de PJ não tem esses dados) */
function regraTitular(d: { genero: string; dependencia: string; data_nascimento: string }, ctx: z.RefinementCtx) {
  if (d.dependencia === "Titular") return
  if (d.genero === GENERO_NAO_INFORMADO) ctx.addIssue({ code: "custom", path: ["genero"], message: "Gênero inválido" })
  if (d.data_nascimento === NASCIMENTO_NAO_INFORMADO) {
    ctx.addIssue({ code: "custom", path: ["data_nascimento"], message: "Data de nascimento inválida" })
  }
}

export const dependenteSchema = dependenteCampos.superRefine(regraTitular)
/** Cadastro e edição pelo painel (a foto é tirada depois pelo colaborador) */
export const dependenteAdminSchema = dependenteCampos.omit({ foto_url: true }).superRefine(regraTitular)

export const colaboradorSchema = z.object({
  re: z.string().trim().regex(/^\d{1,20}$/, "RE deve conter apenas números"),
  cpf: cpfSchema,
  nome_completo: nome,
  // Opcional: a maioria dos colaboradores não tem e-mail cadastrado. Vazio vira null.
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(255)
    .refine((v) => v === "" || z.string().email().safeParse(v).success, "Email inválido")
    .optional()
    .transform((v) => v || null),
})

export const loginColaboradorSchema = z.object({
  re: z.string().trim().regex(/^\d{1,20}$/),
  cpf: cpfSchema,
})

export const loginAdminSchema = z.object({
  username: z.string().trim().min(1).max(50),
  password: z.string().min(1).max(200),
})

/** Primeira mensagem de erro do zod, para devolver ao usuário */
export function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message || "Dados inválidos"
}
