import type { ReactNode } from 'react'

type Tone = 'teal' | 'amber' | 'blue' | 'rose' | 'indigo' | 'emerald'

const TONE_STYLES: Record<Tone, { bg: string; fg: string }> = {
  teal: { bg: '#e6f6f4', fg: '#0f766e' },
  amber: { bg: '#fef3e2', fg: '#b45309' },
  blue: { bg: '#e8f1fd', fg: '#1d4ed8' },
  rose: { bg: '#fdebf0', fg: '#be185d' },
  indigo: { bg: '#eef0fe', fg: '#4338ca' },
  emerald: { bg: '#e7f7ee', fg: '#15803d' },
}

const SLUG_TONE: Record<string, Tone> = {
  todos: 'amber',
  agronegocio: 'emerald',
  mineracao: 'amber',
  'alimentos-bebidas': 'amber',
  'textil-calcados': 'rose',
  'madeira-papel-graficas': 'amber',
  'quimica-farmaceutica': 'indigo',
  'borracha-plastico-vidro': 'teal',
  metalurgia: 'blue',
  'eletronicos-eletricos': 'indigo',
  'maquinas-equipamentos': 'blue',
  'veiculos-pecas': 'blue',
  'moveis-outras-industrias': 'amber',
  'manutencao-industrial': 'teal',
  'energia-gas': 'amber',
  'agua-saneamento': 'blue',
  'construcao-civil': 'amber',
  'concessionarias-oficinas': 'blue',
  'atacadistas-distribuidores': 'teal',
  'varejo-lojas': 'rose',
  transporte: 'blue',
  'logistica-entregas': 'teal',
  'hoteis-hospedagem': 'indigo',
  'restaurantes-bares': 'amber',
  'editoras-audiovisual': 'rose',
  'telecom-internet': 'indigo',
  'software-ti': 'indigo',
  'bancos-seguros': 'emerald',
  imobiliarias: 'amber',
  'contabilidade-advocacia': 'blue',
  'consultoria-gestao': 'indigo',
  'engenharia-arquitetura': 'blue',
  'marketing-publicidade': 'rose',
  'design-servicos-tecnicos': 'rose',
  'clinicas-veterinarias': 'emerald',
  'locacao-equipamentos': 'teal',
  'recrutamento-rh': 'teal',
  'viagem-turismo': 'teal',
  'seguranca-limpeza-facilities': 'teal',
  'servicos-administrativos': 'teal',
  'escolas-educacao': 'rose',
  'clinicas-hospitais': 'rose',
  'assistencia-social': 'rose',
  'cultura-eventos-esporte': 'rose',
  'associacoes-sindicatos-igrejas': 'rose',
  'reparos-servicos-pessoais': 'teal',
}

function getGlyph(slug: string): ReactNode {
  switch (slug) {
    case 'todos':
      return (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      )
    case 'agronegocio':
      return (
        <>
          <path d="M12 21V11" />
          <path d="M12 11C12 6.5 15.5 4 20 4c0 4.5-2.5 7-8 7Z" />
          <path d="M12 14C12 10 8.5 7.5 4 7.5c0 4 2.5 6.5 8 6.5Z" />
        </>
      )
    case 'mineracao':
      return (
        <>
          <path d="M3 19h18" />
          <path d="M5 19l5-10 4 6 3-4 2 8" />
        </>
      )
    case 'alimentos-bebidas':
    case 'restaurantes-bares':
      return (
        <>
          <path d="M4 3v7a3 3 0 0 0 6 0V3" />
          <path d="M7 3v18" />
          <path d="M16 3v18" />
          <path d="M16 3c2.5 0 4 2 4 5s-1.5 5-4 5" />
        </>
      )
    case 'textil-calcados':
      return (
        <path d="M6 4l3-1 3 2 3-2 3 1 2 4-3 2v10H7V10L4 8l2-4Z" />
      )
    case 'madeira-papel-graficas':
    case 'editoras-audiovisual':
      return (
        <>
          <path d="M4 5h12a3 3 0 0 1 3 3v11H7a3 3 0 0 0-3 3V5Z" />
          <path d="M8 9h7M8 13h5" />
        </>
      )
    case 'quimica-farmaceutica':
      return (
        <>
          <path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" />
          <path d="M7.5 14h9" />
        </>
      )
    case 'borracha-plastico-vidro':
    case 'metalurgia':
    case 'maquinas-equipamentos':
    case 'manutencao-industrial':
      return (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1" />
        </>
      )
    case 'eletronicos-eletricos':
    case 'software-ti':
    case 'telecom-internet':
      return (
        <>
          <rect x="7" y="7" width="10" height="10" rx="2" />
          <path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4" />
        </>
      )
    case 'veiculos-pecas':
    case 'concessionarias-oficinas':
    case 'transporte':
      return (
        <>
          <path d="M3 13l2-5h11l3 5v5H3v-5Z" />
          <circle cx="7.5" cy="18" r="1.5" />
          <circle cx="16.5" cy="18" r="1.5" />
        </>
      )
    case 'energia-gas':
      return <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8Z" />
    case 'agua-saneamento':
      return <path d="M12 3s6 6.8 6 11a6 6 0 1 1-12 0c0-4.2 6-11 6-11Z" />
    case 'construcao-civil':
    case 'engenharia-arquitetura':
      return (
        <>
          <path d="M3 20h18" />
          <path d="M5 20V8l7-4 7 4v12" />
          <path d="M9 20v-6h6v6" />
        </>
      )
    case 'atacadistas-distribuidores':
    case 'logistica-entregas':
      return (
        <>
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
          <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
        </>
      )
    case 'varejo-lojas':
      return (
        <>
          <path d="M4 9h16l-1.5 11h-13L4 9Z" />
          <path d="M8 9V6a4 4 0 0 1 8 0v3" />
        </>
      )
    case 'hoteis-hospedagem':
    case 'imobiliarias':
    case 'moveis-outras-industrias':
      return (
        <>
          <path d="M4 20V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v15" />
          <path d="M16 10h4v10M2 20h20M8 8h2M8 12h2M12 8h2M12 12h2" />
        </>
      )
    case 'bancos-seguros':
    case 'contabilidade-advocacia':
      return (
        <>
          <path d="M3 10h18M5 10v8M10 10v8M14 10v8M19 10v8M3 18h18M12 3l9 5H3l9-5Z" />
        </>
      )
    case 'consultoria-gestao':
    case 'marketing-publicidade':
    case 'design-servicos-tecnicos':
      return (
        <>
          <path d="M4 19V5M4 19h16" />
          <path d="M8 15l3-4 3 2 5-6" />
        </>
      )
    case 'locacao-equipamentos':
      return (
        <>
          <path d="M3 16h12v-5H7l-4 5Z" />
          <path d="M15 16h5v-3l-2-2h-3" />
          <circle cx="7" cy="18" r="1.5" />
          <circle cx="17" cy="18" r="1.5" />
        </>
      )
    case 'recrutamento-rh':
      return (
        <>
          <circle cx="9" cy="8" r="3" />
          <path d="M3 19c0-3 2.5-5 6-5s6 2 6 5" />
          <circle cx="17" cy="9" r="2.2" />
          <path d="M17 14c2.2 0 4 1.3 4 4" />
        </>
      )
    case 'viagem-turismo':
      return (
        <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" />
      )
    case 'seguranca-limpeza-facilities':
      return (
        <>
          <path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6l7-3Z" />
          <path d="M9 12l2 2 4-4" />
        </>
      )
    case 'servicos-administrativos':
      return (
        <>
          <path d="M4 13a8 8 0 0 1 16 0" />
          <rect x="3" y="13" width="3.5" height="6" rx="1.5" />
          <rect x="17.5" y="13" width="3.5" height="6" rx="1.5" />
        </>
      )
    case 'escolas-educacao':
      return (
        <>
          <path d="M2 9l10-5 10 5-10 5-10-5Z" />
          <path d="M6 11.5V16c0 1.8 2.7 3 6 3s6-1.2 6-3v-4.5" />
        </>
      )
    case 'clinicas-hospitais':
    case 'clinicas-veterinarias':
      return (
        <>
          <path d="M6 4v5a4 4 0 0 0 8 0V4" />
          <path d="M10 13v3a4 4 0 0 0 8 0v-2" />
          <circle cx="18" cy="12" r="2" />
        </>
      )
    case 'assistencia-social':
    case 'associacoes-sindicatos-igrejas':
      return (
        <path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z" />
      )
    case 'cultura-eventos-esporte':
      return (
        <>
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M9 6v12M15 6v12" />
        </>
      )
    default:
      return (
        <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2-2 2.5-2.5Z" />
      )
  }
}

export function SectorIcon({ slug }: { slug: string }) {
  const tone = SLUG_TONE[slug] ?? 'teal'
  const { bg, fg } = TONE_STYLES[tone]
  return (
    <span
      className="le-sector-icon"
      style={{ backgroundColor: bg, color: fg }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {getGlyph(slug)}
      </svg>
    </span>
  )
}
