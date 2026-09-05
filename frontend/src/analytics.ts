/** Google Tag Manager / dataLayer helpers. */

export type PurchasePayload = {
  transaction_id: string
  value: number
  currency: string
  email?: string
  method?: string
}

declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[]
  }
}

function ensureDataLayer(): Record<string, unknown>[] {
  if (typeof window === 'undefined') return []
  window.dataLayer = window.dataLayer || []
  return window.dataLayer
}

const PURCHASE_DEDUP_PREFIX = 'symbius_gtm_purchase_'

/** Dispara conversão de compra uma vez por transaction_id (evita double-fire no poll do Pix). */
export function trackPurchase(payload: PurchasePayload): void {
  const id = String(payload.transaction_id || '').trim()
  if (!id || typeof window === 'undefined') return

  try {
    const key = PURCHASE_DEDUP_PREFIX + id
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
  } catch {
    /* private mode / blocked storage — ainda dispara */
  }

  const value = Number(payload.value)
  const currency = (payload.currency || 'BRL').toUpperCase()
  const email = payload.email?.trim().toLowerCase() || undefined

  const dl = ensureDataLayer()
  // Limpa ecommerce anterior (padrão GA4/GTM)
  dl.push({ ecommerce: null })
  dl.push({
    event: 'purchase',
    transaction_id: id,
    value: Number.isFinite(value) ? value : 0,
    currency,
    ...(email ? { email, user_data: { email } } : {}),
    ...(payload.method ? { payment_method: payload.method } : {}),
    ecommerce: {
      transaction_id: id,
      value: Number.isFinite(value) ? value : 0,
      currency,
      items: [
        {
          item_id: 'radar-monthly',
          item_name: 'Radar Symbius — assinatura mensal',
          price: Number.isFinite(value) ? value : 0,
          quantity: 1,
        },
      ],
    },
  })
}
