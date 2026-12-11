// Fragment of client.js: the Sync & backup settings page. Prompts follow the Host's status,
// so they survive closing Settings; only transient feedback lives in component state.

function InlineConfirm({ t, text, danger, onConfirm, onCancel }) {
  const ref = React.useRef(null)
  React.useEffect(() => { ref.current?.focus() }, [])
  return h('div', { className: 'dgs-confirm', 'data-danger': danger ? '' : undefined, role: 'alertdialog', 'aria-label': text,
    onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } } },
  h('p', null, text),
  h('div', { className: 'dgs-form-actions' },
    h(LinkButton, { onClick: onCancel }, t('cancel')),
    h('button', { ref, type: 'button', className: 'dgs-btn', 'data-danger': danger ? '' : undefined, onClick: onConfirm }, t('confirm'))))
}

function ResultSummary({ t, result }) {
  const count = list => (Array.isArray(list) ? list.length : 0)
  const up = count(result.push) + count(result.deleteRemote)
  const down = count(result.pull) + count(result.deleteLocal)
  const parts = []
  if (up > 0) parts.push(t('resultUp', { n: up }))
  if (down > 0) parts.push(t('resultDown', { n: down }))
  const text = parts.length === 0 ? t('resultNone') : parts.join(t('listSep'))
  return h('span', null, `${t(`done.${result.kind}`)}${text}${result.reloadSuggested ? ` ${t('restartHint')}` : ''}`)
}

function SyncSection({ t }) {
  const { value: status, error: pollError } = useSyncExternalStore(statusStore.subscribe, statusStore.getSnapshot)
  const loadError = pollError
  const [editing, setEditing] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [created, setCreated] = useState(null)
  const syncRef = React.useRef(null)

  if (status === undefined) {
    return h('div', { className: 'dgs' }, h(Row, {
      title: t('title'), strong: true,
      desc: loadError === undefined ? t('loading') : errorText(t, loadError), descState: loadError === undefined ? undefined : 'error',
    }))
  }

  const running = status.running ?? null
  const busy = running !== null && running !== 'preview'
  const locked = running !== null || previewBusy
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
    setPreview(null)
    await startOperation(name, body)
    syncRef.current?.focus()
  })
  const save = guard(async patch => statusStore.set(await api('settings', patch)))
  const disconnect = guard(async () => {
    setConfirming(null); setPreview(null); setCreated(null); setEditing(false)
    statusStore.set(await api('disconnect'))
  })
  const runPreview = guard(async () => {
    setPreviewBusy(true)
    try { setPreview(await api('preview')) } finally { setPreviewBusy(false) }
  })
  const onConnected = (result) => {
    setEditing(false)
    setCreated(result.created ? `${result.repo.owner}/${result.repo.name}` : null)
  }

  const repoText = status.repo ? `github://${status.repo.owner}/${status.repo.name}` : ''
  const last = status.lastResult
  let headerDesc
  let headerState
  if (!status.connected) headerDesc = t('notConnected')
  else if (busy) headerDesc = `${t(`running.${running}`)} · ${repoText}`
  else if (last?.ok === false) {
    headerDesc = t(`failed.${last.kind === 'restore' ? 'restore' : 'sync'}`, { time: formatTime(last.at), message: errorText(t, last.error) })
    headerState = 'error'
  } else headerDesc = `${status.lastSync ? t('lastSynced', { time: formatTime(status.lastSync) }) : t('neverSynced')} · ${repoText}`

  const header = h(Row, { title: t('title'), strong: true, desc: headerDesc, descState: headerState, live: true },
    h('div', { className: 'dgs-actions' }, status.connected
      ? [
          h(LinkButton, { key: 'sync', ref: syncRef, onClick: operate('sync'), disabled: locked || status.pendingChoice !== null, busy }, busy ? t(`running.${running}`) : t('syncNow')),
          h(LinkButton, { key: 'edit', onClick: () => setEditing(!editing), disabled: busy, expanded: editing }, t('edit')),
        ]
      : !editing && h('button', { type: 'button', className: 'dgs-btn', onClick: () => setEditing(true) }, t('connect'))))

  const alerts = []
  if (pollError?.code === 'offline') alerts.push(h(Alert, { key: 'offline', error: true }, h('p', null, errorText(t, pollError))))
  if (actionError !== null) alerts.push(h(Alert, { key: 'err', error: true }, h('p', null, errorText(t, actionError)),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setActionError(null) }, t('ok')))))
  if (created !== null && status.connected) alerts.push(h(Alert, { key: 'created' }, h('p', null, t('created', { repo: created })),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setCreated(null) }, t('ok')))))
  const pending = status.pendingChoice
  if (status.connected && pending !== null && !busy) {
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
  if (status.connected && status.conflicts.length > 0 && !busy) alerts.push(h(Alert, { key: 'conflicts', tone: 'warn' },
    h('p', null, h('strong', null, t('conflictTitle', { n: status.conflicts.length }))),
    h('p', null, t('conflictBody', { items: status.conflicts.map(item => itemText(t, item)).join(t('listSep')) })),
    h('div', { className: 'dgs-form-actions' },
      h(LinkButton, { onClick: operate('resolve', { choice: 'local' }) }, t('keepLocal')),
      h(LinkButton, { onClick: operate('resolve', { choice: 'remote' }) }, t('keepRemote')))))
  if (status.connected && last?.ok === true && !busy && status.conflicts.length === 0 && last.kind !== 'preview') {
    const warnings = Array.isArray(last.warnings) ? last.warnings : []
    alerts.push(h(Alert, { key: 'result' },
      h('p', null, h(ResultSummary, { t, result: last })),
      warnings.length > 0 && h(React.Fragment, null,
        h('p', null, t('warnings')),
        h('ul', { className: 'dgs-list' }, warnings.slice(0, 8).map((w, i) => h('li', { key: i }, warningText(t, w)))))))
  }

  const top = h(React.Fragment, null, header,
    editing && h('div', { className: 'dgs-row', 'data-stack': '' },
      h(ConnectForm, { t, status, onDone: onConnected, onCancel: () => setEditing(false) })),
    alerts.length > 0 && h('div', { className: 'dgs-alerts' }, alerts))
  if (!status.connected) {
    return h('div', { className: 'dgs' }, top, h(Row, { title: t('contents'), desc: t('contentsBody') }))
  }

  const s = status.settings
  const excluded = s.excludeSecrets.length > 0 ? s.excludeSecrets.join(', ') : '—'
  const minutes = n => (n === 60 ? t('hour') : t('minutes', { n }))
  const confirmRow = (name, text, danger, onConfirm) => confirming === name && h(InlineConfirm, {
    t, text, danger, onConfirm, onCancel: () => setConfirming(null),
  })
  return h('div', { className: 'dgs' }, top,
    h(Row, { title: t('preview'), stack: preview !== null },
      preview === null
        ? h(LinkButton, { onClick: runPreview, disabled: locked, busy: previewBusy }, previewBusy ? t('previewLoading') : t('previewAction'))
        : h(React.Fragment, null, h(ItemList, { t, groups: preview }),
          h('div', { className: 'dgs-form-actions' },
            h(LinkButton, { onClick: () => setPreview(null) }, t('previewClose')),
            h(LinkButton, { onClick: runPreview, disabled: locked, busy: previewBusy }, t('previewAgain'))))),
    h(Row, { title: t('autoSync'), desc: pending !== null ? t('autoPaused') : undefined }, h(Segmented, {
      label: t('autoSync'), value: s.interval, disabled: busy,
      options: [0, 3, 15, 30, 60].map(n => ({ value: n, label: n === 0 ? t('off') : minutes(n) })),
      onChange: interval => save({ interval }),
    })),
    h(Row, { title: t('mode'), desc: t('modeHint') }, h(Segmented, {
      label: t('mode'), value: s.mode, disabled: busy,
      options: [{ value: 'two-way', label: t('twoWay') }, { value: 'backup-only', label: t('backupOnly') }],
      onChange: mode => save({ mode }),
    })),
    h(Row, { title: t('restore'), desc: t('restoreHint'), stack: confirming === 'restore' },
      confirming === 'restore'
        ? confirmRow('restore', t('restoreConfirm'), false, operate('restore'))
        : h(LinkButton, { onClick: () => setConfirming('restore'), disabled: locked }, t('restoreAction'))),
    h(Row, { title: t('secrets'), desc: status.hasPassphrase ? t('secretsHint', { excluded }) : t('passNeeded') }, h(Segmented, {
      label: t('secrets'), value: s.syncSecrets, disabled: busy || (!status.hasPassphrase && !s.syncSecrets),
      options: [{ value: false, label: t('off') }, { value: true, label: t('on') }],
      onChange: syncSecrets => save({ syncSecrets }),
    })),
    h(Row, { title: t('skills'), desc: t('skillsHint') }, h(Segmented, {
      label: t('skills'), value: s.syncSkills, disabled: busy,
      options: [{ value: false, label: t('off') }, { value: true, label: t('on') }],
      onChange: syncSkills => save({ syncSkills }),
    })),
    h(Row, { title: t('contents'), desc: `${t('contentsBody')} ${t('agentTool')}` }),
    h(Row, { title: t('localBackups'), desc: t('localBackupsHint') },
      h(LinkButton, { onClick: guard(() => api('reveal')) }, t('show'))),
    h(Row, { title: t('disconnect'), desc: t('disconnectHint'), stack: confirming === 'disconnect' },
      confirming === 'disconnect'
        ? confirmRow('disconnect', t('disconnectConfirm'), true, disconnect)
        : h(LinkButton, { danger: true, onClick: () => setConfirming('disconnect'), disabled: busy }, t('disconnect'))))
}

function SyncIcon({ size = 16 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M13.5 8a5.5 5.5 0 0 1-9.9 3.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
    h('path', { d: 'M12.6 2.2v2.6H10M3.4 13.8v-2.6H6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
}
