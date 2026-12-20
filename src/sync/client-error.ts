import { NessoError } from '@nesso-how/errors'
import type { SyncState } from './client.ts'

export class SyncClientError extends NessoError {
  override name = 'SyncClientError'
  readonly state: SyncState

  constructor(state: SyncState, issues: ConstructorParameters<typeof NessoError>[0] = []) {
    super(issues.length ? issues : [{ path: 'sync', message: state }])
    this.state = state
  }
}

export const folderChanged = (error: unknown) =>
  error instanceof NessoError && error.issues.some(({ message }) => message === 'syncFolderChanged')

export const fail = (message: string): never => {
  throw new SyncClientError('unavailable', [{ path: 'sync', message }])
}

export function unwrap<T>(
  result: { value: T } | { issues: { path: string; message: string }[] },
): T {
  if ('issues' in result) {
    const newer = result.issues.some(({ message }) => message === 'syncFolderUnsupported')
    throw new SyncClientError(newer ? 'unsupported' : 'unavailable', result.issues)
  }
  return result.value
}
