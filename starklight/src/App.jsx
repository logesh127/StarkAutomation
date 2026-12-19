import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useApp } from './context/AppContext'
import LoginPage from './components/LoginPage'
import Layout from './components/Layout'
import Home from './sections/Home'
import {
  loadTestQC, loadTestQCAnalyze, loadTopicAlignment, loadSolutions,
  loadQbOrganiser, loadTestLanguages, loadCloneTest,
  loadManualPacking, loadManualCreate, loadManualEdit, loadSmartPacking, loadMcqUploader, loadQbTracker
} from './routes'

// Each section is its own chunk, fetched the first time it's opened.
// Previously everything shipped in one ~850 kB bundle, so the login screen
// paid the download cost of every section including the heavy ones (Solution
// Manager pulls in the spreadsheet library). Home stays eagerly imported
// because it is always the first thing rendered after login.
//
// The loaders live in routes.js so Layout can reuse them to prefetch a chunk
// on nav hover — by the time the click lands there is usually nothing left to
// wait for.
const TestQCPage = lazy(loadTestQC)
const TestQCAnalyzePage = lazy(loadTestQCAnalyze)
const TopicAnalyserPage = lazy(loadTopicAlignment)
const SolutionManagerPage = lazy(loadSolutions)
const QbOrganiserPage = lazy(loadQbOrganiser)
const TestLanguagesPage = lazy(loadTestLanguages)
const CloneTestPage = lazy(loadCloneTest)
const ManualPackingHome = lazy(loadManualPacking)
const CreateTestFlow = lazy(loadManualCreate)
const EditTestFlow = lazy(loadManualEdit)
const SmartPackingPage = lazy(loadSmartPacking)
const McqUploaderPage = lazy(loadMcqUploader)
const QbTrackerPage = lazy(loadQbTracker)

// Shown only while a section's chunk is in flight — on a local server that is
// usually a single frame, so it deliberately stays subtle rather than flashing
// a spinner that would read as a stutter.
function SectionFallback() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.15 }}
      className="flex flex-col gap-3"
    >
      <div className="h-7 w-52 rounded-lg skeleton" />
      <div className="h-4 w-80 rounded skeleton" />
      <div className="h-28 w-full rounded-xl skeleton mt-2" />
    </motion.div>
  )
}

const wrap = El => <Suspense fallback={<SectionFallback />}><El /></Suspense>

export default function App() {
  const { token } = useApp()

  if (!token) return <LoginPage />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/test-qc" element={wrap(TestQCPage)} />
        <Route path="/test-qc/analyze" element={wrap(TestQCAnalyzePage)} />
        <Route path="/topic-alignment" element={wrap(TopicAnalyserPage)} />
        <Route path="/solutions" element={wrap(SolutionManagerPage)} />
        <Route path="/qb-organiser" element={wrap(QbOrganiserPage)} />
        <Route path="/test-languages" element={wrap(TestLanguagesPage)} />
        <Route path="/clone-test" element={wrap(CloneTestPage)} />
        <Route path="/manual-packing" element={wrap(ManualPackingHome)} />
        <Route path="/manual-packing/create" element={wrap(CreateTestFlow)} />
        <Route path="/manual-packing/edit" element={wrap(EditTestFlow)} />
        <Route path="/smart-packing" element={wrap(SmartPackingPage)} />
        <Route path="/mcq-uploader" element={wrap(McqUploaderPage)} />
        <Route path="/qb-manager" element={wrap(QbTrackerPage)} />

        {/* Old paths kept as redirects so existing bookmarks and any link
            written down before the rename still land somewhere useful. */}
        <Route path="/topic-analyser" element={<Navigate to="/topic-alignment" replace />} />
        <Route path="/solution-forge" element={<Navigate to="/solutions" replace />} />
        <Route path="/qb-tracker" element={<Navigate to="/qb-manager" replace />} />
        <Route path="/smart-packer" element={<Navigate to="/smart-packing" replace />} />

        {/* Anything else falls back to the dashboard rather than a blank page. */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
