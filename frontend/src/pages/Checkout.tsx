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
import { getAttribution } from '../attribution'
import {
  getMetaClickIds,
  setMetaAdvancedMatching,
  trackEvent,
  trackMetaInitiateCheckout,
  trackPurchase,
  trackTrialStarted,
} from '../analytics'
import { useAuth } from '../auth/AuthContext'
import { GoogleAuthButton } from '../components/GoogleAuthButton'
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

const VALID_BR_DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37,
  38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66,
  67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92,
  93, 94, 95, 96, 97, 98, 99,
])

function normalizeBrPhone(raw: string) {
  let d = onlyDigits(raw)
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2)
  return d
}

function checkoutDocumentError(raw: string): string | null {
  const digits = onlyDigits(raw)
  if (digits.length !== 11 && digits.length !== 14) {
    return 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.'
  }
  if (!isValidCpfCnpj(digits)) {
    return digits.length === 11
      ? 'CPF inválido — confira os dígitos verificadores.'
      : 'CNPJ inválido — confira os dígitos verificadores.'
  }
  return null
}

function checkoutPhoneError(raw: string): string | null {
  const digits = normalizeBrPhone(raw)
  if (digits.length !== 10 && digits.length !== 11) {
    return 'Telefone inválido. Use DDD + número (10 ou 11 dígitos), ex.: (11) 99999-9999.'
  }
  const ddd = Number(digits.slice(0, 2))
  if (!VALID_BR_DDDS.has(ddd)) {
    return 'DDD inválido. Confira o código de área do telefone.'
  }
  const local = digits.slice(2)
  if (digits === digits[0].repeat(digits.length) || local === '0'.repeat(local.length)) {
    return 'Telefone inválido. Informe um número real.'
  }
  if (digits.length === 11 && local[0] !== '9') {
    return 'Celular deve ter 9 dígitos após o DDD e começar com 9.'
  }
  if (digits.length === 10 && !'2345'.includes(local[0])) {
    return 'Telefone fixo inválido. Confira o número após o DDD.'
  }
  return null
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

function passwordStrengthError(password: string): string | null {
  if (password.length < 8) {
    return 'Senha deve ter ao menos 8 caracteres.'
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Senha deve incluir letras e números.'
  }
  return null
}

/** Cadastro do trial: validação leve (o pagamento valida o telefone de novo). */
function trialPhoneError(raw: string): string | null {
  const digits = normalizeBrPhone(raw)
  if (digits.length !== 10 && digits.length !== 11) {
    return 'Telefone inválido. Use DDD + número, ex.: (11) 99999-9999.'
  }
  if (/^(\d)\1+$/.test(digits)) {
    return 'Telefone inválido. Informe um número real.'
  }
  return null
}

/** Valida e-mail antes do passo de pagamento (evita rejeição do Mercado Pago). */
function checkoutEmailError(email: string): string | null {
  const e = email.trim().toLowerCase()
  if (!e) return 'Informe o e-mail.'
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(
      e,
    )
  ) {
    return 'E-mail inválido. Use o formato nome@empresa.com.br'
  }
  const domain = e.split('@')[1] || ''
  if (/\.(com|co)\.br{2,}$/i.test(domain) || /\.br{3,}$/i.test(domain)) {
    return 'E-mail com domínio inválido. Confira se não digitou .com.brr no lugar de .com.br'
  }
  const tld = domain.split('.').pop() || ''
  if (tld.length < 2 || !/^[a-z]+$/i.test(tld)) {
    return 'E-mail com domínio inválido.'
  }
  return null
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
          tabIndex={-1}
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
  const { user, refresh, loginWithGoogle } = useAuth()
  const [googlePending, setGooglePending] = useState<{ credential: string; email: string } | null>(
    null,
  )
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const renew = params.get('renew') === '1'
  const isExpired = Boolean(user?.subscription?.expired)
  const isTrialing = user?.subscription?.status === 'trialing' && !isExpired
  const daysLeft = user?.subscription?.days_left
  const wantsSubscribe = renew || isExpired || isTrialing

  const [step, setStep] = useState<Step>('account')
  const [config, setConfig] = useState<BillingConfig | null>(null)
  const [planId, setPlanId] = useState('semiannual')
  const [method, setMethod] = useState<'credit_card' | 'pix'>('pix')
  const [installments, setInstallments] = useState(6)
  const [nome, setNome] = useState(user?.nome || '')
  const [email, setEmail] = useState(user?.email || '')
  const [telefone, setTelefone] = useState(maskPhone(user?.telefone || ''))
  const [cpf, setCpf] = useState(maskCpfCnpj(user?.cpf || ''))
  const [password, setPassword] = useState('')
  const [cardNumber, setCardNumber] = useState('')
  const [cardName, setCardName] = useState('')
  const [cardExp, setCardExp] = useState('')
  const [cardCvv, setCardCvv] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [pixResult, setPixResult] = useState<SignupPayResult | null>(null)
  const pollRef = useRef<number | null>(null)

  const maxInstallments = 6

  // Cadastro/trial: sem CPF. Documento só na cobrança.
  const profileReady =
    Boolean(user) &&
    nome.trim().length >= 2 &&
    Boolean(email.trim()) &&
    !trialPhoneError(telefone)
  const payOnly = Boolean(user) && (wantsSubscribe || renew) && profileReady

  useEffect(() => {
    void fetchBillingConfig()
      .then((cfg) => {
        setConfig(cfg)
        if (cfg.default_plan_id) setPlanId(cfg.default_plan_id)
      })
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
    if (payOnly) setStep('payment')
  }, [payOnly])

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current)
    }
  }, [])

  const selectedPlan =
    config?.plans?.find((p) => p.id === planId) ||
    config?.plans?.find((p) => p.featured) ||
    config?.plans?.[0]

  useEffect(() => {
    trackEvent('checkout_view', { logged_in: Boolean(user), renew: renew || isExpired })
  }, [])

  // Advanced Matching o mais cedo possível: e-mail válido já sobe o match da Meta
  useEffect(() => {
    const em = email.trim().toLowerCase()
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)
    const resolvedEmail = emailOk ? em : user?.email || undefined
    if (!resolvedEmail && !telefone && !nome && !user) return
    const fullName = (user?.nome || nome || '').trim()
    const parts = fullName.split(/\s+/)
    setMetaAdvancedMatching({
      email: resolvedEmail,
      phone: telefone || user?.telefone || undefined,
      firstName: parts[0] || undefined,
      lastName: parts.length > 1 ? parts.slice(1).join(' ') : undefined,
      externalId: user?.id,
    })
  }, [email, telefone, nome, user?.id, user?.email, user?.telefone, user?.nome])

  // InitiateCheckout quando entra na etapa de pagamento
  useEffect(() => {
    if (step !== 'payment') return
    trackMetaInitiateCheckout({
      value: (selectedPlan?.price_cents ?? config?.plan_price_cents ?? 0) / 100,
      currency: config?.currency || 'BRL',
      planId: selectedPlan?.id || planId,
    })
  }, [step, selectedPlan?.id, selectedPlan?.price_cents, config?.plan_price_cents, config?.currency, planId])

  useEffect(() => {
    // Semestral: default 6x (≈ R$ 32,83). Mensal: à vista.
    if (selectedPlan?.months && selectedPlan.months > 1) {
      setInstallments(maxInstallments)
    } else {
      setInstallments(1)
    }
  }, [selectedPlan?.id, selectedPlan?.months])

  const installmentOptions = Array.from({ length: maxInstallments }, (_, i) => {
    const n = i + 1
    const cents = Math.round((selectedPlan?.price_cents || 0) / n)
    const label = (cents / 100).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    })
    return {
      n,
      cents,
      label,
      text:
        n === 1
          ? `À vista · ${label}`
          : `${n}x de ${label} sem juros`,
    }
  })

  const selectedInstallment =
    installmentOptions.find((o) => o.n === installments) || installmentOptions[0]

  async function finishApproved(result: SignupPayResult) {
    const cents = result.amount_cents ?? selectedPlan?.price_cents ?? config?.plan_price_cents ?? 19700
    const purchaseEmail =
      result.user?.email || user?.email || email.trim().toLowerCase() || undefined
    trackPurchase({
      transaction_id: result.payment_id,
      value: cents / 100,
      currency: config?.currency || 'BRL',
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

  async function handleGoogleCredential(credential: string) {
    setError(null)
    setSubmitting(true)
    try {
      const phoneDigits = normalizeBrPhone(telefone)
      const res = await loginWithGoogle({
        credential,
        nome: nome.trim() || undefined,
        telefone: phoneDigits.length >= 10 && phoneDigits.length <= 11 ? phoneDigits : undefined,
        attribution: getAttribution(),
      })
      if ('needs_profile' in res) {
        setGooglePending({ credential, email: res.email })
        if (!nome.trim() && res.nome) setNome(res.nome)
        return
      }
      if ('user' in res) {
        if (res.is_new_user) {
          trackTrialStarted({
            userId: res.user.id,
            trialDays: res.trial_days ?? trialDays,
            eventId: res.meta_event_id || undefined,
            email: res.user.email,
            phone: res.user.telefone || phoneDigits || undefined,
            nome: res.user.nome || nome.trim() || undefined,
          })
        }
        if (!res.user.subscription?.expired) {
          navigate('/app', { replace: true })
          return
        }
        setStep('payment')
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao entrar com Google'
      setError(msg)
      trackEvent('signup_error', { step: 'account_google', message: msg.slice(0, 80) })
    } finally {
      setSubmitting(false)
    }
  }

  async function onSaveAccount(e: FormEvent) {
    e.preventDefault()
    setError(null)

    const failSignup = (msg: string) => {
      setError(msg)
      trackEvent('signup_error', { step: 'account', message: msg.slice(0, 80) })
    }

    if (googlePending) {
      const phoneErr = trialPhoneError(telefone)
      if (phoneErr) {
        failSignup(phoneErr)
        return
      }
      if (nome.trim().length < 2) {
        failSignup('Informe o nome ou razão social.')
        return
      }
      const phoneDigits = normalizeBrPhone(telefone)
      setSubmitting(true)
      try {
        const res = await loginWithGoogle({
          credential: googlePending.credential,
          nome: nome.trim(),
          telefone: phoneDigits,
          attribution: getAttribution(),
        })
        if ('user' in res) {
          if (res.is_new_user) {
            trackTrialStarted({
              userId: res.user.id,
              trialDays: res.trial_days ?? trialDays,
              eventId: res.meta_event_id || undefined,
              email: res.user.email,
              phone: phoneDigits,
              nome: res.user.nome || nome.trim(),
            })
          }
          if (!res.user.subscription?.expired) {
            navigate('/app', { replace: true })
            return
          }
          setStep('payment')
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao concluir cadastro com Google'
        failSignup(msg)
      } finally {
        setSubmitting(false)
      }
      return
    }

    const emailNorm = email.trim().toLowerCase()
    const emailErr = checkoutEmailError(emailNorm)
    if (emailErr) {
      failSignup(emailErr)
      return
    }

    const phoneErr = trialPhoneError(telefone)
    if (phoneErr) {
      failSignup(phoneErr)
      return
    }
    if (nome.trim().length < 2) {
      failSignup('Informe o nome ou razão social.')
      return
    }

    const phoneDigits = normalizeBrPhone(telefone)
    const creatingAccount = !user && !renew
    const authenticatedRenew = Boolean(user)
    if (creatingAccount) {
      const pwErr = passwordStrengthError(password)
      if (pwErr) {
        failSignup(pwErr)
        return
      }
    }
    // Renovação sem sessão (e-mail + senha) ainda exige senha
    if (!creatingAccount && !authenticatedRenew && !password) {
      failSignup('Informe a senha da conta.')
      return
    }

    setSubmitting(true)
    try {
      const result = await registerCheckoutAccount({
        nome: nome.trim(),
        email: emailNorm,
        telefone: phoneDigits,
        ...(password ? { password } : {}),
        renew: renew || isExpired || authenticatedRenew,
        ...getMetaClickIds(),
        attribution: getAttribution(),
      })
      setEmail(result.user.email || emailNorm)
      if (result.user.telefone) setTelefone(maskPhone(result.user.telefone))
      if (result.user.cpf) setCpf(maskCpfCnpj(result.user.cpf))
      setSession(result.access_token, result.user)
      await refresh()

      // Novo cadastro: trial liberado — entra no app sem pagar
      if (creatingAccount && !result.user.subscription?.expired) {
        if (result.trial_started) {
          trackTrialStarted({
            userId: result.user.id,
            trialDays: result.trial_days ?? undefined,
            eventId: result.meta_event_id || undefined,
            email: result.user.email || emailNorm,
            phone: phoneDigits,
            nome: result.user.nome || nome.trim(),
          })
        }
        navigate('/app', { replace: true })
        return
      }

      setStep('payment')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar seus dados'
      setError(msg)
      trackEvent('signup_error', { step: 'account', message: msg.slice(0, 80) })
    } finally {
      setSubmitting(false)
    }
  }

  async function onPay(e: FormEvent) {
    e.preventDefault()
    setError(null)

    const emailNorm = (user?.email || email).trim().toLowerCase()
    const emailErr = checkoutEmailError(emailNorm)
    const docErr = checkoutDocumentError(cpf)
    const phoneErr = checkoutPhoneError(telefone)
    if (emailErr || docErr || phoneErr) {
      setError(emailErr || docErr || phoneErr)
      if (!user) setStep('account')
      return
    }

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
      const phoneDigits = normalizeBrPhone(telefone)

      const result = await signupPay({
        nome: (user?.nome || nome).trim(),
        email: emailNorm,
        telefone: phoneDigits,
        // Sessão autenticada: backend usa actor e não exige senha
        ...(user ? {} : password ? { password } : {}),
        cpf: cpfDigits,
        method,
        plan_id: selectedPlan?.id || planId,
        card_token,
        payment_method_id,
        issuer_id,
        installments:
          method === 'credit_card'
            ? Math.min(maxInstallments, Math.max(1, installments))
            : 1,
        auto_renew: false,
        renew: Boolean(user) || renew || isExpired,
        ...getMetaClickIds(),
        attribution: getAttribution(),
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

  const priceLabel = selectedPlan?.price_label || config?.plan_price_label || 'R$ 197,00'
  const trialHours = config?.trial_hours ?? 24
  const trialDays = config?.trial_days ?? 1
  const trialLabel = trialHours <= 48 ? `${trialHours} horas` : `${trialDays} dias`
  const expiresAtIso = user?.subscription?.expires_at
  const hoursLeftTrial = (() => {
    if (!isTrialing || !expiresAtIso) return null
    const ms = new Date(expiresAtIso).getTime() - Date.now()
    if (ms <= 0 || ms >= 48 * 3600 * 1000) return null
    return Math.max(1, Math.ceil(ms / 3600_000))
  })()
  const subscribeHeadline = isExpired
    ? 'Seu teste acabou'
    : 'Escolha seu plano'
  const subscribeSub = isExpired
    ? 'Assine para continuar no Radar.'
    : hoursLeftTrial != null
      ? `Ainda restam cerca de ${hoursLeftTrial}h de teste grátis.`
      : isTrialing && typeof daysLeft === 'number'
        ? `Ainda restam ${daysLeft} dia(s) de teste.`
        : 'Mensal ou semestral.'
  const subscribeLead = isExpired
    ? 'Libere o acesso de novo e continue filtrando CNAE, porte, UF e contato.'
    : 'Pague com Pix ou cartão — o acesso segue liberado na hora.'

  return (
    <div className={`lp-bruno checkout-page${payOnly ? ' checkout-page--pay-only' : ''}`}>
      <Seo
        title={
          wantsSubscribe || payOnly
            ? 'Assinar Radar — a partir de R$ 47/mês'
            : `Começar grátis — ${trialLabel} de teste`
        }
        description={`Teste o Radar Symbius por ${trialLabel}. Depois, plano mensal R$ 47 ou semestral R$ 197.`}
        path="/checkout"
        type="product"
        jsonLd={SEO_CHECKOUT_JSON_LD}
      />
      <header className="checkout-page__top">
        <BrandMark />
        <div className="checkout-page__top-actions">
          {user ? (
            <Link className="checkout-page__account" to="/app">
              Voltar ao Radar
            </Link>
          ) : (
            <Link className="checkout-page__account" to="/login">
              Já tenho conta
            </Link>
          )}
        </div>
      </header>

      <main className="checkout-page__main">
        <section className="checkout-page__aside">
          {payOnly ? (
            <div className="checkout-page__copy checkout-page__copy--compact">
              <div className="eyebrow">
                <span className="eyebrow__index">01</span>
                Assinatura
              </div>
              <h1>
                {subscribeHeadline}
                <span>{subscribeSub}</span>
              </h1>
              <p className="checkout-page__lead">{subscribeLead}</p>
            </div>
          ) : (
            <>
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
                    Seu próximo cliente
                    <span>já está na base.</span>
                  </h1>
                  <p className="checkout-page__lead">
                    {`Crie sua conta e use o Radar por ${trialLabel} sem custo. Depois, escolha o plano que fizer sentido.`}
                  </p>
                </div>
                <ul className="checkout-page__perks">
                  <li>
                    <span className="checkout-page__perk-index" aria-hidden="true">
                      01
                    </span>
                    <div className="checkout-page__perk-body">
                      <strong>10,9 milhões</strong>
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
                      <strong>{`${trialLabel} grátis`}</strong>
                      <span>para explorar a base com método</span>
                    </div>
                  </li>
                </ul>
                <p className="checkout-page__price">
                  <strong>{trialLabel} grátis</strong>
                  <span>depois mensal R$ 47 ou semestral R$ 197</span>
                </p>
              </div>
            </>
          )}
        </section>

        <section className="checkout-page__panel">
        <div className="checkout-card">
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
                <h2>
                  {user
                    ? 'Complete seus dados'
                    : googlePending
                      ? 'Complete seu cadastro'
                      : 'Crie sua conta'}
                </h2>
                <p>
                  {user
                    ? 'Confirme telefone e dados da conta. O documento pedimos só na hora de pagar.'
                    : googlePending
                      ? `Conta Google conectada (${googlePending.email}). Informe seu nome e WhatsApp para liberar ${trialLabel} grátis.`
                      : `Entre com Google ou preencha seus dados para começar com ${trialLabel} grátis — sem cartão agora.`}
                </p>
              </div>

              {!user && !googlePending && (
                <div style={{ marginBottom: 16 }}>
                  <GoogleAuthButton
                    onCredential={(cred) => void handleGoogleCredential(cred)}
                    text="continue_with"
                    theme="outline"
                    disabled={submitting}
                  />
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      margin: '14px 0 2px',
                      color: '#6d7169',
                      fontSize: 12,
                    }}
                  >
                    <span style={{ flex: 1, height: 1, background: 'rgba(11,12,11,0.12)' }} />
                    <span>ou com e-mail e senha</span>
                    <span style={{ flex: 1, height: 1, background: 'rgba(11,12,11,0.12)' }} />
                  </div>
                </div>
              )}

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

                {!googlePending && (
                  <label className="checkout-form__full">
                    E-mail
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="voce@empresa.com.br"
                    />
                  </label>
                )}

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

                {!user && !googlePending ? (
                  <div className="checkout-form__stack checkout-form__full">
                    <PasswordField
                      label="Senha"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={setPassword}
                      placeholder="Mín. 8 caracteres, com letras e números"
                    />
                  </div>
                ) : null}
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
                  {submitting
                    ? 'Salvando…'
                    : user
                      ? 'Continuar para pagamento'
                      : `Começar teste de ${trialLabel}`}
                </button>
                {googlePending && (
                  <button
                    type="button"
                    onClick={() => {
                      setGooglePending(null)
                      setError(null)
                    }}
                    style={{
                      marginTop: 10,
                      width: '100%',
                      background: 'transparent',
                      border: 0,
                      padding: '6px 0',
                      color: '#8a6230',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    Voltar e usar outro e-mail
                  </button>
                )}
              </div>
            </form>
          ) : (
            <form className="checkout-form" onSubmit={(e) => void onPay(e)}>
              <div className="checkout-form__head">
                <h2>Escolha seu plano</h2>
                <p className="checkout-account-summary">
                  Conta: {email || user?.email}
                </p>
              </div>

              <div className="checkout-plans" role="radiogroup" aria-label="Planos">
                {(config?.plans || []).map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    role="radio"
                    aria-checked={planId === plan.id}
                    className={`checkout-plan${planId === plan.id ? ' is-selected' : ''}${
                      plan.featured ? ' is-featured' : ''
                    }`}
                    onClick={() => setPlanId(plan.id)}
                  >
                    {plan.featured ? (
                      <span className="checkout-plan__badge">Mais vantajoso</span>
                    ) : null}
                    <strong className="checkout-plan__name">{plan.label}</strong>
                    <span className="checkout-plan__price">{plan.price_label}</span>
                    {plan.compare_at_label ? (
                      <span className="checkout-plan__compare">
                        de <s>{plan.compare_at_label}</s>
                        {plan.savings_label ? ` · economize ${plan.savings_label}` : ''}
                      </span>
                    ) : (
                      <span className="checkout-plan__compare">por {plan.days} dias</span>
                    )}
                    {plan.months > 1 ? (
                      <span className="checkout-plan__equiv checkout-plan__equiv--installments">
                        ou 6x sem juros de {plan.per_month_label}
                      </span>
                    ) : (
                      <span className="checkout-plan__equiv">cobrança mensal</span>
                    )}
                  </button>
                ))}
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

              {method === 'pix' && (
                <p className="checkout-method-hint">
                  Ao confirmar, geramos o QR Code Pix nesta tela. O acesso libera assim que o
                  pagamento for aprovado.
                </p>
              )}

              {method === 'credit_card' && (
                <>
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
                  </div>

                  <label className="checkout-form__full checkout-installments">
                    <span className="checkout-field__label">
                      Parcelas
                      <span className="checkout-field__hint">até 6x sem juros</span>
                    </span>
                    <select
                      value={installments}
                      onChange={(e) => setInstallments(Number(e.target.value))}
                      aria-label="Número de parcelas"
                    >
                      {installmentOptions.map((opt) => (
                        <option key={opt.n} value={opt.n}>
                          {opt.text}
                        </option>
                      ))}
                    </select>
                    {selectedPlan && selectedPlan.months > 1 && installments === maxInstallments ? (
                      <span className="checkout-installments__nudge">
                        No semestral, 6x fica {selectedPlan.per_month_label}/mês — menos que
                        o plano mensal de R$&nbsp;47,00.
                      </span>
                    ) : null}
                  </label>
                </>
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
                  disabled={submitting || !selectedPlan}
                >
                  {submitting
                    ? 'Processando…'
                    : method === 'pix'
                      ? `Gerar Pix · ${priceLabel}`
                      : installments > 1 && selectedInstallment
                        ? `Pagar em ${selectedInstallment.n}x de ${selectedInstallment.label}`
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
