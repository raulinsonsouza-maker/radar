import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { trackTrialStarted } from '../analytics'
import { useAuth } from '../auth/AuthContext'
import { GoogleAuthButton } from '../components/GoogleAuthButton'
import { maskPhone, onlyDigits } from '../components/marketEstimateShared'
import { Seo } from '../components/Seo'
import '../App.css'
import '../bruno-landing.css'
import './login-bruno.css'

const REMEMBER_KEY = 'radar.login.remember'

type RememberedLogin = {
  email: string
  password: string
}

function loadRemembered(): RememberedLogin | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RememberedLogin>
    if (typeof parsed.email === 'string' && typeof parsed.password === 'string') {
      return { email: parsed.email, password: parsed.password }
    }
  } catch {
    /* ignore */
  }
  return null
}

function saveRemembered(email: string, password: string) {
  localStorage.setItem(REMEMBER_KEY, JSON.stringify({ email, password }))
}

function clearRemembered() {
  localStorage.removeItem(REMEMBER_KEY)
}

function BrandMark() {
  return (
    <Link className="brand brand--inline brand--light" to="/" aria-label="Symbius Radar">
      <svg className="brand__mark" viewBox="0 0 40 40" aria-hidden="true">
        <path d="M20 5.5a14.5 14.5 0 1 1-10.25 4.25" />
        <path d="M20 11a9 9 0 1 1-6.36 2.64" />
        <path d="M20 16.25A3.75 3.75 0 1 1 16.25 20" />
        <path d="M20 20 7 7" />
      </svg>
      <span className="brand__name">Symbius</span>
      <span className="brand__product">Radar</span>
    </Link>
  )
}

function EyeIcon({ open }: { open: boolean }) {
  if (open) {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"
        />
        <path fill="currentColor" d="M3.2 3.2 20.8 20.8l-1.4 1.4L1.8 4.6z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"
      />
    </svg>
  )
}

export default function Login() {
  const { user, loading, login, loginWithGoogle, verifyMfa } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [mfaToken, setMfaToken] = useState<string | null>(null)
  const [mfaCode, setMfaCode] = useState('')
  const [googlePending, setGooglePending] = useState<{ credential: string; email: string } | null>(
    null,
  )
  const [googleName, setGoogleName] = useState('')
  const [googlePhone, setGooglePhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const from = (location.state as { from?: string } | null)?.from

  useEffect(() => {
    const saved = loadRemembered()
    if (!saved) return
    setEmail(saved.email)
    setPassword(saved.password)
    setRemember(true)
  }, [])

  if (!loading && user && !mfaToken) {
    const expired = user.role !== 'admin' && Boolean(user.subscription?.expired)
    // Conta expirada: deixa a tela de login aberta (trocar conta / entrar de novo).
    // Sem isso, /login → /app → /checkout e parece que o link não funciona.
    if (!expired) {
      const dest =
        from && from !== '/login'
          ? from
          : user.role === 'admin'
            ? '/admin'
            : '/app'
      return <Navigate to={dest} replace />
    }
  }

  function goAfterAuth(u: { role: string }) {
    navigate(u.role === 'admin' ? '/admin' : '/app', { replace: true })
  }

  async function handleGoogleCredential(credential: string) {
    setError(null)
    setSubmitting(true)
    try {
      const res = await loginWithGoogle({ credential })
      if ('mfa_required' in res && res.mfa_required) {
        setMfaToken(res.mfa_token)
        return
      }
      if ('needs_profile' in res && res.needs_profile) {
        setGooglePending({ credential, email: res.email })
        setGoogleName(res.nome || '')
        setGooglePhone('')
        return
      }
      if ('user' in res) {
        if (res.is_new_user) {
          trackTrialStarted({
            userId: res.user.id,
            trialDays: res.trial_days ?? 15,
            eventId: res.meta_event_id || undefined,
            email: res.user.email,
            nome: res.user.nome || undefined,
          })
        }
        goAfterAuth(res.user)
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
    setSubmitting(true)
    try {
      if (googlePending) {
        const digits = onlyDigits(googlePhone)
        if (digits.length < 10 || digits.length > 11) {
          setError('Informe um WhatsApp válido com DDD.')
          return
        }
        const res = await loginWithGoogle({
          credential: googlePending.credential,
          nome: googleName.trim(),
          telefone: digits,
        })
        if ('user' in res) {
          if (res.is_new_user) {
            trackTrialStarted({
              userId: res.user.id,
              trialDays: res.trial_days ?? 15,
              eventId: res.meta_event_id || undefined,
              email: res.user.email,
              phone: digits,
              nome: res.user.nome || googleName.trim(),
            })
          }
          goAfterAuth(res.user)
          return
        }
        return
      }
      if (mfaToken) {
        const u = await verifyMfa(mfaToken, mfaCode.trim())
        setMfaToken(null)
        goAfterAuth(u)
        return
      }
      const result = await login(email.trim(), password)
      if (remember) {
        saveRemembered(email.trim(), password)
      } else {
        clearRemembered()
      }
      if ('mfa_required' in result && result.mfa_required) {
        setMfaToken(result.mfa_token)
        return
      }
      goAfterAuth(result as { role: string })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no login')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="lp-bruno login-bruno">
      <Seo
        title="Entrar — Radar Symbius"
        description="Acesse sua conta Radar Symbius para explorar o mercado B2B."
        path="/login"
        noindex
      />
      <header className="login-bruno__top">
        <BrandMark />
      </header>

      <main className="login-bruno__main">
        <section className="login-bruno__aside" aria-hidden="true">
          <div className="login-bruno__orbit">
            <span className="login-bruno__ring login-bruno__ring--one" />
            <span className="login-bruno__ring login-bruno__ring--two" />
            <span className="login-bruno__ring login-bruno__ring--three" />
            <span className="login-bruno__core">
              <b>RADAR</b>
              <small>live</small>
            </span>
          </div>
          <div className="login-bruno__aside-copy">
            <div className="eyebrow">
              <span className="eyebrow__index">01</span>
              Acesso
            </div>
            <h2>
              Seu mercado
              <br />
              <span>já está no Radar.</span>
            </h2>
            <p>
              Entre para explorar empresas com filtros comerciais e contatos prontos para
              abordagem.
            </p>
          </div>
        </section>

        <section className="login-bruno__panel">
          <div className="login-bruno__card">
            <div className="eyebrow eyebrow--dark">
              <span className="eyebrow__index">02</span>
              Conta
            </div>
            <h1>
              {mfaToken
                ? 'Verificação MFA'
                : googlePending
                  ? 'Complete seu cadastro'
                  : 'Entrar no Radar'}
            </h1>
            <p className="login-bruno__lead">
              {mfaToken
                ? 'Digite o código do autenticador (Google Authenticator, Authy, etc.).'
                : googlePending
                  ? `Conta Google conectada (${googlePending.email}). Informe seu WhatsApp para liberar 24 horas grátis.`
                  : 'Entre com Google ou use seu e-mail e senha.'}
            </p>
            {!mfaToken && !googlePending && (
              <div style={{ marginBottom: 16 }}>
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
                    margin: '14px 0 4px',
                    fontSize: 12,
                    opacity: 0.65,
                  }}
                >
                  <span style={{ flex: 1, height: 1, background: 'currentColor', opacity: 0.25 }} />
                  <span>ou com e-mail e senha</span>
                  <span style={{ flex: 1, height: 1, background: 'currentColor', opacity: 0.25 }} />
                </div>
              </div>
            )}
            <form className="login-form" onSubmit={(e) => void onSubmit(e)}>
              {googlePending ? (
                <>
                  <label>
                    Seu nome
                    <input
                      type="text"
                      required
                      value={googleName}
                      onChange={(e) => setGoogleName(e.target.value)}
                      placeholder="Como podemos te chamar?"
                    />
                  </label>
                  <label>
                    WhatsApp (com DDD)
                    <input
                      type="tel"
                      inputMode="tel"
                      required
                      value={googlePhone}
                      onChange={(e) => setGooglePhone(maskPhone(e.target.value))}
                      placeholder="(11) 99999-9999"
                    />
                  </label>
                </>
              ) : !mfaToken ? (
                <>
                  <label>
                    E-mail
                    <input
                      type="email"
                      autoComplete="username"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  <label>
                    Senha
                    <div className="login-password-field">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="login-password-field__toggle"
                        tabIndex={-1}
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      >
                        <EyeIcon open={showPassword} />
                      </button>
                    </div>
                  </label>
                  <label className="login-remember">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => {
                        const on = e.target.checked
                        setRemember(on)
                        if (!on) clearRemembered()
                      }}
                    />
                    <span>Salvar senha neste navegador</span>
                  </label>
                </>
              ) : (
                <label>
                  Código MFA
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    minLength={6}
                    maxLength={8}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                  />
                </label>
              )}
              {error && <div className="banner error">{error}</div>}
              <button
                type="submit"
                className="button button--amber button--wide"
                disabled={submitting || loading}
              >
                {submitting
                  ? 'Aguarde…'
                  : googlePending
                    ? 'Liberar 24 horas grátis'
                    : mfaToken
                      ? 'Confirmar'
                      : 'Entrar'}
              </button>
            </form>
            <div className="login-bruno__links">
              {googlePending ? (
                <button
                  type="button"
                  className="login-bruno__forgot"
                  onClick={() => {
                    setGooglePending(null)
                    setError(null)
                  }}
                >
                  Voltar ao login
                </button>
              ) : mfaToken ? (
                <button
                  type="button"
                  className="login-bruno__forgot"
                  onClick={() => {
                    setMfaToken(null)
                    setMfaCode('')
                    setError(null)
                  }}
                >
                  Voltar
                </button>
              ) : (
                <Link className="login-bruno__forgot" to="/esqueci-senha">
                  Esqueci minha senha
                </Link>
              )}
              <Link className="login-bruno__back" to="/">
                Voltar ao site
              </Link>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
