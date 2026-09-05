import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  fetchBillingConfig,
  fetchPaymentStatus,
  registerCheckoutAccount,
  setSession,
  signupPay,
  type BillingConfig,
  type SignupPayResult,
} from '../api'
import { trackPurchase } from '../analytics'
import { useAuth } from '../auth/AuthContext'
import { Seo, SEO_CHECKOUT_JSON_LD } from '../components/Seo'
import '../bruno-landing.css'
import './checkout.css'

declare global {
  interface Window {
    MercadoPago?: new (publicKey: string, opts?: { locale?: string }) => {
      createCardToken: (data: Record<string, string>) => Promise<{ id: string }>
      getPaymentMethods: (opts: { bin: string }) => Promise<{
        results?: { id: string; issuer?: { id: string } }[]
      }>
    }
  }
}

type Step = 'account' | 'payment'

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

function onlyDigits(v: string) {
  return v.replace(/\D/g, '')
}

function isRepeatedDigits(digits: string) {
  return /^(\d)\1+$/.test(digits)
}

function isValidCpf(digits: string) {
  if (digits.length !== 11 || isRepeatedDigits(digits)) return false
  let sum = 0
  for (let i = 0; i < 9; i += 1) sum += Number(digits[i]) * (10 - i)
  let mod = (sum * 10) % 11
  if (mod === 10) mod = 0
  if (mod !== Number(digits[9])) return false
  sum = 0
  for (let i = 0; i < 10; i += 1) sum += Number(digits[i]) * (11 - i)
  mod = (sum * 10) % 11
  if (mod === 10) mod = 0
  return mod === Number(digits[10])
}

function isValidCnpj(digits: string) {
  if (digits.length !== 14 || isRepeatedDigits(digits)) return false
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(digits[i]) * w1[i]
  let mod = sum % 11
  const d1 = mod < 2 ? 0 : 11 - mod
  if (d1 !== Number(digits[12])) return false
  sum = 0
  for (let i = 0; i < 13; i += 1) sum += Number(digits[i]) * w2[i]
  mod = sum % 11
  const d2 = mod < 2 ? 0 : 11 - mod
  return d2 === Number(digits[13])
}

/** Máscara CPF (11) ou CNPJ (14) conforme a digitação. */
function maskCpfCnpj(v: string) {
  const d = onlyDigits(v).slice(0, 14)
  if (d.length <= 11) {
    return d
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2')
  }
  return d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2')
}

function isValidCpfCnpj(digits: string) {
  if (digits.length === 11) return isValidCpf(digits)
  if (digits.length === 14) return isValidCnpj(digits)
  return false
}

function docTypeLabel(digits: string) {
  return digits.length === 14 ? 'CNPJ' : 'CPF'
}

function maskPhone(v: string) {
  let d = onlyDigits(v)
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

function maskCardNumber(v: string) {
  const d = onlyDigits(v).slice(0, 19)
  return d.replace(/(\d{4})(?=\d)/g, '$1 ').trim()
}

function maskCardExp(v: string) {
  const d = onlyDigits(v).slice(0, 4)
  if (d.length <= 2) return d
  return `${d.slice(0, 2)}/${d.slice(2)}`
}

function loadMpSdk(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.MercadoPago) {
      resolve()
      return
    }
    const existing = document.querySelector('script[data-mp-sdk]')
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('SDK MP')))
      return
    }
    const s = document.createElement('script')
    s.src = 'https://sdk.mercadopago.com/js/v2'
    s.async = true
    s.dataset.mpSdk = '1'
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('Não foi possível carregar Mercado Pago'))
    document.body.appendChild(s)
  })
}

function PasswordField({
  label,
  value,
  onChange,
  required,
  minLength,
  autoComplete,
  placeholder,
  className,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  required?: boolean
  minLength?: number
  autoComplete?: string
  placeholder?: string
  className?: string
}) {
  const [visible, setVisible] = useState(false)
  return (
    <label className={className}>
      {label}
      <div className="checkout-password">
        <input
          type={visible ? 'text' : 'password'}
          required={required}
          minLength={minLength}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
        <button
          type="button"
          className="checkout-password__toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
          aria-pressed={visible}
        >
          {visible ? (
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7Zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"
              />
              <path
                fill="currentColor"
                d="M3.3 3.3a1 1 0 0 1 1.4 0l16 16a1 1 0 0 1-1.4 1.4l-16-16a1 1 0 0 1 0-1.4Z"
              />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7Zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"
              />
            </svg>
          )}
        </button>
      </div>
    </label>
  )
}

export default function Checkout() {
  const { user, refresh, logout } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const renew = params.get('renew') === '1'
  const isRenewal = renew || Boolean(user)

  const [step, setStep] = useState<Step>('account')
  const [config, setConfig] = useState<BillingConfig | null>(null)
  const [method, setMethod] = useState<'credit_card' | 'pix'>('pix')
  const [autoRenew, setAutoRenew] = useState(true)
  const [nome, setNome] = useState(user?.nome || '')
  const [email, setEmail] = useState(user?.email || '')
  const [telefone, setTelefone] = useState(maskPhone(user?.telefone || ''))
  const [cpf, setCpf] = useState(maskCpfCnpj(user?.cpf || ''))
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [cardNumber, setCardNumber] = useState('')
  const [cardName, setCardName] = useState('')
  const [cardExp, setCardExp] = useState('')
  const [cardCvv, setCardCvv] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [pixResult, setPixResult] = useState<SignupPayResult | null>(null)
  const pollRef = useRef<number | null>(null)

  useEffect(() => {
    void fetchBillingConfig()
      .then(setConfig)
      .catch((e) => setError(e instanceof Error ? e.message : 'Erro ao carregar'))
  }, [])

  useEffect(() => {
    if (!user) return
    // Não sobrescrever com vazio: /me pode omitir campos e apagar o que o usuário já digitou.
    if (user.nome) setNome(user.nome)
    if (user.email) setEmail(user.email)
    if (user.telefone) setTelefone(maskPhone(user.telefone))
    if (user.cpf) setCpf(maskCpfCnpj(user.cpf))
  }, [user])

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current)
    }
  }, [])

  async function finishApproved(result: SignupPayResult) {
    const cents = result.amount_cents ?? config?.plan_price_cents ?? 19700
    const purchaseEmail =
      result.user?.email || user?.email || email.trim().toLowerCase() || undefined
    trackPurchase({
      transaction_id: result.payment_id,
      value: cents / 100,
      currency: result.currency || config?.currency || 'BRL',
      email: purchaseEmail,
      method: result.method,
    })

    if (result.access_token && result.user) {
      setSession(result.access_token, result.user)
      await refresh()
    }
    navigate('/app', { replace: true })
  }

  function startPixPoll(paymentId: string) {
    if (pollRef.current) window.clearInterval(pollRef.current)
    pollRef.current = window.setInterval(() => {
      void fetchPaymentStatus(paymentId)
        .then(async (r) => {
          if (r.status === 'approved') {
            if (pollRef.current) window.clearInterval(pollRef.current)
            await finishApproved(r)
          }
        })
        .catch(() => undefined)
    }, 3500)
  }

  async function onSaveAccount(e: FormEvent) {
    e.preventDefault()
    setError(null)

    const cpfDigits = onlyDigits(cpf)
    const phoneDigits = onlyDigits(telefone)
    if (!isValidCpfCnpj(cpfDigits)) {
      setError('Informe um CPF ou CNPJ válido (com dígitos verificadores corretos).')
      return
    }
    if (phoneDigits.length < 10) {
      setError('Informe um telefone válido com DDD.')
      return
    }
    if (!isRenewal && password !== password2) {
      setError('As senhas não coincidem.')
      return
    }
    if (!isRenewal && password.length < 6) {
      setError('Senha deve ter ao menos 6 caracteres.')
      return
    }
    if (isRenewal && !password) {
      setError('Informe a senha da conta.')
      return
    }

    setSubmitting(true)
    try {
      const result = await registerCheckoutAccount({
        nome: nome.trim(),
        email: (user?.email || email).trim().toLowerCase(),
        telefone: phoneDigits,
        ...(password ? { password } : {}),
        cpf: cpfDigits,
        renew: isRenewal,
      })
      setSession(result.access_token, result.user)
      await refresh()
      setStep('payment')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar seus dados')
    } finally {
      setSubmitting(false)
    }
  }

  async function onPay(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!config?.public_key) {
      setError('Checkout indisponível: configure a Public Key do Mercado Pago no admin.')
      return
    }

    setSubmitting(true)
    try {
      let card_token: string | undefined
      let payment_method_id: string | undefined
      let issuer_id: string | undefined

      if (method === 'credit_card') {
        const number = onlyDigits(cardNumber)
        if (number.length < 13) throw new Error('Número do cartão inválido')
        const [mm, yy] = cardExp.split('/')
        if (!mm || !yy) throw new Error('Validade inválida (MM/AA)')
        const expYear = yy.trim().length === 2 ? `20${yy.trim()}` : yy.trim()
        const tokenRes = await fetch(
          `https://api.mercadopago.com/v1/card_tokens?public_key=${encodeURIComponent(config.public_key)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              card_number: number,
              cardholder: {
                name: cardName.trim(),
                identification: {
                  type: docTypeLabel(onlyDigits(cpf)),
                  number: onlyDigits(cpf),
                },
              },
              expiration_month: Number(mm.trim()),
              expiration_year: Number(expYear),
              security_code: onlyDigits(cardCvv),
            }),
          },
        )
        if (!tokenRes.ok) {
          let msg = 'Não foi possível tokenizar o cartão'
          try {
            const err = await tokenRes.json()
            msg = err.message || err.cause?.[0]?.description || msg
          } catch {
            /* ignore */
          }
          throw new Error(msg)
        }
        const tokenData = (await tokenRes.json()) as { id: string; payment_method_id?: string }
        card_token = tokenData.id
        payment_method_id = tokenData.payment_method_id
        await loadMpSdk()
        if (window.MercadoPago) {
          const mp = new window.MercadoPago(config.public_key, { locale: 'pt-BR' })
          const methods = await mp.getPaymentMethods({ bin: number.slice(0, 6) })
          const first = methods.results?.[0]
          payment_method_id = payment_method_id || first?.id
          issuer_id = first?.issuer?.id ? String(first.issuer.id) : undefined
        }
      }

      const cpfDigits = onlyDigits(cpf)
      if (!isValidCpfCnpj(cpfDigits)) {
        throw new Error('Informe um CPF ou CNPJ válido (com dígitos verificadores corretos).')
      }

      const result = await signupPay({
        nome: nome.trim(),
        email: (user?.email || email).trim().toLowerCase(),
        telefone: onlyDigits(telefone),
        ...(password ? { password } : {}),
        cpf: cpfDigits,
        method,
        card_token,
        payment_method_id,
        issuer_id,
        installments: 1,
        auto_renew: method === 'credit_card' ? autoRenew : false,
        renew: isRenewal,
      })

      if (result.status === 'approved') {
        await finishApproved(result)
        return
      }

      if (method === 'pix') {
        setPixResult(result)
        startPixPoll(result.payment_id)
        return
      }

      setError(`Pagamento: ${result.status}. Tente outro cartão ou Pix.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no checkout')
    } finally {
      setSubmitting(false)
    }
  }

  const priceLabel = config?.plan_price_label || 'R$ 197,00'

  return (
    <div className="lp-bruno checkout-page">
      <Seo
        title="Assinar Radar — R$ 197/mês"
        description="Ative o Radar Symbius e encontre quem comprar. Mais de 10 milhões de empresas ativas, com Pix ou cartão."
        path="/checkout"
        type="product"
        jsonLd={SEO_CHECKOUT_JSON_LD}
      />
      <header className="checkout-page__top">
        <BrandMark />
        <Link
          className="checkout-page__account"
          to="/login"
          onClick={() => {
            if (user) logout()
          }}
        >
          {user ? 'Trocar conta' : 'Já tenho conta'}
        </Link>
      </header>

      <main className="checkout-page__main">
        <section className="checkout-page__aside">
          <div className="checkout-page__orbit" aria-hidden="true">
            <span className="checkout-page__ring checkout-page__ring--one" />
            <span className="checkout-page__ring checkout-page__ring--two" />
            <span className="checkout-page__ring checkout-page__ring--three" />
            <span className="checkout-page__core">
              <b>RADAR</b>
              <small>live</small>
            </span>
          </div>
          <div className="checkout-page__copy">
            <div className="checkout-page__intro">
              <div className="eyebrow">
                <span className="eyebrow__index">01</span>
                Inteligência comercial
              </div>
              <h1>
                {isRenewal ? 'Retome o Radar' : 'Seu próximo cliente'}
                <span>{isRenewal ? 'e continue vendendo.' : 'já está na base.'}</span>
              </h1>
              <p className="checkout-page__lead">
                {isRenewal
                  ? 'Reative o acesso e volte a filtrar o mercado certo — CNAE, porte, UF e contato — sem recomeçar do zero.'
                  : 'Transforme dados públicos em prospecção com método: filtre quem abordar, onde encontrar e por que cada empresa importa.'}
              </p>
            </div>
            <ul className="checkout-page__perks">
              <li>
                <span className="checkout-page__perk-index" aria-hidden="true">
                  01
                </span>
                <div className="checkout-page__perk-body">
                  <strong>10,5 milhões</strong>
                  <span>de empresas ativas no Brasil</span>
                </div>
              </li>
              <li>
                <span className="checkout-page__perk-index" aria-hidden="true">
                  02
                </span>
                <div className="checkout-page__perk-body">
                  <strong>Filtros comerciais</strong>
                  <span>CNAE, porte, localização e contato</span>
                </div>
              </li>
              <li>
                <span className="checkout-page__perk-index" aria-hidden="true">
                  03
                </span>
                <div className="checkout-page__perk-body">
                  <strong>Liberação na hora</strong>
                  <span>assim que o Pix ou cartão for aprovado</span>
                </div>
              </li>
            </ul>
            <p className="checkout-page__price">
              <strong>{priceLabel}</strong>
              <span>mensal · Pix ou cartão</span>
            </p>
          </div>
        </section>

        <section className="checkout-page__panel">
        <div className="checkout-card">
          <nav className="checkout-steps" aria-label="Etapas do checkout">
            <button
              type="button"
              className={step === 'account' ? 'is-active' : undefined}
              onClick={() => {
                if (step === 'payment' && !pixResult) setStep('account')
              }}
              disabled={Boolean(pixResult)}
            >
              <span>1</span> Seus dados
            </button>
            <button type="button" className={step === 'payment' ? 'is-active' : undefined} disabled>
              <span>2</span> Pagamento
            </button>
          </nav>

          {pixResult?.pix ? (
            <div className="checkout-pix">
              <h2>Pague com Pix</h2>
              <p>Escaneie o QR ou copie o código. O acesso libera automaticamente.</p>
              {pixResult.pix.qr_code_base64 && (
                <img
                  src={`data:image/png;base64,${pixResult.pix.qr_code_base64}`}
                  alt="QR Code Pix"
                  className="checkout-pix__qr"
                />
              )}
              {pixResult.pix.qr_code && (
                <label>
                  Copia e cola
                  <textarea readOnly rows={4} value={pixResult.pix.qr_code} />
                </label>
              )}
              <p className="muted">Aguardando confirmação…</p>
            </div>
          ) : step === 'account' ? (
            <form className="checkout-form" onSubmit={(e) => void onSaveAccount(e)}>
              <div className="checkout-form__head">
                <div className="eyebrow eyebrow--dark">
                  <span className="eyebrow__index">02</span>
                  Conta
                </div>
                <h2>{isRenewal ? 'Confirme seus dados' : 'Seus dados'}</h2>
                <p>
                  {isRenewal
                    ? 'Atualize telefone e documento se precisar. No próximo passo você escolhe Pix ou cartão.'
                    : 'Preencha seus dados para criar o acesso. No próximo passo você escolhe Pix ou cartão.'}
                </p>
              </div>

              <div className="checkout-form__grid">
                <label className="checkout-form__full">
                  Nome ou razão social
                  <input
                    required
                    autoComplete="name"
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Pessoa física ou empresa"
                  />
                </label>

                <label className="checkout-form__full">
                  E-mail
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    readOnly={Boolean(user)}
                    placeholder="voce@empresa.com"
                  />
                </label>

                <label className="checkout-form__full">
                  Telefone / WhatsApp
                  <input
                    required
                    inputMode="tel"
                    autoComplete="tel"
                    value={telefone}
                    onChange={(e) => setTelefone(maskPhone(e.target.value))}
                    placeholder="(11) 99999-9999"
                  />
                </label>

                <label className="checkout-form__full">
                  <span className="checkout-field__label">
                    Documento
                    <span className="checkout-field__hint">
                      {onlyDigits(cpf).length === 14
                        ? 'CNPJ'
                        : onlyDigits(cpf).length === 11
                          ? 'CPF'
                          : 'CPF ou CNPJ'}
                    </span>
                  </span>
                  <input
                    required
                    inputMode="numeric"
                    autoComplete="off"
                    value={cpf}
                    onChange={(e) => setCpf(maskCpfCnpj(e.target.value))}
                    placeholder={
                      onlyDigits(cpf).length > 11
                        ? '00.000.000/0000-00'
                        : '000.000.000-00'
                    }
                  />
                </label>

                {isRenewal ? (
                  <PasswordField
                    className="checkout-form__full"
                    label="Senha da conta"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={setPassword}
                    placeholder="Senha de acesso"
                  />
                ) : (
                  <div className="checkout-form__pair checkout-form__full">
                    <PasswordField
                      label="Senha"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={setPassword}
                      placeholder="Mínimo 6 caracteres"
                    />
                    <PasswordField
                      label="Confirmar senha"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password2}
                      onChange={setPassword2}
                      placeholder="Repita a senha"
                    />
                  </div>
                )}
              </div>

              {error && (
                <div className="banner error" role="alert">
                  {error}
                </div>
              )}

              <div className="checkout-form__actions">
                <button
                  type="submit"
                  className="button button--amber button--wide"
                  disabled={submitting}
                >
                  {submitting ? 'Salvando…' : 'Continuar para pagamento'}
                </button>
              </div>
            </form>
          ) : (
            <form className="checkout-form" onSubmit={(e) => void onPay(e)}>
              <div className="checkout-form__head">
                <div className="eyebrow eyebrow--dark">
                  <span className="eyebrow__index">03</span>
                  Assinatura
                </div>
                <h2>Pagamento</h2>
                <p className="checkout-account-summary">
                  {nome} · {email}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      setError(null)
                      setStep('account')
                    }}
                  >
                    Alterar dados
                  </button>
                </p>
              </div>

              <div className="checkout-methods" role="tablist" aria-label="Forma de pagamento">
                <button
                  type="button"
                  className={method === 'pix' ? 'is-active' : undefined}
                  onClick={() => setMethod('pix')}
                >
                  Pix
                </button>
                <button
                  type="button"
                  className={method === 'credit_card' ? 'is-active' : undefined}
                  onClick={() => setMethod('credit_card')}
                >
                  Cartão
                </button>
              </div>

              {method === 'pix' && (
                <p className="checkout-method-hint">
                  Ao confirmar, geramos o QR Code Pix nesta tela. O acesso libera assim que o
                  pagamento for aprovado.
                </p>
              )}

              {method === 'credit_card' && (
                <div className="checkout-card-fields">
                  <label className="checkout-form__full">
                    Número do cartão
                    <input
                      required
                      inputMode="numeric"
                      autoComplete="cc-number"
                      value={cardNumber}
                      onChange={(e) => setCardNumber(maskCardNumber(e.target.value))}
                      placeholder="0000 0000 0000 0000"
                    />
                  </label>
                  <label className="checkout-form__full">
                    Nome no cartão
                    <input
                      required
                      autoComplete="cc-name"
                      value={cardName}
                      onChange={(e) => setCardName(e.target.value.toUpperCase())}
                      placeholder="Como está impresso"
                    />
                  </label>
                  <label>
                    Validade
                    <input
                      required
                      autoComplete="cc-exp"
                      inputMode="numeric"
                      placeholder="MM/AA"
                      value={cardExp}
                      onChange={(e) => setCardExp(maskCardExp(e.target.value))}
                    />
                  </label>
                  <label>
                    CVV
                    <input
                      required
                      autoComplete="cc-csc"
                      inputMode="numeric"
                      value={cardCvv}
                      onChange={(e) => setCardCvv(onlyDigits(e.target.value).slice(0, 4))}
                      placeholder="000"
                    />
                  </label>
                  <label className="checkout-toggle checkout-form__full">
                    <input
                      type="checkbox"
                      checked={autoRenew}
                      onChange={(e) => setAutoRenew(e.target.checked)}
                    />
                    Renovar automaticamente todo mês
                  </label>
                </div>
              )}

              {error && (
                <div className="banner error" role="alert">
                  {error}
                </div>
              )}

              <div className="checkout-form__actions">
                <button
                  type="submit"
                  className="button button--amber button--wide"
                  disabled={submitting}
                >
                  {submitting
                    ? 'Processando…'
                    : method === 'pix'
                      ? `Gerar Pix · ${priceLabel}`
                      : `Pagar com cartão · ${priceLabel}`}
                </button>
              </div>
            </form>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}
