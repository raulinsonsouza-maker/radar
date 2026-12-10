import { useState } from 'react'
import { BRAZIL_STATES, type BrazilStateShape } from './brazilMapData'

/**
 * Mapa interativo geográfico do Brasil (27 UFs clicáveis).
 * Vetores IBGE embutidos — zero dependências externas e renderização instantânea.
 */

// Garante que o DF fique acima de GO na ordem de pintura do SVG
const ORDERED_STATES: BrazilStateShape[] = [
  ...BRAZIL_STATES.filter((s) => s.uf !== 'DF'),
  ...BRAZIL_STATES.filter((s) => s.uf === 'DF'),
]

export function BrazilMap({
  selectedUfs,
  onToggleUf,
}: {
  selectedUfs: string[]
  onToggleUf: (uf: string) => void
}) {
  const [hovered, setHovered] = useState<BrazilStateShape | null>(null)
  const allSelected = selectedUfs.length === 0

  return (
    <div className="le-map-wrap" onMouseLeave={() => setHovered(null)}>
      <svg
        viewBox="-8 -8 712 708"
        className="le-map-svg"
        role="group"
        aria-label="Mapa interativo dos estados do Brasil"
      >
        {ORDERED_STATES.map((st) => {
          const active = !allSelected && selectedUfs.includes(st.uf)
          return (
            <path
              key={st.uf}
              d={st.d}
              className={`le-map-state ${active ? 'is-active' : ''} ${allSelected ? 'is-all' : ''}`}
              onClick={() => onToggleUf(st.uf)}
              onMouseEnter={() => setHovered(st)}
              onFocus={() => setHovered(st)}
              onBlur={() => setHovered((cur) => (cur?.uf === st.uf ? null : cur))}
              role="button"
              tabIndex={0}
              aria-pressed={active}
              aria-label={`${st.nome} (${st.uf})`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onToggleUf(st.uf)
                }
              }}
            >
              <title>{`${st.nome} (${st.uf})`}</title>
            </path>
          )
        })}
      </svg>

      <div className={`le-map-hover ${hovered ? 'is-visible' : ''}`} aria-hidden="true">
        {hovered ? (
          <>
            <strong>{hovered.uf}</strong>
            <span>{hovered.nome}</span>
          </>
        ) : (
          <span>Passe ou clique em um estado</span>
        )}
      </div>
    </div>
  )
}
