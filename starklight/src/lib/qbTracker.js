// QB Tracker: list the question banks a person created, with question counts.
// Pure helpers (tested by scripts/qb-tracker.test.mjs).
//
// Request shape CONFIRMED from a live capture of the portal's own bank filter
// (POST /api/v2/questionbanks):
//   { branch_id: 'all', page, limit, visibility: 'All', mainDepartmentUser: true,
//     department_id: [...], search: 'cod',
//     createdBy: '<user id>',
//     createdAt: '["2026-11-30T18:30:00.000Z","2026-12-30T18:30:00.000Z"]' }  <- a JSON *string*
// Response: { results: { count, questionbanks: [{ qb_id, qb_name, questionCount,
//   createdBy: '<display name>', user_id, createdAt, ... }] } }
// Note createdBy is an ID in the request but a NAME in the response.

import { departmentsOfQb } from './helpers.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Local calendar dates (YYYY-MM-DD) -> the portal's createdAt string. Both days
// are inclusive: the end is midnight at the START of the day after `to`, which
// is how the portal's own picker produced its range (IST midnight = 18:30Z).
export function dateRangeParam(from, to) {
  if (!from && !to) return undefined
  const start = from ? new Date(from + 'T00:00:00') : new Date('2000-01-01T00:00:00')
  const end = to ? new Date(to + 'T00:00:00') : new Date()
  if (to) end.setDate(end.getDate() + 1)
  return JSON.stringify([start.toISOString(), end.toISOString()])
}

export function bankFilterBody({ createdBy, search, from, to, page = 1, limit = 100, deptIds = [] }) {
  const body = {
    branch_id: 'all', page, limit, visibility: 'All', mainDepartmentUser: true,
    department_id: deptIds
  }
  // The portal rejects an empty search (HTTP 400: "search" is not allowed to be
  // empty), so it is sent only when there is text.
  if (String(search || '').trim()) body.search = String(search).trim()
  if (createdBy) body.createdBy = createdBy
  const range = dateRangeParam(from, to)
  if (range) body.createdAt = range
  return body
}

// IDs typed one per line or separated by commas/spaces; bad ones reported.
export function parseUserIds(text) {
  const parts = String(text || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
  const ids = [], bad = []
  parts.forEach(p => {
    if (!UUID_RE.test(p)) bad.push(p)
    else if (!ids.includes(p.toLowerCase())) ids.push(p.toLowerCase())
  })
  return { ids, bad }
}

export function normaliseBank(qb) {
  return {
    qb_id: qb.qb_id,
    name: String(qb.qb_name ?? '').trim(),
    count: Number(qb.questionCount ?? qb.question_count ?? 0) || 0,
    // createdBy is normally the display NAME here; if a response ever carries
    // the id there instead, it is used as the id and not shown as a name.
    creator: typeof qb.createdBy === 'string' && !UUID_RE.test(qb.createdBy) ? qb.createdBy : (qb.createdByName || qb.user_name || ''),
    user_id: qb.user_id || qb.userId || qb.created_by_id || (UUID_RE.test(String(qb.createdBy || '')) ? qb.createdBy : ''),
    // What a rename must send back unchanged (singleUpdate replaces the settings).
    edit: editableSettings(qb),
    createdAt: qb.createdAt || ''
  }
}

// Tabs separate columns in Excel and Google Sheets. Tabs and new lines inside a
// bank name would break the row, so they become spaces.
const cell = v => String(v ?? '').replace(/[\t\r\n]+/g, ' ')

export function toTsv(rows, { header = true, creator = false } = {}) {
  const lines = []
  if (header) lines.push(['QB Name', 'Count', ...(creator ? ['Created by'] : [])].join('\t'))
  rows.forEach(r => lines.push([cell(r.name), r.count, ...(creator ? [cell(r.creator)] : [])].join('\t')))
  return lines.join('\r\n')
}

// The same rows as an HTML table: Excel reads this from the clipboard first,
// so the count lands as a number in its own column.
export function toHtmlTable(rows, { creator = false } = {}) {
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const head = '<tr><th>QB Name</th><th>Count</th>' + (creator ? '<th>Created by</th>' : '') + '</tr>'
  const body = rows.map(r => '<tr><td>' + esc(r.name) + '</td><td>' + r.count + '</td>' +
    (creator ? '<td>' + esc(r.creator) + '</td>' : '') + '</tr>').join('')
  return '<table>' + head + body + '</table>'
}

// People who created banks, read from the banks themselves: each bank carries
// its creator's user_id and display name (createdBy). No separate user-list
// endpoint is needed (none was captured).
// One key per creator: their user_id, or — when a bank has no id — their name,
// so a response without ids still yields a usable creator list.
export function personKey(b) {
  const id = String(b.user_id || '').toLowerCase()
  if (id) return id
  const name = String(b.creator || (typeof b.createdBy === 'string' ? b.createdBy : '') || '').trim().toLowerCase()
  return name ? 'name:' + name : ''
}

export function collectPeople(banks) {
  const m = new Map()
  ;(banks || []).forEach(b => {
    const id = personKey(b)
    if (!id) return
    const p = m.get(id) || { id, name: '', banks: 0, questions: 0 }
    p.banks++
    p.questions += Number(b.questionCount ?? b.count ?? 0) || 0
    const name = String(typeof b.createdBy === 'string' && !UUID_RE.test(b.createdBy) ? b.createdBy : (b.creator || '')).trim()
    if (!p.name && name) p.name = name
    m.set(id, p)
  })
  return [...m.values()].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id))
}

// ---------------- dates ----------------
const pad = n => String(n).padStart(2, '0')
export function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }

// '2026-12-01' or an ISO time -> '01/12/2026' (day first, as in Excel here).
export function formatDate(v) {
  if (!v) return ''
  const s = String(v)
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00') : new Date(s)
  if (isNaN(d)) return ''
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear()
}

// Quick ranges, as local YYYY-MM-DD pairs. Both ends inclusive.
export function datePresets(today = new Date()) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
  const som = new Date(t.getFullYear(), t.getMonth(), 1)
  const lmStart = new Date(t.getFullYear(), t.getMonth() - 1, 1)
  const lmEnd = new Date(t.getFullYear(), t.getMonth(), 0)
  return [
    { label: 'Today', from: ymd(t), to: ymd(t) },
    { label: 'Yesterday', from: ymd(add(t, -1)), to: ymd(add(t, -1)) },
    { label: 'Last 7 days', from: ymd(add(t, -6)), to: ymd(t) },
    { label: 'Last 30 days', from: ymd(add(t, -29)), to: ymd(t) },
    { label: 'This month', from: ymd(som), to: ymd(t) },
    { label: 'Last month', from: ymd(lmStart), to: ymd(lmEnd) },
    { label: 'This year', from: ymd(new Date(t.getFullYear(), 0, 1)), to: ymd(t) },
    { label: 'Any date', from: '', to: '' }
  ]
}

export function filterRows(rows, { text = '', min = '', max = '', sort = 'name' } = {}) {
  const t = text.trim().toLowerCase()
  const lo = min === '' ? -Infinity : Number(min)
  const hi = max === '' ? Infinity : Number(max)
  const out = rows.filter(r => (!t || r.name.toLowerCase().includes(t) || r.creator.toLowerCase().includes(t)) &&
    r.count >= lo && r.count <= hi)
  const by = {
    name: (a, b) => a.name.localeCompare(b.name),
    countDesc: (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    countAsc: (a, b) => a.count - b.count || a.name.localeCompare(b.name),
    newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))
  }[sort] || (() => 0)
  return out.sort(by)
}

// ---------------- rename / delete ----------------
// The bank's current settings, from the listing. history[0] is the last saved
// settings payload (same shape singleUpdate takes), so it is preferred.
export function editableSettings(qb) {
  const h = (Array.isArray(qb?.history) && qb.history[0]) || {}
  const tags = Array.isArray(h.tags) ? h.tags : (Array.isArray(qb?.tags) ? qb.tags : [])
  return {
    b_d_id: departmentsOfQb(qb) || null,
    visibility: qb?.visibility || h.visibility || '',
    tags,
    price: qb?.price ?? h.price ?? 0,
    qb_code: qb?.qb_code ?? null,
    qb_description: qb?.qb_description ?? null,
    updatedAt: qb?.updatedAt || ''
  }
}

// Body for POST /api/qb/rename/:qb_id. Same fields as the portal's own save;
// only qb_name changes. Returns { body } or { error } when it is not safe.
export function renameBody(bank, newName) {
  const name = String(newName || '').trim()
  if (!name) return { error: 'The name is empty.' }
  if (name === bank.name) return { error: 'The name is unchanged.' }
  const e = bank.edit || {}
  if (!Array.isArray(e.b_d_id) || !e.b_d_id.length) return { error: 'This bank\'s departments are unknown, so it cannot be renamed safely here.' }
  if (!e.visibility) return { error: 'This bank\'s visibility is unknown, so it cannot be renamed safely here.' }
  return {
    body: {
      qb_name: name, qb_code: e.qb_code ?? null, qb_description: e.qb_description ?? null,
      tags: e.tags || [], b_d_id: e.b_d_id, oldUpdatedAt: e.updatedAt, price: e.price ?? 0, visibility: e.visibility
    }
  }
}

// Split ids into groups for bulk delete calls.
export function chunk(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ---------------- question usage ----------------
// Whether a question has been put in any test, from the two fields the
// question listing carries (the same ones Manual Packing reads):
//   question_testName: ['Test A', ...]   questions_in_tests: [{ tests: { t_name } }, ...]
// 'unused' only when at least one field is PRESENT and both are empty. When the
// listing leaves both out, usage is 'unknown' — never treated as unused, so a
// question is never offered for deletion on missing data.
export function testUsage(q) {
  const a = q?.question_testName, b = q?.questions_in_tests
  const known = Array.isArray(a) || Array.isArray(b)
  const names = []
  if (Array.isArray(b)) b.forEach(e => { const n = e?.tests?.t_name; if (n && !names.includes(n)) names.push(n) })
  if (Array.isArray(a)) a.forEach(n => { if (n && !names.includes(n)) names.push(n) })
  // An entry in questions_in_tests without a name still means "used".
  const used = names.length > 0 || (Array.isArray(b) && b.length > 0)
  return { status: used ? 'used' : known ? 'unused' : 'unknown', tests: names }
}
