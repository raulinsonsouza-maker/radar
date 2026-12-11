import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  clearSavedFilters,
  createCrmLead,
  CrmConflictError,
  defaultFilters,
  downloadProspectosCsv,
  fetchMeta,
  fetchProspectos,
  parseSmartQuery,
  fetchSocios,
  formatCnpj,
  formatPorte,
  loadSavedFilters,
  lookupCrmLeads,
  nomeUf,
  saveFilters,
  searchMunicipios,
  type Filters,
  type MetaResponse,
  type Prospecto,
  type Socio,
} from '../api'
import { useAuth } from '../auth/AuthContext'
import { BrazilMap } from '../components/BrazilMap'
import { MultiPick } from '../components/MultiPick'
import { SectorIcon } from '../components/SectorIcon'
import { SuggestPick } from '../components/SuggestPick'
import { REGIOES, SETORES } from '../components/marketEstimateShared'
import { ProspectResultCardB } from '../components/prospectCards'

const AVATAR_TONES = [
  '',
  'company-avatar--green',
  'company-avatar--blue',
  'company-avatar--violet',
  'company-avatar--red',
  'company-avatar--gray',
] as const

function avatarTone(cnpj: string) {
  let hash = 0
  for (let i = 0; i < cnpj.length; i++) hash = (hash + cnpj.charCodeAt(i) * (i + 1)) % 97
  return AVATAR_TONES[hash % AVATAR_TONES.length]
}

function companyInitial(item: Prospecto) {
  const name = (item.nome_fantasia || item.razao_social || '?').trim()
  return name.charAt(0).toUpperCase()
}

const SEARCH_HISTORY_KEY = 'radar.searchHistory'

type RadarSnapshot = {
  filtersJson: string
  items: Prospecto[]
  total: number
  totalIsCapped: boolean
  searched: boolean
  commandQuery: string
  expanded: string | null
  crmMap: Record<string, number>
  scrollY: number
}

let _radarSnapshot: RadarSnapshot | null = null

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 5) : []
  } catch {
    return []
  }
}

const APP_PORTES = [
  { codigo: '', sigla: 'Todos', desc: 'Qualquer porte' },
  { codigo: '01', sigla: 'Microempresa', desc: 'ME · até R$ 360 mil/ano' },
  { codigo: '03', sigla: 'Pequena', desc: 'EPP · até R$ 4,8 mi/ano' },
  { codigo: '05', sigla: 'Média / Grande', desc: 'Acima de R$ 4,8 mi/ano' },
] as const

function porteTag(item: Prospecto) {
  if (item.porte === '01') return 'Microempresa'
  if (item.porte === '03') return 'Pequena'
  if (item.porte === '05') return 'Média / Grande'
  return formatPorte(item.porte, item.porte_descricao).slice(0, 14)
}

export default function ProspectosBruno() {
  const { user } = useAuth()
  const canExport =
    user?.role === 'admin' || user?.email?.trim().toLowerCase() === 'raul@symbius.com.br'
  const [filters, setFilters] = useState<Filters>(() => loadSavedFilters())
  const restoredSnap =
    _radarSnapshot && _radarSnapshot.filtersJson === JSON.stringify(filters) ? _radarSnapshot : null
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [items, setItems] = useState<Prospecto[]>(() => restoredSnap?.items ?? [])
  const [total, setTotal] = useState<number>(() => restoredSnap?.total ?? 0)
  const [totalIsCapped, setTotalIsCapped] = useState<boolean>(() => restoredSnap?.totalIsCapped ?? false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searched, setSearched] = useState<boolean>(() => restoredSnap?.searched ?? false)
  const [setorQuery, setSetorQuery] = useState('')
  const [nichoQuery, setNichoQuery] = useState('')
  const [subnichoQuery, setSubnichoQuery] = useState('')
  const [commandQuery, setCommandQuery] = useState<string>(
    () => restoredSnap?.commandQuery ?? loadSavedFilters().q,
  )
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadSearchHistory())
  const [activeStep, setActiveStep] = useState<1 | 2 | 3 | null>(1)
  const [completedSteps, setCompletedSteps] = useState<{ 1: boolean; 2: boolean; 3: boolean }>(() => {
    const saved = loadSavedFilters()
    return {
      1: saved.setores.length > 0,
      2: saved.ufs.length > 0 || saved.municipios.length > 0,
      3: Boolean(saved.porte),
    }
  })
  const [advOpen, setAdvOpen] = useState(false)
  const [activeDrawerOpen, setActiveDrawerOpen] = useState(false)
  const [cityNames, setCityNames] = useState<Record<string, string>>({})
  const [expanded, setExpanded] = useState<string | null>(() => restoredSnap?.expanded ?? null)
  const [filtersOpen, setFiltersOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true,
  )
  const [sociosOpen, setSociosOpen] = useState<Record<string, boolean>>({})
  const [sociosCache, setSociosCache] = useState<Record<string, Socio[]>>({})
  const [sociosLoading, setSociosLoading] = useState<Record<string, boolean>>({})
  const [sociosError, setSociosError] = useState<Record<string, string>>({})
  const [exporting, setExporting] = useState(false)
  const [crmMap, setCrmMap] = useState<Record<string, number>>(() => restoredSnap?.crmMap ?? {})
  const [crmSaving, setCrmSaving] = useState<Record<string, boolean>>({})

  useEffect(() => {
    fetchMeta()
      .then((data) => setMeta(data))
      .catch((err) => {
        setError(err.message || 'Falha ao carregar metadados')
      })
    // Se voltou da aba CRM com snapshot válido, restaura scroll sem recarregar
    if (restoredSnap) {
      const y = restoredSnap.scrollY
      if (y > 0) {
        window.requestAnimationFrame(() => window.scrollTo(0, y))
      }
      return
    }
    // Se já veio com filtros preenchidos (ex.: de /comecar ou /estime-seu-mercado), já busca na entrada ("momento aha")
    const initial = loadSavedFilters()
    const hasInitial =
      initial.setores.length > 0 ||
      initial.ufs.length > 0 ||
      initial.municipios.length > 0 ||
      Boolean(initial.porte) ||
      Boolean(initial.q.trim())
    if (hasInitial) {
      setActiveStep(null)
      void runSearch(initial)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    _radarSnapshot = {
      filtersJson: JSON.stringify(filters),
      items,
      total,
      totalIsCapped,
      searched,
      commandQuery,
      expanded,
      crmMap,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
    }
  }, [filters, items, total, totalIsCapped, searched, commandQuery, expanded, crmMap])

  useEffect(() => {
    const onScroll = () => {
      if (_radarSnapshot) _radarSnapshot.scrollY = window.scrollY
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    saveFilters(filters)
  }, [filters])

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(total / filters.page_size)),
    [total, filters.page_size],
  )

  const nichosSelecionados = useMemo(
    () => (meta?.nichos || []).filter((n) => filters.nicho.includes(n.slug)),
    [meta, filters.nicho],
  )

  const subnichoOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; hint?: string }>()
    for (const n of nichosSelecionados) {
      for (const f of n.filhos || []) {
        map.set(f.slug, { value: f.slug, label: f.nome, hint: n.nome })
      }
    }
    return [...map.values()]
  }, [nichosSelecionados])

  const subnichosFiltrados = useMemo(() => {
    const q = subnichoQuery.trim().toLowerCase()
    if (!q) return subnichoOptions
    return subnichoOptions.filter(
      (f) =>
        f.label.toLowerCase().includes(q) ||
        f.value.toLowerCase().includes(q) ||
        (f.hint || '').toLowerCase().includes(q),
    )
  }, [subnichoOptions, subnichoQuery])

  const nichoSelectedOptions = useMemo(
    () =>
      filters.nicho.map((slug) => {
        const hit = (meta?.nichos || []).find((n) => n.slug === slug)
        return { value: slug, label: hit?.nome || slug }
      }),
    [filters.nicho, meta],
  )

  const subnichoSelectedOptions = useMemo(
    () =>
      filters.subnicho.map((slug) => {
        const hit = subnichoOptions.find((f) => f.value === slug)
        return { value: slug, label: hit?.label || slug, hint: hit?.hint }
      }),
    [filters.subnicho, subnichoOptions],
  )

  const filteredSetores = useMemo(() => {
    const q = setorQuery.trim().toLowerCase()
    if (!q) return SETORES
    return SETORES.filter(
      (s) =>
        s.nome.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q),
    )
  }, [setorQuery])

  const selectedSetoresObjs = useMemo(
    () => SETORES.filter((s) => filters.setores.includes(s.slug)),
    [filters.setores],
  )

  function toggleSetor(slug: string) {
    setFilters((prev) => ({
      ...prev,
      setores: prev.setores.includes(slug)
        ? prev.setores.filter((s) => s !== slug)
        : [...prev.setores, slug],
    }))
  }

  function advanceFromStep(step: 1 | 2) {
    setCompletedSteps((prev) => ({ ...prev, [step]: true }))
    setActiveStep(step === 1 ? 2 : 3)
  }

  function pickPorte(codigo: string) {
    update('porte', codigo)
    setCompletedSteps((prev) => ({ ...prev, 3: true }))
    setActiveStep(null)
  }

  const step1Summary = useMemo(() => {
    if (selectedSetoresObjs.length === 0) {
      return completedSteps[1] ? 'Todos os setores' : 'Escolha um ou mais setores'
    }
    if (selectedSetoresObjs.length === 1) return selectedSetoresObjs[0].nome
    if (selectedSetoresObjs.length === 2) {
      return `${selectedSetoresObjs[0].nome}, ${selectedSetoresObjs[1].nome}`
    }
    return `${selectedSetoresObjs[0].nome}, ${selectedSetoresObjs[1].nome} (+${selectedSetoresObjs.length - 2})`
  }, [selectedSetoresObjs, completedSteps])

  const step2Summary = useMemo(() => {
    const parts: string[] = []
    if (filters.ufs.length > 0) {
      parts.push(
        filters.ufs.length <= 3
          ? filters.ufs.join(', ')
          : `${filters.ufs.slice(0, 3).join(', ')} (+${filters.ufs.length - 3})`,
      )
    }
    if (filters.municipios.length > 0) {
      parts.push(
        filters.municipios.length === 1
          ? '1 cidade'
          : `${filters.municipios.length} cidades`,
      )
    }
    if (parts.length > 0) return parts.join(' • ')
    return completedSteps[2] ? 'Brasil todo' : 'Estados ou cidades'
  }, [filters.ufs, filters.municipios, completedSteps])

  const step3Summary = useMemo(() => {
    const found = APP_PORTES.find((p) => p.codigo === filters.porte)
    if (filters.porte && found) return `${found.sigla} · ${found.desc}`
    return completedSteps[3] ? 'Todos os portes' : 'Microempresa, Pequena, Média / Grande'
  }, [filters.porte, completedSteps])

  function toggleUf(uf: string) {
    setFilters((prev) => ({
      ...prev,
      ufs: prev.ufs.includes(uf) ? prev.ufs.filter((u) => u !== uf) : [...prev.ufs, uf],
    }))
  }

  function toggleRegiao(regUfs: readonly string[]) {
    setFilters((prev) => {
      const allSelected = regUfs.every((u) => prev.ufs.includes(u))
      if (allSelected) {
        return { ...prev, ufs: prev.ufs.filter((u) => !regUfs.includes(u)) }
      }
      const next = new Set(prev.ufs)
      for (const u of regUfs) next.add(u)
      return { ...prev, ufs: [...next] }
    })
  }

  const loadCityOptions = useMemo(() => {
    return async (query: string) => {
      const rows = await searchMunicipios(query, filters.ufs)
      if (rows.length) {
        setCityNames((prev) => {
          const next = { ...prev }
          for (const m of rows) next[m.codigo] = `${m.nome} (${m.uf})`
          return next
        })
      }
      return rows.map((m) => ({
        value: m.codigo,
        label: m.nome,
        hint: nomeUf(m.uf),
      }))
    }
  }, [filters.ufs])

  const advancedActiveCount = useMemo(() => {
    let n = 0
    if (filters.cnae) n += 1
    if (filters.nicho.length) n += 1
    if (filters.subnicho.length) n += 1
    if (filters.tem_telefone !== defaultFilters.tem_telefone) n += 1
    if (filters.tem_telefone_2) n += 1
    if (filters.tem_email) n += 1
    if (filters.tem_socio_admin) n += 1
    if (filters.matriz_apenas !== defaultFilters.matriz_apenas) n += 1
    if (filters.natureza_grupo !== defaultFilters.natureza_grupo) n += 1
    if (filters.opcao_simples) n += 1
    if (filters.data_inicio_de || filters.data_inicio_ate) n += 1
    if (filters.idade_min || filters.idade_max) n += 1
    if (filters.capital_min || filters.capital_max) n += 1
    return n
  }, [filters])

  const savedOnPageCount = useMemo(
    () => items.filter((item) => Boolean(crmLeadIdFor(item))).length,
    [items, crmMap],
  )

  async function runSearch(next: Filters = filters) {
    setLoading(true)
    setError(null)
    setSearched(true)
    setExpanded(null)
    try {
      const data = await fetchProspectos(next)
      setItems(data.items)
      setTotal(
        Math.max(
          data.total,
          (Math.max(1, filters.page) - 1) * filters.page_size + data.items.length,
        ),
      )
      setTotalIsCapped(!!data.total_is_capped)
      if (typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches) {
        setFiltersOpen(false)
      }
      const cnpjs = data.items.map((i) => i.cnpj).filter(Boolean)
      if (cnpjs.length) {
        try {
          const map = await lookupCrmLeads(cnpjs)
          setCrmMap(map)
        } catch {
          setCrmMap({})
        }
      } else {
        setCrmMap({})
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro na busca')
      setItems([])
      setTotal(0)
      setTotalIsCapped(false)
      setCrmMap({})
    } finally {
      setLoading(false)
    }
  }

  async function saveToCrm(item: Prospecto) {
    const key = item.cnpj
    if (!key || crmSaving[key] || crmMap[key]) return
    setCrmSaving((prev) => ({ ...prev, [key]: true }))
    try {
      const lead = await createCrmLead(key)
      setCrmMap((prev) => ({ ...prev, [key.replace(/\D/g, '').padStart(14, '0')]: lead.id, [key]: lead.id }))
    } catch (err) {
      if (err instanceof CrmConflictError) {
        setCrmMap((prev) => ({
          ...prev,
          [key.replace(/\D/g, '').padStart(14, '0')]: err.leadId,
          [key]: err.leadId,
        }))
      } else {
        setError(err instanceof Error ? err.message : 'Falha ao salvar no CRM')
      }
    } finally {
      setCrmSaving((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  function crmLeadIdFor(item: Prospecto): number | undefined {
    const digits = item.cnpj.replace(/\D/g, '').padStart(14, '0')
    return crmMap[digits] ?? crmMap[item.cnpj]
  }

  function update<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((prev) => ({ ...prev, [key]: value }))
  }

  async function explore(e?: FormEvent, overrideQuery?: string) {
    e?.preventDefault()
    setShowSuggestions(false)
    const raw = (overrideQuery !== undefined ? overrideQuery : commandQuery).trim()
    let next: Filters = { ...filters, q: raw, page: 1 }
    if (raw) {
      if (raw.length >= 2) {
        setRecentSearches((prev) => {
          const nextHist = [raw, ...prev.filter((x) => x.toLowerCase() !== raw.toLowerCase())].slice(0, 5)
          try {
            localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(nextHist))
          } catch {
            /* segue */
          }
          return nextHist
        })
      }
      try {
        const parsed = await parseSmartQuery(raw)
        if (parsed.understood) {
          // Nova busca limpa filtros anteriores para nao acumular
          next = {
            ...defaultFilters,
            setores: parsed.setores || [],
            nicho: parsed.nicho || [],
            ufs: parsed.ufs || [],
            municipios: (parsed.municipios || []).map((m) => m.codigo),
            porte: parsed.porte || '',
            idade_min: parsed.idade_min || '',
            idade_max: parsed.idade_max || '',
            capital_min: parsed.capital_min || '',
            capital_max: parsed.capital_max || '',
            matriz_apenas: parsed.matriz_filial === '2' ? false : defaultFilters.matriz_apenas,
            tem_telefone: Boolean(parsed.tem_telefone),
            tem_email: Boolean(parsed.tem_email),
            tem_socio_admin: Boolean(parsed.tem_socio_admin),
            q: parsed.q_restante ?? '',
            page: 1,
          }
          if (parsed.municipios?.length) {
            setCityNames((prev) => {
              const copy = { ...prev }
              for (const m of parsed.municipios!) copy[m.codigo] = `${m.nome} (${m.uf})`
              return copy
            })
          }
        }
      } catch {
        /* segue com busca literal se falhar */
      }
    }
    setFilters(next)
    void runSearch(next)
  }

  function goPage(page: number) {
    const next = { ...filters, page }
    setFilters(next)
    void runSearch(next)
  }

  function clearAll() {
    _radarSnapshot = null
    clearSavedFilters()
    setFilters(defaultFilters)
    setCommandQuery('')
    setNichoQuery('')
    setSubnichoQuery('')
    setItems([])
    setTotal(0)
    setTotalIsCapped(false)
    setSearched(false)
    setExpanded(null)
    setFiltersOpen(true)
    setCrmMap({})
  }

  function toggleNicho(slug: string) {
    const next = filters.nicho.includes(slug)
      ? filters.nicho.filter((s) => s !== slug)
      : [...filters.nicho, slug]
    // Remove subnichos órfãos quando um pai é removido
    const allowedParents = new Set(next)
    const allowedSubs = filters.subnicho.filter((sub) => {
      for (const n of meta?.nichos || []) {
        if (!allowedParents.has(n.slug)) continue
        if (n.filhos.some((f) => f.slug === sub)) return true
      }
      return false
    })
    setFilters((prev) => ({ ...prev, nicho: next, subnicho: allowedSubs, page: 1 }))
    setNichoQuery('')
  }

  function toggleSubnicho(slug: string) {
    const next = filters.subnicho.includes(slug)
      ? filters.subnicho.filter((s) => s !== slug)
      : [...filters.subnicho, slug]
    update('subnicho', next)
    setSubnichoQuery('')
  }

  async function toggleExpand(item: Prospecto) {
    if (expanded === item.cnpj) {
      setExpanded(null)
      setSociosOpen((prev) => ({ ...prev, [item.cnpj]: false }))
      return
    }
    setExpanded(item.cnpj)
    setSociosOpen((prev) => ({ ...prev, [item.cnpj]: true }))
    if (sociosCache[item.cnpj] || sociosLoading[item.cnpj]) return
    setSociosLoading((prev) => ({ ...prev, [item.cnpj]: true }))
    setSociosError((prev) => {
      const next = { ...prev }
      delete next[item.cnpj]
      return next
    })
    try {
      const rows = await fetchSocios(item.cnpj)
      setSociosCache((prev) => ({ ...prev, [item.cnpj]: rows }))
    } catch (err) {
      setSociosError((prev) => ({
        ...prev,
        [item.cnpj]: err instanceof Error ? err.message : 'Falha ao carregar sócios',
      }))
    } finally {
      setSociosLoading((prev) => ({ ...prev, [item.cnpj]: false }))
    }
  }

  async function toggleSocios(cnpj: string) {
    const opening = !sociosOpen[cnpj]
    setSociosOpen((prev) => ({ ...prev, [cnpj]: opening }))
    if (!opening) return
    if (sociosCache[cnpj] || sociosLoading[cnpj]) return
    setSociosLoading((prev) => ({ ...prev, [cnpj]: true }))
    setSociosError((prev) => {
      const next = { ...prev }
      delete next[cnpj]
      return next
    })
    try {
      const rows = await fetchSocios(cnpj)
      setSociosCache((prev) => ({ ...prev, [cnpj]: rows }))
    } catch (err) {
      setSociosError((prev) => ({
        ...prev,
        [cnpj]: err instanceof Error ? err.message : 'Falha ao carregar sócios',
      }))
    } finally {
      setSociosLoading((prev) => ({ ...prev, [cnpj]: false }))
    }
  }

  const naturezaLabel =
    filters.natureza_grupo === 'alta'
      ? 'Privadas (alta)'
      : filters.natureza_grupo === 'permitidas'
        ? 'Privadas + especiais'
        : filters.natureza_grupo === 'opcional'
          ? 'Só especiais'
          : filters.natureza_grupo
            ? 'Natureza filtrada'
            : 'Qualquer natureza'

  const activeChips: { key: string; label: string; clear: () => void }[] = []
  if (filters.q.trim()) {
    activeChips.push({
      key: 'q',
      label: `Busca: "${filters.q.trim()}"`,
      clear: () => {
        setCommandQuery('')
        update('q', '')
      },
    })
  }
  for (const s of selectedSetoresObjs) {
    activeChips.push({
      key: `setor-${s.slug}`,
      label: s.nome,
      clear: () => toggleSetor(s.slug),
    })
  }
  for (const uf of filters.ufs) {
    activeChips.push({
      key: `uf-${uf}`,
      label: nomeUf(uf),
      clear: () => update('ufs', filters.ufs.filter((x) => x !== uf)),
    })
  }
  for (const mun of filters.municipios) {
    activeChips.push({
      key: `mun-${mun}`,
      label: cityNames[mun] || `Cidade ${mun}`,
      clear: () => update('municipios', filters.municipios.filter((x) => x !== mun)),
    })
  }
  if (filters.porte) {
    activeChips.push({
      key: 'porte',
      label: porteTag({ porte: filters.porte } as Prospecto),
      clear: () => update('porte', ''),
    })
  }
  if (filters.cnae) {
    activeChips.push({
      key: 'cnae',
      label: `CNAE ${filters.cnae}`,
      clear: () => update('cnae', ''),
    })
  }
  for (const n of nichosSelecionados) {
    activeChips.push({
      key: `nicho-${n.slug}`,
      label: n.nome,
      clear: () => toggleNicho(n.slug),
    })
  }
  for (const sub of subnichoSelectedOptions) {
    activeChips.push({
      key: `subnicho-${sub.value}`,
      label: sub.label,
      clear: () => toggleSubnicho(sub.value),
    })
  }
  if (filters.tem_telefone) {
    activeChips.push({
      key: 'tel',
      label: 'Com telefone',
      clear: () => update('tem_telefone', false),
    })
  }
  if (filters.tem_telefone_2) {
    activeChips.push({
      key: 'tel2',
      label: 'Com telefone 2',
      clear: () => update('tem_telefone_2', false),
    })
  }
  if (filters.tem_email) {
    activeChips.push({
      key: 'email',
      label: 'Com e-mail',
      clear: () => update('tem_email', false),
    })
  }
  if (filters.tem_socio_admin) {
    activeChips.push({
      key: 'socio',
      label: 'Sócio-admin',
      clear: () => update('tem_socio_admin', false),
    })
  }
  if (filters.matriz_apenas !== defaultFilters.matriz_apenas) {
    activeChips.push({
      key: 'matriz',
      label: filters.matriz_apenas ? 'Somente matriz' : 'Matriz e filiais',
      clear: () => update('matriz_apenas', defaultFilters.matriz_apenas),
    })
  }
  if (filters.natureza_grupo !== defaultFilters.natureza_grupo) {
    activeChips.push({
      key: 'natureza',
      label: naturezaLabel,
      clear: () => update('natureza_grupo', defaultFilters.natureza_grupo),
    })
  }
  if (filters.opcao_simples) {
    activeChips.push({
      key: 'simples',
      label: filters.opcao_simples === 'S' ? 'Simples Nacional' : 'Fora do Simples',
      clear: () => update('opcao_simples', ''),
    })
  }
  if (filters.data_inicio_de || filters.data_inicio_ate) {
    activeChips.push({
      key: 'abertura',
      label: `Abertura ${filters.data_inicio_de || '…'} a ${filters.data_inicio_ate || '…'}`,
      clear: () => {
        update('data_inicio_de', '')
        update('data_inicio_ate', '')
      },
    })
  }
  if (filters.idade_min || filters.idade_max) {
    activeChips.push({
      key: 'idade',
      label:
        filters.idade_min && filters.idade_max
          ? `Idade ${filters.idade_min}–${filters.idade_max}a`
          : filters.idade_min
            ? `Idade ≥ ${filters.idade_min}a`
            : `Idade ≤ ${filters.idade_max}a`,
      clear: () => {
        update('idade_min', '')
        update('idade_max', '')
      },
    })
  }
  if (filters.capital_min || filters.capital_max) {
    activeChips.push({
      key: 'capital',
      label:
        filters.capital_min && filters.capital_max
          ? `Capital ${filters.capital_min}–${filters.capital_max}`
          : filters.capital_min
            ? `Capital ≥ ${filters.capital_min}`
            : `Capital ≤ ${filters.capital_max}`,
      clear: () => {
        update('capital_min', '')
        update('capital_max', '')
      },
    })
  }

  const pageButtons = useMemo(() => {
    if (totalPages <= 1) return [] as number[]
    const pages = new Set<number>([1, totalPages, filters.page])
    for (let p = filters.page - 1; p <= filters.page + 1; p++) {
      if (p >= 1 && p <= totalPages) pages.add(p)
    }
    return [...pages].sort((a, b) => a - b)
  }, [filters.page, totalPages])

  return (
    <div className="prospectos-bruno">
      <form className="market-command market-command--clean" aria-label="Comando de pesquisa" onSubmit={explore}>
        <div className="market-command__query">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            type="search"
            placeholder="Ex.: Construtoras em São Paulo, Clínicas em Sorocaba com WhatsApp..."
            aria-label="Segmento ou empresa"
            value={commandQuery}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => window.setTimeout(() => setShowSuggestions(false), 160)}
            onChange={(e) => setCommandQuery(e.target.value)}
          />
          {showSuggestions && !commandQuery.trim() && (
            <div className="smart-suggestions" role="listbox" aria-label="Sugestões e histórico de busca">
              {recentSearches.length > 0 && (
                <>
                  <div className="smart-suggestions__head smart-suggestions__head--row">
                    <span>Buscas recentes</span>
                    <button
                      type="button"
                      className="smart-suggestions__clear"
                      onMouseDown={(ev) => {
                        ev.preventDefault()
                        setRecentSearches([])
                        try {
                          localStorage.removeItem(SEARCH_HISTORY_KEY)
                        } catch {
                          /* segue */
                        }
                      }}
                    >
                      Limpar
                    </button>
                  </div>
                  {recentSearches.map((item) => (
                    <button
                      key={`rec-${item}`}
                      type="button"
                      className="smart-suggestions__item"
                      onMouseDown={(ev) => {
                        ev.preventDefault()
                        setCommandQuery(item)
                        void explore(undefined, item)
                      }}
                    >
                      {item}
                    </button>
                  ))}
                  <div className="smart-suggestions__sep" />
                </>
              )}
              <div className="smart-suggestions__head">Experimente buscar por:</div>
              {[
                'Construtoras na cidade de São Paulo',
                'Clínicas em Sorocaba com WhatsApp',
                'Restaurantes no Sul com mais de 3 anos',
                'Software e TI em SP e MG com e-mail',
              ].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="smart-suggestions__item"
                  onMouseDown={(ev) => {
                    ev.preventDefault()
                    setCommandQuery(ex)
                    void explore(undefined, ex)
                  }}
                >
                  {ex}
                </button>
              ))}
            </div>
          )}
        </div>
        {activeChips.length > 0 && (
          <div className="vf-active-wrap">
            <button
              type="button"
              className={`vf-active-trigger ${activeDrawerOpen ? 'is-open' : ''}`}
              aria-expanded={activeDrawerOpen}
              onClick={() => setActiveDrawerOpen((v) => !v)}
              title="Ver ou editar filtros ativos"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 5h18l-7 8v5l-4 2v-7L3 5z" />
              </svg>
              <span>
                {activeChips.length === 1
                  ? '1 filtro'
                  : `${activeChips.length} filtros`}
              </span>
            </button>
            {activeDrawerOpen && (
              <div className="vf-active-popover" role="dialog" aria-label="Filtros ativos">
                <div className="vf-active-popover__head">
                  <strong>Filtros ativos</strong>
                  <button
                    type="button"
                    className="vf-active-popover__clear"
                    onClick={() => {
                      clearAll()
                      setActiveDrawerOpen(false)
                    }}
                  >
                    Limpar tudo
                  </button>
                </div>
                <div className="vf-active-popover__list">
                  {activeChips.map((chip) => (
                    <button key={chip.key} type="button" onClick={chip.clear}>
                      <span>{chip.label}</span>
                      <i>×</i>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <button className="app-button app-button--amber" type="submit" disabled={loading}>
          {loading ? 'Buscando…' : 'Buscar'}
          <span>↗</span>
        </button>
      </form>

      {error && <div className="bruno-banner-error">{error}</div>}

      <div className="workspace-grid">
        <aside
          className={`filter-panel ${filtersOpen ? 'is-open' : 'is-collapsed'}`}
          aria-label="Filtros da busca"
        >
          <div className="filter-panel__head">
            <div>
              <small>PASSO A PASSO</small>
              <h2>Defina seu público</h2>
            </div>
            <div className="filter-panel__head-right">
              <button
                type="button"
                className="filter-panel__collapse"
                aria-expanded={filtersOpen}
                aria-controls="filter-panel-body"
                onClick={() => setFiltersOpen((v) => !v)}
              >
                {filtersOpen ? 'Ocultar' : 'Filtros'}
              </button>
            </div>
          </div>

          <div className="filter-panel__body" id="filter-panel-body">
          <div className="filter-panel__scroll">
          {/* PASSO 1: SETORES */}
          <section
            className={`vf-step ${activeStep === 1 ? 'is-open' : ''} ${completedSteps[1] && activeStep !== 1 ? 'is-done' : ''}`}
          >
            <button
              type="button"
              className="vf-step__head"
              aria-expanded={activeStep === 1}
              onClick={() => setActiveStep((cur) => (cur === 1 ? null : 1))}
            >
              <span className="vf-step__badge">
                {completedSteps[1] && activeStep !== 1 ? '✓' : '1'}
              </span>
              <span className="vf-step__meta">
                <strong>Setores</strong>
                {activeStep !== 1 && <small>{step1Summary}</small>}
              </span>
              <i className="vf-step__chev">{activeStep === 1 ? '−' : '+'}</i>
            </button>

            {activeStep === 1 && (
              <div className="vf-step__body">
                <div className="vf-sector-search">
                  <input
                    type="search"
                    className="app-field"
                    placeholder="Buscar setor (ex.: clínicas, agro, software…)"
                    value={setorQuery}
                    onChange={(e) => setSetorQuery(e.target.value)}
                    aria-label="Filtrar setores"
                  />
                </div>
                <div className="vf-sector-list" role="listbox" aria-multiselectable="true" aria-label="Setores">
                  <button
                    type="button"
                    role="option"
                    aria-selected={filters.setores.length === 0}
                    className={`vf-sector-item ${filters.setores.length === 0 ? 'is-selected' : ''}`}
                    onClick={() => update('setores', [])}
                  >
                    <span className="vf-sector-item__icon">
                      <SectorIcon slug="todos" />
                    </span>
                    <span className="vf-sector-item__label">Todos os setores</span>
                    <span className="vf-sector-item__check">
                      {filters.setores.length === 0 ? '✓' : ''}
                    </span>
                  </button>
                  {filteredSetores.map((s) => {
                    const active = filters.setores.includes(s.slug)
                    return (
                      <button
                        key={s.slug}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`vf-sector-item ${active ? 'is-selected' : ''}`}
                        onClick={() => toggleSetor(s.slug)}
                      >
                        <span className="vf-sector-item__icon">
                          <SectorIcon slug={s.slug} />
                        </span>
                        <span className="vf-sector-item__label">{s.nome}</span>
                        <span className="vf-sector-item__check">{active ? '✓' : ''}</span>
                      </button>
                    )
                  })}
                  {filteredSetores.length === 0 && (
                    <p className="vf-empty-hint">Nenhum setor encontrado para "{setorQuery}".</p>
                  )}
                </div>
                <div className="vf-step__foot">
                  <span className="vf-step__hint">
                    {filters.setores.length === 0
                      ? 'Selecione 1 ou mais setores'
                      : `${filters.setores.length} selecionado(s)`}
                  </span>
                  <button
                    type="button"
                    className="vf-step__next"
                    onClick={() => advanceFromStep(1)}
                  >
                    Avançar →
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* PASSO 2: ONDE ELES ESTÃO? */}
          <section
            className={`vf-step ${activeStep === 2 ? 'is-open' : ''} ${completedSteps[2] && activeStep !== 2 ? 'is-done' : ''}`}
          >
            <button
              type="button"
              className="vf-step__head"
              aria-expanded={activeStep === 2}
              onClick={() => setActiveStep((cur) => (cur === 2 ? null : 2))}
            >
              <span className="vf-step__badge">
                {completedSteps[2] && activeStep !== 2 ? '✓' : '2'}
              </span>
              <span className="vf-step__meta">
                <strong>Onde eles estão?</strong>
                {activeStep !== 2 && <small>{step2Summary}</small>}
              </span>
              <i className="vf-step__chev">{activeStep === 2 ? '−' : '+'}</i>
            </button>

            {activeStep === 2 && (
              <div className="vf-step__body">
                <div className="vf-region-chips" role="group" aria-label="Regiões do Brasil">
                  {REGIOES.map((reg) => {
                    const isBrasil = reg.ufs.length === 0
                    const isActive = isBrasil
                      ? filters.ufs.length === 0
                      : reg.ufs.every((u) => filters.ufs.includes(u))
                    return (
                      <button
                        key={reg.id}
                        type="button"
                        className={`vf-region-chip ${isActive ? 'is-active' : ''}`}
                        onClick={() => (isBrasil ? update('ufs', []) : toggleRegiao(reg.ufs))}
                      >
                        {reg.nome}
                      </button>
                    )
                  })}
                </div>

                <div className="vf-map-box">
                  <BrazilMap selectedUfs={filters.ufs} onToggleUf={toggleUf} />
                  <div className="vf-map-foot">
                    <span>
                      {filters.ufs.length === 0
                        ? 'Brasil inteiro'
                        : filters.ufs.length === 1
                          ? nomeUf(filters.ufs[0])
                          : `${filters.ufs.length} estados: ${filters.ufs.slice(0, 4).join(', ')}${filters.ufs.length > 4 ? '…' : ''}`}
                    </span>
                    {filters.ufs.length > 0 && (
                      <button
                        type="button"
                        className="vf-map-clear"
                        onClick={() => update('ufs', [])}
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                </div>

                <MultiPick
                  label="Cidade / Município"
                  placeholder={
                    filters.ufs.length
                      ? 'Digite ao menos 2 letras…'
                      : 'Digite o nome da cidade…'
                  }
                  selected={filters.municipios}
                  options={[]}
                  loadOptions={loadCityOptions}
                  onChange={(municipios) => update('municipios', municipios)}
                />

                <div className="vf-step__foot">
                  <span className="vf-step__hint">
                    {(() => {
                      const parts: string[] = []
                      if (filters.ufs.length === 1) parts.push('1 estado')
                      else if (filters.ufs.length > 1) parts.push(`${filters.ufs.length} estados`)
                      if (filters.municipios.length === 1) parts.push('1 cidade')
                      else if (filters.municipios.length > 1)
                        parts.push(`${filters.municipios.length} cidades`)
                      return parts.length ? parts.join(' · ') : 'Brasil todo'
                    })()}
                  </span>
                  <button
                    type="button"
                    className="vf-step__next"
                    onClick={() => advanceFromStep(2)}
                  >
                    Avançar →
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* PASSO 3: PORTE DA EMPRESA */}
          <section
            className={`vf-step ${activeStep === 3 ? 'is-open' : ''} ${completedSteps[3] && activeStep !== 3 ? 'is-done' : ''}`}
          >
            <button
              type="button"
              className="vf-step__head"
              aria-expanded={activeStep === 3}
              onClick={() => setActiveStep((cur) => (cur === 3 ? null : 3))}
            >
              <span className="vf-step__badge">
                {completedSteps[3] && activeStep !== 3 ? '✓' : '3'}
              </span>
              <span className="vf-step__meta">
                <strong>Porte da empresa</strong>
                {activeStep !== 3 && <small>{step3Summary}</small>}
              </span>
              <i className="vf-step__chev">{activeStep === 3 ? '−' : '+'}</i>
            </button>

            {activeStep === 3 && (
              <div className="vf-step__body">
                <div className="vf-porte-grid" role="radiogroup" aria-label="Porte da empresa">
                  {APP_PORTES.map((p) => {
                    const active = filters.porte === p.codigo
                    return (
                      <button
                        key={p.codigo || 'todos'}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`vf-porte-btn ${active ? 'is-active' : ''}`}
                        onClick={() => pickPorte(p.codigo)}
                      >
                        <strong>{p.sigla}</strong>
                        <small>{p.desc}</small>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </section>

          <section className={`vf-advanced ${advOpen ? 'is-open' : ''}`}>
            <button
              type="button"
              className="vf-advanced__toggle"
              aria-expanded={advOpen}
              onClick={() => setAdvOpen((v) => !v)}
            >
              <span className="vf-advanced__title">
                Filtros avançados
                {advancedActiveCount > 0 && (
                  <em className="vf-advanced__badge">{advancedActiveCount}</em>
                )}
              </span>
              <i className="vf-advanced__chev">{advOpen ? '−' : '+'}</i>
            </button>

            {advOpen && (
              <div className="vf-advanced__body">
                <div className="vf-adv-group">
                  <div className="vf-adv-group__head">1. Atividade exata</div>
                  <SuggestPick
                    id="bruno-cnae"
                    label="CNAE específico"
                    placeholder="Código ou descrição"
                    value={filters.cnae}
                    displayValue={filters.cnae}
                    minQuery={1}
                    options={(meta?.cnaes || []).slice(0, 400).map((c) => ({
                      value: c.codigo,
                      label: c.codigo,
                      hint: c.descricao,
                    }))}
                    onQueryChange={(text) => update('cnae', text)}
                    onPick={(opt) => update('cnae', opt?.value || '')}
                  />
                  <SuggestPick
                    id="bruno-nicho"
                    label="Nicho detalhado"
                    placeholder="Ex.: Tecnologia, saúde..."
                    multi
                    values={filters.nicho}
                    selectedOptions={nichoSelectedOptions}
                    displayValue={nichoQuery}
                    options={(meta?.nichos || []).map((n) => ({
                      value: n.slug,
                      label: n.nome,
                    }))}
                    onQueryChange={setNichoQuery}
                    onToggle={(opt) => toggleNicho(opt.value)}
                    onRemove={(slug) => toggleNicho(slug)}
                  />
                  <SuggestPick
                    id="bruno-subnicho"
                    label="Subnicho"
                    placeholder={
                      filters.nicho.length ? 'Todos ou refine…' : 'Primeiro escolha o nicho'
                    }
                    multi
                    values={filters.subnicho}
                    selectedOptions={subnichoSelectedOptions}
                    displayValue={subnichoQuery}
                    disabled={!filters.nicho.length}
                    options={subnichosFiltrados}
                    onQueryChange={setSubnichoQuery}
                    onToggle={(opt) => toggleSubnicho(opt.value)}
                    onRemove={(slug) => toggleSubnicho(slug)}
                  />
                </div>

                <div className="vf-adv-group">
                  <div className="vf-adv-group__head">2. Contato e estrutura</div>
                  <div className="check-list">
                    <label>
                      <span>
                        <input
                          type="checkbox"
                          checked={filters.tem_telefone}
                          onChange={(e) => update('tem_telefone', e.target.checked)}
                        />
                        <i />
                        Com telefone
                      </span>
                    </label>
                    <label>
                      <span>
                        <input
                          type="checkbox"
                          checked={filters.tem_email}
                          onChange={(e) => update('tem_email', e.target.checked)}
                        />
                        <i />
                        Com e-mail
                      </span>
                    </label>
                    <label>
                      <span>
                        <input
                          type="checkbox"
                          checked={filters.tem_socio_admin}
                          onChange={(e) => update('tem_socio_admin', e.target.checked)}
                        />
                        <i />
                        Sócio-administrador
                      </span>
                    </label>
                    <label>
                      <span>
                        <input
                          type="checkbox"
                          checked={filters.matriz_apenas}
                          onChange={(e) => update('matriz_apenas', e.target.checked)}
                        />
                        <i />
                        Somente matriz
                      </span>
                    </label>
                  </div>

                  <label className="field-label" htmlFor="bruno-natureza">
                    Natureza jurídica
                  </label>
                  <div className="select-wrap">
                    <select
                      id="bruno-natureza"
                      value={filters.natureza_grupo || 'none'}
                      onChange={(e) => {
                        const v = e.target.value
                        update('natureza_grupo', v === 'none' ? '' : v)
                        update('natureza', '')
                      }}
                    >
                      <option value="alta">Empresas privadas (alta)</option>
                      <option value="permitidas">Privadas + especiais</option>
                      <option value="opcional">Só especiais</option>
                      <option value="none">Qualquer natureza</option>
                    </select>
                  </div>

                  <label className="field-label" htmlFor="bruno-simples">
                    Simples Nacional
                  </label>
                  <div className="select-wrap">
                    <select
                      id="bruno-simples"
                      value={filters.opcao_simples}
                      onChange={(e) => update('opcao_simples', e.target.value)}
                    >
                      <option value="">Qualquer regime</option>
                      <option value="S">Optante pelo Simples</option>
                      <option value="N">Não optante</option>
                    </select>
                  </div>
                </div>

                <div className="vf-adv-group">
                  <div className="vf-adv-group__head">3. Momento e financeiro</div>
                  <div className="field-pair">
                    <label>
                      <span>Idade mín. (anos)</span>
                      <input
                        className="app-field"
                        type="number"
                        min={0}
                        max={200}
                        placeholder="Ex.: 2"
                        value={filters.idade_min}
                        onChange={(e) => update('idade_min', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Idade máx. (anos)</span>
                      <input
                        className="app-field"
                        type="number"
                        min={0}
                        max={200}
                        placeholder="Ex.: 10"
                        value={filters.idade_max}
                        onChange={(e) => update('idade_max', e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="field-pair">
                    <label>
                      <span>Capital mínimo</span>
                      <input
                        className="app-field"
                        type="text"
                        inputMode="decimal"
                        placeholder="Ex.: 50.000"
                        value={filters.capital_min}
                        onChange={(e) => update('capital_min', e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Capital máximo</span>
                      <input
                        className="app-field"
                        type="text"
                        inputMode="decimal"
                        placeholder="Ex.: 500.000"
                        value={filters.capital_max}
                        onChange={(e) => update('capital_max', e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}
          </section>
          </div>

          <div className="filter-panel__actions">
            <button
              className="app-button app-button--amber filter-panel__search"
              type="button"
              disabled={loading}
              onClick={() => explore()}
            >
              {loading ? 'Buscando…' : 'Buscar'}
              <span>↗</span>
            </button>
          </div>
          </div>
        </aside>

        <section className="results-area" aria-label="Resultados da busca">
          <div className="prospect-summary">
            <div className="prospect-summary__stat">
              <span className="prospect-summary__label">
                <i className="pulse-dot" />
                Empresas encontradas
              </span>
              <strong>
                {loading
                  ? '…'
                  : searched
                    ? total.toLocaleString('pt-BR')
                    : '—'}
              </strong>
              <small>
                {searched && totalIsCapped
                  ? 'Estimativa na base ativa'
                  : 'Ativas nos critérios atuais'}
              </small>
            </div>

            <div className="prospect-summary__divider" aria-hidden="true" />

            <div className="prospect-summary__crm">
              <div>
                <span className="prospect-summary__label">No seu CRM</span>
                <strong>
                  {searched && items.length
                    ? `${savedOnPageCount} de ${items.length}`
                    : '—'}
                </strong>
                <small>
                  {searched && items.length
                    ? 'desta página já salvas no funil'
                    : 'salve empresas para acompanhar no funil'}
                </small>
              </div>
              <a className="prospect-summary__link" href="/app/crm">
                Abrir CRM →
              </a>
            </div>
          </div>

          <div className="results-card">
            <div className="results-card__head">
              <div>
                <div className="results-title">
                  <h2>Empresas encontradas</h2>
                  {loading && <span>Buscando…</span>}
                </div>
                <p>
                  {searched
                    ? `Página ${filters.page} de ${totalPages.toLocaleString('pt-BR')}`
                    : 'Defina os filtros e explore o mercado.'}
                </p>
              </div>
              {canExport && searched && items.length > 0 && (
                <button
                  type="button"
                  className="app-button app-button--ghost results-export"
                  disabled={exporting || loading}
                  onClick={() => {
                    setExporting(true)
                    setError(null)
                    void downloadProspectosCsv(filters)
                      .catch((err) =>
                        setError(err instanceof Error ? err.message : 'Falha ao exportar'),
                      )
                      .finally(() => setExporting(false))
                  }}
                >
                  {exporting ? 'Gerando CSV…' : 'Exportar CSV'}
                </button>
              )}
            </div>

            {!searched && !loading && (
              <div className="results-empty">
                <span>⌁</span>
                <h3>Pronto para explorar</h3>
                <p>Use a barra de comando ou os filtros e clique em Buscar.</p>
              </div>
            )}

            {loading && (
              <div className="results-empty">
                <span>⌁</span>
                <h3>Consultando a base…</h3>
                <p>Isso pode levar alguns segundos.</p>
              </div>
            )}

            {searched && !loading && items.length === 0 && (
              <div className="results-empty">
                <span>⌁</span>
                <h3>Nenhuma empresa encontrada</h3>
                <p>Remova alguns filtros ou explore um segmento diferente.</p>
                <button className="app-button app-button--ghost" type="button" onClick={clearAll}>
                  Limpar filtros
                </button>
              </div>
            )}

            {searched && !loading && items.length > 0 && (
              <>
                <div className="company-table-wrap">
                  <table className="company-table">
                    <thead>
                      <tr>
                        <th>EMPRESA</th>
                        <th>SEGMENTO</th>
                        <th>LOCALIZAÇÃO</th>
                        <th>PORTE</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => {
                        const name = item.nome_fantasia || item.razao_social || '—'
                        const isOpen = expanded === item.cnpj
                        const leadId = crmLeadIdFor(item)
                        const saving = !!crmSaving[item.cnpj]
                        return (
                          <Fragment key={item.cnpj}>
                            <tr
                              className={`company-row${isOpen ? ' is-expanded' : ''}`}
                              data-name={name}
                              onClick={() => void toggleExpand(item)}
                              style={{ cursor: 'pointer' }}
                            >
                              <td>
                                <div className="company-cell">
                                  <span className={`company-avatar ${avatarTone(item.cnpj)}`.trim()}>
                                    {companyInitial(item)}
                                  </span>
                                  <div>
                                    <b>{name}</b>
                                    <small>
                                      {formatCnpj(item.cnpj)}
                                      {item.tipo_estabelecimento
                                        ? ` · ${item.tipo_estabelecimento}`
                                        : ''}
                                    </small>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div className="segment-cell">
                                  <b>{item.cnae_descricao || '—'}</b>
                                  <small>{item.cnae_fiscal_principal || ''}</small>
                                </div>
                              </td>
                              <td>
                                <div className="location-cell">
                                  <b>{item.municipio_nome || '—'}</b>
                                  <small>
                                    {item.uf || '—'} · Brasil
                                  </small>
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`size-tag ${
                                    item.porte === '01'
                                      ? 'size-tag--micro'
                                      : item.porte === '03'
                                        ? 'size-tag--pequena'
                                        : item.porte === '05'
                                          ? 'size-tag--grande'
                                          : ''
                                  }`}
                                >
                                  {porteTag(item)}
                                </span>
                              </td>
                              <td>
                                <div className="row-actions">
                                  {leadId ? (
                                    <a
                                      className="crm-row-btn is-saved"
                                      href={`/app/crm?lead=${leadId}`}
                                      onClick={(e) => e.stopPropagation()}
                                      title="Abrir lead no CRM"
                                    >
                                      Ver no CRM
                                    </a>
                                  ) : (
                                    <button
                                      type="button"
                                      className="crm-row-btn"
                                      disabled={saving}
                                      title="Adicionar empresa no CRM"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void saveToCrm(item)
                                      }}
                                    >
                                      {saving ? 'Adicionando…' : 'Adicionar no CRM'}
                                    </button>
                                  )}
                                  <button
                                    className={`row-more row-more--chevron ${isOpen ? 'is-open' : ''}`}
                                    type="button"
                                    title={isOpen ? 'Fechar detalhes' : 'Ver detalhes'}
                                    aria-label={isOpen ? 'Fechar detalhes' : 'Ver detalhes'}
                                    aria-expanded={isOpen}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void toggleExpand(item)
                                    }}
                                  >
                                    <svg viewBox="0 0 16 16" aria-hidden="true">
                                      <path d="m4 6 4 4 4-4" />
                                    </svg>
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bruno-row-detail">
                                <td colSpan={5}>
                                  <div
                                    className="bruno-lead-card"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <ProspectResultCardB
                                      item={item}
                                      sociosOpen={!!sociosOpen[item.cnpj]}
                                      sociosLoading={!!sociosLoading[item.cnpj]}
                                      sociosError={sociosError[item.cnpj]}
                                      socios={sociosCache[item.cnpj]}
                                      onToggleSocios={() => toggleSocios(item.cnpj)}
                                      crmLeadId={leadId}
                                      crmSaving={saving}
                                      onSaveCrm={() => void saveToCrm(item)}
                                    />
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="results-footer">
                  <span>
                    Mostrando <b>{items.length}</b> de{' '}
                    <b>{total.toLocaleString('pt-BR')}</b> empresas
                    {totalIsCapped ? ' (estimativa)' : ''}
                  </span>
                  {totalPages > 1 && (
                    <div className="pagination">
                      <button
                        type="button"
                        disabled={filters.page <= 1 || loading}
                        onClick={() => goPage(filters.page - 1)}
                      >
                        ←
                      </button>
                      {pageButtons.map((p, idx) => {
                        const prev = pageButtons[idx - 1]
                        const gap = prev != null && p - prev > 1
                        return (
                          <span key={p} style={{ display: 'contents' }}>
                            {gap && <span>…</span>}
                            <button
                              type="button"
                              className={p === filters.page ? 'is-current' : undefined}
                              onClick={() => goPage(p)}
                            >
                              {p}
                            </button>
                          </span>
                        )
                      })}
                      <button
                        type="button"
                        disabled={filters.page >= totalPages || loading}
                        onClick={() => goPage(filters.page + 1)}
                      >
                        →
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
