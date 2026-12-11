// Fragment of client.js: small controls copied in spirit from the host settings rows.

function Row({ title, desc, descState, strong, stack, children }) {
  return h('div', { className: 'dgs-row', 'data-stack': stack ? '' : undefined },
    h('div', { className: 'dgs-text' },
      h('div', { className: 'dgs-title', 'data-strong': strong ? '' : undefined }, title),
      desc !== undefined && desc !== null && desc !== '' && h('div', {
        className: 'dgs-desc', 'data-error': descState === 'error' ? '' : undefined, 'data-ok': descState === 'ok' ? '' : undefined,
        role: descState === 'error' ? 'alert' : undefined,
      }, desc)),
    children)
}

function Segmented({ label, value, options, onChange, disabled }) {
  return h('div', { className: 'dgs-seg', role: 'group', 'aria-label': label },
    options.map(option => h('button', {
      key: String(option.value), type: 'button', disabled,
      'aria-pressed': option.value === value, onClick: () => { if (option.value !== value) onChange(option.value) },
    }, option.label)))
}

function LinkButton({ children, onClick, disabled, danger, busy }) {
  return h('button', { type: 'button', className: 'dgs-link', onClick, disabled, 'data-danger': danger ? '' : undefined, 'aria-busy': busy || undefined },
    busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), children)
}

function Alert({ error, children }) {
  return h('div', { className: 'dgs-alert', 'data-error': error ? '' : undefined, role: error ? 'alert' : 'status' }, children)
}

function ItemList({ t, groups }) {
  const sections = [
    ['previewPush', groups.push], ['previewPull', groups.pull], ['previewDeleteRemote', groups.deleteRemote],
    ['previewDeleteLocal', groups.deleteLocal], ['previewConflicts', groups.conflicts],
  ].filter(([, items]) => Array.isArray(items) && items.length > 0)
  if (sections.length === 0) return h('div', { className: 'dgs-desc', 'data-ok': '' }, t('previewEmpty'))
  return h('div', { className: 'dgs-panel' }, sections.map(([key, items]) => h(React.Fragment, { key },
    h('div', { className: 'dgs-group' }, t(key)),
    h('ul', { className: 'dgs-list' }, items.map(item => h('li', { key: `${item.kind}:${item.name}` }, itemText(t, item)))))))
}

function ConnectForm({ t, status, onDone, onCancel }) {
  const [token, setToken] = useState('')
  const [repo, setRepo] = useState(status?.repo ? `${status.repo.owner}/${status.repo.name}` : '')
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const ids = { token: useId(), repo: useId(), pass: useId() }
  const connected = status?.connected === true
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body = { repo: repo.trim() }
      if (token.trim() !== '') body.token = token.trim()
      if (passphrase !== '') body.passphrase = passphrase
      const result = await api('connect', body)
      statusStore.set(result.status)
      onDone(result)
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  const field = (id, label, hint, input) => h('div', { className: 'dgs-field' },
    h('label', { className: 'dgs-label', htmlFor: id }, label), input, hint && h('div', { className: 'dgs-desc' }, hint))
  return h('form', { className: 'dgs-panel', onSubmit: submit },
    field(ids.token, t('tokenLabel'), t('tokenHint'), h('input', {
      id: ids.token, className: 'dgs-input', type: 'password', autoComplete: 'off', spellCheck: false, value: token,
      placeholder: connected ? t('tokenSaved') : 'github_pat_…', onChange: e => setToken(e.target.value), autoFocus: true,
    })),
    field(ids.repo, t('repoLabel'), t('repoHint', { login: status?.login ?? 'you' }), h('input', {
      id: ids.repo, className: 'dgs-input', type: 'text', autoComplete: 'off', spellCheck: false, value: repo,
      placeholder: t('repoPlaceholder'), onChange: e => setRepo(e.target.value),
    })),
    field(ids.pass, t('passLabel'), t('passHint'), h('input', {
      id: ids.pass, className: 'dgs-input', type: 'password', autoComplete: 'new-password', value: passphrase,
      placeholder: status?.hasPassphrase ? t('passSaved') : '', onChange: e => setPassphrase(e.target.value),
    })),
    error !== null && h('div', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, errorText(t, error)),
    h('div', { className: 'dgs-form-actions' },
      h('button', { type: 'button', className: 'dgs-link', onClick: onCancel, disabled: busy }, t('cancel')),
      h('button', { type: 'submit', className: 'dgs-btn', disabled: busy || (!connected && token.trim() === '') },
        busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), busy ? t('saving') : t('save'))))
}
