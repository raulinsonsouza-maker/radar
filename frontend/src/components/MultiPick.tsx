import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

export function MultiPick({
  label,
  placeholder,
  selected,
  options,
  onChange,
  disabled,
  loadOptions,
  resolveLabel,
}: {
  label: string
  placeholder: string
  selected: string[]
  options: { value: string; label: string; hint?: string }[]
  onChange: (next: string[]) => void
  disabled?: boolean
  loadOptions?: (query: string) => Promise<{ value: string; label: string; hint?: string }[]>
  resolveLabel?: (value: string) => string
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [loadingOpts, setLoadingOpts] = useState(false)
  const [asyncOptions, setAsyncOptions] = useState<
    { value: string; label: string; hint?: string }[]
  >([])
  const [labelMap, setLabelMap] = useState<Record<string, string>>({})
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const menuId = useRef(`multi-pick-menu-${Math.random().toString(36).slice(2, 9)}`)

  useEffect(() => {
    if (!loadOptions) return
    const term = query.trim()
    if (term.length < 2) {
      setAsyncOptions([])
      setLoadingOpts(false)
      return
    }
    let cancelled = false
    setLoadingOpts(true)
    const timer = window.setTimeout(() => {
      void loadOptions(term)
        .then((rows) => {
          if (cancelled) return
          setAsyncOptions(rows)
          setLabelMap((prev) => {
            const next = { ...prev }
            for (const row of rows) next[row.value] = row.label
            return next
          })
        })
        .catch(() => {
          if (!cancelled) setAsyncOptions([])
        })
        .finally(() => {
          if (!cancelled) setLoadingOpts(false)
        })
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, loadOptions])

  const filtered = useMemo(() => {
    if (loadOptions) {
      return asyncOptions.filter((o) => !selected.includes(o.value))
    }
    const q = query.trim().toLowerCase()
    const base = options.filter((o) => !selected.includes(o.value))
    if (!q) return base.slice(0, 60)
    return base
      .filter(
        (o) =>
          o.label.toLowerCase().includes(q) ||
          o.value.toLowerCase().includes(q) ||
          (o.hint || '').toLowerCase().includes(q),
      )
      .slice(0, 60)
  }, [options, query, selected, loadOptions, asyncOptions])

  const selectedLabels = useMemo(() => {
    const map = new Map(options.map((o) => [o.value, o.label]))
    return selected.map((v) => ({
      value: v,
      label: map.get(v) || labelMap[v] || resolveLabel?.(v) || v,
    }))
  }, [options, selected, labelMap, resolveLabel])

  const showMenu =
    !disabled &&
    open &&
    (loadOptions ? query.trim().length >= 2 : true)

  useLayoutEffect(() => {
    if (!showMenu || !boxRef.current) return

    const update = () => {
      const r = boxRef.current!.getBoundingClientRect()
      const railReserve = window.matchMedia('(max-width: 900px)').matches ? 72 : 12
      const spaceBelow = window.innerHeight - r.bottom - railReserve
      const spaceAbove = r.top - 12
      const preferBelow = spaceBelow >= 160 || spaceBelow >= spaceAbove
      const maxH = Math.min(300, Math.max(140, preferBelow ? spaceBelow : spaceAbove))
      const width = Math.min(Math.max(200, r.width), window.innerWidth - 16)
      const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - width - 8))
      setMenuStyle({
        position: 'fixed',
        left,
        width,
        maxHeight: maxH,
        zIndex: 1200,
        ...(preferBelow
          ? { top: r.bottom + 6, bottom: 'auto' }
          : { bottom: window.innerHeight - r.top + 6, top: 'auto' }),
      })
    }

    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [showMenu, filtered.length, query, selected.length])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: PointerEvent) => {
      const menu = document.getElementById(menuId.current)
      if (rootRef.current?.contains(e.target as Node)) return
      if (menu?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onDoc)
    return () => document.removeEventListener('pointerdown', onDoc)
  }, [open])

  function pick(option: { value: string; label: string }) {
    onChange([...selected, option.value])
    setLabelMap((prev) => ({ ...prev, [option.value]: option.label }))
    setQuery('')
    setAsyncOptions([])
    setOpen(false)
  }

  return (
    <div className={`multi-pick ${disabled ? 'disabled' : ''}`} ref={rootRef}>
      <span className="multi-pick-label">{label}</span>
      <div className="multi-pick-box" ref={boxRef}>
        {selectedLabels.length > 0 && (
          <div className="multi-pick-chips">
            {selectedLabels.map((item) => (
              <button
                key={item.value}
                type="button"
                className="multi-chip"
                onClick={() => onChange(selected.filter((v) => v !== item.value))}
                disabled={disabled}
              >
                {item.label}
                <span aria-hidden>×</span>
              </button>
            ))}
          </div>
        )}
        <input
          placeholder={placeholder}
          value={query}
          disabled={disabled}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (filtered[0]) pick(filtered[0])
            }
            if (e.key === 'Escape') setOpen(false)
            if (e.key === 'Backspace' && !query && selected.length) {
              onChange(selected.slice(0, -1))
            }
          }}
        />
      </div>
      {showMenu &&
        createPortal(
          <div
            id={menuId.current}
            className="multi-pick-menu"
            style={menuStyle}
            role="listbox"
          >
            {loadingOpts && <div className="multi-pick-empty">Buscando…</div>}
            {!loadingOpts && filtered.length === 0 && (
              <div className="multi-pick-empty">
                {loadOptions && query.trim().length < 2
                  ? 'Digite ao menos 2 letras…'
                  : 'Nenhum resultado'}
              </div>
            )}
            {!loadingOpts &&
              filtered.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className="multi-pick-option"
                  role="option"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o)}
                >
                  <strong>{o.label}</strong>
                  {o.hint ? <span>{o.hint}</span> : null}
                </button>
              ))}
          </div>,
          document.body,
        )}
    </div>
  )
}
