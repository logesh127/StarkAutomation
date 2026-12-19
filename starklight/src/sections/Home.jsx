import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ShieldCheck, Sparkles, Telescope, Code2, FolderTree, Languages, Copy, ClipboardList, Wand2, FileUp, ListChecks } from 'lucide-react'
import { useApp } from '../context/AppContext'
import { decodeJwtPayload } from '../lib/api'

const CARDS = [
  {
    to: '/test-qc',
    icon: ShieldCheck,
    title: 'Test Quality Check',
    desc: 'Search a published test, pull its questions section-wise, and run the AI QC rubric — verdicts, star ratings, and one-click fixes.',
    color: 'from-indigo-500 to-blue-500',
    emoji: '🛡️'
  },
  {
    to: '/topic-alignment',
    icon: Telescope,
    title: 'Topic Alignment',
    desc: 'Check a test or question bank against a syllabus — flags any question that strays into restricted or future topics. Every report is saved to history.',
    color: 'from-violet-500 to-fuchsia-500',
    emoji: '🔭'
  },
  {
    to: '/solutions',
    icon: Code2,
    title: 'Solution Manager',
    desc: 'Add or replace a solution in another language — generated, actually compiled and run against the real test cases, then pushed back.',
    color: 'from-emerald-500 to-teal-500',
    emoji: '💻'
  },
  {
    to: '/qb-organiser',
    icon: FolderTree,
    title: 'QB Organiser',
    desc: 'Move questions out of one bank into banks you have already created — name each bank, list its question numbers, and it does the rest.',
    color: 'from-amber-500 to-orange-500',
    emoji: '🗂️'
  },
  {
    to: '/test-languages',
    icon: Languages,
    title: 'Test Languages',
    desc: 'See which languages each coding question in a test actually has enabled — and which are offered with no solution behind them.',
    color: 'from-sky-500 to-cyan-500',
    emoji: '🌐'
  },
  {
    to: '/clone-test',
    icon: Copy,
    title: 'Clone Test',
    desc: 'Copy a test keeping only the questions you choose, section by section. The original is never modified.',
    color: 'from-rose-500 to-pink-500',
    emoji: '⧉'
  },
  {
    to: '/manual-packing',
    icon: ClipboardList,
    title: 'Manual Test Packing',
    desc: 'Build a test by hand from question banks, or edit an existing one — search, click questions across, preview, publish.',
    color: 'from-violet-500 to-purple-500',
    emoji: '📋'
  },
  {
    to: '/smart-packing',
    icon: Wand2,
    title: 'Smart Test Packing',
    desc: 'The same packing flow with topics per section — each bank you load is filtered to the verified questions that match.',
    color: 'from-fuchsia-500 to-pink-500',
    emoji: '🪄'
  },
  {
    to: '/mcq-uploader',
    icon: FileUp,
    title: 'MCQ Uploader',
    desc: 'Create single-answer MCQs in a bank from numbered text — plain questions or with a code snippet. Checked before anything is sent.',
    color: 'from-lime-500 to-emerald-500',
    emoji: '📝'
  },
  {
    to: '/qb-manager',
    icon: ListChecks,
    title: 'QB Manager',
    desc: 'Find every bank a person created with its question count, copy it into Excel, then tidy up: rename banks, move questions, delete empty banks and questions that are in no test.',
    color: 'from-cyan-500 to-blue-500',
    emoji: '📊'
  }
]

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08 } }
}
const item = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 26 } }
}

function getGreeting() {
  const hour = new Date().getHours()
  if (hour < 5) return { text: 'Burning the midnight oil', emoji: '🌙' }
  if (hour < 12) return { text: 'Good morning', emoji: '☀️' }
  if (hour < 17) return { text: 'Good afternoon', emoji: '🌤️' }
  if (hour < 21) return { text: 'Good evening', emoji: '🌆' }
  return { text: 'Working late', emoji: '🌙' }
}

export default function Home() {
  const { token } = useApp()
  const payload = token ? decodeJwtPayload(token) : null
  const greeting = getGreeting()

  return (
    <div className="py-10 max-w-6xl mx-auto w-full">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 22 }}
        className="flex items-center gap-3 mb-2"
      >
        <motion.span
          animate={{ rotate: [0, 15, -10, 0] }}
          transition={{ duration: 2.5, repeat: Infinity, ease: 'easeInOut', repeatDelay: 1 }}
          className="text-3xl"
        >
          {greeting.emoji}
        </motion.span>
        <h1 className="text-3xl font-bold">
          {greeting.text}{payload?.name ? `, ${payload.name.split(/[\s$]/)[0]}` : ''}!
        </h1>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15 }}
        className="mb-10 rounded-xl border border-theme bg-panel px-4 py-3 flex items-start gap-2.5"
      >
        <Sparkles size={15} className="text-accent-pill shrink-0 mt-0.5" />
        <p className="text-sm text-muted leading-relaxed">
          Welcome to Starklight — your toolkit for question-bank and test work on the portal.
          Pick a section below to get started.
        </p>
      </motion.div>

      <motion.div variants={container} initial="hidden" animate="show" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {CARDS.map(c => (
          /* Hover lift + sheen, no perspective tilt — the rotation was
             distracting on a grid this dense and made text edges shimmer. */
          <motion.div key={c.to} variants={item} className="sheen-host">
            <Link
              to={c.to}
              className="lift sheen press-3d group relative overflow-hidden rounded-2xl border border-theme bg-panel bg-panel-hover flex flex-col h-full p-6"
            >
              <div className={`absolute -right-10 -top-10 w-32 h-32 rounded-full bg-gradient-to-br ${c.color} opacity-0 group-hover:opacity-25 blur-2xl transition-opacity duration-500`} />
              <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${c.color} flex items-center justify-center mb-4 shadow-lg text-white`}>
                <c.icon size={22} />
              </div>
              <h2 className="text-lg font-semibold mb-1.5 flex items-center gap-1.5">
                {c.title} <span className="opacity-0 group-hover:opacity-100 transition-opacity">{c.emoji}</span>
              </h2>
              <p className="text-sm text-muted leading-relaxed">{c.desc}</p>
            </Link>
          </motion.div>
        ))}
      </motion.div>
    </div>
  )
}
