/** Errors with a stable code the page translates. */
export class SyncError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SyncError'
    this.code = code
  }
}

export function failure(kind, error) {
  return {
    ok: false, kind, at: new Date().toISOString(),
    error: { code: error?.code ?? 'failed', message: error instanceof Error ? error.message : String(error) },
  }
}
