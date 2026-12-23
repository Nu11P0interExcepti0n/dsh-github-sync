// Fragment of client.js: small controls following the host settings rows and dialogs.
/** GitHub's new-token form, pre-filled: a name, Contents read and write (Metadata read comes with it), one year. */
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=DeepSeek+Harness+sync&description=dsh-github-sync+backup+repository&contents=write&expires_in=366'
const CATEGORY_IDS = ['settings', 'secrets', 'skills', 'plugins']

/** One settings row: title, description, an optional detail line under it, and controls on the right. */
function Row({ id, title, desc, descState, detail, strong, stack, live, children }) {
  const empty = value => value === undefined || value === null || value === '' || value === false
  return h('div', { id, className: 'dgs-row', 'data-stack': stack ? '' : undefined },
    h('div', { className: 'dgs-text' },
      h('div', { className: 'dgs-title', 'data-strong': strong ? '' : undefined }, title),
      !empty(desc) && h('div', {
        className: 'dgs-desc', 'data-error': descState === 'error' ? '' : undefined, 'aria-live': live ? 'polite' : undefined,
      }, desc),
      !empty(detail) && h('div', { className: 'dgs-detail' }, detail)),
    !empty(children) && h('div', { className: 'dgs-actions' }, children))
}

/** On/off switch drawn like the host's settings switch. */
function Toggle({ checked, onChange, label, disabled }) {
  return h('button', {
    type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label, disabled,
    className: 'dgs-switch', onClick: () => onChange(!checked),
  }, h('span', { className: 'dgs-thumb' }))
}

/** A titled group of rows, like the host's settings sections. */
function Section({ title, icon, aside, footer, children }) {
  return h('section', { className: 'dgs-section' },
    h('div', { className: 'dgs-section-head' },
      h('h3', { className: 'dgs-section-title' }, icon && h(Icon, { name: icon, size: 14 }), title), aside),
    h('div', { className: 'dgs-section-body' }, children),
    footer && h('p', { className: 'dgs-footnote' }, footer))
}

function Segmented({ label, value, options, onChange, disabled }) {
  return h('div', { className: 'dgs-seg', role: 'group', 'aria-label': label },
    options.map(option => h('button', {
      key: String(option.value), type: 'button', disabled: disabled || option.disabled,
      'aria-pressed': option.value === value, onClick: () => { if (option.value !== value) onChange(option.value) },
    }, option.label)))
}

/**
 * A secondary button in the host's variants: 'outline' (default) for an action on a row, the way
 * DSH's Button outline/sm looks; 'ghost' for a choice that only dismisses (Cancel, Close, OK, Later).
 * The one main action of a view is a primary `.dgs-btn`.
 */
const LinkButton = React.forwardRef(function LinkButton({ children, onClick, disabled, danger, busy, expanded, variant = 'outline' }, ref) {
  return h('button', {
    ref, type: 'button', className: variant === 'ghost' ? 'dgs-link' : 'dgs-obtn', onClick, disabled, 'data-danger': danger ? '' : undefined,
    'aria-busy': busy || undefined, 'aria-expanded': expanded,
  }, busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), children)
})

/** tone: 'warn' for decisions waiting on the user, otherwise neutral; error for failures. */
function Alert({ error, tone, children }) {
  return h('div', { className: 'dgs-alert', 'data-tone': error ? 'error' : tone ?? 'info', role: error ? 'alert' : 'status' }, children)
}

/**
 * A dialog over the settings panel: title, body and a footer, like the host's confirmation
 * dialogs. It traps Tab, closes on Escape or a click on the mask unless its operation is busy,
 * and returns focus on close.
 */
function Modal({ title, onClose, footer, children, wide, size, busy }) {
  const panel = React.useRef(null)
  const titleId = useId()
  React.useEffect(() => {
    const opener = document.activeElement
    const node = panel.current
    const first = node?.querySelector('[data-autofocus]') ?? node?.querySelector('button, input, [tabindex]:not([tabindex="-1"])')
    first?.focus()
    return () => { if (opener instanceof HTMLElement) opener.focus({ preventScroll: true }) }
  }, [])
  // The settings panel's modal layer listens on document: it closes on Escape and pulls Tab focus
  // back into itself. Both keys stop here so this dialog, stacked above it, keeps them.
  const onKeyDown = (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); onClose(); return }
    if (event.key !== 'Tab') return
    event.stopPropagation()
    // Elements taken out of the tab order (tabindex=-1, such as unselected preview items) do not bound the loop.
    const focusable = [...(panel.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href]') ?? [])]
      .filter(node => node.getAttribute('tabindex') !== '-1')
    if (focusable.length === 0) { event.preventDefault(); return }
    const [first, last] = [focusable[0], focusable[focusable.length - 1]]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  return createPortal(h('div', { className: 'dgs-overlay', role: 'presentation', onKeyDown },
    h('div', { className: 'dgs-mask', 'aria-hidden': true, onClick: onClose }),
    h('div', {
      ref: panel, className: 'dgs-modal', 'data-wide': wide ? '' : undefined, 'data-size': size,
      role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, 'aria-busy': busy || undefined,
    },
      h('div', { className: 'dgs-modal-title', id: titleId }, title),
      h('div', { className: 'dgs-modal-body' }, children),
      h('div', { className: 'dgs-modal-footer' }, footer))), document.body)
}

/** Checkboxes for the four categories; `available` limits the choice to what a backup holds. */
function CategoryPicker({ t, value, onChange, available, notes = {} }) {
  return h('div', { className: 'dgs-checks', role: 'group', 'aria-label': t('whatToSync') }, CATEGORY_IDS.map((id) => {
    const enabled = available === undefined || available.includes(id)
    return h('label', { key: id, className: 'dgs-check', 'data-disabled': enabled ? undefined : '' },
      h('input', { type: 'checkbox', checked: enabled && value[id] === true, disabled: !enabled, onChange: e => onChange({ ...value, [id]: e.target.checked }) }),
      h('span', { className: 'dgs-check-text' },
        h('span', null, t(`category.${id}`)),
        h('span', { className: 'dgs-desc' }, notes[id] ?? t(`category.${id}Hint`))))
  }))
}

function ConnectForm({ t, status, onDone, onCancel }) {
  const [token, setToken] = useState('')
  const [repo, setRepo] = useState(status?.repo ? `${status.repo.owner}/${status.repo.name}` : '')
  const [passphrase, setPassphrase] = useState('')
  const [passAgain, setPassAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const ids = { token: useId(), repo: useId(), pass: useId(), again: useId() }
  const connected = status?.connected === true
  // A first passphrase is typed twice: a typo would lock other computers out of the API keys.
  const confirming = !status?.hasPassphrase && passphrase !== ''
  const mismatch = confirming && passAgain !== '' && passAgain !== passphrase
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
      void statusStore.refresh()
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  const field = (id, label, hint, input) => h('div', { className: 'dgs-field' },
    h('label', { className: 'dgs-label', htmlFor: id }, label), input, hint && h('div', { className: 'dgs-desc' }, hint))
  const steps = tList(t, 'tokenSteps', 3)
  const tokenHint = h(React.Fragment, null,
    steps.length > 0 ? h('ol', { className: 'dgs-steps' }, steps.map((step, i) => h('li', { key: i }, step))) : null,
    h('a', { className: 'dgs-a', href: TOKEN_URL, target: '_blank', rel: 'noreferrer' }, t('tokenLink'), ' ↗'))
  const passHint = status?.hasPassphrase ? t('passHint')
    : `${t('passHint')}${t('sentSep')}${t(passphrase === '' ? 'passEmpty' : 'passForget')}`
  return h('form', {
    className: 'dgs-panel', onSubmit: submit,
    onKeyDown: (event) => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onCancel() } },
  },
  field(ids.token, t('tokenLabel'), tokenHint, h('input', {
    id: ids.token, className: 'dgs-input', type: 'password', autoComplete: 'off', spellCheck: false, value: token,
    placeholder: connected ? t('tokenSaved') : 'github_pat_…', onChange: e => setToken(e.target.value), autoFocus: true,
  })),
  field(ids.repo, t('repoLabel'), t('repoHint', { login: status?.login ?? 'you' }), h('input', {
    id: ids.repo, className: 'dgs-input', type: 'text', autoComplete: 'off', spellCheck: false, value: repo,
    placeholder: t('repoPlaceholder'), onChange: e => setRepo(e.target.value),
  })),
  field(ids.pass, status?.hasPassphrase ? t('passLabel') : t('passLabelOptional'), passHint, h('input', {
    id: ids.pass, className: 'dgs-input', type: 'password', autoComplete: 'new-password', value: passphrase,
    placeholder: status?.hasPassphrase ? t('passSaved') : '', onChange: e => setPassphrase(e.target.value),
  })),
  confirming && field(ids.again, t('passConfirm'), mismatch ? null : undefined, h('input', {
    id: ids.again, className: 'dgs-input', type: 'password', autoComplete: 'new-password', value: passAgain,
    'aria-invalid': mismatch || undefined, onChange: e => setPassAgain(e.target.value),
  })),
  mismatch && h('div', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, t('passMismatch')),
  error !== null && h('div', { className: 'dgs-desc', 'data-error': '', role: 'alert' }, errorText(t, error)),
  h('div', { className: 'dgs-form-actions' },
    h('button', { type: 'button', className: 'dgs-obtn', onClick: onCancel, disabled: busy }, t('cancel')),
    h('button', { type: 'submit', className: 'dgs-btn', disabled: busy || (!connected && token.trim() === '') || (confirming && passAgain !== passphrase) },
      busy && h('span', { className: 'dgs-spin', 'aria-hidden': true }), busy ? t('saving') : t('save'))))
}
