/**
 * The `github_sync` agent tool: the same operations as the settings page's Preview,
 * Sync now and Back up now buttons. Connecting, restoring, importing and choosing a side
 * in a conflict stay in the settings page, because they enter a token or overwrite this machine.
 */
const ACTIONS = ['status', 'preview', 'sync', 'backup']

/** The status without lists the model does not need. */
function compactStatus(status) {
  const { backups, version, canChooseFolder, ...rest } = status
  return { ...rest, localBackups: backups?.length ?? 0, latestLocalBackup: backups?.[0]?.at ?? null }
}

export function createSyncTool(operations) {
  return {
    name: 'github_sync',
    description: 'Back up and sync DeepSeek Harness settings, API keys (encrypted), skills and installed plugins with the user\'s private GitHub repository and local backup folder, as configured in Settings > Sync & backup. Returns JSON.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: 'status: connection, chosen categories, last result, pending conflicts and local backups. preview: what a GitHub sync would upload, download or flag as a conflict, without changing anything. sync: run a GitHub sync now and wait for its result. backup: write a local backup of everything now.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args) {
      const action = args?.action
      if (!ACTIONS.includes(action)) throw new Error(`action must be one of ${ACTIONS.join(', ')}`)
      let result
      try {
        if (action === 'status') result = compactStatus(await operations.status())
        else if (action === 'preview') result = await operations.run('preview')
        // Unlike the page's button, an agent's backup is skipped when nothing changed, so repeated
        // calls cannot push the older versions out of the kept list.
        else if (action === 'backup') result = await operations.run('backup', { reason: 'agent' })
        else if ((await operations.status()).pendingChoice !== null) {
          // Restoring or merging a backup made on another computer is the user's decision.
          result = { ok: false, error: { code: 'choice-pending', message: 'GitHub holds a backup from another computer. Ask the user to choose Restore from GitHub or Merge in Settings > Sync & backup.' } }
        } else result = await operations.run('sync')
      } catch (error) {
        result = { ok: false, error: { code: error?.code ?? 'failed', message: error instanceof Error ? error.message : String(error) } }
      }
      return JSON.stringify(result, null, 2)
    },
  }
}
