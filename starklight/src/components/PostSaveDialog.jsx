import { useMemo } from 'react'
import { motion } from 'framer-motion'
import Modal from './Modal'

// Celebration burst, drawn with framer-motion rather than pulling in a
// separate confetti library for this one dialog. Positions are deterministic
// (a cheap hash, not Math.random) so the render stays pure — the visual
// result is indistinguishable from random at this size.
const PIECE_COUNT = 28
const COLORS = ['#6366f1', '#f59e0b', '#10b981', '#ec4899', '#38bdf8']

const jitter = (i, salt) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453
  return x - Math.floor(x)
}

function Confetti() {
  const pieces = useMemo(
    () => Array.from({ length: PIECE_COUNT }, (_, i) => ({
      id: i,
      // Fan outward from the two lower corners, like the original did.
      fromLeft: i % 2 === 0,
      dx: (60 + jitter(i, 1) * 240) * (i % 2 === 0 ? 1 : -1),
      dy: -(120 + jitter(i, 2) * 200),
      rotate: jitter(i, 3) * 720 - 360,
      delay: jitter(i, 4) * 0.35,
      color: COLORS[i % COLORS.length],
      size: 5 + Math.round(jitter(i, 5) * 4)
    })),
    []
  )

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden z-50">
      {pieces.map(p => (
        <motion.span
          key={p.id}
          initial={{ opacity: 1, x: 0, y: 0, rotate: 0 }}
          animate={{ opacity: [1, 1, 0], x: p.dx, y: [0, p.dy, p.dy + 260], rotate: p.rotate }}
          transition={{ duration: 1.5, delay: p.delay, ease: 'easeOut' }}
          style={{
            position: 'absolute',
            bottom: '28%',
            left: p.fromLeft ? '4%' : 'auto',
            right: p.fromLeft ? 'auto' : '4%',
            width: p.size,
            height: p.size * 1.6,
            borderRadius: 2,
            background: p.color
          }}
        />
      ))}
    </div>
  )
}

export default function PostSaveDialog({ open, testName, onRunQc, onNotNow, onQuit }) {
  return (
    <Modal open={open} onClose={onNotNow} title={null}>
      {open && <Confetti />}
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 22 }}
        className="text-center mb-5"
      >
        <div className="text-4xl mb-3">✅</div>
        <h2 className="text-lg font-bold">Test saved &amp; published</h2>
        <p className="text-sm text-body-app mt-1">
          <span className="font-semibold text-white">{testName}</span> is live. What would you like to do next?
        </p>
      </motion.div>

      <div className="flex flex-col gap-2">
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          onClick={onRunQc}
          className="flex items-center gap-2 justify-center rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2.5 font-semibold hover:opacity-90 transition shadow-lg shadow-indigo-500/20"
        >
          🔍 Run QC on this test
        </motion.button>
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          onClick={onNotNow}
          className="flex items-center gap-2 justify-center rounded-xl bg-white/10 px-4 py-2.5 font-medium hover:bg-white/15 transition"
        >
          ↩️ Not now — back to Manual Packing
        </motion.button>
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.97 }}
          onClick={onQuit}
          className="flex items-center gap-2 justify-center rounded-xl bg-white/5 px-4 py-2.5 font-medium text-muted hover:bg-white/10 transition"
        >
          🚪 Quit to home
        </motion.button>
      </div>
    </Modal>
  )
}
