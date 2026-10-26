import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StickerPicker } from '../../apps/web/src/features/chat/ui/StickerPicker'
import ChatWorkspace from '../../apps/web/src/features/chat/ui/ChatWorkspace'
import { ChatProvider } from '../../apps/web/src/features/chat/model/ChatProvider'
import { ToastProvider } from '../../apps/web/src/components/ui/Toast'
import { packs } from './fixtures'
import '../../apps/web/src/styles/globals.css'
import './harness.css'
function PickerHarness() {
  const [sent, setSent] = useState('')
  return <main className="harness"><h1>Carits 小狐</h1><output aria-label="发送结果">{sent}</output>
    <div className="pickerStage"><StickerPicker packs={packs} recentIds={[]} onSelect={async sticker => { setSent(sticker.label); return true }} /></div>
  </main>
}
createRoot(document.getElementById('root')!).render(location.pathname === '/workspace'
  ? <ToastProvider><ChatProvider><main className="workspaceHarness"><ChatWorkspace /></main></ChatProvider></ToastProvider>
  : <PickerHarness />)
