// MCQ Uploader: numbered plain text -> /api/mcq_question/create payloads.
// Pure functions, no DOM, no network (tested by scripts/mcq-parser.test.mjs).
//
// Ported from the standalone mcq-uploader tool, whose payload was checked key
// for key against a portal capture of a hand-made question. Two modes:
//
//   plain - "Without code". The question is text only: question_data is just
//           <p>…</p> paragraphs, no $$$examly marker. A ``` block is an ERROR
//           in this mode, so a code question is never sent half-formatted.
//   code  - "With code". An optional ``` block is stored the way the portal
//           stores it: text first, then ONE opening $$$examly marker, then the
//           code as plain text (real new lines and spaces) to the end. There is
//           no closing marker. Questions without a block are still allowed.
//
// Both shapes are CONFIRMED from live portal captures, and they differ:
//   no code   - question_editor_type 1, NO `imported` key, and an empty
//               explanation is answer_explanation { args: [] }
//               (captured from a hand-made text-only MCQ, 200 OK)
//   with code - question_editor_type 3, imported: 'original_question',
//               an empty explanation is { args: [''] }
// The test pins both against their captures key for key.

const FENCE = '`'.repeat(3)

export const MCQ_MODES = {
  plain: { label: 'Without code', hint: 'Text-only questions. A code block is rejected.' },
  code: { label: 'With code', hint: 'Questions may carry one code block (stored after a $$$examly marker).' }
}

export const SAMPLES = {
  plain: [
    '1. Which data structure works on the First In, First Out principle?',
    'A) Stack',
    'B) Queue',
    'C) Tree',
    'D) Graph',
    'Answer: B',
    'Explanation: A queue removes elements in the same order they were added, so the first element in is the first out.',
    'Difficulty: Easy',
    'Bloom: Knowledge',
    'Tags: data structures; queue',
    '',
    '2. What is the worst-case time complexity of binary search on a sorted array of n elements?',
    'A) O(n)',
    'B) O(n log n)',
    'C) O(log n)',
    'D) O(1)',
    'Answer: C',
    'Explanation: Each comparison halves the remaining range, so at most about log2(n) comparisons are needed.',
    'Bloom: Comprehension',
    'Tags: searching',
    '',
    '3. Which SQL clause filters groups after aggregation?',
    'A) WHERE',
    'B) ORDER BY',
    'C) GROUP BY',
    'D) HAVING',
    'Answer: D',
    'Explanation: WHERE filters rows before grouping; HAVING filters the groups produced by GROUP BY.',
    'Tags: sql'
  ].join('\n'),
  code: [
    '1. What will be the output of the following code?',
    '',
    FENCE + 'java',
    'public class LoanApproval {',
    '    public static void main(String[] args) {',
    '        int creditScore = 680;',
    '        if (creditScore >= 750) {',
    '            System.out.println("Platinum");',
    '        } else if (creditScore >= 650) {',
    '            System.out.println("Gold");',
    '        } else {',
    '            System.out.println("Standard");',
    '        }',
    '    }',
    '}',
    FENCE,
    '',
    'A) Gold',
    'B) Platinum',
    'C) Standard',
    'D) Premium',
    'Answer: A',
    'Explanation: The first condition `creditScore >= 750` fails for `680`, but `creditScore >= 650` succeeds, so it prints "Gold".',
    'Difficulty: Easy',
    'Bloom: Application',
    'Tags: java; conditionals',
    '',
    '2. What will be the output of the following code?',
    '',
    FENCE + 'java',
    'public class DayScheduler {',
    '    public static void main(String[] args) {',
    '        int day = 6;',
    '        switch (day) {',
    '            case 6:',
    '            case 7:',
    '                System.out.println("Weekend");',
    '                break;',
    '            default:',
    '                System.out.println("Weekday");',
    '        }',
    '    }',
    '}',
    FENCE,
    '',
    'A) Weekday',
    'B) Holiday',
    'C) Weekend',
    'D) Workday',
    'Answer: C',
    'Explanation: Stacked `case` labels share the same block, so `day == 6` prints "Weekend".',
    'Tags: java; switch'
  ].join('\n')
}

const PROMPT_COMMON = [
  'A) short option',
  'B) short option',
  'C) short option',
  'D) short option',
  'Answer: B',
  'Explanation: one or two sentences.',
  ''
]
const PROMPT_TAIL = 'Optional extra lines after the explanation: "Difficulty: Easy|Medium|Hard", ' +
  '"Bloom: Knowledge|Comprehension|Application|Analysis|Synthesis|Evaluation", "Tags: tag1; tag2".'

export const AI_PROMPTS = {
  plain: [
    'Write multiple choice questions in exactly this plain-text format, with nothing else around them:',
    '',
    '1. Question stem (plain text, no code blocks)',
    ...PROMPT_COMMON,
    'Rules: number the questions 1, 2, 3 and so on. Four options each, kept short (about 4 to 5 words). ' +
      'Exactly one correct option. Spread the correct answer evenly across A, B, C and D. ' +
      'Plain, direct question stems. Do NOT include code snippets or triple-backtick blocks.',
    PROMPT_TAIL
  ].join('\n'),
  code: [
    'Write multiple choice questions in exactly this plain-text format, with nothing else around them:',
    '',
    '1. Question stem on one line',
    FENCE + 'java',
    '(code, only when the question needs it, with normal indentation)',
    FENCE,
    ...PROMPT_COMMON,
    'Rules: number the questions 1, 2, 3 and so on. Four options each, kept short (about 4 to 5 words). ' +
      'Exactly one correct option. Spread the correct answer evenly across A, B, C and D. ' +
      'Put the code in a triple-backtick block and keep its indentation. Do not put code inside the stem line.',
    PROMPT_TAIL
  ].join('\n')
}

export const DIFFS = ['Easy', 'Medium', 'Hard']
// The portal's own Bloom values (CONFIRMED: its question form sends "Application"
// and "Synthesis"; getPlatformSettings maps these six keys to the newer labels
// Remember / Understand / Apply / Analyse / Evaluate / Create). The newer labels
// are accepted as input and translated to the value the portal stores.
export const BLOOMS = ['Knowledge', 'Comprehension', 'Application', 'Analysis', 'Synthesis', 'Evaluation']
export const BLOOM_LABELS = {
  Knowledge: 'Remember', Comprehension: 'Understand', Application: 'Apply',
  Analysis: 'Analyse', Synthesis: 'Create', Evaluation: 'Evaluate'
}
const BLOOM_ALIASES = {
  knowledge: 'Knowledge', remember: 'Knowledge', remembering: 'Knowledge',
  comprehension: 'Comprehension', understand: 'Comprehension', understanding: 'Comprehension',
  application: 'Application', apply: 'Application', applying: 'Application',
  analysis: 'Analysis', analyse: 'Analysis', analyze: 'Analysis', analysing: 'Analysis', analyzing: 'Analysis',
  synthesis: 'Synthesis', create: 'Synthesis', creating: 'Synthesis',
  evaluation: 'Evaluation', evaluate: 'Evaluation', evaluating: 'Evaluation'
}

function stripInline(s) {
  return String(s || '').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').trim()
}

// Tabs become 4 spaces, trailing space is dropped, blank lines at the ends go,
// and the indentation shared by every line is removed. Relative indentation is kept.
function dedent(codeLines) {
  const lines = codeLines.map(l => l.replace(/\t/g, '    ').replace(/\s+$/, ''))
  while (lines.length && lines[0] === '') lines.shift()
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  let min = Infinity
  lines.forEach(l => {
    if (l.trim() === '') return
    const n = l.match(/^ */)[0].length
    if (n < min) min = n
  })
  if (!isFinite(min)) min = 0
  return lines.map(l => l.slice(Math.min(min, l.length))).join('\n')
}

// A line like "12. text" only starts a new question outside a code fence,
// so numbered lines inside code are safe.
function splitBlocks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let cur = null, inFence = false
  lines.forEach(line => {
    const isFence = /^\s*```/.test(line)
    if (!inFence && !isFence) {
      const m = line.match(/^\s*(\d+)\s*[.)]\s+(.*)$/)
      if (m) { cur = { num: parseInt(m[1], 10), lines: [m[2]] }; blocks.push(cur); return }
    }
    if (isFence) inFence = !inFence
    if (cur) cur.lines.push(line)
  })
  return blocks
}

function parseBlock(block) {
  const parts = []   // ordered: {type:'text', text} | {type:'code', code, lang}
  const options = [] // {letter, text}
  let answer = '', explanation = '', difficulty = '', bloom = '', tags = ''
  let section = 'stem', inFence = false, codeBuf = [], lang = ''

  block.lines.forEach(line => {
    const fence = line.match(/^\s*```\s*([A-Za-z0-9+#_-]*)\s*$/)
    if (fence) {
      if (!inFence) { inFence = true; codeBuf = []; lang = fence[1] || '' }
      else { inFence = false; parts.push({ type: 'code', code: dedent(codeBuf), lang }) }
      return
    }
    if (inFence) { codeBuf.push(line); return }

    let m
    if ((m = line.match(/^\s*(?:answer|ans|correct answer)\s*[:-]\s*(.*)$/i))) { answer = stripInline(m[1]); section = 'answer'; return }
    if ((m = line.match(/^\s*(?:explanation|solution|rationale)\s*[:-]\s*(.*)$/i))) { explanation = stripInline(m[1]); section = 'expl'; return }
    if ((m = line.match(/^\s*difficulty\s*[:-]\s*(.*)$/i))) { difficulty = m[1].trim(); section = 'meta'; return }
    if ((m = line.match(/^\s*bloom(?:'?s)?(?:\s*level)?\s*[:-]\s*(.*)$/i))) { bloom = m[1].trim(); section = 'meta'; return }
    if ((m = line.match(/^\s*tags?\s*[:-]\s*(.*)$/i))) { tags = m[1].trim(); section = 'meta'; return }
    if (section !== 'expl' && (m = line.match(/^\s*\(?([A-Fa-f])[).:]\s+(.*)$/))) {
      options.push({ letter: m[1].toUpperCase(), text: stripInline(m[2]) }); section = 'option'; return
    }
    if (line.trim() === '') return

    if (section === 'stem') {
      const last = parts[parts.length - 1]
      if (last && last.type === 'text') last.text += '\n' + stripInline(line)
      else parts.push({ type: 'text', text: stripInline(line) })
    } else if (section === 'option' && options.length) {
      options[options.length - 1].text += ' ' + stripInline(line)
    } else if (section === 'expl') {
      explanation += ' ' + stripInline(line)
    } else if (section === 'answer') {
      answer += ' ' + stripInline(line)
    }
  })

  if (inFence) parts.push({ type: 'code', code: dedent(codeBuf), lang }) // unclosed fence: keep the code
  return { num: block.num, parts, options, answer, explanation, difficulty, bloom, tags, unclosedFence: inFence }
}

export function parseQuestions(text) { return splitBlocks(text).map(parseBlock) }

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
function para(s) { return '<p>' + esc(s).replace(/\n/g, '<br>') + '</p>' }

//   codeMode plain   - the code exactly as written
//   codeMode escaped - & < > as HTML entities, for a portal that renders code as HTML
function codeSegment(code, codeMode) {
  return '$$$examly' + (codeMode === 'escaped' ? esc(code) : code)
}

function splitTags(s) {
  return String(Array.isArray(s) ? s.join(';') : (s || '')).split(/[;,]/).map(t => t.trim()).filter(Boolean)
}
export function mergeTags(a, b) {
  const seen = {}, out = []
  splitTags(a).concat(splitTags(b)).forEach(t => {
    const k = t.toLowerCase()
    if (!seen[k]) { seen[k] = true; out.push(t) }
  })
  return out
}

// ctx: { qb_id, subject_id, topic_id, sub_topic_id, createdBy,
//        mode: 'plain'|'code', codeMode, defaultDifficulty, defaultBloom, tags }
export function buildPayload(q, ctx) {
  const errors = [], warnings = []
  const mode = ctx.mode === 'code' ? 'code' : 'plain'

  const stemText = q.parts.filter(p => p.type === 'text').map(p => p.text).join(' ')
  if (!stemText) errors.push('No question text')

  const codeBlocks = q.parts.filter(p => p.type === 'code' && p.code)
  if (mode === 'plain' && (codeBlocks.length || q.unclosedFence)) {
    errors.push('Has a code block - switch to "With code" or remove the block')
  }
  if (mode === 'code' && q.unclosedFence) warnings.push('Code block was not closed')

  const texts = q.options.map(o => o.text)
  if (q.options.length < 2) errors.push('Needs at least 2 options')
  const letters = q.options.map(o => o.letter)
  if (letters.some((l, i) => l !== String.fromCharCode(65 + i))) warnings.push('Option letters are out of order')
  const lower = texts.map(t => t.toLowerCase())
  if (new Set(lower).size !== lower.length) errors.push('Two options are identical')
  if (texts.some(t => !t)) errors.push('An option is empty')

  let correct = -1
  const a = (q.answer || '').trim()
  if (!a) errors.push('No Answer line')
  else {
    const m = a.match(/^\(?([A-Fa-f])(?:[).:\s]|$)/)
    correct = m ? letters.indexOf(m[1].toUpperCase()) : lower.indexOf(a.toLowerCase())
    if (correct < 0) errors.push('Answer "' + a.slice(0, 30) + '" does not match an option')
  }

  let diff = ctx.defaultDifficulty || 'Medium'
  if (q.difficulty) {
    const d = DIFFS.find(x => x.toLowerCase() === q.difficulty.toLowerCase())
    if (d) diff = d; else errors.push('Difficulty "' + q.difficulty + '" must be Easy, Medium or Hard')
  }
  let bloom = ctx.defaultBloom || 'Application'
  if (q.bloom) {
    const b = BLOOM_ALIASES[q.bloom.toLowerCase()]
    if (b) bloom = b; else errors.push('Bloom "' + q.bloom + '" is not a portal level (' + BLOOMS.join(', ') + ')')
  }
  if (!q.explanation) warnings.push('No explanation')

  // The portal keeps code last in question_data, so text goes first, code after.
  const textParts = []
  let seenCode = false, textAfterCode = false
  q.parts.forEach(p => {
    if (p.type === 'code') { if (p.code) seenCode = true }
    else { textParts.push(p.text); if (seenCode) textAfterCode = true }
  })
  let questionData = textParts.map(para).join('')
  if (mode === 'code' && codeBlocks.length) {
    if (textAfterCode) warnings.push('Text after the code was moved above it')
    if (codeBlocks.length > 1) warnings.push('Several code blocks were joined into one')
    questionData += codeSegment(codeBlocks.map(p => p.code).join('\n\n'), ctx.codeMode)
  }

  const options = texts.map(t => ({ text: para(t), media: '' }))
  const tags = mergeTags(ctx.tags, q.tags)

  const hasCode = mode === 'code' && codeBlocks.length > 0
  const explanationArgs = q.explanation ? [para(q.explanation)] : (hasCode ? [''] : [])
  const payload = {
    question_type: 'mcq_single_correct',
    question_data: questionData,
    answer: { args: [correct >= 0 ? options[correct].text : ''], partial: [] },
    answer_explanation: { args: explanationArgs },
    blooms_taxonomy: bloom,
    course_outcome: null,
    createdBy: ctx.createdBy,
    hint: [],
    ...(hasCode ? { imported: 'original_question' } : {}),
    linked_concepts: '',
    manual_difficulty: diff,
    options,
    program_outcome: null,
    qb_id: ctx.qb_id,
    question_editor_type: hasCode ? 3 : 1,
    question_media: [],
    sub_topic_id: ctx.sub_topic_id,
    subject_id: ctx.subject_id,
    tags: tags.length ? tags : [''],
    topic_id: ctx.topic_id
  }
  return { payload, errors, warnings, correct, stem: stemText, diff, bloom, hasCode }
}

// ---------------- bank metadata ----------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function firstVal(...vals) {
  for (const v of vals) if (v !== undefined && v !== null && v !== '') return v
  return ''
}
export function idsFromQuestion(q) {
  q = q || {}
  const s = q.subject || {}, t = q.topic || {}, st = q.sub_topic || q.subtopic || {}
  return {
    subject_id: firstVal(q.subject_id, s.subject_id, s.id),
    topic_id: firstVal(q.topic_id, t.topic_id, t.id),
    sub_topic_id: firstVal(q.sub_topic_id, st.sub_topic_id, st.id),
    createdBy: firstVal(q.createdBy, q.created_by),
    subjectName: firstVal(s.subject_name, s.name, q.subject_name),
    topicName: firstVal(t.topic_name, t.name, q.topic_name),
    subTopicName: firstVal(st.sub_topic_name, st.name, q.sub_topic_name)
  }
}

// Groups a bank's questions by where they are filed, biggest group first.
export function locationOptions(questions) {
  const groups = {}, order = []
  questions.forEach(q => {
    const ids = idsFromQuestion(q)
    if (!ids.subject_id && !ids.topic_id && !ids.sub_topic_id) return
    const key = ids.subject_id + '|' + ids.topic_id + '|' + ids.sub_topic_id
    if (!groups[key]) {
      groups[key] = { key, subject_id: ids.subject_id, topic_id: ids.topic_id, sub_topic_id: ids.sub_topic_id,
        subjectName: ids.subjectName, topicName: ids.topicName, subTopicName: ids.subTopicName, count: 0 }
      order.push(key)
    }
    const g = groups[key]
    g.count++
    if (!g.topicName && ids.topicName) g.topicName = ids.topicName
    if (!g.subTopicName && ids.subTopicName) g.subTopicName = ids.subTopicName
    if (!g.subjectName && ids.subjectName) g.subjectName = ids.subjectName
  })
  return order.map(k => groups[k]).sort((a, b) => b.count - a.count)
}

// ---------------- taxonomy pool for the Subject -> Topic -> Sub-topic dropdowns ----------------
// The portal has no list endpoint we could find, so the choices come from the
// subject / topic / sub-topic combinations questions in loaded banks already use.
// `sources` records which banks each combination was seen in.
export function mergeTaxonomy(pool, locs, source) {
  const byKey = new Map((pool || []).map(l => [l.key, { ...l, sources: [...(l.sources || [])] }]))
  ;(locs || []).forEach(l => {
    const cur = byKey.get(l.key)
    if (!cur) { byKey.set(l.key, { ...l, sources: source ? [source] : [] }); return }
    cur.count += l.count
    if (!cur.subjectName && l.subjectName) cur.subjectName = l.subjectName
    if (!cur.topicName && l.topicName) cur.topicName = l.topicName
    if (!cur.subTopicName && l.subTopicName) cur.subTopicName = l.subTopicName
    if (source && !cur.sources.includes(source)) cur.sources.push(source)
  })
  return [...byKey.values()].sort((a, b) => b.count - a.count)
}

// Options for each dropdown given the current selection. Names fall back to
// the first 8 characters of the id when the portal sent no name.
export function taxonomyChoices(pool, sel) {
  const uniq = (rows, idK, nameK) => {
    const m = new Map()
    rows.forEach(l => {
      const id = l[idK]; if (!id) return
      const cur = m.get(id) || { id, name: '', count: 0 }
      cur.count += l.count
      if (!cur.name && l[nameK]) cur.name = l[nameK]
      m.set(id, cur)
    })
    return [...m.values()].map(o => ({ ...o, label: o.name || shortId(o.id) })).sort((a, b) => a.label.localeCompare(b.label))
  }
  pool = pool || []; sel = sel || {}
  const inSubject = pool.filter(l => l.subject_id === sel.subject_id)
  const inTopic = inSubject.filter(l => l.topic_id === sel.topic_id)
  return {
    subjects: uniq(pool, 'subject_id', 'subjectName'),
    topics: uniq(inSubject, 'topic_id', 'topicName'),
    subTopics: uniq(inTopic, 'sub_topic_id', 'subTopicName')
  }
}

// The most-used complete combination under a subject (and topic, if given),
// so picking a parent never leaves a child pointing at a mismatched id.
export function firstUnder(pool, subjectId, topicId) {
  return (pool || []).find(l => l.subject_id === subjectId && (!topicId || l.topic_id === topicId)) || null
}

export function shortId(id) { return id ? String(id).slice(0, 8) : '' }

// createdBy: the user id inside the token wins; when the bank already holds
// questions the id is cross-checked against theirs.
export function pickCreatedBy(jwt, questions) {
  jwt = jwt || {}
  const counts = {}
  let best = '', bestN = 0
  questions.forEach(q => {
    const c = idsFromQuestion(q).createdBy
    if (c) { counts[c] = (counts[c] || 0) + 1; if (counts[c] > bestN) { best = c; bestN = counts[c] } }
  })
  const cands = ['id', 'user_id', 'userId', '_id', 'uuid', 'sub', 'created_by', 'createdBy']
    .map(k => jwt[k]).filter(v => typeof v === 'string' && v)
  const match = cands.find(v => counts[v])
  if (match) return { id: match, source: 'your token (matches questions already in this bank)' }
  const uuid = cands.find(v => UUID_RE.test(v))
  if (uuid) return { id: uuid, source: 'your token' }
  if (best) return { id: best, source: 'the most common creator in this bank (could not read your token)' }
  return { id: '', source: '' }
}

export function plainCompare(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/\$\$\$examly/g, ' ').replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().toLowerCase()
}
