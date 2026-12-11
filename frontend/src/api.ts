export type NichoFilho = {
  slug: string
  nome: string
  nome_oficial?: string | null
}

export type Nicho = {
  slug: string
  nome: string
  nome_oficial?: string | null
  filhos: NichoFilho[]
}

export type NaturezaMeta = {
  codigo: string
  descricao: string
  nome: string
  grupo: 'alta' | 'opcional'
}

export type MetaResponse = {
  ufs: string[]
  naturezas: NaturezaMeta[]
  nichos: Nicho[]
  municipios: { codigo: string; nome: string; uf: string; qtd: number }[]
  cnaes: { codigo: string; descricao: string; qtd: number }[]
  motivos: { codigo: string; descricao: string }[]
  portes: { codigo: string; descricao: string }[]
  situacoes: { codigo: string; descricao: string }[]
}

export type Prospecto = {
  cnpj: string
  cnpj_basico?: string | null
  razao_social?: string | null
  nome_fantasia?: string | null
  porte?: string | null
  porte_descricao?: string | null
  capital_social?: number | null
  natureza_juridica?: string | null
  natureza_descricao?: string | null
  situacao_descricao?: string | null
  motivo_descricao?: string | null
  cnae_fiscal_principal?: string | null
  cnae_descricao?: string | null
  cnae_fiscal_secundaria?: string | null
  uf?: string | null
  municipio_nome?: string | null
  telefone?: string | null
  telefone_2?: string | null
  email?: string | null
  opcao_simples?: string | null
  data_inicio_atividade?: string | null
  idade_anos?: number | null
  qtd_socios?: number | null
  qtd_filiais?: number | null
  socio_admin_nome?: string | null
  tipo_estabelecimento?: string | null
  bairro?: string | null
  logradouro?: string | null
  numero?: string | null
  cep?: string | null
}

/** Naturezas em que o "dono" costuma ser a própria razão social (sem quadro societário). */
export const NATUREZAS_TITULAR = new Set([
  '2135', // Empresário Individual
  '4014', // Empresa Individual Imobiliária
  '2305', // EIRELI
  '2313', // EIRELI Simples
  '2321', // Sociedade Unipessoal de Advocacia
])

export function isNaturezaTitular(codigo?: string | null): boolean {
  return !!codigo && NATUREZAS_TITULAR.has(codigo)
}

/** Nome do decisor: sócio-admin, ou titular (razão social) em EI/EIRELI sem sócios. */
export function nomeDecisor(item: Prospecto): {
  nome: string | null
  tipo: 'admin' | 'titular' | null
} {
  if (item.socio_admin_nome) return { nome: item.socio_admin_nome, tipo: 'admin' }
  if (
    (item.qtd_socios ?? 0) === 0 &&
    isNaturezaTitular(item.natureza_juridica) &&
    item.razao_social
  ) {
    return { nome: item.razao_social, tipo: 'titular' }
  }
  return { nome: null, tipo: null }
}

export type Socio = {
  nome_socio?: string | null
  cnpj_cpf_socio?: string | null
  identificador_socio?: string | null
  tipo_socio?: string | null
  qualificacao_socio?: string | null
  qualificacao_descricao?: string | null
  eh_admin?: boolean
  data_entrada_sociedade?: string | null
  pais?: string | null
  pais_nome?: string | null
  faixa_etaria?: string | null
  faixa_etaria_descricao?: string | null
  nome_representante?: string | null
  qualificacao_representante_legal?: string | null
  qualificacao_representante_descricao?: string | null
}

export type SearchResponse = {
  total: number
  total_is_capped?: boolean
  page: number
  page_size: number
  items: Prospecto[]
}

export type Filters = {
  q: string
  situacao: string
  ufs: string[]
  municipios: string[]
  setores: string[]
  nicho: string[]
  subnicho: string[]
  cnae: string
  natureza: string
  natureza_grupo: string
  porte: string
  opcao_simples: string
  capital_min: string
  capital_max: string
  data_inicio_de: string
  data_inicio_ate: string
  idade_min: string
  idade_max: string
  tem_telefone: boolean
  tem_telefone_2: boolean
  tem_email: boolean
  tem_socio_admin: boolean
  matriz_apenas: boolean
  page: number
  page_size: number
}

/** Preset padrão: ativas (sempre — BD só tem ativas), privadas alta, matriz, com telefone */
export const defaultFilters: Filters = {
  q: '',
  situacao: '02',
  ufs: [],
  municipios: [],
  setores: [],
  nicho: [],
  subnicho: [],
  cnae: '',
  natureza: '',
  natureza_grupo: 'alta',
  porte: '',
  opcao_simples: '',
  capital_min: '',
  capital_max: '',
  data_inicio_de: '',
  data_inicio_ate: '',
  idade_min: '',
  idade_max: '',
  tem_telefone: true,
  tem_telefone_2: false,
  tem_email: false,
  tem_socio_admin: false,
  matriz_apenas: true,
  page: 1,
  page_size: 25,
}

export const UF_NOMES: Record<string, string> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
}

export function nomeUf(sigla: string): string {
  return UF_NOMES[sigla.toUpperCase()] || sigla
}

const FILTERS_STORAGE_KEY = 'prospeccao.filters.v2'

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

export function loadSavedFilters(): Filters {
  try {
    const raw = localStorage.getItem(FILTERS_STORAGE_KEY)
    if (!raw) return { ...defaultFilters }
    const parsed = JSON.parse(raw) as Partial<Filters> & {
      uf?: string
      municipio?: string
      setor?: string | string[]
      nicho?: string | string[]
      subnicho?: string | string[]
    }
    return {
      ...defaultFilters,
      ...parsed,
      situacao: '02',
      ufs: asStringList(parsed.ufs ?? parsed.uf),
      municipios: asStringList(parsed.municipios ?? parsed.municipio),
      setores: asStringList(parsed.setores ?? parsed.setor),
      nicho: asStringList(parsed.nicho),
      subnicho: asStringList(parsed.subnicho),
      page: typeof parsed.page === 'number' && parsed.page > 0 ? parsed.page : 1,
      page_size:
        typeof parsed.page_size === 'number' && parsed.page_size > 0
          ? parsed.page_size
          : defaultFilters.page_size,
    }
  } catch {
    return { ...defaultFilters }
  }
}

/** Slugs efetivos enviados à API: subnichos se houver; senão nichos pais. */
export function effectiveNichoSlugs(filters: Pick<Filters, 'nicho' | 'subnicho'>): string[] {
  if (filters.subnicho.length) return [...filters.subnicho]
  return [...filters.nicho]
}

export function saveFilters(filters: Filters): void {
  try {
    localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters))
  } catch {
    // ignore quota / private mode
  }
}

export function clearSavedFilters(): void {
  try {
    localStorage.removeItem(FILTERS_STORAGE_KEY)
  } catch {
    // ignore
  }
}

function parseMoneyParam(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/r\$\s?/gi, '')
    .replace(/\s/g, '')
  if (!cleaned) return ''

  // BR: 50.000 | 50.000,50 | 1.234.567,89
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    return cleaned.replace(/\./g, '').replace(',', '.')
  }
  // BR decimal: 50000,50
  if (/^\d+,\d+$/.test(cleaned)) {
    return cleaned.replace(',', '.')
  }
  // Mixed: decide by last separator
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      return cleaned.replace(/\./g, '').replace(',', '.')
    }
    return cleaned.replace(/,/g, '')
  }
  return cleaned.replace(/[^\d.]/g, '')
}

function parseIntParam(raw: string): string {
  const match = raw.trim().match(/\d+/)
  return match ? match[0] : ''
}

function toParams(filters: Filters, forExport = false): URLSearchParams {
  const p = new URLSearchParams()
  const capitalMin = parseMoneyParam(filters.capital_min)
  const capitalMax = parseMoneyParam(filters.capital_max)
  const idadeMin = parseIntParam(filters.idade_min)
  const idadeMax = parseIntParam(filters.idade_max)

  const entries: [string, string | number | boolean][] = [
    ['q', filters.q],
    ['situacao', '02'],
    ['cnae', filters.cnae],
    ['natureza', filters.natureza],
    ['natureza_grupo', filters.natureza ? '' : filters.natureza_grupo],
    ['porte', filters.porte],
    ['opcao_simples', filters.opcao_simples],
    ['capital_min', capitalMin],
    ['capital_max', capitalMax],
    ['data_inicio_de', filters.data_inicio_de],
    ['data_inicio_ate', filters.data_inicio_ate],
    ['idade_min', idadeMin],
    ['idade_max', idadeMax],
  ]

  for (const [key, value] of entries) {
    if (value !== '' && value !== null && value !== undefined) {
      p.set(key, String(value))
    }
  }

  for (const s of filters.setores) p.append('setor', s)
  for (const slug of effectiveNichoSlugs(filters)) p.append('nicho', slug)
  for (const uf of filters.ufs) p.append('uf', uf)
  for (const mun of filters.municipios) p.append('municipio', mun)

  if (filters.tem_telefone) p.set('tem_telefone', 'true')
  if (filters.tem_telefone_2) p.set('tem_telefone_2', 'true')
  if (filters.tem_email) p.set('tem_email', 'true')
  if (filters.tem_socio_admin) p.set('tem_socio_admin', 'true')
  p.set('matriz_apenas', String(filters.matriz_apenas))

  if (!forExport) {
    p.set('page', String(filters.page))
    p.set('page_size', String(filters.page_size))
  } else {
    p.set('limit', '10000')
  }

  return p
}

const TOKEN_KEY = 'prospeccao.token'
const USER_KEY = 'prospeccao.user'

export type UserActivity = {
  last_activity_at?: string | null
  first_activity_at?: string | null
  total_searches: number
  total_records_viewed: number
  active_days: number
  crm_leads_count: number
  last_crm_at?: string | null
}

export type AuthUser = {
  id: number
  email: string
  nome: string
  role: 'admin' | 'cliente' | string
  ativo: boolean
  telefone?: string | null
  cpf?: string | null
  origem?: string | null
  origem_canal?: string | null
  origem_detalhe?: Record<string, string> | null
  criado_em?: string | null
  ultimo_login?: string | null
  activity?: UserActivity | null
  access_expires_at?: string | null
  mp_customer_id?: string | null
  mp_subscription_id?: string | null
  last_payment_at?: string | null
  mfa_enabled?: boolean
  subscription?: {
    status: string
    expires_at: string | null
    days_left: number | null
    expired: boolean
    cancel_at_period_end?: boolean
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    if (!raw) return null
    return JSON.parse(raw) as AuthUser
  } catch {
    return null
  }
}

export function setSession(token: string, user: AuthUser): void {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
}

async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {})
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(input, { ...init, headers })
  if (res.status === 401) {
    clearSession()
  }
  return res
}

/** Redirect helper for expired subscription (402) without wiping session. */
export function redirectIfSubscriptionExpired(res: Response): boolean {
  if (res.status !== 402) return false
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/checkout')) {
    window.location.assign('/checkout?renew=1')
  }
  return true
}

export async function parseApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json()
    const detail = data.detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail) && detail.length) {
      const first = detail[0] as { msg?: string; loc?: (string | number)[] }
      const msg = first?.msg ? String(first.msg) : ''
      const field = Array.isArray(first?.loc)
        ? String(first.loc.filter((x) => x !== 'body').join('.') || '')
        : ''
      if (msg && field) return `${field}: ${msg}`
      if (msg) return msg
    }
    if (detail && typeof detail === 'object' && detail.message) return String(detail.message)
    if (detail && typeof detail === 'object' && detail.code === 'subscription_expired') {
      return 'Assinatura expirada. Renove para continuar.'
    }
  } catch {
    /* ignore */
  }
  return fallback
}

export type LoginResult =
  | { access_token: string; user: AuthUser; mfa_required?: false }
  | { mfa_required: true; mfa_token: string; token_type?: string }

export async function loginRequest(email: string, password: string): Promise<LoginResult> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Falha no login'))
  }
  return res.json()
}

export type GoogleAuthPayload = {
  credential: string
  nome?: string
  telefone?: string
  attribution?: Record<string, unknown>
  qualification?: Record<string, unknown>
  meta_fbp?: string
  meta_fbc?: string
  meta_source_url?: string
}

export type GoogleAuthResult =
  | {
      access_token: string
      token_type?: string
      user: AuthUser
      is_new_user?: boolean
      trial_started?: boolean
      trial_hours?: number | null
      trial_days?: number | null
      meta_event_id?: string | null
    }
  | { needs_profile: true; email: string; nome: string }
  | { mfa_required: true; mfa_token: string; token_type?: string }

let _googleConfigPromise: Promise<{ enabled: boolean; client_id: string }> | null = null

export function fetchGoogleConfig(): Promise<{ enabled: boolean; client_id: string }> {
  if (!_googleConfigPromise) {
    _googleConfigPromise = fetch('/api/auth/google-config')
      .then((res) => (res.ok ? res.json() : { enabled: false, client_id: '' }))
      .catch(() => ({ enabled: false, client_id: '' }))
  }
  return _googleConfigPromise
}

export async function googleAuthRequest(payload: GoogleAuthPayload): Promise<GoogleAuthResult> {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Falha ao entrar com Google'))
  }
  return res.json()
}

export type SmartParseResult = {
  understood: boolean
  setores?: string[]
  nicho?: string[]
  ufs?: string[]
  municipios?: { codigo: string; nome: string; uf: string }[]
  porte?: string
  idade_min?: string
  idade_max?: string
  capital_min?: string
  capital_max?: string
  matriz_filial?: string
  tem_telefone?: boolean
  tem_email?: boolean
  tem_socio_admin?: boolean
  ddd?: string
  q_restante?: string
  summary?: string[]
}

export async function parseSmartQuery(q: string): Promise<SmartParseResult> {
  const token = getToken()
  const res = await fetch('/api/smart-parse', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ q }),
  })
  if (!res.ok) return { understood: false }
  return res.json()
}

export async function verifyMfaRequest(
  mfaToken: string,
  code: string,
): Promise<{ access_token: string; user: AuthUser }> {
  const res = await fetch('/api/auth/mfa/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mfa_token: mfaToken, code }),
  })
  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Código MFA inválido'))
  }
  return res.json()
}

export async function logoutRequest(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' })
  } catch {
    /* ignore network — clear local anyway */
  }
}

export async function fetchMfaStatus(): Promise<{ mfa_enabled: boolean; has_secret: boolean }> {
  const res = await apiFetch('/api/admin/mfa')
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao ler MFA'))
  return res.json()
}

export async function setupMfaRequest(): Promise<{
  secret: string
  otpauth_uri: string
  mfa_enabled: boolean
}> {
  const res = await apiFetch('/api/admin/mfa/setup', { method: 'POST' })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao iniciar MFA'))
  return res.json()
}

export async function enableMfaRequest(code: string): Promise<{ ok: boolean; mfa_enabled: boolean }> {
  const res = await apiFetch('/api/admin/mfa/enable', {
    method: 'POST',
    body: JSON.stringify({ code }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao ativar MFA'))
  return res.json()
}

export async function disableMfaRequest(
  code: string,
  password: string,
): Promise<{ ok: boolean; mfa_enabled: boolean }> {
  const res = await apiFetch('/api/admin/mfa/disable', {
    method: 'POST',
    body: JSON.stringify({ code, password }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao desativar MFA'))
  return res.json()
}

export async function forgotPasswordRequest(email: string): Promise<{ ok: boolean }> {
  const res = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao enviar e-mail'))
  return res.json()
}

export async function resetPasswordRequest(
  token: string,
  password: string,
): Promise<{ ok: boolean }> {
  const res = await fetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao redefinir senha'))
  return res.json()
}

export type BillingPlan = {
  id: string
  label: string
  price_cents: number
  price_label: string
  days: number
  months: number
  per_month_cents: number
  per_month_label: string
  compare_at_cents?: number | null
  compare_at_label?: string | null
  savings_cents?: number
  savings_label?: string | null
  featured?: boolean
}

export type BillingConfig = {
  public_key: string
  trial_hours?: number
  trial_days: number
  plans: BillingPlan[]
  default_plan_id: string
  plan_price_cents: number
  plan_price_label: string
  plan_days: number
  currency: string
}

export async function fetchBillingConfig(): Promise<BillingConfig> {
  const res = await fetch('/api/billing/config')
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao carregar checkout'))
  return res.json()
}

export type CheckoutAccountPayload = {
  nome: string
  email: string
  telefone: string
  password?: string
  cpf?: string
  renew?: boolean
  meta_fbp?: string
  meta_fbc?: string
  attribution?: Record<string, string>
  qualification?: Record<string, string>
}

export type CheckoutAccountResult = {
  access_token: string
  user: AuthUser
  trial_started?: boolean
  trial_days?: number | null
  meta_event_id?: string | null
}

export async function registerCheckoutAccount(
  payload: CheckoutAccountPayload,
): Promise<CheckoutAccountResult> {
  const res = await apiFetch('/api/billing/checkout-account', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao salvar seus dados'))
  return res.json()
}

export type SignupPayPayload = {
  nome: string
  email: string
  telefone: string
  password?: string
  cpf: string
  method: 'credit_card' | 'pix'
  plan_id: string
  card_token?: string
  payment_method_id?: string
  issuer_id?: string
  installments?: number
  auto_renew?: boolean
  renew?: boolean
  meta_fbp?: string
  meta_fbc?: string
  attribution?: Record<string, string>
  qualification?: Record<string, string>
}

export type SignupPayResult = {
  payment_id: string
  status: string
  method: string
  amount_cents?: number
  currency?: string
  access_token?: string
  access_expires_at?: string
  user?: AuthUser
  pix?: {
    qr_code?: string | null
    qr_code_base64?: string | null
    ticket_url?: string | null
  }
}

export async function signupPay(payload: SignupPayPayload): Promise<SignupPayResult> {
  const res = await apiFetch('/api/billing/signup-pay', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha no pagamento'))
  return res.json()
}

export async function fetchPaymentStatus(paymentId: string): Promise<SignupPayResult> {
  const res = await apiFetch(`/api/billing/payment/${encodeURIComponent(paymentId)}`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao consultar pagamento'))
  return res.json()
}

export async function submitLeadCapture(payload: {
  nome: string
  email: string
  whatsapp: string
}): Promise<{ ok: boolean; lead_id?: number | null; message: string }> {
  const res = await fetch('/api/leads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Não foi possível enviar. Tente novamente.'))
  }
  return res.json()
}

export async function fetchMe(): Promise<AuthUser> {
  const res = await apiFetch('/api/auth/me')
  if (!res.ok) throw new Error('Sessão inválida')
  return res.json()
}

export async function fetchAdminUsers(params?: {
  q?: string
  status?: string
}): Promise<AuthUser[]> {
  const qs = new URLSearchParams()
  if (params?.q) qs.set('q', params.q)
  if (params?.status) qs.set('status', params.status)
  const suffix = qs.toString() ? `?${qs}` : ''
  const res = await apiFetch(`/api/admin/usuarios${suffix}`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao listar usuários'))
  return res.json()
}

export async function fetchAdminUserDetail(id: number): Promise<{
  user: AuthUser
  payments: PaymentRow[]
  events: { id: number; event_type: string; detail?: string; criado_em?: string }[]
  activity?: UserActivity
  temporary_password?: string
}> {
  const res = await apiFetch(`/api/admin/usuarios/${id}`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao carregar usuário'))
  return res.json()
}

export async function patchAdminUserBilling(
  id: number,
  payload: Record<string, unknown>,
): Promise<{
  user: AuthUser
  payments: PaymentRow[]
  events: { id: number; event_type: string; detail?: string; criado_em?: string }[]
  temporary_password?: string
}> {
  const res = await apiFetch(`/api/admin/usuarios/${id}/billing`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao atualizar'))
  return res.json()
}

export type FinanceSummary = {
  active_subscribers: number
  total_clients?: number
  expired_subscribers?: number
  expiring_7d?: number
  auto_renew_count?: number
  new_today: number
  new_week: number
  new_month: number
  cancellations_month: number
  revenue_today_cents?: number
  revenue_week_cents?: number
  revenue_month_cents: number
  revenue_total_cents: number
  avg_ticket_cents?: number
  approved_payments?: number
  pending_payments?: number
  pix_month?: number
  card_month?: number
  mrr_cents: number
  churn_rate: number
  payment_failures_30d: number
  plan_price_cents: number
}

export type PaymentRow = {
  id: number
  mp_payment_id?: string
  status: string
  amount_cents: number
  method?: string | null
  paid_at?: string | null
  criado_em?: string | null
  email?: string | null
  nome?: string | null
}

export async function fetchFinanceSummary(): Promise<FinanceSummary> {
  const res = await apiFetch('/api/admin/finance/summary')
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha no resumo financeiro'))
  return res.json()
}

export async function fetchFinanceTimeseries(range = '30d'): Promise<{
  range: string
  series: { day: string; novos: number; cancelamentos: number; receita_cents: number }[]
  recent_payments: PaymentRow[]
  recent_failures: PaymentRow[]
  expiring_soon?: {
    id: number
    email?: string | null
    nome?: string | null
    access_expires_at?: string | null
    subscription_status?: string | null
  }[]
  pending_payments?: PaymentRow[]
}> {
  const res = await apiFetch(`/api/admin/finance/timeseries?range=${encodeURIComponent(range)}`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha nas séries'))
  return res.json()
}

export async function fetchAdminPayments(params?: {
  status?: string
  method?: string
}): Promise<PaymentRow[]> {
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.method) qs.set('method', params.method)
  const suffix = qs.toString() ? `?${qs}` : ''
  const res = await apiFetch(`/api/admin/pagamentos${suffix}`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao listar pagamentos'))
  return res.json()
}

export async function fetchMpSettings(): Promise<{
  public_key_masked: string
  access_token_masked: string
  has_public_key: boolean
  has_access_token: boolean
  connected?: boolean
  account_nickname?: string
  account_email?: string
  oauth_ready?: boolean
  has_client_id?: boolean
  client_id_masked?: string
  redirect_uri?: string
  email_from: string
  source: string
}> {
  const res = await apiFetch('/api/admin/settings/mercadopago')
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha nas configurações'))
  return res.json()
}

export async function saveMpSettings(payload: {
  public_key?: string
  access_token?: string
  client_id?: string
  client_secret?: string
}): Promise<unknown> {
  const res = await apiFetch('/api/admin/settings/mercadopago', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao salvar'))
  return res.json()
}

export async function startMpOAuth(): Promise<{ authorize_url: string; redirect_uri: string }> {
  const res = await apiFetch('/api/admin/settings/mercadopago/oauth/start', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao iniciar OAuth'))
  return res.json()
}

export async function disconnectMp(): Promise<unknown> {
  const res = await apiFetch('/api/admin/settings/mercadopago/disconnect', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao desconectar'))
  return res.json()
}

export async function testMpSettings(access_token?: string): Promise<{ ok: boolean; nickname?: string }> {
  const res = await apiFetch('/api/admin/settings/mercadopago/test', {
    method: 'POST',
    body: JSON.stringify(access_token ? { access_token } : {}),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha no teste MP'))
  return res.json()
}

export async function sendTestEmail(to?: string): Promise<{ ok: boolean }> {
  const qs = to ? `?to=${encodeURIComponent(to)}` : ''
  const res = await apiFetch(`/api/admin/settings/email-test${qs}`, { method: 'POST' })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha no e-mail teste'))
  return res.json()
}

export async function applyEmailUnsubscribe(payload: {
  u: number
  t: string
  opt_out?: boolean
}): Promise<{ ok: boolean; opt_out: boolean; message: string }> {
  const res = await fetch('/api/email/unsubscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      u: payload.u,
      t: payload.t,
      opt_out: payload.opt_out !== false,
    }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao atualizar preferência'))
  return res.json()
}

export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export async function createAdminUser(payload: {
  email: string
  nome: string
  password: string
  role?: string
  ativo?: boolean
  telefone?: string
  extend_days?: number
}): Promise<AuthUser> {
  const res = await apiFetch('/api/admin/usuarios', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    throw new Error(await parseApiError(res, 'Falha ao criar usuário'))
  }
  return res.json()
}

export async function updateAdminUser(
  id: number,
  payload: { nome?: string; ativo?: boolean; password?: string; role?: string },
): Promise<AuthUser> {
  const res = await apiFetch(`/api/admin/usuarios/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao atualizar'))
  return res.json()
}

export async function fetchMeta(): Promise<MetaResponse> {
  const res = await apiFetch('/api/meta')
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export type MunicipioOption = {
  codigo: string
  nome: string
  uf: string
  qtd?: number
}

export async function searchMunicipios(
  q: string,
  ufs: string[] = [],
): Promise<MunicipioOption[]> {
  const term = q.trim()
  if (term.length < 1) return []
  const p = new URLSearchParams()
  p.set('q', term)
  for (const uf of ufs) p.append('uf', uf)
  const res = await apiFetch(`/api/municipios?${p}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function downloadProspectosCsv(filters: Filters): Promise<void> {
  const res = await apiFetch(`/api/prospectos/export?${toParams(filters, true)}`)
  if (redirectIfSubscriptionExpired(res)) {
    throw new Error('Assinatura expirada. Renove para continuar.')
  }
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao exportar o relatório'))
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const stamp = new Date().toISOString().slice(0, 10)
  a.href = url
  a.download = `radar-prospectos-${stamp}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function fetchProspectos(filters: Filters): Promise<SearchResponse> {
  const res = await apiFetch(`/api/prospectos?${toParams(filters)}`)
  if (redirectIfSubscriptionExpired(res)) {
    throw new Error('Assinatura expirada. Renove para continuar.')
  }
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function fetchSocios(cnpj: string): Promise<Socio[]> {
  const digits = cnpj.replace(/\D/g, '')
  const res = await apiFetch(`/api/prospectos/${encodeURIComponent(digits)}/socios`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ---------------------------------------------------------------------------
// CRM interno
// ---------------------------------------------------------------------------

export type CrmStage = {
  id: number
  pipeline_id: number
  nome: string
  posicao: number
  cor?: string | null
  is_won: boolean
  is_lost: boolean
  is_system: boolean
}

export type CrmLeadLight = {
  id: number
  cnpj?: string | null
  razao_social?: string | null
  nome_fantasia?: string | null
  uf?: string | null
  municipio_nome?: string | null
  telefone?: string | null
  stage_id: number
  posicao: number
  valor_negociado?: number | null
  origem?: 'radar' | 'manual' | string
  motivo_perda?: string | null
  ultimo_contato_em?: string | null
  proximo_contato_em?: string | null
  atualizado_em?: string | null
}

export type CrmActivityType = 'ligacao' | 'whatsapp' | 'email' | 'reuniao' | 'outro' | 'created' | 'stage_change'

export type CrmActivity = {
  id: number
  lead_id: number
  tipo: CrmActivityType | string
  descricao: string
  agendado_para?: string | null
  criado_em?: string | null
}

export type CrmLossReason = {
  id: number
  nome: string
  posicao: number
  criado_em?: string | null
}

export type CrmStageBatchItem = {
  id?: number | null
  nome: string
  cor?: string | null
}

export type CrmLead = CrmLeadLight & {
  cnpj_basico?: string | null
  pipeline_id: number
  notas: string
  criado_em?: string | null
  tipo_estabelecimento?: string | null
  situacao_descricao?: string | null
  porte_descricao?: string | null
  capital_social?: number | null
  natureza_descricao?: string | null
  cnae_fiscal_principal?: string | null
  cnae_descricao?: string | null
  bairro?: string | null
  logradouro?: string | null
  numero?: string | null
  cep?: string | null
  telefone_2?: string | null
  email?: string | null
  opcao_simples?: string | null
  data_inicio_atividade?: string | null
  idade_anos?: number | null
  socio_admin_nome?: string | null
  qtd_socios?: number | null
  qtd_filiais?: number | null
}

export type CrmLeadCreateManual = {
  origem: 'manual'
  razao_social: string
  telefone?: string | null
  email?: string | null
  uf?: string | null
  municipio_nome?: string | null
  cnpj?: string | null
  valor_negociado?: number | null
}

export type CrmBoard = {
  pipeline: { id: number; nome: string; criado_em?: string | null }
  stages: CrmStage[]
  leads: CrmLeadLight[]
  counts: Record<string, number>
  total: number
  max_leads: number
}

export class CrmConflictError extends Error {
  leadId: number
  constructor(leadId: number, message = 'Lead já está no CRM') {
    super(message)
    this.leadId = leadId
  }
}

export async function fetchCrmBoard(): Promise<CrmBoard> {
  const res = await apiFetch('/api/crm/board')
  if (redirectIfSubscriptionExpired(res)) {
    throw new Error('Assinatura expirada. Renove para continuar.')
  }
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao carregar CRM'))
  return res.json()
}

export async function lookupCrmLeads(cnpjs: string[]): Promise<Record<string, number>> {
  if (!cnpjs.length) return {}
  const res = await apiFetch('/api/crm/leads/lookup', {
    method: 'POST',
    body: JSON.stringify({ cnpjs: cnpjs.slice(0, 200) }),
  })
  if (redirectIfSubscriptionExpired(res)) {
    throw new Error('Assinatura expirada. Renove para continuar.')
  }
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha no lookup CRM'))
  const data = (await res.json()) as { map?: Record<string, number> }
  return data.map || {}
}

async function handleCrmCreateResponse(res: Response): Promise<CrmLead> {
  if (redirectIfSubscriptionExpired(res)) {
    throw new Error('Assinatura expirada. Renove para continuar.')
  }
  if (res.status === 409) {
    try {
      const data = await res.json()
      const detail = data?.detail
      const leadId =
        detail && typeof detail === 'object' && detail.lead_id != null
          ? Number(detail.lead_id)
          : NaN
      if (Number.isFinite(leadId)) {
        throw new CrmConflictError(leadId, String(detail.message || 'Lead já está no CRM'))
      }
    } catch (err) {
      if (err instanceof CrmConflictError) throw err
    }
    throw new Error('Lead já está no CRM')
  }
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao salvar no CRM'))
  return res.json()
}

export async function createCrmLead(cnpj: string, valorNegociado?: number | null): Promise<CrmLead> {
  const body: Record<string, unknown> = { origem: 'radar', cnpj }
  if (valorNegociado != null && Number.isFinite(valorNegociado)) {
    body.valor_negociado = valorNegociado
  }
  const res = await apiFetch('/api/crm/leads', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return handleCrmCreateResponse(res)
}

export async function createCrmLeadManual(payload: CrmLeadCreateManual): Promise<CrmLead> {
  const res = await apiFetch('/api/crm/leads', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return handleCrmCreateResponse(res)
}

export async function fetchCrmLead(id: number): Promise<CrmLead> {
  const res = await apiFetch(`/api/crm/leads/${id}`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao carregar lead'))
  return res.json()
}

export async function patchCrmLead(
  id: number,
  payload: {
    notas?: string
    valor_negociado?: number | null
    clear_valor_negociado?: boolean
    stage_id?: number
    before_id?: number | null
    after_id?: number | null
    motivo_perda?: string | null
    clear_motivo_perda?: boolean
    razao_social?: string | null
    nome_fantasia?: string | null
    telefone?: string | null
    email?: string | null
    uf?: string | null
    municipio_nome?: string | null
    cnpj?: string | null
    clear_cnpj?: boolean
  },
): Promise<CrmLead> {
  const res = await apiFetch(`/api/crm/leads/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao atualizar lead'))
  return res.json()
}

export async function putCrmStages(stages: CrmStageBatchItem[]): Promise<CrmStage[]> {
  const res = await apiFetch('/api/crm/stages', {
    method: 'PUT',
    body: JSON.stringify({ stages }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao salvar funil'))
  return res.json()
}

export async function fetchCrmLossReasons(): Promise<CrmLossReason[]> {
  const res = await apiFetch('/api/crm/loss-reasons')
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao carregar motivos'))
  return res.json()
}

export async function putCrmLossReasons(
  items: { id?: number | null; nome: string }[],
): Promise<CrmLossReason[]> {
  const res = await apiFetch('/api/crm/loss-reasons', {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao salvar motivos'))
  return res.json()
}

export async function deleteCrmLead(id: number): Promise<void> {
  const res = await apiFetch(`/api/crm/leads/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao remover lead'))
}

export async function refreshCrmLead(id: number): Promise<CrmLead> {
  const res = await apiFetch(`/api/crm/leads/${id}/refresh`, { method: 'POST' })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao atualizar dados'))
  return res.json()
}

export async function fetchCrmActivities(leadId: number): Promise<CrmActivity[]> {
  const res = await apiFetch(`/api/crm/leads/${leadId}/activities`)
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao carregar atividades'))
  const data = (await res.json()) as { items?: CrmActivity[] }
  return data.items || []
}

export async function createCrmActivity(
  leadId: number,
  body: { tipo: string; descricao: string; agendado_para?: string | null },
): Promise<{ activity: CrmActivity; lead: CrmLead }> {
  const res = await apiFetch(`/api/crm/leads/${leadId}/activities`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao registrar atividade'))
  return res.json()
}

export async function deleteCrmActivity(leadId: number, activityId: number): Promise<void> {
  const res = await apiFetch(`/api/crm/leads/${leadId}/activities/${activityId}`, {
    method: 'DELETE',
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao remover atividade'))
}

export async function createCrmStage(nome: string, cor?: string | null): Promise<CrmStage> {
  const res = await apiFetch('/api/crm/stages', {
    method: 'POST',
    body: JSON.stringify({ nome, cor: cor || null }),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao criar coluna'))
  return res.json()
}

export async function patchCrmStage(
  id: number,
  payload: {
    nome?: string
    cor?: string | null
    posicao?: number
    before_id?: number
    after_id?: number
  },
): Promise<CrmStage> {
  const res = await apiFetch(`/api/crm/stages/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao atualizar coluna'))
  return res.json()
}

export async function deleteCrmStage(id: number, moveTo?: number | null): Promise<void> {
  const qs = moveTo != null ? `?move_to=${moveTo}` : ''
  const res = await apiFetch(`/api/crm/stages/${id}${qs}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao excluir coluna'))
}

export async function downloadCrmCsv(params?: {
  q?: string
  stage_id?: number | null
}): Promise<void> {
  const p = new URLSearchParams()
  if (params?.q) p.set('q', params.q)
  if (params?.stage_id != null) p.set('stage_id', String(params.stage_id))
  const suffix = p.toString() ? `?${p}` : ''
  const res = await apiFetch(`/api/crm/export${suffix}`)
  if (redirectIfSubscriptionExpired(res)) {
    throw new Error('Assinatura expirada. Renove para continuar.')
  }
  if (!res.ok) throw new Error(await parseApiError(res, 'Falha ao exportar CRM'))
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `radar-crm-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function formatCnpj(cnpj?: string | null): string {
  if (!cnpj) return '—'
  const d = cnpj.replace(/\D/g, '').padStart(14, '0')
  if (d.replace(/0/g, '') === '' && !/\d/.test(cnpj)) return '—'
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

export function formatMoney(value?: number | null): string {
  if (value == null) return '—'
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function formatDate(value?: string | null): string {
  if (!value) return '—'
  const [y, m, d] = value.split('-')
  if (!y || !m || !d) return value
  return `${d}/${m}/${y}`
}

export function formatIdade(anos?: number | null): string {
  if (anos == null) return '—'
  if (anos === 0) return 'Menos de 1 ano'
  if (anos === 1) return '1 ano'
  return `${anos} anos`
}

export function formatCep(cep?: string | null): string {
  if (!cep) return ''
  const d = cep.replace(/\D/g, '')
  if (d.length !== 8) return cep
  return `${d.slice(0, 5)}-${d.slice(5)}`
}

export function formatPhone(phone?: string | null): string {
  if (!phone) return ''
  const parts = phone.trim().split(/\s+/)
  if (parts.length < 2) return phone
  const ddd = parts[0]
  const num = parts.slice(1).join('').replace(/\D/g, '')
  if (num.length === 9) return `(${ddd}) ${num.slice(0, 5)}-${num.slice(5)}`
  if (num.length === 8) return `(${ddd}) ${num.slice(0, 4)}-${num.slice(4)}`
  return phone
}

const PORTE_AMIGAVEL: Record<string, string> = {
  '00': 'Não informado',
  '01': 'Microempresa (ME)',
  '03': 'Pequena empresa (EPP)',
  '05': 'Médio e grande',
}

export function formatPorte(codigo?: string | null, fallback?: string | null): string {
  if (codigo && PORTE_AMIGAVEL[codigo]) return PORTE_AMIGAVEL[codigo]
  return fallback || '—'
}

/** Extrai só dígitos do telefone (DDD + número). */
export function phoneDigits(phone?: string | null): string {
  if (!phone) return ''
  return phone.replace(/\D/g, '')
}

/** Máscara de digitação BR: (11) 99999-9999 */
export function maskWhatsappBr(raw: string): string {
  let d = phoneDigits(raw)
  // Se colar com DDI 55, remove para mascarar só o local
  if (d.startsWith('55') && d.length > 11) d = d.slice(2)
  d = d.slice(0, 11)
  if (d.length === 0) return ''
  if (d.length <= 2) return `(${d}`
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) {
    return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  }
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

/**
 * Normaliza para WhatsApp BR: 55 + DDD + número (11 dígitos locais).
 * Celular antigo (8 dígitos começando com 6–9) ganha o nono dígito.
 */
export function normalizeWhatsappBr(phone?: string | null): string | null {
  let d = phoneDigits(phone)
  if (!d) return null

  if (d.startsWith('55') && d.length >= 12) {
    d = d.slice(2)
  }

  if (d.length === 10 && '6789'.includes(d[2])) {
    // Celular no formato antigo → inclui o 9
    d = `${d.slice(0, 2)}9${d.slice(2)}`
  }

  if (d.length === 10) {
    // Fixo: ainda gera link (alguns usam no WhatsApp Business)
    return `55${d}`
  }

  if (d.length === 11) return `55${d}`
  return null
}

/** Celular / número utilizável no WhatsApp. */
export function isCelularBr(phone?: string | null): boolean {
  return normalizeWhatsappBr(phone) != null
}

/** Link wa.me com DDI 55. */
export function whatsappUrl(phone?: string | null): string | null {
  const d = normalizeWhatsappBr(phone)
  if (!d) return null
  return `https://wa.me/${d}`
}

/**
 * Busca Google da empresa — só nome fantasia (teste de relevância no Maps).
 * Sem fantasia, cai na razão social.
 */
export function googleResearchUrl(item: Prospecto): string {
  const fantasia = item.nome_fantasia?.trim()
  const razao = item.razao_social?.trim()
  const nome = fantasia || razao
  if (!nome) {
    return `https://www.google.com/search?q=${encodeURIComponent('')}`
  }
  return `https://www.google.com/search?q=${encodeURIComponent(nome)}`
}

/**
 * Busca Google da pessoa (decisor/sócio/dono) — só o nome, sem filtros extras.
 */
export function googlePersonResearchUrl(
  nome: string,
  _opts?: {
    municipio?: string | null
    uf?: string | null
    empresa?: string | null
  },
): string | null {
  const name = nome?.trim()
  if (!name) return null
  return `https://www.google.com/search?q=${encodeURIComponent(name)}`
}
