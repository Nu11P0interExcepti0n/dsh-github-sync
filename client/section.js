// Fragment of client.js: the Sync & backup settings page. Prompts follow the Host's status,
// so they survive closing Settings; only transient feedback lives in component state.

function InlineConfirm({ t, text, danger, onConfirm, onCancel }) {
  const ref = React.useRef(null)
  React.useEffect(() => { ref.current?.focus() }, [])
  return h('div', { className: 'dgs-confirm', 'data-danger': danger ? '' : undefined, role: 'alertdialog', 'aria-label': text,
    onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); onCancel() } } },
  h('p', null, text),
  h('div', { className: 'dgs-form-actions' },
    h(LinkButton, { onClick: onCancel }, t('cancel')),
    h('button', { ref, type: 'button', className: 'dgs-btn', 'data-danger': danger ? '' : undefined, onClick: onConfirm }, t('confirm'))))
}

function ResultSummary({ t, result }) {
  const count = list => (Array.isArray(list) ? list.length : 0)
  if (result.kind === 'import') {
    const n = count(result.applied)
    return h('span', null, `${t(`done.${result.label === 'file' ? 'import' : 'version'}`)}${n === 0 ? t('resultNone') : t('resultApplied', { n })}${result.reloadSuggested ? ` ${t('restartHint')}` : ''}`)
  }
  const up = count(result.push) + count(result.deleteRemote)
  const down = count(result.pull) + count(result.deleteLocal)
  const parts = []
  if (up > 0) parts.push(t('resultUp', { n: up }))
  if (down > 0) parts.push(t('resultDown', { n: down }))
  const text = parts.length === 0 ? t('resultNone') : parts.join(t('listSep'))
  const extra = [result.reloadSuggested && t('restartHint'), result.secretsSkipped && t('secretsSkipped')].filter(Boolean).join(' ')
  return h('span', null, `${t(`done.${result.kind}`)}${text}${extra ? ` ${extra}` : ''}`)
}

function SyncSection({ t }) {
  const { value: status, error: pollError } = useSyncExternalStore(statusStore.subscribe, statusStore.getSnapshot)
  const [editing, setEditing] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [created, setCreated] = useState(null)
  const [dismissedResult, setDismissedResult] = useState(null)

  if (status === undefined) {
    return h('div', { className: 'dgs' }, h(Row, {
      title: t('title'), strong: true,
      desc: pollError === undefined ? t('loading') : errorText(t, pollError), descState: pollError === undefined ? undefined : 'error',
    }))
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
  const s = status.settings
  const connected = status.connected
  const pending = status.pendingChoice
  const repoText = status.repo ? `github://${status.repo.owner}/${status.repo.name}` : ''
  const last = status.lastResult

  let headerDesc
  let headerState
  if (!connected) headerDesc = t('notConnected')
  else if (busy) headerDesc = `${t(`running.${running}`)} · ${repoText}`
  else if (last?.ok === false && last.kind !== 'import' && last.kind !== 'backup') {
    headerDesc = t(`failed.${last.kind === 'restore' ? 'restore' : 'sync'}`, { time: formatTime(last.at), message: errorText(t, last.error) })
    headerState = 'error'
  } else headerDesc = `${status.lastSync ? t('lastSynced', { time: formatTime(status.lastSync) }) : t('neverSynced')} · ${repoText}`

  const header = h(Row, { title: t('title'), strong: true, desc: headerDesc, descState: headerState, live: true },
    connected
      ? [
          h(LinkButton, { key: 'sync', onClick: operate('sync'), disabled: running !== null || pending !== null, busy }, busy ? t(`running.${running}`) : t('syncNow')),
          h(LinkButton, { key: 'edit', onClick: () => setEditing(!editing), disabled: busy, expanded: editing }, t('edit')),
        ]
      : !editing && h('button', { type: 'button', className: 'dgs-btn', onClick: () => setEditing(true) }, t('connect')))

  const alerts = []
  if (pollError?.code === 'offline') alerts.push(h(Alert, { key: 'offline', error: true }, h('p', null, errorText(t, pollError))))
  if (actionError !== null) alerts.push(h(Alert, { key: 'err', error: true }, h('p', null, errorText(t, actionError)),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setActionError(null) }, t('ok')))))
  if (created !== null && connected) alerts.push(h(Alert, { key: 'created' }, h('p', null, t('created', { repo: created })),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setCreated(null) }, t('ok')))))
  if (connected && pending !== null && !busy) {
    alerts.push(h(Alert, { key: 'offer', tone: 'warn' },
      h('p', null, h('strong', null, t('foundBackup'))),
      h('p', null, t(pending.updatedBy ? 'foundBackupBody' : 'foundBackupBodyBare', {
        repo: `${status.repo.owner}/${status.repo.name}`, time: formatTime(pending.updatedAt), host: pending.updatedBy ?? '',
      })),
      !status.hasPassphrase && h('p', null, t('offerNoPass')),
      h('div', { className: 'dgs-form-actions' },
        h('button', { type: 'button', className: 'dgs-btn', onClick: operate('restore') }, t('restoreNow')),
        h(LinkButton, { onClick: operate('merge') }, t('mergeInstead')),
        pending.dismissed !== true && h(LinkButton, { onClick: guard(async () => statusStore.set(await api('dismiss'))) }, t('later')))))
  }
  if (connected && status.conflicts.length > 0 && !busy) alerts.push(h(Alert, { key: 'conflicts', tone: 'warn' },
    h('p', null, h('strong', null, t('conflictTitle', { n: status.conflicts.length }))),
    h('p', null, t('conflictBody', { items: status.conflicts.map(item => itemText(t, item)).join(t('listSep')) })),
    h('div', { className: 'dgs-form-actions' },
      h(LinkButton, { onClick: operate('resolve', { choice: 'local' }) }, t('keepLocal')),
      h(LinkButton, { onClick: operate('resolve', { choice: 'remote' }) }, t('keepRemote')))))
  if (last?.ok === true && !busy && status.conflicts.length === 0 && last.kind !== 'backup' && dismissedResult !== last.at) {
    const warnings = Array.isArray(last.warnings) ? last.warnings : []
    alerts.push(h(Alert, { key: 'result', error: warnings.length > 0 },
      h('p', null, h(ResultSummary, { t, result: last })),
      warnings.length > 0 && h(React.Fragment, null,
        h('p', null, t('warnings')),
        h('ul', { className: 'dgs-list' }, warnings.slice(0, 8).map((w, i) => h('li', { key: i }, warningText(t, w))))),
      h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setDismissedResult(last.at) }, t('ok')))))
  }

  const confirmRow = (name, text, danger, onConfirm) => h(InlineConfirm, { t, text, danger, onConfirm, onCancel: () => setConfirming(null) })
  const minutes = n => (n === 60 ? t('hour') : t('minutes', { n }))
  const needRepo = !connected ? t('needConnect') : undefined
  const categories = s.categories
  const latest = status.backups?.[0]

  const rows = [
    h(Row, { key: 'preview', title: t('preview'), desc: needRepo },
      h(LinkButton, { onClick: () => setDialog({ kind: 'preview' }), disabled: !connected || running !== null || pending !== null }, t('previewAction'))),
    h(Row, { key: 'auto', title: t('autoSync'), desc: connected && pending !== null ? t('autoPaused') : undefined }, h(Segmented, {
      label: t('autoSync'), value: s.interval, disabled: busy,
      options: [0, 3, 15, 30, 60].map(n => ({ value: n, label: n === 0 ? t('off') : minutes(n) })),
      onChange: interval => save({ interval }),
    })),
    h(Row, { key: 'mode', title: t('mode'), desc: t('modeHint') }, h(Segmented, {
      label: t('mode'), value: s.mode, disabled: busy,
      options: [{ value: 'two-way', label: t('twoWay') }, { value: 'backup-only', label: t('backupOnly') }],
      onChange: mode => save({ mode }),
    })),
    h(Row, { key: 'restore', title: t('restore'), desc: needRepo ?? t('restoreHint'), stack: confirming === 'restore' },
      confirming === 'restore'
        ? confirmRow('restore', t('restoreConfirm'), false, operate('restore'))
        : h(LinkButton, { onClick: () => setConfirming('restore'), disabled: !connected || running !== null }, t('restoreAction'))),
    h('div', { key: 'what-head', className: 'dgs-subhead' }, t('whatToSync')),
    ...CATEGORY_IDS.map(id => h(Row, {
      key: `cat-${id}`, title: t(`category.${id}`),
      desc: id === 'secrets'
        ? (status.hasPassphrase ? t('category.secretsHintSync', { excluded: s.excludeSecrets.join(', ') || '—' }) : t('passNeeded'))
        : t(`category.${id}Hint`),
    }, h(Segmented, {
      label: t(`category.${id}`), value: categories[id] === true, disabled: busy,
      options: [{ value: false, label: t('off') }, { value: true, label: t('on') }],
      onChange: on => save({ categories: { [id]: on } }),
    }))),
    h('div', { key: 'local-head', className: 'dgs-subhead' }, t('localHead')),
    h(Row, { key: 'export', title: t('export'), desc: t('exportHint') },
      h(LinkButton, { onClick: () => setDialog({ kind: 'export' }) }, t('exportAction2'))),
    h(Row, { key: 'import', title: t('import'), desc: t('importHint') },
      h(LinkButton, { onClick: () => pickBackupFile(file => setDialog({ kind: 'apply', source: { kind: 'file', file } })), disabled: running !== null }, t('importAction2'))),
    h(Row, { key: 'auto-backup', title: t('autoBackup'), desc: t('autoBackupHint') }, h(Segmented, {
      label: t('autoBackup'), value: s.backupInterval,
      options: [0, 60, 360, 1440, 10080].map(n => ({ value: n, label: t(`every.${n}`) })),
      onChange: backupInterval => save({ backupInterval }),
    })),
    h(Row, { key: 'keep', title: t('backupKeep') }, h(Segmented, {
      label: t('backupKeep'), value: s.backupKeep,
      options: [3, 7, 14, 30].map(n => ({ value: n, label: String(n) })),
      onChange: backupKeep => save({ backupKeep }),
    })),
    h(Row, { key: 'folder', title: t('backupFolder'), desc: status.backupDir }, [
      status.canChooseFolder && h(LinkButton, { key: 'change', onClick: guard(async () => statusStore.set(await api('choose-folder'))) }, t('change')),
      status.backupDirCustom && h(LinkButton, { key: 'reset', onClick: () => save({ backupDir: null }) }, t('resetFolder')),
      h(LinkButton, { key: 'show', onClick: guard(() => api('reveal')) }, t('show')),
    ]),
    h(Row, {
      key: 'versions', title: t('versions'),
      desc: latest === undefined ? t('versionsNone') : t('versionsSummary', { n: status.backups.length, time: formatTime(latest.at, true) }),
    }, [
      h(LinkButton, { key: 'list', onClick: () => setDialog({ kind: 'versions' }), disabled: (status.backups?.length ?? 0) === 0 }, t('versionsOpen')),
      h(LinkButton, { key: 'now', onClick: guard(async () => statusStore.set((await api('backup')).status)), disabled: running !== null, busy: running === 'backup' }, t('backupNow')),
    ]),
    h(Row, { key: 'contents', title: t('contents'), desc: `${t('contentsBody')} ${t('agentTool')}` }),
    connected && h(Row, { key: 'disconnect', title: t('disconnect'), desc: t('disconnectHint'), stack: confirming === 'disconnect' },
      confirming === 'disconnect'
        ? confirmRow('disconnect', t('disconnectConfirm'), true, disconnect)
        : h(LinkButton, { danger: true, onClick: () => setConfirming('disconnect'), disabled: busy }, t('disconnect'))),
  ]

  let modal = null
  if (dialog?.kind === 'preview') {
    modal = h(PreviewDialog, {
      t, busy, onClose: () => setDialog(null),
      // A preview made before Restore or Merge was chosen syncs as a merge, which keeps both sides.
      onSync: operate(pending !== null ? 'merge' : 'sync'),
      onResolve: choice => operate(pending !== null ? 'merge' : 'resolve', { choice })(),
    })
  }
  else if (dialog?.kind === 'export') modal = h(ExportDialog, { t, status, onClose: () => setDialog(null) })
  else if (dialog?.kind === 'versions') {
    modal = h(VersionsDialog, { t, status, onClose: () => setDialog(null), onRestore: name => setDialog({ kind: 'apply', source: { kind: 'local', name } }) })
  } else if (dialog?.kind === 'apply') {
    modal = h(ApplyBackupDialog, { t, source: dialog.source, onClose: () => setDialog(null) })
  }

  return h('div', { className: 'dgs' }, header,
    editing && h('div', { className: 'dgs-row', 'data-stack': '' },
      h(ConnectForm, { t, status, onDone: (result) => { setEditing(false); setCreated(result.created ? `${result.repo.owner}/${result.repo.name}` : null) }, onCancel: () => setEditing(false) })),
    alerts.length > 0 && h('div', { className: 'dgs-alerts' }, alerts),
    rows, modal)
}

function SyncIcon({ size = 16 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M13.5 8a5.5 5.5 0 0 1-9.9 3.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
    h('path', { d: 'M12.6 2.2v2.6H10M3.4 13.8v-2.6H6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
}
