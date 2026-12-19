import ManualPackingWizard from './ManualPackingWizard'

// Smart Packing is the SAME wizard as Manual Packing — same search, same
// click-to-move, same preview and publish. The only difference is `smart`,
// which makes each loaded bank get filtered down to the target section's
// topic scope before you see it, instead of you opting in per question.
//
// Sharing the component rather than forking it means every fix to packing
// lands in both flows automatically.
export default function SmartPackingFlow() {
  return <ManualPackingWizard mode="create" smart />
}
