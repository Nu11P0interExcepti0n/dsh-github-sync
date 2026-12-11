// Fragment of client.js: preview, export, import and version dialogs.

function closeButton(t, onClose, label) {
  return h('button', { type: 'button', className: 'dgs-link', onClick: onClose, 'data-autofocus': '' }, label ?? t('close'))
}

/** What a sync would do, read from the Host's plan. */
function PreviewDialog({ t, onClose, onSync, busy }) {
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState(null)
  React.useEffect(() => {
    let live = true
    api('preview').then((value) => { if (live) setPlan(value) }).catch((caught) => { if (live) setError(caught) })
    return () => { live = false }
  }, [])
  const total = plan === null ? 0
    : ['push', 'pull', 'deleteRemote', 'deleteLocal', 'conflicts'].reduce((n, key) => n + (plan[key]?.length ?? 0), 0)
  let body
  if (error !== null) body = h('p', { className: 'dgs-modal-text', 'data-error': '' }, errorText(t, error))
  else if (plan === null) body = h('p', { className: 'dgs-modal-text' }, h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('previewLoading'))
  else if (total === 0) body = h('p', { className: 'dgs-modal-text' }, t('previewEmpty'))
  else {
    body = h(React.Fragment, null,
      h(ItemGroups, { t, groups: [
        [t('previewPush'), plan.push], [t('previewPull'), plan.pull], [t('previewDeleteRemote'), plan.deleteRemote],
        [t('previewDeleteLocal'), plan.deleteLocal], [t('previewConflicts'), plan.conflicts],
      ] }),
      plan.secretsSkipped && h('p', { className: 'dgs-desc' }, t('secretsSkipped')))
  }
  const footer = [
    closeButton(t, onClose),
    plan !== null && total > 0 && h('button', { key: 'sync', type: 'button', className: 'dgs-btn', disabled: busy, onClick: () => { onClose(); onSync() } }, t('syncNow')),
  ]
  return h(Modal, { title: t('previewTitle'), onClose, footer }, body)
}

/** Choose categories, then download one .dshbackup file. */
function ExportDialog({ t, status, onClose }) {
  const [choice, setChoice] = useState({ settings: true, secrets: status.hasPassphrase, skills: true, plugins: true })
  const none = CATEGORY_IDS.every(id => !choice[id])
  const notes = status.hasPassphrase ? {} : { secrets: t('exportNoPass') }
  const available = status.hasPassphrase ? undefined : ['settings', 'skills', 'plugins']
  const download = () => {
    const categories = CATEGORY_IDS.filter(id => choice[id]).join(',')
    const link = document.createElement('a')
    link.href = `${ROUTE}/export?categories=${encodeURIComponent(categories)}&encrypt=${choice.secrets ? '1' : '0'}`
    link.rel = 'noopener'
    link.click()
    onClose()
  }
  return h(Modal, {
    title: t('exportTitle'), onClose,
    footer: [closeButton(t, onClose, t('cancel')), h('button', { key: 'go', type: 'button', className: 'dgs-btn', disabled: none, onClick: download }, t('exportAction'))],
  },
  h('p', { className: 'dgs-modal-text' }, t('exportBody')),
  h(CategoryPicker, { t, value: choice, onChange: setChoice, available, notes }),
  choice.secrets && h('p', { className: 'dgs-desc' }, t('exportEncrypted')))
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
      const result = source.kind === 'file'
        ? await apiBytes(`import?categories=${encodeURIComponent(categories.join(','))}`, source.file, passphrase)
        : await api('restore-local', { name: source.name, categories, passphrase })
      await statusStore.refresh()
      onClose(result)
    } catch (caught) {
      setError(caught)
      setBusy(false)
    }
  }
  const title = source.kind === 'file' ? t('importTitle') : t('versionRestoreTitle')
  let body
  if (info === null && error === null) body = h('p', { className: 'dgs-modal-text' }, h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('reading'))
  else if (info?.needsPassphrase) {
    body = h('form', { className: 'dgs-field', onSubmit: (e) => { e.preventDefault(); void describe(passphrase) } },
      h('p', { className: 'dgs-modal-text' }, t('archiveLocked')),
      h('label', { className: 'dgs-label', htmlFor: passId }, t('passLabel')),
      h('input', { id: passId, className: 'dgs-input', type: 'password', value: passphrase, autoFocus: true, onChange: e => setPassphrase(e.target.value) }))
  } else if (info !== null && choice !== null) {
    const meta = [info.createdAt && formatTime(info.createdAt), info.host].filter(Boolean).join(' · ')
    body = h(React.Fragment, null,
      h('p', { className: 'dgs-modal-text' }, t(source.kind === 'file' ? 'importBody' : 'versionRestoreBody', { meta })),
      h(CategoryPicker, { t, value: choice, onChange: setChoice, available: info.categories ?? [] }),
      choice.plugins && info.plugins.length > 0 && h('p', { className: 'dgs-desc' }, t('importPlugins', { names: info.plugins.join(t('listSep')) })),
      h('p', { className: 'dgs-desc' }, t('importSafety')))
  }
  const canApply = info !== null && !info.needsPassphrase && choice !== null && CATEGORY_IDS.some(id => choice[id])
  const footer = [
    closeButton(t, () => onClose(null), t('cancel')),
    info?.needsPassphrase
      ? h('button', { key: 'unlock', type: 'button', className: 'dgs-btn', disabled: passphrase === '', onClick: () => describe(passphrase) }, t('unlock'))
      : h('button', { key: 'apply', type: 'button', className: 'dgs-btn', disabled: !canApply || busy, onClick: apply },
        busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), source.kind === 'file' ? t('importAction') : t('restoreAction2')),
  ]
  return h(Modal, { title, onClose: () => { if (!busy) onClose(null) }, footer },
    body, error !== null && h('p', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, errorText(t, error)))
}

/** Local backups, newest first; restoring one opens the apply dialog. */
function VersionsDialog({ t, status, onClose, onRestore }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const backupNow = async () => {
    setBusy(true)
    setError(null)
    try { statusStore.set((await api('backup')).status) } catch (caught) { setError(caught) } finally { setBusy(false) }
  }
  const list = status.backups ?? []
  return h(Modal, {
    title: t('versionsTitle'), onClose, wide: true,
    footer: [
      h(LinkButton, { key: 'now', onClick: backupNow, disabled: busy || status.running !== null, busy }, t('backupNow')),
      closeButton(t, onClose),
    ],
  },
  list.length === 0
    ? h('p', { className: 'dgs-modal-text' }, t('versionsEmpty'))
    : h('ul', { className: 'dgs-versions' }, list.map(entry => h('li', { key: entry.name, className: 'dgs-version' },
      h('div', { className: 'dgs-text' },
        h('div', { className: 'dgs-title' }, formatTime(entry.at, true)),
        h('div', { className: 'dgs-desc' }, `${t(`reason.${entry.reason}`)} · ${formatSize(entry.size)}`)),
      h(LinkButton, { onClick: () => onRestore(entry.name) }, t('restoreAction2'))))),
  error !== null && h('p', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, errorText(t, error)))
}

/** Pick a .dshbackup file; the chosen file opens the apply dialog. */
function pickBackupFile(onFile) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.dshbackup,application/octet-stream'
  input.addEventListener('change', () => { if (input.files?.[0]) onFile(input.files[0]) }, { once: true })
  input.click()
}
