// Fragment of client.js: registration.
return {
  inject: ['slots', 'locale'],
  apply(ctx) {
    for (const [locale, dict] of Object.entries(DICTS)) {
      ctx.effect(() => ctx.locale.register(NS, locale, flattenDict(dict)), `github-sync: ${locale} dictionary`)
    }
    ctx.effect(() => {
      const style = document.createElement('style')
      style.dataset.plugin = PLUGIN_ID
      style.textContent = `.dgs{--dgs-link-icon:${LINK_ICON_CSS}}\n${CSS}`
      document.head.appendChild(style)
      return () => { style.remove() }
    }, 'github-sync: styles')
    ctx.effect(() => () => { statusStore.dispose(); inventoryStore.dispose() }, 'github-sync: status polling')
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: SECTION_ID, order: 30, locale: NS,
      label: () => ctx.locale.bind(NS)('nav'),
    }, SyncSection))
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon', id: SECTION_ID,
    }, SyncIcon))
  },
}
