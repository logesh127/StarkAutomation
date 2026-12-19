import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ListChecks, Loader2, Copy, Download, Square, XCircle, AlertTriangle,
  UserRound, CalendarDays, RefreshCw, X, Search, ArrowRightLeft, Trash2, Table2, Eraser, FileX
} from 'lucide-react'
import { RenameCell, MoveDialog, DeleteDialog, UnusedDialog } from './BankActions'
import { useApp } from '../../context/AppContext'
import { useToast } from '../../context/ToastContext'
import { api, decodeJwtPayload } from '../../lib/api'
import { copyRich } from '../../lib/clipboard'
import { pickCreatedBy } from '../../lib/mcqParser'
import {
  bankFilterBody, normaliseBank, toTsv, toHtmlTable, filterRows,
  collectPeople, personKey, formatDate, datePresets
} from '../../lib/qbTracker'

const PAGE_LIMIT = 100
const MAX_PAGES = 300 // 30,000 banks: well beyond a department's real total

// How it works (shapes confirmed from captures of the portal's own bank filter):
// 1. Creators: the portal has no "list of people" call we could find, but every
//    bank from POST /api/v2/questionbanks carries its creator's name (createdBy)
//    and id (user_id). One background scan of ALL banks, any date, builds the
//    creator list for the dropdown. It fills page by page, so typing works at once.
// 2. Results: choosing a creator asks the portal for THEIR banks the way the
//    portal itself does: createdBy = their id, createdAt = the date range.
//    The QB name box then narrows those locally, instantly.
// It all lives in AppContext so switching sections keeps what was loaded.
const INITIAL = {
  from: '', to: '',
  pool: [], poolScan: null, // creator scan: { at, stopped, reported, loading }
  selected: [], qbName: '',
  results: [], resultsKey: '',
  tab: 'banks', // banks | empty
  min: '', max: '', sort: 'name', withHeader: true, withCreator: false
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Local check of a bank's creation time against the chosen days (both inclusive).
function inRange(iso, from, to) {
  if (!from && !to) return true
  const t = new Date(iso).getTime()
  if (isNaN(t)) return false
  if (from && t < new Date(from + 'T00:00:00').getTime()) return false
  if (to) { const end = new Date(to + 'T00:00:00'); end.setDate(end.getDate() + 1); if (t >= end.getTime()) return false }
  return true
}

export default function QbTrackerPage() {
  const { token, deptIds, qbTrackerState, setQbTrackerState } = useApp()
  const toast = useToast()
  const s = useMemo(() => ({ ...INITIAL, ...qbTrackerState }), [qbTrackerState])
  const patch = p => setQbTrackerState(prev => {
    const cur = { ...INITIAL, ...prev }
    return { ...cur, ...(typeof p === 'function' ? p(cur) : p) }
  })

  // creator scan
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [stopping, setStopping] = useState(false)
  const stopRef = useRef(false)
  const scanningRef = useRef(false) // one creator scan at a time
  // results fetch
  const [fetching, setFetching] = useState(false)
  const [resultsError, setResultsError] = useState('')
  const resRunRef = useRef(0)

  const myId = useMemo(() => String(pickCreatedBy(decodeJwtPayload(token), []).id || '').toLowerCase(), [token])
  const presets = useMemo(() => datePresets(), [])

  // ---------------- 1. creators: scan every bank once ----------------
  async function loadCreators() {
    if (scanningRef.current) return
    scanningRef.current = true
    setError(''); setBusy(true); setStopping(false); stopRef.current = false
    const byId = new Map()
    let page = 1, reported = null
    patch({ poolScan: { loading: true, reported: null } })
    try {
      while (page <= MAX_PAGES && !stopRef.current) {
        const data = await api.searchQuestionBanks(token, bankFilterBody({ page, limit: PAGE_LIMIT, deptIds }))
        const res = data?.results || {}
        const list = res.questionbanks || []
        if (reported === null && typeof res.count === 'number') reported = res.count
        list.forEach(qb => { if (qb?.qb_id) byId.set(qb.qb_id, normaliseBank(qb)) })
        patch({ pool: [...byId.values()] }) // dropdown fills as pages arrive
        setProgress(`Loading creators: ${byId.size}${reported !== null ? ' of ' + reported : ''} bank(s) read`)
        if (list.length < PAGE_LIMIT || (reported !== null && byId.size >= reported)) break
        page++
      }
      patch({ pool: [...byId.values()], poolScan: { at: new Date().toISOString(), stopped: stopRef.current, reported, loading: false } })
    } catch (e) {
      setError(e.message)
      patch(prev => ({ poolScan: { ...(prev.poolScan || {}), loading: false, failed: true } }))
    } finally {
      setBusy(false); setProgress(''); scanningRef.current = false
    }
  }

  // Load the creators once, on first opening the page.
  useEffect(() => {
    if (!token || (s.poolScan && !s.poolScan.loading && !s.poolScan.failed)) return // a failed load is retried
    loadCreators()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  // ---------------- creators ----------------
  const people = useMemo(() => collectPeople(s.pool), [s.pool])
  const byPerson = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const selectedSet = useMemo(() => new Set(s.selected), [s.selected])
  const addPerson = id => patch(prev => ({ selected: prev.selected.includes(id) ? prev.selected : [...prev.selected, id] }))
  const removePerson = id => patch(prev => ({ selected: prev.selected.filter(x => x !== id) }))

  // ---------------- 2. results: each chosen creator's banks, from the portal ----------------
  const wantKey = s.selected.length ? JSON.stringify([[...s.selected].sort(), s.from, s.to]) : ''
  async function fetchResults() {
    const run = ++resRunRef.current
    setResultsError('')
    if (s.from && s.to && s.from > s.to) { setResultsError('The start date is after the end date.'); return }
    setFetching(true)
    try {
      const byId = new Map()
      for (const id of s.selected) {
        if (!UUID.test(id)) {
          // a creator known only by name: take their banks from the scan
          s.pool.filter(r => personKey(r) === id && inRange(r.createdAt, s.from, s.to)).forEach(r => byId.set(r.qb_id, r))
          continue
        }
        for (let page = 1; page <= MAX_PAGES; page++) {
          const data = await api.searchQuestionBanks(token,
            bankFilterBody({ createdBy: id, from: s.from, to: s.to, page, limit: PAGE_LIMIT, deptIds }))
          if (run !== resRunRef.current) return
          const res = data?.results || {}
          const list = res.questionbanks || []
          list.forEach(qb => { if (qb?.qb_id) byId.set(qb.qb_id, normaliseBank(qb)) })
          if (list.length < PAGE_LIMIT || (typeof res.count === 'number' && page * PAGE_LIMIT >= res.count)) break
        }
      }
      if (run !== resRunRef.current) return
      patch({ results: [...byId.values()], resultsKey: wantKey })
    } catch (e) {
      if (run === resRunRef.current) setResultsError(e.message)
    } finally {
      if (run === resRunRef.current) setFetching(false)
    }
  }

  // Fetch whenever the chosen creators or the dates change.
  useEffect(() => {
    if (!token || !wantKey || wantKey === s.resultsKey) return
    const t = setTimeout(() => { fetchResults() }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey, token])

  const picked = useMemo(
    () => (s.resultsKey === wantKey ? s.results : []),
    [s.results, s.resultsKey, wantKey])
  // The QB name box matches bank names only (not creator names); empty = all.
  const shown = useMemo(() => {
    const t = s.qbName.trim().toLowerCase()
    return filterRows(picked, { min: s.min, max: s.max, sort: s.sort })
      .filter(r => !t || r.name.toLowerCase().includes(t))
  }, [picked, s.qbName, s.min, s.max, s.sort])
  const total = shown.reduce((n, r) => n + r.count, 0)
  const empty = shown.filter(r => r.count === 0).length

  // ---------------- edit / move / delete ----------------
  const [moving, setMoving] = useState(null)      // bank being moved from
  const [unusedOf, setUnusedOf] = useState(null)  // bank whose unused questions are open
  const [deleting, setDeleting] = useState(null)  // { banks, onlyEmpty }
  const [emptyOff, setEmptyOff] = useState(() => new Set()) // empty banks unticked
  const mapRows = fn => patch(prev => ({ results: prev.results.map(fn), pool: prev.pool.map(fn) }))
  // After each change, show it at once, then re-read the banks from the portal
  // in the background so counts and updatedAt (needed by the next rename) are real.
  const onRenamed = (id, name) => { mapRows(r => r.qb_id === id ? { ...r, name } : r); fetchResults() }
  // After a move the listed counts are out of date: adjust both ends locally.
  const onMoved = (fromId, dest, n) => {
    mapRows(r => r.qb_id === fromId ? { ...r, count: Math.max(0, r.count - n) } : r.qb_id === dest.qb_id ? { ...r, count: r.count + n } : r)
    fetchResults()
  }
  const onQuestionsDeleted = (qbId, n) => {
    mapRows(r => r.qb_id === qbId ? { ...r, count: Math.max(0, r.count - n) } : r)
    fetchResults()
  }
  const onDeleted = ids => {
    const gone = new Set(ids)
    patch(prev => ({ results: prev.results.filter(r => !gone.has(r.qb_id)), pool: prev.pool.filter(r => !gone.has(r.qb_id)) }))
    fetchResults()
  }
  // Empty banks of the chosen creators (the QB name box narrows these too).
  const emptyRows = useMemo(() => {
    const t = s.qbName.trim().toLowerCase()
    return picked.filter(r => r.count === 0 && (!t || r.name.toLowerCase().includes(t)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [picked, s.qbName])
  const emptyChosen = emptyRows.filter(r => !emptyOff.has(r.qb_id))

  async function copy() {
    const opts = { header: s.withHeader, creator: s.withCreator }
    const ok = await copyRich(toHtmlTable(shown, opts), toTsv(shown, opts))
    toast(ok ? `Copied ${shown.length} row(s). Paste into Excel — name and count land in separate columns.` : 'Could not copy.', ok ? 'success' : 'error')
  }
  function download() {
    const txt = toTsv(shown, { header: s.withHeader, creator: s.withCreator })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }))
    a.download = `qb_tracker_${new Date().toISOString().slice(0, 10)}.txt`
    a.click(); URL.revokeObjectURL(a.href)
    toast('Downloaded. Tab-separated: opens in Excel as two columns.', 'success')
  }

  const activePreset = presets.find(p => p.from === s.from && p.to === s.to)

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold mb-0.5 flex items-center gap-2">
          <ListChecks size={22} className="text-accent-pill" /> QB Manager
        </h1>
        <p className="text-sm text-muted">
          Choose who created the banks, optionally narrow by QB name, and get each bank&apos;s name and question count — ready to paste into Excel.
        </p>
      </div>

      <section className="rounded-xl border border-theme bg-panel p-4 flex flex-col gap-4">
        {/* dates */}
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted flex items-center gap-1.5"><CalendarDays size={13} /> Created between</span>
          <div className="flex flex-wrap gap-1.5">
            {presets.map(p => (
              <button key={p.label} onClick={() => patch({ from: p.from, to: p.to })}
                className={`text-xs px-2.5 py-1 rounded-full border border-theme ${activePreset?.label === p.label ? 'bg-accent-pill text-accent-pill font-semibold' : 'bg-panel-hover text-muted'}`}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <DateField label="From" value={s.from} max={s.to || undefined} onChange={v => patch({ from: v })} />
            <span className="pb-2 text-muted2">→</span>
            <DateField label="To" value={s.to} min={s.from || undefined} onChange={v => patch({ to: v })} />
            <span className="pb-2 text-xs text-muted2">
              {s.from || s.to
                ? `${s.from ? formatDate(s.from) : 'the beginning'} to ${s.to ? formatDate(s.to) : 'today'}, both days included`
                : 'Any date'}
            </span>
          </div>
        </div>

        {/* creator (required) + QB name (optional) */}
        <div className="grid md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted">Created by <span className="text-red-400">*</span></span>
            <CreatorPicker
              people={people} selected={selectedSet} onPick={addPerson} myId={myId} error={error}
              loading={busy} disabled={!s.poolScan && busy}
            />
            {s.selected.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {s.selected.map(id => {
                  const p = byPerson.get(id)
                  return (
                    <span key={id} className="inline-flex items-center gap-1 text-xs pl-2.5 pr-1 py-1 rounded-full bg-accent-pill text-accent-pill">
                      {p?.name || id.slice(0, 8)}{id === myId ? ' (you)' : ''}
                      <button onClick={() => removePerson(id)} title="Remove" className="p-0.5 rounded-full hover-strong"><X size={12} /></button>
                    </span>
                  )
                })}
                {s.selected.length > 1 && (
                  <button onClick={() => patch({ selected: [] })} className="text-xs text-muted hover-strong px-1">Clear all</button>
                )}
              </div>
            )}
            <div className="text-[11px] text-muted2 flex items-center gap-2 flex-wrap">
              {busy ? (
                <>
                  <Loader2 size={11} className="animate-spin" /> {progress || 'Loading creators…'}
                  <button onClick={() => { stopRef.current = true; setStopping(true) }} className="text-red-300 hover-strong flex items-center gap-1">
                    <Square size={10} /> {stopping ? 'Stopping…' : 'Stop'}
                  </button>
                </>
              ) : s.poolScan ? (
                <>
                  {people.length} creator(s), {s.pool.length} bank(s), all dates
                  {s.poolScan.stopped && <span className="text-amber-300">· stopped early, may be incomplete</span>}
                  <button onClick={loadCreators} className="hover-strong flex items-center gap-1"><RefreshCw size={10} /> Reload</button>
                </>
              ) : null}
            </div>
            {error && <p className="text-xs text-red-400 flex items-center gap-1.5"><XCircle size={12} />{error}</p>}
          </div>

          <label className="flex flex-col gap-1.5 text-xs text-muted">
            <span>QB name <span className="text-muted2">(optional — leave empty to show all their banks)</span></span>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted2" />
              <input className="input !pl-9" placeholder="e.g. cod" value={s.qbName} onChange={e => patch({ qbName: e.target.value })} />
            </div>
          </label>
        </div>
      </section>

      {/* results */}
      {s.selected.length === 0 ? (
        <p className="text-sm text-muted2 flex items-center gap-1.5">
          <UserRound size={14} /> Choose at least one creator to see their banks.
        </p>
      ) : (
        <section className="rounded-xl border border-theme bg-panel p-4 flex flex-col gap-3">
          <div className="flex gap-1 border-b border-theme -mt-1">
            {[['banks', Table2, 'Banks', shown.length], ['empty', Eraser, 'Empty banks', emptyRows.length]].map(([id, Icon, label, n]) => (
              <button key={id} onClick={() => patch({ tab: id })}
                className={`flex items-center gap-1.5 text-sm px-3 py-2 -mb-px border-b-2 ${s.tab === id ? 'border-indigo-400 text-body-app font-semibold' : 'border-transparent text-muted hover-strong'}`}>
                <Icon size={14} /> {label} <span className="text-[11px] text-muted2">({n})</span>
              </button>
            ))}
          </div>
          {s.tab === 'banks' ? (<>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted w-24">
              Min count
              <input type="number" min="0" className="input" value={s.min} onChange={e => patch({ min: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted w-24">
              Max count
              <input type="number" min="0" className="input" value={s.max} onChange={e => patch({ max: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted w-44">
              Sort
              <select className="input" value={s.sort} onChange={e => patch({ sort: e.target.value })}>
                <option value="name">Name A–Z</option>
                <option value="countDesc">Count, most first</option>
                <option value="countAsc">Count, fewest first</option>
                <option value="newest">Newest first</option>
              </select>
            </label>
            <span className="ml-auto text-xs text-muted2 pb-2">
              {fetching && <Loader2 size={11} className="inline animate-spin mr-1" />}{fetching ? 'Fetching their banks… ' : ''}
              {shown.length} bank(s) · {total} question(s)
              {empty > 0 && <> · <span className="text-amber-300">{empty} empty</span></>}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} onClick={copy} disabled={!shown.length}
              className="press-3d flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-green-600 text-white disabled:opacity-40">
              <Copy size={15} /> Copy for Excel
            </motion.button>
            <button onClick={download} disabled={!shown.length}
              className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg bg-panel bg-panel-hover text-muted hover-strong border border-theme disabled:opacity-40">
              <Download size={14} /> Download .txt
            </button>
            <label className="flex items-center gap-1.5 text-sm text-muted ml-2">
              <input type="checkbox" checked={s.withHeader} onChange={e => patch({ withHeader: e.target.checked })} /> Header row
            </label>
            <label className="flex items-center gap-1.5 text-sm text-muted">
              <input type="checkbox" checked={s.withCreator} onChange={e => patch({ withCreator: e.target.checked })} /> Include creator column
            </label>
          </div>

          {resultsError ? (
            <p className="text-sm text-red-400 flex items-center gap-1.5">
              <XCircle size={13} /> Could not fetch their banks: {resultsError}
              <button onClick={fetchResults} className="underline hover-strong">Try again</button>
            </p>
          ) : fetching && !picked.length ? (
            <p className="text-sm text-muted2 flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> Fetching their banks…</p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-muted2 flex items-center gap-1.5">
              <AlertTriangle size={13} />
              {picked.length ? `No bank of theirs has "${s.qbName.trim()}" in its name.` : (s.from || s.to ? 'They created no banks in this date range.' : 'They have no banks.')}
            </p>
          ) : (
            <div className="rounded-xl border border-theme overflow-auto max-h-[60vh]">
              <table className="w-full text-sm table-fixed">
                <thead className="bg-panel text-muted text-left sticky top-0">
                  <tr>
                    <th className="px-3 py-2 font-medium" style={{ width: 48 }}>#</th>
                    <th className="px-3 py-2 font-medium">QB Name</th>
                    <th className="px-3 py-2 font-medium text-right" style={{ width: 90 }}>Count</th>
                    <th className="px-3 py-2 font-medium" style={{ width: 180 }}>Created by</th>
                    <th className="px-3 py-2 font-medium" style={{ width: 110 }}>Created</th>
                    <th className="px-3 py-2 font-medium" style={{ width: 112 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={r.qb_id} className="bg-panel-hover border-t border-theme">
                      {/* no row-cue here: its ::before stripe becomes an extra cell in a table-fixed layout */}
                      <td className="px-3 py-1.5 font-mono text-[11px] text-muted2">{i + 1}</td>
                      <td className="px-3 py-1.5 text-body-app"><RenameCell bank={r} token={token} onRenamed={onRenamed} toast={toast} /></td>
                      <td className={`px-3 py-1.5 text-right font-mono ${r.count === 0 ? 'text-amber-300' : ''}`}>{r.count}</td>
                      <td className="px-3 py-1.5 text-xs text-muted">{r.creator}</td>
                      <td className="px-3 py-1.5 text-xs text-muted2">{formatDate(r.createdAt)}</td>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-0.5">
                          <button onClick={() => setMoving(r)} disabled={!r.count} title={r.count ? 'Move questions to another bank' : 'No questions to move'}
                            className="p-1.5 rounded text-muted hover-strong disabled:opacity-30"><ArrowRightLeft size={14} /></button>
                          <button onClick={() => setUnusedOf(r)} disabled={!r.count} title={r.count ? 'Questions in no test (view, delete)' : 'No questions'}
                            className="p-1.5 rounded text-amber-300/90 hover-strong disabled:opacity-30"><FileX size={14} /></button>
                          <button onClick={() => setDeleting({ banks: [r], onlyEmpty: false })} title="Delete bank"
                            className="p-1.5 rounded text-red-400/80 hover-strong"><Trash2 size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </>) : (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted">
                Banks with 0 questions created by the chosen creator(s){s.from || s.to ? ' in this date range' : ''}{s.qbName.trim() ? ` whose name contains "${s.qbName.trim()}"` : ''}. Untick any you want to keep.
              </p>
              {fetching && !picked.length ? (
                <p className="text-sm text-muted2 flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> Fetching their banks…</p>
              ) : emptyRows.length === 0 ? (
                <p className="text-sm text-muted2">No empty banks. 🎉</p>
              ) : (
                <>
                  <div className="flex items-center gap-3 flex-wrap">
                    <label className="flex items-center gap-1.5 text-sm text-muted">
                      <input type="checkbox" checked={emptyChosen.length === emptyRows.length}
                        onChange={() => setEmptyOff(emptyChosen.length === emptyRows.length ? new Set(emptyRows.map(r => r.qb_id)) : new Set())} /> All
                    </label>
                    <span className="text-xs text-muted2">{emptyChosen.length} of {emptyRows.length} chosen</span>
                    <button onClick={() => setDeleting({ banks: emptyChosen, onlyEmpty: true })} disabled={!emptyChosen.length}
                      className="ml-auto flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg bg-red-600 text-white disabled:opacity-40">
                      <Trash2 size={14} /> Delete {emptyChosen.length} empty bank(s)
                    </button>
                  </div>
                  <div className="rounded-xl border border-theme overflow-auto max-h-[60vh]">
                    {emptyRows.map(r => (
                      <label key={r.qb_id} className="flex items-center gap-2 px-3 py-1.5 text-sm border-b border-theme bg-panel-hover cursor-pointer">
                        <input type="checkbox" checked={!emptyOff.has(r.qb_id)}
                          onChange={() => setEmptyOff(prev => { const n = new Set(prev); if (n.has(r.qb_id)) n.delete(r.qb_id); else n.add(r.qb_id); return n })} />
                        <span className="flex-1 break-words text-body-app">{r.name || <em className="text-muted2">(no name)</em>}</span>
                        <span className="text-xs text-muted shrink-0">{r.creator}</span>
                        <span className="text-xs text-muted2 shrink-0 w-24 text-right">{formatDate(r.createdAt)}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {moving && (
        <MoveDialog bank={moving} token={token} deptIds={deptIds} toast={toast}
          onClose={() => setMoving(null)} onMoved={onMoved} />
      )}
      {unusedOf && (
        <UnusedDialog bank={unusedOf} token={token} toast={toast}
          onClose={() => setUnusedOf(null)} onDeleted={onQuestionsDeleted} />
      )}
      {deleting && (
        <DeleteDialog banks={deleting.banks} onlyEmpty={deleting.onlyEmpty} token={token} deptIds={deptIds} toast={toast}
          onClose={() => setDeleting(null)} onDeleted={onDeleted} />
      )}
    </motion.div>
  )
}

// Type part of a name -> matching creators drop down -> click (or Enter) to choose.
// Arrow keys move through the list; Escape closes it.
function CreatorPicker({ people, selected, onPick, myId, loading, disabled, error }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase()
    const list = people.filter(p => !selected.has(p.id) &&
      (!t || (p.name || '').toLowerCase().includes(t) || p.id.startsWith(t)))
    // names that START with the text first, then the rest
    if (t) list.sort((a, b) => Number(!(a.name || '').toLowerCase().startsWith(t)) - Number(!(b.name || '').toLowerCase().startsWith(t)))
    return list.slice(0, 50)
  }, [people, selected, q])

  function pick(p) { if (!p) return; onPick(p.id); setQ(''); setHi(0) }

  return (
    <div className="relative">
      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted2 pointer-events-none" />
      <input
        className="input !pl-9" disabled={disabled}
        placeholder={loading && !people.length ? 'Loading creators…' : 'Type a creator’s name…'}
        value={q}
        onChange={e => { setQ(e.target.value); setOpen(true); setHi(0) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi(h => Math.min(h + 1, matches.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(matches[hi]) }
          else if (e.key === 'Escape') setOpen(false)
        }}
      />
      {open && (
        <div className="absolute z-30 left-0 right-0 mt-1 rounded-lg border border-theme bg-surface shadow-xl max-h-72 overflow-auto">
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted2">
              {error ? 'Could not load creators: ' + error : loading ? 'Still loading creators…' : people.length ? 'No creator matches that name.' : 'No creators found.'}
            </p>
          ) : matches.map((p, i) => (
            <button key={p.id} type="button"
              onMouseDown={e => { e.preventDefault(); pick(p) }}
              onMouseEnter={() => setHi(i)}
              className={`w-full text-left px-3 py-2 text-sm flex items-center gap-2 ${i === hi ? 'bg-accent-pill text-accent-pill' : 'text-body-app'}`}>
              <UserRound size={13} className="shrink-0 opacity-70" />
              <span className="truncate flex-1">{p.name || p.id.slice(0, 8)}{p.id === myId ? ' (you)' : ''}</span>
              <span className="text-[11px] text-muted2 shrink-0">{p.banks} QB · {p.questions} q</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// A date box that opens the calendar wherever it is clicked, not just on the icon.
function DateField({ label, value, onChange, min, max }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <input type="date" className="input w-44" value={value} min={min} max={max}
        onChange={e => onChange(e.target.value)}
        onClick={e => { try { e.currentTarget.showPicker?.() } catch { /* not supported */ } }} />
    </label>
  )
}
