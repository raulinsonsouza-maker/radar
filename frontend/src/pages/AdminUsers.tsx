import { useEffect, useState, type FormEvent } from 'react'
import {
  createAdminUser,
  fetchAdminUserDetail,
  fetchAdminUsers,
  formatCents,
  patchAdminUserBilling,
  type AuthUser,
  type PaymentRow,
  type UserActivity,
} from '../api'
import '../App.css'
import './admin-billing.css'

const TRIAL_OPTIONS = [7, 15, 30] as const

function statusLabel(status?: string | null) {
  const s = (status || '').toLowerCase()
  if (s === 'trialing') return 'Trial'
  if (s === 'active') return 'Ativo'
  if (s === 'expired') return 'Expirado'
  if (s === 'canceled' || s === 'cancelled') return 'Cancelado'
  if (s === 'past_due') return 'Inadimplente'
  if (s === 'pending') return 'Pendente'
  if (s === 'approved') return 'Aprovado'
  if (s === 'rejected') return 'Recusado'
  return status || '—'
}

function statusBadge(status?: string | null) {
  const s = (status || 'neutral').toLowerCase()
  const cls =
    s === 'active' || s === 'approved' || s === 'trialing'
      ? 'admin-badge admin-badge--active'
      : s === 'pending' || s === 'past_due'
        ? 'admin-badge admin-badge--pending'
        : s === 'expired' || s === 'canceled' || s === 'cancelled' || s === 'rejected'
          ? 'admin-badge admin-badge--expired'
          : 'admin-badge admin-badge--neutral'
  return <span className={cls}>{statusLabel(status)}</span>
}

function onlyDigits(v: string) {
  return v.replace(/\D/g, '')
}

function maskPhone(v: string) {
  const d = onlyDigits(v).slice(0, 11)
  if (d.length <= 10) {
    return d
      .replace(/(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{4})(\d)/, '$1-$2')
  }
  return d
    .replace(/(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d)/, '$1-$2')
}

function formatDt(iso?: string | null) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return '—'
  }
}

function methodLabel(method?: string | null) {
  const m = (method || '').toLowerCase()
  if (m === 'pix') return 'Pix'
  if (m === 'credit_card') return 'Cartão'
  return method || '—'
}

function EyeIcon({ open }: { open: boolean }) {
  return open ? (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path
        fill="currentColor"
        d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2.5A2.5 2.5 0 1 0 12 9a2.5 2.5 0 0 0 0 5z"
      />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path
        fill="currentColor"
        d="M3.3 2.5 2 3.8l3.1 3.1C3.2 8.5 1.8 10.4 1.2 12c.7 1.8 3.8 7 10.8 7 2 0 3.7-.4 5.1-1l2.9 2.9 1.3-1.3L3.3 2.5zM12 17c-5.2 0-7.8-3.8-8.7-5 .5-.8 1.6-2.3 3.3-3.4l1.7 1.7A5 5 0 0 0 12 17zm2.9-3.2-1.5-1.5c.1-.2.1-.4.1-.7a2.5 2.5 0 0 0-2.5-2.5c-.2 0-.4 0-.7.1L8.8 7.7A5 5 0 0 1 17 12c0 .5-.1 1-.3 1.4l1.7 1.7c1-.8 1.8-1.8 2.3-2.4-.9-1.2-3.5-5.7-8.7-5.7-1.1 0-2.1.2-3 .4l1.6 1.6c.4-.1.8-.2 1.3-.2 3.3 0 6 2.7 6 6 0 .5-.1.9-.2 1.3z"
      />
    </svg>
  )
}

function formatInt(n?: number | null) {
  return new Intl.NumberFormat('pt-BR').format(Number(n || 0))
}

function engagementBadge(act?: UserActivity | null) {
  if (!act) {
    return <span className="admin-badge admin-badge--neutral">Sem uso ainda</span>
  }
  if (act.total_searches > 0 || act.crm_leads_count > 0) {
    return <span className="admin-badge admin-badge--active">Ativo no uso</span>
  }
  if (act.last_activity_at) {
    return <span className="admin-badge admin-badge--trial">Só acessou</span>
  }
  return <span className="admin-badge admin-badge--neutral">Sem uso ainda</span>
}

function usageSummaryCell(act?: UserActivity | null) {
  if (!act) return <span className="muted">Sem uso</span>
  const parts: string[] = []
  if (act.total_searches > 0) {
    parts.push(`${formatInt(act.total_searches)} ${act.total_searches === 1 ? 'pesquisa' : 'pesquisas'}`)
  }
  if (act.crm_leads_count > 0) {
    parts.push(`CRM (${formatInt(act.crm_leads_count)})`)
  }
  if (parts.length) {
    return <span className="admin-usage-cell admin-usage-cell--active">{parts.join(' · ')}</span>
  }
  if (act.last_activity_at) {
    return <span className="admin-usage-cell">Só acessou</span>
  }
  return <span className="muted">Sem uso</span>
}

const SEM_REGISTRO = 'Sem registro'

function canalKey(u: { origem_canal?: string | null }): string {
  return (u.origem_canal || '').trim() || SEM_REGISTRO
}

function canalBadge(canal?: string | null) {
  const label = (canal || '').trim()
  if (!label) return <span className="admin-badge admin-badge--neutral">{SEM_REGISTRO}</span>
  const lower = label.toLowerCase()
  let tone = 'admin-badge--neutral'
  if (lower.startsWith('google ads')) tone = 'admin-badge--google'
  else if (lower.startsWith('meta ads')) tone = 'admin-badge--meta'
  else if (lower.startsWith('google (')) tone = 'admin-badge--google-org'
  else if (lower.startsWith('meta (')) tone = 'admin-badge--meta-org'
  return <span className={`admin-badge ${tone}`}>{label}</span>
}

export default function AdminUsers() {
  const [users, setUsers] = useState<AuthUser[]>([])
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [canal, setCanal] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<{
    user: AuthUser
    payments: PaymentRow[]
    events: { id: number; event_type: string; detail?: string; criado_em?: string }[]
    activity?: UserActivity
    temporary_password?: string
  } | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [telefone, setTelefone] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<'cliente' | 'admin'>('cliente')
  const [trialDays, setTrialDays] = useState<7 | 15 | 30>(7)
  const [saving, setSaving] = useState(false)

  const canaisDisponiveis = Array.from(new Set(users.map(canalKey))).sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  )
  const visibleUsers = canal ? users.filter((u) => canalKey(u) === canal) : users

  async function load() {
    setLoading(true)
    setError(null)
    try {
      setUsers(await fetchAdminUsers({ q: q || undefined, status: status || undefined }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao listar usuários')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  function resetCreateForm() {
    setNome('')
    setEmail('')
    setTelefone('')
    setPassword('')
    setShowPassword(false)
    setRole('cliente')
    setTrialDays(7)
  }

  function closeCreate() {
    setCreateOpen(false)
    resetCreateForm()
  }

  async function openUser(id: number) {
    setSelected(id)
    setDetail(null)
    try {
      setDetail(await fetchAdminUserDetail(id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha')
    }
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    setMsg(null)
    try {
      const created = await createAdminUser({
        nome: nome.trim(),
        email: email.trim(),
        password,
        telefone: telefone ? onlyDigits(telefone) : undefined,
        role,
        ativo: true,
        extend_days: role === 'cliente' ? trialDays : undefined,
      })
      closeCreate()
      setMsg(
        role === 'cliente'
          ? `${created.nome} criado com trial de ${trialDays} dias (sem pagamento).`
          : `${created.nome} criado como admin.`,
      )
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar')
    } finally {
      setSaving(false)
    }
  }

  async function action(payload: Record<string, unknown>) {
    if (!selected) return
    setError(null)
    try {
      const d = await patchAdminUserBilling(selected, payload)
      setDetail(d)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha')
    }
  }

  return (
    <div className="shell admin-page admin-billing">
      <div className="panel">
        <div className="admin-page-head">
          <div>
            <h2>Usuários</h2>
            <p>{users.length} cadastrados · clique em uma linha para gerenciar</p>
          </div>
          <div className="admin-page-head__actions">
            <button
              type="button"
              className="button button--amber"
              onClick={() => {
                resetCreateForm()
                setCreateOpen(true)
              }}
            >
              Novo usuário
            </button>
          </div>
        </div>

        {error && (
          <div className="banner error" role="alert">
            {error}
          </div>
        )}
        {msg && (
          <div className="banner admin-banner-ok" role="status">
            {msg}
          </div>
        )}

        <div className="admin-toolbar">
          <label className="admin-toolbar__field admin-toolbar__field--grow">
            <span>Busca</span>
            <input
              placeholder="Nome, e-mail ou telefone"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void load()
              }}
            />
          </label>
          <label className="admin-toolbar__field">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Todos</option>
              <option value="active">Ativo</option>
              <option value="trialing">Trial</option>
              <option value="expired">Expirado</option>
              <option value="past_due">Em atraso</option>
              <option value="canceled">Cancelado</option>
            </select>
          </label>
          <label className="admin-toolbar__field">
            <span>Canal</span>
            <select value={canal} onChange={(e) => setCanal(e.target.value)}>
              <option value="">Todos</option>
              {canaisDisponiveis.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <div className="admin-toolbar__actions">
            <button type="button" className="button button--ghost" onClick={() => void load()}>
              Filtrar
            </button>
          </div>
        </div>

        {loading ? (
          <p className="muted">Carregando…</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>E-mail</th>
                  <th>Canal</th>
                  <th>Status</th>
                  <th>Uso</th>
                  <th>Expira</th>
                  <th>Ativo</th>
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map((u) => (
                  <tr key={u.id} onClick={() => void openUser(u.id)} className="is-clickable">
                    <td>{u.nome}</td>
                    <td>{u.email}</td>
                    <td>{canalBadge(u.origem_canal)}</td>
                    <td>{statusBadge(u.subscription?.status)}</td>
                    <td>{usageSummaryCell(u.activity)}</td>
                    <td>
                      {u.subscription?.expires_at
                        ? new Date(u.subscription.expires_at).toLocaleDateString('pt-BR')
                        : '—'}
                    </td>
                    <td>{u.ativo ? 'Sim' : 'Não'}</td>
                  </tr>
                ))}
                {!users.length && (
                  <tr>
                    <td colSpan={7} className="muted">
                      Nenhum usuário encontrado
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {createOpen && (
        <div className="admin-modal" role="dialog" aria-modal="true" onClick={closeCreate}>
          <div className="admin-modal__card admin-modal__card--form" onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <h3>Novo usuário</h3>
                <p>
                  Criação pelo admin libera <strong>trial gratuito</strong> — sem cobrança no Mercado
                  Pago. Depois o cliente pode assinar no checkout.
                </p>
              </div>
              <button type="button" className="button button--ghost button--small" onClick={closeCreate}>
                Fechar
              </button>
            </header>

            <form className="admin-settings-form" onSubmit={(e) => void onCreate(e)}>
              <div className="admin-settings-form__grid">
                <label>
                  Nome
                  <input
                    required
                    autoComplete="name"
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Nome completo"
                  />
                </label>
                <label>
                  E-mail
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@empresa.com"
                  />
                </label>
                <label>
                  Telefone
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    value={telefone}
                    onChange={(e) => setTelefone(maskPhone(e.target.value))}
                    placeholder="(11) 99999-9999"
                  />
                </label>
                <label>
                  Perfil
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'cliente' | 'admin')}
                  >
                    <option value="cliente">Cliente</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
                <label className="admin-settings-form__full">
                  Senha inicial
                  <div className="admin-password-field">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mín. 8 chars, letra, número e especial"
                    />
                    <button
                      type="button"
                      className="admin-password-field__toggle"
                      tabIndex={-1}
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      <EyeIcon open={showPassword} />
                    </button>
                  </div>
                </label>
              </div>

              {role === 'cliente' && (
                <fieldset className="admin-trial-fieldset">
                  <legend>Trial gratuito</legend>
                  <p className="admin-settings-lead">
                    O usuário entra direto no Radar sem pagar. Ao acabar o trial, precisa assinar.
                  </p>
                  <div className="admin-trial-options" role="radiogroup" aria-label="Dias de trial">
                    {TRIAL_OPTIONS.map((days) => (
                      <label
                        key={days}
                        className={`admin-trial-option ${trialDays === days ? 'is-active' : ''}`}
                      >
                        <input
                          type="radio"
                          name="trial"
                          checked={trialDays === days}
                          onChange={() => setTrialDays(days)}
                        />
                        <strong>{days} dias</strong>
                        <small>{days === 7 ? 'Curto' : days === 15 ? 'Padrão' : 'Estendido'}</small>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div className="admin-settings-actions">
                <button type="button" className="button button--ghost" onClick={closeCreate}>
                  Cancelar
                </button>
                <button type="submit" className="button button--amber" disabled={saving}>
                  {saving
                    ? 'Criando…'
                    : role === 'cliente'
                      ? `Criar com trial de ${trialDays} dias`
                      : 'Criar admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selected && detail && (
        <div
          className="admin-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-modal-title"
          onClick={() => setSelected(null)}
        >
          <div
            className="admin-modal__card admin-modal__card--user"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="admin-user-modal__head">
              <div className="admin-user-modal__identity">
                <div className="admin-user-modal__avatar" aria-hidden>
                  {(detail.user.nome || '?').trim().charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3 id="admin-user-modal-title">{detail.user.nome}</h3>
                  <a className="admin-user-modal__email" href={`mailto:${detail.user.email}`}>
                    {detail.user.email}
                  </a>
                  <div className="admin-user-modal__badges">
                    {statusBadge(detail.user.subscription?.status)}
                    {engagementBadge(detail.activity)}
                    <span
                      className={
                        detail.user.ativo
                          ? 'admin-badge admin-badge--active'
                          : 'admin-badge admin-badge--expired'
                      }
                    >
                      {detail.user.ativo ? 'Conta ativa' : 'Conta desativada'}
                    </span>
                    <span className="admin-badge admin-badge--neutral">
                      {detail.user.role === 'admin' ? 'Admin' : 'Cliente'}
                    </span>
                    {detail.user.origem ? (
                      <span className="admin-badge admin-badge--neutral">
                        via {detail.user.origem}
                      </span>
                    ) : null}
                    {canalBadge(detail.user.origem_canal)}
                    {detail.user.origem_detalhe?.utm_campaign ? (
                      <span className="admin-badge admin-badge--neutral">
                        campanha: {detail.user.origem_detalhe.utm_campaign}
                      </span>
                    ) : null}
                  </div>
                  {(detail.user.origem_detalhe?.lp ||
                    detail.user.origem_detalhe?.perfil ||
                    detail.user.origem_detalhe?.gargalo ||
                    detail.user.origem_detalhe?.nicho ||
                    detail.user.origem_detalhe?.uf ||
                    detail.user.origem_detalhe?.porte ||
                    detail.user.origem_detalhe?.total_estimado ||
                    detail.user.origem_detalhe?.cliente_ideal) && (
                    <div className="admin-user-qual">
                      {detail.user.origem_detalhe?.lp && (
                        <span>
                          <strong>LP:</strong>{' '}
                          {detail.user.origem_detalhe.lp === 'chat_comecar'
                            ? '/comecar (Chat)'
                            : detail.user.origem_detalhe.lp === 'estime_seu_mercado'
                              ? '/estime-seu-mercado'
                              : detail.user.origem_detalhe.lp}
                        </span>
                      )}
                      {detail.user.origem_detalhe?.perfil && (
                        <span>
                          <strong>Perfil:</strong> {detail.user.origem_detalhe.perfil}
                        </span>
                      )}
                      {detail.user.origem_detalhe?.gargalo && (
                        <span>
                          <strong>Dor:</strong> {detail.user.origem_detalhe.gargalo}
                        </span>
                      )}
                      {detail.user.origem_detalhe?.nicho && (
                        <span>
                          <strong>Setor:</strong> {detail.user.origem_detalhe.nicho}
                        </span>
                      )}
                      {detail.user.origem_detalhe?.uf && (
                        <span>
                          <strong>Região/UFs:</strong>{' '}
                          {detail.user.origem_detalhe.uf === 'BR'
                            ? 'Brasil todo'
                            : detail.user.origem_detalhe.uf}
                        </span>
                      )}
                      {detail.user.origem_detalhe?.porte && (
                        <span>
                          <strong>Porte:</strong>{' '}
                          {detail.user.origem_detalhe.porte === '01'
                            ? 'Microempresa (ME)'
                            : detail.user.origem_detalhe.porte === '03'
                              ? 'Pequena empresa (EPP)'
                              : detail.user.origem_detalhe.porte === '05'
                                ? 'Médio e grande porte'
                                : detail.user.origem_detalhe.porte}
                        </span>
                      )}
                      {detail.user.origem_detalhe?.total_estimado && (
                        <span>
                          <strong>Mercado estimado:</strong>{' '}
                          {Number.isFinite(Number(detail.user.origem_detalhe.total_estimado))
                            ? new Intl.NumberFormat('pt-BR').format(
                                Number(detail.user.origem_detalhe.total_estimado),
                              )
                            : detail.user.origem_detalhe.total_estimado}{' '}
                          empresas
                        </span>
                      )}
                      {detail.user.origem_detalhe?.cliente_ideal && (
                        <span>
                          <strong>Alvo:</strong> {detail.user.origem_detalhe.cliente_ideal}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => setSelected(null)}
              >
                Fechar
              </button>
            </header>

            <dl className="admin-user-modal__grid">
              <div>
                <dt>Telefone</dt>
                <dd>
                  {detail.user.telefone ? (
                    <a
                      href={`https://wa.me/55${onlyDigits(detail.user.telefone)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {maskPhone(detail.user.telefone)}
                    </a>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div>
                <dt>Assinatura</dt>
                <dd>{statusLabel(detail.user.subscription?.status)}</dd>
              </div>
              <div>
                <dt>Expira em</dt>
                <dd>
                  {detail.user.subscription?.expires_at
                    ? formatDt(detail.user.subscription.expires_at)
                    : '—'}
                  {detail.user.subscription?.days_left != null ? (
                    <small className="admin-user-modal__hint">
                      {detail.user.subscription.days_left} dia
                      {detail.user.subscription.days_left === 1 ? '' : 's'} restantes
                    </small>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Último pagamento</dt>
                <dd>{formatDt(detail.user.last_payment_at)}</dd>
              </div>
              <div>
                <dt>Criado em</dt>
                <dd>{formatDt(detail.user.criado_em)}</dd>
              </div>
              <div>
                <dt>Último login</dt>
                <dd>{formatDt(detail.user.ultimo_login)}</dd>
              </div>
              <div className="admin-user-modal__grid-span">
                <dt>Assinatura Mercado Pago</dt>
                <dd className="admin-user-modal__mono">
                  {detail.user.mp_subscription_id || 'Sem recorrência'}
                </dd>
              </div>
            </dl>

            <section className="admin-user-modal__section admin-user-activity">
              <div className="admin-user-activity__head">
                <h4>Uso da plataforma</h4>
                {detail.user.telefone ? (
                  <a
                    className="admin-user-activity__wpp"
                    href={`https://wa.me/55${onlyDigits(detail.user.telefone)}?text=${encodeURIComponent(
                      `Olá ${detail.user.nome.split(' ')[0] || ''}! Tudo bem? Vi seu cadastro no Radar Symbius — conseguiu encontrar as empresas que procurava?`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Chamar no WhatsApp
                  </a>
                ) : null}
              </div>

              <div className="admin-user-activity__grid">
                <div className="admin-user-activity__card">
                  <span>Pesquisas feitas</span>
                  <strong>{formatInt(detail.activity?.total_searches)}</strong>
                  <small>
                    {detail.activity?.total_records_viewed
                      ? `${formatInt(detail.activity.total_records_viewed)} empresas vistas`
                      : 'Nenhuma pesquisa ainda'}
                  </small>
                </div>

                <div className="admin-user-activity__card">
                  <span>Dias com acesso</span>
                  <strong>{formatInt(detail.activity?.active_days)}</strong>
                  <small>
                    {detail.activity?.first_activity_at
                      ? `1º uso em ${formatDt(detail.activity.first_activity_at)}`
                      : 'Sem dias de uso registrados'}
                  </small>
                </div>

                <div className="admin-user-activity__card">
                  <span>Uso do CRM</span>
                  <strong>
                    {(detail.activity?.crm_leads_count || 0) > 0 ? 'Usou' : 'Não usou'}
                  </strong>
                  <small>
                    {(detail.activity?.crm_leads_count || 0) > 0
                      ? `${formatInt(detail.activity?.crm_leads_count)} ${
                          detail.activity?.crm_leads_count === 1 ? 'lead salvo' : 'leads salvos'
                        }`
                      : 'Nenhum lead salvo no CRM'}
                  </small>
                </div>

                <div className="admin-user-activity__card">
                  <span>Última atividade</span>
                  <strong className="admin-user-activity__date">
                    {detail.activity?.last_activity_at
                      ? formatDt(detail.activity.last_activity_at)
                      : 'Nenhuma'}
                  </strong>
                  <small>
                    {detail.activity?.last_crm_at
                      ? `Último CRM: ${formatDt(detail.activity.last_crm_at)}`
                      : 'Login, busca ou CRM'}
                  </small>
                </div>
              </div>
            </section>

            {detail.temporary_password && (
              <div className="banner admin-banner-ok" role="status">
                Senha temporária gerada:{' '}
                <code className="admin-user-modal__temp-pw">{detail.temporary_password}</code>
              </div>
            )}

            <section className="admin-user-modal__section">
              <h4>Estender acesso</h4>
              <div className="admin-modal__actions admin-modal__actions--extend">
                <button type="button" onClick={() => void action({ extend_days: 7 })}>
                  +7 dias
                </button>
                <button type="button" onClick={() => void action({ extend_days: 15 })}>
                  +15 dias
                </button>
                <button
                  type="button"
                  className="admin-modal__action--primary"
                  onClick={() => void action({ extend_days: 30 })}
                >
                  +30 dias
                </button>
              </div>
            </section>

            <section className="admin-user-modal__section">
              <h4>Conta</h4>
              <div className="admin-modal__actions">
                <button type="button" onClick={() => void action({ resend_welcome: true })}>
                  Reenviar e-mail de boas-vindas
                </button>
                <button type="button" onClick={() => void action({ reset_password_random: true })}>
                  Gerar nova senha
                </button>
                <button type="button" onClick={() => void action({ ativo: !detail.user.ativo })}>
                  {detail.user.ativo ? 'Desativar conta' : 'Reativar conta'}
                </button>
              </div>
            </section>

            <section className="admin-user-modal__section">
              <h4>Cobrança</h4>
              <div className="admin-modal__actions">
                <button
                  type="button"
                  className="admin-modal__action--danger"
                  disabled={!detail.user.mp_subscription_id}
                  title={
                    detail.user.mp_subscription_id
                      ? 'Cancela a assinatura recorrente no Mercado Pago'
                      : 'Cliente sem recorrência ativa'
                  }
                  onClick={() => {
                    if (
                      !window.confirm(
                        'Cancelar a recorrência deste cliente no Mercado Pago?',
                      )
                    ) {
                      return
                    }
                    void action({ cancel_subscription: true })
                  }}
                >
                  Cancelar recorrência
                </button>
              </div>
            </section>

            <section className="admin-user-modal__section">
              <h4>Pagamentos ({detail.payments.length})</h4>
              <ul className="admin-list admin-list--detail">
                {detail.payments.map((p) => (
                  <li key={p.id}>
                    <div className="admin-list__main">
                      <strong>{methodLabel(p.method)}</strong>
                      <small>
                        {formatDt(p.paid_at || p.criado_em)}
                        {p.mp_payment_id ? ` · MP ${p.mp_payment_id}` : ''}
                      </small>
                    </div>
                    <b>{formatCents(p.amount_cents)}</b>
                    {statusBadge(p.status)}
                  </li>
                ))}
                {!detail.payments.length && (
                  <li className="muted">Nenhum pagamento registrado</li>
                )}
              </ul>
            </section>

            <section className="admin-user-modal__section">
              <h4>Eventos ({detail.events.length})</h4>
              <ul className="admin-list admin-list--detail">
                {detail.events.map((ev) => (
                  <li key={ev.id}>
                    <div className="admin-list__main">
                      <strong>{ev.event_type}</strong>
                      <small>{ev.detail || '—'}</small>
                    </div>
                    <small className="admin-list__time">{formatDt(ev.criado_em)}</small>
                  </li>
                ))}
                {!detail.events.length && <li className="muted">Nenhum evento</li>}
              </ul>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
