// Fragment of client.js: the Sync & backup settings page.

function SyncSection({ t }) {
  const { value: status, error: loadError } = useSyncExternalStore(statusStore.subscribe, statusStore.getSnapshot)
  const [editing, setEditing] = useState(false)
  const [offer, setOffer] = useState(null)
  const [notice, setNotice] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewBusy, setPreviewBusy] = useState(false)

  if (status === undefined) {
    return h('div', { className: 'dgs' }, h(Row, {
      title: t('title'), strong: true,
      desc: loadError === undefined ? t('loading') : errorText(t, loadError), descState: loadError === undefined ? undefined : 'error',
    }))
  }

  const running = status.running
  const busy = running !== null && running !== undefined
  const guard = action => async (...args) => {
    setActionError(null)
    try { await action(...args) } catch (error) { setActionError(error) }
  }
  const save = guard(async patch => statusStore.set(await api('settings', patch)))
  const sync = guard(async () => { setPreview(null); await startOperation('sync') })
  const restore = guard(async () => { setConfirming(null); setOffer(null); setPreview(null); await startOperation('restore') })
  const resolve = guard(async choice => startOperation('resolve', { choice }))
  const disconnect = guard(async () => { setConfirming(null); statusStore.set(await api('disconnect')) })
  const runPreview = guard(async () => {
    setPreviewBusy(true)
    try { setPreview(await api('preview')) } finally { setPreviewBusy(false) }
  })

  const onConnected = (result) => {
    setEditing(false)
    if (result === null) return
    const repoName = `${result.repo.owner}/${result.repo.name}`
    if (result.remoteHasData) {
      setOffer({ repo: repoName, time: formatTime(result.remoteUpdatedAt), host: result.remoteUpdatedBy ?? '?' })
    } else {
      setNotice(result.created ? `${t('created', { repo: repoName })} ${t('firstSyncStarted')}` : t('firstSyncStarted'))
      void sync()
    }
  }

  const repoText = status.repo ? `github://${status.repo.owner}/${status.repo.name}` : ''
  const last = status.lastResult
  let headerDesc
  let headerState
  if (!status.connected) headerDesc = t('notConnected')
  else if (running === 'restore') headerDesc = `${t('restoring')} · ${repoText}`
  else if (busy) headerDesc = `${t('syncing')} · ${repoText}`
  else if (last?.ok === false) {
    headerDesc = t('lastFailed', { time: formatTime(last.at), message: errorText(t, last.error) })
    headerState = 'error'
  } else headerDesc = `${status.lastSync ? t('lastSynced', { time: formatTime(status.lastSync) }) : t('neverSynced')} · ${repoText}`

  const header = h(Row, { title: t('title'), strong: true, desc: headerDesc, descState: headerState },
    h('div', { className: 'dgs-actions' }, status.connected
      ? [
          h(LinkButton, { key: 'sync', onClick: sync, disabled: busy, busy: busy && running !== 'preview' }, busy ? t('syncing') : t('syncNow')),
          h(LinkButton, { key: 'edit', onClick: () => setEditing(!editing), disabled: busy }, t('edit')),
        ]
      : !editing && h('button', { type: 'button', className: 'dgs-btn', onClick: () => setEditing(true) }, t('connect'))))

  const alerts = []
  if (actionError !== null) alerts.push(h(Alert, { key: 'err', error: true }, h('p', null, errorText(t, actionError))))
  if (notice !== null && !busy && last?.ok !== false) alerts.push(h(Alert, { key: 'notice' }, h('p', null, notice),
    h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setNotice(null) }, t('ok')))))
  if (offer !== null) alerts.push(h(Alert, { key: 'offer' },
    h('p', null, h('strong', null, t('foundBackup'))), h('p', null, t('foundBackupBody', offer)),
    h('div', { className: 'dgs-form-actions' },
      h('button', { type: 'button', className: 'dgs-btn', onClick: restore, disabled: busy }, t('restoreNow')),
      h(LinkButton, { onClick: () => { setOffer(null); void sync() }, disabled: busy }, t('mergeInstead')),
      h(LinkButton, { onClick: () => setOffer(null) }, t('later')))))
  if (status.conflicts.length > 0 && !busy) alerts.push(h(Alert, { key: 'conflicts' },
    h('p', null, h('strong', null, t('conflictTitle', { n: status.conflicts.length }))),
    h('p', null, t('conflictBody', { items: status.conflicts.map(item => itemText(t, item)).join('、') })),
    h('div', { className: 'dgs-form-actions' },
      h(LinkButton, { onClick: () => resolve('local') }, t('keepLocal')),
      h(LinkButton, { onClick: () => resolve('remote') }, t('keepRemote')))))
  if (last?.ok === true && Array.isArray(last.warnings) && last.warnings.length > 0 && !busy) alerts.push(h(Alert, { key: 'warn', error: true },
    h('p', null, t('warnings')), h('ul', { className: 'dgs-list' }, last.warnings.slice(0, 8).map(w => h('li', { key: w }, w)))))
  if (confirming !== null) alerts.push(h(Alert, { key: 'confirm', error: confirming === 'disconnect' },
    h('p', null, t(confirming === 'restore' ? 'restoreConfirm' : 'disconnectConfirm')),
    h('div', { className: 'dgs-form-actions' },
      h('button', { type: 'button', className: 'dgs-btn', onClick: confirming === 'restore' ? restore : disconnect }, t('confirm')),
      h(LinkButton, { onClick: () => setConfirming(null) }, t('cancel')))))

  const top = h(React.Fragment, null, header,
    editing && h('div', { className: 'dgs-row', 'data-stack': '' },
      h(ConnectForm, { t, status, onDone: onConnected, onCancel: () => setEditing(false) })),
    alerts.length > 0 && h('div', { style: { paddingBottom: 16, borderBottom: '.5px solid var(--dsw-alias-border-l2)' } }, alerts))
  if (!status.connected) {
    return h('div', { className: 'dgs' }, top, h(Row, { title: t('contents'), desc: t('contentsBody') }))
  }

  const s = status.settings
  const excluded = s.excludeSecrets.length > 0 ? s.excludeSecrets.join(', ') : '—'
  const minutes = n => (n === 60 ? t('hour') : t('minutes', { n }))
  return h('div', { className: 'dgs' }, top,
    h(Row, { title: t('preview'), stack: preview !== null },
      preview === null
        ? h(LinkButton, { onClick: runPreview, disabled: busy || previewBusy, busy: previewBusy }, previewBusy ? t('previewLoading') : t('previewAction'))
        : h(ItemList, { t, groups: preview })),
    h(Row, { title: t('autoSync') }, h(Segmented, {
      label: t('autoSync'), value: s.interval, disabled: busy,
      options: [0, 3, 15, 30, 60].map(n => ({ value: n, label: n === 0 ? t('off') : minutes(n) })),
      onChange: interval => save({ interval }),
    })),
    h(Row, { title: t('mode'), desc: t('modeHint') }, h(Segmented, {
      label: t('mode'), value: s.mode, disabled: busy,
      options: [{ value: 'two-way', label: t('twoWay') }, { value: 'backup-only', label: t('backupOnly') }],
      onChange: mode => save({ mode }),
    })),
    h(Row, { title: t('restore'), desc: t('restoreHint') },
      h(LinkButton, { onClick: () => setConfirming('restore'), disabled: busy }, t('restoreAction'))),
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
    h(Row, { title: t('disconnect') },
      h(LinkButton, { danger: true, onClick: () => setConfirming('disconnect'), disabled: busy }, t('disconnect'))))
}

function SyncIcon({ size = 16 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M13.5 8a5.5 5.5 0 0 1-9.9 3.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
    h('path', { d: 'M12.6 2.2v2.6H10M3.4 13.8v-2.6H6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
}
