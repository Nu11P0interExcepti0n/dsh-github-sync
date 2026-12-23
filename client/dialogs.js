// Fragment of client.js: preview, export, import and version dialogs.

function closeButton(t, onClose, label, disabled = false) {
  return h('button', { type: 'button', className: 'dgs-obtn dgs-obtn-md', onClick: onClose, disabled, 'data-autofocus': '' }, label ?? t('close'))
}

/**
 * Choose categories, then save one .dshbackup file. The file is fetched first, so an error
 * stays in the dialog instead of replacing the page, and success names the saved file.
 */
function ExportDialog({ t, status, onClose }) {
  const [choice, setChoice] = useState({ settings: true, secrets: status.hasPassphrase, skills: true, plugins: true })
  // Encrypted by default whenever a passphrase exists; API keys force it on.
  const [encryptChoice, setEncryptChoice] = useState(status.hasPassphrase)
  const encrypt = status.hasPassphrase && (encryptChoice || choice.secrets)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)
  const requestClose = () => { if (!busy) onClose() }
  const none = CATEGORY_IDS.every(id => !choice[id])
  const notes = status.hasPassphrase ? {} : { secrets: t('exportNoPass') }
  const available = status.hasPassphrase ? undefined : ['settings', 'skills', 'plugins']
  const download = async () => {
    setBusy(true)
    setError(null)
    try {
      const categories = CATEGORY_IDS.filter(id => choice[id]).join(',')
      const response = await fetch(`${ROUTE}/export?categories=${encodeURIComponent(categories)}&encrypt=${encrypt ? '1' : '0'}`, { cache: 'no-store' })
      if (!response.ok) {
        let data = null
        try { data = await response.json() } catch { /* not JSON */ }
        throw Object.assign(new Error(data?.error?.message ?? `HTTP ${String(response.status)}`), { code: data?.error?.code ?? 'failed' })
      }
      const name = /filename="([^"]+)"/u.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'dsh-backup.dshbackup'
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setDone(name)
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  const footer = done !== null
    ? [closeButton(t, requestClose, t('ok'))]
    : [closeButton(t, requestClose, t('cancel'), busy), h('button', { key: 'go', type: 'button', className: 'dgs-btn', disabled: none || busy, onClick: download },
        busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('exportAction'))]
  // A new key when done remounts the dialog, so its focus moves to OK instead of falling to the page.
  return h(Modal, { key: done !== null ? 'done' : 'form', title: t('exportTitle'), onClose: requestClose, busy, footer },
    done !== null
      ? h('p', { className: 'dgs-modal-text', role: 'status' }, t('exportDone', { name: done }))
      : h(React.Fragment, null,
        h('p', { className: 'dgs-modal-text' }, t('exportBody')),
        h(CategoryPicker, { t, value: choice, onChange: setChoice, available, notes }),
        // With API keys chosen, encryption is required: the box stays checked at full strength, not greyed out.
        h('label', { className: 'dgs-option', 'data-disabled': !status.hasPassphrase ? '' : undefined, 'data-locked': status.hasPassphrase && choice.secrets ? '' : undefined },
          h('input', {
            type: 'checkbox', checked: encrypt, disabled: !status.hasPassphrase || choice.secrets,
            onChange: e => setEncryptChoice(e.target.checked),
          }),
          h('span', { className: 'dgs-check-text' },
            h('span', null, t('exportEncryptOption')),
            h('span', { className: 'dgs-desc' }, !status.hasPassphrase ? t('exportEncryptNoPass') : choice.secrets ? t('exportEncryptRequired') : t('exportEncryptHint')))),
        error !== null && h('p', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, errorText(t, error))))
}

/**
 * Apply a backup's chosen categories. `source` is { kind: 'file', file } or { kind: 'local', name }.
 * The Host describes the backup first, so the user sees what it holds before anything changes.
 */
function ApplyBackupDialog({ t, source, onClose }) {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState(null)
  const [passphrase, setPassphrase] = useState('')
  const [choice, setChoice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const passId = useId()
  const describe = async (phrase) => {
    setError(null)
    try {
      const value = source.kind === 'file'
        ? await apiBytes('inspect', source.file, phrase)
        : await api('inspect-local', { name: source.name, passphrase: phrase })
      setInfo(value)
      if (!value.needsPassphrase) {
        const present = value.categories ?? []
        setChoice(Object.fromEntries(CATEGORY_IDS.map(id => [id, present.includes(id)])))
      }
    } catch (caught) {
      setError(caught)
    }
  }
  React.useEffect(() => { void describe('') }, [])
  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      const categories = CATEGORY_IDS.filter(id => choice[id])
      const outcome = source.kind === 'file'
        ? await apiBytes(`import?categories=${encodeURIComponent(categories.join(','))}`, source.file, passphrase)
        : await api('restore-local', { name: source.name, categories, passphrase })
      // The result shows here, where the user acted; the page's card does not repeat it.
      await api('dismiss-result').catch(() => {})
      await statusStore.refresh()
      setResult(outcome)
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  const title = source.kind === 'file' ? t('importTitle') : t('versionRestoreTitle')
  let body
  if (result !== null) {
    const warnings = Array.isArray(result.warnings) ? result.warnings : []
    return h(Modal, { key: 'done', title, onClose: () => onClose(result), footer: [closeButton(t, () => onClose(result), t('ok'))] },
      h('p', { className: 'dgs-modal-text', role: 'status' }, resultSummary(t, result), result.reloadSuggested ? ` ${t('restartHint')}` : ''),
      result.applied?.length > 0 && h('ul', { className: 'dgs-list' }, result.applied.map(item => h('li', { key: `${item.kind}:${item.name}` }, itemText(t, item)))),
      warnings.length > 0 && h(React.Fragment, null,
        h('p', { className: 'dgs-desc', 'data-error': '' }, t('warnings')),
        h('ul', { className: 'dgs-list' }, warnings.slice(0, 8).map((w, i) => h('li', { key: i }, warningText(t, w))))),
      result.backupName && h('p', { className: 'dgs-desc' }, t('importBackedUp')))
  }
  if (info === null && error === null) body = h('p', { className: 'dgs-modal-text' }, h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('reading'))
  else if (info?.needsPassphrase) {
    body = h('form', { className: 'dgs-field', onSubmit: (e) => { e.preventDefault(); void describe(passphrase) } },
      h('p', { className: 'dgs-modal-text' }, t(source.kind === 'file' ? 'archiveLocked' : 'versionLocked')),
      h('label', { className: 'dgs-label', htmlFor: passId }, t('passLabel')),
      h('input', { id: passId, className: 'dgs-input', type: 'password', value: passphrase, autoFocus: true, onChange: e => setPassphrase(e.target.value) }))
  } else if (info !== null && choice !== null) {
    const meta = [info.createdAt && formatTime(info.createdAt), info.host].filter(Boolean).join(' · ')
    // Variables that change how programs start are never imported from a file; they are named apart.
    const risky = choice.secrets && source.kind === 'file' ? info.riskyEnv ?? [] : []
    const keys = choice.secrets ? (info.secretNames ?? []).filter(name => !risky.includes(name)) : []
    const sources = choice.plugins ? info.pluginSources ?? [] : []
    body = h(React.Fragment, null,
      h('p', { className: 'dgs-modal-text' }, t(source.kind === 'file' ? 'importBody' : 'versionRestoreBody', { meta })),
      h(CategoryPicker, { t, value: choice, onChange: setChoice, available: info.categories ?? [], notes: Object.fromEntries(CATEGORY_IDS.map(id => [id, t(`applyNote.${id}`)])) }),
      (keys.length > 0 || sources.length > 0 || risky.length > 0) && h('div', { className: 'dgs-import-list' },
        keys.length > 0 && h('div', { className: 'dgs-label' }, t('importKeys')),
        keys.length > 0 && h(Chips, { t, items: keys.map(name => ({ label: name })), max: 12 }),
        risky.length > 0 && h('p', { className: 'dgs-desc', 'data-error': '' }, t('importRiskyEnv', { names: risky.join(t('listSep')) })),
        sources.length > 0 && h('div', { className: 'dgs-label' }, t('importSources')),
        // Every source is listed: this is what the user checks before plugins are installed.
        sources.length > 0 && h('div', { className: 'dgs-import-sources' }, sources.map(item => h('div', { key: item.name, className: 'dgs-import-row', title: item.source },
          h('b', null, item.name), h('span', null, item.source))))),
      // Fall back to names alone for a Host that does not send the sources yet.
      choice.plugins && sources.length === 0 && info.plugins.length > 0 && h('p', { className: 'dgs-desc' }, t('importPlugins', { names: info.plugins.join(t('listSep')) })),
      source.kind === 'file' && h('div', { className: 'dgs-trust', role: 'note' }, h(Icon, { name: 'warn', size: 14 }), h('span', null, t('importTrust'))),
      h('p', { className: 'dgs-desc' }, t('importSafety')))
  }
  const canApply = info !== null && !info.needsPassphrase && choice !== null && CATEGORY_IDS.some(id => choice[id])
  const footer = [
    // While it runs, Cancel cannot drop a result the user would then never see.
    h('button', { key: 'cancel', type: 'button', className: 'dgs-obtn dgs-obtn-md', onClick: () => onClose(null), disabled: busy, 'data-autofocus': '' }, t('cancel')),
    info?.needsPassphrase
      ? h('button', { key: 'unlock', type: 'button', className: 'dgs-btn', disabled: passphrase === '', onClick: () => describe(passphrase) }, t('unlock'))
      : h('button', { key: 'apply', type: 'button', className: 'dgs-btn', disabled: !canApply || busy, onClick: apply },
        busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), source.kind === 'file' ? t('importAction') : t('restoreAction')),
  ]
  return h(Modal, { key: 'form', title, onClose: () => { if (!busy) onClose(null) }, busy, footer },
    body, error !== null && h('p', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, errorText(t, error)))
}

/** Pick a .dshbackup file; the chosen file opens the apply dialog. */
function pickBackupFile(onFile) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.dshbackup,application/octet-stream'
  input.addEventListener('change', () => { if (input.files?.[0]) onFile(input.files[0]) }, { once: true })
  input.click()
}
