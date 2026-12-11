import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  getMetaClickIds,
  setMetaAdvancedMatching,
  trackEvent,
  trackMetaViewContent,
  trackTrialStarted,
} from '../analytics'
import {
  defaultFilters,
  registerCheckoutAccount,
  saveFilters,
  setSession,
} from '../api'
import { getAttribution } from '../attribution'
import { useAuth } from '../auth/AuthContext'
import { BrazilMap } from '../components/BrazilMap'
import { GoogleAuthButton } from '../components/GoogleAuthButton'
import {
  PORTES,
  REGIOES,
  SETORES,
  fetchMarketEstimate,
  fmtNumber,
  maskPhone,
  onlyDigits,
  type EstimateResult,
  type RegiaoOption,
} from '../components/marketEstimateShared'
import { SectorIcon } from '../components/SectorIcon'
import './landing-estimate.css'
import './landing-chat.css'

const TOTAL_STEPS = 7
const CHAT_STATE_KEY = 'symbius_chat_lp_v1'

type SavedChatState = {
  step?: number
  nome?: string
  gargaloLabel?: string
  perfil?: string
  setor?: string
  setorLabel?: string
  regiaoId?: string
  selectedUfs?: string[]
  porte?: string
  result?: EstimateResult | null
  telefone?: string
  email?: string
}

function loadChatState(): SavedChatState {
  if (typeof window === 'undefined') return {}
  try {
    const raw = sessionStorage.getItem(CHAT_STATE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

type GargaloOption = {
  label: string
  reply: string
}

const GARGALOS: GargaloOption[] = [
  {
    label: 'Fico dependendo de indicação e as vendas oscilam',
    reply:
      'Indicação é ótima, mas não dá previsibilidade. Aqui você decide quantas empresas abordar toda semana.',
  },
  {
    label: 'Gasto com anúncio e só chega curioso',
    reply:
      'No Radar você não paga por clique de curioso — você escolhe direto as empresas que têm perfil de compra.',
  },
  {
    label: 'Não sei quais empresas abordar hoje',
    reply:
      'Você vai ver em segundos as empresas ativas do seu segmento com telefone e e-mail para abordar hoje mesmo.',
  },
  {
    label: 'Mando mensagem e acabo perdendo o contato',
    reply:
      'Além da base completa, o Radar já vem com CRM integrado para você acompanhar cada conversa sem perder venda.',
  },
]

const PERFIS = [
  'Sou dono ou sócio da empresa',
  'Trabalho com vendas / comercial',
  'Tenho agência ou consultoria',
  'Presto serviços para empresas',
  'Outro',
]

function firstName(full: string): string {
  const part = full.trim().split(/\s+/)[0]
  return part || full.trim()
}

function isValidEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim())
}

function RadarAvatar() {
  return (
    <div className="lc-avatar" aria-hidden="true">
      <span className="lc-avatar__ring" />
    </div>
  )
}

export default function LandingChat() {
  const navigate = useNavigate()
  const { refresh, loginWithGoogle } = useAuth()
  const initial = useMemo(() => loadChatState(), [])

  // Step 1..7
  const [step, setStep] = useState<number>(() => {
    const s = Number(initial.step)
    return Number.isInteger(s) && s >= 1 && s <= TOTAL_STEPS ? s : 1
  })

  // Respostas coletadas no chat
  const [nome, setNome] = useState(() => initial.nome || '')
  const [gargalo, setGargalo] = useState<GargaloOption | null>(
    () => GARGALOS.find((g) => g.label === initial.gargaloLabel) || null,
  )
  const [perfil, setPerfil] = useState(() => initial.perfil || '')

  // Filtros de mercado (Etapas 4, 5, 6)
  const [setorQuery, setSetorQuery] = useState('')
  const [setor, setSetor] = useState(() => initial.setor || '')
  const [setorLabel, setSetorLabel] = useState(() => initial.setorLabel || '')
  const [regiaoId, setRegiaoId] = useState(() => initial.regiaoId ?? 'BR')
  const [selectedUfs, setSelectedUfs] = useState<string[]>(() =>
    Array.isArray(initial.selectedUfs) ? initial.selectedUfs : [],
  )
  const [porte, setPorte] = useState(() => initial.porte || '')

  // Resultado real da base (Etapa 7)
  const [result, setResult] = useState<EstimateResult | null>(() => initial.result || null)
  const [loadingEstimate, setLoadingEstimate] = useState(false)

  // Modal de cadastro com trial ativo
  const [modalOpen, setModalOpen] = useState(false)
  const [telefone, setTelefone] = useState(() => initial.telefone || '')
  const [email, setEmail] = useState(() => initial.email || '')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [googlePending, setGooglePending] = useState<{ credential: string; email: string } | null>(
    null,
  )
  const [emailStep, setEmailStep] = useState(false)

  // Inputs temporários e erros
  const [draft, setDraft] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [alreadyExists, setAlreadyExists] = useState(false)

  const bottomRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    document.title = 'Radar Symbius — Descubra seu mercado B2B'
    trackMetaViewContent({
      contentName: 'Chat começar',
      contentCategory: 'landing_chat',
    })
  }, [])

  useEffect(() => {
    try {
      const payload: SavedChatState = {
        step,
        nome,
        gargaloLabel: gargalo?.label || '',
        perfil,
        setor,
        setorLabel,
        regiaoId,
        selectedUfs,
        porte,
        result,
        telefone,
        email,
      }
      sessionStorage.setItem(CHAT_STATE_KEY, JSON.stringify(payload))
    } catch {
      /* storage indisponível */
    }
  }, [step, nome, gargalo, perfil, setor, setorLabel, regiaoId, selectedUfs, porte, result, telefone, email])

  useEffect(() => {
    if (step !== 7 || result) return
    setLoadingEstimate(true)
    fetchMarketEstimate(setor, selectedUfs, porte)
      .then((data) => setResult(data))
      .catch(() => {})
      .finally(() => setLoadingEstimate(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    if (step === 1) {
      const t = window.setTimeout(() => {
        inputRef.current?.focus()
      }, 180)
      return () => window.clearTimeout(t)
    }
  }, [step])

  useEffect(() => {
    if (!modalOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) setModalOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [modalOpen, submitting])

  const visibleSetores = useMemo(() => {
    const q = setorQuery.trim().toLowerCase()
    if (!q) return SETORES
    return SETORES.filter((item) => item.nome.toLowerCase().includes(q))
  }, [setorQuery])

  const matchedRegion = REGIOES.find(
    (r) =>
      r.ufs.length > 0 &&
      r.ufs.length === selectedUfs.length &&
      r.ufs.every((u) => selectedUfs.includes(u)),
  )

  const regiaoResumo =
    selectedUfs.length === 0
      ? 'Brasil todo'
      : matchedRegion
        ? `${matchedRegion.nome} (${selectedUfs.join(', ')})`
        : selectedUfs.join(', ')

  const porteLabel = PORTES.find((p) => p.codigo === porte)?.label || 'Todos os portes'

  const activeSummary = [setorLabel || 'Todos os setores', regiaoResumo, porteLabel].join(' · ')

  function selectRegiao(r: RegiaoOption) {
    setRegiaoId(r.id)
    setSelectedUfs(r.ufs)
  }

  function toggleUf(sigla: string) {
    setRegiaoId('')
    setSelectedUfs((prev) =>
      prev.includes(sigla) ? prev.filter((u) => u !== sigla) : [...prev, sigla].sort(),
    )
  }

  function submitStep1(e: FormEvent) {
    e.preventDefault()
    const clean = draft.trim()
    if (clean.length < 2) {
      setFieldError('Informe seu nome para continuar.')
      return
    }
    setFieldError(null)
    setNome(clean)
    setDraft('')
    trackEvent('chat_lp_step', { step: 1 })
    setStep(2)
  }

  function pickGargalo(opt: GargaloOption) {
    setFieldError(null)
    setGargalo(opt)
    trackEvent('chat_lp_step', { step: 2, gargalo: opt.label })
    setStep(3)
  }

  function pickPerfil(choice: string) {
    setFieldError(null)
    setPerfil(choice)
    trackEvent('chat_lp_step', { step: 3, perfil: choice })
    setStep(4)
  }

  function pickSetor(slug: string, label: string) {
    setFieldError(null)
    setSetor(slug)
    setSetorLabel(label)
    trackEvent('chat_lp_step', { step: 4, setor: slug || 'todos' })
    setStep(5)
  }

  function confirmRegiao() {
    setFieldError(null)
    trackEvent('chat_lp_step', {
      step: 5,
      uf: selectedUfs.length ? selectedUfs.join(',') : 'BR',
    })
    setStep(6)
  }

  function pickPorte(codigo: string) {
    setFieldError(null)
    setPorte(codigo)
    trackEvent('chat_lp_step', { step: 6, porte: codigo || 'todos' })
    setStep(7)
    setLoadingEstimate(true)
    fetchMarketEstimate(setor, selectedUfs, codigo)
      .then((data) => {
        setResult(data)
        trackEvent('chat_lp_estimate_ready', {
          setor: setor || 'todos',
          uf: selectedUfs.length ? selectedUfs.join(',') : 'BR',
          porte: codigo || 'todos',
          total: data.total_ativas,
        })
      })
      .catch(() => {
        setResult(null)
      })
      .finally(() => {
        setLoadingEstimate(false)
      })
  }

  async function handleGoogleCredential(credential: string) {
    setModalError(null)
    setAlreadyExists(false)
    setSubmitting(true)
    try {
      const qual = {
        lp: 'chat_comecar',
        perfil,
        gargalo: gargalo?.label || '',
        ...(setorLabel ? { nicho: setorLabel } : { nicho: 'Todos os setores' }),
        uf: selectedUfs.length ? selectedUfs.join(',') : 'BR',
        ...(porte ? { porte } : {}),
        ...(result ? { total_estimado: String(result.total_ativas) } : {}),
      }
      const phoneDigits = onlyDigits(telefone)
      const res = await loginWithGoogle({
        credential,
        nome: nome.trim() || undefined,
        telefone: phoneDigits.length >= 10 ? phoneDigits : undefined,
        attribution: getAttribution() as Record<string, unknown>,
        qualification: qual,
      })
      if ('needs_profile' in res && res.needs_profile) {
        setGooglePending({ credential, email: res.email })
        if (!nome.trim() && res.nome) setNome(res.nome)
        return
      }
      if ('user' in res) {
        if (res.is_new_user) {
          trackTrialStarted({
            userId: res.user.id,
            trialDays: res.trial_days ?? 15,
            eventId: res.meta_event_id || undefined,
            email: res.user.email,
            phone: phoneDigits,
            nome: res.user.nome || nome.trim(),
          })
        }
        saveFilters({
          ...defaultFilters,
          setores: setor ? [setor] : [],
          ufs: selectedUfs,
          porte: porte || '',
        })
        navigate('/app', { replace: true })
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Falha ao entrar com Google')
    } finally {
      setSubmitting(false)
    }
  }

  async function onSubmitModal(e: FormEvent) {
    e.preventDefault()
    setModalError(null)
    setAlreadyExists(false)
    if (googlePending) {
      const phoneDigits = onlyDigits(telefone)
      if (!nome.trim() || nome.trim().length < 2) {
        setModalError('Informe seu nome.')
        return
      }
      if (phoneDigits.length < 10 || phoneDigits.length > 11) {
        setModalError('Informe um WhatsApp válido com DDD.')
        return
      }
      await handleGoogleCredential(googlePending.credential)
      return
    }

    const cleanEmail = email.trim().toLowerCase()
    if (!emailStep) {
      if (!isValidEmail(cleanEmail)) {
        setModalError('Informe um e-mail válido para continuar.')
        return
      }
      setEmailStep(true)
      return
    }

    const cleanName = nome.trim()
    const phoneDigits = onlyDigits(telefone)

    if (cleanName.length < 2) {
      setModalError('Informe seu nome.')
      return
    }
    if (phoneDigits.length < 10) {
      setModalError('Informe um WhatsApp válido com DDD.')
      return
    }
    if (!isValidEmail(cleanEmail)) {
      setModalError('Informe um e-mail válido.')
      return
    }
    if (password.length < 6) {
      setModalError('Crie uma senha com pelo menos 6 caracteres.')
      return
    }

    setSubmitting(true)
    try {
      const parts = cleanName.split(/\s+/)
      setMetaAdvancedMatching({
        email: cleanEmail,
        phone: phoneDigits,
        firstName: parts[0],
        lastName: parts.length > 1 ? parts.slice(1).join(' ') : undefined,
      })

      const account = await registerCheckoutAccount({
        nome: cleanName,
        email: cleanEmail,
        telefone: phoneDigits,
        password,
        renew: false,
        ...getMetaClickIds(),
        attribution: getAttribution(),
        qualification: {
          lp: 'chat_comecar',
          perfil,
          gargalo: gargalo?.label || '',
          ...(setorLabel ? { nicho: setorLabel } : { nicho: 'Todos os setores' }),
          uf: selectedUfs.length ? selectedUfs.join(',') : 'BR',
          ...(porte ? { porte } : {}),
          ...(result ? { total_estimado: String(result.total_ativas) } : {}),
        },
      })

      setSession(account.access_token, account.user)
      await refresh()

      if (account.trial_started) {
        trackTrialStarted({
          userId: account.user.id,
          trialDays: account.trial_days ?? 15,
          eventId: account.meta_event_id || undefined,
          email: account.user.email || cleanEmail,
          phone: phoneDigits,
          nome: account.user.nome || cleanName,
        })
      }

      try {
        sessionStorage.removeItem(CHAT_STATE_KEY)
      } catch {
        /* segue */
      }

      saveFilters({
        ...defaultFilters,
        setores: setor ? [setor] : [],
        ufs: selectedUfs,
        porte: porte || '',
      })
      navigate('/app', { replace: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível criar sua conta agora.'
      setModalError(msg)
      if (/já cadastrado|already/i.test(msg)) {
        setAlreadyExists(true)
      }
      trackEvent('signup_error', { step: 'chat_lp', message: msg.slice(0, 80) })
    } finally {
      setSubmitting(false)
    }
  }

  function jumpToStep(target: number) {
    if (submitting || target >= step) return
    setFieldError(null)
    if (target === 1) setDraft(nome)
    else setDraft('')
    setStep(target)
  }

  const fname = firstName(nome)

  return (
    <div className="lc-page">
      <header className="lc-header">
        <div className="lc-header__inner">
          <Link to="/" className="lc-brand" aria-label="Radar Symbius">
            <svg className="lc-brand__svg" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M20 5.5a14.5 14.5 0 1 1-10.25 4.25" />
              <path d="M20 11a9 9 0 1 1-6.36 2.64" />
              <path d="M20 16.25A3.75 3.75 0 1 1 16.25 20" />
              <path d="M20 20 7 7" />
            </svg>
            <span className="lc-brand__name">Symbius</span>
            <span className="lc-brand__product">Radar</span>
          </Link>

          <div className="lc-progress" aria-label={`Etapa ${step} de ${TOTAL_STEPS}`}>
            <div className="lc-progress__track">
              <div
                className="lc-progress__fill"
                style={{ width: `${((step - 1) / (TOTAL_STEPS - 1)) * 100}%` }}
              />
            </div>
            <div className="lc-progress__dots">
              {Array.from({ length: TOTAL_STEPS }, (_, idx) => {
                const n = idx + 1
                const done = n < step
                const active = n === step
                return (
                  <span
                    key={n}
                    className={`lc-progress__dot ${done ? 'is-done' : ''} ${active ? 'is-active' : ''}`}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </header>

      <main className="lc-main">
        <div className="lc-thread">
          {/* Etapa 1: Abertura limpa + Nome */}
          <div className="lc-row lc-row--bot">
            <RadarAvatar />
            <div className="lc-bubble lc-bubble--bot">
              Cansado de depender de indicação ou pagar caro por lead frio? Em 30 segundos eu te
              mostro quantas empresas reais no seu mercado estão prontas para abordar hoje. Como
              posso te chamar?
            </div>
          </div>

          {step > 1 && (
            <div className="lc-row lc-row--user">
              <button
                type="button"
                className="lc-bubble lc-bubble--user"
                onClick={() => jumpToStep(1)}
                title="Clique para editar"
              >
                {nome}
              </button>
            </div>
          )}

          {/* Etapa 2: Dor principal */}
          {step >= 2 && (
            <div className="lc-row lc-row--bot">
              <RadarAvatar />
              <div className="lc-bubble lc-bubble--bot">
                Prazer, <strong>{fname}</strong>! Hoje, o que mais te atrapalha na hora de trazer
                novos clientes?
              </div>
            </div>
          )}

          {step > 2 && gargalo && (
            <>
              <div className="lc-row lc-row--user">
                <button
                  type="button"
                  className="lc-bubble lc-bubble--user"
                  onClick={() => jumpToStep(2)}
                  title="Clique para editar"
                >
                  {gargalo.label}
                </button>
              </div>
              <div className="lc-row lc-row--bot">
                <RadarAvatar />
                <div className="lc-bubble lc-bubble--bot lc-bubble--accent">{gargalo.reply}</div>
              </div>
            </>
          )}

          {/* Etapa 3: Perfil */}
          {step >= 3 && (
            <div className="lc-row lc-row--bot">
              <RadarAvatar />
              <div className="lc-bubble lc-bubble--bot">
                Qual dessas opções mais parece com você hoje?
              </div>
            </div>
          )}

          {step > 3 && (
            <div className="lc-row lc-row--user">
              <button
                type="button"
                className="lc-bubble lc-bubble--user"
                onClick={() => jumpToStep(3)}
                title="Clique para editar"
              >
                {perfil}
              </button>
            </div>
          )}

          {/* Etapa 4: Setor (reutilizando grid com SectorIcon) */}
          {step >= 4 && (
            <div className="lc-row lc-row--bot">
              <RadarAvatar />
              <div className="lc-bubble lc-bubble--bot">
                Perfeito, <strong>{fname}</strong>. Agora vamos contar o seu mercado real! Qual{' '}
                <strong>setor</strong> você quer prospectar?
              </div>
            </div>
          )}

          {step > 4 && (
            <div className="lc-row lc-row--user">
              <button
                type="button"
                className="lc-bubble lc-bubble--user"
                onClick={() => jumpToStep(4)}
                title="Clique para editar"
              >
                {setorLabel || 'Todos os setores'}
              </button>
            </div>
          )}

          {/* Etapa 5: Onde eles estão? (reutilizando BrazilMap) */}
          {step >= 5 && (
            <div className="lc-row lc-row--bot">
              <RadarAvatar />
              <div className="lc-bubble lc-bubble--bot">
                Onde essas empresas estão? Escolha uma região ou clique direto nos estados no mapa.
              </div>
            </div>
          )}

          {step > 5 && (
            <div className="lc-row lc-row--user">
              <button
                type="button"
                className="lc-bubble lc-bubble--user"
                onClick={() => jumpToStep(5)}
                title="Clique para editar"
              >
                {regiaoResumo}
              </button>
            </div>
          )}

          {/* Etapa 6: Porte da empresa */}
          {step >= 6 && (
            <div className="lc-row lc-row--bot">
              <RadarAvatar />
              <div className="lc-bubble lc-bubble--bot">
                E qual o <strong>porte</strong> das empresas que você prefere abordar?
              </div>
            </div>
          )}

          {step > 6 && (
            <div className="lc-row lc-row--user">
              <button
                type="button"
                className="lc-bubble lc-bubble--user"
                onClick={() => jumpToStep(6)}
                title="Clique para editar"
              >
                {porteLabel}
              </button>
            </div>
          )}

          {/* Etapa 7: Resultado real da base + CTA */}
          {step >= 7 && (
            <div className="lc-row lc-row--bot">
              <RadarAvatar />
              <div className="lc-bubble lc-bubble--bot">
                Pronto, <strong>{fname}</strong>! Olha o que encontramos agora na nossa base ativa
                para o seu perfil:
              </div>
            </div>
          )}

          {/* Controles da etapa ativa */}
          <div className="lc-input-area">
            {step === 1 && (
              <form className="lc-pill-form" onSubmit={submitStep1}>
                <label className="lc-pill-label" htmlFor="lc-nome">
                  SEU NOME
                </label>
                <div className="lc-pill">
                  <input
                    id="lc-nome"
                    ref={inputRef}
                    type="text"
                    autoComplete="name"
                    placeholder="Ex: Raul Souza"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                  <button type="submit" className="lc-send" aria-label="Avançar">
                    ↑
                  </button>
                </div>
              </form>
            )}

            {step === 2 && (
              <div className="lc-chips">
                {GARGALOS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    className="lc-chip"
                    onClick={() => pickGargalo(opt)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {step === 3 && (
              <div className="lc-chips">
                {PERFIS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className="lc-chip"
                    onClick={() => pickPerfil(opt)}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}

            {step === 4 && (
              <div className="lc-step-card">
                <input
                  type="search"
                  className="le-search"
                  placeholder="Buscar setor (ex: clínicas, restaurantes, software…)"
                  value={setorQuery}
                  onChange={(e) => setSetorQuery(e.target.value)}
                />

                <div className="le-sector-grid">
                  <button
                    type="button"
                    className={`le-sector-card ${!setor ? 'is-active' : ''}`}
                    onClick={() => pickSetor('', '')}
                  >
                    <SectorIcon slug="todos" />
                    <span>Todos os setores</span>
                  </button>
                  {visibleSetores.map((item) => (
                    <button
                      key={item.slug}
                      type="button"
                      className={`le-sector-card ${setor === item.slug ? 'is-active' : ''}`}
                      onClick={() => pickSetor(item.slug, item.nome)}
                    >
                      <SectorIcon slug={item.slug} />
                      <span>{item.nome}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === 5 && (
              <div className="lc-step-card">
                <div className="le-region-layout">
                  <div className="le-chips">
                    {REGIOES.map((r) => {
                      const active =
                        (r.id === 'BR' && selectedUfs.length === 0) ||
                        (r.id !== 'BR' && matchedRegion?.id === r.id) ||
                        regiaoId === r.id
                      return (
                        <button
                          key={r.id}
                          type="button"
                          className={`le-chip ${active ? 'is-active' : ''}`}
                          onClick={() => selectRegiao(r)}
                        >
                          {r.nome}
                        </button>
                      )
                    })}
                  </div>

                  <BrazilMap selectedUfs={selectedUfs} onToggleUf={toggleUf} />

                  <div className="lc-region-footer">
                    <p className="le-region-note">{regiaoResumo}</p>
                    <button type="button" className="lc-continue-btn" onClick={confirmRegiao}>
                      Continuar →
                    </button>
                  </div>
                </div>
              </div>
            )}

            {step === 6 && (
              <div className="lc-step-card">
                <div className="le-porte-grid">
                  {PORTES.map((p) => (
                    <button
                      key={p.codigo || 'all'}
                      type="button"
                      className={`le-porte-card ${porte === p.codigo ? 'is-active' : ''}`}
                      onClick={() => pickPorte(p.codigo)}
                    >
                      <strong>{p.label}</strong>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {step === 7 && (
              <div
                className={`le-result-card le-result-card--unlocked ${loadingEstimate ? 'is-updating' : ''}`}
              >
                <div className="le-big-number">
                  <strong>{result ? fmtNumber(result.total_ativas) : '…'}</strong>
                  <span>empresas ativas no seu mercado</span>
                </div>

                <div className="le-bars">
                  {[
                    {
                      label: 'Com telefone / WhatsApp',
                      value: result?.com_telefone ?? 0,
                    },
                    {
                      label: 'Com e-mail corporativo',
                      value: result?.com_email ?? 0,
                    },
                    {
                      label: 'Empresas novas (últimos 12 meses)',
                      value: result?.abertas_12m ?? 0,
                    },
                  ].map((bar) => {
                    const total = result?.total_ativas || 1
                    const pct = result
                      ? Math.min(100, Math.max(4, Math.round((bar.value / total) * 100)))
                      : 0
                    return (
                      <div key={bar.label} className="le-bar-row">
                        <div className="le-bar-row__head">
                          <span>{bar.label}</span>
                          <strong>{result ? fmtNumber(bar.value) : '—'}</strong>
                        </div>
                        <div className="le-bar-track">
                          <div className="le-bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    )
                  })}
                </div>

                <p className="le-summary le-summary--aside">{activeSummary}</p>

                <div className="le-aside-cta">
                  <p className="le-aside-cta__title">Quer ver quem são essas empresas?</p>
                  <button
                    type="button"
                    className="le-cta"
                    onClick={() => {
                      setModalError(null)
                      setAlreadyExists(false)
                      setModalOpen(true)
                    }}
                  >
                    Acesse os dados dessas empresas
                  </button>
                </div>
              </div>
            )}

            {fieldError && (
              <div className="lc-error" role="alert">
                <span>{fieldError}</span>
              </div>
            )}
          </div>

          <div ref={bottomRef} />
        </div>
      </main>

      {modalOpen && (
        <div
          className="le-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lc-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setModalOpen(false)
          }}
        >
          <form className="le-modal" onSubmit={onSubmitModal} noValidate>
            <button
              type="button"
              className="le-modal__close"
              aria-label="Fechar"
              onClick={() => !submitting && setModalOpen(false)}
            >
              ×
            </button>

            <div className="le-result-card__top">
              <span className="le-eyebrow">24 horas grátis · sem cartão</span>
              <h3 id="lc-modal-title">
                {result
                  ? `Acesse as ${fmtNumber(result.total_ativas)} empresas do seu mercado`
                  : 'Crie sua conta grátis'}
              </h3>
              <p className="le-summary">{activeSummary}</p>
            </div>

            {!googlePending && !emailStep ? (
              <>
                <div style={{ marginBottom: 14 }}>
                  <GoogleAuthButton
                    onCredential={(cred) => void handleGoogleCredential(cred)}
                    text="continue_with"
                    disabled={submitting}
                  />
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      margin: '14px 0 2px',
                      fontSize: 12,
                      opacity: 0.65,
                    }}
                  >
                    <span style={{ flex: 1, height: 1, background: 'currentColor', opacity: 0.25 }} />
                    <span>ou continue com seu e-mail</span>
                    <span style={{ flex: 1, height: 1, background: 'currentColor', opacity: 0.25 }} />
                  </div>
                </div>
                <div className="le-form-fields">
                  <input
                    type="email"
                    autoComplete="email"
                    placeholder="Seu melhor e-mail"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={submitting}
                    autoFocus
                  />
                </div>
              </>
            ) : googlePending ? (
              <>
                <p className="le-summary" style={{ marginBottom: 12 }}>
                  Conta Google conectada (<strong>{googlePending.email}</strong>). Informe seu
                  WhatsApp para liberar 24 horas grátis:
                </p>
                <div className="le-form-fields">
                  {!nome.trim() && (
                    <input
                      type="text"
                      autoComplete="name"
                      placeholder="Seu nome"
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      disabled={submitting}
                    />
                  )}
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={15}
                    placeholder="WhatsApp (com DDD)"
                    value={telefone}
                    onChange={(e) => setTelefone(maskPhone(e.target.value))}
                    disabled={submitting}
                    autoFocus
                  />
                </div>
              </>
            ) : (
              <>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 12,
                    fontSize: 13,
                    color: 'rgba(250, 250, 247, 0.78)',
                  }}
                >
                  <span>
                    E-mail: <strong style={{ color: '#fafaf7' }}>{email.trim().toLowerCase()}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailStep(false)
                      setModalError(null)
                    }}
                    style={{
                      background: 'transparent',
                      border: 0,
                      padding: 0,
                      color: '#e7a957',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Trocar
                  </button>
                </div>
                <div className="le-form-fields">
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={15}
                    placeholder="WhatsApp (com DDD)"
                    value={telefone}
                    onChange={(e) => setTelefone(maskPhone(e.target.value))}
                    disabled={submitting}
                    autoFocus
                  />
                  <div className="le-pass">
                    <input
                      type={showPass ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Crie uma senha (mín. 6 caracteres)"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={submitting}
                    />
                    <button
                      type="button"
                      className="le-pass__toggle"
                      aria-label={showPass ? 'Ocultar senha' : 'Mostrar senha'}
                      onClick={() => setShowPass((v) => !v)}
                    >
                      {showPass ? (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                          <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>
              </>
            )}

            {modalError && (
              <div className="le-error" role="alert">
                <span>{modalError}</span>
                {alreadyExists && (
                  <Link to="/login" className="le-error__link">
                    Entrar →
                  </Link>
                )}
              </div>
            )}

            <button type="submit" className="le-cta" disabled={submitting}>
              {submitting
                ? 'Liberando sua conta…'
                : !googlePending && !emailStep
                  ? 'Continuar com e-mail'
                  : googlePending
                    ? 'Liberar 24 horas grátis'
                    : 'Criar conta e ver empresas'}
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
