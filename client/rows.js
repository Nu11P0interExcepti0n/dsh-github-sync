// Fragment of client.js: the page's composite rows (status card, categories, passphrase, versions).

/** owner/name linked to the repository on GitHub. */
function RepoLink({ repo }) {
  const name = `${repo.owner}/${repo.name}`
  return h('a', { className: 'dgs-a', href: `https://github.com/${name}`, target: '_blank', rel: 'noreferrer' }, name)
}

/** An inline confirmation; the safe choice (Cancel) has focus, so Return never confirms by accident. */
function InlineConfirm({ t, text, danger, confirmLabel, onConfirm, onCancel }) {
  const ref = React.useRef(null)
  React.useEffect(() => { ref.current?.focus() }, [])
  return h('div', { className: 'dgs-confirm', 'data-danger': danger ? '' : undefined, role: 'alertdialog', 'aria-label': text,
    onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); onCancel() } } },
  h('p', null, text),
  h('div', { className: 'dgs-form-actions' },
    h(LinkButton, { ref, onClick: onCancel }, t('cancel')),
    h('button', { type: 'button', className: 'dgs-btn', 'data-danger': danger ? '' : undefined, onClick: onConfirm }, confirmLabel ?? t('confirm'))))
}

function resultSummary(t, result) {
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

/** Notes about local plugins another computer cannot fully get (unpushed commits, uncommitted files). */
function noteText(t, note) {
  return t(`note.${note.code}`, { name: note.name, n: note.n ?? 0 })
}

/** The state icon of the status card: what the card is about, with a dot for how it went. */
const CARD_ICON = { idle: 'offline', busy: 'sync', warn: 'warn', error: 'error', ok: 'sync' }

/** The state line and the one thing that needs attention, at the top of the page. */
function StatusCard({ t, status, busy, running, onSync, onEdit, onConnect, editing, notices, manualAt }) {
  const last = status.lastResult
  const s = status.settings
  let tone = 'idle'
  let headline
  let detail = null
  if (!status.connected) {
    headline = t('card.offline')
    detail = t('card.offlineDetail')
  } else if (busy) {
    tone = 'busy'
    headline = t(`running.${running}`)
  } else if (status.pendingChoice !== null) {
    tone = 'warn'
    headline = t('card.choose')
  } else if (status.conflicts.length > 0) {
    tone = 'warn'
    headline = t('card.conflicts', { n: status.conflicts.length })
  } else if (last?.ok === false && last.kind !== 'import' && last.kind !== 'backup') {
    tone = 'error'
    headline = t(`failed.${last.kind === 'restore' ? 'restore' : 'sync'}`, { time: relativeTime(t, last.at) })
    detail = errorText(t, last.error)
  } else {
    tone = 'ok'
    headline = status.lastSync ? t('card.synced', { time: relativeTime(t, status.lastSync) }) : t('neverSynced')
    // Right after Sync now, say what it did, even when it changed nothing.
    const justSynced = manualAt !== null && manualAt !== undefined && last?.ok === true && last.kind === 'sync'
      && Date.parse(last.at ?? '') >= manualAt - 1000 && Date.now() - Date.parse(last.at ?? '') < 60_000
    if (justSynced) headline = t('syncedNow', { summary: resultSummary(t, last).replace(/^[^:：]*[:：]\s*/u, '') })
    if (s.interval === 0) detail = t('card.manual')
    else if (status.nextCheckAt) detail = t(s.mode === 'backup-only' ? 'card.nextUpload' : 'card.next', { time: untilTime(t, status.nextCheckAt) })
  }
  // Repository link, then the detail, joined by one separator only when both are present.
  const detailLine = []
  if (status.connected) detailLine.push(h('span', { key: 'repo', className: 'dgs-card-repo' }, h(RepoLink, { repo: status.repo })))
  if (detail) {
    if (detailLine.length > 0) detailLine.push(' · ')
    detailLine.push(tone === 'error' ? h('span', { key: 'err', className: 'dgs-card-error' }, detail) : detail)
  }
  return h('div', { className: 'dgs-card', 'data-tone': tone },
    h('div', { className: 'dgs-card-main' },
      h('span', { className: 'dgs-hero', 'data-tone': tone, 'aria-hidden': true },
        h(Icon, { name: CARD_ICON[tone], size: 20 }),
        tone !== 'idle' && h('span', { className: 'dgs-dot', 'data-tone': tone })),
      h('div', { className: 'dgs-text' },
        h('div', { className: 'dgs-card-title', role: 'status' }, headline),
        h('div', { className: 'dgs-desc' }, detailLine)),
      h('div', { className: 'dgs-actions' }, status.connected
        ? [
            h(LinkButton, { key: 'edit', onClick: onEdit, disabled: busy, expanded: editing }, t('edit')),
            // Same label and width while running; the spinner says it is busy. While a found backup
            // waits for Restore or Merge, those buttons below are the actions, so Sync now is not shown.
            // With conflicts, View differences in the notice is the main action; syncing again would skip them again.
            status.pendingChoice === null && h('button', { key: 'sync', type: 'button', className: status.conflicts.length > 0 ? 'dgs-obtn' : 'dgs-btn', onClick: onSync, disabled: running !== null, 'aria-busy': busy || undefined },
              busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('syncNow')),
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

const repoName = url => (url ?? '').replace(/^https?:\/\/(www\.)?github\.com\//u, '').replace(/^git@github\.com:/u, '').replace(/\.git$/u, '')

/** Names as small chips; the rest folds into "+N". A muted chip is on this computer but not synced. */
function Chips({ t, items, max = 6 }) {
  const shown = items.slice(0, max)
  return h('div', { className: 'dgs-chips' },
    shown.map((item, i) => h('span', {
      key: i, className: 'dgs-chip', title: item.title ?? item.label,
      'data-muted': item.muted ? '' : undefined, 'data-kind': item.kind, 'data-warn': item.warn ? '' : undefined,
    }, item.label)),
    items.length > max && h('span', { className: 'dgs-more' }, t('chipsMore', { n: items.length - max })))
}

/** What one category holds on this computer, as chips, and a line about what is left out. */
function categoryContents(t, id, inv) {
  if (inv === null) return null
  if (inv.error !== undefined) return { chips: [], failed: true }
  if (id === 'settings') {
    return { chips: inv.settings.map(kind => ({ label: t(`kind.${kind}`, { name: '' }) })) }
  }
  if (id === 'secrets') {
    const left = inv.secrets.filter(x => x.excluded).map(x => x.name)
    return {
      chips: [...inv.secrets.filter(x => !x.excluded).map(x => ({ label: x.name })),
        ...left.map(name => ({ label: name, muted: true, title: t('inv.keyLeftTitle') }))],
      // Why a chip is struck through, in words, not only in its tooltip.
      note: left.length > 0 ? t('inv.keysLeft', { names: nameList(t, left) }) : null,
    }
  }
  if (id === 'skills') {
    return {
      chips: inv.skills.map(name => ({ label: name })),
      note: inv.linkedSkills.length > 0 ? t(inv.skills.length > 0 ? 'inv.linked' : 'inv.skillsOnlyLinked', { n: inv.linkedSkills.length }) : null,
    }
  }
  const chips = inv.plugins.map(p => ({ label: localTitle(t, p.title) }))
  for (const p of inv.localPlugins) {
    const name = localTitle(t, p.title)
    if (p.via === 'git') {
      const warn = p.unpushed > 0 ? t('note.unpushed', { name: '', n: p.unpushed }).trim() : p.dirty ? t('note.dirtyShort') : ''
      chips.push({ label: name, kind: 'link', warn: warn !== '', title: `${t('inv.localGit', { name, repo: repoName(p.url) })}${warn ? ` · ${warn}` : ''}` })
    } else {
      chips.push({ label: `${name} · ${t('inv.sourceShort')}`, title: t('inv.localFiles', { name }) })
    }
  }
  // This plugin: shown, struck through like a key left out, with the reason under the chips.
  if (inv.selfPlugin) {
    const name = localTitle(t, inv.selfPlugin.title)
    chips.push({ label: name, muted: true, title: t('inv.selfNote', { name }) })
    return { chips, note: t('inv.selfNote', { name }) }
  }
  return { chips }
}

/** One "what to sync" row: an icon tile, what it is, what this computer holds, and its switch. */
function CategoryRow({ t, id, on, onChange, disabled, inv, status, onSetPass }) {
  let desc = t(`category.${id}Hint`)
  let control = h(Toggle, { checked: on, disabled, label: t(`category.${id}`), onChange })
  const noPass = id === 'secrets' && !status.hasPassphrase
  if (noPass) {
    // Without a passphrase nothing is encrypted, so nothing is uploaded: show it off and offer the fix here.
    desc = t('passNeeded')
    control = [h(LinkButton, { key: 'set', onClick: onSetPass }, t('setPass')), h(Toggle, { key: 'tg', checked: false, disabled: true, label: t('category.secrets'), onChange })]
  }
  const contents = categoryContents(t, id, inv)
  const off = !on || noPass
  return h('div', { className: 'dgs-row dgs-cat', 'data-off': off ? '' : undefined },
    h('span', { className: 'dgs-tile', 'aria-hidden': true }, h(Icon, { name: id, size: 18 })),
    h('div', { className: 'dgs-text' },
      h('div', { className: 'dgs-title' }, t(`category.${id}`)),
      h('div', { className: 'dgs-desc' }, desc),
      contents !== null && (contents.failed
        ? h('div', { className: 'dgs-desc', 'data-error': '' }, t('inv.failed'))
        : contents.chips.length > 0
          ? h(Chips, { t, items: contents.chips })
          // With nothing to list, the note (if any) already says so.
          : !contents.note && h('div', { className: 'dgs-detail' }, t('inv.none'))),
      contents?.note && h('div', { className: 'dgs-desc' }, contents.note)),
    h('div', { className: 'dgs-actions' }, control))
}

/**
 * Set the first passphrase, or change it. Changing needs the current one: API keys already on
 * GitHub are re-encrypted with the new one, and other computers then need the new one too.
 */
function PassphraseRow({ t, status, disabled, open, setOpen }) {
  const [current, setCurrent] = useState('')
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(null)
  const ids = { current: useId(), first: useId(), second: useId() }
  const changing = status.hasPassphrase
  const close = () => { setOpen(false); setCurrent(''); setFirst(''); setSecond(''); setError(null) }
  const submit = async (event) => {
    event.preventDefault()
    // The length rule is the Host's: a passphrase matching an existing backup is accepted whatever its length.
    if (first !== second) { setError({ code: 'local', message: t('passMismatch') }); return }
    setSaving(true)
    setError(null)
    try {
      const result = await api('passphrase', { current, next: first })
      statusStore.set(result.status)
      close()
      setSaved(result.rewrapped ? t('passChanged') : result.matched ? t('passMatched') : t('passStored'))
    } catch (caught) {
      setError(caught)
    } finally {
      setSaving(false)
    }
  }
  const desc = saved ?? (changing ? t('passSetHint') : t('passMissing'))
  if (!open) {
    return h(Row, { id: 'dgs-passphrase', title: t('passLabel'), desc },
      h(LinkButton, { onClick: () => { setSaved(null); setOpen(true) }, disabled }, changing ? t('changePass') : t('setPass')))
  }
  const field = (id, label, value, set, autoFocus, hint) => h('div', { className: 'dgs-field' },
    h('label', { className: 'dgs-label', htmlFor: id }, label),
    h('input', { id, className: 'dgs-input', type: 'password', autoComplete: id === ids.current ? 'current-password' : 'new-password', value, autoFocus, onChange: e => set(e.target.value) }),
    hint && h('div', { className: 'dgs-desc' }, hint))
  return h(Row, { id: 'dgs-passphrase', title: t('passLabel'), desc: changing ? t('passChangeWarn') : t('passWarn'), stack: true },
    h('form', { className: 'dgs-panel', onSubmit: submit, onKeyDown: (e) => { if (e.key === 'Escape' && !saving) { e.stopPropagation(); close() } } },
      changing && field(ids.current, t('passCurrent'), current, setCurrent, true),
      field(ids.first, t('passNew'), first, setFirst, !changing, t('passNewHint')),
      field(ids.second, t('passConfirm'), second, setSecond, false),
      error !== null && h('div', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, error.code === 'local' ? error.message : errorText(t, error)),
      h('div', { className: 'dgs-form-actions' },
        h('button', { type: 'button', className: 'dgs-obtn', onClick: close, disabled: saving }, t('cancel')),
        h('button', { type: 'submit', className: 'dgs-btn', disabled: saving || first === '' || (changing && current === '') },
          saving && h('span', { className: 'dgs-spin', 'aria-hidden': true }), changing ? t('passSubmitChange') : t('passSubmitSet')))))
}

const VERSIONS_PAGE = 10

/**
 * Local versions as a disclosure row: collapsed it is one line (count, latest, Back up now);
 * expanded it lists the newest ten, with "Show more" for the rest.
 */
function VersionsRow({ t, backups, desc, descState, running, onBackup, onRestore }) {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(VERSIONS_PAGE)
  const listId = useId()
  const toggle = h('button', {
    type: 'button', className: 'dgs-disclosure', 'aria-expanded': open, 'aria-controls': listId,
    disabled: backups.length === 0, onClick: () => { setOpen(!open); setShown(VERSIONS_PAGE) },
  }, h('svg', { className: 'dgs-chevron', width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true },
    h('path', { d: 'M4.5 2.5 8 6l-3.5 3.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })),
  h('span', null, t('versions')))
  return h(React.Fragment, null,
    h('div', { className: 'dgs-row' },
      h('div', { className: 'dgs-text' },
        toggle,
        h('div', { className: 'dgs-desc', 'data-error': descState === 'error' ? '' : undefined }, desc)),
      h('div', { className: 'dgs-actions' },
        h(LinkButton, { onClick: onBackup, disabled: running !== null, busy: running === 'backup' }, t('backupNow')))),
    open && backups.length > 0 && h('div', { id: listId, className: 'dgs-versions-wrap' },
      h('ul', { className: 'dgs-versions' }, backups.slice(0, shown).map(entry => h('li', { key: entry.name, className: 'dgs-version' },
        h('div', { className: 'dgs-text' },
          h('div', { className: 'dgs-title' }, formatTime(entry.at)),
          h('div', { className: 'dgs-desc' }, h('span', { className: 'dgs-reason', 'data-reason': entry.reason }, t(`reason.${entry.reason}`)), ` · ${formatSize(entry.size)}`)),
        h(LinkButton, { onClick: () => onRestore(entry.name) }, t('restoreAction'))))),
      backups.length > shown && h('div', { className: 'dgs-versions-more' },
        h(LinkButton, { variant: 'ghost', onClick: () => setShown(shown + VERSIONS_PAGE * 3) }, t('versionsMore', { n: Math.min(VERSIONS_PAGE * 3, backups.length - shown), left: backups.length - shown })))))
}
