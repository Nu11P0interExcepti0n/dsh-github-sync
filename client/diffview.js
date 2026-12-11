// Fragment of client.js: the sync preview, item list on the left and the selected item's difference on the right.

const ACTION_ORDER = ['conflict', 'pull', 'push', 'delete-local', 'delete-remote']

/** Short label of one item, such as "插件配置" or "技能 foo · SKILL.md". */
function detailTitle(t, detail) {
  const base = t(`kind.${detail.kind}`, { name: detail.name })
  return detail.file ? `${base} · ${detail.file}` : base
}

function DiffStat({ diff }) {
  if (diff.type !== 'text' && diff.type !== 'plugins') return null
  return h('span', { className: 'dgs-stat' },
    diff.added > 0 && h('span', { 'data-add': '' }, `+${diff.added}`),
    diff.removed > 0 && h('span', { 'data-del': '' }, `−${diff.removed}`))
}

/** The side labels a difference reads between, from the item's action. */
function sides(t, action) {
  if (action === 'push') return [t('side.github'), t('side.githubAfter')]
  if (action === 'pull') return [t('side.local'), t('side.localAfter')]
  if (action === 'delete-remote') return [t('side.github'), t('side.githubAfter')]
  if (action === 'delete-local') return [t('side.local'), t('side.localAfter')]
  return [t('side.github'), t('side.local')]
}

function TextDiff({ t, detail }) {
  const diff = detail.diff
  if (diff.whitespace) return h('p', { className: 'dgs-modal-text' }, t('diff.whitespace'))
  const [from, to] = sides(t, detail.action)
  return h('div', { className: 'dgs-diff' },
    h('div', { className: 'dgs-diff-legend' },
      h('span', { 'data-del': '' }, `− ${from}`), h('span', { 'data-add': '' }, `+ ${to}`),
      diff.newFile && h('span', null, t('diff.newFile')), diff.deletedFile && h('span', null, t('diff.deletedFile'))),
    diff.coarse && h('p', { className: 'dgs-desc' }, t('diff.coarse')),
    diff.hunks.map((hunk, index) => h('div', { key: index, className: 'dgs-hunk' },
      index > 0 && h('div', { className: 'dgs-hunk-gap', 'aria-hidden': true }, '⋯'),
      h('table', { className: 'dgs-diff-table' }, h('tbody', null, hunk.lines.map((line, i) => h('tr', { key: i, 'data-t': line.t === '+' ? 'add' : line.t === '-' ? 'del' : 'ctx' },
        h('td', { className: 'dgs-ln' }, line.o ?? ''),
        h('td', { className: 'dgs-ln' }, line.n ?? ''),
        h('td', { className: 'dgs-sign', 'aria-label': line.t === '+' ? t('diff.added') : line.t === '-' ? t('diff.removed') : undefined }, line.t === ' ' ? '' : line.t === '-' ? '−' : '+'),
        h('td', { className: 'dgs-code' }, line.s === '' ? ' ' : line.s))))))),
    diff.omittedLines > 0 && h('p', { className: 'dgs-desc' }, t('diff.omitted', { n: diff.omittedLines })))
}

function PluginDiff({ t, detail }) {
  const p = detail.diff.plugins
  const row = (sign, text, note) => h('li', { 'data-sign': sign }, h('span', { className: 'dgs-sign' }, sign === 'add' ? '+' : sign === 'del' ? '−' : '~'), h('span', null, text), note && h('span', { className: 'dgs-desc' }, note))
  const items = [
    ...p.added.map(x => row('add', t('pluginChange.add', { name: x.name }), `${x.spec}${x.enabled ? '' : ` · ${t('pluginChange.offAfter')}`}`)),
    ...p.enabled.map(name => row('add', t('pluginChange.enable', { name }))),
    ...p.changed.map(x => row('mod', t('pluginChange.version', { name: x.name }), `${x.from} → ${x.to}`)),
    ...p.removed.map(x => row('del', t('pluginChange.remove', { name: x.name }), x.spec)),
    ...p.disabled.map(name => row('del', t('pluginChange.disable', { name }))),
  ]
  const where = detail.action === 'push' || detail.action === 'delete-remote' ? t('pluginWhere.github')
    : detail.action === 'conflict' ? t('pluginWhere.conflict') : t('pluginWhere.local')
  return h('div', { className: 'dgs-diff' },
    h('p', { className: 'dgs-desc' }, where),
    items.length === 0 ? h('p', { className: 'dgs-modal-text' }, t('diff.pluginsSame')) : h('ul', { className: 'dgs-plugin-list' }, items))
}

function DetailBody({ t, detail }) {
  const diff = detail.diff
  if (diff.type === 'text') return h(TextDiff, { t, detail })
  if (diff.type === 'plugins') return h(PluginDiff, { t, detail })
  if (diff.type === 'secret') return h('p', { className: 'dgs-modal-text' }, t(`diff.secret.${diff.change}`))
  return h('p', { className: 'dgs-modal-text' }, t(`diff.${diff.type}`))
}

/** What a sync would change, with each item's difference. */
function PreviewDialog({ t, onClose, onSync, onResolve, busy }) {
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(0)
  const load = () => {
    setPlan(null)
    setError(null)
    api('preview', { details: true }).then((value) => { setPlan(value); setSelected(0) }).catch(setError)
  }
  React.useEffect(load, [])
  const details = plan?.details ?? []
  const groups = ACTION_ORDER.map(action => [action, details.map((d, i) => [d, i]).filter(([d]) => d.action === action)]).filter(([, list]) => list.length > 0)
  const current = details[selected]
  const conflicts = details.filter(d => d.action === 'conflict').length

  let body
  if (error !== null) body = h('p', { className: 'dgs-modal-text', 'data-error': '' }, errorText(t, error))
  else if (plan === null) body = h('p', { className: 'dgs-modal-text' }, h('span', { className: 'dgs-spin', 'aria-hidden': true }), t('previewLoading'))
  else if (details.length === 0) body = h('p', { className: 'dgs-modal-text' }, t('previewEmpty'))
  else {
    const onListKey = (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const next = Math.min(details.length - 1, Math.max(0, selected + (event.key === 'ArrowDown' ? 1 : -1)))
      setSelected(next)
      event.currentTarget.querySelector(`[data-index="${next}"]`)?.focus()
    }
    body = h('div', { className: 'dgs-preview' },
      h('div', { className: 'dgs-preview-list', role: 'listbox', 'aria-label': t('previewTitle'), onKeyDown: onListKey },
        groups.map(([action, list]) => h('div', { key: action, className: 'dgs-preview-group' },
          h('div', { className: 'dgs-group', 'data-action': action }, `${t(`previewGroup.${action}`)} · ${list.length}`),
          list.map(([detail, index]) => h('button', {
            key: detail.key + detail.action, type: 'button', role: 'option', 'aria-selected': index === selected,
            'data-index': index, tabIndex: index === selected ? 0 : -1,
            className: 'dgs-preview-item', onClick: () => setSelected(index),
          }, h('span', { className: 'dgs-preview-name' }, detailTitle(t, detail)), h(DiffStat, { diff: detail.diff })))))),
      h('div', { className: 'dgs-preview-detail', 'aria-live': 'polite' }, current !== undefined && h(React.Fragment, null,
        h('div', { className: 'dgs-preview-head' },
          h('span', { className: 'dgs-badge', 'data-action': current.action }, t(`previewGroup.${current.action}`)),
          h('span', { className: 'dgs-title' }, detailTitle(t, current))),
        h(DetailBody, { t, detail: current }))))
  }
  const footer = [
    plan?.secretsSkipped && h('span', { key: 'skip', className: 'dgs-desc dgs-footer-note' }, t('secretsSkipped')),
    plan !== null && h(LinkButton, { key: 'again', onClick: load }, t('previewAgain')),
    h('button', { key: 'close', type: 'button', className: 'dgs-link', onClick: onClose, 'data-autofocus': '' }, t('close')),
    conflicts > 0 && [
      h(LinkButton, { key: 'keep-local', disabled: busy, onClick: () => { onClose(); onResolve('local') } }, t('keepLocal')),
      h('button', { key: 'keep-remote', type: 'button', className: 'dgs-btn', disabled: busy, onClick: () => { onClose(); onResolve('remote') } }, t('keepRemote')),
    ],
    conflicts === 0 && details.length > 0 && h('button', { key: 'sync', type: 'button', className: 'dgs-btn', disabled: busy, onClick: () => { onClose(); onSync() } }, t('syncNow')),
  ]
  return h(Modal, { title: plan?.firstSync && plan.remoteHasData ? t('previewTitleFirst') : t('previewTitle'), onClose, footer, size: 'large' }, body)
}
