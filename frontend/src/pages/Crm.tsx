import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  createCrmActivity,
  createCrmLeadManual,
  deleteCrmActivity,
  deleteCrmLead,
  downloadCrmCsv,
  fetchCrmActivities,
  fetchCrmBoard,
  fetchCrmLead,
  fetchCrmLossReasons,
  fetchSocios,
  formatCep,
  formatCnpj,
  formatDate,
  formatMoney,
  formatPhone,
  googlePersonResearchUrl,
  googleResearchUrl,
  patchCrmLead,
  whatsappUrl,
  type CrmActivity,
  type CrmBoard,
  type CrmLead,
  type CrmLeadLight,
  type CrmLossReason,
  type CrmStage,
  type Socio,
} from '../api'
import { CrmFunnelSettings, CrmLostReasonPrompt } from '../components/CrmFunnelSettings'

type ViewMode = 'kanban' | 'lista'

const STAGE_PALETTE = [
  '#94a3b8',
  '#38bdf8',
  '#f59e0b',
  '#3b82f6',
  '#a78bfa',
  '#22c55e',
  '#ef4444',
  '#14b8a6',
]

function leadTitle(lead: { razao_social?: string | null; nome_fantasia?: string | null }) {
  return lead.nome_fantasia || lead.razao_social || 'Sem nome'
}

function leadInitials(lead: { razao_social?: string | null; nome_fantasia?: string | null }) {
  const name = leadTitle(lead).trim()
  const parts = name.split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase()
}

function stageColor(stage: CrmStage, index: number) {
  if (stage.cor) return stage.cor
  if (stage.is_won) return '#22c55e'
  if (stage.is_lost) return '#ef4444'
  return STAGE_PALETTE[index % STAGE_PALETTE.length]
}

function relativeTime(iso?: string | null) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const diffMs = Date.now() - d.getTime()
  const mins = Math.floor(diffMs / 60000)
  if (mins < 1) return 'agora'
  if (mins < 60) return `há ${mins} min`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.floor(hours / 24)
  if (days === 1) return 'há 1 dia'
  if (days < 30) return `há ${days} dias`
  const months = Math.floor(days / 30)
  if (months === 1) return 'há 1 mês'
  return `há ${months} meses`
}

function fmtUpdated(iso?: string | null) {
  if (!iso) return '—'
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function moneyDigitsToMask(digits: string): string {
  const only = digits.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  if (!only) return ''
  const padded = only.padStart(3, '0')
  const cents = padded.slice(-2)
  const intRaw = padded.slice(0, -2)
  const intFmt = intRaw.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `R$ ${intFmt},${cents}`
}

function formatMoneyMask(value?: number | null): string {
  if (value == null || !Number.isFinite(Number(value))) return ''
  const cents = Math.round(Number(value) * 100)
  if (cents < 0) return ''
  return moneyDigitsToMask(String(cents))
}

function maskMoneyInput(raw: string): string {
  return moneyDigitsToMask(raw.replace(/\D/g, ''))
}

function parseMoneyInput(raw: string): number | null {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  const n = Number(digits) / 100
  return Number.isFinite(n) ? n : null
}

export default function Crm() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const leadParam = searchParams.get('lead')
  const [board, setBoard] = useState<CrmBoard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<ViewMode>('kanban')
  const [q, setQ] = useState('')
  const [listPage, setListPage] = useState(1)
  const [drawerLead, setDrawerLead] = useState<CrmLead | null>(null)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [notasDraft, setNotasDraft] = useState('')
  const [savingNotas, setSavingNotas] = useState(false)
  const [notasStatus, setNotasStatus] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle')
  const [valorDraft, setValorDraft] = useState('')
  const [socios, setSocios] = useState<Socio[] | null>(null)
  const [sociosLoading, setSociosLoading] = useState(false)
  const [draggingId, setDraggingId] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [funnelOpen, setFunnelOpen] = useState(false)
  const [lossReasons, setLossReasons] = useState<CrmLossReason[]>([])
  const [lostPrompt, setLostPrompt] = useState<{
    stageId: number
    beforeId: number | null
    leadId: number
  } | null>(null)
  const [novoMenuOpen, setNovoMenuOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [manualSaving, setManualSaving] = useState(false)
  const [manualForm, setManualForm] = useState({
    razao_social: '',
    telefone: '',
    email: '',
    uf: '',
    municipio_nome: '',
    cnpj: '',
    valor_negociado: '',
  })
  const boardRef = useRef<HTMLDivElement>(null)
  const novoMenuRef = useRef<HTMLDivElement>(null)

  const loadBoard = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchCrmBoard()
      setBoard(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar CRM')
      setBoard(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBoard()
  }, [loadBoard])

  const drawerLeadIdRef = useRef<number | null>(null)
  const notasBaselineRef = useRef('')
  const notasDraftRef = useRef('')
  const drawerLeadRef = useRef<CrmLead | null>(null)
  const flushInFlightRef = useRef<Promise<boolean> | null>(null)

  useEffect(() => {
    notasDraftRef.current = notasDraft
  }, [notasDraft])

  useEffect(() => {
    drawerLeadRef.current = drawerLead
  }, [drawerLead])

  const openLead = useCallback(async (id: number) => {
    setSearchParams((prev) => {
      if (prev.get('lead') === String(id)) return prev
      const next = new URLSearchParams(prev)
      next.set('lead', String(id))
      return next
    }, { replace: true })
    if (drawerLeadIdRef.current === id) return
    drawerLeadIdRef.current = id
    setDrawerLoading(true)
    setSocios(null)
    setError(null)
    setNotasStatus('idle')
    try {
      const lead = await fetchCrmLead(id)
      if (drawerLeadIdRef.current !== id) return
      const notes = lead.notas || ''
      setDrawerLead(lead)
      setNotasDraft(notes)
      setValorDraft(formatMoneyMask(lead.valor_negociado))
      notasBaselineRef.current = notes
      notasDraftRef.current = notes
    } catch (err) {
      if (drawerLeadIdRef.current !== id) return
      setError(err instanceof Error ? err.message : 'Lead não encontrado')
      setDrawerLead(null)
      drawerLeadIdRef.current = null
    } finally {
      if (drawerLeadIdRef.current === id) setDrawerLoading(false)
    }
  }, [setSearchParams])

  const flushNotas = useCallback(async (): Promise<boolean> => {
    const lead = drawerLeadRef.current
    if (!lead) return true
    const draft = notasDraftRef.current
    if (draft === notasBaselineRef.current) return true
    if (flushInFlightRef.current) return flushInFlightRef.current

    const run = (async () => {
      setSavingNotas(true)
      setNotasStatus('saving')
      try {
        const updated = await patchCrmLead(lead.id, { notas: draft })
        if (drawerLeadIdRef.current !== lead.id) return true
        setDrawerLead(updated)
        const saved = updated.notas || ''
        notasBaselineRef.current = saved
        notasDraftRef.current = saved
        setNotasDraft(saved)
        setNotasStatus('saved')
        return true
      } catch (err) {
        setNotasStatus('error')
        setError(err instanceof Error ? err.message : 'Falha ao salvar notas')
        return false
      } finally {
        setSavingNotas(false)
        flushInFlightRef.current = null
      }
    })()
    flushInFlightRef.current = run
    return run
  }, [])

  useEffect(() => {
    if (!leadParam) {
      drawerLeadIdRef.current = null
      setDrawerLead(null)
      setDrawerLoading(false)
      setNotasDraft('')
      setValorDraft('')
      notasBaselineRef.current = ''
      setNotasStatus('idle')
      setSocios(null)
      return
    }
    const id = Number(leadParam)
    if (!Number.isFinite(id)) return
    void openLead(id)
  }, [leadParam, openLead])

  useEffect(() => {
    if (!novoMenuOpen) return
    const onDoc = (e: MouseEvent) => {
      if (!novoMenuRef.current?.contains(e.target as Node)) setNovoMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNovoMenuOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [novoMenuOpen])

  useEffect(() => {
    const el = boardRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const cards = (e.target as HTMLElement | null)?.closest?.('.crm-column__cards')
      if (cards instanceof HTMLElement) {
        const canY =
          cards.scrollHeight > cards.clientHeight + 1 &&
          ((e.deltaY < 0 && cards.scrollTop > 0) ||
            (e.deltaY > 0 && cards.scrollTop + cards.clientHeight < cards.scrollHeight - 1))
        if (canY) return
      }
      if (el.scrollWidth <= el.clientWidth + 1) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [view, loading, board?.stages.length])

  useEffect(() => {
    if (!drawerLead?.cnpj) {
      setSocios([])
      setSociosLoading(false)
      return
    }
    let cancelled = false
    setSociosLoading(true)
    fetchSocios(drawerLead.cnpj)
      .then((rows) => {
        if (!cancelled) setSocios(rows)
      })
      .catch(() => {
        if (!cancelled) setSocios([])
      })
      .finally(() => {
        if (!cancelled) setSociosLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [drawerLead?.id, drawerLead?.cnpj])

  // Autosave de notas (debounce)
  useEffect(() => {
    if (!drawerLead) return
    if (notasDraft === notasBaselineRef.current) {
      setNotasStatus((s) => (s === 'dirty' ? 'saved' : s))
      return
    }
    setNotasStatus('dirty')
    const t = window.setTimeout(() => {
      void flushNotas()
    }, 900)
    return () => window.clearTimeout(t)
  }, [notasDraft, drawerLead?.id, flushNotas])

  // Aviso ao sair da página com notas não salvas
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (notasDraftRef.current !== notasBaselineRef.current) {
        e.preventDefault()
        e.returnValue = ''
        void flushNotas()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [flushNotas])

  async function closeDrawer() {
    const ok = await flushNotas()
    if (!ok) {
      const force = window.confirm(
        'Não foi possível salvar as notas agora. Fechar mesmo assim e perder o texto não salvo?',
      )
      if (!force) return
    }
    drawerLeadIdRef.current = null
    setDrawerLead(null)
    setDrawerLoading(false)
    setNotasDraft('')
    setValorDraft('')
    notasBaselineRef.current = ''
    setNotasStatus('idle')
    setSocios(null)
    setSearchParams((prev) => {
      if (!prev.has('lead')) return prev
      const next = new URLSearchParams(prev)
      next.delete('lead')
      return next
    }, { replace: true })
  }

  async function saveValor() {
    if (!drawerLead) return
    const raw = valorDraft.trim()
    try {
      let updated: CrmLead
      if (!raw) {
        updated = await patchCrmLead(drawerLead.id, { clear_valor_negociado: true })
      } else {
        const parsed = parseMoneyInput(raw)
        if (parsed == null || parsed < 0) {
          setError('Valor negociado inválido')
          return
        }
        updated = await patchCrmLead(drawerLead.id, { valor_negociado: parsed })
      }
      setDrawerLead(updated)
      setValorDraft(formatMoneyMask(updated.valor_negociado))
      void loadBoard()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar valor')
    }
  }

  async function saveManualFields(fields: {
    razao_social?: string | null
    nome_fantasia?: string | null
    telefone?: string | null
    email?: string | null
    uf?: string | null
    municipio_nome?: string | null
    cnpj?: string | null
    clear_cnpj?: boolean
  }) {
    if (!drawerLead) return
    try {
      const updated = await patchCrmLead(drawerLead.id, fields)
      setDrawerLead(updated)
      void loadBoard()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar lead')
      throw err
    }
  }

  async function submitManualLead(e: FormEvent) {
    e.preventDefault()
    const razao = manualForm.razao_social.trim()
    if (!razao) {
      setError('Informe a razão social / nome do lead')
      return
    }
    setManualSaving(true)
    setError(null)
    try {
      const valor = parseMoneyInput(manualForm.valor_negociado)
      const lead = await createCrmLeadManual({
        origem: 'manual',
        razao_social: razao,
        telefone: manualForm.telefone.trim() || null,
        email: manualForm.email.trim() || null,
        uf: manualForm.uf.trim().toUpperCase() || null,
        municipio_nome: manualForm.municipio_nome.trim() || null,
        cnpj: manualForm.cnpj.replace(/\D/g, '') || null,
        valor_negociado: valor,
      })
      setManualOpen(false)
      setManualForm({
        razao_social: '',
        telefone: '',
        email: '',
        uf: '',
        municipio_nome: '',
        cnpj: '',
        valor_negociado: '',
      })
      await loadBoard()
      void openLead(lead.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar lead')
    } finally {
      setManualSaving(false)
    }
  }

  useEffect(() => {
    if (!drawerLead && !drawerLoading) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void closeDrawer()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawerLead, drawerLoading])

  const stages = board?.stages || []
  const leads = board?.leads || []

  const filteredLeads = useMemo(() => {
    const term = q.trim().toLowerCase()
    if (!term) return leads
    return leads.filter((l) => {
      const hay = [l.razao_social, l.nome_fantasia, l.cnpj, l.uf, l.municipio_nome, l.telefone]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(term)
    })
  }, [leads, q])

  const PAGE_SIZE = 100
  const listTotalPages = Math.max(1, Math.ceil(filteredLeads.length / PAGE_SIZE))
  const listSlice = filteredLeads.slice((listPage - 1) * PAGE_SIZE, listPage * PAGE_SIZE)
  const stageIndex = useMemo(() => {
    const map = new Map<number, number>()
    stages.forEach((s, i) => map.set(s.id, i))
    return map
  }, [stages])

  useEffect(() => {
    setListPage(1)
  }, [q])

  function leadsByStage(stageId: number) {
    return filteredLeads
      .filter((l) => l.stage_id === stageId)
      .sort((a, b) => a.posicao - b.posicao || a.id - b.id)
  }

  useEffect(() => {
    void fetchCrmLossReasons()
      .then(setLossReasons)
      .catch(() => setLossReasons([]))
  }, [board?.stages.length])

  async function applyLeadMove(
    leadId: number,
    stageId: number,
    beforeId: number | null,
    motivoPerda?: string | null,
  ) {
    const payload: Parameters<typeof patchCrmLead>[1] = {
      stage_id: stageId,
      before_id: beforeId ?? undefined,
    }
    if (motivoPerda) payload.motivo_perda = motivoPerda
    const updated = await patchCrmLead(leadId, payload)
    setBoard((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        leads: prev.leads.map((l) =>
          l.id === leadId
            ? {
                ...l,
                stage_id: updated.stage_id,
                posicao: updated.posicao,
                motivo_perda: updated.motivo_perda,
                atualizado_em: updated.atualizado_em,
              }
            : l,
        ),
        counts: (() => {
          const counts: Record<string, number> = {}
          for (const l of prev.leads) {
            const sid = l.id === leadId ? updated.stage_id : l.stage_id
            counts[String(sid)] = (counts[String(sid)] || 0) + 1
          }
          return counts
        })(),
      }
    })
    if (drawerLead?.id === leadId) setDrawerLead(updated)
  }

  async function onDropLead(stageId: number, beforeId: number | null, e: DragEvent) {
    e.preventDefault()
    const id = Number(e.dataTransfer.getData('text/lead-id') || draggingId)
    setDraggingId(null)
    if (!Number.isFinite(id)) return
    const lead = leads.find((l) => l.id === id)
    if (!lead) return
    if (lead.stage_id === stageId && beforeId == null) return
    const target = stages.find((s) => s.id === stageId)
    if (target?.is_lost && lossReasons.length > 0) {
      setLostPrompt({ stageId, beforeId, leadId: id })
      return
    }
    try {
      await applyLeadMove(id, stageId, beforeId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao mover lead')
    }
  }

  async function saveNotas() {
    await flushNotas()
  }

  async function doDeleteLead() {
    if (!drawerLead) return
    if (!window.confirm('Remover este lead do CRM? Esta ação não pode ser desfeita.')) return
    try {
      await deleteCrmLead(drawerLead.id)
      setBoard((prev) => {
        if (!prev) return prev
        const leadsNext = prev.leads.filter((l) => l.id !== drawerLead.id)
        const counts: Record<string, number> = {}
        for (const l of leadsNext) {
          counts[String(l.stage_id)] = (counts[String(l.stage_id)] || 0) + 1
        }
        return { ...prev, leads: leadsNext, counts, total: leadsNext.length }
      })
      // limpa sem tentar re-salvar notas de lead já removido
      notasBaselineRef.current = notasDraftRef.current
      setNotasStatus('idle')
      await closeDrawer()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao remover')
    }
  }

  async function exportCsv() {
    setExporting(true)
    try {
      await downloadCrmCsv({
        q: q || undefined,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao exportar')
    } finally {
      setExporting(false)
    }
  }

  const empty = !loading && !!board && board.total === 0
  const totalFunnelValue = useMemo(
    () => (board?.leads || []).reduce((sum, l) => sum + (Number(l.valor_negociado) || 0), 0),
    [board],
  )

  return (
    <div className="crm-page">
      <div className="crm-topbar">
        <div className="crm-view-toggle" role="group" aria-label="Visualização">
          <button
            type="button"
            className={view === 'kanban' ? 'is-active' : undefined}
            onClick={() => setView('kanban')}
          >
            Funil
          </button>
          <button
            type="button"
            className={view === 'lista' ? 'is-active' : undefined}
            onClick={() => setView('lista')}
          >
            Lista
          </button>
        </div>

        <div className="crm-search-wrap">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <path d="M16.2 16.2 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            className="crm-search"
            placeholder="Buscar por empresa, CNPJ, UF ou telefone…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <div className="crm-topbar__actions">
          {totalFunnelValue > 0 && (
            <span className="crm-funnel-total" title="Valor total das oportunidades no funil">
              Total: <strong>{formatMoney(totalFunnelValue)}</strong>
            </span>
          )}
          <button
            type="button"
            className="crm-icon-btn"
            disabled={exporting || !board?.total}
            title="Exportar CSV"
            onClick={() => void exportCsv()}
          >
            {exporting ? '…' : 'CSV'}
          </button>
          <button
            type="button"
            className="crm-icon-btn crm-config-btn"
            title="Configurar funil"
            aria-label="Configurar funil"
            onClick={() => setFunnelOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                fill="currentColor"
                d="M4 6h16v2H4V6zm3 5h10v2H7v-2zm3 5h4v2h-4v-2z"
              />
            </svg>
          </button>
          <div className="crm-novo-wrap" ref={novoMenuRef}>
            <button
              type="button"
              className="crm-primary-btn"
              aria-haspopup="menu"
              aria-expanded={novoMenuOpen}
              onClick={() => setNovoMenuOpen((o) => !o)}
            >
              + Novo lead
            </button>
            {novoMenuOpen && (
              <div className="crm-novo-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNovoMenuOpen(false)
                    setManualOpen(true)
                  }}
                >
                  Preencher manualmente
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setNovoMenuOpen(false)
                    navigate('/app')
                  }}
                >
                  Buscar no Radar
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="banner" role="alert" style={{ margin: '0.75rem 0' }}>
          {error}
          <button type="button" className="app-button app-button--ghost" onClick={() => setError(null)}>
            Fechar
          </button>
        </div>
      )}

      {loading && <p className="crm-status">Carregando funil…</p>}

      {!loading && board && view === 'kanban' && (
        <div className="crm-board" ref={boardRef}>
          {stages.map((stage, idx) => {
            const columnLeads = leadsByStage(stage.id)
            const count = columnLeads.length
            const color = stageColor(stage, idx)
            const columnTotal = columnLeads.reduce(
              (sum, l) => sum + (Number(l.valor_negociado) || 0),
              0,
            )
            return (
              <section
                key={stage.id}
                className="crm-column"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => void onDropLead(stage.id, null, e)}
              >
                <header className="crm-column__head">
                  <div className="crm-column__head-row">
                    <span className="crm-column__dot" style={{ background: color }} />
                    <span className="crm-column__title">{stage.nome}</span>
                    <span className="crm-column__count">{count}</span>
                  </div>
                  <div
                    className={`crm-column__total${columnTotal > 0 ? '' : ' is-empty'}`}
                    title={columnTotal > 0 ? 'Soma dos valores negociados' : undefined}
                  >
                    {columnTotal > 0 ? formatMoney(columnTotal) : '\u00a0'}
                  </div>
                </header>
                <div className="crm-column__cards">
                  {columnLeads.map((lead) => (
                    <CrmCard
                      key={lead.id}
                      lead={lead}
                      dragging={draggingId === lead.id}
                      onDragStart={(e) => {
                        setDraggingId(lead.id)
                        e.dataTransfer.setData('text/lead-id', String(lead.id))
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragEnd={() => setDraggingId(null)}
                      onOpen={() => void openLead(lead.id)}
                      onDropBefore={(e) => void onDropLead(stage.id, lead.id, e)}
                    />
                  ))}
                  {count === 0 && (
                    <div className="crm-column__empty">
                      {empty && idx === 0 ? (
                        <button type="button" className="crm-linkish" onClick={() => setManualOpen(true)}>
                          + Adicionar lead
                        </button>
                      ) : (
                        <span>Sem leads</span>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {!loading && board && view === 'lista' && (
        <div className="crm-list-wrap">
          <table className="crm-list">
            <thead>
              <tr>
                <th>Empresa</th>
                <th>UF</th>
                <th>Telefone</th>
                <th>Valor</th>
                <th>Estágio</th>
                <th>Atualizado</th>
              </tr>
            </thead>
            <tbody>
              {listSlice.map((lead) => {
                const stage = stages.find((s) => s.id === lead.stage_id)
                const idx = stage ? stageIndex.get(stage.id) ?? 0 : 0
                return (
                  <tr key={lead.id} onClick={() => void openLead(lead.id)}>
                    <td>
                      <div className="crm-list-company">
                        <span className="crm-avatar">{leadInitials(lead)}</span>
                        <div>
                          <b>{leadTitle(lead)}</b>
                          <small>{formatCnpj(lead.cnpj)}</small>
                        </div>
                      </div>
                    </td>
                    <td>{lead.uf || '—'}</td>
                    <td>{formatPhone(lead.telefone) || '—'}</td>
                    <td>{lead.valor_negociado != null ? formatMoney(lead.valor_negociado) : '—'}</td>
                    <td>
                      {stage ? (
                        <span className="crm-stage-pill">
                          <i style={{ background: stageColor(stage, idx) }} />
                          {stage.nome}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <span className="crm-rel">{relativeTime(lead.atualizado_em) || fmtUpdated(lead.atualizado_em)}</span>
                    </td>
                  </tr>
                )
              })}
              {listSlice.length === 0 && (
                <tr>
                  <td colSpan={5} className="crm-list-empty">
                    {empty ? (
                      <>
                        Nenhum lead ainda.{' '}
                        <Link to="/app">Buscar empresas</Link>
                      </>
                    ) : (
                      'Nenhum lead com esses filtros.'
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {listTotalPages > 1 && (
            <div className="pagination crm-list-pager">
              <button
                type="button"
                disabled={listPage <= 1}
                onClick={() => setListPage((p) => p - 1)}
              >
                ←
              </button>
              <span>
                {listPage} / {listTotalPages}
              </span>
              <button
                type="button"
                disabled={listPage >= listTotalPages}
                onClick={() => setListPage((p) => p + 1)}
              >
                →
              </button>
            </div>
          )}
        </div>
      )}

      {(drawerLead || drawerLoading) && (
        <div
          className="crm-drawer-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) void closeDrawer()
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) void closeDrawer()
          }}
        >
          <aside
            className="crm-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Detalhe do lead"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {drawerLoading && !drawerLead ? (
              <p className="crm-status">Carregando…</p>
            ) : drawerLead ? (
              <CrmDrawerBody
                lead={drawerLead}
                stages={stages}
                notas={notasDraft}
                onNotasChange={setNotasDraft}
                onNotasBlur={() => void flushNotas()}
                savingNotas={savingNotas}
                notasStatus={notasStatus}
                onSaveNotas={() => void saveNotas()}
                valorDraft={valorDraft}
                onValorChange={(v) => setValorDraft(maskMoneyInput(v))}
                onSaveValor={() => void saveValor()}
                onLeadUpdated={(updated) => {
                  setDrawerLead(updated)
                  setBoard((prev) =>
                    prev
                      ? {
                          ...prev,
                          leads: prev.leads.map((l) => (l.id === updated.id ? { ...l, ...updated } : l)),
                        }
                      : prev,
                  )
                }}
                onSaveManual={saveManualFields}
                onDelete={() => void doDeleteLead()}
                onClose={() => void closeDrawer()}
                onMoveStage={(stageId) => {
                  void (async () => {
                    const ok = await flushNotas()
                    if (!ok) return
                    const target = stages.find((s) => s.id === stageId)
                    if (target?.is_lost && lossReasons.length > 0) {
                      setLostPrompt({ stageId, beforeId: null, leadId: drawerLead.id })
                      return
                    }
                    try {
                      await applyLeadMove(drawerLead.id, stageId, null)
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Falha ao mover lead')
                    }
                  })()
                }}
                socios={socios}
                sociosLoading={sociosLoading}
              />
            ) : null}
          </aside>
        </div>
      )}

      <CrmFunnelSettings
        open={funnelOpen}
        stages={stages}
        onClose={() => setFunnelOpen(false)}
        onSaved={async () => {
          await loadBoard()
          const reasons = await fetchCrmLossReasons().catch(() => [] as CrmLossReason[])
          setLossReasons(reasons)
        }}
      />

      <CrmLostReasonPrompt
        open={!!lostPrompt}
        reasons={lossReasons}
        onCancel={() => setLostPrompt(null)}
        onConfirm={(motivo) => {
          const pending = lostPrompt
          setLostPrompt(null)
          if (!pending) return
          void applyLeadMove(pending.leadId, pending.stageId, pending.beforeId, motivo).catch((err) => {
            setError(err instanceof Error ? err.message : 'Falha ao mover lead')
          })
        }}
      />

      {manualOpen && (
        <div className="crm-modal-backdrop" onClick={() => !manualSaving && setManualOpen(false)}>
          <form
            className="crm-modal crm-modal--lead"
            role="dialog"
            aria-modal="true"
            aria-label="Novo lead manual"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void submitManualLead(e)}
          >
            <h3>Novo lead</h3>
            <p className="crm-modal__hint">Preencha os dados que você já tiver. CNPJ é opcional.</p>
            <label className="crm-field">
              <span>Nome / razão social *</span>
              <input
                required
                autoFocus
                value={manualForm.razao_social}
                onChange={(e) => setManualForm((f) => ({ ...f, razao_social: e.target.value }))}
                maxLength={200}
              />
            </label>
            <div className="crm-field-row">
              <label className="crm-field">
                <span>Telefone</span>
                <input
                  value={manualForm.telefone}
                  onChange={(e) => setManualForm((f) => ({ ...f, telefone: e.target.value }))}
                  maxLength={32}
                />
              </label>
              <label className="crm-field">
                <span>E-mail</span>
                <input
                  type="email"
                  value={manualForm.email}
                  onChange={(e) => setManualForm((f) => ({ ...f, email: e.target.value }))}
                  maxLength={120}
                />
              </label>
            </div>
            <div className="crm-field-row">
              <label className="crm-field">
                <span>UF</span>
                <input
                  value={manualForm.uf}
                  onChange={(e) => setManualForm((f) => ({ ...f, uf: e.target.value.toUpperCase() }))}
                  maxLength={2}
                />
              </label>
              <label className="crm-field">
                <span>Município</span>
                <input
                  value={manualForm.municipio_nome}
                  onChange={(e) => setManualForm((f) => ({ ...f, municipio_nome: e.target.value }))}
                  maxLength={80}
                />
              </label>
            </div>
            <div className="crm-field-row">
              <label className="crm-field">
                <span>CNPJ</span>
                <input
                  value={manualForm.cnpj}
                  onChange={(e) => setManualForm((f) => ({ ...f, cnpj: e.target.value }))}
                  maxLength={18}
                />
              </label>
              <label className="crm-field">
                <span>Valor negociado</span>
                <input
                  inputMode="numeric"
                  placeholder="R$ 0,00"
                  value={manualForm.valor_negociado}
                  onChange={(e) =>
                    setManualForm((f) => ({ ...f, valor_negociado: maskMoneyInput(e.target.value) }))
                  }
                />
              </label>
            </div>
            <div className="crm-modal__actions">
              <button
                type="button"
                className="app-button app-button--ghost"
                disabled={manualSaving}
                onClick={() => setManualOpen(false)}
              >
                Cancelar
              </button>
              <button type="submit" className="app-button app-button--amber" disabled={manualSaving}>
                {manualSaving ? 'Salvando…' : 'Criar lead'}
              </button>
            </div>
          </form>
        </div>
      )}

    </div>
  )
}

function CrmCard({
  lead,
  dragging,
  onDragStart,
  onDragEnd,
  onOpen,
  onDropBefore,
}: {
  lead: CrmLeadLight
  dragging: boolean
  onDragStart: (e: DragEvent) => void
  onDragEnd: () => void
  onOpen: () => void
  onDropBefore: (e: DragEvent) => void
}) {
  const rel = relativeTime(lead.atualizado_em)
  const stale = !!rel && /dias|mês|meses/.test(rel)

  return (
    <article
      className={`crm-card${dragging ? ' is-dragging' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.stopPropagation()
        onDropBefore(e)
      }}
      onClick={onOpen}
    >
      <div className="crm-card__top">
        <span className="crm-avatar">{leadInitials(lead)}</span>
        <div className="crm-card__identity">
          <strong title={leadTitle(lead)}>{leadTitle(lead)}</strong>
          <span className="crm-card__phone">{formatPhone(lead.telefone) || 'Sem telefone'}</span>
        </div>
      </div>
      {lead.valor_negociado != null && Number(lead.valor_negociado) > 0 && (
        <div className="crm-card__valor">{formatMoney(lead.valor_negociado)}</div>
      )}
      <div className="crm-card__foot">
        <span className="crm-card__tag">{lead.uf || 'BR'}</span>
        {lead.municipio_nome && <span className="crm-card__city">{lead.municipio_nome}</span>}
        {lead.origem === 'manual' && <span className="crm-card__origem">Manual</span>}
        {rel && <span className={`crm-rel${stale ? ' is-stale' : ''}`}>{rel}</span>}
      </div>
      {(() => {
        const ret = formatNextReturn(lead.proximo_contato_em)
        const last = relativeTime(lead.ultimo_contato_em)
        if (!ret && !last) return null
        return (
          <div className="crm-card__activity">
            {ret && (
              <span className={`crm-return-badge${ret.urgent ? ' is-urgent' : ''}`}>
                {ret.label}
              </span>
            )}
            {last && <span className="crm-last-contact">Contato {last}</span>}
          </div>
        )
      })()}
    </article>
  )
}

const ACTIVITY_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'ligacao', label: 'Ligação' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'email', label: 'E-mail' },
  { id: 'reuniao', label: 'Reunião' },
  { id: 'outro', label: 'Outro' },
]

const ACTIVITY_LABELS: Record<string, string> = {
  ligacao: 'Ligação',
  whatsapp: 'WhatsApp',
  email: 'E-mail',
  reuniao: 'Reunião',
  outro: 'Atividade',
  created: 'Criado',
  stage_change: 'Etapa',
}

function formatActivityDate(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${dd}/${mm} · ${hh}:${min}`
}

function formatNextReturn(iso?: string | null): { label: string; urgent: boolean } | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diffDays = Math.round((targetStart - todayStart) / 86400000)
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  if (diffDays < 0) return { label: `Atrasado ${dd}/${mm}`, urgent: true }
  if (diffDays === 0) return { label: 'Retorno hoje', urgent: true }
  if (diffDays === 1) return { label: 'Retorno amanhã', urgent: false }
  return { label: `Retorno ${dd}/${mm}`, urgent: false }
}

function CrmDrawerBody({
  lead,
  stages,
  notas,
  onNotasChange,
  onNotasBlur,
  savingNotas,
  notasStatus,
  onSaveNotas,
  valorDraft,
  onValorChange,
  onSaveValor,
  onLeadUpdated,
  onSaveManual,
  onDelete,
  onClose,
  onMoveStage,
  socios,
  sociosLoading,
}: {
  lead: CrmLead
  stages: CrmStage[]
  notas: string
  onNotasChange: (v: string) => void
  onNotasBlur: () => void
  savingNotas: boolean
  notasStatus: 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
  onSaveNotas: () => void
  valorDraft: string
  onValorChange: (v: string) => void
  onSaveValor: () => void
  onLeadUpdated: (updated: CrmLead) => void
  onSaveManual: (fields: {
    razao_social?: string | null
    nome_fantasia?: string | null
    telefone?: string | null
    email?: string | null
    uf?: string | null
    municipio_nome?: string | null
    cnpj?: string | null
    clear_cnpj?: boolean
  }) => Promise<void>
  onDelete: () => void
  onClose: () => void
  onMoveStage: (stageId: number) => void
  socios: Socio[] | null
  sociosLoading: boolean
}) {
  const isManual = lead.origem === 'manual'
  const [manualDraft, setManualDraft] = useState({
    razao_social: lead.razao_social || '',
    nome_fantasia: lead.nome_fantasia || '',
    telefone: lead.telefone || '',
    email: lead.email || '',
    uf: lead.uf || '',
    municipio_nome: lead.municipio_nome || '',
    cnpj: lead.cnpj || '',
  })
  const [savingManual, setSavingManual] = useState(false)

  useEffect(() => {
    setManualDraft({
      razao_social: lead.razao_social || '',
      nome_fantasia: lead.nome_fantasia || '',
      telefone: lead.telefone || '',
      email: lead.email || '',
      uf: lead.uf || '',
      municipio_nome: lead.municipio_nome || '',
      cnpj: lead.cnpj || '',
    })
  }, [
    lead.id,
    lead.razao_social,
    lead.nome_fantasia,
    lead.telefone,
    lead.email,
    lead.uf,
    lead.municipio_nome,
    lead.cnpj,
  ])

  const wa = whatsappUrl(isManual ? manualDraft.telefone : lead.telefone) || whatsappUrl(lead.telefone_2)
  const research = googleResearchUrl({
    cnpj: (isManual ? manualDraft.cnpj : lead.cnpj) || '',
    razao_social: isManual ? manualDraft.razao_social : lead.razao_social,
    nome_fantasia: isManual ? manualDraft.nome_fantasia : lead.nome_fantasia,
  })
  const decisorHref = lead.socio_admin_nome
    ? googlePersonResearchUrl(lead.socio_admin_nome, {
        municipio: lead.municipio_nome,
        uf: lead.uf,
        empresa: lead.nome_fantasia || lead.razao_social,
      })
    : null

  const manualDirty =
    isManual &&
    (manualDraft.razao_social.trim() !== (lead.razao_social || '') ||
      manualDraft.nome_fantasia.trim() !== (lead.nome_fantasia || '') ||
      manualDraft.telefone.trim() !== (lead.telefone || '') ||
      manualDraft.email.trim() !== (lead.email || '') ||
      manualDraft.uf.trim().toUpperCase() !== (lead.uf || '') ||
      manualDraft.municipio_nome.trim() !== (lead.municipio_nome || '') ||
      manualDraft.cnpj.replace(/\D/g, '') !== (lead.cnpj || ''))

  async function flushManual() {
    if (!isManual || !manualDirty) return
    const razao = manualDraft.razao_social.trim()
    if (!razao) return
    setSavingManual(true)
    try {
      const cnpjDigits = manualDraft.cnpj.replace(/\D/g, '')
      await onSaveManual({
        razao_social: razao,
        nome_fantasia: manualDraft.nome_fantasia.trim() || null,
        telefone: manualDraft.telefone.trim() || null,
        email: manualDraft.email.trim() || null,
        uf: manualDraft.uf.trim().toUpperCase() || null,
        municipio_nome: manualDraft.municipio_nome.trim() || null,
        ...(cnpjDigits ? { cnpj: cnpjDigits } : { clear_cnpj: true }),
      })
    } catch {
      /* erro tratado no parent */
    } finally {
      setSavingManual(false)
    }
  }

  const [activities, setActivities] = useState<CrmActivity[]>([])
  const [activitiesLoading, setActivitiesLoading] = useState(false)
  const [actType, setActType] = useState('ligacao')
  const [actDesc, setActDesc] = useState('')
  const [actReturnDays, setActReturnDays] = useState<number | null>(null)
  const [actSaving, setActSaving] = useState(false)
  const [actError, setActError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setActivitiesLoading(true)
    setActError(null)
    void fetchCrmActivities(lead.id)
      .then((items) => {
        if (active) setActivities(items)
      })
      .catch(() => {
        if (active) setActivities([])
      })
      .finally(() => {
        if (active) setActivitiesLoading(false)
      })
    return () => {
      active = false
    }
  }, [lead.id, lead.stage_id])

  async function handleAddActivity(e: FormEvent) {
    e.preventDefault()
    if (!actDesc.trim() || actSaving) return
    setActSaving(true)
    setActError(null)
    try {
      let agendado_para: string | null = null
      if (actReturnDays !== null) {
        const dt = new Date()
        dt.setDate(dt.getDate() + actReturnDays)
        dt.setHours(9, 0, 0, 0)
        agendado_para = dt.toISOString()
      }
      const res = await createCrmActivity(lead.id, {
        tipo: actType,
        descricao: actDesc.trim(),
        agendado_para,
      })
      setActivities((prev) => [res.activity, ...prev])
      onLeadUpdated(res.lead)
      setActDesc('')
      setActReturnDays(null)
    } catch (err) {
      setActError(err instanceof Error ? err.message : 'Falha ao registrar atividade')
    } finally {
      setActSaving(false)
    }
  }

  async function handleDeleteActivity(activityId: number) {
    try {
      await deleteCrmActivity(lead.id, activityId)
      setActivities((prev) => prev.filter((a) => a.id !== activityId))
    } catch {
      /* ignore */
    }
  }

  return (
    <>
      <header className="crm-drawer__head">
        <button type="button" className="crm-drawer__close" onClick={onClose} aria-label="Fechar">
          ×
        </button>
        <h2>{isManual ? manualDraft.razao_social.trim() || leadTitle(lead) : leadTitle(lead)}</h2>
        <p className="mono">{formatCnpj(isManual ? manualDraft.cnpj : lead.cnpj)}</p>
        {isManual && <span className="crm-origem-pill">Lead manual</span>}
        <select
          className="crm-drawer__stage"
          value={lead.stage_id}
          onChange={(e) => onMoveStage(Number(e.target.value))}
        >
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.nome}
            </option>
          ))}
        </select>
      </header>

      <div className="crm-drawer__body">
        <section>
          <h3>Negociação</h3>
          <label className="crm-field">
            <span>Valor negociado</span>
            <div className="crm-valor-row">
              <input
                inputMode="numeric"
                placeholder="R$ 0,00"
                value={valorDraft}
                onChange={(e) => onValorChange(e.target.value)}
                onBlur={onSaveValor}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    onSaveValor()
                  }
                }}
              />
              <button type="button" className="app-button app-button--ghost" onClick={onSaveValor}>
                Salvar
              </button>
            </div>
          </label>
          {(lead.motivo_perda || stages.find((s) => s.id === lead.stage_id)?.is_lost) && (
            <p className="crm-motivo-perda">
              Motivo da perda: <strong>{lead.motivo_perda || '—'}</strong>
            </p>
          )}
        </section>

        <section className="crm-activities-sec">
          <h3>Registrar atividade</h3>
          <form className="crm-activity-form" onSubmit={(e) => void handleAddActivity(e)}>
            <div className="crm-activity-pills" role="group" aria-label="Tipo de atividade">
              {ACTIVITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`crm-activity-pill${actType === opt.id ? ' is-active' : ''}`}
                  onClick={() => setActType(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <textarea
              className="crm-activity-input"
              rows={2}
              placeholder="Ex: Liguei e falei com o sócio, pediu proposta por WhatsApp…"
              value={actDesc}
              onChange={(e) => setActDesc(e.target.value)}
            />
            <div className="crm-return-shortcuts">
              <span className="crm-return-shortcuts__label">Próximo retorno:</span>
              {[
                { days: null, label: 'Sem retorno' },
                { days: 1, label: 'Amanhã' },
                { days: 3, label: 'Em 3 dias' },
                { days: 7, label: 'Próx. semana' },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`crm-return-chip${actReturnDays === opt.days ? ' is-active' : ''}`}
                  onClick={() => setActReturnDays(opt.days)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {actError && <p className="crm-activity-err">{actError}</p>}
            <button
              type="submit"
              className="app-button app-button--amber crm-activity-submit"
              disabled={!actDesc.trim() || actSaving}
            >
              {actSaving ? 'Registrando…' : 'Registrar atividade'}
            </button>
          </form>

          <div className="crm-timeline">
            <h4>Linha do tempo</h4>
            {activitiesLoading ? (
              <p className="crm-timeline__empty">Carregando histórico…</p>
            ) : activities.length === 0 ? (
              <p className="crm-timeline__empty">Nenhuma atividade registrada ainda.</p>
            ) : (
              <ul className="crm-timeline__list">
                {activities.map((act) => {
                  const isSystem = act.tipo === 'created' || act.tipo === 'stage_change'
                  return (
                    <li key={act.id} className={`crm-timeline__item${isSystem ? ' is-system' : ''}`}>
                      <div className="crm-timeline__meta">
                        <span className={`crm-timeline__badge crm-timeline__badge--${act.tipo}`}>
                          {ACTIVITY_LABELS[act.tipo] || act.tipo}
                        </span>
                        <span className="crm-timeline__date">{formatActivityDate(act.criado_em)}</span>
                        {!isSystem && (
                          <button
                            type="button"
                            className="crm-timeline__del"
                            title="Remover atividade"
                            onClick={() => void handleDeleteActivity(act.id)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <p className="crm-timeline__desc">{act.descricao}</p>
                      {act.agendado_para && (
                        <span className="crm-timeline__sched">
                          Retorno agendado: {formatActivityDate(act.agendado_para)}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </section>

        {isManual ? (
          <section>
            <h3>Dados do lead</h3>
            <div className="crm-edit-grid">
              <label className="crm-field crm-field--full">
                <span>Nome / razão social *</span>
                <input
                  value={manualDraft.razao_social}
                  onChange={(e) => setManualDraft((d) => ({ ...d, razao_social: e.target.value }))}
                  onBlur={() => void flushManual()}
                  maxLength={200}
                />
              </label>
              <label className="crm-field crm-field--full">
                <span>Nome fantasia</span>
                <input
                  value={manualDraft.nome_fantasia}
                  onChange={(e) => setManualDraft((d) => ({ ...d, nome_fantasia: e.target.value }))}
                  onBlur={() => void flushManual()}
                  maxLength={200}
                />
              </label>
              <label className="crm-field">
                <span>Telefone</span>
                <input
                  value={manualDraft.telefone}
                  onChange={(e) => setManualDraft((d) => ({ ...d, telefone: e.target.value }))}
                  onBlur={() => void flushManual()}
                  maxLength={32}
                />
              </label>
              <label className="crm-field">
                <span>E-mail</span>
                <input
                  type="email"
                  value={manualDraft.email}
                  onChange={(e) => setManualDraft((d) => ({ ...d, email: e.target.value }))}
                  onBlur={() => void flushManual()}
                  maxLength={120}
                />
              </label>
              <label className="crm-field">
                <span>UF</span>
                <input
                  value={manualDraft.uf}
                  onChange={(e) =>
                    setManualDraft((d) => ({ ...d, uf: e.target.value.toUpperCase().slice(0, 2) }))
                  }
                  onBlur={() => void flushManual()}
                  maxLength={2}
                />
              </label>
              <label className="crm-field">
                <span>Município</span>
                <input
                  value={manualDraft.municipio_nome}
                  onChange={(e) => setManualDraft((d) => ({ ...d, municipio_nome: e.target.value }))}
                  onBlur={() => void flushManual()}
                  maxLength={80}
                />
              </label>
              <label className="crm-field crm-field--full">
                <span>CNPJ</span>
                <input
                  value={manualDraft.cnpj}
                  onChange={(e) => setManualDraft((d) => ({ ...d, cnpj: e.target.value }))}
                  onBlur={() => void flushManual()}
                  maxLength={18}
                  placeholder="Opcional"
                />
              </label>
            </div>
            <div className="crm-edit-bar">
              <button
                type="button"
                className="app-button app-button--ghost"
                disabled={!manualDirty || savingManual}
                onClick={() => void flushManual()}
              >
                {savingManual ? 'Salvando…' : manualDirty ? 'Salvar alterações' : 'Salvo'}
              </button>
              <div className="crm-drawer__links">
                {wa && (
                  <a className="app-button app-button--ghost" href={wa} target="_blank" rel="noopener noreferrer">
                    WhatsApp
                  </a>
                )}
                {manualDraft.email.trim() && (
                  <a className="app-button app-button--ghost" href={`mailto:${manualDraft.email.trim()}`}>
                    E-mail
                  </a>
                )}
                <a className="app-button app-button--ghost" href={research} target="_blank" rel="noopener noreferrer">
                  Google
                </a>
              </div>
            </div>
          </section>
        ) : (
          <>
            <section>
              <h3>Empresa</h3>
              <dl className="crm-dl">
                <div>
                  <dt>Razão social</dt>
                  <dd>{lead.razao_social || '—'}</dd>
                </div>
                <div>
                  <dt>Fantasia</dt>
                  <dd>{lead.nome_fantasia || '—'}</dd>
                </div>
                <div>
                  <dt>Segmento</dt>
                  <dd>{lead.cnae_descricao || '—'}</dd>
                </div>
                <div>
                  <dt>Porte / capital</dt>
                  <dd>
                    {lead.porte_descricao || '—'} · {formatMoney(lead.capital_social)}
                  </dd>
                </div>
                <div>
                  <dt>Situação</dt>
                  <dd>{lead.situacao_descricao || '—'}</dd>
                </div>
              </dl>
            </section>

            <section>
              <h3>Contato</h3>
              <dl className="crm-dl">
                <div>
                  <dt>Telefone</dt>
                  <dd>
                    {wa ? (
                      <a href={wa} target="_blank" rel="noopener noreferrer">
                        {formatPhone(lead.telefone) || formatPhone(lead.telefone_2)}
                      </a>
                    ) : (
                      formatPhone(lead.telefone) || '—'
                    )}
                  </dd>
                </div>
                <div>
                  <dt>E-mail</dt>
                  <dd>
                    {lead.email ? (
                      <a href={`mailto:${lead.email}`}>{lead.email}</a>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
              </dl>
              <div className="crm-drawer__links">
                {wa && (
                  <a className="app-button app-button--ghost" href={wa} target="_blank" rel="noopener noreferrer">
                    WhatsApp
                  </a>
                )}
                {lead.email && (
                  <a className="app-button app-button--ghost" href={`mailto:${lead.email}`}>
                    E-mail
                  </a>
                )}
                <a className="app-button app-button--ghost" href={research} target="_blank" rel="noopener noreferrer">
                  Google
                </a>
              </div>
            </section>

            <section>
              <h3>Local</h3>
              <p>
                {[lead.logradouro, lead.numero].filter(Boolean).join(', ') || 'Endereço não informado'}
                {lead.bairro ? ` · ${lead.bairro}` : ''}
                {lead.cep ? ` · ${formatCep(lead.cep)}` : ''}
              </p>
              <p>
                {lead.municipio_nome || '—'}
                {lead.uf ? ` · ${lead.uf}` : ''}
              </p>
            </section>

            <section>
              <h3>Decisor</h3>
              <p className="name-with-research">
                <span>{lead.socio_admin_nome || 'Não identificado'}</span>
                {decisorHref && (
                  <a href={decisorHref} target="_blank" rel="noopener noreferrer" title="Pesquisar no Google">
                    ↗
                  </a>
                )}
              </p>
            </section>

            <section>
              <h3>Sócios</h3>
              {sociosLoading && <p className="crm-status">Carregando…</p>}
              {!sociosLoading && socios && socios.length === 0 && (
                <p className="crm-status">Nenhum sócio encontrado.</p>
              )}
              {!sociosLoading && socios && socios.length > 0 && (
                <ul className="crm-socios">
                  {socios.map((s, i) => (
                    <li key={`${s.cnpj_cpf_socio || ''}-${i}`}>
                      <strong>
                        {s.nome_socio || 'Sem nome'}
                        {s.eh_admin ? ' · Decisor' : ''}
                      </strong>
                      <span>{s.qualificacao_descricao || s.tipo_socio || ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        <section>
          <h3>Notas</h3>
          <textarea
            className="crm-notas"
            rows={5}
            value={notas}
            onChange={(e) => onNotasChange(e.target.value)}
            onBlur={onNotasBlur}
            placeholder="Anotações privadas sobre este lead…"
          />
          <div className="crm-notas-bar">
            <button
              type="button"
              className="app-button app-button--amber"
              disabled={savingNotas || notasStatus === 'saved' || notasStatus === 'idle'}
              onClick={onSaveNotas}
            >
              {savingNotas || notasStatus === 'saving' ? 'Salvando…' : 'Salvar notas'}
            </button>
            <span
              className={`crm-notas-status${
                notasStatus === 'error' ? ' is-error' : notasStatus === 'saved' ? ' is-ok' : ''
              }`}
            >
              {notasStatus === 'saving' && 'Salvando automaticamente…'}
              {notasStatus === 'dirty' && 'Alterações pendentes…'}
              {notasStatus === 'saved' && 'Notas salvas'}
              {notasStatus === 'error' && 'Falha ao salvar — tente de novo'}
              {notasStatus === 'idle' && 'Salvas no CRM'}
            </span>
          </div>
        </section>

        <p className="crm-drawer__meta">
          {lead.data_inicio_atividade
            ? `Abertura: ${formatDate(lead.data_inicio_atividade)} · `
            : ''}
          Atualizado: {fmtUpdated(lead.atualizado_em)}
        </p>

        <button type="button" className="crm-drawer__remove" onClick={onDelete}>
          Remover lead
        </button>
      </div>
    </>
  )
}
