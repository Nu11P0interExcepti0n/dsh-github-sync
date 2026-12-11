// Fragment of client.js: the Sync & backup settings page.
// Layout: a status card that says what happened and what needs you, then GitHub sync,
// what to sync (with what each category holds on this computer), local backups with an
// inline version list, and advanced actions. Prompts follow the Host's status, so they
// survive closing Settings; only transient feedback lives in component state.

const VERSIONS_INLINE = 5

function InlineConfirm({ t, text, danger, confirmLabel, onConfirm, onCancel }) {
  const ref = React.useRef(null)
  React.useEffect(() => { ref.current?.focus() }, [])
  return h('div', { className: 'dgs-confirm', 'data-danger': danger ? '' : undefined, role: 'alertdialog', 'aria-label': text,
    onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); onCancel() } } },
  h('p', null, text),
  h('div', { className: 'dgs-form-actions' },
    h(LinkButton, { onClick: onCancel }, t('cancel')),
    h('button', { ref, type: 'button', className: 'dgs-btn', 'data-danger': danger ? '' : undefined, onClick: onConfirm }, confirmLabel ?? t('confirm'))))
}

function ResultSummary({ t, result }) {
  const count = list => (Array.isArray(list) ? list.length : 0)
  if (result.kind === 'import') {
    const n = count(result.applied)
    return `${t(`done.${result.label === 'file' ? 'import' : 'version'}`)}${n === 0 ? t('resultNone') : t('resultApplied', { n })}`
  }
  const up = count(result.push) + count(result.deleteRemote)
  const down = count(result.pull) + count(result.deleteLocal)
  const parts = []
  if (up > 0) parts.push(t('resultUp', { n: up }))
  if (down > 0) parts.push(t('resultDown', { n: down }))
  return `${t(`done.${result.kind}`)}${parts.length === 0 ? t('resultNone') : parts.join(t('listSep'))}`
}

/** The state line and the one thing that needs attention, at the top of the page. */
function StatusCard({ t, status, busy, running, onSync, onEdit, onConnect, editing, notices }) {
  const last = status.lastResult
  let tone = 'idle'
  let headline
  let detail
  if (!status.connected) {
    headline = t('card.offline')
    detail = t('card.offlineDetail')
  } else if (busy) {
    tone = 'busy'
    headline = t(`running.${running}`)
    detail = `github://${status.repo.owner}/${status.repo.name}`
  } else if (status.pendingChoice !== null) {
    tone = 'warn'
    headline = t('card.choose')
    detail = `github://${status.repo.owner}/${status.repo.name}`
  } else if (status.conflicts.length > 0) {
    tone = 'warn'
    headline = t('card.conflicts', { n: status.conflicts.length })
    detail = `github://${status.repo.owner}/${status.repo.name}`
  } else if (last?.ok === false && last.kind !== 'import' && last.kind !== 'backup') {
    tone = 'error'
    headline = t(`failed.${last.kind === 'restore' ? 'restore' : 'sync'}`, { time: relativeTime(t, last.at) })
    detail = errorText(t, last.error)
  } else {
    tone = 'ok'
    headline = status.lastSync ? t('card.synced', { time: relativeTime(t, status.lastSync) }) : t('neverSynced')
    const parts = [`github://${status.repo.owner}/${status.repo.name}`]
    if (status.settings.interval > 0 && status.nextCheckAt) parts.push(t('card.next', { time: untilTime(t, status.nextCheckAt) }))
    if (status.settings.interval === 0) parts.push(t('card.manual'))
    detail = parts.join(' · ')
  }
  return h('div', { className: 'dgs-card', 'data-tone': tone },
    h('div', { className: 'dgs-card-main' },
      h('span', { className: 'dgs-dot', 'data-tone': tone, 'aria-hidden': true }),
      h('div', { className: 'dgs-text' },
        h('div', { className: 'dgs-card-title', 'aria-live': 'polite' }, headline),
        h('div', { className: 'dgs-desc', 'data-error': tone === 'error' ? '' : undefined }, detail)),
      h('div', { className: 'dgs-actions' }, status.connected
        ? [
            h('button', { key: 'sync', type: 'button', className: 'dgs-btn', onClick: onSync, disabled: running !== null || status.pendingChoice !== null, 'aria-busy': busy || undefined },
              busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), busy ? t(`running.${running}`) : t('syncNow')),
            h(LinkButton, { key: 'edit', onClick: onEdit, disabled: busy, expanded: editing }, t('edit')),
          ]
        : !editing && h('button', { type: 'button', className: 'dgs-btn', onClick: onConnect }, t('connect')))),
    notices.length > 0 && h('div', { className: 'dgs-card-notices' }, notices))
}

/** A plugin title in the page's language; the Host sends { en, zh, ... }. */
function localTitle(t, title) {
  if (typeof title === 'string') return title
  const lang = t('lang')
  return title?.[lang] ?? Object.entries(title ?? {}).find(([key]) => key.startsWith(lang))?.[1] ?? title?.en ?? ''
}

/** One "what to sync" row with the names it covers on this computer. */
function CategoryRow({ t, id, on, onChange, disabled, inv, status }) {
  let detail = null
  let desc = t(`category.${id}Hint`)
  if (inv !== null) {
    if (id === 'settings') {
      detail = inv.settings.length === 0 ? t('inv.none') : nameList(t, inv.settings.map(kind => t(`kind.${kind}`, { name: '' })), 4)
    } else if (id === 'secrets') {
      const synced = inv.secrets.filter(s => !s.excluded).map(s => s.name)
      const left = inv.secrets.filter(s => s.excluded).map(s => s.name)
      detail = [synced.length === 0 ? t('inv.none') : t('inv.keys', { n: synced.length, names: nameList(t, synced, 3) }),
        left.length > 0 && t('inv.keysLeft', { names: left.join(t('listSep')) })].filter(Boolean).join(' · ')
      if (!status.hasPassphrase) desc = t('passNeeded')
    } else if (id === 'skills') {
      detail = [inv.skills.length === 0 ? t('inv.none') : t('inv.skills', { n: inv.skills.length, names: nameList(t, inv.skills, 4) }),
        inv.linkedSkills.length > 0 && t('inv.linked', { n: inv.linkedSkills.length })].filter(Boolean).join(' · ')
    } else if (id === 'plugins') {
      const names = inv.plugins.map(p => localTitle(t, p.title))
      detail = [names.length === 0 ? t('inv.none') : t('inv.plugins', { n: names.length, names: nameList(t, names, 3) }),
        inv.localPlugins.length > 0 && t('inv.localPlugins', { names: inv.localPlugins.map(p => localTitle(t, p.title)).join(t('listSep')) })].filter(Boolean).join(' · ')
    }
  }
  return h(Row, { title: t(`category.${id}`), desc, detail },
    h(Toggle, { checked: on, disabled, label: t(`category.${id}`), onChange }))
}

/** Set or change the sync passphrase; connected, the Host checks it against the backup on GitHub. */
function PassphraseRow({ t, status, disabled }) {
  const [open, setOpen] = useState(false)
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const ids = { first: useId(), second: useId() }
  const close = () => { setOpen(false); setFirst(''); setSecond(''); setError(null) }
  const submit = async (event) => {
    event.preventDefault()
    if (first.length < 8) { setError({ code: 'local', message: t('passShort') }); return }
    if (first !== second) { setError({ code: 'local', message: t('passMismatch') }); return }
    setSaving(true)
    setError(null)
    try {
      statusStore.set(await api('settings', { passphrase: first }))
      close()
      setSaved(true)
    } catch (caught) {
      setError(caught)
    } finally {
      setSaving(false)
    }
  }
  const desc = saved ? t('passStored') : status.hasPassphrase ? t('passSetHint') : t('passMissing')
  if (!open) {
    return h(Row, { title: t('passLabel'), desc },
      h(LinkButton, { onClick: () => { setSaved(false); setOpen(true) }, disabled }, status.hasPassphrase ? t('changePass') : t('setPass')))
  }
  return h(Row, { title: t('passLabel'), desc: t('passWarn'), stack: true },
    h('form', { className: 'dgs-panel', onSubmit: submit, onKeyDown: (e) => { if (e.key === 'Escape' && !saving) { e.stopPropagation(); close() } } },
      h('div', { className: 'dgs-field' },
        h('label', { className: 'dgs-label', htmlFor: ids.first }, t('passNew')),
        h('input', { id: ids.first, className: 'dgs-input', type: 'password', autoComplete: 'new-password', value: first, autoFocus: true, onChange: e => setFirst(e.target.value) })),
      h('div', { className: 'dgs-field' },
        h('label', { className: 'dgs-label', htmlFor: ids.second }, t('passConfirm')),
        h('input', { id: ids.second, className: 'dgs-input', type: 'password', autoComplete: 'new-password', value: second, onChange: e => setSecond(e.target.value) })),
      error !== null && h('div', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, error.code === 'local' ? error.message : errorText(t, error)),
      h('div', { className: 'dgs-form-actions' },
        h('button', { type: 'button', className: 'dgs-link', onClick: close, disabled: saving }, t('cancel')),
        h('button', { type: 'submit', className: 'dgs-btn', disabled: saving || first === '' },
          saving && h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('confirm')))))
}

function VersionRows({ t, backups, onRestore, limit }) {
  return h('ul', { className: 'dgs-versions' }, backups.slice(0, limit).map(entry => h('li', { key: entry.name, className: 'dgs-version' },
    h('div', { className: 'dgs-text' },
      h('div', { className: 'dgs-title' }, formatTime(entry.at, true)),
      h('div', { className: 'dgs-desc' }, `${t(`reason.${entry.reason}`)} · ${formatSize(entry.size)}`)),
    h(LinkButton, { onClick: () => onRestore(entry.name) }, t('restoreAction')))))
}

function SyncSection({ t }) {
  const { value: status, error: pollError } = useSyncExternalStore(statusStore.subscribe, statusStore.getSnapshot)
  const inv = useSyncExternalStore(inventoryStore.subscribe, inventoryStore.getSnapshot)
  const [editing, setEditing] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [created, setCreated] = useState(null)
  const [dismissedResult, setDismissedResult] = useState(null)
  const [backupNote, setBackupNote] = useState(null)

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
    notices.push(h(Alert, { key: 'offer', tone: 'warn' },
      h('p', null, t(pending.updatedBy ? 'foundBackupBody' : 'foundBackupBodyBare', {
        repo: `${status.repo.owner}/${status.repo.name}`, time: formatTime(pending.updatedAt), host: pending.updatedBy ?? '',
      })),
      !status.hasPassphrase && h('p', null, t('offerNoPass')),
      h('div', { className: 'dgs-form-actions' },
        h('button', { type: 'button', className: 'dgs-btn', onClick: operate('restore') }, t('restoreNow')),
        h(LinkButton, { onClick: operate('merge') }, t('mergeInstead')),
        h(LinkButton, { onClick: () => setDialog({ kind: 'preview' }) }, t('previewFirst')),
        pending.dismissed !== true && h(LinkButton, { onClick: guard(async () => statusStore.set(await api('dismiss'))) }, t('later')))))
  }
  if (connected && status.conflicts.length > 0 && !busy) notices.push(h(Alert, { key: 'conflicts', tone: 'warn' },
    h('p', null, t('conflictBody', { items: status.conflicts.map(item => itemText(t, item)).join(t('listSep')) })),
    h('div', { className: 'dgs-form-actions' },
      h('button', { type: 'button', className: 'dgs-btn', onClick: () => setDialog({ kind: 'preview' }) }, t('viewDiff')),
      h(LinkButton, { onClick: operate('resolve', { choice: 'local' }) }, t('keepLocal')),
      h(LinkButton, { onClick: operate('resolve', { choice: 'remote' }) }, t('keepRemote')))))
  if (last?.ok === true && !busy && status.conflicts.length === 0 && last.kind !== 'backup' && dismissedResult !== last.at) {
    const warnings = Array.isArray(last.warnings) ? last.warnings : []
    const extra = [last.reloadSuggested && t('restartHint'), last.secretsSkipped && t('secretsSkipped')].filter(Boolean)
    if (warnings.length > 0 || extra.length > 0 || last.kind !== 'sync') {
      notices.push(h(Alert, { key: 'result', error: warnings.length > 0 },
        h('p', null, ResultSummary({ t, result: last }), extra.length > 0 ? ` ${extra.join(' ')}` : ''),
        warnings.length > 0 && h(React.Fragment, null,
          h('p', null, t('warnings')),
          h('ul', { className: 'dgs-list' }, warnings.slice(0, 8).map((w, i) => h('li', { key: i }, warningText(t, w))))),
        h('div', { className: 'dgs-form-actions' }, h(LinkButton, { onClick: () => setDismissedResult(last.at) }, t('ok')))))
    }
  }

  const backups = status.backups ?? []
  const restoreRemote = h(Row, { key: 'restore', title: t('restore'), desc: t('restoreHint'), stack: confirming === 'restore' },
    confirming === 'restore'
      ? h(InlineConfirm, { t, text: t('restoreConfirm'), confirmLabel: t('restoreAction2'), onConfirm: operate('restore'), onCancel: () => setConfirming(null) })
      : h(LinkButton, { onClick: () => setConfirming('restore'), disabled: running !== null }, t('restoreAction')))

  const githubSection = connected
    ? h(Section, { title: t('section.github') },
      h(Row, { title: t('preview'), desc: t('previewHint') },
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
      restoreRemote)
    : null

  const whatSection = h(Section, { title: t('whatToSync'), aside: h('span', { className: 'dgs-section-note' }, t('whatToSyncNote')) },
    CATEGORY_IDS.map(id => h(CategoryRow, {
      key: id, t, id, inv, status, on: s.categories[id] === true, disabled: busy || (id === 'secrets' && !status.hasPassphrase && s.categories[id] !== true),
      onChange: on => save({ categories: { [id]: on } }),
    })),
    h('p', { className: 'dgs-footnote' }, t('notSynced')))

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
    h(Row, {
      title: t('versions'), stack: backups.length > 0,
      desc: backupNote ?? (backups.length === 0 ? t('versionsNone') : t('versionsSummary', { n: backups.length, time: relativeTime(t, backups[0].at) })),
    }, [
      h(LinkButton, { key: 'now', onClick: backupNow, disabled: running !== null, busy: running === 'backup' }, t('backupNow')),
      backups.length > VERSIONS_INLINE && h(LinkButton, { key: 'all', onClick: () => setDialog({ kind: 'versions' }) }, t('versionsAll', { n: backups.length })),
    ]),
    backups.length > 0 && h(VersionRows, { t, backups, limit: VERSIONS_INLINE, onRestore: name => setDialog({ kind: 'apply', source: { kind: 'local', name } }) }),
    h(Row, { title: t('exportImport'), desc: t('exportImportHint') }, [
      h(LinkButton, { key: 'export', onClick: () => setDialog({ kind: 'export' }) }, t('exportAction2')),
      h(LinkButton, { key: 'import', onClick: () => pickBackupFile(file => setDialog({ kind: 'apply', source: { kind: 'file', file } })), disabled: running !== null }, t('importAction2')),
    ]))

  const advancedSection = h(Section, { title: t('section.advanced') },
    h(PassphraseRow, { t, status, disabled: busy }),
    connected && h(Row, { title: t('disconnect'), desc: t('disconnectHint'), stack: confirming === 'disconnect' },
      confirming === 'disconnect'
        ? h(InlineConfirm, { t, text: t('disconnectConfirm'), danger: true, confirmLabel: t('disconnect'), onConfirm: disconnect, onCancel: () => setConfirming(null) })
        : h(LinkButton, { danger: true, onClick: () => setConfirming('disconnect'), disabled: busy }, t('disconnect'))))

  let modal = null
  if (dialog?.kind === 'preview') {
    modal = h(PreviewDialog, {
      t, busy, onClose: () => setDialog(null),
      // A preview made before Restore or Merge was chosen syncs as a merge, which keeps both sides.
      onSync: operate(pending !== null ? 'merge' : 'sync'),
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
