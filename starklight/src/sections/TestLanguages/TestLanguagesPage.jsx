import { useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Languages, XCircle, AlertTriangle, ArrowLeftCircle,
  FileSpreadsheet, Star
} from 'lucide-react'
import { useApp } from '../../context/AppContext'
import { useToast } from '../../context/ToastContext'
import { api } from '../../lib/api'
import { stripHtml, parseTestSections, groupTestRowsBySection, languagesOf } from '../../lib/helpers'
import TestSearchBox from '../../components/TestSearchBox'

export default function TestLanguagesPage() {
  const { token } = useApp()
  const toast = useToast()

  const [term, setTerm] = useState('')
  const [loading, setLoading] = useState(false)
  const [test, setTest] = useState(null)   // { name, sections: [{name, questions}] }
  const [error, setError] = useState('')

  async function openTest(row) {
    const id = row.testId || row._id || row.test_id || row.id
    const name = row.testName || row.test_name || '(unnamed)'
    if (!id) { setError('That result has no usable test id.'); return }

    setLoading(true); setError('')
    try {
      const rows = parseTestSections(await api.getQuestionsForTest(token, id))
      if (!rows.length) { setError('No question data came back for that test.'); return }
      const order = Array.isArray(row.sections) ? row.sections.map(s => s.name) : null
      setTest({ name, sections: groupTestRowsBySection(rows, order) })
      setTerm(name)
      toast(`Loaded ${rows.length} question(s) from "${name}".`, 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // Tally across the whole test, plus a flag for whether the portal's own
  // enabled-language list was present at all (it isn't always returned).
  const summary = useMemo(() => {
    if (!test) return null
    const counts = {}
    let coding = 0, noSolution = 0, anyDeclared = false, gaps = 0
    for (const sec of test.sections) {
      for (const q of sec.questions) {
        const info = languagesOf(q)
        if (!info) continue
        coding++
        if (info.declared) anyDeclared = true
        if (!info.withSolutions.length) noSolution++
        info.withSolutions.forEach(l => { counts[l] = (counts[l] || 0) + 1 })
        gaps += info.missing.length
      }
    }
    return { counts, coding, noSolution, anyDeclared, gaps }
  }, [test])

  function exportCsv() {
    const lines = [['Section', 'Q#', 'Question', 'Type', 'Languages with solution', 'Best', 'Enabled but no solution'].join(',')]
    const cell = s => `"${String(s ?? '').replace(/"/g, '""')}"`
    for (const sec of test.sections) {
      for (const q of sec.questions) {
        const info = languagesOf(q)
        lines.push([
          cell(sec.name), cell('Q' + q._qNum),
          cell(stripHtml(q.question_data || '').slice(0, 120)),
          cell(q.question_type || ''),
          cell(info ? info.withSolutions.join(' | ') : ''),
          cell(info?.best || ''),
          cell(info ? info.missing.join(' | ') : '')
        ].join(','))
      }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
    a.download = `test_languages_${String(test.name).replace(/[^\w-]+/g, '_')}.csv`
    a.click(); URL.revokeObjectURL(a.href)
    toast('CSV downloaded.', 'success')
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-2xl font-bold mb-0.5 flex items-center gap-2">
            <Languages size={22} className="text-accent-pill" />
            {test ? test.name : 'Test Languages'}
          </h1>
          <p className="text-sm text-muted">
            {test
              ? `${test.sections.reduce((n, s) => n + s.questions.length, 0)} question(s) across ${test.sections.length} section(s)`
              : 'See which languages each coding question in a test actually has enabled.'}
          </p>
        </div>
        {test && (
          <div className="flex gap-2">
            <motion.button
              whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
              onClick={exportCsv}
              className="press-3d flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-green-600"
            >
              <FileSpreadsheet size={15} /> CSV
            </motion.button>
            <button
              onClick={() => { setTest(null); setTerm('') }}
              className="flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg bg-panel bg-panel-hover text-muted"
            >
              <ArrowLeftCircle size={16} /> Different test
            </button>
          </div>
        )}
      </div>

      {!test && (
        <TestSearchBox
          value={term} onChange={setTerm} onPick={openTest}
          label="Test name" placeholder="Type the test name…" busy={loading}
        />
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}

      <AnimatePresence>
        {test && summary && (
          <motion.div
            key="summary"
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            className="flex flex-col gap-4"
          >
            {/* Whole-test roll-up */}
            <div className="rounded-xl border border-theme bg-panel p-4">
              <p className="text-xs font-semibold uppercase text-muted mb-2">Languages used across this test</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.keys(summary.counts).length === 0 && (
                  <span className="text-xs text-muted2">No coding question has a solution.</span>
                )}
                {Object.keys(summary.counts).sort().map((l, i) => (
                  <motion.span
                    key={l}
                    initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: i * 0.03, type: 'spring', stiffness: 350 }}
                    className="text-xs px-2.5 py-1 rounded-full bg-accent-pill text-accent-pill"
                  >
                    {l} <span className="text-muted2">× {summary.counts[l]}</span>
                  </motion.span>
                ))}
              </div>
              <p className="text-[11px] text-muted2 mt-3">
                {summary.coding} coding question(s)
                {summary.noSolution > 0 && <> · <span className="text-red-400">{summary.noSolution} with no solution at all</span></>}
                {summary.gaps > 0 && <> · <span className="text-amber-400">{summary.gaps} enabled-but-empty language slot(s)</span></>}
              </p>
              <p className="text-[11px] text-muted2 mt-1.5">
                <Star size={10} className="inline text-emerald-400" /> marks the best solution. Built from the solutions
                actually written on each question
                {summary.anyDeclared
                  ? ', cross-checked against the portal’s enabled-language list — anything enabled with no solution behind it shows in red.'
                  : '. This response did not include the portal’s enabled-language list, so only languages with a written solution appear.'}
              </p>
            </div>

            {test.sections.map((sec, si) => (
              <motion.div
                key={sec.name}
                initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
                transition={{ delay: si * 0.06 }}
              >
                <h3 className="text-sm font-semibold mb-2">
                  📂 {sec.name} <span className="text-muted2 font-normal">({sec.questions.length})</span>
                </h3>
                <div className="rounded-xl border border-theme overflow-hidden lift">
                  <table className="w-full text-sm">
                    <thead className="bg-panel text-muted text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium" style={{ width: 54 }}>Q</th>
                        <th className="px-3 py-2 font-medium">Question</th>
                        <th className="px-3 py-2 font-medium" style={{ width: 300 }}>Languages enabled</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sec.questions.map((q, i) => {
                        const info = languagesOf(q)
                        return (
                          <motion.tr
                            key={q.q_id}
                            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                            transition={{ delay: Math.min(i, 12) * 0.02 }}
                            className="bg-panel-hover row-cue"
                          >
                            <td className="px-3 py-2 align-top font-mono text-[11px] text-muted2">Q{q._qNum}</td>
                            <td className="px-3 py-2 align-top text-xs text-body-app leading-snug">
                              {stripHtml(q.question_data || '').slice(0, 90)}…
                            </td>
                            <td className="px-3 py-2 align-top">
                              {!info ? (
                                <Chip cls="bg-panel text-muted2">{q.question_type || 'not a coding question'}</Chip>
                              ) : !info.withSolutions.length ? (
                                <Chip cls="bg-red-500/15 text-red-300" icon={XCircle}>no solution in any language</Chip>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {info.withSolutions.map(l => {
                                    const isBest = info.best && String(l).toLowerCase() === String(info.best).toLowerCase()
                                    return (
                                      <Chip key={l} cls={isBest ? 'bg-emerald-500/15 text-emerald-300' : 'bg-accent-pill text-accent-pill'}>
                                        {l}{isBest ? ' ★' : ''}
                                      </Chip>
                                    )
                                  })}
                                  {info.missing.map(l => (
                                    <Chip key={'m' + l} cls="bg-red-500/15 text-red-300" icon={AlertTriangle}>
                                      {l} — no solution
                                    </Chip>
                                  ))}
                                </div>
                              )}
                            </td>
                          </motion.tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </motion.div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

function Chip({ cls, icon: Icon, children }) {
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }}
      className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full ${cls}`}
    >
      {Icon && <Icon size={10} />}
      {children}
    </motion.span>
  )
}
