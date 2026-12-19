// Route chunk loaders, kept in their own module so both App (for lazy()) and
// Layout (for hover prefetch) can import them without either file mixing
// component and non-component exports — which is what breaks fast refresh.
//
// Calling one of these starts the download for that section's chunk. Both uses
// are safe to repeat: the module registry caches, so a prefetch followed by a
// real navigation resolves instantly rather than fetching twice.
export const loadTestQC = () => import('./sections/TestQC/TestQCPage')
export const loadTestQCAnalyze = () => import('./sections/TestQC/TestQCAnalyzePage')
export const loadTopicAlignment = () => import('./sections/TopicAnalyser/TopicAnalyserPage')
export const loadSolutions = () => import('./sections/SolutionManager/SolutionManagerPage')
export const loadQbOrganiser = () => import('./sections/QbOrganiser/QbOrganiserPage')
export const loadTestLanguages = () => import('./sections/TestLanguages/TestLanguagesPage')
export const loadCloneTest = () => import('./sections/CloneTest/CloneTestPage')
export const loadManualPacking = () => import('./sections/ManualPacking/ManualPackingHome')
export const loadManualCreate = () => import('./sections/ManualPacking/CreateTestFlow')
export const loadManualEdit = () => import('./sections/ManualPacking/EditTestFlow')
export const loadSmartPacking = () => import('./sections/ManualPacking/SmartPackingFlow')
export const loadMcqUploader = () => import('./sections/McqUploader/McqUploaderPage')
export const loadQbTracker = () => import('./sections/QbTracker/QbTrackerPage')
