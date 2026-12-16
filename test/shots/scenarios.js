// Sample data for the screenshots: what the Host's routes would return in each situation.
const minutesAgo = m => new Date(Date.now() - m * 60_000).toISOString()
const inMinutes = m => new Date(Date.now() + m * 60_000).toISOString()

const backups = [
  ['manual', 3], ['before-sync', 62], ['auto', 63], ['auto', 124], ['before-import', 1500], ['auto', 1510], ['auto', 2950], ['auto', 4390],
].map(([reason, m], i) => ({ name: `dsh-backup-${i}-${reason}.dshbackup`, size: 2380 + i * 37, at: minutesAgo(m), reason }))

const baseStatus = {
  version: 2, connected: true, login: 'you', repo: { owner: 'you', name: 'dsh-backup', branch: 'main' }, hasPassphrase: true,
  settings: { interval: 60, mode: 'two-way', categories: { settings: true, secrets: true, skills: true, plugins: true }, excludeSecrets: ['MAGPIE_GATEWAY_KEY'], backupKeep: 14 },
  running: null, lastSync: minutesAgo(3), lastResult: null, pendingChoice: null, conflicts: [], nextCheckAt: inMinutes(57),
  backupDir: '~/Documents/deepseek-harness/backups', backupDirCustom: false, backups, lastBackup: backups[0].at, backupError: null, canChooseFolder: true,
}

const inventory = {
  settings: ['profile-patch', 'agents'],
  secrets: [{ name: 'DEEPSEEK_API_KEY', env: false, excluded: false }, { name: 'ANTHROPIC_API_KEY', env: false, excluded: false }, { name: 'MAGPIE_GATEWAY_KEY', env: true, excluded: true }],
  skills: ['code-review', 'weekly-report'], linkedSkills: Array.from({ length: 12 }, (_, i) => `linked-${i}`),
  plugins: [{ name: 'dsh-context', title: { en: 'dsh-context' }, enabled: true }, { name: '@deepseek-ai/dsh-cua-bundle', title: { en: 'Computer Use', zh: '电脑操作' }, enabled: true, official: true }],
  selfPlugin: { name: '@local/dsh-github-sync', title: { en: 'GitHub sync', zh: 'GitHub 同步' } },
  localPlugins: [
    { name: '@local/dsh-screenshot', title: { en: 'Screenshot', zh: '截图' }, enabled: true, via: 'git', url: 'https://github.com/you/dsh-screenshot.git', unpushed: 0, dirty: false },
  ],
}

const line = (t, s, o, n) => ({ t, s, ...(o ? { o } : {}), ...(n ? { n } : {}) })
const preview = {
  ok: true, firstSync: false, remoteHasData: true, secretsSkipped: false, mode: 'two-way', notes: [],
  details: [
    { key: 'profile/cordis.patch.yml', action: 'pull', kind: 'profile-patch', name: 'cordis.patch.yml', diff: { type: 'text', added: 3, removed: 1, newFile: false, deletedFile: false, omittedLines: 0, hunks: [{ lines: [
      line(' ', '- id: ui-theme', 12, 12), line(' ', '  name: "@deepseek-ai/dsh-client-ui-theme"', 13, 13), line(' ', '  config:', 14, 14),
      line('-', '    preference: system', 15), line('+', '    preference: dark', 0, 15), line(' ', '    fontSize: 16', 16, 16),
      line(' ', '- id: agent-default-model', 17, 17), line(' ', '  config:', 18, 18), line('+', '    reasoningEffort: xhigh', 0, 19), line('+', '    provider: magpie-anthropic', 0, 20),
      line(' ', '    model: aicoding/claude-opus-5-5', 19, 21),
    ] }] } },
    { key: 'plugins/plugins.json', action: 'pull', kind: 'plugins', name: '', diff: { type: 'plugins', added: 2, removed: 0, plugins: {
      added: [{ name: 'dsh-context', spec: '^0.91.0', enabled: true }], removed: [], changed: [], enabled: ['@deepseek-ai/dsh-cua-bundle'], disabled: [],
    } } },
    { key: 'home/AGENTS.md', action: 'push', kind: 'agents', name: 'AGENTS.md', diff: { type: 'text', added: 1, removed: 0, hunks: [{ lines: [
      line(' ', '请使用中文回复我', 1, 1), line('+', '提交前先跑测试', 0, 2),
    ] }] } },
    { key: 'secret:credentials/DEEPSEEK_API_KEY', action: 'push', kind: 'api-key', name: 'DEEPSEEK_API_KEY', diff: { type: 'secret', change: 'changed' } },
  ],
}

const click = (doc, text) => {
  const node = [...doc.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text))
  node?.click()
}

const SCENARIOS = {
  connected: { height: 1720, routes: { status: baseStatus, inventory } },
  preview: { height: 760, routes: { status: baseStatus, inventory, preview }, after: doc => click(doc, '预览') },
  versions: { height: 760, routes: { status: baseStatus, inventory }, after: (doc) => {
    const toggle = doc.querySelector('.dgs-disclosure')
    toggle?.click()
    // React applies the click on the next frame; then bring the local backups section to the top.
    setTimeout(() => toggle?.closest('.dgs-section')?.scrollIntoView({ block: 'start' }), 150)
  } },
  // Restoring a local version: the dialog lists the key names and plugin sources it would write.
  restoreVersion: { height: 860, routes: {
    status: baseStatus, inventory,
    'inspect-local': {
      createdAt: minutesAgo(63), host: 'MacBook-Pro', encrypted: true, needsPassphrase: false,
      categories: ['settings', 'secrets', 'skills', 'plugins'], items: [], plugins: ['dsh-context', '@local/dsh-screenshot'],
      secretNames: ['ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY'],
      pluginSources: [{ name: '@local/dsh-screenshot', source: 'https://github.com/you/dsh-screenshot.git', local: true }, { name: 'dsh-context', source: '^1.2.0' }],
    },
  }, after: (doc) => {
    doc.querySelector('.dgs-disclosure')?.click()
    setTimeout(() => { [...doc.querySelectorAll('.dgs-version button')][0]?.click() }, 150)
  } },
  conflict: { height: 760, routes: { status: { ...baseStatus, conflicts: [{ kind: 'agents', name: 'AGENTS.md', count: 1 }] }, inventory } },
  passphrase: { height: 1720, routes: { status: baseStatus, inventory }, after: (doc) => {
    const row = doc.getElementById('dgs-passphrase'); [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '更改')?.click()
    setTimeout(() => doc.getElementById('dgs-passphrase')?.scrollIntoView({ block: 'center' }), 150)
  } },
  offline: { height: 980, routes: { status: { ...baseStatus, connected: false, repo: null, login: null, lastSync: null, nextCheckAt: inMinutes(57) }, inventory } },
  newComputer: { height: 760, routes: { status: { ...baseStatus, lastSync: null, pendingChoice: { updatedAt: minutesAgo(90), updatedBy: 'MacBook-Pro' } }, inventory } },
  // First run: the connect form with its numbered token steps and the passphrase typed twice.
  connectForm: { height: 980, routes: { status: { ...baseStatus, connected: false, repo: null, login: null, lastSync: null, hasPassphrase: false }, inventory }, after: (doc) => {
    click(doc, '连接 GitHub'); click(doc, 'Connect GitHub')
    setTimeout(() => {
      const pass = doc.querySelector('input[autocomplete=new-password]')
      if (pass) {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        set.call(pass, 'correct horse'); pass.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }, 150)
  } },
  // A narrow settings panel: rows wrap and segmented controls take the full width.
  narrow: { height: 1400, width: 560, routes: { status: baseStatus, inventory } },
}
