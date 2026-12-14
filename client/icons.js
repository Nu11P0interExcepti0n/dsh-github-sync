// Fragment of client.js: line icons in the host's outline style (16 × 16, 1.3 stroke, round caps).

const ICON_PATHS = {
  // Sliders: settings and models.
  settings: ['M3 4.5h6.5M12.5 4.5H13M3 11.5h1.5M7.5 11.5H13', 'M11 3v3M6 10v3'],
  // A key: API keys.
  secrets: ['M10 2.8a3.2 3.2 0 1 1-2.6 5.1L3.2 12.1v1.7h1.7l.6-.6v-1.1h1.1l.7-.7v-1.1h1.1l.6-.6', 'M10.9 5.1h.01'],
  // A spark: skills.
  skills: ['M8 2.5v2.2M8 11.3v2.2M2.5 8h2.2M11.3 8h2.2M4.1 4.1l1.5 1.5M10.4 10.4l1.5 1.5M4.1 11.9l1.5-1.5M10.4 5.6l1.5-1.5'],
  // A puzzle piece: plugins.
  plugins: ['M6 3h1.2a1.3 1.3 0 1 1 2.6 0H11a1 1 0 0 1 1 1v1.6a1.3 1.3 0 1 1 0 2.6V10a1 1 0 0 1-1 1H9.6a1.3 1.3 0 1 0-2.6 0H5a1 1 0 0 1-1-1V8.2a1.3 1.3 0 1 0 0-2.6V4a1 1 0 0 1 1-1Z'],
  // Two arrows in a circle: sync.
  sync: ['M13.5 8a5.5 5.5 0 0 1-9.9 3.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3', 'M12.6 2.2v2.6H10M3.4 13.8v-2.6H6'],
  // A cloud with a slash: not connected.
  offline: ['M4.6 12.5H4a2.5 2.5 0 0 1-.4-5 4 4 0 0 1 7.1-1.6M12.3 7.6A2.5 2.5 0 0 1 12 12.5H7.4', 'M2.5 2.5l11 11'],
  // An exclamation in a triangle: needs attention.
  warn: ['M7.1 2.9 1.9 12a1 1 0 0 0 .9 1.5h10.4a1 1 0 0 0 .9-1.5L8.9 2.9a1 1 0 0 0-1.8 0Z', 'M8 6.3v3M8 11.3h.01'],
  // A circle with a cross: failed.
  error: ['M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z', 'M6.2 6.2l3.6 3.6M9.8 6.2 6.2 9.8'],
  // Stacked layers: what to sync.
  layers: ['M8 2.5 2.5 5.3 8 8.1l5.5-2.8L8 2.5Z', 'M2.5 8 8 10.8 13.5 8M2.5 10.7 8 13.5l5.5-2.8'],
  // A clock: schedule.
  clock: ['M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z', 'M8 5v3l2 1.3'],
  // A box with an arrow in: local backups.
  archive: ['M2.5 4.5h11v2h-11zM3.5 6.5v6a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-6', 'M8 8.5v3M6.6 10.1 8 11.5l1.4-1.4'],
  // A chain link, for chips of linked plugins.
  link: ['M6.9 9.1a2.4 2.4 0 0 0 3.4 0l2-2a2.4 2.4 0 0 0-3.4-3.4l-.6.6', 'M9.1 6.9a2.4 2.4 0 0 0-3.4 0l-2 2a2.4 2.4 0 0 0 3.4 3.4l.6-.6'],
}

function Icon({ name, size = 16, title }) {
  const paths = ICON_PATHS[name] ?? []
  return h('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': title ? undefined : true, role: title ? 'img' : undefined,
  }, title && h('title', null, title), paths.map((d, i) => h('path', { key: i, d })))
}

/** The link icon as a CSS mask, for chips drawn by CSS alone. */
const LINK_ICON_CSS = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round'>${ICON_PATHS.link.map(d => `<path d='${d}'/>`).join('')}</svg>`)}")`
