// Run with: npm --prefix starklight run test:qb-tracker
import assert from 'node:assert/strict'
import { bankFilterBody, dateRangeParam, parseUserIds, normaliseBank, toTsv, toHtmlTable, filterRows, collectPeople, personKey, formatDate, datePresets, renameBody, chunk, testUsage } from '../src/lib/qbTracker.js'

// request body matches the captured portal filter
const U = 'b8d6dc47-bff3-4c8c-b53a-6b7da9d9c885'
const body = bankFilterBody({ createdBy: U, search: 'cod', page: 1, limit: 25, deptIds: ['d1'] })
assert.deepEqual(body, { branch_id: 'all', page: 1, limit: 25, visibility: 'All', mainDepartmentUser: true, department_id: ['d1'], search: 'cod', createdBy: U })
assert.ok(!('createdAt' in body))

// createdAt is a JSON STRING of two ISO times; both days inclusive
process.env.TZ = 'Asia/Kolkata'
const r = JSON.parse(dateRangeParam('2026-12-01', '2026-12-30'))
assert.equal(typeof dateRangeParam('2026-12-01', '2026-12-30'), 'string')
assert.equal(new Date(r[1]) - new Date(r[0]), 30 * 86400000)
assert.equal(dateRangeParam('', ''), undefined)
assert.equal(typeof bankFilterBody({ from: '2026-12-01', to: '2026-12-02' }).createdAt, 'string')

// user ids
assert.deepEqual(parseUserIds(`${U}\n${U.toUpperCase()}, nope`), { ids: [U], bad: ['nope'] })

// rows from the captured response
const row = normaliseBank({ qb_id: 'x', qb_name: 'SKG_COD_LC', questionCount: 41, createdBy: 'Logesh M', user_id: U, createdAt: '2026-12-01T07:24:18.000Z' })
assert.deepEqual([row.name, row.count, row.creator], ['SKG_COD_LC', 41, 'Logesh M'])

// copy format: tab-separated, one bank per line, header first -> two Excel columns
const rows = [row, normaliseBank({ qb_id: 'y', qb_name: 'bad\tname\nhere', questionCount: 0, createdBy: 'A' })]
assert.equal(toTsv(rows), 'QB Name\tCount\r\nSKG_COD_LC\t41\r\nbad name here\t0')
assert.equal(toTsv(rows, { header: false }), 'SKG_COD_LC\t41\r\nbad name here\t0')
assert.equal(toTsv([row], { creator: true }), 'QB Name\tCount\tCreated by\r\nSKG_COD_LC\t41\tLogesh M')
toTsv(rows).split('\r\n').forEach(l => assert.equal(l.split('\t').length, 2))
assert.ok(toHtmlTable([row]).includes('<td>SKG_COD_LC</td><td>41</td>'))

// filter + sort
assert.deepEqual(filterRows(rows, { text: 'cod' }).map(x => x.name), ['SKG_COD_LC'])
assert.deepEqual(filterRows(rows, { max: '0' }).map(x => x.count), [0])
assert.deepEqual(filterRows(rows, { sort: 'countDesc' }).map(x => x.count), [41, 0])

// people from raw bank search results (creator name + user_id on each bank)
const people = collectPeople([
  { qb_id: 1, qb_name: 'a', questionCount: 41, createdBy: 'Logesh M', user_id: U },
  { qb_id: 2, qb_name: 'b', questionCount: 9, createdBy: 'Logesh M', user_id: U.toUpperCase() },
  { qb_id: 3, qb_name: 'c', questionCount: 0, createdBy: 'Asha K', user_id: '22222222-2222-3333-4444-555555555555' },
  { qb_id: 4, qb_name: 'd', questionCount: 3, createdBy: 'X' }
])
assert.deepEqual(people.map(p => [p.name, p.banks, p.questions]), [['Asha K', 1, 0], ['Logesh M', 2, 50], ['X', 1, 3]])

// no user_id on the banks: creators are still listed, keyed by name
const noIds = [{ qb_id: 1, qb_name: 'a', questionCount: 2, createdBy: 'Asha K' }, { qb_id: 2, qb_name: 'b', questionCount: 3, createdBy: 'asha k' }].map(normaliseBank)
assert.deepEqual(collectPeople(noIds).map(p => [p.id, p.banks, p.questions]), [['name:asha k', 2, 5]])
assert.equal(personKey(noIds[0]), 'name:asha k')
assert.equal(personKey(normaliseBank({ qb_id: 3, qb_name: 'c', createdBy: U })), U)

// an empty search is left out: the portal answers 400 'search is not allowed to be empty'
assert.equal('search' in bankFilterBody({ page: 1, deptIds: [] }), false)
assert.equal('search' in bankFilterBody({ search: '  ', page: 1, deptIds: [] }), false)
assert.equal(bankFilterBody({ search: ' qbb ', page: 1, deptIds: [] }).search, 'qbb')

// dates: day-first display, presets inclusive
assert.equal(formatDate('2026-12-01'), '01/12/2026')
assert.equal(formatDate(''), '')
const pre = Object.fromEntries(datePresets(new Date(2026, 11, 12)).map(p => [p.label, [p.from, p.to]]))
assert.deepEqual(pre['Today'], ['2026-12-12', '2026-12-12'])
assert.deepEqual(pre['Last 7 days'], ['2026-12-06', '2026-12-12'])
assert.deepEqual(pre['This month'], ['2026-12-01', '2026-12-12'])
assert.deepEqual(pre['Last month'], ['2026-11-01', '2026-11-30'])
assert.deepEqual(pre['Any date'], ['', ''])
assert.deepEqual(datePresets(new Date(2026, 0, 5)).find(p => p.label === 'Last month').from, '2025-12-01')

console.log('All QB tracker tests passed.')

// rename body matches the captured portal save (only qb_name changes)
{
  const depts = [{ label: 'University - admin', value: '988be022-e14d-4662-99c0-8bef716fc826', branch_id: 'x', school_id: 'y', department_id: '988be022-e14d-4662-99c0-8bef716fc826' }]
  const listed = {
    qb_id: '54880acb-4f77-4bcc-88de-9dc772416924', qb_name: 'sample_cod_qbb', qb_code: null, qb_description: null,
    questionCount: 5, createdBy: 'Logesh M', user_id: 'b8d6dc47-bff3-4c8c-b53a-6b7da9d9c885', price: 0, tags: [],
    createdAt: '2025-09-30T16:51:18.000Z', updatedAt: '2025-09-30T16:51:21.000Z', visibility: 'Within Department',
    history: [{ tags: [], price: 0, qb_id: '54880acb-4f77-4bcc-88de-9dc772416924', b_d_id: depts }]
  }
  const bank = normaliseBank(listed)
  const { body, error } = renameBody(bank, ' sample_cod_qbbb ')
  assert.equal(error, undefined)
  assert.deepEqual(body, {
    qb_name: 'sample_cod_qbbb', qb_code: null, qb_description: null, tags: [], b_d_id: depts,
    oldUpdatedAt: '2025-09-30T16:51:21.000Z', price: 0, visibility: 'Within Department'
  })
  assert.ok(renameBody(bank, 'sample_cod_qbb').error, 'unchanged name refused')
  assert.ok(renameBody(bank, '  ').error, 'empty name refused')
  assert.ok(renameBody(normaliseBank({ ...listed, history: [], branches: [] }), 'x').error, 'unknown departments refused')
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
}
console.log('Rename/delete helper tests passed.')

// question usage: unused only when the usage fields are present and empty
assert.deepEqual(testUsage({ question_testName: [], questions_in_tests: [] }), { status: 'unused', tests: [] })
assert.deepEqual(testUsage({ question_testName: [] }), { status: 'unused', tests: [] })
assert.deepEqual(testUsage({}), { status: 'unknown', tests: [] })
assert.deepEqual(testUsage({ question_testName: ['Mock 1'], questions_in_tests: [{ tests: { t_name: 'Mock 1' } }, { tests: { t_name: 'Final' } }] }), { status: 'used', tests: ['Mock 1', 'Final'] })
assert.equal(testUsage({ question_testName: [], questions_in_tests: [{ test_id: 'x' }] }).status, 'used')
console.log('Question usage tests passed.')
