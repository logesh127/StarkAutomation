import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Pencil, Check, X, Search, ArrowRightLeft, Trash2, AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import Modal from '../../components/Modal'
import { api } from '../../lib/api'
import { stripHtml, moveTypeFor } from '../../lib/helpers'
import { renameBody, chunk, testUsage } from '../../lib/qbTracker'

// Same batch size as QB Organiser: every id goes into the move URL.
const MOVE_BATCH = 20
// Banks per bulkDelete call.
const DELETE_BATCH = 20
// Questions per delete_questionBulk call.
const QDELETE_BATCH = 20

// Every question in a bank, page by page, de-duplicated, numbered Q1.. in
// listing order (as QB Organiser numbers them).
async function loadAllQuestions(token, qbId) {
  const all = [], seen = new Set()
  for (let page = 1; page <= 200; page++) {
    const data = await api.getQuestionsForQb(token, qbId, 100, page)
    const r = data.results || data
    const rows = r.non_group_questions || r.questions || []
    rows.forEach(x => { if (x?.q_id && !seen.has(x.q_id)) { seen.add(x.q_id); all.push(x) } })
    if (rows.length < 100 || (typeof r.count === 'number' && all.length >= r.count)) break
  }
  all.forEach((x, i) => { x._qNum = i + 1 })
  return all
}

// ---------------------------------------------------------------- rename
// Pencil -> the name becomes a text box. Enter saves, Escape cancels.
export function RenameCell({ bank, token, onRenamed, toast }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(bank.name)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  async function save() {
    const { body, error } = renameBody(bank, value)
    if (error) { if (value.trim() === bank.name) { setEditing(false); setErr('') } else setErr(error); return }
    setSaving(true); setErr('')
    try {
      await api.renameQb(token, bank.qb_id, body)
      onRenamed(bank.qb_id, body.qb_name)
      toast(`Renamed to "${body.qb_name}".`, 'success')
      setEditing(false)
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (!editing) {
    return (
      <div className="flex items-start gap-1.5 group">
        <span className="flex-1 break-words">{bank.name || <em className="text-muted2">(no name)</em>}</span>
        <button onClick={() => { setValue(bank.name); setEditing(true); setErr('') }} title="Rename"
          className="p-1 rounded text-muted2 hover-strong opacity-60 group-hover:opacity-100">
          <Pencil size={13} />
        </button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <input autoFocus className="input !py-1 text-sm flex-1" value={value} disabled={saving}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setEditing(false); setErr('') } }} />
        <button onClick={save} disabled={saving} title="Save" className="p-1.5 rounded text-emerald-400 hover-strong">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
        </button>
        <button onClick={() => { setEditing(false); setErr('') }} disabled={saving} title="Cancel" className="p-1.5 rounded text-muted hover-strong">
          <X size={14} />
        </button>
      </div>
      {err && <span className="text-xs text-red-400">{err}</span>}
    </div>
  )
}

// ---------------------------------------------------------------- move questions
// Loads every question of the source bank, lets you tick which to move, asks
// for the destination bank by name, then moves them in batches — the same
// calls QB Organiser makes.
export function MoveDialog({ bank, token, deptIds, onClose, onMoved, toast }) {
  const [questions, setQuestions] = useState(null)
  const [loadErr, setLoadErr] = useState('')
  const [picked, setPicked] = useState(new Set())
  const [q, setQ] = useState('')
  const [found, setFound] = useState(null)
  const [searching, setSearching] = useState(false)
  const [dest, setDest] = useState(null)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [result, setResult] = useState(null)
  const cancelRef = useRef(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const all = await loadAllQuestions(token, bank.qb_id)
        if (!alive) return
        setQuestions(all)
        setPicked(new Set(all.map(x => x.q_id)))
      } catch (e) {
        if (alive) setLoadErr(e.message)
      }
    })()
    return () => { alive = false }
  }, [bank.qb_id, token])

  async function search() {
    const term = q.trim()
    if (!term) return
    setSearching(true); setFound(null)
    try {
      const data = await api.searchQuestionBanks(token, {
        branch_id: 'all', department_id: deptIds, limit: 30, mainDepartmentUser: true, page: 1, visibility: 'All', search: term
      })
      setFound((data.results?.questionbanks || []).filter(b => b.qb_id !== bank.qb_id))
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setSearching(false)
    }
  }

  async function run() {
    const list = (questions || []).filter(x => picked.has(x.q_id))
    if (!dest || !list.length) return
    cancelRef.current = false
    setRunning(true); setProgress({ done: 0, total: list.length }); setResult(null)
    let moved = 0, failed = null, done = 0
    // Batch by question TYPE (the q_type list is positional), then by size.
    const byType = new Map()
    list.forEach(x => { const t = moveTypeFor(x.question_type); if (!byType.has(t)) byType.set(t, []); byType.get(t).push(x) })
    outer:
    for (const [type, items] of byType) {
      for (const batch of chunk(items, MOVE_BATCH)) {
        if (cancelRef.current) break outer
        const q_ids = batch.map(x => x.q_id)
        try {
          await api.moveQuestions(token, { q_ids, q_types: batch.map(() => type), qb_id: dest.qb_id, current_qb_id: bank.qb_id })
          moved += batch.length
        } catch {
          try { // move types are inferred: retry once with the raw type, as QB Organiser does
            await api.moveQuestions(token, { q_ids, q_types: batch.map(x => x.question_type), qb_id: dest.qb_id, current_qb_id: bank.qb_id })
            moved += batch.length
          } catch (e2) {
            failed = `Q${batch.map(x => x._qNum).join(', Q')}: ${e2.message}`
            break outer
          }
        }
        done += batch.length
        setProgress({ done, total: list.length })
      }
    }
    setRunning(false)
    setResult({ moved, total: list.length, failed, stopped: cancelRef.current })
    if (moved) onMoved(bank.qb_id, dest, moved)
    toast(failed ? `Moved ${moved} of ${list.length}; then it failed.` : `Moved ${moved} question(s) to "${dest.qb_name}".`, failed ? 'error' : 'success')
  }

  const all = questions || []
  const allOn = all.length > 0 && picked.size === all.length
  const toggle = id => setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <Modal open onClose={running ? undefined : onClose} title={`Move questions from "${bank.name}"`} wide>
      <div className="flex flex-col gap-4">
        {/* 1. questions */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold">1. Questions</span>
            {questions && (
              <>
                <label className="flex items-center gap-1.5 text-muted ml-2">
                  <input type="checkbox" checked={allOn} disabled={running}
                    onChange={() => setPicked(allOn ? new Set() : new Set(all.map(x => x.q_id)))} /> All
                </label>
                <span className="ml-auto text-xs text-muted2">{picked.size} of {all.length} chosen</span>
              </>
            )}
          </div>
          {loadErr ? <p className="text-sm text-red-400">{loadErr}</p>
            : !questions ? <p className="text-sm text-muted flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> Loading questions…</p>
            : !all.length ? <p className="text-sm text-muted2">This bank has no questions.</p>
            : (
              <div className="rounded-lg border border-theme max-h-56 overflow-auto">
                {all.map(x => (
                  <label key={x.q_id} className="flex items-start gap-2 px-3 py-1.5 text-sm border-b border-theme cursor-pointer bg-panel-hover">
                    <input type="checkbox" className="mt-1" checked={picked.has(x.q_id)} disabled={running} onChange={() => toggle(x.q_id)} />
                    <span className="font-mono text-[11px] text-muted2 w-8 shrink-0 mt-0.5">Q{x._qNum}</span>
                    <span className="flex-1 line-clamp-2 text-body-app">{stripHtml(x.question_data).slice(0, 220) || '(no text)'}</span>
                    <span className="text-[11px] text-muted2 shrink-0">{moveTypeFor(x.question_type)}</span>
                  </label>
                ))}
              </div>
            )}
        </section>

        {/* 2. destination */}
        <section className="flex flex-col gap-2">
          <span className="font-semibold text-sm">2. Move to which bank?</span>
          {dest ? (
            <div className="flex items-center gap-2 text-sm rounded-lg border border-theme px-3 py-2 bg-panel">
              <CheckCircle2 size={15} className="text-emerald-400" />
              <span className="flex-1">{dest.qb_name} <span className="text-muted2 text-xs">· {dest.questionCount ?? 0} question(s) · {dest.createdBy}</span></span>
              {!running && <button onClick={() => setDest(null)} className="text-xs text-muted hover-strong">Change</button>}
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted2" />
                  <input className="input !pl-9" placeholder="Type the destination bank's name, then Enter" value={q}
                    onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search() }} />
                </div>
                <button onClick={search} disabled={!q.trim() || searching}
                  className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg bg-panel bg-panel-hover border border-theme text-muted hover-strong disabled:opacity-40">
                  {searching ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} Search
                </button>
              </div>
              {found && (
                found.length === 0 ? <p className="text-sm text-muted2">No bank matches that name.</p> : (
                  <div className="rounded-lg border border-theme max-h-48 overflow-auto">
                    {found.map(b => (
                      <button key={b.qb_id} onClick={() => setDest(b)}
                        className="w-full text-left px-3 py-2 text-sm border-b border-theme bg-panel-hover hover-strong flex items-center gap-2">
                        <span className="flex-1 truncate">{b.qb_name}</span>
                        <span className="text-[11px] text-muted2 shrink-0">{b.questionCount ?? 0} q · {b.createdBy}</span>
                      </button>
                    ))}
                  </div>
                )
              )}
            </>
          )}
        </section>

        {/* 3. run */}
        <div className="flex items-center gap-3 flex-wrap">
          {!running ? (
            <button onClick={run} disabled={!dest || !picked.size || !!result}
              className="press-3d flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-600 to-blue-600 text-white disabled:opacity-40">
              <ArrowRightLeft size={15} /> Move {picked.size} question(s)
            </button>
          ) : (
            <button onClick={() => { cancelRef.current = true }} className="text-sm font-semibold px-4 py-2 rounded-lg bg-red-500/20 text-red-300">Stop</button>
          )}
          {running && <span className="text-sm text-muted flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> {progress.done} / {progress.total}</span>}
          {result && (
            <span className={`text-sm flex items-center gap-1.5 ${result.failed ? 'text-red-400' : 'text-emerald-400'}`}>
              {result.failed ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
              Moved {result.moved} of {result.total}{result.stopped ? ' (stopped)' : ''}{result.failed ? ` — failed at ${result.failed}` : ''}
            </span>
          )}
          {result && <button onClick={onClose} className="ml-auto text-sm px-3 py-2 rounded-lg border border-theme text-muted hover-strong">Close</button>}
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- delete
// Deletes one or many banks. Before deleting, each bank's question count is
// read again from the portal, so a bank that gained questions since it was
// listed is never deleted by an "empty banks" run (onlyEmpty).
export function DeleteDialog({ banks, onlyEmpty, token, deptIds, onClose, onDeleted, toast }) {
  const [phase, setPhase] = useState('confirm') // confirm | running | done
  const [ack, setAck] = useState(false)
  const [log, setLog] = useState([])
  const [summary, setSummary] = useState(null)
  const withQuestions = banks.filter(b => b.count > 0)
  const totalQ = withQuestions.reduce((n, b) => n + b.count, 0)
  const needsAck = !onlyEmpty && withQuestions.length > 0
  const push = line => setLog(l => [...l, line])

  async function countNow(qbId) {
    const data = await api.getQuestionsForQb(token, qbId, 1, 1)
    const r = data.results || data
    const rows = r.non_group_questions || r.questions || []
    return typeof r.count === 'number' ? r.count : rows.length
  }

  async function run() {
    setPhase('running'); setLog([])
    let ids = banks.map(b => b.qb_id)
    if (onlyEmpty) {
      push(`Checking ${ids.length} bank(s) are still empty…`)
      const keep = []
      for (const b of banks) {
        try {
          const n = await countNow(b.qb_id)
          if (n === 0) keep.push(b.qb_id)
          else push(`Skipped "${b.name}": it now has ${n} question(s).`)
        } catch (e) {
          push(`Skipped "${b.name}": could not check it (${e.message}).`)
        }
      }
      ids = keep
    }
    const deleted = []
    let failed = null
    for (const group of chunk(ids, DELETE_BATCH)) {
      try {
        await api.bulkDeleteQbs(token, { ids: group, department_id: deptIds })
        deleted.push(...group)
        push(`Deleted ${deleted.length} of ${ids.length}.`)
      } catch (e) {
        failed = e.message
        push(`FAILED: ${e.message}`)
        break
      }
    }
    if (deleted.length) onDeleted(deleted)
    setSummary({ deleted: deleted.length, asked: banks.length, failed })
    setPhase('done')
    toast(failed ? `Deleted ${deleted.length}; then it failed.` : `Deleted ${deleted.length} bank(s).`, failed ? 'error' : 'success')
  }

  const names = useMemo(() => banks.slice(0, 8).map(b => b.name), [banks])

  return (
    <Modal open onClose={phase === 'running' ? undefined : onClose} title={banks.length === 1 ? 'Delete this bank?' : `Delete ${banks.length} banks?`}>
      <div className="flex flex-col gap-3 text-sm">
        {phase === 'confirm' && (
          <>
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 flex gap-2 text-red-300">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>This permanently deletes the bank{banks.length > 1 ? 's' : ''} from the portal. It cannot be undone here.</span>
            </div>
            <ul className="text-body-app list-disc pl-5">
              {names.map((n, i) => <li key={i} className="break-words">{n || '(no name)'}</li>)}
              {banks.length > names.length && <li className="text-muted2">…and {banks.length - names.length} more</li>}
            </ul>
            {onlyEmpty && <p className="text-xs text-muted">Each bank is checked again just before deleting; any that has questions by then is skipped.</p>}
            {needsAck && (
              <label className="flex items-start gap-2 text-amber-300">
                <input type="checkbox" className="mt-1" checked={ack} onChange={e => setAck(e.target.checked)} />
                <span>I understand its {totalQ} question(s) will be deleted with it. (Move them out first to keep them.)</span>
              </label>
            )}
            <div className="flex justify-end gap-2 mt-1">
              <button onClick={onClose} className="px-3 py-2 rounded-lg border border-theme text-muted hover-strong">Cancel</button>
              <button onClick={run} disabled={needsAck && !ack}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-white font-semibold disabled:opacity-40">
                <Trash2 size={14} /> Delete {banks.length === 1 ? 'bank' : `${banks.length} banks`}
              </button>
            </div>
          </>
        )}
        {phase !== 'confirm' && (
          <>
            <div className="rounded-lg border border-theme bg-panel p-3 font-mono text-xs max-h-48 overflow-auto whitespace-pre-wrap">
              {log.join('\n') || 'Starting…'}
            </div>
            {phase === 'running' && <p className="text-muted flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> Working…</p>}
            {summary && (
              <div className="flex items-center gap-2">
                <span className={summary.failed ? 'text-red-400' : 'text-emerald-400'}>
                  Deleted {summary.deleted} of {summary.asked}.
                </span>
                <button onClick={onClose} className="ml-auto px-3 py-2 rounded-lg border border-theme text-muted hover-strong">Close</button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- unused questions
// Questions of one bank that are in no test (testUsage === 'unused'). They can
// be ticked and deleted. Questions whose usage the listing did not report
// ('unknown') are shown apart and can never be deleted from here.
export function UnusedDialog({ bank, token, onClose, onDeleted, toast }) {
  const [questions, setQuestions] = useState(null)
  const [loadErr, setLoadErr] = useState('')
  const [off, setOff] = useState(new Set()) // unused questions unticked
  const [show, setShow] = useState('unused') // unused | used | unknown
  const [confirming, setConfirming] = useState(false)
  const [ack, setAck] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState(null)

  useEffect(() => {
    let alive = true
    loadAllQuestions(token, bank.qb_id)
      .then(all => { if (alive) setQuestions(all.map(q => ({ ...q, _usage: testUsage(q) }))) })
      .catch(e => { if (alive) setLoadErr(e.message) })
    return () => { alive = false }
  }, [bank.qb_id, token])

  const groups = useMemo(() => {
    const g = { unused: [], used: [], unknown: [] }
    ;(questions || []).forEach(q => g[q._usage.status].push(q))
    return g
  }, [questions])
  const chosen = groups.unused.filter(q => !off.has(q.q_id))
  const allOn = groups.unused.length > 0 && chosen.length === groups.unused.length

  async function run() {
    setRunning(true); setResult(null)
    const deleted = [], notDeletable = []
    let failed = null
    for (const batch of chunk(chosen, QDELETE_BATCH)) {
      try {
        const res = await api.deleteQuestions(token, { questions: batch.map(q => ({ q_id: q.q_id, question_type: q.question_type })) })
        const refused = new Set((res.notDeletable || []).map(String))
        batch.forEach(q => (refused.has(String(q.q_id)) ? notDeletable : deleted).push(q))
      } catch (e) {
        failed = e.message
        break
      }
    }
    setRunning(false); setConfirming(false)
    setResult({ deleted: deleted.length, notDeletable, failed, asked: chosen.length })
    if (deleted.length) {
      const gone = new Set(deleted.map(q => q.q_id))
      setQuestions(qs => qs.filter(q => !gone.has(q.q_id)))
      setOff(new Set())
      onDeleted(bank.qb_id, deleted.length)
    }
    toast(failed ? `Deleted ${deleted.length}; then it failed.` : `Deleted ${deleted.length} question(s).`, failed ? 'error' : 'success')
  }

  const list = groups[show]
  return (
    <Modal open onClose={running ? undefined : onClose} title={`Questions in no test — "${bank.name}"`} wide>
      <div className="flex flex-col gap-3 text-sm">
        {loadErr ? <p className="text-red-400">{loadErr}</p>
          : !questions ? <p className="text-muted flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" /> Loading questions and where each is used…</p>
          : (
            <>
              <div className="flex gap-1 border-b border-theme">
                {[['unused', 'In no test'], ['used', 'Used in tests'], ['unknown', 'Usage unknown']].map(([id, label]) => (
                  (id !== 'unknown' || groups.unknown.length > 0) && (
                    <button key={id} onClick={() => setShow(id)}
                      className={`px-3 py-2 -mb-px border-b-2 ${show === id ? 'border-indigo-400 font-semibold text-body-app' : 'border-transparent text-muted hover-strong'}`}>
                      {label} <span className="text-[11px] text-muted2">({groups[id].length})</span>
                    </button>
                  )
                ))}
              </div>
              {show === 'unknown' && (
                <p className="text-xs text-amber-300">The portal did not say whether these are in a test, so they are not offered for deletion.</p>
              )}
              {show === 'unused' && groups.unused.length > 0 && (
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-muted">
                    <input type="checkbox" checked={allOn} disabled={running}
                      onChange={() => setOff(allOn ? new Set(groups.unused.map(q => q.q_id)) : new Set())} /> All
                  </label>
                  <span className="text-xs text-muted2">{chosen.length} of {groups.unused.length} chosen</span>
                  <button onClick={() => { setConfirming(true); setAck(false) }} disabled={!chosen.length || running || confirming}
                    className="ml-auto flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 text-white font-semibold disabled:opacity-40">
                    <Trash2 size={14} /> Delete {chosen.length} question(s)
                  </button>
                </div>
              )}
              {confirming && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 flex flex-col gap-2">
                  <span className="text-red-300 flex gap-2"><AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    This permanently deletes {chosen.length} question(s) from "{bank.name}". It cannot be undone here.</span>
                  <label className="flex items-center gap-2 text-amber-300">
                    <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} disabled={running} /> I understand
                  </label>
                  <div className="flex gap-2 justify-end">
                    <button onClick={() => setConfirming(false)} disabled={running} className="px-3 py-1.5 rounded-lg border border-theme text-muted hover-strong">Cancel</button>
                    <button onClick={run} disabled={!ack || running}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold disabled:opacity-40">
                      {running ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Delete now
                    </button>
                  </div>
                </div>
              )}
              {result && (
                <p className={result.failed || result.notDeletable.length ? 'text-amber-300' : 'text-emerald-400'}>
                  Deleted {result.deleted} of {result.asked}.
                  {result.notDeletable.length > 0 && ` The portal would not delete ${result.notDeletable.map(q => 'Q' + q._qNum).join(', ')}.`}
                  {result.failed && ` Failed: ${result.failed}`}
                </p>
              )}
              {list.length === 0 ? (
                <p className="text-muted2">{show === 'unused' ? 'Every question in this bank is used in a test.' : 'None.'}</p>
              ) : (
                <div className="rounded-lg border border-theme max-h-[50vh] overflow-auto">
                  {list.map(q => (
                    <label key={q.q_id} className={`flex items-start gap-2 px-3 py-1.5 border-b border-theme bg-panel-hover ${show === 'unused' ? 'cursor-pointer' : ''}`}>
                      {show === 'unused' && (
                        <input type="checkbox" className="mt-1" checked={!off.has(q.q_id)} disabled={running}
                          onChange={() => setOff(prev => { const n = new Set(prev); if (n.has(q.q_id)) n.delete(q.q_id); else n.add(q.q_id); return n })} />
                      )}
                      <span className="font-mono text-[11px] text-muted2 w-9 shrink-0 mt-0.5">Q{q._qNum}</span>
                      <span className="flex-1 line-clamp-2 text-body-app">{stripHtml(q.question_data).slice(0, 220) || '(no text)'}</span>
                      {show === 'used' && <span className="text-[11px] text-muted2 shrink-0 max-w-[40%] text-right">{q._usage.tests.join(', ') || 'a test'}</span>}
                      {show !== 'used' && <span className="text-[11px] text-muted2 shrink-0">{moveTypeFor(q.question_type)}</span>}
                    </label>
                  ))}
                </div>
              )}
              <div className="flex justify-end">
                <button onClick={onClose} disabled={running} className="px-3 py-2 rounded-lg border border-theme text-muted hover-strong">Close</button>
              </div>
            </>
          )}
      </div>
    </Modal>
  )
}

