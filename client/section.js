// Fragment of client.js: the Sync & backup settings page.
// Order: a status card that says what happened and what needs you; GitHub sync; what to sync
// (with what each category holds on this computer); local backups; advanced. Prompts follow
// the Host's status, so they survive closing Settings.

function SyncSection({ t }) {
  const { value: status, error: pollError } = useSyncExternalStore(statusStore.subscribe, statusStore.getSnapshot)
  const inv = useSyncExternalStore(inventoryStore.subscribe, inventoryStore.getSnapshot)
  const [editing, setEditing] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [created, setCreated] = useState(null)
  const [backupNote, setBackupNote] = useState(null)
  const [passOpen, setPassOpen] = useState(false)

  if (status === undefined) {
    return h('div', { className: 'dgs' }, h('div', { className: 'dgs-card' }, h('div', { className: 'dgs-card-main' }, h('div', { className: 'dgs-text' },
      h('div', { className: 'dgs-card-title' }, t('title')),
      h('div', { className: 'dgs-desc', 'data-error': pollError === undefined ? undefined : '' }, pollError === undefined ? t('loading') : errorText(t, pollError))))))
  }

  const running = status.running ?? null
  const busy = running !== null && running !== 'preview'
  const guard = action => async (...args) => {
    setActionError(null)
    try {
      await action(...args)
    } catch (error) {
      // Another sync (automatic or from the agent) already runs: show it instead of an error.
      if (error?.code === 'busy') await statusStore.refresh()
      else setActionError(error)
    }
  }
  const operate = (name, body) => guard(async () => {
    setConfirming(null)
    await startOperation(name, body)
  })
  const save = guard(async patch => statusStore.set(await api('settings', patch)))
  const disconnect = guard(async () => {
    setConfirming(null); setCreated(null); setEditing(false)
    statusStore.set(await api('disconnect'))
  })
  const backupNow = guard(async () => {
    const result = await api('backup')
    statusStore.set(result.status)
    setBackupNote(result.unchanged ? t('backupUnchanged') : t('backupDone'))
  })
  const openPassphrase = () => {
    setPassOpen(true)
    // The passphrase row sits in Advanced; bring it into view.
    setTimeout(() => document.getElementById('dgs-passphrase')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0)
  }
  const s = status.settings
  const connected = status.connected
  const pending = status.pendingChoice
  const last = status.lastResult
  const minutes = n => (n === 60 ? t('hour') : t('minutes', { n }))

  const notices = []
  if (pollError?.code === 'offline') notices.push(h(Alert, { key: 'offline', error: true }, h('p', null, errorText(t, pollError))))
  if (actionError !== null) notices.push(h(Alert, { key: 'err', error: true }, h('p', null, errorText(t, actionError)),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setActionError(null) }, t('ok')))))
  if (created !== null && connected) notices.push(h(Alert, { key: 'created' }, h('p', null, t('created', { repo: created })),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setCreated(null) }, t('ok')))))
  if (connected && pending !== null && !busy) {
    if (pending.dismissed === true) {
      // "Later" folds the prompt into one line; automatic sync stays paused until a choice is made.
      notices.push(h(Alert, { key: 'offer', tone: 'warn' }, h('div', { className: 'dgs-inline-notice' },
        h('span', null, t('offerLater')),
        h(LinkButton, { onClick: guard(async () => statusStore.set(await api('undismiss'))) }, t('offerShow')))))
    } else {
      notices.push(h(Alert, { key: 'offer', tone: 'warn' },
        h('p', null, t(pending.updatedBy ? 'foundBackupBody' : 'foundBackupBodyBare', {
          repo: `${status.repo.owner}/${status.repo.name}`, time: formatTime(pending.updatedAt), host: pending.updatedBy ?? '',
        })),
        !status.hasPassphrase && h('p', null, t('offerNoPass')),
        h('div', { className: 'dgs-form-actions' },
          h('button', { type: 'button', className: 'dgs-btn', onClick: operate('restore') }, t('restoreNow')),
          h(LinkButton, { onClick: operate('merge') }, t('mergeInstead')),
          h(LinkButton, { onClick: () => setDialog({ kind: 'preview' }) }, t('previewFirst')),
          h(LinkButton, { onClick: guard(async () => statusStore.set(await api('dismiss'))) }, t('later')))))
    }
  }
  if (connected && status.conflicts.length > 0 && !busy) notices.push(h(Alert, { key: 'conflicts', tone: 'warn' },
    h('p', null, t('conflictBody', { items: status.conflicts.map(item => itemText(t, item)).join(t('listSep')) })),
    h('div', { className: 'dgs-form-actions' },
      h('button', { type: 'button', className: 'dgs-btn', onClick: () => setDialog({ kind: 'preview' }) }, t('viewDiff')),
      h(LinkButton, { onClick: operate('resolve', { choice: 'local' }) }, t('keepLocal')),
      h(LinkButton, { onClick: operate('resolve', { choice: 'remote' }) }, t('keepRemote')))))
  if (last?.ok === true && !busy && status.conflicts.length === 0 && last.kind !== 'backup' && last.dismissed !== true) {
    const warnings = Array.isArray(last.warnings) ? last.warnings : []
    const notes = Array.isArray(last.notes) ? last.notes : []
    const extra = [last.reloadSuggested && t('restartHint'), last.secretsSkipped && t('secretsSkipped')].filter(Boolean)
    // A routine sync with nothing to say stays quiet; the headline already shows its time.
    if (warnings.length > 0 || notes.length > 0 || extra.length > 0 || last.kind !== 'sync') {
      notices.push(h(Alert, { key: 'result', error: warnings.length > 0, tone: warnings.length === 0 && notes.length > 0 ? 'warn' : undefined },
        h('p', null, resultSummary(t, last), extra.length > 0 ? ` ${extra.join(' ')}` : ''),
        warnings.length > 0 && h(React.Fragment, null,
          h('p', null, t('warnings')),
          h('ul', { className: 'dgs-list' }, warnings.slice(0, 8).map((w, i) => h('li', { key: i }, warningText(t, w))))),
        notes.length > 0 && h('ul', { className: 'dgs-list' }, notes.map((note, i) => h('li', { key: i }, noteText(t, note)))),
        h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: guard(async () => statusStore.set(await api('dismiss-result'))) }, t('ok')))))
    }
  }

  const backups = status.backups ?? []
  // While a found backup waits for Restore or Merge, the card holds those choices; the rows would repeat them.
  const githubSection = connected && h(Section, { title: t('section.github') },
    pending === null && h(Row, { title: t('preview'), desc: t('previewHint') },
      h(LinkButton, { onClick: () => setDialog({ kind: 'preview' }), disabled: running !== null }, t('previewAction'))),
    h(Row, { title: t('autoSync'), desc: pending !== null ? t('autoPaused') : s.interval === 0 ? t('autoSyncOffHint') : t('autoSyncHint') }, h(Segmented, {
      label: t('autoSync'), value: s.interval, disabled: busy,
      options: [0, 5, 15, 60].map(n => ({ value: n, label: n === 0 ? t('off') : minutes(n) })),
      onChange: interval => save({ interval }),
    })),
    h(Row, { title: t('mode'), desc: t(s.mode === 'two-way' ? 'modeTwoWayHint' : 'modeUploadHint') }, h(Segmented, {
      label: t('mode'), value: s.mode, disabled: busy,
      options: [{ value: 'two-way', label: t('twoWay') }, { value: 'backup-only', label: t('backupOnly') }],
      onChange: mode => save({ mode }),
    })),
    pending === null && h(Row, { title: t('restore'), desc: t('restoreHint'), stack: confirming === 'restore' },
      confirming === 'restore'
        ? h(InlineConfirm, { t, text: t('restoreConfirm'), confirmLabel: t('restoreAction2'), onConfirm: operate('restore'), onCancel: () => setConfirming(null) })
        : h(LinkButton, { onClick: () => setConfirming('restore'), disabled: running !== null }, t('restoreAction'))))

  const whatSection = h(Section, { title: t('whatToSync'), aside: h('span', { className: 'dgs-section-note' }, t('whatToSyncNote')) },
    CATEGORY_IDS.map(id => h(CategoryRow, {
      key: id, t, id, inv, status, on: s.categories[id] === true, disabled: busy,
      onChange: on => save({ categories: { [id]: on } }), onSetPass: openPassphrase,
    })),
    h('p', { className: 'dgs-footnote' }, t('notSynced')))

  const backupDesc = status.backupError
    ? t('backupFailed', { time: relativeTime(t, status.backupError.at), message: errorText(t, status.backupError.error) })
    : backupNote ?? (backups.length === 0 ? t('versionsNone') : t('versionsSummary', { n: backups.length, time: relativeTime(t, backups[0].at) }))
  const localSection = h(Section, { title: t('section.local'), aside: h('span', { className: 'dgs-section-note' }, t('localNote')) },
    h(Row, { title: t('autoBackup'), desc: t('autoBackupHint') }, h(Segmented, {
      label: t('autoBackup'), value: s.backupInterval,
      options: [0, 60, 1440, 10080].map(n => ({ value: n, label: t(`every.${n}`) })),
      onChange: backupInterval => save({ backupInterval }),
    })),
    h(Row, { title: t('backupKeep'), desc: t('backupKeepHint') }, h(Segmented, {
      label: t('backupKeep'), value: s.backupKeep,
      options: [10, 30, 100].map(n => ({ value: n, label: t('copies', { n }) })),
      onChange: backupKeep => save({ backupKeep }),
    })),
    h(Row, { title: t('backupFolder'), desc: status.backupDir }, [
      status.canChooseFolder && h(LinkButton, { key: 'change', onClick: guard(async () => statusStore.set(await api('choose-folder'))) }, t('change')),
      status.backupDirCustom && h(LinkButton, { key: 'reset', onClick: () => save({ backupDir: null }) }, t('resetFolder')),
      h(LinkButton, { key: 'show', onClick: guard(() => api('reveal')) }, t('show')),
    ]),
    h(Row, { title: t('versions'), stack: backups.length > 0, desc: backupDesc, descState: status.backupError ? 'error' : undefined }, [
      h(LinkButton, { key: 'now', onClick: backupNow, disabled: running !== null, busy: running === 'backup' }, t('backupNow')),
      backups.length > VERSIONS_INLINE && h(LinkButton, { key: 'all', onClick: () => setDialog({ kind: 'versions' }) }, t('versionsAll', { n: backups.length })),
    ]),
    backups.length > 0 && h(VersionRows, { t, backups, limit: VERSIONS_INLINE, onRestore: name => setDialog({ kind: 'apply', source: { kind: 'local', name } }) }),
    h(Row, { title: t('exportImport'), desc: t('exportImportHint') }, [
      h(LinkButton, { key: 'export', onClick: () => setDialog({ kind: 'export' }) }, t('exportAction2')),
      h(LinkButton, { key: 'import', onClick: () => pickBackupFile(file => setDialog({ kind: 'apply', source: { kind: 'file', file } })), disabled: running !== null }, t('importAction2')),
    ]))

  const advancedSection = h(Section, { title: t('section.advanced') },
    h('div', { id: 'dgs-passphrase' }, h(PassphraseRow, { t, status, disabled: busy, open: passOpen, setOpen: setPassOpen })),
    connected && h(Row, { title: t('disconnect'), desc: t('disconnectHint'), stack: confirming === 'disconnect' },
      confirming === 'disconnect'
        ? h(InlineConfirm, { t, text: t('disconnectConfirm'), danger: true, confirmLabel: t('disconnect'), onConfirm: disconnect, onCancel: () => setConfirming(null) })
        : h(LinkButton, { danger: true, onClick: () => setConfirming('disconnect'), disabled: busy }, t('disconnect'))))

  let modal = null
  if (dialog?.kind === 'preview') {
    modal = h(PreviewDialog, {
      t, busy, pending: pending !== null, onClose: () => setDialog(null),
      onSync: operate('sync'), onRestore: operate('restore'), onMerge: operate('merge'),
      onResolve: choice => operate(pending !== null ? 'merge' : 'resolve', { choice })(),
    })
  } else if (dialog?.kind === 'export') modal = h(ExportDialog, { t, status, onClose: () => setDialog(null) })
  else if (dialog?.kind === 'versions') {
    modal = h(VersionsDialog, { t, status, onClose: () => setDialog(null), onRestore: name => setDialog({ kind: 'apply', source: { kind: 'local', name } }) })
  } else if (dialog?.kind === 'apply') {
    modal = h(ApplyBackupDialog, { t, source: dialog.source, onClose: () => setDialog(null) })
  }

  return h('div', { className: 'dgs' },
    h(StatusCard, {
      t, status, busy, running, editing, notices,
      onSync: operate('sync'), onEdit: () => setEditing(!editing), onConnect: () => setEditing(true),
    }),
    editing && h('div', { className: 'dgs-connect' },
      h(ConnectForm, { t, status, onDone: (result) => { setEditing(false); setCreated(result.created ? `${result.repo.owner}/${result.repo.name}` : null) }, onCancel: () => setEditing(false) })),
    githubSection, whatSection, localSection, advancedSection, modal)
}

function SyncIcon({ size = 16 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M13.5 8a5.5 5.5 0 0 1-9.9 3.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
    h('path', { d: 'M12.6 2.2v2.6H10M3.4 13.8v-2.6H6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
}
