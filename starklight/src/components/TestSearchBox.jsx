import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Search, Loader2, FileText } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { api } from '../lib/api'
import SkeletonRows from './SkeletonRows'

/**
 * Search tests by name and pick one.
 *
 * Resolution is automatic when unambiguous — an exact name match, or a single
 * result, is opened without making you click. The result list only appears
 * when there is genuine ambiguity, because silently guessing which of several
 * similarly-named tests you meant would be worse than one extra click.
 *
 * onPick(row) receives the raw search row, which is the FULL test object
 * (sections, branches, questions-by-section, testId, updatedAt) — confirmed
 * from a live capture — so callers need no second metadata lookup.
 */
export default function TestSearchBox({ value, onChange, onPick, label, placeholder, busy }) {
  const { token, deptIds } = useApp()
  const [hits, setHits] = useState([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')

  const nameOf = t => t.testName || t.test_name || t.t_name || t.name || '(unnamed)'

  async function runSearch() {
    setError('')
    if (!token) { setError('Paste an access token first.'); return }
    const term = (value || '').trim()
    if (!term) { setError('Type a test name first.'); return }

    setSearching(true)
    setHits([])
    try {
      const data = await api.searchTests(token, {
        branch_id: 'All', department_id: deptIds, limit: 25,
        mainDepartmentUser: true, page: 1, search: term
      })
      const r = data.results || data.data || data
      const rows = Array.isArray(r) ? r
        : Array.isArray(r?.tests) ? r.tests
        : Array.isArray(r?.testList) ? r.testList
        : Array.isArray(r?.data) ? r.data : []

      if (!rows.length) { setError(`No tests matched "${term}".`); return }

      const exact = rows.filter(t => nameOf(t).trim().toLowerCase() === term.toLowerCase())
      if (exact.length === 1) { onPick(exact[0]); return }
      if (rows.length === 1) { onPick(rows[0]); return }
      setHits(rows) // genuinely ambiguous — let the person choose
    } catch (err) {
      setError(err.message)
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-theme bg-panel p-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted">{label || 'Test name'}</span>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted2 pointer-events-none" />
              <input
                value={value}
                onChange={e => { onChange(e.target.value); setHits([]); setError('') }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); runSearch() } }}
                placeholder={placeholder || 'Type the test name…'}
                className="input"
                style={{ paddingLeft: '2.25rem' }}
              />
            </div>
            <motion.button
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              onClick={runSearch}
              disabled={searching || busy}
              className="px-4 py-2.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-sm font-semibold disabled:opacity-50 shrink-0"
            >
              {searching || busy ? <Loader2 size={16} className="animate-spin" /> : 'Find'}
            </motion.button>
          </div>
        </label>
        <p className="text-[11px] text-muted2 mt-2">
          Opens automatically when the name is unambiguous — you only pick from a list if several tests match.
        </p>
      </div>

      <AnimatePresence>
        {error && (
          <motion.p
            key="err"
            initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="text-sm text-red-400"
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      {searching && !hits.length && <SkeletonRows />}

      <AnimatePresence>
        {hits.length > 0 && (
          <motion.div
            key="hits"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="rounded-xl border border-theme overflow-hidden"
          >
            <p className="text-[11px] text-muted2 px-3 py-2 bg-panel">Several tests match — pick one:</p>
            <table className="w-full text-sm">
              <tbody>
                {hits.map((t, i) => (
                  <motion.tr
                    key={t.testId || i}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: Math.min(i, 8) * 0.03 }}
                    className="bg-panel-hover"
                  >
                    <td className="px-4 py-2.5 flex items-center gap-2">
                      <FileText size={13} className="text-muted2 shrink-0" />
                      {nameOf(t)}
                    </td>
                    <td className="px-4 py-2.5 text-muted2" style={{ width: 160 }}>
                      {t.testType || t.test_type || ''}
                    </td>
                    <td className="px-4 py-2.5 text-right" style={{ width: 100 }}>
                      <motion.button
                        whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}
                        onClick={() => { setHits([]); onPick(t) }}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-accent-pill text-accent-pill"
                      >
                        Open
                      </motion.button>
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
