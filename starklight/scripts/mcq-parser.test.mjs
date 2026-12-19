// Run with: npm --prefix starklight run test:mcq
import assert from 'node:assert/strict'
import { parseQuestions, buildPayload, SAMPLES, AI_PROMPTS, locationOptions, pickCreatedBy, mergeTaxonomy, taxonomyChoices, firstUnder } from '../src/lib/mcqParser.js'

const base = { qb_id: 'qb', subject_id: 's', topic_id: 't', sub_topic_id: 'st', createdBy: 'u', defaultDifficulty: 'Medium', defaultBloom: 'Application', codeMode: 'plain' }
const plain = { ...base, mode: 'plain' }
const code = { ...base, mode: 'code' }

// Keys of the portal's own capture of a hand-made MCQ.
const CAPTURE_KEYS = ['answer', 'answer_explanation', 'blooms_taxonomy', 'course_outcome', 'createdBy', 'hint', 'imported', 'linked_concepts', 'manual_difficulty', 'options', 'program_outcome', 'qb_id', 'question_data', 'question_editor_type', 'question_media', 'question_type', 'sub_topic_id', 'subject_id', 'tags', 'topic_id']

// ---- Without code: the plain sample ----
const p = parseQuestions(SAMPLES.plain).map(q => buildPayload(q, plain))
assert.equal(p.length, 3)
p.forEach(b => { assert.deepEqual(b.errors, []); assert.deepEqual(b.warnings, []) })
assert.deepEqual(p.map(b => b.correct), [1, 2, 3])
p.forEach(b => {
  assert.ok(!b.payload.question_data.includes('$$$examly'), 'no code marker in a plain question')
  assert.deepEqual(Object.keys(b.payload).sort(), CAPTURE_KEYS.filter(k => k !== 'imported'))
  assert.equal(b.payload.question_editor_type, 1)
})
assert.equal(p[0].payload.question_data, '<p>Which data structure works on the First In, First Out principle?</p>')
assert.equal(p[0].payload.answer.args[0], '<p>Queue</p>')
assert.deepEqual(p[0].payload.tags, ['data structures', 'queue'])
assert.equal(p[0].payload.blooms_taxonomy, 'Knowledge')
assert.equal(p[0].payload.manual_difficulty, 'Easy')
assert.equal(p[1].payload.blooms_taxonomy, 'Comprehension')
// newer labels and spellings are translated to the portal's stored value
const bl = s => buildPayload(parseQuestions('1. Q?\nA) a\nB) b\nAnswer: A\nBloom: ' + s)[0], plain)
assert.deepEqual(['Create', 'synthesis', 'Analyze', 'Apply', 'Remember', 'evaluate'].map(x => bl(x).payload.blooms_taxonomy),
  ['Synthesis', 'Synthesis', 'Analysis', 'Application', 'Knowledge', 'Evaluation'])
assert.ok(bl('Wizardry').errors.some(e => e.includes('not a portal level')))
// Exact match with a live capture of a hand-made, text-only MCQ (POST /api/mcq_question/create, 200)
const PLAIN_CAPTURE = {
  question_type: 'mcq_single_correct', question_data: '<p>bfjwefj</p>',
  answer: { args: ['<p>fef</p>'], partial: [] }, answer_explanation: { args: [] },
  blooms_taxonomy: 'Application', course_outcome: null, createdBy: 'b8d6dc47-bff3-4c8c-b53a-6b7da9d9c885',
  hint: [], linked_concepts: '', manual_difficulty: 'Easy',
  options: [{ text: '<p>fef</p>', media: '' }, { text: '<p>dsdsd</p>', media: '' }],
  program_outcome: null, qb_id: '54880acb-4f77-4bcc-88de-9dc772416924', question_editor_type: 1, question_media: [],
  sub_topic_id: '021d4dfc-0a84-4fa3-ac77-70043b36a1db', subject_id: 'b0754e87-cfa0-4422-b7ec-ff84b059b640',
  tags: [''], topic_id: 'f1b874f6-4b96-4bde-a3d3-f6f09ae44dc5'
}
const capCtx = { ...plain, qb_id: PLAIN_CAPTURE.qb_id, subject_id: PLAIN_CAPTURE.subject_id, topic_id: PLAIN_CAPTURE.topic_id,
  sub_topic_id: PLAIN_CAPTURE.sub_topic_id, createdBy: PLAIN_CAPTURE.createdBy }
const capBuilt = buildPayload(parseQuestions('1. bfjwefj\nA) fef\nB) dsdsd\nAnswer: A\nDifficulty: Easy')[0], capCtx)
assert.deepEqual(capBuilt.payload, PLAIN_CAPTURE, 'no-code payload matches the portal capture exactly')
// HTML-sensitive text in a plain stem is escaped
const lt = buildPayload(parseQuestions('1. Is 3 < 5 && 5 > 4?\nA) Yes\nB) No\nAnswer: A')[0], plain)
assert.equal(lt.payload.question_data, '<p>Is 3 &lt; 5 &amp;&amp; 5 &gt; 4?</p>')
// multi-line stem keeps its line breaks
const ml = buildPayload(parseQuestions('1. Line one\nLine two\nA) a\nB) b\nAnswer: A')[0], plain)
assert.equal(ml.payload.question_data, '<p>Line one<br>Line two</p>')
// a code block in plain mode is blocked, never sent
const blocked = buildPayload(parseQuestions('1. Output?\n```c\nint a;\n```\nA) a\nB) b\nAnswer: A')[0], plain)
assert.ok(blocked.errors.some(e => e.includes('code block')))
assert.equal(p.every(b => b.hasCode === false), true)

// ---- With code: matches the portal capture exactly ----
const c = parseQuestions(SAMPLES.code).map(q => buildPayload(q, code))
c.forEach(b => assert.deepEqual(b.errors, []))
assert.deepEqual(c.map(b => b.correct), [0, 2])
const PORTAL_Q = '<p>What will be the output of the following code?</p>$$$examlypublic class DayScheduler {\n    public static void main(String[] args) {\n        int day = 6;\n        switch (day) {\n            case 6:\n            case 7:\n                System.out.println("Weekend");\n                break;\n            default:\n                System.out.println("Weekday");\n        }\n    }\n}'
assert.equal(c[1].payload.question_data, PORTAL_Q, 'matches the portal capture exactly')
assert.equal(c[1].hasCode, true)
assert.equal(c[1].payload.question_editor_type, 3)
assert.equal(c[1].payload.imported, 'original_question')
assert.deepEqual(Object.keys(c[1].payload).sort(), CAPTURE_KEYS)
// a question with no code inside "With code" mode is sent in the text-only shape
assert.equal(buildPayload(parseQuestions(SAMPLES.plain)[0], code).payload.question_editor_type, 1)
const escd = buildPayload(parseQuestions(SAMPLES.code)[0], { ...code, codeMode: 'escaped' }).payload.question_data
assert.ok(escd.includes('creditScore &gt;= 750'))
// a question without code is still fine in code mode
assert.deepEqual(buildPayload(parseQuestions(SAMPLES.plain)[0], code).errors, [])
// text after code moves above it
const after = buildPayload(parseQuestions('1. First\n```java\nint a;\n```\nSecond line\nA) a\nB) b\nAnswer: A')[0], code)
assert.equal(after.payload.question_data, '<p>First</p><p>Second line</p>$$$examlyint a;')

// ---- messy input, tags ----
const bad = buildPayload(parseQuestions('2. Bad\nA) x\nA) x\nAnswer: Q')[0], plain)
assert.ok(bad.errors.length >= 2)
const tagged = buildPayload(parseQuestions('1. Q?\nA) a\nB) b\nAnswer: b\nTags: Loops; java')[0], { ...plain, tags: 'hi, JAVA' })
assert.deepEqual(tagged.payload.tags, ['hi', 'JAVA', 'Loops'])
assert.equal(tagged.correct, 1)
assert.deepEqual(buildPayload(parseQuestions('1. Q?\nA) a\nB) b\nAnswer: A')[0], plain).payload.tags, [''])

// ---- prompts differ by mode ----
assert.ok(!AI_PROMPTS.plain.includes('```'))
assert.ok(AI_PROMPTS.code.includes('```'))

// ---- bank meta ----
const U = '11111111-2222-3333-4444-555555555555'
const bank = [
  { subject_id: 'S', topic_id: 'A', sub_topic_id: 'A1', createdBy: U },
  { subject: { subject_id: 'S', subject_name: 'Java' }, topic: { topic_id: 'A', topic_name: 'Loops' }, sub_topic: { sub_topic_id: 'A1' }, createdBy: 'x' },
  { subject_id: 'S', topic_id: 'B', sub_topic_id: 'B1', createdBy: 'x' }
]
const locs = locationOptions(bank)
assert.equal(locs.length, 2); assert.equal(locs[0].count, 2); assert.equal(locs[0].topicName, 'Loops')
assert.equal(pickCreatedBy({ id: U }, bank).id, U)
assert.equal(pickCreatedBy(null, bank).id, 'x')
assert.equal(pickCreatedBy(null, []).id, '')

// ---- taxonomy dropdowns ----
const bankB = [
  { subject_id: 'S', topic_id: 'A', sub_topic_id: 'A2', topic: { topic_id: 'A', topic_name: 'Loops' }, sub_topic: { sub_topic_id: 'A2', sub_topic_name: 'While' } },
  { subject_id: 'S', topic_id: 'A', sub_topic_id: 'A1', sub_topic: { sub_topic_id: 'A1', sub_topic_name: 'For' } },
  { subject_id: 'T', topic_id: 'C', sub_topic_id: 'C1' }
]
let pool = mergeTaxonomy([], locationOptions(bank), 'Bank 1')
pool = mergeTaxonomy(pool, locationOptions(bankB), 'Bank 2')
assert.equal(pool.length, 4) // S|A|A1, S|B|B1, S|A|A2, T|C|C1
const a1 = pool.find(l => l.key === 'S|A|A1')
assert.equal(a1.count, 3); assert.deepEqual(a1.sources, ['Bank 1', 'Bank 2']); assert.equal(a1.subTopicName, 'For')
const ch = taxonomyChoices(pool, { subject_id: 'S', topic_id: 'A' })
assert.deepEqual(ch.subjects.map(o => o.id).sort(), ['S', 'T'])
assert.deepEqual(ch.topics.map(o => o.id).sort(), ['A', 'B'])
assert.equal(ch.topics.find(o => o.id === 'A').label, 'Loops')
assert.deepEqual(ch.subTopics.map(o => o.label), ['For', 'While'])
assert.deepEqual(taxonomyChoices(pool, { subject_id: 'T' }).topics.map(o => o.id), ['C'])
assert.equal(firstUnder(pool, 'S', 'B').sub_topic_id, 'B1')
assert.equal(firstUnder(pool, 'T').topic_id, 'C')

console.log('All MCQ parser tests passed.')
