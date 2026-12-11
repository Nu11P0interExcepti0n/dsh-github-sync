/**
 * The `github_sync` agent tool. It runs the same operations as the settings page's
 * Preview and Sync now buttons. Connecting, restoring and choosing a side in a conflict
 * stay in the settings page, because they enter a token or overwrite this machine.
 */
const ACTIONS = ['status', 'preview', 'sync']

export function createSyncTool(operations) {
  return {
    name: 'github_sync',
    description: 'Back up and sync DeepSeek Harness settings, API keys (encrypted), skills and installed plugins with the user\'s private GitHub repository, as configured in Settings > Sync & backup. Returns JSON.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: 'status: connection, last result and pending conflicts. preview: what a sync would upload, download or flag as a conflict, without changing anything. sync: run a sync now and wait for its result.',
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
        if (action === 'status') result = await operations.status()
        else if (action === 'preview') result = await operations.run('preview')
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
