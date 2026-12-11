import { useEffect } from 'react'

const SITE = 'https://radar.symbius.com.br'

type JsonLd = Record<string, unknown> | Record<string, unknown>[]

type SeoProps = {
  title: string
  description: string
  path?: string
  image?: string
  noindex?: boolean
  type?: 'website' | 'article' | 'product'
  jsonLd?: JsonLd
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.content = content
}

function upsertLink(rel: string, href: string, attrs?: Record<string, string>) {
  const selector = attrs
    ? `link[rel="${rel}"]${Object.entries(attrs)
        .map(([k, v]) => `[${k}="${v}"]`)
        .join('')}`
    : `link[rel="${rel}"]`
  let el = document.head.querySelector(selector) as HTMLLinkElement | null
  if (!el) {
    el = document.createElement('link')
    el.rel = rel
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    }
    document.head.appendChild(el)
  }
  el.href = href
}

function upsertJsonLd(id: string, data: JsonLd) {
  let el = document.getElementById(id) as HTMLScriptElement | null
  if (!el) {
    el = document.createElement('script')
    el.type = 'application/ld+json'
    el.id = id
    document.head.appendChild(el)
  }
  el.textContent = JSON.stringify(data)
}

/** Atualiza title/metas por rota (SPA). O shell em index.html cobre o primeiro paint. */
export function Seo({
  title,
  description,
  path = '/',
  image = `${SITE}/og-image.png`,
  noindex = false,
  type = 'website',
  jsonLd,
}: SeoProps) {
  useEffect(() => {
    const url = `${SITE}${path === '/' ? '/' : path}`
    document.title = title
    upsertMeta('name', 'description', description)
    upsertMeta(
      'name',
      'robots',
      noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large, max-snippet:-1',
    )
    upsertMeta('name', 'googlebot', noindex ? 'noindex, nofollow' : 'index, follow')
    upsertLink('canonical', url)
    upsertLink('alternate', url, { hreflang: 'pt-BR' })
    upsertLink('alternate', url, { hreflang: 'x-default' })

    upsertMeta('property', 'og:type', type === 'product' ? 'product' : type)
    upsertMeta('property', 'og:url', url)
    upsertMeta('property', 'og:title', title)
    upsertMeta('property', 'og:description', description)
    upsertMeta('property', 'og:image', image)
    upsertMeta('property', 'og:locale', 'pt_BR')
    upsertMeta('property', 'og:site_name', 'Radar Symbius')

    upsertMeta('name', 'twitter:card', 'summary_large_image')
    upsertMeta('name', 'twitter:title', title)
    upsertMeta('name', 'twitter:description', description)
    upsertMeta('name', 'twitter:image', image)

    if (jsonLd) {
      upsertJsonLd('seo-jsonld-page', Array.isArray(jsonLd) ? jsonLd : jsonLd)
    } else {
      const existing = document.getElementById('seo-jsonld-page')
      if (existing) existing.remove()
    }
  }, [title, description, path, image, noindex, type, jsonLd])

  return null
}

export const SITE_URL = SITE

export const SEO_DEFAULT = {
  title: 'Radar Symbius — mais direção para sua prospecção B2B',
  description:
    'Encontre empresas com perfil para sua venda e dê mais direção à prospecção B2B com o Radar Symbius. Teste grátis por 24 horas.',
} as const

/** JSON-LD sugerido para a landing. */
export const SEO_LANDING_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  '@id': `${SITE}/#webpage`,
  url: `${SITE}/`,
  name: SEO_DEFAULT.title,
  description: SEO_DEFAULT.description,
  inLanguage: 'pt-BR',
  isPartOf: { '@id': `${SITE}/#website` },
  about: { '@id': `${SITE}/#app` },
} as const

/** JSON-LD sugerido para o checkout. */
export const SEO_CHECKOUT_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Radar Symbius — planos mensal e semestral',
  description:
    '24 horas de teste grátis. Depois: mensal R$ 47 (30 dias) ou semestral R$ 197 (180 dias). Filtre empresas ativas por CNAE, UF, porte e contato.',
  brand: { '@type': 'Brand', name: 'Symbius' },
  url: `${SITE}/checkout`,
  image: `${SITE}/og-image.png`,
  offers: [
    {
      '@type': 'Offer',
      url: `${SITE}/checkout`,
      priceCurrency: 'BRL',
      price: '47.00',
      name: 'Mensal',
      availability: 'https://schema.org/InStock',
    },
    {
      '@type': 'Offer',
      url: `${SITE}/checkout`,
      priceCurrency: 'BRL',
      price: '197.00',
      name: 'Semestral',
      availability: 'https://schema.org/InStock',
    },
  ],
} as const
