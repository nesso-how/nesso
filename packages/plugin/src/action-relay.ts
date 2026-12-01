import { resolvePluginEntry } from './module.ts'
import { failureMessage } from './errors.ts'

let worker: Worker | undefined
let closed = false
const bootstrap = async (event: MessageEvent) => {
  if (event.source !== parent || event.data?.type !== 'bootstrap' || event.ports.length !== 1)
    return
  window.removeEventListener('message', bootstrap)
  const fail = (error: unknown) => {
    parent.postMessage(
      { type: 'worker-failed', token: event.data.token, message: failureMessage(error) },
      '*',
    )
    worker?.terminate()
  }
  try {
    const entry = await resolvePluginEntry(
      event.data.entry,
      document.querySelector<HTMLScriptElement>('#react-runtime')!.textContent!,
    )
    if (closed) return
    worker = new Worker(document.querySelector<HTMLScriptElement>('#worker-source')!.textContent!, {
      type: 'module',
    })
    worker.onerror = fail
    worker.postMessage({ type: 'bootstrap', entry }, [event.ports[0]])
  } catch (error) {
    fail(error)
  }
}
window.addEventListener('message', bootstrap)
window.addEventListener(
  'pagehide',
  () => {
    closed = true
    worker?.terminate()
  },
  { once: true },
)
