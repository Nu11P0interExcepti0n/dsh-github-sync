// Fragment of client.js. Rows follow the General settings rhythm: 16px vertical padding, hairline separators.
const CSS = `
.dgs{display:flex;flex-direction:column;width:100%;color:var(--dsw-alias-label-primary);container-type:inline-size}
.dgs-row{display:flex;align-items:center;gap:8px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-row:last-child{border-bottom:none}
.dgs-row[data-stack]{flex-direction:column;align-items:stretch;gap:12px}
.dgs-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:24px}
.dgs-title{font-size:14px;font-weight:400;line-height:22px}
.dgs-title[data-strong]{font-weight:500}
.dgs-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.dgs-desc[data-error]{color:var(--dsw-alias-state-error-primary)}
.dgs-desc[data-ok]{color:var(--dsw-alias-label-secondary)}
.dgs-actions{display:flex;flex:none;align-items:center;gap:8px}
/* Row controls share one height, the host's md (36px): a segmented control is 28px of tab plus 4px
   of track padding on each side, so a 28px button beside it would stand 8px shorter. The host's
   settings rows pair md selectors the same way. */
.dgs-link{flex:none;height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}
.dgs-link:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.dgs-link[data-danger]{color:var(--dsw-alias-state-error-primary)}
@media (hover:hover){.dgs-link:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}
/* The host's md Button: 36px, 14px/22px text, 0 14px padding. Row buttons use it so they line up
   with the segmented controls beside them; the outline and the filled variant share every metric. */
.dgs-obtn{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;box-sizing:border-box;height:36px;padding:0 14px;border:.5px solid transparent;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1,transparent);box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsw-alias-border-l3,var(--dsw-alias-border-l2));color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}
.dgs-obtn:disabled{opacity:.4;cursor:not-allowed}
.dgs-obtn[data-danger]{color:var(--dsw-alias-state-error-primary)}
.dgs-obtn[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-active,var(--dsw-alias-interactive-bg-hover))}
@media (hover:hover){.dgs-obtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}.dgs-obtn[data-danger]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}}
.dgs-obtn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active,var(--dsw-alias-interactive-bg-hover))}
.dgs-obtn .dgs-spin{margin-right:2px}
.dgs-obtn-md{height:32px;padding:0 14px;font-size:14px;line-height:22px;border-radius:var(--dsw-radius-md)}
.dgs-modal-footer > .dgs-link:first-child{margin-right:auto}
.dgs-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}
.dgs-btn:disabled{opacity:.4;cursor:not-allowed}
@media (hover:hover){.dgs-btn:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}}
.dgs-seg{display:inline-grid;grid-auto-flow:column;grid-auto-columns:max-content;box-sizing:border-box;flex:none;gap:2px;padding:4px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
.dgs-seg button{height:28px;padding:0 14px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;font-weight:500;line-height:20px;cursor:pointer;white-space:nowrap}
.dgs-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft,0 0 0 .5px var(--dsw-alias-border-l2))}
.dgs-seg button:disabled{cursor:default;opacity:.5}
@media (hover:hover){.dgs-seg button:hover:not(:disabled):not([aria-pressed=true]){color:var(--dsw-alias-label-primary)}}
.dgs-obtn:focus-visible,.dgs-link:focus-visible,.dgs-btn:focus-visible,.dgs-seg button:focus-visible,.dgs-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:2px}
.dgs-panel{display:flex;flex-direction:column;gap:14px;padding:16px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
.dgs-field{display:flex;flex-direction:column;gap:6px}
.dgs-label{font-size:13px;font-weight:500;line-height:20px}
.dgs-input{box-sizing:border-box;width:100%;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dgs-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dgs-form-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px}
/* A primary button beside the row buttons takes their exact metrics, as the host does for
   side-by-side actions: the two must share height, padding, radius and type, or a filled surface
   reads as larger than the outlined one next to it at the same size. */
.dgs-form-actions > .dgs-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:14px;line-height:22px}
/* The status card is the page's main action, so it pairs md (36px) buttons the way the host's
   account page pairs its own card actions. */
.dgs-card-main > .dgs-actions > .dgs-btn,
.dgs-card-main > .dgs-actions > .dgs-obtn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:14px;line-height:22px}
.dgs-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:13px;line-height:20px}
.dgs-steps{margin:2px 0 4px;padding-left:18px;display:flex;flex-direction:column;gap:2px}
.dgs-steps li{padding-left:2px}
.dgs-alert .dgs-list{list-style:disc;padding-left:18px}
.dgs-list li::before{content:'·';margin-right:6px;color:var(--dsw-alias-label-tertiary)}
.dgs-group{font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary);margin-top:6px}
.dgs-group:first-child{margin-top:0}
.dgs-alerts{display:flex;flex-direction:column;gap:8px;padding-bottom:16px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-subhead{padding:24px 0 4px;font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dgs-card{display:flex;flex-direction:column;gap:12px;margin:8px 0 4px;padding:16px;border-radius:var(--dsw-radius-lg,var(--dsw-radius-md));background:var(--dsw-alias-bg-module-platform)}
.dgs-card-main{display:flex;align-items:center;gap:12px}
.dgs-card-title{font-size:15px;font-weight:500;line-height:22px}
.dgs-card-notices{display:flex;flex-direction:column;gap:8px}
.dgs-card-notices .dgs-alert{background:var(--dsw-alias-bg-layer-2)}
.dgs-card-notices .dgs-alert[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,var(--dsw-alias-bg-layer-2))}
.dgs-card-notices .dgs-alert[data-tone=error]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,var(--dsw-alias-bg-layer-2))}
.dgs-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary,var(--dsw-alias-label-tertiary))}
.dgs-dot[data-tone=ok]{background:var(--dsw-alias-state-success-primary)}
.dgs-dot[data-tone=warn]{background:var(--dsw-alias-state-warn-primary)}
.dgs-dot[data-tone=error]{background:var(--dsw-alias-state-error-primary)}
.dgs-dot[data-tone=busy]{background:var(--dsw-alias-brand-primary);animation:dgs-pulse 1.2s ease-in-out infinite}
@keyframes dgs-pulse{50%{opacity:.35}}
.dgs-connect{padding:12px 0 4px}
.dgs-section{display:flex;flex-direction:column;margin-top:28px}
.dgs-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding-bottom:4px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-section-title{margin:0;font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dgs-section-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dgs-section-body{display:flex;flex-direction:column}
.dgs-section-body > .dgs-row:last-child,.dgs-section-body > .dgs-versions:last-child{border-bottom:none}
.dgs-detail{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dgs-footnote{margin:0;padding:12px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dgs-switch{position:relative;flex:none;box-sizing:border-box;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3,var(--dsw-alias-border-l2));cursor:pointer}
.dgs-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.dgs-switch:disabled{cursor:default;opacity:.5}
.dgs-switch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dgs-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform .12s ease}
.dgs-switch[aria-checked=false] .dgs-thumb{background:var(--dsw-alias-switch-thumb,#fff)}
.dgs-switch[aria-checked=true] .dgs-thumb{transform:translateX(16px)}
@media (prefers-reduced-motion:reduce){.dgs-thumb{transition:none}.dgs-dot[data-tone=busy]{animation:none}}
.dgs-overlay{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:24px}
.dgs-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.24));backdrop-filter:var(--dsw-mask-blur)}
.dgs-modal{position:relative;display:flex;flex-direction:column;box-sizing:border-box;width:min(520px,100%);max-height:min(640px,calc(100vh - 48px));border-radius:var(--dsw-radius-panel,16px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1)}
.dgs-modal[data-wide]{width:min(640px,100%)}
.dgs-modal[data-size=large]{width:min(1040px,100%);height:min(720px,calc(100vh - 48px));max-height:none}
.dgs-modal[data-size=large] .dgs-modal-body{flex:1;padding:0;overflow:hidden}
.dgs-footer-note{margin-right:auto}
.dgs-preview-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;height:100%;padding:24px;text-align:center}
.dgs-inline-notice{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dgs-card-repo .dgs-a{color:inherit;text-decoration:underline;text-decoration-color:var(--dsw-alias-border-l2);text-underline-offset:2px}
.dgs-detail > div + div{margin-top:2px}
.dgs-preview{display:grid;grid-template-columns:minmax(200px,280px) minmax(0,1fr);height:100%;min-height:0}
.dgs-preview-list{display:flex;flex-direction:column;gap:12px;min-height:0;padding:12px 8px 16px 16px;overflow-y:auto;border-right:.5px solid var(--dsw-alias-border-l2)}
.dgs-preview-group{display:flex;flex-direction:column;gap:2px}
.dgs-preview-group .dgs-group{padding:0 8px 2px}
.dgs-group[data-action=conflict]{color:var(--dsw-alias-state-warn-primary)}
.dgs-preview-item{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:5px 8px;border:none;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
.dgs-preview-item[aria-selected=true]{background:var(--dsw-specific-sidebar-nav-item-active,var(--dsw-alias-interactive-bg-active))}
@media (hover:hover){.dgs-preview-item:not([aria-selected=true]):hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dgs-preview-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:-2px}
.dgs-preview-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dgs-stat{display:inline-flex;flex:none;gap:6px;font-size:12px;font-variant-numeric:tabular-nums}
.dgs-stat [data-add],.dgs-diff-legend [data-add]{color:var(--dsw-alias-state-success-primary)}
.dgs-stat [data-del],.dgs-diff-legend [data-del]{color:var(--dsw-alias-state-error-primary)}
.dgs-preview-detail{display:flex;flex-direction:column;gap:12px;min-width:0;min-height:0;padding:16px 20px 20px;overflow:auto}
.dgs-preview-head{display:flex;align-items:center;gap:8px;min-width:0}
.dgs-preview-head .dgs-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dgs-badge{flex:none;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dgs-badge[data-action=conflict]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-label-primary)}
.dgs-diff{display:flex;flex-direction:column;gap:8px;min-width:0}
.dgs-diff-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dgs-hunk{min-width:0;overflow-x:auto;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md)}
.dgs-hunk-gap{padding:2px 0;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-module-platform)}
.dgs-diff-table{width:100%;border-collapse:collapse;font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;line-height:19px}
.dgs-diff-table td{padding:0 8px;vertical-align:top}
.dgs-diff-table .dgs-ln{width:1%;min-width:28px;padding:0 6px;text-align:right;color:var(--dsw-alias-label-tertiary);user-select:none;font-variant-numeric:tabular-nums;white-space:nowrap}
.dgs-diff-table .dgs-sign{width:1%;padding:0 2px;user-select:none;color:var(--dsw-alias-label-tertiary)}
.dgs-diff-table .dgs-code{white-space:pre-wrap;word-break:break-all;color:var(--dsw-alias-label-primary)}
.dgs-diff-table tr[data-t=add]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent)}
.dgs-diff-table tr[data-t=del]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.dgs-diff-table tr[data-t=add] .dgs-sign{color:var(--dsw-alias-state-success-primary)}
.dgs-diff-table tr[data-t=del] .dgs-sign{color:var(--dsw-alias-state-error-primary)}
.dgs-plugin-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px}
.dgs-plugin-list li{display:flex;align-items:baseline;gap:8px;padding:6px 10px;border-radius:var(--dsw-radius-sm);font-size:13px;line-height:20px}
.dgs-plugin-list li[data-sign=add]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.dgs-plugin-list li[data-sign=del]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dgs-plugin-list li[data-sign=mod]{background:var(--dsw-alias-bg-module-platform)}
.dgs-plugin-list .dgs-sign{flex:none;width:12px;font-family:var(--ds-font-family-code,ui-monospace,monospace)}
@media (max-width:767px){.dgs-preview{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}.dgs-preview-list{max-height:180px;border-right:none;border-bottom:.5px solid var(--dsw-alias-border-l2)}}
.dgs-modal-title{padding:20px 24px 14px;font-size:16px;font-weight:500;line-height:24px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-modal-body{display:flex;flex-direction:column;gap:12px;min-height:0;padding:16px 24px;overflow-y:auto;font-size:14px;line-height:22px}
.dgs-modal-footer{display:flex;justify-content:flex-end;align-items:center;gap:8px;padding:12px 20px 16px;border-top:.5px solid var(--dsw-alias-border-l2)}
.dgs-modal-text{margin:0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dgs-modal-text[data-error]{color:var(--dsw-alias-state-error-primary)}
.dgs-groups{display:flex;flex-direction:column;gap:12px}
.dgs-group-block{display:flex;flex-direction:column;gap:4px}
.dgs-checks{display:flex;flex-direction:column;gap:2px}
.dgs-check{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:var(--dsw-radius-md);cursor:pointer}
.dgs-check[data-disabled]{cursor:default;opacity:.5}
@media (hover:hover){.dgs-check:not([data-disabled]):hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dgs-check input{flex:none;width:16px;height:16px;margin:3px 0 0;accent-color:var(--dsw-alias-brand-primary)}
.dgs-check-text{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:14px;line-height:22px}
.dgs-versions{margin:0;padding:0;list-style:none;display:flex;flex-direction:column}
.dgs-version{display:flex;align-items:center;gap:8px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-version:last-child{border-bottom:none}
.dgs-disclosure{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;margin:0 0 0 -4px;padding:0 4px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer}
.dgs-disclosure:disabled{cursor:default}
.dgs-disclosure:disabled .dgs-chevron{visibility:hidden}
@media (hover:hover){.dgs-disclosure:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}
.dgs-disclosure:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:2px}
.dgs-chevron{flex:none;color:var(--dsw-alias-label-tertiary);transition:transform .12s ease}
.dgs-disclosure[aria-expanded=true] .dgs-chevron{transform:rotate(90deg)}
.dgs-versions-wrap{margin-top:-8px;padding:0 0 8px 22px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-section-body > .dgs-row:has(+ .dgs-versions-wrap){border-bottom:none;padding-bottom:8px}
.dgs-versions-more{padding:6px 0 0;margin-left:-10px}
@media (prefers-reduced-motion:reduce){.dgs-chevron{transition:none}}
.dgs-row[data-stack] > .dgs-actions{justify-content:flex-start}
.dgs-row[data-stack] > .dgs-actions > .dgs-link:first-child{margin-left:-10px}
.dgs-row[data-stack] > .dgs-actions > .dgs-panel,.dgs-row[data-stack] > .dgs-actions > .dgs-confirm{flex:1;min-width:0}
.dgs-card-error{color:var(--dsw-alias-state-error-primary)}
.dgs-alert{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font-size:13px;line-height:20px}
.dgs-alert[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.dgs-alert[data-tone=error]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dgs-alert p{margin:0;overflow-wrap:anywhere}
.dgs-alert .dgs-form-actions{justify-content:flex-start}
.dgs-confirm{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font-size:13px;line-height:20px}
.dgs-confirm[data-danger]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dgs-confirm p{margin:0}
.dgs-btn[data-danger]{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground,#fff)}
@media (hover:hover){.dgs-btn[data-danger]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 88%,var(--dsw-alias-bg-layer-2))}}
.dgs-a{color:var(--dsw-alias-link,var(--dsw-alias-brand-primary));text-decoration:none}
@media (hover:hover){.dgs-a:hover{text-decoration:underline}}
.dgs-spin{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:dgs-spin .8s linear infinite}
@keyframes dgs-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.dgs-spin{animation:none}}
@container (max-width:520px){.dgs-row:not([data-stack]):not(.dgs-cat){flex-wrap:wrap}.dgs-row:not([data-stack]):not(.dgs-cat) > .dgs-text{padding-right:0;flex-basis:100%}.dgs-row:not([data-stack]):not(.dgs-cat) > .dgs-actions{flex:1 1 100%}.dgs-cat > .dgs-text{padding-right:8px}.dgs-seg{display:flex;width:100%;flex-wrap:nowrap}.dgs-seg button{flex:1 1 0;min-width:max-content;padding:0 8px}.dgs-card-main{flex-wrap:wrap}.dgs-card-main > .dgs-text{flex:1 1 0;min-width:160px;padding-right:0}.dgs-card-main > .dgs-actions{flex:1 1 100%;justify-content:flex-end}}

/* Layout, as General settings draws it: an 18px page title, then titled groups 28px apart, each a
   card with the settings-card fill and hairline stroke; rows inside are split by a hairline. */
.dgs{gap:0;padding:8px 0}
.dgs-page-title{margin:0 0 24px;font-size:18px;line-height:28px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dgs-section{margin-top:28px;gap:10px}
.dgs-section-head{align-items:center;padding:0;border-bottom:none}
.dgs-section-title{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;line-height:22px;color:var(--dsw-alias-label-primary)}
.dgs-section-title svg{color:var(--dsw-alias-label-tertiary)}
.dgs-section-body{padding:0 16px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2))}
.dgs-section-body > .dgs-row{padding:14px 0}
.dgs-section-body > .dgs-row:first-child{padding-top:16px}
.dgs-section-body > .dgs-row:last-child{padding-bottom:16px}
.dgs-row{border-bottom-color:var(--dsw-alias-border-l2)}
.dgs-footnote{padding:2px 4px 0}
.dgs-section > .dgs-footnote{padding:0}
.dgs-inv-error{display:block;color:var(--dsw-alias-state-error-primary)}
.dgs-text{gap:2px}
.dgs-desc{line-height:18px}
/* The host's segmented control: a translucent track, the chosen segment raised on layer 1. */
.dgs-seg{background:var(--dsw-alias-interactive-bg-hover)}
.dgs-seg button{transition:color 120ms ease,background-color 120ms ease}
.dgs-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft,0 0 0 .5px var(--dsw-alias-border-l3))}
@media (prefers-reduced-motion:reduce){.dgs-seg button{transition:none}}

/* Category rows: an icon tile, title, what this computer holds, and the switch. */
.dgs-cat{align-items:flex-start}
.dgs-cat > .dgs-actions{padding-top:8px}
/* The Plugins page's icon frame: a hairline square, no fill. */
.dgs-tile{display:inline-flex;flex:none;align-items:center;justify-content:center;box-sizing:border-box;width:36px;height:36px;margin-right:4px;border:.5px solid var(--dsw-alias-border-l3,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-lg,10px);background:transparent;color:var(--dsw-alias-label-secondary)}
.dgs-cat[data-off] .dgs-tile{color:var(--dsw-alias-label-tertiary)}
.dgs-cat[data-off] .dgs-detail{color:var(--dsw-alias-label-tertiary)}
.dgs-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.dgs-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dgs-chip[data-muted]{background:transparent;box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);text-decoration:line-through;text-decoration-color:var(--dsw-alias-label-tertiary)}
.dgs-chip[data-kind=link]::before{content:'';width:10px;height:10px;flex:none;background:currentColor;-webkit-mask:var(--dgs-link-icon) center/contain no-repeat;mask:var(--dgs-link-icon) center/contain no-repeat}
.dgs-chip[data-warn]{color:var(--dsw-alias-state-warn-primary)}
.dgs-more{font-size:12px;line-height:20px;color:var(--dsw-alias-label-tertiary);padding:1px 4px}

/* Status card: a large state icon, the headline, the repository and next run, and the actions.
   It is the page's one tinted surface, so it reads as the summary above the setting groups. */
.dgs-card{gap:12px;margin:0;padding:18px;border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-bg-module-platform)}
.dgs-card-main{gap:14px}
.dgs-hero{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;width:44px;height:44px;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft,inset 0 0 0 .5px var(--dsw-alias-border-l2))}
.dgs-hero[data-tone=warn]{color:var(--dsw-alias-state-warn-primary)}
.dgs-hero[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
.dgs-hero[data-tone=idle]{color:var(--dsw-alias-label-tertiary)}
.dgs-hero .dgs-dot{position:absolute;right:-2px;bottom:-2px;width:12px;height:12px;box-shadow:0 0 0 2.5px var(--dsw-alias-bg-module-platform)}
.dgs-hero[data-tone=busy] svg{animation:dgs-spin 1.6s linear infinite}
.dgs-card-title{font-size:15px;line-height:22px}
.dgs-card .dgs-desc{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dgs-card-repo .dgs-a{color:var(--dsw-alias-label-secondary);text-decoration:none}
@media (hover:hover){.dgs-card-repo .dgs-a:hover{color:var(--dsw-alias-label-primary);text-decoration:underline}}
.dgs-card-notices{padding-top:2px}
.dgs-card-notices .dgs-alert{border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1)}
.dgs-card-notices .dgs-alert[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,var(--dsw-alias-bg-layer-1))}
.dgs-card-notices .dgs-alert[data-tone=error]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,var(--dsw-alias-bg-layer-1))}
@media (prefers-reduced-motion:reduce){.dgs-hero[data-tone=busy] svg{animation:none}}

/* Local backups: versions as an inset list inside the card, each row with its own hover. */
.dgs-versions-wrap{margin:-4px 0 12px;padding:4px;border:none;border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-module-platform)}
.dgs-section-body > .dgs-row:has(+ .dgs-versions-wrap){border-bottom:none;padding-bottom:12px}
.dgs-version{padding:6px 6px 6px 10px;border-bottom:none;border-radius:var(--dsw-radius-md)}
@media (hover:hover){.dgs-version:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dgs-version + .dgs-version{margin-top:2px}
.dgs-version .dgs-title{font-size:13px;line-height:20px;font-variant-numeric:tabular-nums}
.dgs-versions-more{padding:4px 0 2px 6px;margin-left:0}
.dgs-reason{display:inline-flex;align-items:center;gap:6px}
.dgs-reason::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-border-l3,var(--dsw-alias-label-tertiary))}
.dgs-reason[data-reason=manual]::before{background:var(--dsw-alias-brand-primary)}
.dgs-reason[data-reason^=before]::before{background:var(--dsw-alias-label-tertiary)}
.dgs-reason[data-reason=agent]::before{background:var(--dsw-alias-state-business-primary)}
.dgs-path{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px}

/* What an import would write: names only, never values. */
.dgs-import-list{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
.dgs-import-list .dgs-chips{margin-top:0;margin-bottom:4px}
.dgs-import-list .dgs-chip{background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2);font-family:var(--ds-font-family-code,ui-monospace,monospace)}
.dgs-import-row{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:12px;line-height:18px}
.dgs-import-row b{flex:none;font-weight:500;color:var(--dsw-alias-label-primary)}
.dgs-import-row span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-family:var(--ds-font-family-code,ui-monospace,monospace)}
.dgs-import-sources{display:flex;flex-direction:column;gap:4px;max-height:132px;overflow-y:auto}
.dgs-trust{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.dgs-trust svg{flex:none;margin-top:1px;color:var(--dsw-alias-state-warn-primary)}
.dgs-option{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:var(--dsw-radius-md);cursor:pointer}
.dgs-option[data-disabled]{cursor:default;opacity:.5}
.dgs-option[data-locked]{cursor:default}
.dgs-option[data-locked] input{opacity:.6}
@media (hover:hover){.dgs-option:not([data-disabled]):not([data-locked]):hover{background:var(--dsw-alias-interactive-bg-hover)}}
/* A notice's dismiss action sits at its trailing edge, outlined like the row actions. */
.dgs-alert > .dgs-form-actions:last-child{justify-content:flex-end}
.dgs-option input{flex:none;width:16px;height:16px;margin:3px 0 0;accent-color:var(--dsw-alias-brand-primary)}
`
