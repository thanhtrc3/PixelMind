import { app } from 'electron'
import { recordAudit } from './aiAudit'
import { runTool } from './aiTools'
import { IdeWebSocketBridge } from './ideWsCore'
import { requireOpenedProject } from './store'

export type { IdeWsMessage, IdeWsMessageType } from './ideWsCore'
export {
  DEFAULT_IDE_WS_URL,
  IDE_WS_AUTO_ALLOWED_TOOLS,
  IDE_WS_TOKEN_FILENAME,
  IdeWebSocketBridge,
  computeIdeWsAuthProof,
  validateIdeWsUrl,
  verifyIdeWsAuthProof,
} from './ideWsCore'

export const ideWsBridge = new IdeWebSocketBridge({
  userDataDir: () => app.getPath('userData'),
  requireOpenedProject,
  runTool,
  recordAudit,
})
