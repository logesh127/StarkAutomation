import { useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  FileUp, Search, Loader2, Copy, Download, CheckCircle2, XCircle, AlertTriangle,
  Upload, Square, RotateCcw, FileSpreadsheet, Code2, Type, ChevronDown
} from 'lucide-react'
import { useApp } from '../../context/AppContext'
import { useToast } from '../../context/ToastContext'
import { api, decodeJwtPayload } from '../../lib/api'
import { copyRich } from '../../lib/clipboard'
import {
  MCQ_MODES, SAMPLES, AI_PROMPTS, DIFFS, BLOOMS, BLOOM_LABELS,
  parseQuestions, buildPayload, locationOptions, pickCreatedBy, plainCompare,
  mergeTaxonomy, taxonomyChoices, firstUnder, shortId
} from '../../lib/mcqParser'

const PAGE_SIZE = 100
const MAX_PAGES = 20 // 2,000 questions is plenty for the topic lookup and duplicate check
const sleep = ms => new Promise(r => setTimeout(r, ms))
const ID_LABELS = { qb_id: 'question bank', subject_id: 'subject', topic_id: 'topic', sub_topic_id: 'sub-topic', createdBy: 'created by' }
const EMPTY_IDS = { qb_id: '', subject_id: '', topic_id: '', sub_topic_id: '', createdBy: '' }

// Everything worth keeping lives in AppContext (mcqState), so switching to
// another section and back does not lose pasted questions or upload results.
const INITIAL = {
  bankName: '', bank: null, locations: [], taxBanks: [], ids: EMPTY_IDS, creatorSource: '', existingKeys: {},
  mode: 'plain', codeMode: 'plain', defDiff: 'Medium', defBloom: 'Application', tags: '',
  text: '', checked: false, results: {}, delay: 400, dry: false
}

const STATUS = {
  ready: { label: 'Ready', cls: 'bg-accent-pill text-accent-pill' },
  invalid: { label: 'Blocked', cls: 'bg-red-500/15 text-red-300' },
  sending: { label: 'Sending…', cls: 'bg-amber-500/15 text-amber-300' },
  done: { label: 'Created', cls: 'bg-emerald-500/15 text-emerald-300' },
  checked: { label: 'Dry run OK', cls: 'bg-sky-500/15 text-sky-300' },
  failed: { label: 'Failed', cls: 'bg-red-500/15 text-red-300' },
  skipped: { label: 'Skipped', cls: 'bg-panel text-muted2' }
}

export default function McqUploaderPage() {
  const { token, deptIds, mcqState, setMcqState } = useApp()
  const toast = useToast()
  // Spread over INITIAL so state saved by an older version of this page (missing
  // newer fields such as taxBanks) still has every field.
  const s = useMemo(() => ({ ...INITIAL, ...mcqState }), [mcqState])
  const patch = p => setMcqState(prev => {
    const cur = { ...INITIAL, ...prev }
    return { ...cur, ...(typeof p === 'function' ? p(cur) : p) }
  })

  const [hits, setHits] = useState([])
  const [busy, setBusy] = useState(false)
  const [bankNote, setBankNote] = useState(null)
  const [capture, setCapture] = useState('')
  const [captureMsg, setCaptureMsg] = useState('')
  const [showIds, setShowIds] = useState(false)
  const [taxTerm, setTaxTerm] = useState('')
  const [taxHits, setTaxHits] = useState([])
  const [taxBusy, setTaxBusy] = useState(false)
  const [taxNote, setTaxNote] = useState(null)
  const [running, setRunning] = useState(false)
  const [upNote, setUpNote] = useState(null)
  const stopRef = useRef(false)
  const fileRef = useRef(null)

  // ================= bank =================
  async function findBank() {
    const name = s.bankName.trim()
    if (!name) { setBankNote({ kind: 'warn', text: 'Type the question bank name first.' }); return }
    setBusy(true); setHits([]); setBankNote({ text: 'Searching…' })
    try {
      const data = await api.searchQuestionBanks(token, {
        branch_id: 'all', department_id: deptIds, limit: 30, mainDepartmentUser: true, page: 1, visibility: 'All', search: name
      })
      const list = data?.results?.questionbanks || []
      if (!list.length) { setBankNote({ kind: 'err', text: `No bank matched "${name}".` }); return }
      const exact = list.filter(q => String(q.qb_name).trim().toLowerCase() === name.toLowerCase())
      if (exact.length === 1) { await openBank(exact[0]); return }
      setHits(list)
      setBankNote({ kind: 'warn', text: exact.length > 1 ? 'Several banks share that exact name. Pick the right one.' : `${list.length} match(es), none exact. Pick the bank you mean.` })
    } catch (e) {
      setBankNote({ kind: 'err', text: 'Search failed: ' + e.message })
    } finally { setBusy(false) }
  }

  // Every question in a bank, walking the pages (the endpoint is paginated).
  async function readBank(qb, onProgress) {
    let all = [], page = 1, reported = null
    while (page <= MAX_PAGES) {
      const data = await api.getQuestionsForQb(token, qb.qb_id, PAGE_SIZE, page)
      const r = data?.results || data || {}
      const batch = r.non_group_questions || r.questions || []
      if (reported === null && typeof r.count === 'number') reported = r.count
      all = all.concat(batch)
      onProgress?.(all.length, reported)
      if (batch.length < PAGE_SIZE) break
      if (reported !== null && all.length >= reported) break
      page++
    }
    const seen = new Set()
    return { all: all.filter(q => q?.q_id && !seen.has(q.q_id) && seen.add(q.q_id)), reported }
  }

  async function openBank(qb) {
    setBusy(true); setHits([])
    setBankNote({ text: `Reading questions already in "${qb.qb_name}"…` })
    try {
      const { all, reported } = await readBank(qb, (n, of) =>
        setBankNote({ text: `Reading "${qb.qb_name}": ${n}${of ? ' of ' + of : ''}` }))

      const locs = locationOptions(all)
      const who = pickCreatedBy(decodeJwtPayload(token), all)
      const keys = {}
      all.forEach(q => { const k = plainCompare(q.question_data); if (k) keys[k] = true })

      patch({
        bankName: qb.qb_name,
        bank: { qb_id: qb.qb_id, qb_name: qb.qb_name, count: all.length },
        locations: mergeTaxonomy([], locs, qb.qb_name), taxBanks: [qb.qb_name],
        ids: { qb_id: qb.qb_id, subject_id: locs[0]?.subject_id || '', topic_id: locs[0]?.topic_id || '',
               sub_topic_id: locs[0]?.sub_topic_id || '', createdBy: who.id },
        creatorSource: who.source, existingKeys: keys, results: {}
      })
      let text = `${qb.qb_name} has ${all.length} question(s).`
      let kind = 'ok'
      if (!locs.length) { kind = 'warn'; text += ' No topic details could be read from it — enter the IDs by hand below.'; setShowIds(true) }
      else if (locs.length > 1) { kind = 'warn'; text += ` Its questions sit under ${locs.length} topic combinations — check the dropdowns below.` }
      if (reported !== null && reported !== all.length) text += ` The portal reports ${reported} but ${all.length} were read.`
      setBankNote({ kind, text })
    } catch (e) {
      setBankNote({ kind: 'err', text: 'Could not read the bank: ' + e.message })
    } finally { setBusy(false) }
  }

  // ---- Subject -> Topic -> Sub-topic: picking a parent moves the children to
  // the most-used combination under it, so the three ids always belong together.
  function chooseSubject(id) {
    const l = firstUnder(s.locations, id)
    patch(prev => ({ ids: { ...prev.ids, subject_id: id, topic_id: l?.topic_id || '', sub_topic_id: l?.sub_topic_id || '' } }))
  }
  function chooseTopic(id) {
    const l = firstUnder(s.locations, s.ids.subject_id, id)
    patch(prev => ({ ids: { ...prev.ids, topic_id: id, sub_topic_id: l?.sub_topic_id || '' } }))
  }
  function chooseSubTopic(id) { patch(prev => ({ ids: { ...prev.ids, sub_topic_id: id } })) }

  // Load another bank ONLY to add its taxonomy to the dropdowns. The upload
  // target (qb_id), creator and duplicate check stay on the bank opened above.
  async function findTaxBank() {
    const name = taxTerm.trim(); if (!name) return
    setTaxBusy(true); setTaxHits([]); setTaxNote({ text: 'Searching…' })
    try {
      const data = await api.searchQuestionBanks(token, {
        branch_id: 'all', department_id: deptIds, limit: 30, mainDepartmentUser: true, page: 1, visibility: 'All', search: name
      })
      const list = data?.results?.questionbanks || []
      if (!list.length) { setTaxNote({ kind: 'err', text: `No bank matched "${name}".` }); return }
      setTaxHits(list); setTaxNote(null)
    } catch (e) { setTaxNote({ kind: 'err', text: 'Search failed: ' + e.message }) }
    finally { setTaxBusy(false) }
  }
  async function addTaxBank(qb) {
    setTaxBusy(true); setTaxHits([])
    try {
      const { all } = await readBank(qb, n => setTaxNote({ text: `Reading "${qb.qb_name}": ${n}` }))
      const locs = locationOptions(all)
      const before = s.locations.length
      const merged = mergeTaxonomy(s.locations, locs, qb.qb_name)
      patch(prev => ({ locations: mergeTaxonomy(prev.locations, locs, qb.qb_name),
        taxBanks: prev.taxBanks.includes(qb.qb_name) ? prev.taxBanks : [...prev.taxBanks, qb.qb_name] }))
      setTaxNote({ kind: locs.length ? 'ok' : 'warn',
        text: locs.length ? `Added ${merged.length - before} new combination(s) from "${qb.qb_name}".` : `"${qb.qb_name}" has no topic details to add.` })
      setTaxTerm('')
    } catch (e) { setTaxNote({ kind: 'err', text: 'Could not read that bank: ' + e.message }) }
    finally { setTaxBusy(false) }
  }
  function setId(k, v) {
    patch(prev => ({ ids: { ...prev.ids, [k]: v }, ...(k === 'createdBy' ? { creatorSource: 'what you typed' } : {}) }))
  }
  function applyCapture() {
    try {
      const j = JSON.parse(capture)
      const next = { ...s.ids }
      let n = 0
      Object.keys(EMPTY_IDS).forEach(k => { if (j[k]) { next[k] = j[k]; n++ } })
      patch(prev => ({
        ids: next, creatorSource: 'the pasted payload',
        bank: prev.bank || (next.qb_id ? { qb_id: next.qb_id, qb_name: prev.bankName || 'Question bank', count: 0 } : null)
      }))
      setCaptureMsg(`${n} of 5 IDs filled.`)
    } catch { setCaptureMsg('That is not valid JSON.') }
  }

  const choices = useMemo(() => taxonomyChoices(s.locations, s.ids), [s.locations, s.ids])

  // ================= questions =================
  const missing = Object.keys(ID_LABELS).filter(k => !String(s.ids[k] || '').trim()).map(k => ID_LABELS[k])

  const rows = useMemo(() => {
    if (!s.checked) return []
    const ctx = { ...s.ids, mode: s.mode, codeMode: s.codeMode, defaultDifficulty: s.defDiff, defaultBloom: s.defBloom, tags: s.tags }
    const seen = {}
    return parseQuestions(s.text).map((q, i) => {
      const b = buildPayload(q, ctx)
      const key = b.stem.toLowerCase() + '|' + q.options.map(o => o.text.toLowerCase()).join('|')
      if (seen[key] !== undefined) b.warnings.push('Same as question ' + seen[key]); else seen[key] = q.num
      if (s.existingKeys[plainCompare(b.payload.question_data)]) b.warnings.push('Already in this bank')
      const base = b.errors.length ? 'invalid' : 'ready'
      const r = s.results[i]
      return { i, num: q.num, q, ...b, base, status: r ? r.status : base, msg: r?.msg || '', qid: r?.qid || '' }
    })
  }, [s.checked, s.text, s.ids, s.mode, s.codeMode, s.defDiff, s.defBloom, s.tags, s.existingKeys, s.results])

  const setText = v => patch({ text: v, checked: false, results: {} })
  const setMode = m => patch({ mode: m, results: {} })
  function check() {
    if (!s.text.trim()) { toast('Paste or load some questions first.', 'info'); return }
    setUpNote(null); patch({ checked: true, results: {} })
  }
  function loadFile(e) {
    const f = e.target.files?.[0]; if (!f) return
    const reader = new FileReader()
    reader.onload = () => { patch({ text: String(reader.result || ''), checked: true, results: {} }); toast(`Loaded ${f.name}.`, 'success') }
    reader.readAsText(f)
    e.target.value = ''
  }
  function downloadText(name, text, type = 'text/plain') {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type }))
    a.download = name; a.click(); URL.revokeObjectURL(a.href)
  }
  async function copyPrompt() {
    const ok = await copyRich(null, AI_PROMPTS[s.mode])
    toast(ok ? 'AI prompt copied.' : 'Could not copy.', ok ? 'success' : 'error')
  }

  const ready = rows.filter(r => r.base === 'ready')
  const dist = [0, 0, 0, 0]
  rows.forEach(r => { if (r.correct >= 0 && r.correct < 4) dist[r.correct]++ })
  const withCode = rows.filter(r => r.hasCode).length

  // ================= upload =================
  const setRes = (i, p) => patch(prev => ({ results: { ...prev.results, [i]: { ...(prev.results[i] || {}), ...p } } }))

  async function run(list) {
    if (!s.dry && missing.length) { setUpNote({ kind: 'err', text: `Missing: ${missing.join(', ')}. Find the bank first.` }); return }
    if (!list.length) { setUpNote({ kind: 'warn', text: 'Nothing to send.' }); return }
    stopRef.current = false
    setRunning(true); setUpNote(null)
    const wait = Math.max(0, parseInt(s.delay, 10) || 0)
    let ok = 0, bad = 0
    for (const row of list) {
      if (stopRef.current) { setRes(row.i, { status: 'skipped', msg: 'Stopped' }); continue }
      setRes(row.i, { status: 'sending', msg: '' })
      if (s.dry) { setRes(row.i, { status: 'checked', msg: 'Dry run, nothing sent' }); ok++ }
      else {
        try {
          const data = await api.createMcq(token, row.payload)
          if (data?.success === false) throw new Error(data.message || 'The portal did not confirm creation')
          setRes(row.i, { status: 'done', qid: data?.q_id || '', msg: data?.q_id ? `q_id ${data.q_id}` : 'Created' }); ok++
        } catch (e) {
          bad++
          const authProblem = /HTTP 40[13]/.test(e.message)
          setRes(row.i, { status: 'failed', msg: e.message + (authProblem ? ' — token expired or not allowed' : '') })
          if (authProblem) stopRef.current = true // bad token: do not send it for every question
        }
      }
      if (wait) await sleep(wait)
    }
    setRunning(false)
    setUpNote({ kind: bad ? 'warn' : 'ok', text: `${ok} ${s.dry ? 'checked' : 'created'}, ${bad} failed${!s.dry && ok && s.bank ? ' in ' + s.bank.qb_name : ''}.` })
    if (!s.dry && ok) toast(`${ok} MCQ(s) created.`, 'success')
  }

  const toSend = rows.filter(r => r.base === 'ready' && r.status !== 'done')
  const failed = rows.filter(r => r.status === 'failed' || r.status === 'skipped')

  function exportLog() {
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [['#', 'Question', 'Correct', 'Status', 'q_id', 'Message', 'Warnings'].join(',')]
    rows.forEach(r => lines.push([r.num, cell(r.stem.slice(0, 150)), 'ABCDEF'[r.correct] || '', r.status, r.qid,
      cell(r.msg || r.errors.join('; ')), cell(r.warnings.join('; '))].join(',')))
    downloadText(`mcq_upload_${String(s.bank?.qb_name || 'log').replace(/[^\w-]+/g, '_')}.csv`, lines.join('\n'), 'text/csv')
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold mb-0.5 flex items-center gap-2">
          <FileUp size={22} className="text-accent-pill" /> MCQ Uploader
        </h1>
        <p className="text-sm text-muted">
          Create single-answer MCQs in a question bank from numbered plain text — with or without a code snippet.
        </p>
      </div>

      {/* ---------- 1. Bank ---------- */}
      <Panel step="1" title="Question bank">
        <div className="flex gap-2">
          <input
            className="input" placeholder="Exact question bank name…" value={s.bankName}
            onChange={e => patch({ bankName: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') findBank() }}
          />
          <button onClick={findBank} disabled={busy}
            className="press-3d shrink-0 flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-lg bg-gradient-to-r from-indigo-600 to-blue-600 text-white disabled:opacity-50">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />} Find bank
          </button>
        </div>
        <Note note={bankNote} />
        {hits.length > 0 && (
          <div className="rounded-lg border border-theme max-h-60 overflow-auto">
            {hits.map(h => (
              <button key={h.qb_id} onClick={() => openBank(h)}
                className="w-full text-left px-3 py-2 text-sm bg-panel-hover border-b border-theme last:border-0 flex justify-between gap-3">
                <span>{h.qb_name}</span>
                <span className="text-muted2 text-xs">{h.questionCount ?? h.question_count ?? ''}</span>
              </button>
            ))}
          </div>
        )}

        {s.bank && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-xs text-muted">File the new questions under</p>
            <div className="grid sm:grid-cols-3 gap-2">
              <TaxSelect label="Subject" value={s.ids.subject_id} options={choices.subjects} onChange={chooseSubject} />
              <TaxSelect label="Topic" value={s.ids.topic_id} options={choices.topics} onChange={chooseTopic} />
              <TaxSelect label="Sub-topic" value={s.ids.sub_topic_id} options={choices.subTopics} onChange={chooseSubTopic} />
            </div>
            <p className="text-[11px] text-muted2">
              Choices come from {s.locations.length} subject/topic/sub-topic combination(s) used by questions in{' '}
              {s.taxBanks.length ? s.taxBanks.map(n => `"${n}"`).join(', ') : 'the opened bank'}. Names show where the portal sends them; otherwise a short id.
            </p>
            <div className="flex gap-2">
              <input className="input" placeholder="Add choices from another bank…" value={taxTerm}
                onChange={e => setTaxTerm(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') findTaxBank() }} />
              <button onClick={findTaxBank} disabled={taxBusy}
                className="shrink-0 flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg bg-panel bg-panel-hover text-muted hover-strong border border-theme disabled:opacity-50">
                {taxBusy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} Add bank
              </button>
            </div>
            <Note note={taxNote} />
            {taxHits.length > 0 && (
              <div className="rounded-lg border border-theme max-h-48 overflow-auto">
                {taxHits.map(h => (
                  <button key={h.qb_id} onClick={() => addTaxBank(h)}
                    className="w-full text-left px-3 py-2 text-sm bg-panel-hover border-b border-theme last:border-0">{h.qb_name}</button>
                ))}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
              <Kv k="Upload to" v={s.bank.qb_name} />
              <Kv k="Created by" v={s.ids.createdBy ? `${short(s.ids.createdBy)} (from ${s.creatorSource})` : '—'} />
            </div>
          </div>
        )}

        <button onClick={() => setShowIds(v => !v)} className="self-start text-xs text-muted hover-strong flex items-center gap-1">
          <ChevronDown size={13} className={showIds ? 'rotate-180 transition' : 'transition'} /> Edit or enter the IDs by hand
        </button>
        {showIds && (
          <div className="flex flex-col gap-2">
            <div className="grid sm:grid-cols-2 gap-2">
              {Object.keys(ID_LABELS).map(k => (
                <label key={k} className="flex flex-col gap-1 text-xs text-muted">
                  {ID_LABELS[k]}
                  <input className="input font-mono text-xs" value={s.ids[k]} onChange={e => setId(k, e.target.value.trim())} />
                </label>
              ))}
            </div>
            <p className="text-xs text-muted2">
              Empty bank? Create one question by hand in the portal, copy its request payload from the Network tab, and paste it here.
            </p>
            <textarea className="input font-mono text-xs" rows={3} placeholder='{"qb_id": "...", "subject_id": "...", ...}'
              value={capture} onChange={e => setCapture(e.target.value)} />
            <div className="flex items-center gap-2">
              <button onClick={applyCapture} className="text-xs px-3 py-1.5 rounded-lg bg-panel bg-panel-hover">Fill IDs from payload</button>
              {captureMsg && <span className="text-xs text-muted">{captureMsg}</span>}
            </div>
          </div>
        )}
      </Panel>

      {/* ---------- 2. Questions ---------- */}
      <Panel step="2" title="Questions">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-theme overflow-hidden">
            {Object.entries(MCQ_MODES).map(([k, m]) => (
              <button key={k} onClick={() => setMode(k)} title={m.hint}
                className={`flex items-center gap-1.5 text-sm px-3 py-1.5 ${s.mode === k ? 'bg-accent-pill text-accent-pill font-semibold' : 'text-muted bg-panel-hover'}`}>
                {k === 'plain' ? <Type size={14} /> : <Code2 size={14} />} {m.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted2">{MCQ_MODES[s.mode].hint}</span>
        </div>

        <div className="grid sm:grid-cols-4 gap-2">
          <Field label="Default difficulty">
            <select className="input" value={s.defDiff} onChange={e => patch({ defDiff: e.target.value })}>
              {DIFFS.map(d => <option key={d}>{d}</option>)}
            </select>
          </Field>
          <Field label="Default Bloom level">
            <select className="input" value={s.defBloom} onChange={e => patch({ defBloom: e.target.value })}>
              {BLOOMS.map(d => <option key={d} value={d}>{d} ({BLOOM_LABELS[d]})</option>)}
            </select>
          </Field>
          <Field label="Tags for every question">
            <input className="input" placeholder="tag one; tag two" value={s.tags} onChange={e => patch({ tags: e.target.value })} />
          </Field>
          {s.mode === 'code' && (
            <Field label="Code stored as">
              <select className="input" value={s.codeMode} onChange={e => patch({ codeMode: e.target.value })}>
                <option value="plain">Plain spaces and new lines</option>
                <option value="escaped">With &lt; &gt; &amp; as entities</option>
              </select>
            </Field>
          )}
        </div>

        <textarea
          className="input font-mono text-xs leading-relaxed" rows={14} spellCheck={false}
          placeholder={SAMPLES[s.mode].split('\n').slice(0, 8).join('\n') + '\n…'}
          value={s.text} onChange={e => setText(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <button onClick={check}
            className="press-3d flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-lg bg-gradient-to-r from-indigo-600 to-blue-600 text-white">
            <CheckCircle2 size={15} /> Read and check
          </button>
          <SmallBtn icon={FileUp} onClick={() => fileRef.current?.click()}>Load .txt</SmallBtn>
          <SmallBtn icon={Copy} onClick={copyPrompt}>Copy AI prompt</SmallBtn>
          <SmallBtn icon={Download} onClick={() => downloadText(`mcq_template_${s.mode === 'plain' ? 'no_code' : 'with_code'}.txt`, SAMPLES[s.mode])}>
            Download template
          </SmallBtn>
          <input ref={fileRef} type="file" accept=".txt,text/plain" className="hidden" onChange={loadFile} />
        </div>
        {s.checked && (
          <Note note={!rows.length
            ? { kind: 'err', text: 'Nothing found. Each question must start with a number like "1."' }
            : { kind: ready.length === rows.length ? 'ok' : ready.length ? 'warn' : 'err',
                text: `${ready.length} of ${rows.length} ready. Correct answers A/B/C/D: ${dist.join(' / ')}.` +
                  (s.mode === 'code' ? ` ${withCode} with code.` : '') +
                  (missing.length ? ` Still needed: ${missing.join(', ')}.` : '') }}
          />
        )}
      </Panel>

      {/* ---------- 3. Review and upload ---------- */}
      {rows.length > 0 && (
        <Panel step="3" title="Review and upload">
          <div className="rounded-xl border border-theme overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-panel text-muted text-left">
                <tr>
                  <th className="px-3 py-2 font-medium" style={{ width: 48 }}>#</th>
                  <th className="px-3 py-2 font-medium">Question</th>
                  <th className="px-3 py-2 font-medium" style={{ width: 90 }}>Answer</th>
                  <th className="px-3 py-2 font-medium" style={{ width: 280 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.i} className="bg-panel-hover row-cue border-t border-theme align-top">
                    <td className="px-3 py-2 font-mono text-[11px] text-muted2">{r.num}</td>
                    <td className="px-3 py-2 text-xs">
                      <details>
                        <summary className="cursor-pointer text-body-app">
                          {r.stem.slice(0, 140) || <em className="text-muted2">(no text)</em>}
                          {r.hasCode && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-panel text-muted2">code</span>}
                        </summary>
                        <div className="mt-2 flex flex-col gap-1.5">
                          {r.q.parts.filter(p => p.type === 'code').map((p, k) => (
                            <pre key={k} className="rich-html text-[11px] p-2 rounded bg-panel overflow-auto">{p.code}</pre>
                          ))}
                          <ol className="list-[upper-alpha] pl-5">
                            {r.q.options.map((o, k) => (
                              <li key={k} className={k === r.correct ? 'text-emerald-300 font-semibold' : 'text-muted'}>{o.text}</li>
                            ))}
                          </ol>
                          {r.q.explanation && <p className="text-muted2">Explanation: {r.q.explanation}</p>}
                          <p className="text-muted2">{r.diff} · {r.bloom} · tags: {r.payload.tags.filter(Boolean).join(', ') || '—'}</p>
                        </div>
                      </details>
                    </td>
                    <td className="px-3 py-2 text-xs font-semibold">{'ABCDEF'[r.correct] || '—'}</td>
                    <td className="px-3 py-2 text-xs">
                      <span className={`inline-block text-[10px] px-2 py-0.5 rounded-full ${STATUS[r.status]?.cls}`}>{STATUS[r.status]?.label}</span>
                      {(r.msg || r.errors.length > 0) && (
                        <p className={`mt-1 ${r.status === 'done' || r.status === 'checked' ? 'text-muted2' : 'text-red-300'}`}>{r.msg || r.errors.join('; ')}</p>
                      )}
                      {r.warnings.length > 0 && (
                        <p className="mt-1 text-amber-300 flex gap-1"><AlertTriangle size={11} className="shrink-0 mt-0.5" />{r.warnings.join('; ')}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!running ? (
              <motion.button whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} onClick={() => run(toSend)} disabled={!toSend.length}
                className="press-3d flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-green-600 text-white disabled:opacity-40">
                <Upload size={15} /> {s.dry ? 'Dry run' : 'Upload'} {toSend.length} question(s)
              </motion.button>
            ) : (
              <button onClick={() => { stopRef.current = true }}
                className="flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-lg bg-red-500/20 text-red-300">
                <Square size={14} /> Stop
              </button>
            )}
            {!running && failed.length > 0 && (
              <SmallBtn icon={RotateCcw} onClick={() => run(failed.filter(r => r.base === 'ready'))}>Retry {failed.length} failed</SmallBtn>
            )}
            <label className="flex items-center gap-1.5 text-sm text-muted">
              <input type="checkbox" checked={s.dry} onChange={e => patch({ dry: e.target.checked })} /> Dry run (send nothing)
            </label>
            <label className="flex items-center gap-1.5 text-sm text-muted">
              Delay
              <input type="number" min="0" step="100" className="input !w-24" value={s.delay} onChange={e => patch({ delay: e.target.value })} /> ms
            </label>
            <SmallBtn icon={FileSpreadsheet} onClick={exportLog}>Result log (CSV)</SmallBtn>
          </div>
          <Note note={upNote} />
        </Panel>
      )}
    </motion.div>
  )
}

function short(id) { return shortId(id) || '—' }

// One taxonomy dropdown. An id typed by hand (or from a pasted payload) that
// is not among the choices still shows, as "(entered by hand)".
function TaxSelect({ label, value, options, onChange }) {
  const known = options.some(o => o.id === value)
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <select className="input" value={value || ''} onChange={e => onChange(e.target.value)} disabled={!options.length && !value}>
        {!value && <option value="">{options.length ? 'Choose…' : 'Nothing to choose'}</option>}
        {value && !known && <option value={value}>{shortId(value)} (entered by hand)</option>}
        {options.map(o => <option key={o.id} value={o.id}>{o.label} — {o.count} q</option>)}
      </select>
    </label>
  )
}

function Panel({ step, title, children }) {
  return (
    <section className="rounded-xl border border-theme bg-panel p-4 flex flex-col gap-3">
      <h2 className="text-sm font-semibold flex items-center gap-2">
        <span className="w-5 h-5 rounded-full bg-accent-pill text-accent-pill text-[11px] flex items-center justify-center">{step}</span>
        {title}
      </h2>
      {children}
    </section>
  )
}
function Field({ label, children }) {
  return <label className="flex flex-col gap-1 text-xs text-muted">{label}{children}</label>
}
function Kv({ k, v }) {
  return <div className="flex gap-2"><span className="text-muted2 w-20 shrink-0">{k}</span><span className="text-body-app break-all">{v}</span></div>
}
function SmallBtn({ icon: Icon, onClick, children }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg bg-panel bg-panel-hover text-muted hover-strong border border-theme">
      <Icon size={14} /> {children}
    </button>
  )
}
function Note({ note }) {
  if (!note) return null
  const tone = { ok: 'text-emerald-300', warn: 'text-amber-300', err: 'text-red-400' }[note.kind] || 'text-muted'
  const Icon = { ok: CheckCircle2, warn: AlertTriangle, err: XCircle }[note.kind]
  return <p className={`text-sm flex items-start gap-1.5 ${tone}`}>{Icon && <Icon size={14} className="shrink-0 mt-0.5" />}{note.text}</p>
}
