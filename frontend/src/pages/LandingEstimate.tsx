import { useEffect, useMemo, useState, type FormEvent } from 'react'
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
import { SectorIcon } from '../components/SectorIcon'
import './landing-estimate.css'

type EstimateResult = {
  total_ativas: number
  com_telefone: number
  com_email: number
  abertas_12m: number
  ufs?: string[]
  porte: string | null
}

type SetorOption = { slug: string; nome: string }

const SETORES: SetorOption[] = [
  { slug: 'agronegocio', nome: 'Agronegócio' },
  { slug: 'mineracao', nome: 'Mineração e extração' },
  { slug: 'alimentos-bebidas', nome: 'Indústria de alimentos e bebidas' },
  { slug: 'textil-calcados', nome: 'Têxtil, confecção e calçados' },
  { slug: 'madeira-papel-graficas', nome: 'Madeira, papel e gráficas' },
  { slug: 'quimica-farmaceutica', nome: 'Química, farmacêutica e combustíveis' },
  { slug: 'borracha-plastico-vidro', nome: 'Borracha, plástico, vidro e cerâmica' },
  { slug: 'metalurgia', nome: 'Metalurgia e produtos de metal' },
  { slug: 'eletronicos-eletricos', nome: 'Eletrônicos e equipamentos elétricos' },
  { slug: 'maquinas-equipamentos', nome: 'Máquinas e equipamentos' },
  { slug: 'veiculos-pecas', nome: 'Fabricantes de veículos e peças' },
  { slug: 'moveis-outras-industrias', nome: 'Móveis e outras indústrias' },
  { slug: 'manutencao-industrial', nome: 'Manutenção e instalação industrial' },
  { slug: 'energia-gas', nome: 'Energia elétrica e gás' },
  { slug: 'agua-saneamento', nome: 'Água, saneamento e resíduos' },
  { slug: 'construcao-civil', nome: 'Construção civil e obras' },
  { slug: 'concessionarias-oficinas', nome: 'Concessionárias, oficinas e autopeças' },
  { slug: 'atacadistas-distribuidores', nome: 'Atacadistas e distribuidores' },
  { slug: 'varejo-lojas', nome: 'Varejo e lojas' },
  { slug: 'transporte', nome: 'Transporte de cargas e passageiros' },
  { slug: 'logistica-entregas', nome: 'Armazéns, logística e entregas' },
  { slug: 'hoteis-hospedagem', nome: 'Hotéis e hospedagem' },
  { slug: 'restaurantes-bares', nome: 'Restaurantes, bares e alimentação' },
  { slug: 'editoras-audiovisual', nome: 'Editoras, audiovisual, rádio e TV' },
  { slug: 'telecom-internet', nome: 'Telecom e provedores de internet' },
  { slug: 'software-ti', nome: 'Software e tecnologia da informação' },
  { slug: 'bancos-seguros', nome: 'Bancos, financeiras e seguros' },
  { slug: 'imobiliarias', nome: 'Imobiliárias e administração de imóveis' },
  { slug: 'contabilidade-advocacia', nome: 'Contabilidade e advocacia' },
  { slug: 'consultoria-gestao', nome: 'Consultoria em gestão' },
  { slug: 'engenharia-arquitetura', nome: 'Engenharia, arquitetura e laboratórios' },
  { slug: 'marketing-publicidade', nome: 'Agências de marketing e publicidade' },
  { slug: 'design-servicos-tecnicos', nome: 'Design e outros serviços técnicos' },
  { slug: 'clinicas-veterinarias', nome: 'Clínicas veterinárias' },
  { slug: 'locacao-equipamentos', nome: 'Locação de máquinas, veículos e equipamentos' },
  { slug: 'recrutamento-rh', nome: 'Recrutamento e terceirização de mão de obra' },
  { slug: 'viagem-turismo', nome: 'Agências de viagem e turismo' },
  { slug: 'seguranca-limpeza-facilities', nome: 'Segurança, limpeza e facilities' },
  { slug: 'servicos-administrativos', nome: 'Serviços administrativos e call center' },
  { slug: 'escolas-educacao', nome: 'Escolas, cursos e educação' },
  { slug: 'clinicas-hospitais', nome: 'Clínicas, hospitais e laboratórios' },
  { slug: 'assistencia-social', nome: 'Casas de repouso e assistência social' },
  { slug: 'cultura-eventos-esporte', nome: 'Cultura, eventos, esporte e lazer' },
  { slug: 'associacoes-sindicatos-igrejas', nome: 'Associações, sindicatos e igrejas' },
  { slug: 'reparos-servicos-pessoais', nome: 'Reparos e serviços pessoais' },
]

type Regiao = {
  id: string
  nome: string
  ufs: string[]
}

const REGIOES: Regiao[] = [
  { id: 'BR', nome: 'Brasil todo', ufs: [] },
  { id: 'SE', nome: 'Sudeste', ufs: ['ES', 'MG', 'RJ', 'SP'] },
  { id: 'S', nome: 'Sul', ufs: ['PR', 'RS', 'SC'] },
  { id: 'CO', nome: 'Centro-Oeste', ufs: ['DF', 'GO', 'MS', 'MT'] },
  { id: 'NE', nome: 'Nordeste', ufs: ['AL', 'BA', 'CE', 'MA', 'PB', 'PE', 'PI', 'RN', 'SE'] },
  { id: 'N', nome: 'Norte', ufs: ['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO'] },
]

const PORTES = [
  { codigo: '', label: 'Todos os portes' },
  { codigo: '01', label: 'Microempresa (ME)' },
  { codigo: '03', label: 'Pequena empresa (EPP)' },
  { codigo: '05', label: 'Médio e grande porte' },
]

function onlyDigits(s: string): string {
  return s.replace(/\D/g, '')
}

function maskPhone(raw: string): string {
  const d = onlyDigits(raw).slice(0, 11)
  if (d.length <= 2) return d ? `(${d}` : ''
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

function fmt(n: number): string {
  return new Intl.NumberFormat('pt-BR').format(n)
}

export default function LandingEstimate() {
  const navigate = useNavigate()
  const { refresh, loginWithGoogle } = useAuth()

  const [setorQuery, setSetorQuery] = useState('')
  const [setor, setSetor] = useState('')
  const [setorLabel, setSetorLabel] = useState('')
  const [regiaoId, setRegiaoId] = useState('BR')
  const [selectedUfs, setSelectedUfs] = useState<string[]>([])
  const [porte, setPorte] = useState('')

  // Form único
  const [nome, setNome] = useState('')
  const [telefone, setTelefone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [googlePending, setGooglePending] = useState<{ credential: string; email: string } | null>(
    null,
  )

  // Estado
  const [submitting, setSubmitting] = useState(false)
  const [updating, setUpdating] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [alreadyExists, setAlreadyExists] = useState(false)
  const [result, setResult] = useState<EstimateResult | null>(null)
  const [modalOpen, setModalOpen] = useState(false)

  useEffect(() => {
    document.title = 'Radar Symbius — Estime seu mercado grátis'
    trackMetaViewContent({
      contentName: 'Estime seu mercado',
      contentCategory: 'landing_estimate',
    })
  }, [])

  const visibleSetores = useMemo(() => {
    const q = setorQuery.trim().toLowerCase()
    if (!q) return SETORES
    return SETORES.filter((item) => item.nome.toLowerCase().includes(q))
  }, [setorQuery])

  function selectRegiao(r: Regiao) {
    setRegiaoId(r.id)
    setSelectedUfs(r.ufs)
  }

  function toggleUf(sigla: string) {
    setRegiaoId('')
    setSelectedUfs((prev) =>
      prev.includes(sigla) ? prev.filter((u) => u !== sigla) : [...prev, sigla].sort(),
    )
  }

  async function fetchEstimate(s: string, ufs: string[], p: string): Promise<EstimateResult> {
    const res = await fetch('/api/public/market-estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setor: s || undefined,
        ufs: ufs.length ? ufs : undefined,
        porte: p || undefined,
      }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.detail || 'Não foi possível calcular agora.')
    }
    return res.json()
  }

  const ufsKey = selectedUfs.join(',')

  useEffect(() => {
    let active = true
    setUpdating(true)
    const timer = window.setTimeout(() => {
      fetchEstimate(setor, selectedUfs, porte)
        .then((data) => {
          if (active) setResult(data)
        })
        .catch(() => {})
        .finally(() => {
          if (active) setUpdating(false)
        })
    }, 220)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setor, ufsKey, porte])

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

  async function handleGoogleCredential(credential: string) {
    setError(null)
    setAlreadyExists(false)
    setSubmitting(true)
    try {
      const qual = {
        lp: 'estime_seu_mercado',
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
      setError(err instanceof Error ? err.message : 'Falha ao entrar com Google')
    } finally {
      setSubmitting(false)
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setAlreadyExists(false)
    if (googlePending) {
      const phoneDigits = onlyDigits(telefone)
      if (!nome.trim() || nome.trim().length < 2) {
        setError('Informe seu nome.')
        return
      }
      if (phoneDigits.length < 10 || phoneDigits.length > 11) {
        setError('Informe um WhatsApp válido com DDD.')
        return
      }
      await handleGoogleCredential(googlePending.credential)
      return
    }

    const cleanName = nome.trim()
    const cleanEmail = email.trim().toLowerCase()
    const phoneDigits = onlyDigits(telefone)

    if (cleanName.length < 2) {
      setError('Informe seu nome.')
      return
    }
    if (phoneDigits.length < 10) {
      setError('Informe um WhatsApp válido com DDD.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Informe um e-mail válido.')
      return
    }
    if (password.length < 6) {
      setError('Crie uma senha com pelo menos 6 caracteres.')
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
            lp: 'estime_seu_mercado',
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

      trackEvent('market_estimate_unlocked', {
        setor: setor || 'todos',
        uf: selectedUfs.length ? selectedUfs.join(',') : 'BR',
        porte: porte || 'todos',
        total: result?.total_ativas ?? 0,
      })

      enterPlatform()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao liberar seu preview.'
      setError(msg)
      if (/já cadastrado|already/i.test(msg)) {
        setAlreadyExists(true)
      }
    } finally {
      setSubmitting(false)
    }
  }

  function enterPlatform() {
    saveFilters({
      ...defaultFilters,
      setores: setor ? [setor] : [],
      ufs: selectedUfs,
      porte: porte || '',
    })
    navigate('/app', { replace: true })
  }

  const matchedRegion = REGIOES.find(
    (r) => r.ufs.length > 0 && r.ufs.length === selectedUfs.length && r.ufs.every((u) => selectedUfs.includes(u)),
  )
  const regiaoResumo =
    selectedUfs.length === 0
      ? 'Brasil todo'
      : matchedRegion
        ? `${matchedRegion.nome} (${selectedUfs.join(', ')})`
        : selectedUfs.join(', ')

  const activeSummary = [
    setorLabel || 'Todos os setores',
    regiaoResumo,
    PORTES.find((p) => p.codigo === porte)?.label || 'Todos os portes',
  ].join(' · ')

  return (
    <div className="le-page">
      <header className="le-header">
        <div className="le-wrap le-header__inner">
          <Link to="/" className="le-brand" aria-label="Radar Symbius">
            <svg className="le-brand__svg" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M20 5.5a14.5 14.5 0 1 1-10.25 4.25" />
              <path d="M20 11a9 9 0 1 1-6.36 2.64" />
              <path d="M20 16.25A3.75 3.75 0 1 1 16.25 20" />
              <path d="M20 20 7 7" />
            </svg>
            <span className="le-brand__name">Symbius</span>
            <span className="le-brand__product">Radar</span>
          </Link>
        </div>
      </header>

      <main className="le-wrap le-main">
        <div className="le-hero">
          <div className="le-hero__eyebrow">Estimativa em tempo real</div>
          <h1>
            Quantas empresas podem <span>comprar de você</span>?
          </h1>
          <p>Escolha o setor, a região e o porte. A gente conta na hora na base real do Radar.</p>
        </div>

        <div className="le-grid">
          {/* Coluna esquerda: 3 blocos visuais */}
          <section className="le-filters" aria-label="Filtros de mercado">
            <div className="le-card">
              <div className="le-card__head">
                <span className="le-step">01</span>
                <h2>Setor</h2>
                {setor && (
                  <button
                    type="button"
                    className="le-clear"
                    onClick={() => {
                      setSetor('')
                      setSetorLabel('')
                    }}
                  >
                    Limpar
                  </button>
                )}
              </div>

              <input
                type="search"
                className="le-search"
                placeholder="Filtrar setor (ex: clínicas, construção, software…)"
                value={setorQuery}
                onChange={(e) => setSetorQuery(e.target.value)}
              />

              <div className="le-sector-grid">
                <button
                  type="button"
                  className={`le-sector-card ${!setor ? 'is-active' : ''}`}
                  onClick={() => {
                    setSetor('')
                    setSetorLabel('')
                  }}
                >
                  <SectorIcon slug="todos" />
                  <span>Todos os setores</span>
                </button>
                {visibleSetores.map((item) => (
                  <button
                    key={item.slug}
                    type="button"
                    className={`le-sector-card ${setor === item.slug ? 'is-active' : ''}`}
                    onClick={() => {
                      setSetor(item.slug)
                      setSetorLabel(item.nome)
                    }}
                  >
                    <SectorIcon slug={item.slug} />
                    <span>{item.nome}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="le-card">
              <div className="le-card__head">
                <span className="le-step">02</span>
                <h2>Onde eles estão?</h2>
                {selectedUfs.length > 0 && (
                  <button
                    type="button"
                    className="le-clear"
                    onClick={() => selectRegiao(REGIOES[0])}
                  >
                    Brasil todo
                  </button>
                )}
              </div>

              <p className="le-region-sub">
                Clique nos estados no mapa, ou escolha o Brasil todo ou uma região.
              </p>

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

                <p className="le-region-note">
                  {selectedUfs.length === 0
                    ? 'Brasil todo'
                    : `Selecionados: ${selectedUfs.join(', ')}`}
                </p>
              </div>
            </div>

            <div className="le-card">
              <div className="le-card__head">
                <span className="le-step">03</span>
                <h2>Porte da empresa</h2>
              </div>
              <div className="le-porte-grid">
                {PORTES.map((p) => (
                  <button
                    key={p.codigo || 'all'}
                    type="button"
                    className={`le-porte-card ${porte === p.codigo ? 'is-active' : ''}`}
                    onClick={() => setPorte(p.codigo)}
                  >
                    <strong>{p.label}</strong>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Coluna direita: Prévia ao vivo da base -> CTA abre modal de conta trial */}
          <aside className="le-aside" id="em-resultado" aria-live="polite">
            <div
              className={`le-result-card le-result-card--unlocked ${updating ? 'is-updating' : ''}`}
            >
              <div className="le-big-number">
                <strong>{result ? fmt(result.total_ativas) : '…'}</strong>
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
                        <strong>{result ? fmt(bar.value) : '—'}</strong>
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
                    setError(null)
                    setAlreadyExists(false)
                    setModalOpen(true)
                  }}
                >
                  Acesse os dados dessas empresas
                </button>
              </div>
            </div>
          </aside>
        </div>
      </main>

      <div className="le-mobile-bar" role="region" aria-label="Resumo do mercado">
        <div className="le-mobile-bar__info">
          <strong>{result ? fmt(result.total_ativas) : '…'}</strong>
          <span>empresas ativas</span>
        </div>
        <button
          type="button"
          className="le-mobile-bar__cta"
          onClick={() => {
            setError(null)
            setAlreadyExists(false)
            setModalOpen(true)
          }}
        >
          Acessar dados
        </button>
      </div>

      {modalOpen && (
        <div
          className="le-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="le-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setModalOpen(false)
          }}
        >
          <form className="le-modal" onSubmit={onSubmit} noValidate>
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
              <h3 id="le-modal-title">
                {result
                  ? `Acesse as ${fmt(result.total_ativas)} empresas do seu mercado`
                  : 'Crie sua conta grátis'}
              </h3>
              <p className="le-summary">{activeSummary}</p>
            </div>

            {!googlePending ? (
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
                    margin: '12px 0 2px',
                    fontSize: 12,
                    opacity: 0.65,
                  }}
                >
                  <span style={{ flex: 1, height: 1, background: 'currentColor', opacity: 0.25 }} />
                  <span>ou crie com e-mail e senha</span>
                  <span style={{ flex: 1, height: 1, background: 'currentColor', opacity: 0.25 }} />
                </div>
              </div>
            ) : (
              <p className="le-summary" style={{ marginBottom: 12 }}>
                Conta Google conectada (<strong>{googlePending.email}</strong>). Confirme seu nome
                e WhatsApp para liberar 24 horas grátis:
              </p>
            )}

            <div className="le-form-fields">
              <input
                type="text"
                autoComplete="name"
                placeholder="Seu nome"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                disabled={submitting}
                autoFocus
              />
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={15}
                placeholder="WhatsApp (com DDD)"
                value={telefone}
                onChange={(e) => setTelefone(maskPhone(e.target.value))}
                disabled={submitting}
              />
              {!googlePending && (
                <>
                  <input
                    type="email"
                    autoComplete="email"
                    placeholder="Seu melhor e-mail"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={submitting}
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
                </>
              )}
            </div>

            {error && (
              <div className="le-error" role="alert">
                <span>{error}</span>
                {alreadyExists && (
                  <Link to="/login" className="le-error__link">
                    Entrar →
                  </Link>
                )}
              </div>
            )}

            <button type="submit" className="le-cta" disabled={submitting}>
              {submitting ? 'Liberando sua conta…' : 'Criar conta e ver empresas'}
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
