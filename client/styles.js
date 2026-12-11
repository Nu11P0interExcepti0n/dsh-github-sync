// Fragment of client.js. Rows follow the General settings rhythm: 16px vertical padding, hairline separators.
const CSS = `
.dgs{display:flex;flex-direction:column;width:100%;color:var(--dsw-alias-label-primary)}
.dgs-row{display:flex;align-items:center;gap:8px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-row:last-child{border-bottom:none}
.dgs-row[data-stack]{flex-direction:column;align-items:stretch;gap:12px}
.dgs-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:24px}
.dgs-title{font-size:14px;font-weight:400;line-height:22px}
.dgs-title[data-strong]{font-weight:500}
.dgs-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.dgs-desc[data-error]{color:var(--dsw-alias-state-error-primary)}
.dgs-desc[data-ok]{color:var(--dsw-alias-label-secondary)}
.dgs-actions{display:flex;flex:none;align-items:center;gap:4px}
.dgs-link{flex:none;height:30px;padding:0 10px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}
.dgs-link:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.dgs-link[data-danger]{color:var(--dsw-alias-state-error-primary)}
@media (hover:hover){.dgs-link:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}
.dgs-btn{flex:none;height:32px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}
.dgs-btn:disabled{opacity:.5;cursor:default}
@media (hover:hover){.dgs-btn:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}}
.dgs-seg{display:inline-flex;flex:none;flex-wrap:wrap;gap:2px;padding:2px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
.dgs-seg button{height:30px;padding:0 12px;border:none;border-radius:calc(var(--dsw-radius-md) - 2px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
.dgs-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 .5px var(--dsw-alias-border-l2)}
.dgs-seg button:disabled{cursor:default;opacity:.5}
@media (hover:hover){.dgs-seg button:hover:not(:disabled):not([aria-pressed=true]){color:var(--dsw-alias-label-primary)}}
.dgs-link:focus-visible,.dgs-btn:focus-visible,.dgs-seg button:focus-visible,.dgs-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:2px}
.dgs-panel{display:flex;flex-direction:column;gap:14px;padding:16px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform)}
.dgs-field{display:flex;flex-direction:column;gap:6px}
.dgs-label{font-size:13px;font-weight:500;line-height:20px}
.dgs-input{box-sizing:border-box;width:100%;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dgs-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dgs-form-actions{display:flex;justify-content:flex-end;gap:8px}
.dgs-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:13px;line-height:20px}
.dgs-list li::before{content:'·';margin-right:6px;color:var(--dsw-alias-label-tertiary)}
.dgs-group{font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary);margin-top:6px}
.dgs-group:first-child{margin-top:0}
.dgs-alerts{display:flex;flex-direction:column;gap:8px;padding-bottom:16px;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dgs-subhead{padding:24px 0 4px;font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dgs-overlay{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:24px}
.dgs-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.24));backdrop-filter:var(--dsw-mask-blur)}
.dgs-modal{position:relative;display:flex;flex-direction:column;box-sizing:border-box;width:min(520px,100%);max-height:min(640px,calc(100vh - 48px));border-radius:var(--dsw-radius-panel,16px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1)}
.dgs-modal[data-wide]{width:min(640px,100%)}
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
.dgs-alert{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font-size:13px;line-height:20px}
.dgs-alert[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.dgs-alert[data-tone=error]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dgs-alert p{margin:0;overflow-wrap:anywhere}
.dgs-alert .dgs-form-actions{justify-content:flex-start}
.dgs-confirm{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font-size:13px;line-height:20px}
.dgs-confirm[data-danger]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dgs-confirm p{margin:0}
.dgs-btn[data-danger]{background:var(--dsw-alias-state-error-primary);color:#fff}
.dgs-a{color:var(--dsw-alias-link,var(--dsw-alias-brand-primary));text-decoration:none}
@media (hover:hover){.dgs-a:hover{text-decoration:underline}}
.dgs-spin{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:dgs-spin .8s linear infinite}
@keyframes dgs-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.dgs-spin{animation:none}}
@media (max-width:767px){.dgs-row:not([data-stack]){flex-wrap:wrap}.dgs-text{padding-right:0;flex-basis:100%}.dgs-seg{display:flex;width:100%;flex-wrap:nowrap}.dgs-seg button{flex:1 1 0;min-width:0;padding:0 4px}}
`
