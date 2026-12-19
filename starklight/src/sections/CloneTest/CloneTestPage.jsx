import { useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Copy, PlayCircle, CheckCircle2, AlertTriangle, ArrowLeftCircle, Loader2
} from 'lucide-react'
import { useApp } from '../../context/AppContext'
import { useToast } from '../../context/ToastContext'
import { api } from '../../lib/api'
import {
  stripHtml, parseTestSections, groupTestRowsBySection, parseQuestionNumbers
} from '../../lib/helpers'
import TestSearchBox from '../../components/TestSearchBox'

export default function CloneTestPage() {
  const { token, deptIds } = useApp()
  const toast = useToast()

  const [term, setTerm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [src, setSrc] = useState(null)        // full source metadata + sections
  const [keep, setKeep] = useState({})        // section name -> raw "numbers to keep" text
  const [newName, setNewName] = useState('')
  const [nameTaken, setNameTaken] = useState(false)
  const [running, setRunning] = useState(false)
  const [log, setLog] = useState([])
  const [done, setDone] = useState(null)
  // 'clone' creates a NEW test and never touches the source.
  // 'edit' overwrites the source test in place — destructive, so it requires
  // typing the test's name to confirm before the button will fire.
  const [mode, setMode] = useState('clone')
  const [confirmText, setConfirmText] = useState('')
  const nameEdited = useRef(false)

  function pushLog(line) { setLog(l => [...l, line]) }

  async function openTest(row) {
    const id = row.testId || row._id || row.test_id || row.id
    const name = row.testName || row.test_name || '(unnamed)'
    if (!id) { setError('That result has no usable test id.'); return }

    setLoading(true); setError('')
    try {
      // The search row IS the full test object (confirmed from a live
      // capture) — sections, branches, updatedAt and all — so no second
      // metadata lookup is needed. Only the question TEXT needs fetching.
      const rows = parseTestSections(await api.getQuestionsForTest(token, id))
      if (!rows.length) { setError('That test has no questions.'); return }

      const order = Array.isArray(row.sections) ? row.sections.map(s => s.name) : null
      const sections = groupTestRowsBySection(rows, order)
      const durationOf = n => (row.sections || []).find(s => s.name === n)?.duration ?? 0

      setSrc({
        testId: id, testName: name,
        testType: row.testType || 'Manual Assessment Test',
        tags: Array.isArray(row.tags) ? row.tags : [],
        visibility: row.visibility || 'Within Department',
        createdBy: row.createdBy || '',
        publishStatus: row.publishStatus || 'published',
        updatedAt: row.updatedAt || '',
        // Two endpoints use two names for the same array: "branches" on the
        // search result, "branch_name" on the detail call. Accept either.
        branches: Array.isArray(row.branches) ? row.branches
          : Array.isArray(row.branch_name) ? row.branch_name : [],
        sections: sections.map(s => ({ ...s, duration: durationOf(s.name) }))
      })
      setKeep({}); setLog([]); setDone(null); setTerm(name)
      nameEdited.current = false
      setNewName('')
      suggestName(name)
      toast(`Loaded ${rows.length} question(s) from "${name}".`, 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Pre-fill a unique suggestion, but leave it fully editable.
  async function suggestName(base) {
    const suggested = await uniqueName(base.trim())
    if (!nameEdited.current) setNewName(suggested)
  }

  async function uniqueName(base) {
    let candidate = `${base} - Clone`
    for (let n = 2; n <= 50; n++) {
      try {
        const data = await api.searchTests(token, {
          branch_id: 'All', department_id: deptIds, limit: 10,
          mainDepartmentUser: true, page: 1, search: candidate
        })
        const r = data.results || data.data || data
        const rows = Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : Array.isArray(r?.tests) ? r.tests : []
        const taken = rows.some(t => (t.testName || t.test_name || '').trim().toLowerCase() === candidate.toLowerCase())
        if (!taken) return candidate
      } catch { return candidate } // soft check — never block on a failed lookup
      candidate = `${base} - Clone (${n})`
    }
    return candidate
  }

  async function checkNameTaken(name) {
    if (!name.trim() || !token) { setNameTaken(false); return }
    try {
      const data = await api.searchTests(token, {
        branch_id: 'All', department_id: deptIds, limit: 10,
        mainDepartmentUser: true, page: 1, search: name.trim()
      })
      const r = data.results || data.data || data
      const rows = Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : Array.isArray(r?.tests) ? r.tests : []
      setNameTaken(rows.some(t => (t.testName || t.test_name || '').trim().toLowerCase() === name.trim().toLowerCase()))
    } catch { /* soft check */ }
  }

  // Live validation — drives both the chip highlights and the Clone button.
  const plan = useMemo(() => {
    if (!src) return null
    const problems = []
    let total = 0
    const perSection = src.sections.map(sec => {
      const { nums, bad } = parseQuestionNumbers(keep[sec.name] || '')
      if (bad.length) problems.push(`${sec.name}: could not read ${bad.join(', ')}.`)
      const out = nums.filter(n => n < 1 || n > sec.questions.length)
      if (out.length) problems.push(`${sec.name} has ${sec.questions.length} question(s), so ${out.join(', ')} does not exist.`)
      const selected = nums.filter(n => n >= 1 && n <= sec.questions.length).map(n => sec.questions[n - 1])
      total += selected.length
      return { ...sec, selected, selectedNums: new Set(selected.map(q => q._qNum)) }
    })
    if (!total && !problems.length) problems.push('No question numbers given in any section.')
    return { perSection, total, problems }
  }, [src, keep])

  const editConfirmed = mode !== 'edit' ||
    confirmText.trim().toLowerCase() === (src?.testName || '').trim().toLowerCase()

  async function runClone() {
    if (!token) { toast('Paste an access token first.', 'error'); return }
    if (!plan || plan.problems.length) return
    if (!editConfirmed) { toast('Type the test name to confirm the overwrite.', 'error'); return }

    setRunning(true); setLog([]); setDone(null)
    try {
      const isEdit = mode === 'edit'
      const name = isEdit ? src.testName : (newName.trim() || await uniqueName(src.testName.trim()))

      if (isEdit) {
        pushLog(`OVERWRITING "${src.testName}" (${src.testId}) in place.`)
        pushLog(`Questions not listed below are removed from the test.`)
      } else {
        pushLog(`Source: ${src.testName} (${src.testId}) — not modified.`)
        pushLog(`New test: ${name}`)
      }
      plan.perSection.forEach(s => pushLog(`  ${s.name}: ${s.selected.length} question(s)`))

      const b_d_id = src.branches.map(b => ({
        // The composite label the portal shows ("University - admin") is
        // cosmetic and can't be rebuilt from this response (no department
        // NAME field, only its id). The id fields below are what the call
        // actually keys off, and those are exact.
        label: b.school_branches?.branch_name || 'Department',
        value: b.department_id, branch_id: b.branch_id,
        department_id: b.department_id, school_id: b.school_id
      }))
      const basePayload = {
        testName: name, testType: src.testType, tags: src.tags, b_d_id,
        createdBy: src.createdBy,
        group: plan.perSection.map(s => ({ sectionName: s.name, groupList: [] })),
        import: 'has_imported_questions',
        mainDepartmentUser: true,
        oldUpdatedAt: src.updatedAt,
        publishStatus: src.publishStatus,
        questions: plan.perSection.map(s => ({
          sectionName: s.name, questionList: s.selected.map(q => q.q_id)
        })),
        sections: plan.perSection.map(s => ({ name: s.name, duration: s.duration, additionalinfo: null })),
        visibility: src.visibility
      }

      let targetId
      if (isEdit) {
        // Straight PUT to the existing test — no create step, no isCloneConfirm.
        await api.updateTest(token, src.testId, basePayload)
        targetId = src.testId
        pushLog('Saved.')
      } else {
        const created = await api.createTest(token, { ...basePayload, isCloneConfirm: true })
        targetId = created.data
        if (!targetId) throw new Error('Create succeeded but returned no test id.')
        pushLog(`Created → ${targetId}. Finalising…`)
        await api.updateTest(token, targetId, basePayload)
        pushLog('Finalised.')
      }

      // Never trust a 200 alone — re-fetch and count what actually landed.
      const check = parseTestSections(await api.getQuestionsForTest(token, targetId))
      if (check.length === plan.total) pushLog(`Verified: ${check.length} question(s), as expected.`)
      else pushLog(`WARNING: got ${check.length} question(s), expected ${plan.total}. Check it in the portal.`)

      setDone({ name, id: targetId, got: check.length, expected: plan.total, edited: isEdit })
      toast(isEdit ? `Updated "${name}".` : `Cloned into "${name}".`, 'success')

      if (isEdit) {
        // The source has changed underneath us — its updatedAt is now stale,
        // and a second save with the old value could be rejected or clobber
        // someone else's edit. Force a fresh load rather than letting the
        // screen keep showing pre-edit state.
        setSrc(null); setTerm(''); setConfirmText('')
      }
    } catch (err) {
      pushLog(`FAILED: ${err.message}`)
      toast(err.message, 'error')
    } finally {
      setRunning(false)
    }
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-2xl font-bold mb-0.5 flex items-center gap-2">
            <Copy size={22} className="text-accent-pill" />
            {src ? src.testName : 'Clone Test'}
          </h1>
          <p className="text-sm text-muted">
            {src
              ? `${src.sections.reduce((n, s) => n + s.questions.length, 0)} question(s)` +
                (mode === 'edit' ? ' · editing this test in place' : ' · source is never modified')
              : 'Copy a test keeping only the questions you choose — or edit one in place.'}
          </p>
        </div>
        {src && (
          <button
            onClick={() => { setSrc(null); setTerm(''); setDone(null) }}
            className="flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg bg-panel bg-panel-hover text-muted"
          >
            <ArrowLeftCircle size={16} /> Different test
          </button>
        )}
      </div>

      {!src && (
        <TestSearchBox
          value={term} onChange={setTerm} onPick={openTest}
          label="Test name"
          placeholder="Type the test name…" busy={loading}
        />
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}

      <AnimatePresence>
        {src && (
          <motion.div key="body" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-4">
            {/* Mode: create a copy, or overwrite this test in place */}
            <div className="rounded-xl border border-theme bg-panel p-4 lift">
              <p className="text-xs font-semibold uppercase text-muted mb-2">What should happen</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {[
                  { id: 'clone', title: 'Clone into a new test', sub: 'The original is left completely untouched.' },
                  { id: 'edit', title: 'Edit this test in place', sub: 'Overwrites the original. Unlisted questions are removed.' }
                ].map(opt => {
                  const on = mode === opt.id
                  const danger = opt.id === 'edit'
                  return (
                    <motion.button
                      key={opt.id}
                      whileHover={{ y: -2 }} whileTap={{ scale: 0.99 }}
                      onClick={() => { setMode(opt.id); setConfirmText('') }}
                      className={`text-left rounded-xl border p-3 transition ${
                        on
                          ? (danger ? 'border-red-400/60 bg-red-500/10' : 'border-indigo-400/60 bg-accent-pill')
                          : 'border-theme bg-panel-hover'
                      }`}
                    >
                      <div className={`text-sm font-semibold flex items-center gap-1.5 ${
                        on ? (danger ? 'text-red-300' : 'text-accent-pill') : 'text-body-app'
                      }`}>
                        <span className={`w-3 h-3 rounded-full border shrink-0 flex items-center justify-center ${
                          on ? (danger ? 'border-red-400' : 'border-indigo-400') : 'border-white/25'
                        }`}>
                          {on && <span className={`w-1.5 h-1.5 rounded-full ${danger ? 'bg-red-400' : 'bg-indigo-400'}`} />}
                        </span>
                        {opt.title}
                      </div>
                      <div className="text-[11px] text-muted2 mt-1 ml-[18px]">{opt.sub}</div>
                    </motion.button>
                  )
                })}
              </div>
            </div>

            {/* New name (clone) or overwrite confirmation (edit) */}
            <AnimatePresence mode="wait">
              {mode === 'clone' ? (
                <motion.div
                  key="namecard"
                  initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                  className="rounded-xl border border-theme bg-panel p-4 overflow-hidden"
                >
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="text-xs text-muted">New test name</span>
                    <input
                      value={newName}
                      onChange={e => { nameEdited.current = true; setNewName(e.target.value); checkNameTaken(e.target.value) }}
                      placeholder="Suggesting a name…"
                      className="input"
                    />
                  </label>
                  <AnimatePresence>
                    {nameTaken && (
                      <motion.p
                        initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                        className="text-[11px] text-amber-400 mt-2"
                      >
                        A test with that exact name already exists — the portal may or may not allow duplicates.
                      </motion.p>
                    )}
                  </AnimatePresence>
                  <p className="text-[11px] text-muted2 mt-2">
                    Pre-filled with a unique suggestion — edit freely, or clear it and one is generated when you clone.
                  </p>
                </motion.div>
              ) : (
                <motion.div
                  key="confirmcard"
                  initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                  className="rounded-xl border border-red-500/40 bg-red-500/5 p-4 overflow-hidden"
                >
                  <p className="text-sm text-red-200 font-semibold mb-1">This overwrites the live test.</p>
                  <p className="text-xs text-red-200/80 mb-3">
                    "{src.testName}" will be saved with only the questions listed below. Every other question is
                    removed from it. There is no undo — if you are not sure, clone instead.
                  </p>
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="text-xs text-muted">Type the test name to confirm</span>
                    <input
                      value={confirmText}
                      onChange={e => setConfirmText(e.target.value)}
                      placeholder={src.testName}
                      className="input font-mono"
                    />
                  </label>
                  {confirmText && !editConfirmed && (
                    <p className="text-[11px] text-red-400 mt-2">Doesn't match yet.</p>
                  )}
                  {editConfirmed && (
                    <motion.p
                      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                      className="text-[11px] text-emerald-400 mt-2"
                    >
                      Confirmed — the overwrite button is now enabled.
                    </motion.p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Per-section pickers. Numbering restarts at Q1 in each section. */}
            {plan.perSection.map((sec, si) => (
              <motion.div
                key={sec.name}
                initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
                transition={{ delay: si * 0.06 }}
                className="rounded-xl border border-theme bg-panel p-4 lift"
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <b className="text-sm">{sec.name}</b>
                  <span className="text-xs text-muted2">
                    {sec.selected.length} of {sec.questions.length} kept
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 max-h-32 overflow-y-auto mb-3">
                  {sec.questions.map(q => {
                    const on = sec.selectedNums.has(q._qNum)
                    return (
                      <motion.span
                        key={q.q_id}
                        animate={{ scale: on ? 1.06 : 1 }}
                        transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                        title={stripHtml(q.question_data || '').slice(0, 140)}
                        className={`text-[10px] px-1.5 py-0.5 rounded cursor-default ${
                          on ? 'bg-accent-pill text-accent-pill' : 'bg-panel text-muted2'
                        }`}
                      >
                        Q{q._qNum}
                      </motion.span>
                    )
                  })}
                </div>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-xs text-muted">Numbers to keep from this section</span>
                  <input
                    value={keep[sec.name] || ''}
                    onChange={e => setKeep(k => ({ ...k, [sec.name]: e.target.value }))}
                    placeholder="e.g. 1, 4, 7-12 — blank keeps none"
                    className="input font-mono"
                  />
                </label>
              </motion.div>
            ))}

            {/* Problems / go */}
            <AnimatePresence mode="wait">
              {plan.problems.length > 0 ? (
                <motion.div
                  key="probs"
                  initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-xs text-red-200"
                >
                  <b>{plan.problems.length} thing(s) to fix:</b>
                  <ul className="mt-1.5 flex flex-col gap-1">
                    {plan.problems.map((p, i) => <li key={i}>• {p}</li>)}
                  </ul>
                </motion.div>
              ) : (
                <motion.div
                  key="ready"
                  initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200/90 flex gap-2"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <div>
                    {mode === 'edit' ? (
                      <><b>{plan.total} question(s)</b> will be kept in "{src.testName}".
                      Everything else is removed from the live test.</>
                    ) : (
                      <><b>{plan.total} question(s)</b> will be copied into a new test.
                      The source "{src.testName}" is not changed in any way.</>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-center gap-2 flex-wrap">
              <motion.button
                whileHover={{ scale: running ? 1 : 1.02 }} whileTap={{ scale: 0.97 }}
                onClick={runClone}
                disabled={running || !!plan.problems.length || !editConfirmed}
                className={`flex items-center gap-1.5 text-sm font-semibold px-5 py-2.5 rounded-lg hover:opacity-90 disabled:opacity-40 ${
                  mode === 'edit'
                    ? 'bg-gradient-to-r from-red-600 to-rose-600'
                    : 'bg-gradient-to-r from-orange-500 to-amber-500'
                }`}
              >
                {running ? <Loader2 size={15} className="animate-spin" /> : <PlayCircle size={15} />}
                {mode === 'edit'
                  ? `Overwrite with ${plan.total} question(s)`
                  : `Clone ${plan.total} question(s)`}
              </motion.button>
            </div>

            <AnimatePresence>
              {done && (
                <motion.div
                  key="done"
                  initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
                  className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm text-emerald-200 flex gap-2"
                >
                  <CheckCircle2 size={18} className="shrink-0 mt-0.5" />
                  <div>
                    <b>Done.</b> {done.edited ? 'Updated' : 'New test'} <b>{done.name}</b>
                    <span className="font-mono text-[11px] text-muted2"> ({done.id})</span> —
                    {' '}{done.got}/{done.expected} question(s) confirmed present.
                    {done.edited ? ' Reload it to keep editing.' : ' Source unchanged.'}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {log.length > 0 && (
              <div className="rounded-xl border border-theme bg-black/30 p-3 max-h-56 overflow-auto">
                <pre className="text-[11px] leading-relaxed whitespace-pre-wrap text-muted">{log.join('\n')}</pre>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
