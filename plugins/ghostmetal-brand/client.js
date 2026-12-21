window.__ModuleLoader__.load({
  id: 'dsh-plugin-ghostmetal-brand',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;

    const PLATE_PATH = 'M0 0H40V40H0Z M12 10H21V30H12Z';
    const WORDMARK_PATH = 'M498 12Q290 12 187 -76Q83 -165 83 -343Q83 -459 135 -538Q187 -618 284 -658Q381 -698 515 -698Q608 -698 682 -684Q755 -669 806 -639Q858 -608 885 -561Q912 -514 912 -449H826Q826 -503 800 -537Q775 -571 731 -590Q687 -608 632 -615Q577 -623 518 -623Q449 -623 387 -609Q325 -595 277 -564Q228 -533 201 -481Q174 -430 174 -357V-333Q174 -234 215 -175Q257 -116 329 -90Q402 -64 496 -64Q619 -64 691 -90Q763 -116 794 -163Q826 -211 826 -274V-290H501V-364H913V0H849L838 -106Q803 -62 749 -36Q695 -10 630 1Q566 12 498 12ZM1141 0V-686H1229V-390H1763V-686H1851V0H1763V-312H1229V0ZM2489 12Q2357 12 2260 -28Q2163 -69 2111 -148Q2059 -227 2059 -343Q2059 -460 2111 -539Q2163 -617 2260 -658Q2357 -698 2489 -698Q2623 -698 2720 -658Q2816 -617 2868 -539Q2920 -460 2920 -343Q2920 -227 2868 -148Q2816 -69 2720 -28Q2623 12 2489 12ZM2490 -64Q2562 -64 2623 -79Q2685 -94 2731 -126Q2777 -158 2803 -210Q2829 -261 2829 -333V-355Q2829 -426 2803 -477Q2777 -528 2731 -560Q2685 -592 2623 -607Q2562 -623 2490 -623Q2418 -623 2356 -607Q2295 -592 2248 -560Q2201 -528 2176 -477Q2150 -426 2150 -355V-333Q2150 -261 2176 -210Q2201 -158 2248 -126Q2295 -94 2357 -79Q2418 -64 2490 -64ZM3445 12Q3374 12 3309 4Q3244 -5 3194 -27Q3143 -49 3114 -90Q3085 -131 3085 -195Q3085 -201 3085 -206Q3085 -211 3086 -213H3174Q3173 -208 3173 -201Q3172 -194 3172 -183Q3172 -144 3205 -117Q3237 -90 3298 -77Q3359 -63 3443 -63Q3483 -63 3521 -67Q3559 -71 3592 -79Q3625 -88 3649 -102Q3674 -116 3688 -137Q3703 -157 3703 -184Q3703 -221 3678 -244Q3653 -267 3610 -281Q3568 -295 3514 -304Q3461 -313 3405 -322Q3349 -330 3296 -343Q3243 -356 3200 -376Q3158 -397 3133 -430Q3108 -464 3108 -515Q3108 -553 3126 -586Q3144 -619 3184 -644Q3224 -670 3288 -684Q3353 -698 3445 -698Q3539 -698 3601 -682Q3663 -666 3699 -639Q3735 -612 3750 -579Q3764 -547 3764 -515V-495H3677V-516Q3677 -544 3652 -568Q3626 -593 3576 -608Q3526 -623 3453 -623Q3369 -623 3313 -611Q3256 -599 3227 -575Q3199 -552 3199 -518Q3199 -486 3224 -465Q3248 -445 3291 -432Q3334 -420 3387 -411Q3440 -402 3496 -393Q3552 -384 3605 -371Q3658 -358 3701 -337Q3744 -315 3769 -281Q3793 -246 3793 -196Q3793 -119 3749 -73Q3705 -27 3627 -7Q3548 12 3445 12ZM4214 0V-608H3901V-686H4615V-608H4302V0ZM4748 0V-687H5017L5158 -356Q5166 -339 5176 -311Q5187 -283 5199 -252Q5210 -221 5219 -197H5226Q5234 -219 5245 -248Q5256 -277 5267 -306Q5278 -335 5286 -355L5428 -687H5690V0H5518V-394Q5518 -413 5518 -436Q5519 -459 5520 -481Q5521 -503 5521 -520H5513Q5508 -503 5500 -480Q5491 -457 5483 -434Q5475 -411 5468 -394L5298 0H5134L4964 -394Q4954 -417 4945 -440Q4936 -464 4930 -485Q4923 -506 4918 -520H4910Q4911 -507 4911 -486Q4912 -465 4912 -441Q4913 -417 4913 -394V0ZM5886 0V-687H6590V-551H6059V-416H6528V-282H6059V-137H6598V0ZM6999 0V-541H6696V-687H7473V-541H7171V0ZM7532 0 7873 -687H8067L8408 0H8220L8160 -124H7769L7709 0ZM7832 -257H8097L8024 -414Q8020 -424 8011 -444Q8002 -464 7994 -485Q7985 -506 7978 -523Q7971 -540 7969 -544H7961Q7953 -524 7942 -499Q7931 -474 7922 -451Q7912 -427 7905 -413ZM8533 0V-687H8706V-146H9144V0Z';

    // GHOSTMETAL 2026-11 Obsidian Matte (dark) & Bone Matte (light) theme override.
    // Strictly pure-neutral R=G=B greys in dark mode, flat 1px hairlines, zero blur/glow,
    // 6/10/14px radii, Archivo + Inter + IBM Plex Mono, single #29ADEF signal-blue accent,
    // and full ghostmetal.io/chat visual parity (including PlateWaves canvas animation).
    const BRAND_CSS = `
:root {
  --dsh-font-family-text-default: "Archivo", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  --dsw-font-family-brand: "Archivo", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  --dsh-font-family-code-default: "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace;
  --gm-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --gm-ease-glide: cubic-bezier(0.32, 0.72, 0, 1);
  --ds-ease-in-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ds-transition-duration-fast: 140ms;
  --ds-transition-duration: 220ms;
  --ds-transition-duration-normal: 220ms;
  --ds-transition-duration-slow: 320ms;
  --dsh-menu-enter: 180ms;
  --dsh-menu-dismiss: 130ms;
  --dsw-radius-xs: 4px;
  --dsw-radius-sm: 6px;
  --dsw-radius-md: 10px;
  --dsw-radius-lg: 10px;
  --dsw-radius-xl: 14px;
  --dsw-radius-panel: 14px;
  --dsw-corner-shape: round;
  --dsw-focus-ring-width: 2px;
}

@supports (corner-shape: superellipse(1.5)) {
  :root {
    --dsw-corner-shape: round;
  }
}

html body {
  --gm-sig: #29ADEF;
  --gm-sig-hover: #43B7F1;
  --gm-sig-edge: #1D5976;
  --gm-on-sig: #111111;
  --gm-well: #EFEDE7;
  --gm-strip: #F2F0EA;
  --gm-carbon: #F7F6F2;
  --gm-graphite: #FFFFFF;
  --gm-control: #EBE9E2;
  --gm-steel: #E4E1D9;
  --gm-line: #CFCBC2;
  --gm-cad-face-top: #FFFFFF;
  --gm-cad-face-front: #F7F6F2;
  --gm-cad-face-side: #EFEDE7;
  --gm-cad-face-well: #E5E2DA;
  --gm-cad-edge: #111111;

  /* Bone Matte Light Companion */
  --dsw-alias-bg-base: #F7F6F2;
  --dsw-alias-bg-document-preview: #EFEDE7;
  --dsw-alias-bg-document-selection: rgba(41, 173, 239, 0.25);
  --dsw-alias-label-document-preview: #555555;
  --dsw-alias-bg-layer-1: #FFFFFF;
  --dsw-alias-bg-layer-2: #F7F6F2;
  --dsw-alias-bg-layer-3: #EBE9E2;
  --dsw-alias-bg-mask-1: rgba(11, 11, 10, 0.34);
  --dsw-alias-bg-mask-2: rgba(11, 11, 10, 0.16);
  --dsw-alias-bg-mask-3: rgba(11, 11, 10, 0.56);
  --dsw-alias-bg-mask-drop: rgba(247, 246, 242, 0.88);
  --dsw-alias-bg-module-platform: #EFEDE7;
  --dsw-alias-bg-multi-select: #EFEDE7;
  --dsw-alias-bg-overlay: #EBE9E2;
  --dsw-alias-bg-skeleton: rgba(17, 17, 17, 0.06);
  --dsw-alias-border-l1: #E4E1D9;
  --dsw-alias-border-l2-darkmode-thin: #DCD8CE;
  --dsw-alias-border-l2: #DCD8CE;
  --dsw-alias-border-l3: #CFCBC2;
  --dsw-alias-border-l4: #9E9A90;
  --dsw-alias-border-selected: #666666;
  --dsw-alias-brand-primary: #29ADEF;
  --dsw-alias-brand-primary-invert: #111111;
  --dsw-alias-brand-primary-new-colorprimary-new-color: #29ADEF;
  --dsw-alias-brand-text: #111111;
  --dsw-alias-button-contrast-fill: #111111;
  --dsw-alias-button-elevated-fill: #EBE9E2;
  --dsw-alias-button-floating-fill: #FFFFFF;
  --dsw-alias-button-floating-hover: #EBE9E2;
  --dsw-alias-button-ghost-active-border: #9E9A90;
  --dsw-alias-button-ghost-active-fill: #EBE9E2;
  --dsw-alias-button-ghost-active-hover: #E0DDD5;
  --dsw-alias-button-info-fill: #29ADEF;
  --dsw-alias-button-info-hover: #43B7F1;
  --dsw-alias-button-primary-dimmed: #DCEEF8;
  --dsw-alias-button-primary-fill: #29ADEF;
  --dsw-alias-button-primary-hover: #43B7F1;
  --dsw-alias-card-fill: #FFFFFF;
  --dsw-alias-card-fill-hover: #F2F0EA;
  --dsw-alias-card-tile-fill: #FFFFFF;
  --dsw-alias-chart-messages: #29ADEF;
  --dsw-alias-chart-system: #767676;
  --dsw-alias-chart-tools: #1D5976;
  --dsw-alias-hovercard-bg: #151515;
  --dsw-alias-hovercard-label-primary: #ECEAE4;
  --dsw-alias-hovercard-label-secondary: #A3A3A3;
  --dsw-alias-hovercard-label-tertiary: #828282;
  --dsw-alias-hovercard-state-done: #3FCF8E;
  --dsw-alias-hovercard-state-error: #FF5A1F;
  --dsw-alias-interactive-bg-active: #E0DDD5;
  --dsw-alias-interactive-bg-hover-accent: #DCEEF8;
  --dsw-alias-interactive-bg-hover-danger: #FCECE6;
  --dsw-alias-interactive-bg-hover-solid: #EBE9E2;
  --dsw-alias-interactive-bg-hover: rgba(17, 17, 17, 0.05);
  --dsw-alias-label-caption: #767676;
  --dsw-alias-label-deep-diving: #0B7BB5;
  --dsw-alias-label-deep-diving-shimmer: #29ADEF;
  --dsw-alias-label-dimmed: #A8A59D;
  --dsw-alias-label-on-color: #111111;
  --dsw-alias-label-primary-bluish: #0B7BB5;
  --dsw-alias-label-primary-dimmed: #262626;
  --dsw-alias-label-primary-foreground: #111111;
  --dsw-alias-label-primary-inverted: #ECEAE4;
  --dsw-alias-label-primary: #111111;
  --dsw-alias-label-secondary: #555555;
  --dsw-alias-label-tertiary: #767676;
  --dsw-alias-menu-icon: #262626;
  --dsw-alias-link: #0B7BB5;
  --dsw-alias-markdown-citation: #EBE9E2;
  --dsw-alias-markdown-code-block-banner: #EBE9E2;
  --dsw-alias-markdown-code-block: #FFFFFF;
  --dsw-alias-markdown-code-segment-selected: #FFFFFF;
  --dsw-alias-markdown-code-segment-unselected: #EBE9E2;
  --dsw-alias-markdown-inline-code: #EBE9E2;
  --dsw-alias-markdown-placeholder: #EFEDE7;
  --dsw-alias-markdown-tag: #EBE9E2;
  --dsw-alias-scrollbar-bg-l1: #CFCBC2;
  --dsw-alias-scrollbar-bg-l2: #C2BEB4;
  --dsw-alias-scrollbar-hover-l1: #9E9A90;
  --dsw-alias-scrollbar-hover-l2: #8E8A80;
  --dsw-alias-state-business-primary: #0B7BB5;
  --dsw-alias-state-business-tertiary: #E3F3FC;
  --dsw-alias-state-done-primary: #158F5A;
  --dsw-alias-state-error-primary: #D9410B;
  --dsw-alias-state-error-secondary: #FF5A1F;
  --dsw-alias-state-idle-primary: #CFCBC2;
  --dsw-alias-state-success-primary: #158F5A;
  --dsw-alias-state-success-secondary: #3FCF8E;
  --dsw-alias-state-success-tertiary: #E5F6EE;
  --dsw-alias-state-warn-label: #9C6808;
  --dsw-alias-state-warn-primary: #C6860E;
  --dsw-alias-state-warn-secondary: #F5B841;
  --dsw-alias-state-warn-tertiary: #FDF4E1;
  --dsw-alias-switch-thumb: #FFFFFF;
  --dsw-alias-toast-action: #29ADEF;
  --dsw-alias-toast-bg: #151515;
  --dsw-alias-toast-label: #ECEAE4;
  --dsw-alias-tooltip-bg: #151515;
  --dsw-alias-tooltip-label: #ECEAE4;
  --dsw-alias-trajectory-accent: #29ADEF;
  --dsw-specific-bubble-highlight: #E3F3FC;
  --dsw-specific-bubble: #EFEDE7;
  --dsw-specific-input-major: #FFFFFF;
  --dsw-specific-login-input: #FFFFFF;
  --dsw-menu-surface-fill: #FFFFFF;
  --dsw-alias-menu-group-header-fill: #F7F6F2;
  --dsw-specific-menu: #FFFFFF;
  --dsw-specific-selector: #EBE9E2;
  --dsw-specific-sidebar-fill: #EFEDE7;
  --dsw-specific-sidebar-nav-item-active-accent: #E3F3FC;
  --dsw-specific-sidebar-nav-item-active: #E4E1D9;
  --dsw-specific-tip: #EFEDE7;
  --dsw-linear-gradient-think: linear-gradient(180deg, #F7F6F2 20%, rgba(247, 246, 242, 0) 100%);
  --dsw-linear-think-select: linear-gradient(180deg, #EFEDE7 20%, rgba(239, 237, 231, 0) 100%);
  --dsw-shadow-lv1: none;
  --dsw-shadow-lv1-blur: none;
  --dsw-shadow-lv2: none;
  --dsw-shadow-lv3: none;
  --dsw-menu-backdrop-filter: none;
  --dsw-mask-blur: none;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l3);
  --dsw-focus-ring-color: #29ADEF;
}

/* Obsidian Matte Dark Theme - strict pure-neutral R=G=B ramp */
html body[data-ds-dark-theme] {
  --gm-well: #0B0B0A;
  --gm-strip: #0E0E0D;
  --gm-carbon: #111111;
  --gm-graphite: #151515;
  --gm-control: #191919;
  --gm-steel: #262626;
  --gm-line: #3A3A3A;
  --gm-cad-face-top: #151515;
  --gm-cad-face-front: #111111;
  --gm-cad-face-side: #0E0E0D;
  --gm-cad-face-well: #0B0B0A;
  --gm-cad-edge: #ECEAE4;

  --dsw-alias-bg-base: #111111;
  --dsw-alias-bg-document-preview: #0B0B0A;
  --dsw-alias-bg-document-selection: rgba(41, 173, 239, 0.3);
  --dsw-alias-label-document-preview: #A3A3A3;
  --dsw-alias-bg-layer-1: #191919;
  --dsw-alias-bg-layer-2: #151515;
  --dsw-alias-bg-layer-3: #232323;
  --dsw-alias-bg-mask-1: rgba(0, 0, 0, 0.64);
  --dsw-alias-bg-mask-2: rgba(0, 0, 0, 0.36);
  --dsw-alias-bg-mask-3: rgba(0, 0, 0, 0.72);
  --dsw-alias-bg-mask-photo: rgba(0, 0, 0, 0.92);
  --dsw-alias-bg-mask-drop: rgba(11, 11, 10, 0.85);
  --dsw-alias-bg-module-platform: #0E0E0D;
  --dsw-alias-bg-multi-select: #151515;
  --dsw-alias-bg-overlay: #232323;
  --dsw-alias-bg-skeleton: #191919;
  --dsw-alias-border-inverted2: #262626;
  --dsw-alias-border-inverted: #262626;
  --dsw-alias-border-l1: #262626;
  --dsw-alias-border-l2-darkmode-thin: #262626;
  --dsw-alias-border-l2: #262626;
  --dsw-alias-border-l3: #3A3A3A;
  --dsw-alias-border-l4: #666666;
  --dsw-alias-border-selected: #666666;
  --dsw-alias-brand-primary: #29ADEF;
  --dsw-alias-brand-primary-invert: #ECEAE4;
  --dsw-alias-brand-primary-new-colorprimary-new-color: #29ADEF;
  --dsw-alias-brand-text: #ECEAE4;
  --dsw-alias-button-contrast-fill: #ECEAE4;
  --dsw-alias-button-elevated-fill: #232323;
  --dsw-alias-button-floating-fill: #151515;
  --dsw-alias-button-floating-hover: #232323;
  --dsw-alias-button-ghost-active-border: #666666;
  --dsw-alias-button-ghost-active-fill: #232323;
  --dsw-alias-button-ghost-active-hover: #2D2D2D;
  --dsw-alias-button-info-fill: #29ADEF;
  --dsw-alias-button-info-hover: #43B7F1;
  --dsw-alias-button-primary-dimmed: #172932;
  --dsw-alias-button-primary-fill: #29ADEF;
  --dsw-alias-button-primary-hover: #43B7F1;
  --dsw-alias-card-fill: #151515;
  --dsw-alias-card-fill-hover: #191919;
  --dsw-alias-card-tile-fill: #191919;
  --dsw-alias-chart-messages: #29ADEF;
  --dsw-alias-chart-system: #5F5C55;
  --dsw-alias-chart-tools: #1D5976;
  --dsw-alias-hovercard-bg: #151515;
  --dsw-alias-hovercard-label-primary: #ECEAE4;
  --dsw-alias-hovercard-label-secondary: #A3A3A3;
  --dsw-alias-hovercard-label-tertiary: #828282;
  --dsw-alias-hovercard-state-done: #3FCF8E;
  --dsw-alias-hovercard-state-error: #FF5A1F;
  --dsw-alias-illustration-background: #151515;
  --dsw-alias-illustration-backing: #232323;
  --dsw-alias-illustration-detail: #3A3A3A;
  --dsw-alias-illustration-surface: #191919;
  --dsw-alias-interactive-bg-active: #2D2D2D;
  --dsw-alias-interactive-bg-hover-accent: #172932;
  --dsw-alias-interactive-bg-hover-danger: #351E15;
  --dsw-alias-interactive-bg-hover-solid: #232323;
  --dsw-alias-interactive-bg-hover: #232323;
  --dsw-alias-json-tree-hover: #191919;
  --dsw-alias-json-tree-icon: #828282;
  --dsw-alias-json-tree-keyword: #29ADEF;
  --dsw-alias-json-tree-number: #29ADEF;
  --dsw-alias-json-tree-property: #ECEAE4;
  --dsw-alias-json-tree-punctuation: #A3A3A3;
  --dsw-alias-json-tree-string: #3FCF8E;
  --dsw-alias-label-caption: #828282;
  --dsw-alias-label-deep-diving: #29ADEF;
  --dsw-alias-label-deep-diving-shimmer: #43B7F1;
  --dsw-alias-label-dimmed: #666666;
  --dsw-alias-label-on-color: #111111;
  --dsw-alias-label-primary-bluish: #29ADEF;
  --dsw-alias-label-primary-dimmed: #A3A3A3;
  --dsw-alias-label-primary-foreground: #111111;
  --dsw-alias-label-primary-inverted: #111111;
  --dsw-alias-label-primary: #ECEAE4;
  --dsw-alias-label-secondary: #A3A3A3;
  --dsw-alias-label-shimmer: rgba(236, 234, 228, 0.35);
  --dsw-alias-label-tertiary: #828282;
  --dsw-alias-menu-icon: #A3A3A3;
  --dsw-alias-link: #29ADEF;
  --dsw-alias-markdown-citation: #232323;
  --dsw-alias-markdown-code-block-banner: #191919;
  --dsw-alias-markdown-code-block: #0B0B0A;
  --dsw-alias-markdown-code-segment-selected: #232323;
  --dsw-alias-markdown-code-segment-unselected: #151515;
  --dsw-alias-markdown-inline-code: #191919;
  --dsw-alias-markdown-placeholder: #151515;
  --dsw-alias-markdown-tag: #191919;
  --dsw-alias-scrollbar-bg-l1: #262626;
  --dsw-alias-scrollbar-bg-l2: #3A3A3A;
  --dsw-alias-scrollbar-hover-l1: #3A3A3A;
  --dsw-alias-scrollbar-hover-l2: #666666;
  --dsw-alias-state-business-primary: #29ADEF;
  --dsw-alias-state-business-tertiary: #172932;
  --dsw-alias-code-diff-added: #1A2E24;
  --dsw-alias-code-diff-deleted: #351E15;
  --dsw-alias-file-diff-added-bg: #1A2E24;
  --dsw-alias-file-diff-added-gutter: #13221B;
  --dsw-alias-file-diff-added-marker: #3FCF8E;
  --dsw-alias-file-diff-deleted-bg: #351E15;
  --dsw-alias-file-diff-deleted-gutter: #26150E;
  --dsw-alias-file-diff-deleted-marker: #FF5A1F;
  --dsw-alias-state-done-primary: #3FCF8E;
  --dsw-alias-state-error-primary: #FF5A1F;
  --dsw-alias-state-error-secondary: #FF5A1F;
  --dsw-alias-state-idle-primary: #666666;
  --dsw-alias-state-success-primary: #3FCF8E;
  --dsw-alias-state-success-secondary: #3FCF8E;
  --dsw-alias-state-success-tertiary: #1A2E24;
  --dsw-alias-state-warn-label: #F5B841;
  --dsw-alias-state-warn-primary: #F5B841;
  --dsw-alias-state-warn-secondary: #F5B841;
  --dsw-alias-state-warn-tertiary: #342B19;
  --dsw-alias-switch-thumb: #ECEAE4;
  --dsw-alias-toast-action: #29ADEF;
  --dsw-alias-toast-bg: #151515;
  --dsw-alias-toast-label: #ECEAE4;
  --dsw-alias-turn-trigger-bg: #151515;
  --dsw-alias-turn-trigger-bg-hover: #232323;
  --dsw-alias-tooltip-bg: #151515;
  --dsw-alias-tooltip-key-bg: #232323;
  --dsw-alias-tooltip-label: #ECEAE4;
  --dsw-alias-trajectory-accent: #29ADEF;
  --dsw-specific-bubble-highlight: #172932;
  --dsw-specific-bubble: #191919;
  --dsw-specific-file-upload-track: #262626;
  --dsw-specific-guide-hero: #151515;
  --dsw-specific-sidebar-right-flash: #29ADEF;
  --dsw-specific-input-major: #151515;
  --dsw-specific-login-input: #151515;
  --dsw-menu-surface-fill: #151515;
  --dsw-alias-menu-group-header-fill: #0E0E0D;
  --dsw-specific-menu: #151515;
  --dsw-specific-selector: #191919;
  --dsw-specific-sidebar-fill: #0B0B0A;
  --dsw-specific-sidebar-nav-item-active-accent: #172932;
  --dsw-specific-sidebar-nav-item-active: #191919;
  --dsw-specific-tip: #151515;
  --dsw-linear-gradient-think: linear-gradient(180deg, #111111 20%, rgba(17, 17, 17, 0) 100%);
  --dsw-linear-think-select: linear-gradient(180deg, #191919 20%, rgba(25, 25, 25, 0) 100%);
  --dsw-shadow-lv1: none;
  --dsw-shadow-lv1-blur: none;
  --dsw-shadow-lv2: none;
  --dsw-shadow-lv3: none;
  --dsw-menu-backdrop-filter: none;
  --dsw-mask-blur: none;
  --dsw-elevation-stroke-color: #3A3A3A;
  --dsw-focus-ring-color: #29ADEF;
  --dsw-desktop-window-tint: #0B0B0A;
}

/* Flat crisp 1px hairlines - scoped to elevated surfaces only (never universal *, 70%+ faster style recalc) */
html body,
[data-composer-card],
[data-menu-material],
[role="dialog"],
[class*="_panel"],
[class*="_card"],
[class*="_list"],
[class*="_submenu"],
[class*="_menu"] {
  --dsw-elevation-stroke: 0 0 0 1px var(--dsw-elevation-stroke-color);
  --dsw-elevation-panel: var(--dsw-elevation-stroke);
  --dsw-elevation-prominent: var(--dsw-elevation-stroke);
  --dsw-elevation-soft: var(--dsw-elevation-stroke);
}

[data-menu-material] {
  background-color: var(--dsw-menu-surface-fill);
  backdrop-filter: none !important;
}

[data-menu-material] > [class*="_material"] {
  display: none !important;
}

html:not([data-platform="darwin"]) [data-menu-backing] {
  display: none !important;
}

html body[data-ds-dark-theme] [data-menu-material] {
  --dsw-elevation-stroke-color: #3A3A3A;
  background-color: #151515;
  backdrop-filter: none !important;
}

/* Never show legacy DeepSeek whale canvas or running whale tail */
[data-home-whale],
[data-chat-running] [class*="_runningWhaleAnimated"],
[data-chat-running] [class*="_runningWhaleStill"] {
  display: none !important;
}

/* Crisp GhostMetal geometric thinking indicator replacing the whale tail */
[data-chat-running] [class*="_runningIcon"] {
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  overflow: visible !important;
  contain: style !important;
}

[data-chat-running] [class*="_runningIcon"]::before {
  content: "";
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border: 1.5px solid currentColor;
  border-radius: 2px;
  animation: gm-running-spin 1.4s cubic-bezier(0.23, 1, 0.32, 1) infinite;
}

@keyframes gm-running-spin {
  0% { transform: rotate(0deg) scale(0.92); opacity: 0.55; }
  50% { transform: rotate(90deg) scale(1); opacity: 1; }
  100% { transform: rotate(180deg) scale(0.92); opacity: 0.55; }
}

/* Living 30-deg isometric PlateWaves behind chat matching ghostmetal.io/chat */
[data-conversation-content] {
  isolation: isolate;
}

/* Suppress upstream backdrop-filter blurs & freeze transitions cleanly during window resize (no universal * selector, never add contain:layout or transform on sidebarCol so modals stay viewport-fixed) */
[role="dialog"],
[class*="_overlay"],
[class*="_backdrop"],
[data-composer-seat] {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

/* Lock root document viewport to prevent top/bottom elastic overscroll from shifting UI */
html,
body,
#root {
  position: fixed !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: hidden !important;
  overscroll-behavior: none !important;
  overscroll-behavior-x: none !important;
  overscroll-behavior-y: none !important;
}

[class*="_frame"],
[class*="_sidebarCol"],
[class*="_centerCol"],
[class*="_rightbarCol"],
[class*="_scrollArea"],
[class*="_listArea"],
[class*="_viewArea"],
[data-conversation-scroll],
[data-sidebar-scrollport],
.gm-plugins-scroll {
  overscroll-behavior: none !important;
  overscroll-behavior-y: none !important;
}

html[data-gm-resizing="true"] [class*="_frame"],
html[data-gm-resizing="true"] [class*="_sidebarCol"],
html[data-gm-resizing="true"] [class*="_centerCol"],
html[data-gm-resizing="true"] [class*="_rightbarCol"],
html[data-gm-resizing="true"] [class*="_handle"],
html[data-gm-resizing="true"] .gm-persistent-waves-wrap,
html[data-gm-resizing="true"] .gm-hero-waves-wrap,
html[data-gm-resizing="true"] [data-composer-seat],
html[data-gm-resizing="true"] [data-composer-card] {
  transition: none !important;
}

@keyframes gm-tab-pane-in {
  from { opacity: 0.48; transform: translate3d(0, 4px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

@keyframes gm-view-enter {
  from { opacity: 0.38; transform: translate3d(0, 6px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

.gm-workbench-tab-pane,
.gm-tab-swap {
  animation: gm-tab-pane-in 175ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-plugins-body,
[data-testid="task-manager-page"] [class*="_list"] {
  animation: gm-view-enter 190ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-hero-waves-layer {
  display: contents;
}

.gm-hero-waves-wrap {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  overflow: hidden !important;
  contain: strict;
  opacity: 0.85;
  transition: opacity 700ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-hero-waves-wrap.is-quiet {
  opacity: 0.22;
}

.gm-hero-waves-wrap:empty {
  display: none;
}

.gm-hero-waves-wrap canvas,
.gm-persistent-waves-wrap canvas {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate3d(-50%, -50%, 0);
  display: block;
  max-width: none !important;
  max-height: none !important;
}

/* Persistent single living PlateWaves layer across all chats (zero jump between chats, 0% overhead on non-chat views) */
[class*="_centerCol"][data-gm-waves-host] {
  position: relative;
  isolation: isolate;
}

[class*="_centerCol"][data-gm-waves-host] > :not(.gm-persistent-waves-wrap) {
  position: relative;
  z-index: 1;
}

[class*="_centerCol"][data-gm-waves-host="hero"] [class*="_mainPanel"],
[class*="_centerCol"][data-gm-waves-host="active"] [class*="_mainPanel"],
[class*="_centerCol"][data-gm-waves-host="hero"] [data-phase],
[class*="_centerCol"][data-gm-waves-host="active"] [data-phase],
[class*="_centerCol"][data-gm-waves-host="hero"] [data-conversation-content]:not([class*="_embeddedBody"]),
[class*="_centerCol"][data-gm-waves-host="active"] [data-conversation-content]:not([class*="_embeddedBody"]) {
  background: transparent !important;
}

.gm-persistent-waves-wrap {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden !important;
  contain: strict;
  opacity: 0.85;
  transition: opacity 550ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-persistent-waves-wrap.is-quiet {
  opacity: 0.22;
}

.gm-persistent-waves-wrap.is-hidden {
  opacity: 0;
}

/* Website-matched hero PlateMark badge (52x52 rounded box, never wobbles) */
.gm-brand-hero-mark,
[class*="_fishHitbox"]:hover .gm-brand-hero-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  animation: none !important;
  transform: none !important;
}

.gm-hero-mark-box {
  width: 52px;
  height: 52px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  box-sizing: border-box;
}

/* Match ghostmetal.io/chat composer box: #666666 resting hairline -> #29ADEF focus + #191919 control fill */
html body[data-ds-dark-theme] [data-composer-card] {
  --dsw-elevation-stroke-color: #666666;
  background-color: #151515;
  border-radius: 14px;
  transition: background-color 160ms cubic-bezier(0.23, 1, 0.32, 1), box-shadow 160ms cubic-bezier(0.23, 1, 0.32, 1);
}

html body[data-ds-dark-theme] [data-composer-card]:hover:not(:focus-within) {
  --dsw-elevation-stroke-color: #A3A3A3;
}

html body[data-ds-dark-theme] [data-composer-card]:focus-within {
  --dsw-elevation-stroke-color: #29ADEF;
  background-color: #191919;
}

html body:not([data-ds-dark-theme]) [data-composer-card]:focus-within {
  --dsw-elevation-stroke-color: #29ADEF;
}

/* Keep composer pinned to bottom with active-identical layout during active->active chat settling (zero blink/jump) */
[data-phase="settling"] {
  overflow: hidden !important;
}

[data-phase="settling"] [class*="_header"] {
  flex: none !important;
}

[data-phase="settling"] [class*="_viewArea"],
[data-content-phase="settling"] [class*="_viewArea"] {
  flex: 1 0 auto !important;
  min-height: auto !important;
}

[data-phase="settling"] [data-composer-seat],
[data-content-phase="settling"] [data-composer-seat] {
  position: sticky !important;
  bottom: 0 !important;
  margin-top: auto !important;
  z-index: 9 !important;
  overflow-anchor: none !important;
  visibility: visible !important;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--dsw-alias-bg-base) 0%, transparent) 0px,
    var(--dsw-alias-bg-base) 36px
  ) !important;
}

/* Collapsible Obsidian Matte status tray beneath the composer card */
[data-phase="hero"] [data-composer-card] + [data-composer-dock],
[data-phase="hero"] .gm-dock-handle,
:not([data-phase="active"]):not([data-phase="settling"]) > [data-content-phase="hero"] [data-composer-card] + [data-composer-dock],
:not([data-phase="active"]):not([data-phase="settling"]) > [data-content-phase="hero"] .gm-dock-handle {
  display: none !important;
}

[data-composer-card] + [data-composer-dock] {
  box-sizing: border-box;
  width: fit-content;
  max-width: min(100%, var(--dsh-composer-card-max-width));
  height: 30px !important;
  min-height: 30px !important;
  max-height: 30px !important;
  margin-top: 6px;
  padding: 0 12px !important;
  gap: 0 12px;
  align-items: center !important;
  flex-wrap: nowrap !important;
  overflow-x: auto !important;
  overflow-y: hidden !important;
  scrollbar-width: none;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--gm-strip);
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transform-origin: top center;
  transition:
    height 150ms cubic-bezier(0.23, 1, 0.32, 1),
    max-height 150ms cubic-bezier(0.23, 1, 0.32, 1),
    min-height 150ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 120ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 150ms cubic-bezier(0.23, 1, 0.32, 1),
    margin-top 150ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-composer-card] + [data-composer-dock]::-webkit-scrollbar {
  display: none;
}

[data-composer-card] + [data-composer-dock] > div,
[data-composer-card] + [data-composer-dock] > button,
[data-composer-card] + [data-composer-dock] > span {
  flex-shrink: 0;
  white-space: nowrap;
}

/* Reserve exact dock handle footprint in CSS on active/settling InputBar root so InputBar remounts cause 0.0px jump (zero :has() overhead) */
[data-phase="active"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"],
[data-phase="settling"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"] {
  position: relative;
  padding-bottom: 19px !important;
}

html[data-gm-dock-toggling="true"] [data-phase="active"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"],
html[data-gm-dock-toggling="true"] [data-phase="settling"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"] {
  transition: padding-bottom 150ms cubic-bezier(0.23, 1, 0.32, 1);
}

html[data-gm-dock-collapsed="true"] [data-phase="active"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"],
html[data-gm-dock-collapsed="true"] [data-phase="settling"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"] {
  padding-bottom: 27px !important;
}

/* In active/settling phase, reserve exact 30px tray footprint while projections hydrate (zero composer jump) */
[data-composer-card] + [data-composer-dock][data-gm-dock-empty="true"]:not([data-gm-dock-collapsed="true"]),
[data-phase="active"] [data-composer-card] + [data-composer-dock]:empty,
[data-phase="settling"] [data-composer-card] + [data-composer-dock]:empty {
  opacity: 0;
  border-color: transparent;
  background: transparent;
  pointer-events: none;
}

[data-composer-card] + [data-composer-dock][data-gm-dock-collapsed="true"],
html[data-gm-dock-collapsed="true"] [data-phase="active"] [data-composer-card] + [data-composer-dock],
html[data-gm-dock-collapsed="true"] [data-phase="settling"] [data-composer-card] + [data-composer-dock] {
  height: 0 !important;
  max-height: 0 !important;
  min-height: 0 !important;
  margin-top: 0 !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  border-top-width: 0 !important;
  border-bottom-width: 0 !important;
  border-color: transparent !important;
  opacity: 0 !important;
  transform: translate3d(0, -4px, 0);
  overflow: hidden !important;
  pointer-events: none;
}

.gm-dock-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 16px;
  min-width: 44px;
  padding: 0 12px;
  margin-top: -1px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-top-color: var(--gm-strip);
  border-radius: 0 0 6px 6px;
  background: var(--gm-strip);
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  box-sizing: border-box;
  transition:
    background-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 180ms cubic-bezier(0.23, 1, 0.32, 1),
    margin-top 220ms cubic-bezier(0.23, 1, 0.32, 1),
    border-radius 220ms cubic-bezier(0.23, 1, 0.32, 1),
    height 200ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-phase="active"] .gm-dock-handle,
[data-phase="settling"] .gm-dock-handle {
  position: absolute !important;
  left: 50%;
  bottom: 4px;
  transform: translateX(-50%);
  margin-top: 0 !important;
}

.gm-dock-handle[hidden] {
  display: none;
}

.gm-dock-handle[data-gm-dock-empty="true"] {
  opacity: 0;
  pointer-events: none;
}

.gm-dock-handle:hover {
  background: var(--dsw-alias-bg-layer-1);
  border-color: var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary);
}

.gm-dock-handle[aria-expanded="false"] {
  margin-top: 5px;
  height: 18px;
  border-top-color: var(--dsw-alias-border-l2);
  border-radius: 6px;
}

[data-phase="active"] .gm-dock-handle[aria-expanded="false"],
[data-phase="settling"] .gm-dock-handle[aria-expanded="false"] {
  margin-top: 0 !important;
  bottom: 4px;
}

/* Single-step tray image model picker menu: crisp hover state */
[data-gm-image-menu="true"] [role="menuitemradio"] {
  transition: background-color 110ms cubic-bezier(0.23, 1, 0.32, 1), color 110ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (hover: hover) {
  [data-gm-image-menu="true"] [role="menuitemradio"]:hover:not(:disabled) {
    background-color: var(--dsw-alias-interactive-bg-hover) !important;
    transition-duration: 75ms !important;
  }
}

.gm-dock-handle svg {
  display: block;
  transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-dock-handle[aria-expanded="false"] svg {
  transform: rotate(180deg);
}

/* Composer + Add button: original 28px circle size with smooth hover, press, and open rotation */
[data-composer-card] button[class*="_add"] {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  transition:
    background-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

[data-composer-card] button[class*="_add"]:hover:not(:disabled),
[data-composer-card] button[class*="_add"][aria-expanded="true"],
[data-composer-card][data-gm-menu-open="true"] button[class*="_add"] {
  background: var(--dsw-alias-interactive-bg-hover-solid) !important;
  color: var(--dsw-alias-label-primary) !important;
}

[data-composer-card] button[class*="_add"]:active:not(:disabled) {
  transform: scale(0.93);
}

[data-composer-card] button[class*="_add"] svg {
  width: 14px;
  height: 14px;
  transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-composer-card] button[class*="_add"][aria-expanded="true"] svg,
[data-composer-card][data-gm-menu-open="true"] button[class*="_add"] svg {
  transform: rotate(45deg);
}

[data-gm-gliding="true"] [data-composer-seat] {
  background: transparent !important;
}

[data-gm-gliding="true"] [class*="_composerStack"] {
  will-change: transform;
  backface-visibility: hidden;
}

[data-gm-gliding="true"] [data-composer-card],
[data-gm-gliding="true"] [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"],
[data-gm-gliding="true"] [data-composer-card] + [data-composer-dock],
[data-gm-gliding="true"] .gm-dock-handle {
  transition: none !important;
}

/* Compact left-anchored Add / command popup with smooth hover-revealed descriptions (Commands only, zero :has() overhead) */
[data-composer-card] [data-trigger-menu][data-menu-material],
[data-composer-card] [data-menu-material][data-gm-trigger-menu="true"] {
  left: 0 !important;
  right: auto !important;
  width: min(296px, 100%) !important;
  max-height: 360px !important;
  padding: 4px !important;
  transform-origin: bottom left;
}

[data-composer-card] [data-menu-material] [class*="_sectionTitle"] {
  padding: 5px 8px 3px !important;
  min-height: 20px !important;
}

[data-composer-card] [data-trigger-menu] [role="option"] {
  display: grid !important;
  flex: none !important;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-rows: auto 0fr;
  align-items: center !important;
  column-gap: 8px !important;
  row-gap: 0 !important;
  min-height: 30px !important;
  padding: 5px 8px !important;
  border-radius: 6px !important;
  box-sizing: border-box;
  transition:
    background-color 120ms cubic-bezier(0.23, 1, 0.32, 1),
    color 120ms cubic-bezier(0.23, 1, 0.32, 1),
    padding-bottom 135ms cubic-bezier(0.23, 1, 0.32, 1),
    grid-template-rows 135ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-composer-card] [data-trigger-menu] [role="listbox"][data-gm-has-icons="true"] [role="option"] {
  grid-template-columns: 14px auto minmax(0, 1fr) auto;
  column-gap: 9px !important;
}

[data-composer-card] [data-trigger-menu] [role="option"] [class*="_itemIcon"] {
  grid-column: 1;
  grid-row: 1;
}

[data-composer-card] [data-trigger-menu] [role="option"] [class*="_itemName"] {
  grid-column: 1;
  grid-row: 1;
  max-width: none !important;
  line-height: 18px;
}

[data-composer-card] [data-trigger-menu] [role="listbox"][data-gm-has-icons="true"] [role="option"] [class*="_itemName"] {
  grid-column: 2;
}

[data-composer-card] [data-trigger-menu] [role="listbox"][data-gm-has-icons="true"] [role="option"] [class*="_itemName"][data-gm-no-alias="true"] {
  grid-column: 2 / 4;
}

[data-composer-card] [data-trigger-menu] [role="option"] [class*="_itemAlias"] {
  grid-column: 2;
  grid-row: 1;
  max-width: none !important;
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  line-height: 18px;
}

[data-composer-card] [data-trigger-menu] [role="listbox"][data-gm-has-icons="true"] [role="option"] [class*="_itemAlias"] {
  grid-column: 3;
}

[data-composer-card] [data-trigger-menu] [role="option"] [class*="_trailing"] {
  grid-column: 3;
  grid-row: 1;
}

[data-composer-card] [data-trigger-menu] [role="listbox"][data-gm-has-icons="true"] [role="option"] [class*="_trailing"] {
  grid-column: 4;
}

/* Add section has no descriptions; only Commands rows show hover annotations */
[data-composer-card] [data-trigger-menu] [role="option"][data-gm-no-desc="true"] {
  grid-template-rows: auto !important;
}

[data-composer-card] [data-trigger-menu] [role="option"][data-gm-no-desc="true"] [class*="_itemDescription"] {
  display: none !important;
}

[data-composer-card] [data-trigger-menu] [role="option"] [class*="_itemDescription"] {
  grid-column: 1 / -1;
  grid-row: 2;
  display: block !important;
  min-height: 0 !important;
  max-width: none !important;
  overflow: hidden !important;
  text-align: left !important;
  white-space: normal !important;
  text-overflow: clip !important;
  font-size: 11.5px !important;
  line-height: 16px !important;
  padding-top: 0;
  padding-bottom: 0;
  opacity: 0;
  transition:
    opacity 110ms cubic-bezier(0.23, 1, 0.32, 1),
    padding-top 135ms cubic-bezier(0.23, 1, 0.32, 1),
    padding-bottom 135ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-composer-card] [data-trigger-menu] [role="listbox"][data-gm-has-icons="true"] [role="option"] [class*="_itemDescription"] {
  grid-column: 2 / -1;
}

[data-composer-card] [data-trigger-menu] [role="option"][data-gm-has-desc="true"]:not([data-gm-no-desc="true"]):hover,
[data-composer-card] [data-trigger-menu] [role="option"][data-gm-has-desc="true"]:not([data-gm-no-desc="true"]):focus-visible {
  grid-template-rows: auto 1fr;
  padding-bottom: 7px !important;
}

[data-composer-card] [data-trigger-menu] [role="option"]:hover [class*="_itemDescription"],
[data-composer-card] [data-trigger-menu] [role="option"]:focus-visible [class*="_itemDescription"] {
  padding-top: 3px;
  padding-bottom: 2px;
  opacity: 1;
}

/* Composer send/stop button: square 6px radius matching ghostmetal.io/chat (.gm-chat-send / --r-ctl) */
[data-composer-card] button[class*="_primary"] {
  width: 32px !important;
  height: 32px !important;
  border-radius: var(--dsw-radius-sm, 6px) !important;
  transition:
    background-color 120ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 140ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 110ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

[data-composer-card] button[class*="_primary"]:active:not(:disabled) {
  transform: translateY(-2px) scale(0.94) !important;
}

/* Standard-issue 6px Obsidian Matte button radius across Plugins, Automation tasks, and primitive buttons */
button[class*="_button"]:not([class*="_addPrimary"]):not([class*="_addMore"]):not([class*="_createPrimary"]):not([class*="_createMore"]),
[class*="_headerAction"]:not([class*="_createPrimary"]),
[class*="_addButton"],
button[class*="_filterTab"],
[class*="_footAction"],
button[class*="_wide"]:not([class*="_brand"]),
[class*="_versionHint"],
[class*="_ruleInput"] {
  border-radius: var(--dsw-radius-sm, 6px) !important;
}

[class*="_addPrimary"],
[class*="_createPrimary"] {
  border-radius: var(--dsw-radius-sm, 6px) 0 0 var(--dsw-radius-sm, 6px) !important;
}

[class*="_addMore"],
[class*="_createMore"] {
  border-radius: 0 var(--dsw-radius-sm, 6px) var(--dsw-radius-sm, 6px) 0 !important;
}

[class*="_searchField"] {
  border-radius: 8px !important;
}

/* Smooth triggers & chevrons for Workspace, Mode, Access (Permission), and Model selectors */
button[class*="_workspace"],
button[class*="_seat"],
button[class*="_trigger"],
select[class*="_select"] {
  transition:
    background-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

button[class*="_workspace"]:active:not(:disabled),
button[class*="_seat"]:active:not(:disabled),
button[class*="_trigger"]:active:not(:disabled) {
  transform: scale(0.975);
}

button[class*="_workspace"] [class*="_chevron"],
button[class*="_seat"] [class*="_chevron"],
button[class*="_trigger"] [class*="_chevron"] {
  transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

button[class*="_workspace"][aria-expanded="true"] [class*="_chevron"],
button[class*="_seat"][aria-expanded="true"] [class*="_chevron"] {
  transform: rotate(180deg);
}

/* User message bubble matching .gm-turn-bubble on ghostmetal.io/chat */
html body[data-ds-dark-theme] [class*="_userStack"] > div:first-child {
  border: 1px solid #3A3A3A;
}

/* Flat sidebar right hairline + crisp 90-deg Windows frame seam (zero inner corner radius) */
html body[data-ds-dark-theme] [class*="_sidebarCol"] {
  border-right: 1px solid #262626;
}

html body:not([data-ds-dark-theme]) [class*="_sidebarCol"] {
  border-right: 1px solid #DCD8CE;
}

[data-windows-titlebar] [class*="_frame"] {
  --dsh-windows-content-radius: 0px !important;
}

[data-windows-titlebar] [class*="_centerCol"] {
  border-radius: 0 !important;
  border-top: 1px solid var(--dsw-alias-border-l2);
}

/* Sidebar breathing room around GhostMetal logo, compact New Session, uniform inner width (scoped to sidebarCol so chat DOM never matches) */
/* The native update indicator shares the settings row; reserve a separate row
   only while it is present so the session scrollport gets the remaining space. */
[class*="_sidebarCol"] [class*="_footArea"]:has([class*="_triggerRow"] > button[class*="_indicator"]:not([data-phase])) {
  position: relative;
  padding-top: 34px;
}
[class*="_sidebarCol"] [class*="_footArea"]:has([class*="_triggerRow"] > button[class*="_indicator"]:not([data-phase])) [class*="_triggerRow"] {
  position: static;
}
[class*="_sidebarCol"] [class*="_footArea"] [class*="_triggerRow"] > button[class*="_indicator"]:not([data-phase]) {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 4px;
  max-width: calc(100% - 8px);
}
[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) {
  --dsh-sidebar-paint-inset: 4px;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_logoRow"] {
  height: auto !important;
  min-height: 48px;
  padding: 10px 4px !important;
  margin-top: 0;
  margin-bottom: 4px;
}

[data-windows-titlebar] [class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_logoRow"] {
  min-height: 48px;
  padding: 10px 4px !important;
  margin-top: 0;
  margin-bottom: 4px;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] {
  padding-top: 12px !important;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [class*="_logoRow"] button[data-sidebar-toggle] {
  pointer-events: none !important;
  cursor: default !important;
  background: transparent !important;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [class*="_logoRow"] button[data-sidebar-toggle] [class*="_panelIcon"] {
  display: none !important;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [class*="_logoRow"] button[data-sidebar-toggle] [class*="_railMark"] {
  display: inline-flex !important;
}

[class*="_header"]:has([data-conversation-header-leading]) {
  padding-top: 16px !important;
}

[class*="_sidebarCol"] [data-row-key="workspace:"] .gm-ungrouped-actions {
  margin-left: auto;
  display: none;
  align-items: center;
  flex: none;
  height: 20px;
}

@media (hover: hover) {
  [class*="_sidebarCol"] [data-row-key="workspace:"]:hover .gm-ungrouped-actions {
    display: inline-flex;
  }
}

.gm-ungrouped-new-btn {
  width: 24px;
  height: 24px;
  margin: -4px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-xs, 4px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex: none;
  transition:
    color 140ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-ungrouped-new-btn:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}

[data-windows-titlebar] [class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class$="_brand"] {
  padding-left: 0 !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_brandIdentity"] {
  gap: 8px !important;
}

[class*="_sidebarCol"] [class*="_brand"],
[class*="_sidebarCol"] [class*="_brandIdentity"],
[class*="_sidebarCol"] [class*="_brandMark"],
[class*="_sidebarCol"] [class*="_brandMark"] svg {
  border-radius: 0 !important;
  overflow: visible !important;
}

html:not([data-windows-titlebar]) [class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_logoRow"] button[data-sidebar-toggle] {
  display: none !important;
}

[class*="_sidebarCol"] .gm-sidebar-btn-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

[class*="_sidebarCol"] [class*="_fading"] [data-gm-workbench-trigger],
[class*="_sidebarCol"] [class*="_fading"] [data-gm-account-footer] {
  opacity: 0;
  transition: opacity 110ms cubic-bezier(0.23, 1, 0.32, 1);
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] .gm-sidebar-btn-label {
  display: none !important;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [data-gm-account-footer="true"] {
  flex-direction: column !important;
  align-items: center !important;
  gap: 8px !important;
  width: auto !important;
  padding: 0 0 8px !important;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [data-gm-workbench-trigger="true"] {
  width: auto !important;
  padding: 0 0 8px !important;
  display: flex !important;
  justify-content: center !important;
}

[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [data-gm-workbench-trigger="true"] > button,
[class*="_sidebarCol"] [class*="_root"][class*="_collapsed"] [data-gm-account-footer="true"] > button {
  width: 36px !important;
  height: 36px !important;
  min-height: 36px !important;
  padding: 0 !important;
  gap: 0 !important;
  flex: none !important;
  justify-content: center !important;
  border-radius: var(--dsw-radius-md, 10px) !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_newSessionRow"] {
  margin: 2px 4px 10px !important;
}

.gm-upper-tray-toggle {
  width: 28px;
  height: 28px;
  padding: 0;
  flex-shrink: 0;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-upper-tray-toggle:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.gm-upper-tray-toggle:active {
  transform: scale(0.96);
}

.gm-upper-tray-toggle svg {
  flex: none;
}

[data-conversation-header-leading] .gm-upper-tray-toggle {
  margin-left: -8px;
  margin-right: 8px;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) button[class*="_newSession"] {
  height: 32px !important;
  padding: 0 10px !important;
  font-size: 13px !important;
  line-height: 18px !important;
  border-radius: 6px !important;
  border: 1px solid var(--dsw-alias-border-l3) !important;
  background: var(--dsw-alias-bg-layer-2) !important;
  transition:
    background-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) button[class*="_newSession"]:hover {
  background: var(--dsw-alias-bg-layer-1) !important;
  border-color: var(--dsw-alias-border-l4) !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) button[class*="_newSession"]:active {
  transform: scale(0.985);
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) button[class*="_newSession"] svg {
  width: 14px !important;
  height: 14px !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_panelRow"],
[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_panelEntry"] {
  border-inline-width: 4px !important;
  border-radius: 6px !important;
  transition: background-color 140ms cubic-bezier(0.23, 1, 0.32, 1), color 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

/* Remove sidebar "More" launcher & unpin icons (Plugins handles local plugin discovery & creation) */
[class*="_sidebarCol"] [class*="_panelList"] [class*="_moreAnchor"],
[class*="_sidebarCol"] [class*="_panelList"] [class*="_panelUnpin"] {
  display: none !important;
}

/* Keep sidebar scroll region full-height in CSS Grid so collapsing a group never shrink-wraps lower rows mid-glide */
[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_scrollArea"] {
  grid-template-rows: 8px max-content 2px minmax(0, 1fr) !important;
  align-content: stretch !important;
  overflow: hidden !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_regionArea"] {
  height: 100% !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_regionArea"] > [class*="_root"]:not([class*="_rail"]) {
  flex: 1 1 0% !important;
  height: 100% !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: column !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_regionArea"] [class*="_listArea"] {
  flex: 1 1 0% !important;
  height: 100% !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  overflow-x: hidden !important;
  overflow-y: auto !important;
}

[class*="_sidebarCol"] [class*="_root"]:not([class*="_collapsed"]) [class*="_treeBody"] {
  position: relative;
  flex: 1 0 auto !important;
}

[class*="_sidebarCol"] [class*="_treeBody"] > [class*="_list"] {
  position: relative;
  z-index: 1;
}

[class*="_sidebarCol"] [class*="_treeBody"] > [class*="_exits"] {
  z-index: 0;
  pointer-events: none;
}

/* Prevent workspace group expand overlap by keeping project row headers opaque above sliding children */
[class*="_sidebarCol"] [class*="_groupSection"] {
  position: relative;
}

[class*="_sidebarCol"] [class*="_groupSection"] > [class*="_projectRow"] {
  position: relative;
  z-index: 2;
  background-color: var(--dsw-specific-sidebar-fill);
}

[class*="_sidebarCol"] [class*="_projectRow"] svg {
  transition: transform 180ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (hover: hover) {
  [class*="_sidebarCol"] [class*="_groupSection"] > [class*="_projectRow"]:hover {
    background-color: var(--dsw-alias-interactive-bg-hover);
  }
}

/* Hero headline stacked layout & typography matching ghostmetal.io/chat */
[data-phase="hero"] [class*="_headline"] {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  text-align: center;
  margin-bottom: 10px;
  font-family: "Archivo", "Inter", system-ui, sans-serif;
  font-size: clamp(26px, 2.8vw, 34px);
  line-height: 1.15;
  font-weight: 500;
  letter-spacing: -0.025em;
  transition: opacity 320ms cubic-bezier(0.23, 1, 0.32, 1), transform 340ms cubic-bezier(0.23, 1, 0.32, 1);
}

@starting-style {
  [data-phase="hero"] [class*="_headline"] {
    opacity: 0;
    transform: translateY(8px);
  }
}

/* Hide legacy upstream "Preview" badge pill to match clean ghostmetal.io/chat hero */
[class*="_previewBadge"] {
  display: none !important;
}

/* Mode selector dropdown: compact list at rest, GPU-smooth grid row reveal on hover/focus (zero :has() overhead) */
[role="menuitem"][data-gm-has-desc="true"] {
  align-items: flex-start !important;
  padding-block: 7px !important;
  transition: background-color 120ms cubic-bezier(0.23, 1, 0.32, 1), color 120ms cubic-bezier(0.23, 1, 0.32, 1);
}

[role="menuitem"][data-gm-has-desc="true"]:hover {
  transition-duration: 75ms !important;
}

[role="menuitem"][data-gm-has-desc="true"] > svg {
  margin-top: 2px;
}

[role="menuitem"] [data-gm-item-desc-wrap="true"] {
  display: grid !important;
  grid-template-rows: auto 0fr;
  gap: 0 !important;
  width: min(264px, calc(100vw - 64px));
  max-width: 264px;
  transition: grid-template-rows 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

[role="menuitem"]:hover [data-gm-item-desc-wrap="true"],
[role="menuitem"]:focus-visible [data-gm-item-desc-wrap="true"] {
  grid-template-rows: auto 1fr;
}

[role="menuitem"] [class*="_itemDesc"] {
  display: block;
  min-height: 0;
  overflow: hidden;
  padding-top: 0;
  opacity: 0;
  transition:
    opacity 110ms cubic-bezier(0.23, 1, 0.32, 1),
    padding-top 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

[role="menuitem"]:hover [class*="_itemDesc"],
[role="menuitem"]:focus-visible [class*="_itemDesc"] {
  padding-top: 4px;
  opacity: 1;
}

/* Smooth GPU-composited ease-out transitions for ALL dropdowns, tray popups, dialogs, details, hover states, and messages */
[data-menu-material]:not([data-menu-phase="dismiss"]):not([data-menu-phase="replace"]) {
  animation: gm-popover-down-in 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

/* Suppress upstream child opacity animation so menus run one single GPU-composited entrance */
[data-menu-material]:not([data-menu-phase="dismiss"]):not([data-menu-phase="replace"]) > div,
[data-menu-material]:not([data-menu-phase="dismiss"]):not([data-menu-phase="replace"]) > ul {
  animation: none !important;
}

[data-menu-material][data-anchor-side="top"]:not([data-menu-phase="dismiss"]),
[data-menu-material][class*="_sideTop"]:not([data-menu-phase="dismiss"]),
[data-composer-card] [data-menu-material]:not([data-menu-phase="dismiss"]),
[data-menu-material][role="group"]:not([data-menu-phase="dismiss"]),
[data-menu-material][data-gm-up-menu="true"]:not([data-menu-phase="dismiss"]),
[data-gm-image-menu="true"] {
  animation: gm-popover-up-in 145ms cubic-bezier(0.23, 1, 0.32, 1);
}

/* Tray popups (StatsPills stat-dialog & ContextMeter panel): crisp 140ms GPU-composited upward slide */
[class*="_panel"][role="dialog"]:not([data-shortcut-modal="settings"]) {
  backdrop-filter: none !important;
  animation: gm-popover-up-in 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

/* Smooth Settings modal: single entrance animation, stable scrollbar gutter (zero horizontal jump across tabs), smooth tab transitions */
[data-shortcut-modal="settings"] {
  transition: none !important;
  animation: gm-settings-in 170ms cubic-bezier(0.23, 1, 0.32, 1);
}

@keyframes gm-settings-in {
  from { opacity: 0; transform: translate3d(0, 6px, 0) scale(0.99); }
  to { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}

[data-shortcut-modal="settings"] [class*="_options"] {
  scrollbar-gutter: stable;
}

[data-shortcut-modal="settings"] [class*="_options"] > div,
[data-shortcut-modal="settings"] [class*="_options"] > section {
  animation: gm-settings-section-in 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

@keyframes gm-settings-section-in {
  from { opacity: 0; transform: translate3d(0, 4px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

[data-shortcut-modal="settings"] [class*="_navCell"] {
  border-radius: var(--dsw-radius-sm, 6px) !important;
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 110ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

[data-shortcut-modal="settings"] [class*="_close"] {
  border-radius: var(--dsw-radius-sm, 6px) !important;
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 110ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

[data-shortcut-modal="settings"] [role="switch"] {
  transition:
    background-color 150ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 150ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-shortcut-modal="settings"] [role="switch"] > span {
  transition: transform 160ms cubic-bezier(0.23, 1, 0.32, 1);
}

@keyframes gm-popover-down-in {
  from { opacity: 0; transform: translate3d(0, -4px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

@keyframes gm-popover-up-in {
  from { opacity: 0; transform: translate3d(0, 5px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

/* Smooth drill-in animation inside Model choice (Root <-> Model list <-> Effort) */
[data-menu-material] [class*="_groups"],
[data-menu-material] [class*="_searchRow"] {
  animation: gm-pane-drill-in 170ms cubic-bezier(0.23, 1, 0.32, 1);
}

@keyframes gm-pane-drill-in {
  from { opacity: 0; transform: translateX(6px); }
  to { opacity: 1; transform: translateX(0); }
}

[role="dialog"]:not([data-shortcut-modal="settings"]) {
  transition: opacity 200ms cubic-bezier(0.23, 1, 0.32, 1), transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
}

@starting-style {
  [role="dialog"]:not([data-shortcut-modal="settings"]) {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
}

/* Smooth ease-out send animation on newly submitted user messages (zero double-flash) */
[data-submission-echo],
[data-pending-steering] {
  animation: gm-msg-send-in 280ms cubic-bezier(0.23, 1, 0.32, 1);
  transform-origin: bottom right;
}

@keyframes gm-msg-send-in {
  from { opacity: 0; transform: translateY(14px) scale(0.975); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

/* Live thinking indicator and newly arriving assistant/process nodes during active turn */
[data-chat-running] {
  animation: gm-msg-live-in 240ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-chat-flow] > [class*="_flowItem"] {
  contain: style paint;
}

@keyframes gm-msg-live-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

[data-chat-motion] [data-chat-flow-kind="assistant"],
[data-chat-motion] [data-chat-flow-kind="turn-process"] {
  transition: opacity 240ms cubic-bezier(0.23, 1, 0.32, 1), transform 260ms cubic-bezier(0.23, 1, 0.32, 1);
}

@starting-style {
  [data-chat-motion] [data-chat-flow-kind="assistant"],
  [data-chat-motion] [data-chat-flow-kind="turn-process"] {
    opacity: 0;
    transform: translateY(8px);
  }
}

/* High-FPS asymmetric ease-out hover & press states (75ms crisp hover-in, 135ms smooth hover-out) */
[role="menuitem"],
[role="menuitemradio"],
[role="option"],
[role="treeitem"],
[class*="_projectRow"],
[class*="_sessionRow"],
[class*="_searchResultRow"],
[class*="_sessionOverflowButton"],
[class*="_clearButton"],
[class*="_iconButton"],
[class*="_searchButton"],
[class*="_crumb"],
[class*="_tab"],
button[class*="_filterTab"],
[class*="_viewsMore"],
[class*="_headerMenuButton"],
[class*="_cell"],
[class*="_option"],
[class*="_compactionButton"],
[class*="_toBottom"],
[class*="_older"] button,
[class*="_callRow"],
[data-expandable],
button[class*="_button"],
[class*="_footArea"] > button,
[class*="_footArea"] > div > button {
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 115ms cubic-bezier(0.23, 1, 0.32, 1);
}

/* Dialog buttons: transition surface/border/transform only (never color) so active cyan tabs never flash low-contrast mid-switch */
[role="dialog"] button {
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 115ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (hover: hover) {
  [role="menuitem"]:hover,
  [role="menuitemradio"]:hover,
  [role="option"]:not([data-trigger-menu] [role="option"]):hover,
  [role="option"]:not([data-trigger-menu] [role="option"])[aria-selected="true"],
  [role="treeitem"]:hover,
  [class*="_projectRow"]:hover,
  [class*="_sessionRow"]:hover,
  [class*="_searchResultRow"]:hover,
  [class*="_panelRow"]:hover,
  [class*="_panelEntry"]:hover,
  [class*="_iconButton"]:hover,
  [class*="_searchButton"]:hover,
  [class*="_crumb"]:hover,
  [class*="_tab"]:hover,
  button[class*="_filterTab"]:hover,
  [class*="_cell"]:hover,
  [class*="_option"]:hover,
  button[class*="_button"]:hover,
  [class*="_footArea"] > button:hover,
  [class*="_footArea"] > div > button:hover,
  [role="dialog"] button:hover,
  [data-shortcut-modal="settings"] [class*="_navCell"]:hover,
  [data-shortcut-modal="settings"] [class*="_close"]:hover,
  button[class*="_newSession"]:hover,
  button[class*="_workspace"]:hover,
  button[class*="_seat"]:hover,
  button[class*="_trigger"]:hover {
    transition-duration: 75ms !important;
  }
  [data-composer-card] [data-trigger-menu] [role="option"]:hover {
    transition:
      background-color 75ms cubic-bezier(0.23, 1, 0.32, 1),
      color 75ms cubic-bezier(0.23, 1, 0.32, 1),
      padding-bottom 140ms cubic-bezier(0.23, 1, 0.32, 1),
      grid-template-rows 140ms cubic-bezier(0.23, 1, 0.32, 1);
  }
}

[class*="_tab"]::after {
  transition: background-color 160ms cubic-bezier(0.23, 1, 0.32, 1), opacity 160ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-gm-sidebar-btn="true"] {
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 115ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-composer-dock] button,
[data-composer-dock] select {
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 115ms cubic-bezier(0.23, 1, 0.32, 1);
}

@media (hover: hover) {
  [data-composer-dock] button:hover,
  [data-composer-dock] select:hover {
    transition-duration: 75ms !important;
  }
  [data-composer-dock] button:hover:not(:disabled) {
    background-color: var(--dsw-alias-interactive-bg-hover) !important;
  }
  /* Crisp Obsidian Matte hover states for sidebar Working memory, Account, and Settings buttons */
  [data-gm-sidebar-btn="true"]:hover:not(:disabled),
  [class*="_footArea"] > button:hover:not(:disabled),
  [class*="_footArea"] > div > button:hover:not(:disabled) {
    border-color: var(--dsw-alias-border-l4) !important;
    background-color: var(--dsw-alias-button-ghost-active-hover) !important;
    color: var(--dsw-alias-label-primary) !important;
    transition-duration: 75ms !important;
  }
  /* Crisp high-contrast hover states inside Working memory & Account dialogs */
  [data-gm-workbench-modal] button:not([aria-pressed="true"]):not([type="submit"]):not([data-gm-primary="true"]):hover:not(:disabled),
  [data-gm-account-modal] button:not([aria-pressed="true"]):not([type="submit"]):not([data-gm-primary="true"]):hover:not(:disabled) {
    background-color: var(--dsw-alias-button-ghost-active-hover) !important;
    border-color: var(--dsw-alias-border-l4) !important;
  }
  [data-gm-workbench-modal] button[aria-pressed="true"]:hover:not(:disabled),
  [data-gm-workbench-modal] button[type="submit"]:hover:not(:disabled),
  [data-gm-workbench-modal] button[data-gm-primary="true"]:hover:not(:disabled),
  [data-gm-account-modal] button[aria-pressed="true"]:hover:not(:disabled),
  [data-gm-account-modal] button[type="submit"]:hover:not(:disabled),
  [data-gm-account-modal] button[data-gm-primary="true"]:hover:not(:disabled) {
    background-color: var(--dsw-alias-button-primary-hover) !important;
    color: var(--dsw-alias-label-primary-foreground) !important;
    border-color: transparent !important;
  }
}

button[class*="_button"]:active:not(:disabled),
button[class*="_filterTab"]:active:not(:disabled),
[data-gm-sidebar-btn="true"]:active:not(:disabled),
[class*="_footArea"] > button:active:not(:disabled),
[class*="_footArea"] > div > button:active:not(:disabled),
[role="dialog"] button:active:not(:disabled),
[class*="_iconButton"]:active:not(:disabled) {
  transform: scale(0.975);
}

@supports (interpolate-size: allow-keywords) {
  details {
    interpolate-size: allow-keywords;
  }
  details::details-content {
    block-size: 0;
    opacity: 0;
    overflow: clip;
    transition:
      block-size 240ms cubic-bezier(0.23, 1, 0.32, 1),
      opacity 180ms cubic-bezier(0.23, 1, 0.32, 1),
      content-visibility 240ms allow-discrete;
  }
  details[open]::details-content {
    block-size: auto;
    opacity: 1;
  }
}

/* Right-sidebar guide entries: clean Obsidian Matte flat cards */
html body[data-ds-dark-theme] [data-sidebar-right-guide-entry] {
  border: 1px solid #262626;
  border-radius: 10px;
  background: #151515;
  transition: background-color 150ms cubic-bezier(0.23, 1, 0.32, 1), border-color 150ms cubic-bezier(0.23, 1, 0.32, 1);
}

html body[data-ds-dark-theme] [data-sidebar-right-guide-entry]:hover {
  border-color: #3A3A3A;
  background: #191919;
}

/* Neutral monochrome tone for replaced terminal icons */
[data-gm-terminal-icon] {
  color: var(--dsw-alias-label-secondary);
}

/* GhostMetal Local Plugins browser page (Obsidian Matte Variant C - unified ServiceHeader geometry with Automation tasks) */
.gm-plugins-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
}

.gm-plugins-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  --dsh-scrollbar-width: 9px;
  --dsh-scrollbar-thumb-border: 2px;
  padding: 0 0 36px;
}

.gm-plugins-head,
[data-testid="task-manager-page"] [class*="_pageHeading"] {
  position: relative;
  overflow: hidden;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 16px !important;
  flex-wrap: nowrap !important;
  box-sizing: border-box !important;
  min-height: 76px !important;
  height: 76px !important;
  padding: 0 max(28px, calc(50% - 480px)) !important;
  margin: 0 0 20px !important;
  background: var(--dsw-alias-bg-module-platform);
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}

.gm-plugins-head::before,
[data-testid="task-manager-page"] [class*="_pageHeading"]::before {
  content: "";
  position: absolute;
  left: max(28px, calc(50% - 480px));
  top: 0;
  width: 44px;
  height: 2px;
  background: var(--dsw-alias-brand-primary);
  pointer-events: none;
  z-index: 2;
}

/* Shared 30-deg isometric grid with exact cell-aligned signal-blue diamonds: (c=7, r=1) and (c=8.5, r=2.5) */
.gm-plugins-head::after,
[data-testid="task-manager-page"] [class*="_pageHeading"]::after {
  content: "";
  position: absolute;
  inset: 0 0 0 38%;
  pointer-events: none;
  opacity: 0.36;
  background-repeat: no-repeat;
  background-position: right center;
  background-size: cover;
  -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 55%);
  mask-image: linear-gradient(to right, transparent 0%, #000 55%);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 420 120' preserveAspectRatio='xMaxYMid slice'%3E%3Cdefs%3E%3Cpattern id='g' width='37.412' height='21.6' patternUnits='userSpaceOnUse'%3E%3Cpath d='M0 10.8 18.706 0 37.412 10.8 18.706 21.6Z' fill='none' stroke='%233A3A3A' stroke-width='0.8'/%3E%3C/pattern%3E%3C/defs%3E%3Crect width='420' height='120' fill='url(%23g)'/%3E%3Cpath d='M261.884 32.4 280.59 21.6 299.296 32.4 280.59 43.2Z' fill='none' stroke='%2329ADEF' stroke-width='1' opacity='0.75'/%3E%3Cpath d='M318.002 64.8 336.708 54 355.414 64.8 336.708 75.6Z' fill='none' stroke='%2329ADEF' stroke-width='1' opacity='0.5'/%3E%3C/svg%3E");
}

html body:not([data-ds-dark-theme]) .gm-plugins-head::after,
html body:not([data-ds-dark-theme]) [data-testid="task-manager-page"] [class*="_pageHeading"]::after {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 420 120' preserveAspectRatio='xMaxYMid slice'%3E%3Cdefs%3E%3Cpattern id='g' width='37.412' height='21.6' patternUnits='userSpaceOnUse'%3E%3Cpath d='M0 10.8 18.706 0 37.412 10.8 18.706 21.6Z' fill='none' stroke='%23C2BEB4' stroke-width='0.8'/%3E%3C/pattern%3E%3C/defs%3E%3Crect width='420' height='120' fill='url(%23g)'/%3E%3Cpath d='M261.884 32.4 280.59 21.6 299.296 32.4 280.59 43.2Z' fill='none' stroke='%2329ADEF' stroke-width='1' opacity='0.75'/%3E%3Cpath d='M318.002 64.8 336.708 54 355.414 64.8 336.708 75.6Z' fill='none' stroke='%2329ADEF' stroke-width='1' opacity='0.5'/%3E%3C/svg%3E");
}

.gm-plugins-head-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.gm-plugins-body {
  padding: 0 max(28px, calc(50% - 480px));
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.gm-plugins-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 36px;
  flex-wrap: wrap;
}

.gm-plugins-tabs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 36px;
  padding: 3px;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
}

.gm-plugins-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: 500 12.5px/1 var(--dsw-font-family);
  cursor: pointer;
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    color 135ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-plugins-tab:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
  transition-duration: 75ms;
}

.gm-plugins-tab[aria-pressed="true"] {
  background: var(--dsw-alias-bg-layer-1);
  border-color: var(--dsw-alias-border-l4);
  color: var(--dsw-alias-label-primary);
}

.gm-plugins-search {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 220px;
  flex: 1 1 240px;
  max-width: 320px;
  height: 34px;
  padding: 0 10px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-layer-1);
  box-sizing: border-box;
  transition: border-color 135ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-plugins-search:focus-within {
  border-color: var(--dsw-alias-brand-primary);
}

.gm-plugins-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: 400 13px/20px var(--dsw-font-family);
}

.gm-plugins-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-sm, 6px);
  border: 1px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-button-elevated-fill);
  color: var(--dsw-alias-label-primary);
  font: 500 13px/1 var(--dsw-font-family);
  cursor: pointer;
  box-sizing: border-box;
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    transform 110ms cubic-bezier(0.23, 1, 0.32, 1);
}

.gm-plugins-btn:hover:not(:disabled) {
  background: var(--dsw-alias-button-ghost-active-hover);
  border-color: var(--dsw-alias-border-l4);
  transition-duration: 75ms;
}

.gm-plugins-btn:active:not(:disabled) {
  transform: scale(0.975);
}

.gm-plugins-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  border-color: transparent;
  font-weight: 600;
}

.gm-plugins-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
  border-color: transparent;
}

.gm-plugins-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
  align-items: start;
  gap: 10px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.gm-plugin-card {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
  transition:
    background-color 120ms ease,
    border-color 120ms ease;
}

.gm-plugin-card:hover {
  border-color: var(--dsw-alias-border-l4);
  background: var(--dsw-alias-bg-layer-2);
}

.gm-plugin-card-btn {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  padding: 14px 16px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
}

.gm-plugin-monogram {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.02em;
  flex-shrink: 0;
}

.gm-plugin-card-details {
  padding: 12px 16px 14px;
  border-top: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
  font-family: var(--ds-font-family-code);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
  animation: gm-settings-section-in 130ms cubic-bezier(0.23, 1, 0.32, 1);
}

/* Automation tasks page: GhostMetal Obsidian Matte ServiceHeader, toolbar, and Variant C cards (pixel-unified with Plugins) */
[data-testid="task-manager-page"] [class*="_pageContent"] {
  max-width: none !important;
  margin: 0 !important;
  padding: 0 0 36px !important;
  display: grid;
  grid-template-columns: minmax(28px, 1fr) minmax(0, 480px) minmax(0, 480px) minmax(28px, 1fr);
  align-content: start;
}

[data-testid="task-manager-page"] [class*="_pageHeading"] {
  grid-column: 1 / -1;
}

[data-testid="task-manager-page"] [class*="_pageHeading"] > h1,
[data-testid="task-manager-page"] [class*="_pageHeading"] > div {
  position: relative;
  z-index: 1;
}

[data-testid="task-manager-page"] [class*="_pageHeading"] h1 {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-size: 19px !important;
  font-weight: 500 !important;
  letter-spacing: -0.02em;
  line-height: 1.2 !important;
}

[data-testid="task-manager-page"] [class*="_pageHeading"] h1::before {
  content: "";
  display: inline-flex;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l3);
  background-color: var(--dsw-alias-bg-layer-2);
  background-repeat: no-repeat;
  background-position: center;
  background-size: 16px 16px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23F2F2F2' stroke-width='1.35' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='8' cy='8' r='5.8'/%3E%3Cpath d='M8 4.8V8l2.2 1.4'/%3E%3C/svg%3E");
  box-sizing: border-box;
}

html body:not([data-ds-dark-theme]) [data-testid="task-manager-page"] [class*="_pageHeading"] h1::before {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23111111' stroke-width='1.35' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='8' cy='8' r='5.8'/%3E%3Cpath d='M8 4.8V8l2.2 1.4'/%3E%3C/svg%3E");
}

[data-testid="task-manager-page"] [class*="_createPrimary"],
[data-testid="task-manager-page"] [class*="_createMore"] {
  height: 34px !important;
}

[data-testid="task-manager-page"] [class*="_filters"] {
  grid-column: 2 / 3;
  align-self: center;
  margin: 0 0 16px !important;
}

[data-testid="task-manager-page"] [class*="_filterTabs"] {
  display: inline-flex;
  align-items: center;
  gap: 4px !important;
  height: 36px;
  padding: 3px;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
}

[data-testid="task-manager-page"] button[class*="_filterTab"] {
  height: 28px !important;
  padding: 0 10px !important;
  border: 1px solid transparent !important;
  border-radius: var(--dsw-radius-sm, 6px) !important;
  font-size: 12.5px !important;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary) !important;
}

[data-testid="task-manager-page"] [class*="_filterTabActive"] {
  background: var(--dsw-alias-bg-layer-1) !important;
  border-color: var(--dsw-alias-border-l4) !important;
  color: var(--dsw-alias-label-primary) !important;
}

[data-testid="task-manager-page"] [class*="_searchTools"] {
  grid-column: 3 / 4;
  justify-self: end;
  align-self: center;
  width: min(320px, 100%);
  margin: 0 0 16px !important;
}

[data-testid="task-manager-page"] [class*="_searchField"] {
  height: 34px !important;
  border: 1px solid var(--dsw-alias-border-l3) !important;
  border-radius: var(--dsw-radius-sm, 6px) !important;
  background: var(--dsw-alias-bg-layer-1) !important;
  transition: border-color 135ms cubic-bezier(0.23, 1, 0.32, 1);
}

[data-testid="task-manager-page"] [class*="_searchField"]:focus-within {
  border-color: var(--dsw-alias-brand-primary) !important;
}

[data-testid="task-manager-page"] [class*="_list"] {
  grid-column: 2 / 4;
}

[data-testid="task-manager-page"][class*="_hasDetails"] [class*="_filters"],
[data-testid="task-manager-page"][class*="_hasDetails"] [class*="_searchTools"] {
  grid-column: 2 / 4;
  justify-self: stretch;
  width: 100%;
}

[data-testid="task-manager-page"][class*="_hasDetails"] [class*="_filters"] {
  margin-bottom: 10px !important;
}

@media (max-width: 900px) {
  [data-testid="task-manager-page"] [class*="_filters"],
  [data-testid="task-manager-page"] [class*="_searchTools"] {
    grid-column: 2 / 4;
    justify-self: stretch;
    width: 100%;
  }
  [data-testid="task-manager-page"] [class*="_filters"] {
    margin-bottom: 10px !important;
  }
}

[data-testid="task-manager-page"] [class*="_listRows"] {
  gap: 10px !important;
}

[data-testid="task-manager-page"] [class*="_row"] {
  padding: 14px 16px !important;
  border: 1px solid var(--dsw-alias-border-l2) !important;
  border-radius: var(--dsw-radius-md, 10px) !important;
  background: var(--dsw-alias-bg-layer-2) !important;
  transition:
    background-color 135ms cubic-bezier(0.23, 1, 0.32, 1),
    border-color 135ms cubic-bezier(0.23, 1, 0.32, 1) !important;
}

@media (hover: hover) {
  [data-testid="task-manager-page"] [class*="_row"]:hover {
    background: var(--dsw-alias-bg-layer-1) !important;
    border-color: var(--dsw-alias-border-l4) !important;
    transition-duration: 75ms !important;
  }
}

[data-testid="task-manager-page"] [class*="_selectedRow"] {
  background: var(--dsw-alias-bg-layer-1) !important;
  border-color: var(--dsw-alias-brand-primary) !important;
}

[data-testid="task-manager-page"] [class*="_empty"] {
  padding: 36px 24px !important;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-layer-2);
}

[data-testid="task-manager-page"] [class*="_emptyIllustration"] {
  display: none !important;
}

[data-testid="task-manager-page"] [class*="_empty"] h2 {
  color: var(--dsw-alias-label-secondary) !important;
  font-size: 13.5px !important;
  margin-bottom: 14px !important;
}

[data-testid="task-manager-page"] [class*="_emptyAction"] {
  height: 34px !important;
  min-height: 34px !important;
  padding: 0 14px !important;
  border-radius: var(--dsw-radius-sm, 6px) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
}

[data-testid="task-manager-page"] [class*="_detailPane"] {
  border-left: 1px solid var(--dsw-alias-border-l2) !important;
  background: var(--dsw-alias-bg-layer-2) !important;
}

@media (prefers-reduced-motion: reduce) {
  [data-chat-running] [class*="_runningIcon"]::before {
    animation: none;
    opacity: 0.9;
  }
  [data-composer-seat] [data-slot="conversation.composer.bar"] > [class*="_root"],
  [data-composer-card] + [data-composer-dock],
  [data-gm-image-menu="true"] [role="menuitemradio"],
  .gm-dock-handle,
  .gm-dock-handle svg,
  button[class*="_add"],
  button[class*="_add"] svg,
  button[class*="_primary"],
  button[class*="_workspace"],
  button[class*="_seat"],
  button[class*="_trigger"],
  [data-menu-material],
  [data-menu-material] [class*="_groups"],
  [data-menu-material] [class*="_searchRow"],
  [data-composer-card] [data-trigger-menu] [role="option"],
  [data-composer-card] [data-trigger-menu] [role="option"] [class*="_itemDescription"],
  [data-submission-echo],
  [data-pending-steering],
  [data-chat-running],
  [role="menuitem"],
  [role="menuitem"] [data-gm-item-desc-wrap="true"],
  [role="menuitem"] [class*="_itemDesc"],
  [class*="_panel"][role="dialog"],
  [data-shortcut-modal="settings"],
  [data-shortcut-modal="settings"] [class*="_options"] > div,
  [data-shortcut-modal="settings"] [class*="_options"] > section,
  [data-shortcut-modal="settings"] [class*="_navCell"],
  [data-shortcut-modal="settings"] [class*="_close"],
  [data-shortcut-modal="settings"] [role="switch"],
  [data-shortcut-modal="settings"] [role="switch"] > span,
  .gm-plugins-tab,
  .gm-plugins-btn,
  .gm-plugin-card,
  .gm-plugin-card-details,
  .gm-workbench-tab-pane,
  .gm-tab-swap,
  .gm-plugins-body,
  [data-testid="task-manager-page"] [class*="_list"],
  [role="dialog"],
  [data-phase="hero"] [class*="_headline"],
  [data-chat-motion] [data-chat-flow-kind="assistant"],
  [data-chat-motion] [data-chat-flow-kind="turn-process"],
  details::details-content {
    transition: none !important;
    animation: none !important;
  }
}
`;

    function hash2(x, y) {
      let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    }

    function noise2(x, y) {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = x - ix, fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash2(ix, iy);
      const b = hash2(ix + 1, iy);
      const c = hash2(ix, iy + 1);
      const d = hash2(ix + 1, iy + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    }

    function fbm2(x, y) {
      return noise2(x, y) * 0.65 + noise2(x * 2.07 + 13.7, y * 2.03 - 7.9) * 0.35;
    }

    function smoothstep(e0, e1, x) {
      const v = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
      return v * v * (3 - 2 * v);
    }

    function readWavesPalette() {
      const dark = typeof document !== 'undefined' && document.body?.hasAttribute('data-ds-dark-theme');
      if (dark) {
        return {
          well: '#0B0B0A',
          strip: '#0E0E0D',
          carbon: '#111111',
          graphite: '#151515',
          control: '#191919',
          steel: '#262626',
          line: '#3A3A3A',
          sigEdge: '#1D5976',
          sig: '#29ADEF',
        };
      }
      return {
        well: '#E4E1D9',
        strip: '#EBE9E2',
        carbon: '#F7F6F2',
        graphite: '#EFEDE7',
        control: '#E4E1D9',
        steel: '#DCD8CE',
        line: '#C2BEB4',
        sigEdge: '#7AC8EF',
        sig: '#29ADEF',
      };
    }

    function hexToRgba(hex, alpha) {
      const s = hex.replace('#', '');
      const r = parseInt(s.slice(0, 2), 16) || 17;
      const gr = parseInt(s.slice(2, 4), 16) || 17;
      const b = parseInt(s.slice(4, 6), 16) || 17;
      return `rgba(${r},${gr},${b},${alpha})`;
    }

    function mountPlateWavesEngine(wrap, { host, initialQuiet = false, initialVisible = true } = {}) {
      if (!wrap || typeof window === 'undefined' || typeof document === 'undefined') {
        return { setMode() {}, destroy() {} };
      }

      // Fresh canvas per mount so transferControlToOffscreen() is always safe under StrictMode remounts
      const canvas = document.createElement('canvas');
      wrap.replaceChildren(canvas);

      const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const moveTarget = host || wrap.closest('main, section') || wrap.parentElement?.parentElement || wrap.parentElement;
      const pickCanvasBox = (viewW, viewH) => {
        const maxW = Math.max(1920, Math.round(window.screen?.availWidth || 1920));
        const maxH = Math.max(1200, Math.round(window.screen?.availHeight || 1200));
        const bw = Math.min(maxW, Math.max(640, Math.ceil((viewW + 512) / 512) * 512));
        const bh = Math.min(maxH, Math.max(480, Math.ceil((viewH + 384) / 384) * 384));
        return { bw, bh };
      };
      const measureWrapBox = () => {
        const wr = wrap.getBoundingClientRect();
        return {
          viewW: Math.max(120, Math.round(wr.width || 640)),
          viewH: Math.max(120, Math.round(wr.height || 420)),
        };
      };
      let cachedRect = canvas.getBoundingClientRect();
      const refreshRect = () => { cachedRect = canvas.getBoundingClientRect(); };
      let currentQuiet = Boolean(initialQuiet);
      let activeVisible = Boolean(initialVisible);

      // Primary path: Dedicated Web Worker + OffscreenCanvas (0.00ms main-thread draw cost for 60-120+fps UI)
      const canUseWorker = typeof Worker === 'function'
        && typeof canvas.transferControlToOffscreen === 'function'
        && typeof window.location?.protocol === 'string'
        && (window.location.protocol === 'http:' || window.location.protocol === 'https:');

      if (canUseWorker) {
        let worker = null;
        let started = false;
        let curBw = 640;
        let curBh = 420;
        let curDpr = Math.min(window.devicePixelRatio || 1, 1.25);
        try {
          const { viewW, viewH } = measureWrapBox();
          const box = pickCanvasBox(viewW, viewH);
          curBw = box.bw;
          curBh = box.bh;
          canvas.style.width = `${curBw}px`;
          canvas.style.height = `${curBh}px`;
          refreshRect();
          const offscreen = canvas.transferControlToOffscreen();
          worker = new Worker('/gm-brand/waves-worker.js');
          worker.postMessage({
            type: 'init',
            canvas: offscreen,
            w: curBw,
            h: curBh,
            vw: viewW,
            vh: viewH,
            dpr: curDpr,
            pal: readWavesPalette(),
            quiet: currentQuiet,
            reduced,
            overlay: false,
          }, [offscreen]);
          if (document.hidden || !activeVisible) worker.postMessage({ type: 'visibility', value: false });
          started = true;
        } catch {
          if (worker) { try { worker.terminate(); } catch {} }
          worker = null;
        }

        if (started && worker) {
          let resizeTimer = 0;
          let ptrRaf = 0;
          let pendingPtr = null;
          let isIntersecting = true;
          let isResizing = false;

          const flushPointer = () => {
            ptrRaf = 0;
            if (pendingPtr && worker) {
              worker.postMessage(pendingPtr);
              pendingPtr = null;
            }
          };

          const onMove = (e) => {
            if (currentQuiet || !activeVisible || isResizing) return;
            const r = cachedRect;
            const px = e.clientX - r.left;
            const py = e.clientY - r.top;
            const inside = px >= 0 && px <= r.width && py >= 0 && py <= r.height;
            pendingPtr = inside ? { type: 'pointer', inside: true, x: px, y: py } : { type: 'pointer', inside: false };
            if (!ptrRaf) ptrRaf = requestAnimationFrame(flushPointer);
          };
          const onLeave = () => {
            pendingPtr = { type: 'pointer', inside: false };
            if (!ptrRaf) ptrRaf = requestAnimationFrame(flushPointer);
          };

          if (!reduced) {
            moveTarget?.addEventListener('pointermove', onMove, { passive: true });
            moveTarget?.addEventListener('pointerleave', onLeave, { passive: true });
          }

          const syncVisibility = () => {
            worker?.postMessage({ type: 'visibility', value: activeVisible && isIntersecting && !document.hidden });
          };

          const commitViewportOrResize = () => {
            isResizing = false;
            const { viewW, viewH } = measureWrapBox();
            const nextDpr = Math.min(window.devicePixelRatio || 1, 1.25);
            const needsAlloc = viewW > curBw
              || viewH > curBh
              || nextDpr !== curDpr;
            if (needsAlloc) {
              const nextBox = pickCanvasBox(viewW, viewH);
              curBw = nextBox.bw;
              curBh = nextBox.bh;
              curDpr = nextDpr;
              canvas.style.width = `${curBw}px`;
              canvas.style.height = `${curBh}px`;
              refreshRect();
              worker?.postMessage({
                type: 'resize',
                w: curBw,
                h: curBh,
                vw: viewW,
                vh: viewH,
                dpr: curDpr,
                pal: readWavesPalette(),
              });
            } else {
              refreshRect();
              worker?.postMessage({ type: 'viewport', vw: viewW, vh: viewH });
            }
          };

          const scheduleResizeSettle = (immediatePause) => {
            if (immediatePause) {
              if (!isResizing) {
                isResizing = true;
                worker?.postMessage({ type: 'resizing', value: true });
              }
            }
            if (resizeTimer) clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
              resizeTimer = 0;
              commitViewportOrResize();
            }, 60);
          };

          const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
            scheduleResizeSettle(true);
          }) : null;
          ro?.observe(wrap);

          const onHostWinResize = () => {
            if (!isResizing) {
              isResizing = true;
              worker?.postMessage({ type: 'resizing', value: true });
            }
          };
          const onGmResizing = (e) => {
            if (e?.detail?.active) {
              scheduleResizeSettle(true);
            } else if (!resizeTimer) {
              commitViewportOrResize();
            }
          };
          window.addEventListener('resize', onHostWinResize, { passive: true });
          window.addEventListener('gm-window-resizing', onGmResizing);

          const themeObs = typeof MutationObserver === 'function' && document.body
            ? new MutationObserver(() => { worker?.postMessage({ type: 'palette', pal: readWavesPalette() }); })
            : null;
          if (themeObs && document.body) themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });

          const io = typeof IntersectionObserver === 'function'
            ? new IntersectionObserver((entries) => {
              const latest = entries[entries.length - 1];
              isIntersecting = latest ? latest.isIntersecting : true;
              syncVisibility();
            })
            : null;
          io?.observe(wrap);

          const onVis = () => { syncVisibility(); };
          const onOverlay = (e) => { worker?.postMessage({ type: 'overlay', value: Boolean(e?.detail?.open) }); };
          document.addEventListener('visibilitychange', onVis);
          window.addEventListener('gm-overlay-state', onOverlay);

          return {
            setMode(isQuiet, nextVisible = true) {
              const prevVisible = activeVisible;
              activeVisible = Boolean(nextVisible);
              if (Boolean(isQuiet) !== currentQuiet) {
                currentQuiet = Boolean(isQuiet);
                worker?.postMessage({ type: 'quiet', value: currentQuiet });
              }
              if (activeVisible !== prevVisible) {
                syncVisibility();
              }
            },
            destroy() {
              if (resizeTimer) clearTimeout(resizeTimer);
              if (ptrRaf) cancelAnimationFrame(ptrRaf);
              io?.disconnect();
              ro?.disconnect();
              themeObs?.disconnect();
              document.removeEventListener('visibilitychange', onVis);
              window.removeEventListener('gm-overlay-state', onOverlay);
              window.removeEventListener('resize', onHostWinResize);
              window.removeEventListener('gm-window-resizing', onGmResizing);
              moveTarget?.removeEventListener('pointermove', onMove);
              moveTarget?.removeEventListener('pointerleave', onLeave);
              try { worker?.terminate(); } catch {}
              worker = null;
              canvas.remove();
            },
          };
        }
      }

      // Main-thread fallback (used only when OffscreenCanvas/Worker is unavailable)
      const g = canvas.getContext('2d', { alpha: false });
      if (!g) return { setMode() {}, destroy() { canvas.remove(); } };

      let pal = readWavesPalette();
      let w = 0, ht = 0, vw = 640, vh = 420, dpr = 1;
      let visible = true, raf = 0, last = 0, lastDraw = 0, t = 2.4 + Math.random() * 48;
      let resizing = false, resizeTimer = 0;
      let quietAmt = currentQuiet ? 1 : 0;
      const pointer = { x: -9999, y: -9999, sx: -9999, sy: -9999, inside: false };

      const gridCanvas = document.createElement('canvas');
      const gridCtx = gridCanvas.getContext('2d', { alpha: false });
      const vignetteCanvas = document.createElement('canvas');
      const vignetteCtx = vignetteCanvas.getContext('2d');
      const K = 0.8660254;
      const step = 21.6;
      const stepK = step * K;
      const stepHalf = step * 0.5;
      const dx2 = stepK;
      const dy2 = stepHalf;

      const rebuildCaches = () => {
        if (gridCtx) {
          gridCanvas.width = canvas.width;
          gridCanvas.height = canvas.height;
          gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          gridCtx.fillStyle = pal.carbon;
          gridCtx.fillRect(0, 0, w, ht);
          const cx = w * 0.5, cy = ht * 0.52;
          const span = Math.ceil(Math.max(w / stepK, ht / step) * 0.64) + 6;
          gridCtx.lineWidth = 1;
          gridCtx.strokeStyle = pal.graphite;
          gridCtx.beginPath();
          const jA = -span - 0.5, jB = span + 0.5;
          for (let n = -span; n <= span; n++) {
            const p0 = n - 0.5;
            gridCtx.moveTo(cx + (p0 - jA) * stepK, cy + (p0 + jA) * stepHalf);
            gridCtx.lineTo(cx + (p0 - jB) * stepK, cy + (p0 + jB) * stepHalf);
            gridCtx.moveTo(cx + (jA - p0) * stepK, cy + (jA + p0) * stepHalf);
            gridCtx.lineTo(cx + (jB - p0) * stepK, cy + (jB + p0) * stepHalf);
          }
          gridCtx.stroke();
        }
        if (vignetteCtx) {
          vignetteCanvas.width = canvas.width;
          vignetteCanvas.height = canvas.height;
          vignetteCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          vignetteCtx.clearRect(0, 0, w, ht);
          const rx = Math.max(1, w * 0.54), ry = Math.max(1, ht * 0.48), scaleY = ry / rx;
          vignetteCtx.save();
          vignetteCtx.translate(w * 0.5, ht * 0.46);
          vignetteCtx.scale(1, scaleY);
          const grad = vignetteCtx.createRadialGradient(0, 0, rx * 0.24, 0, 0, rx);
          grad.addColorStop(0, hexToRgba(pal.carbon, 0));
          grad.addColorStop(0.55, hexToRgba(pal.carbon, 0.35));
          grad.addColorStop(1, hexToRgba(pal.carbon, 1));
          vignetteCtx.fillStyle = grad;
          const big = Math.max(w, ht / Math.max(0.1, scaleY)) * 2;
          vignetteCtx.fillRect(-big, -big, big * 2, big * 2);
          vignetteCtx.restore();
        }
      };

      const resize = () => {
        const { viewW, viewH } = measureWrapBox();
        const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
        vw = viewW;
        vh = viewH;
        const needsAlloc = w === 0
          || viewW > w - 32
          || viewH > ht - 32
          || (w - viewW) > 480
          || (ht - viewH) > 480
          || nextDpr !== dpr;
        if (!needsAlloc) {
          refreshRect();
          return;
        }
        const box = pickCanvasBox(viewW, viewH);
        w = box.bw;
        ht = box.bh;
        dpr = nextDpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${ht}px`;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(ht * dpr);
        refreshRect();
        pal = readWavesPalette();
        rebuildCaches();
      };

      const render = () => {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (gridCanvas.width === canvas.width && gridCanvas.height === canvas.height) {
          g.drawImage(gridCanvas, 0, 0, w, ht);
        } else {
          g.fillStyle = pal.carbon;
          g.fillRect(0, 0, w, ht);
        }

        const maxLift = 13.5 * (1 - quietAmt * 0.55);
        const cx = w * 0.5, cy = ht * 0.52;
        const halfW = w * 0.5, halfH = ht * 0.5;
        const visW = Math.max(120, Math.min(w, vw || w));
        const visH = Math.max(120, Math.min(ht, vh || ht));
        const invW = 1 / (visW * 0.62), invH = 1 / (visH * 0.56);
        const span = Math.ceil(Math.max(visW / stepK, visH / step) * 0.64) + 6;
        const padX = Math.max(0, (w - visW) * 0.5), padY = Math.max(0, (ht - visH) * 0.5);
        const minX = padX - step * 2, maxX = w - padX + step * 2, minY = padY - step * 2, maxY = ht - padY + step * 2;
        const t49 = t * 0.49, t37 = t * 0.37, t112 = t * 1.12, t73 = t * 0.73 - 2.1, t57 = t * 0.57 - 1.3;
        const t14 = t * 0.14, t11 = t * 0.11, t10 = t * 0.10, t12 = t * 0.12, t08 = t * 0.08, t09 = t * 0.09;
        const usePointer = pointer.inside && quietAmt < 0.85;
        const oneMinusQuiet = 1 - quietAmt;
        const sigThreshold = 0.88 + quietAmt * 0.08;
        const sigEdgeThreshold = 0.80 + quietAmt * 0.1;

        g.lineWidth = 1;
        let curFill = '';
        let curStroke = '';

        for (let sum = -span * 2; sum <= span * 2; sum++) {
          const iMin = Math.max(-span, sum - span);
          const iMax = Math.min(span, sum + span);
          for (let i = iMin; i <= iMax; i++) {
            const j = sum - i;
            const bx = cx + (i - j) * stepK;
            const by = cy + (i + j) * stepHalf;
            if (bx < minX || bx > maxX || by < minY || by > maxY) continue;

            const ex = (bx - cx) * invW;
            const ey = (by - cy) * invH;
            const ellip = Math.sqrt(ex * ex * 0.75 + ey * ey * 0.85);
            const box = Math.max(Math.abs(ex), Math.abs(ey));
            const rEdge = ellip * 0.55 + box * 0.45;
            if (rEdge >= 1.0) continue;
            const edge = 1 - smoothstep(0.55, 1.0, rEdge);
            if (edge <= 0.04) continue;

            const dx = bx - halfW;
            const dy = by - halfH;
            const nWarp = fbm2(dx * 0.0029 + t14, dy * 0.0029 - t11) - 0.5;
            const nWarp2 = fbm2(dx * 0.0022 - t10 + 23.1, dy * 0.0024 + t12 - 14.7) - 0.5;
            const nAmp = fbm2(dx * 0.0023 - t08 + 7.4, dy * 0.0021 + t09 + 19.2);

            const q1 = dx * 0.0081 - dy * 0.0063;
            const p1 = dx * 0.0092 + dy * 0.0131;
            const bend1 = nWarp * 4.4 + 1.15 * Math.sin(q1 * 0.78 - t49);
            const wave1 = Math.pow(0.5 + 0.5 * Math.sin(p1 + bend1 - t112), 1.8);

            const p2 = -dx * 0.0071 + dy * 0.0109;
            const bend2 = nWarp2 * 3.8 + 0.95 * Math.cos(q1 * 0.61 + t37);
            const wave2 = Math.pow(0.5 + 0.5 * Math.sin(p2 + bend2 - t73), 1.7);

            const p3 = dx * 0.0124 - dy * 0.0053;
            const wave3 = Math.pow(0.5 + 0.5 * Math.sin(p3 + nWarp * 2.6 + t57), 2.0);

            const swell = (wave1 * 0.52 + wave2 * 0.31 + wave3 * 0.17) * (0.64 + 0.54 * nAmp);
            let raw = smoothstep(0.24, 0.86, swell);
            if (usePointer) {
              const pdx = bx - pointer.sx, pdy = by - pointer.sy;
              const d2 = pdx * pdx + pdy * pdy;
              if (d2 < 65000) {
                const wake = Math.exp(-d2 / 10368) * oneMinusQuiet;
                raw = Math.max(raw, Math.min(0.88, raw + wake * 0.34)) + wake * 0.06;
              }
            }
            const grit = (hash2(i, j) - 0.5) * 0.095;
            const v = Math.max(0, Math.min(1, raw + grit)) * edge;
            if (v <= 0.2) continue;
            const lift = ((v - 0.2) / 0.8) * maxLift;
            if (lift < 0.5) continue;

            const ty = by - lift;
            const pick = hash2(i + 19, j - 37);
            const isSig = v >= sigThreshold && pick > 0.78;
            const isSigEdge = !isSig && v >= sigEdgeThreshold && pick > 0.68;
            const sideStroke = isSig || isSigEdge ? pal.sigEdge : pal.steel;

            if (curFill !== pal.well) { g.fillStyle = pal.well; curFill = pal.well; }
            if (curStroke !== sideStroke) { g.strokeStyle = sideStroke; curStroke = sideStroke; }
            g.beginPath();
            g.moveTo(bx - dx2, ty);
            g.lineTo(bx, ty + dy2);
            g.lineTo(bx, by + dy2);
            g.lineTo(bx - dx2, by);
            g.closePath();
            g.fill();
            g.stroke();

            if (curFill !== pal.strip) { g.fillStyle = pal.strip; curFill = pal.strip; }
            g.beginPath();
            g.moveTo(bx, ty + dy2);
            g.lineTo(bx + dx2, ty);
            g.lineTo(bx + dx2, by);
            g.lineTo(bx, by + dy2);
            g.closePath();
            g.fill();
            g.stroke();

            const topFill = v > 0.54 ? pal.graphite : pal.carbon;
            const topStroke = isSig ? pal.sig : isSigEdge ? pal.sigEdge : v > 0.5 ? pal.line : pal.steel;
            if (curFill !== topFill) { g.fillStyle = topFill; curFill = topFill; }
            if (curStroke !== topStroke) { g.strokeStyle = topStroke; curStroke = topStroke; }
            g.beginPath();
            g.moveTo(bx, ty - dy2);
            g.lineTo(bx + dx2, ty);
            g.lineTo(bx, ty + dy2);
            g.lineTo(bx - dx2, ty);
            g.closePath();
            g.fill();
            g.stroke();
          }
        }

        if (vignetteCanvas.width === canvas.width && vignetteCanvas.height === canvas.height) {
          g.drawImage(vignetteCanvas, 0, 0, w, ht);
        }
      };

      resize();
      render();

      const stop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } };
      const canRun = () => Boolean(!reduced && visible && activeVisible && !document.hidden && !resizing && (!currentQuiet || quietAmt < 0.995));
      const loop = (now) => {
        raf = 0;
        if (!canRun()) return;
        const minFrameMs = 33;
        if (now - lastDraw < minFrameMs) {
          raf = requestAnimationFrame(loop);
          return;
        }
        const dt = Math.min(0.05, Math.max(0, (now - (last || now)) * 0.001));
        last = now;
        lastDraw = now;
        const targetQuiet = currentQuiet ? 1 : 0;
        quietAmt += (targetQuiet - quietAmt) * Math.min(1, dt * 4.2);
        if (currentQuiet && quietAmt >= 0.995) {
          quietAmt = 1;
          render();
          stop();
          return;
        }
        if (!currentQuiet && quietAmt <= 0.005) quietAmt = 0;
        t += dt * 0.58 * (1 - quietAmt * 0.85);
        pointer.sx += (pointer.x - pointer.sx) * Math.min(1, dt * 12);
        pointer.sy += (pointer.y - pointer.sy) * Math.min(1, dt * 12);
        render();
        if (canRun()) raf = requestAnimationFrame(loop);
      };
      const schedule = () => {
        if (canRun() && !raf) {
          last = 0;
          lastDraw = 0;
          raf = requestAnimationFrame(loop);
        }
      };

      const scheduleFallbackResize = () => {
        resizing = true;
        stop();
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resizeTimer = 0;
          resizing = false;
          resize();
          render();
          schedule();
        }, 160);
      };

      const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleFallbackResize) : null;
      ro?.observe(wrap);
      const onFallbackWinResize = () => {
        resizing = true;
        stop();
      };
      const onFallbackGmResizing = (e) => {
        if (e?.detail?.active) {
          scheduleFallbackResize();
        } else if (!resizeTimer) {
          resizing = false;
          resize();
          render();
          schedule();
        }
      };
      window.addEventListener('resize', onFallbackWinResize, { passive: true });
      window.addEventListener('gm-window-resizing', onFallbackGmResizing);
      const themeObs = typeof MutationObserver === 'function' && document.body
        ? new MutationObserver(() => { pal = readWavesPalette(); rebuildCaches(); render(); })
        : null;
      if (themeObs && document.body) themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });

      const onMove = (e) => {
        if (currentQuiet || !activeVisible || resizing) { pointer.inside = false; return; }
        const r = cachedRect;
        pointer.x = e.clientX - r.left;
        pointer.y = e.clientY - r.top;
        if (!pointer.inside) { pointer.sx = pointer.x; pointer.sy = pointer.y; }
        pointer.inside = pointer.x >= 0 && pointer.x <= r.width && pointer.y >= 0 && pointer.y <= r.height;
      };
      const onLeave = () => { pointer.inside = false; };
      if (!reduced) {
        moveTarget?.addEventListener('pointermove', onMove, { passive: true });
        moveTarget?.addEventListener('pointerleave', onLeave, { passive: true });
      }

      const io = typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
          const latest = entries[entries.length - 1];
          visible = latest ? latest.isIntersecting : true;
          if (visible) schedule(); else stop();
        })
        : null;
      io?.observe(wrap);
      if (!io) schedule();

      const onVis = () => { if (document.hidden) stop(); else schedule(); };
      document.addEventListener('visibilitychange', onVis);

      return {
        setMode(isQuiet, nextVisible = true) {
          activeVisible = Boolean(nextVisible);
          currentQuiet = Boolean(isQuiet);
          if (currentQuiet) pointer.inside = false;
          if (!activeVisible) {
            stop();
            return;
          }
          if (reduced) {
            quietAmt = currentQuiet ? 1 : 0;
            stop();
            render();
            return;
          }
          schedule();
        },
        destroy() {
          stop();
          if (resizeTimer) clearTimeout(resizeTimer);
          io?.disconnect();
          ro?.disconnect();
          themeObs?.disconnect();
          document.removeEventListener('visibilitychange', onVis);
          window.removeEventListener('resize', onFallbackWinResize);
          window.removeEventListener('gm-window-resizing', onFallbackGmResizing);
          moveTarget?.removeEventListener('pointermove', onMove);
          moveTarget?.removeEventListener('pointerleave', onLeave);
          canvas.remove();
        },
      };
    }

    function HeroPlateWaves({ hero, children }) {
      const wrapRef = React.useRef(null);
      const engineRef = React.useRef(null);
      const usingSingletonRef = React.useRef(false);

      React.useEffect(() => {
        if (usingSingletonRef.current && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('gm-waves-mode', { detail: { mode: hero ? 'hero' : 'active' } }));
          return;
        }
        engineRef.current?.setMode(!hero, true);
      }, [hero]);

      React.useEffect(() => {
        const wrap = wrapRef.current;
        if (!wrap || typeof window === 'undefined' || typeof document === 'undefined') return;
        // Skip spawning canvas/worker inside embedded subagent sidebar panes
        if (wrap.closest?.('[class*="_embeddedBody"]')) return;

        // If the persistent centerCol singleton host is active, delegate mode instead of recreating canvas/worker on chat switch
        if (document.querySelector('[data-gm-plate-waves-singleton="true"]') || wrap.closest?.('[class*="_centerCol"]')) {
          usingSingletonRef.current = true;
          if (typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('gm-waves-mode', { detail: { mode: hero ? 'hero' : 'active' } }));
          }
          return () => {
            usingSingletonRef.current = false;
          };
        }

        const engine = mountPlateWavesEngine(wrap, { initialQuiet: !hero, initialVisible: true });
        engineRef.current = engine;
        return () => {
          engineRef.current = null;
          engine.destroy();
        };
      }, []);

      return h('div', { className: 'gm-hero-waves-layer' },
        h('div', { className: hero ? 'gm-hero-waves-wrap' : 'gm-hero-waves-wrap is-quiet', 'data-gm-plate-waves': 'true', 'aria-hidden': true, ref: wrapRef }),
        children);
    }

    function sanitizeBrandCopy(text) {
      if (typeof text !== 'string') return text;
      return text
        .replace(/DeepSeek\s+Harness\s+0\.2/gi, 'GhostMetal Harness')
        .replace(/DeepSeek\s+Harness/gi, 'GhostMetal')
        .replace(/DeepSeek/gi, 'GhostMetal')
        .replace(/(?<![$_./-])\bDSH\b(?![_./-])/g, 'GhostMetal');
    }

    function sanitizeDictionary(ns, lang, dict) {
      if (!dict || typeof dict !== 'object') return dict;
      const out = {};
      for (const [k, v] of Object.entries(dict)) {
        out[k] = typeof v === 'string' ? sanitizeBrandCopy(v) : v;
      }
      if (ns === 'common' && 'brand.localBuild' in out) {
        out['brand.localBuild'] = 'GhostMetal';
      }
      if (ns === 'conversation') {
        if ('hero.headline' in out) {
          out['hero.headline'] = lang === 'ru'
            ? 'Приватный ИИ на нашем железе.'
            : 'Private AI on our own hardware.';
        }
      }
      if ('chat.deepDiving' in out) {
        out['chat.deepDiving'] = lang === 'ru' ? 'Думаю' : 'Thinking';
      }
      if ('chat.deepDivingFor' in out) {
        out['chat.deepDivingFor'] = lang === 'ru' ? 'Думаю {duration}...' : 'Thinking for {duration}...';
      }
      if (ns === 'settings.models') {
        if (lang === 'ru') {
          if ('welcomeTitle' in out) out.welcomeTitle = 'Добро пожаловать в GhostMetal';
          if ('welcomeBody' in out) out.welcomeBody = 'GhostMetal - приватный AI-воркспейс на собственном железе. Ваши чаты, файлы и локальная память хранятся на этом устройстве, телеметрия отключена.\n\nВойдите через браузер или по GM API-ключу, чтобы начать работу.';
          if ('deepSeekAccount' in out) out.deepSeekAccount = 'Аккаунт GhostMetal';
          if ('onboardingDescription' in out) out.onboardingDescription = 'Подключите аккаунт GhostMetal, чтобы начать работу.';
        } else {
          if ('welcomeTitle' in out) out.welcomeTitle = 'Welcome to GhostMetal';
          if ('welcomeBody' in out) out.welcomeBody = 'GhostMetal is a private AI workstation running on owned hardware. Chats, attachments, and workspace memory stay on this device with telemetry disabled.\n\nSign in via browser or with a GM API key to get started.';
          if ('deepSeekAccount' in out) out.deepSeekAccount = 'GhostMetal Account';
          if ('onboardingDescription' in out) out.onboardingDescription = 'Connect your GhostMetal account to get started.';
        }
      }
      return out;
    }

    // Enforce strictly two languages: English (default) and Russian, and scrub all DeepSeek strings.
    function installLocaleHygiene(ctx) {
      if (typeof ctx.inject !== 'function') return;
      ctx.inject(['locale'], (child) => {
        const locale = child.locale;
        if (!locale) return;

        // 1. Prune catalog strictly to English (default) and Russian
        const allowed = new Map([
          ['en', Object.freeze({ id: 'en', label: 'English' })],
          ['ru', Object.freeze({ id: 'ru', label: 'Русский', fallback: 'en' })],
        ]);

        const origAdd = typeof locale.addLanguage === 'function' ? locale.addLanguage.bind(locale) : null;
        if (origAdd) {
          locale.addLanguage = (input) => {
            const id = String(input?.id || '').toLowerCase();
            if (id !== 'en' && id !== 'ru') return () => {};
            if (locale.catalog?.has?.(id)) return () => {};
            return origAdd(input);
          };
        }

        // Default to English unless the user explicitly chose Russian (ignore OS locale auto-switch)
        const origResolveActive = typeof locale.resolveActive === 'function' ? locale.resolveActive.bind(locale) : null;
        if (origResolveActive) {
          locale.resolveActive = () => {
            const pref = typeof locale.preference === 'string' ? locale.preference.toLowerCase() : '';
            return pref === 'ru' ? 'ru' : 'en';
          };
        }

        const pruneCatalog = () => {
          if (typeof locale.catalog?.clear === 'function' && typeof locale.catalog?.set === 'function') {
            locale.catalog.clear();
            for (const [k, v] of allowed) locale.catalog.set(k, v);
          }
          if ('provisional' in locale) locale.provisional = 'en';
          const pref = typeof locale.preference === 'string' ? locale.preference.toLowerCase() : '';
          const target = pref === 'ru' ? 'ru' : 'en';
          if (typeof locale.publishCatalog === 'function') {
            locale.publishCatalog();
          }
          const current = String(locale.getSnapshot?.().active || '').toLowerCase();
          if (current !== target) {
            if (typeof locale.publish === 'function') {
              locale.publish(target, true, Object.freeze([...allowed.values()]));
            } else if (typeof locale.setLocale === 'function') {
              locale.setLocale(target);
            }
          }
        };

        // 2. Scrub DeepSeek branding from all existing and future dictionaries
        const scrubAll = () => {
          if (typeof locale.dicts?.entries === 'function') {
            for (const [ns, byLang] of locale.dicts.entries()) {
              if (typeof byLang?.entries !== 'function' || typeof byLang?.set !== 'function') continue;
              for (const [lang, dict] of byLang.entries()) {
                byLang.set(lang, sanitizeDictionary(ns, lang, dict));
              }
            }
          }
        };

        const origRegister = typeof locale.register === 'function' ? locale.register.bind(locale) : null;
        if (origRegister) {
          locale.register = (ns, localeOrDicts, dict) => {
            if (typeof localeOrDicts === 'string') {
              return origRegister(ns, localeOrDicts, sanitizeDictionary(ns, localeOrDicts.toLowerCase(), dict));
            }
            if (localeOrDicts && typeof localeOrDicts === 'object') {
              const cleaned = {};
              for (const [lang, d] of Object.entries(localeOrDicts)) {
                cleaned[lang] = sanitizeDictionary(ns, lang.toLowerCase(), d);
              }
              return origRegister(ns, cleaned);
            }
            return origRegister(ns, localeOrDicts, dict);
          };
        }

        scrubAll();
        pruneCatalog();

        // Keep language list locked even if another plugin runs later on boot
        const timer = typeof setTimeout === 'function' ? setTimeout(() => { scrubAll(); pruneCatalog(); }, 150) : null;
        const restore = () => {
          if (timer) clearTimeout(timer);
          if (origRegister) locale.register = origRegister;
          if (origAdd) locale.addLanguage = origAdd;
          if (origResolveActive) locale.resolveActive = origResolveActive;
        };
        if (typeof child.effect === 'function') child.effect(() => restore, 'ghostmetal-brand: locale hygiene');
      });
    }

    // Replace legacy `>_` terminal icons & DeepSeek pinwheel icons with GhostMetal Obsidian Matte icons,
    // fix Add popup close-button dismissal, manage smooth phase glides, and enforce GhostMetal window title.
    function installDomHygiene(ctx) {
      if (typeof document === 'undefined' || !document.documentElement) return;
      const SHELL_WINDOW_SVG =
        '<rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
        '<line x1="3" y1="9" x2="21" y2="9" stroke="currentColor" stroke-width="1.5"/>' +
        '<line x1="7" y1="13.5" x2="12" y2="13.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
        '<line x1="7" y1="16.5" x2="15" y2="16.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>';
      const PLUGINS_MONOLITH_SVG =
        '<rect x="2.2" y="2.2" width="5.4" height="11.6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
        '<line x1="4.9" y1="5.2" x2="4.9" y2="10.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"/>' +
        '<rect x="9.6" y="2.2" width="4.2" height="4.8" rx="1.1" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
        '<rect x="9.6" y="9.0" width="4.2" height="4.8" rx="1.1" fill="none" stroke="currentColor" stroke-width="1.3"/>';
      const mount = () => {
        const replaceLegacyPromptIcons = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          // 1. Blue 36x36 PluginArtworkTerminal ("New terminal" card, Plugin Manager)
          const bigSvgs = root.querySelectorAll('svg[viewBox="0 0 36 36"]:not([data-gm-terminal-icon])');
          for (const svg of bigSvgs) {
            const blueStroke = svg.querySelector('path[stroke="#679EFE"], path[stroke="#679efe"]');
            if (!blueStroke) continue;
            svg.setAttribute('data-gm-terminal-icon', 'true');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.innerHTML = SHELL_WINDOW_SVG;
          }
          // 2. 16x16 tab title `>_` TerminalIcon & stray DeepSeek pinwheel icons (inline paths or SVG sprite symbols)
          const pinwheelSymbols = root.querySelectorAll('symbol[id*="plugin-pinwheel"]:not([data-gm-plugins-icon])');
          for (const sym of pinwheelSymbols) {
            sym.setAttribute('data-gm-plugins-icon', 'true');
            sym.setAttribute('viewBox', '0 0 16 16');
            sym.innerHTML = PLUGINS_MONOLITH_SVG;
          }
          const pinwheelSvgs = root.querySelectorAll('svg[data-icon*="plugin-pinwheel"]:not([data-gm-plugins-icon])');
          for (const svg of pinwheelSvgs) {
            svg.setAttribute('data-gm-plugins-icon', 'true');
            svg.setAttribute('viewBox', '0 0 16 16');
            svg.innerHTML = PLUGINS_MONOLITH_SVG;
          }
          const smallSvgs = root.querySelectorAll('svg[viewBox="0 0 16 16"]:not([data-gm-terminal-icon]):not([data-gm-plugins-icon])');
          for (const svg of smallSvgs) {
            if (svg.querySelector('path[d="M3 4L7 8L3 12"]')) {
              svg.setAttribute('data-gm-terminal-icon', 'true');
              svg.setAttribute('viewBox', '0 0 24 24');
              svg.innerHTML = SHELL_WINDOW_SVG;
              continue;
            }
            if (svg.querySelector('path[d^="M7.84457 5.06199"]')) {
              svg.setAttribute('data-gm-plugins-icon', 'true');
              svg.setAttribute('viewBox', '0 0 16 16');
              svg.innerHTML = PLUGINS_MONOLITH_SVG;
            }
          }
        };

        const HERO_EN = 'Private AI on our own hardware.';
        const HERO_LEGACY_EN = 'Private AI. On hardware we own.';
        const HERO_RU = 'Приватный ИИ на нашем железе.';
        const syncHeroHeadline = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const isRu = /^ru\b/i.test(document.documentElement?.lang || '');
          const desired = isRu ? HERO_RU : HERO_EN;
          const spans = root.querySelectorAll('[class*="_titleGroup"] > span:first-child');
          for (const el of spans) {
            const cur = (el.textContent || '').trim();
            if ((cur === HERO_EN || cur === HERO_LEGACY_EN || cur === HERO_RU || cur === 'Into the Unknown' || cur === 'В неизвестность') && cur !== desired) {
              el.textContent = desired;
            }
          }
        };

        // Collapsible Obsidian Matte tray controller for [data-composer-card] + [data-composer-dock]
        const DOCK_KEY = 'gm.dock.collapsed';
        const CHEVRON_UP_SVG = '<svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5"/></svg>';
        const readDockCollapsed = () => {
          try { return typeof localStorage !== 'undefined' && localStorage.getItem(DOCK_KEY) === 'true'; } catch { return false; }
        };
        const setAttrIfChanged = (el, name, val) => {
          if (!el || typeof el.getAttribute !== 'function' || typeof el.setAttribute !== 'function') return;
          if (el.getAttribute(name) !== val) el.setAttribute(name, val);
        };
        const syncDockCollapsedRoot = (val) => {
          setAttrIfChanged(document.documentElement, 'data-gm-dock-collapsed', val ? 'true' : 'false');
        };
        let dockToggleTimer = 0;
        const writeDockCollapsed = (val) => {
          setAttrIfChanged(document.documentElement, 'data-gm-dock-toggling', 'true');
          if (dockToggleTimer) clearTimeout(dockToggleTimer);
          dockToggleTimer = setTimeout(() => {
            dockToggleTimer = 0;
            if (typeof document.documentElement?.removeAttribute === 'function') {
              document.documentElement.removeAttribute('data-gm-dock-toggling');
            }
          }, 200);
          try { if (typeof localStorage !== 'undefined') localStorage.setItem(DOCK_KEY, val ? 'true' : 'false'); } catch {}
          syncDockCollapsedRoot(val);
        };
        const syncDockTray = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const collapsed = readDockCollapsed();
          syncDockCollapsedRoot(collapsed);
          const docks = root.querySelectorAll('[data-composer-card] + [data-composer-dock]');
          const isRu = /^ru\b/i.test(document.documentElement?.lang || '');
          for (const dock of docks) {
            const rootPhase = dock.closest?.('[data-phase]')?.getAttribute('data-phase') || '';
            const contentPhase = dock.closest?.('[data-content-phase]')?.getAttribute('data-content-phase') || '';
            const phase = rootPhase || contentPhase;
            const isHero = phase === 'hero';
            const hasContent = Boolean((dock.textContent || '').trim() || dock.querySelector('button, select'));
            const emptyVal = hasContent ? 'false' : 'true';
            const collapsedVal = !isHero && collapsed ? 'true' : 'false';
            setAttrIfChanged(dock, 'data-gm-dock-empty', emptyVal);
            setAttrIfChanged(dock, 'data-gm-dock-collapsed', collapsedVal);
            let handle = dock.nextElementSibling;
            if (!handle || !handle.matches?.('[data-gm-dock-toggle]')) {
              handle = document.createElement('button');
              handle.type = 'button';
              handle.className = 'gm-dock-handle';
              handle.setAttribute('data-gm-dock-toggle', 'true');
              handle.innerHTML = CHEVRON_UP_SVG;
              handle.addEventListener('click', () => {
                const next = !readDockCollapsed();
                writeDockCollapsed(next);
                syncDockTray(document);
              });
              dock.parentNode?.insertBefore(handle, dock.nextSibling);
            }
            const expanded = !collapsed;
            const label = isRu
              ? (expanded ? 'Скрыть панель статуса' : 'Показать панель статуса')
              : (expanded ? 'Hide status tray' : 'Show status tray');
            // In hero (or standalone without phase and empty), hide handle; in active/settling reserve height to prevent jumps
            const hideHandle = isHero || (!phase && !hasContent);
            if (handle.hidden !== hideHandle) handle.hidden = hideHandle;
            setAttrIfChanged(handle, 'data-gm-dock-empty', !isHero && !hasContent ? 'true' : 'false');
            setAttrIfChanged(handle, 'aria-expanded', expanded ? 'true' : 'false');
            setAttrIfChanged(handle, 'aria-label', label);
            setAttrIfChanged(handle, 'title', label);
          }
        };

        // Overlay / glide GPU yield coordinator for background PlateWaves worker
        let lastOverlayOpen = false;
        let gliding = false;
        let glidePauseTimer = 0;

        const syncOverlayState = () => {
          if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
          // Keep PlateWaves running while chat popovers/menus/dialogs are open; yield only during active composer FLIP glide.
          const open = Boolean(gliding);
          if (open !== lastOverlayOpen) {
            lastOverlayOpen = open;
            window.dispatchEvent(new CustomEvent('gm-overlay-state', { detail: { open } }));
          }
        };

        const syncCollapsedLogoToggle = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const toggles = root.querySelectorAll('[class*="_sidebarCol"] [class*="_root"] [class*="_logoRow"] button[data-sidebar-toggle]');
          for (const btn of toggles) {
            const isCollapsed = Boolean(btn.closest?.('[class*="_root"][class*="_collapsed"]'));
            if (isCollapsed) {
              setAttrIfChanged(btn, 'tabindex', '-1');
            } else if (btn.getAttribute?.('tabindex') === '-1') {
              btn.removeAttribute?.('tabindex');
            }
          }
        };

        const syncUngroupedNewSessionBtn = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const rows = root.matches?.('[data-row-key="workspace:"]')
            ? [root]
            : root.querySelectorAll('[class*="_sidebarCol"] [data-row-key="workspace:"]');
          for (const row of rows) {
            if (!row.closest?.('[class*="_sidebarCol"]')) continue;
            let actions = row.querySelector?.('[class*="_rowActions"]');
            if (!actions) {
              actions = document.createElement('span');
              actions.className = 'gm-ungrouped-actions';
              row.appendChild(actions);
            }
            if (actions.querySelector?.('[data-gm-ungrouped-new-session="true"]')) continue;
            const siblingBtn = document.querySelector?.('[class*="_sidebarCol"] [data-row-key^="workspace:"]:not([data-row-key="workspace:"]) [class*="_rowActions"] button[class*="_iconButton"]');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-gm-ungrouped-new-session', 'true');
            btn.className = siblingBtn?.className
              ? `${siblingBtn.className} gm-ungrouped-new-btn`
              : 'gm-ungrouped-new-btn';
            const isRu = /^ru\b/i.test(document.documentElement?.lang || '');
            const label = isRu ? 'Новая сессия' : 'New session';
            btn.setAttribute('aria-label', label);
            btn.title = label;
            btn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 2.5H4.25A1.75 1.75 0 0 0 2.5 4.25v7.5A1.75 1.75 0 0 0 4.25 13.5h7.5a1.75 1.75 0 0 0 1.75-1.75V7.5"/><path d="M12.25 2.5v3.5M10.5 4.25H14"/></svg>';
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              e.preventDefault();
              document.querySelector('[class*="_sidebarCol"] button[class*="_newSession"]')?.click();
            });
            actions.appendChild(btn);
          }
        };

        // Fix Add button (rotated X) closing [data-trigger-menu]: upstream clears launcher on caret track(),
        // so a second click re-opened instead of dismissing. Intercept in capture phase and trigger MenuView's outside pointerdown dismiss.
        const onAddCloseClick = (e) => {
          const addBtn = e.target?.closest?.('[data-composer-card] button[class*="_add"]');
          if (!addBtn) return;
          const card = addBtn.closest?.('[data-composer-card]');
          if (!card?.querySelector?.('[data-trigger-menu]')) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          e.stopPropagation();
          const Ev = typeof PointerEvent === 'function' ? PointerEvent : (typeof MouseEvent === 'function' ? MouseEvent : null);
          if (Ev && document.body?.dispatchEvent) {
            document.body.dispatchEvent(new Ev('pointerdown', { bubbles: true, cancelable: true }));
          }
        };
        if (typeof document.addEventListener === 'function') {
          document.addEventListener('click', onAddCloseClick, true);
        }

        // Mark Add/Commands trigger menu metadata synchronously on open (eliminates all slow :has([class*=...]) CSS rules)
        const syncAddMenuSections = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const cards = root.querySelectorAll('[data-composer-card]');
          for (const card of cards) {
            const open = Boolean(card.querySelector?.('[data-trigger-menu]'));
            if (open) setAttrIfChanged(card, 'data-gm-menu-open', 'true');
            else if (card.hasAttribute?.('data-gm-menu-open')) card.removeAttribute('data-gm-menu-open');
          }
          const lists = root.querySelectorAll('[data-composer-card] [data-trigger-menu] [role="listbox"]');
          for (const list of lists) {
            const mat = list.closest?.('[data-menu-material]');
            if (mat) setAttrIfChanged(mat, 'data-gm-trigger-menu', 'true');
            const hasIcons = Boolean(list.querySelector?.('[class*="_itemIcon"]'));
            if (hasIcons) setAttrIfChanged(list, 'data-gm-has-icons', 'true');
            else if (list.hasAttribute?.('data-gm-has-icons')) list.removeAttribute('data-gm-has-icons');
            let inAddSection = false;
            for (const child of list.children || []) {
              const cls = typeof child.className === 'string' ? child.className : '';
              if (cls.includes('_sectionTitle')) {
                const text = (child.textContent || '').trim().toLowerCase();
                inAddSection = text === 'add' || text === 'добавить';
              } else if (child.getAttribute?.('role') === 'option') {
                if (inAddSection) setAttrIfChanged(child, 'data-gm-no-desc', 'true');
                else if (child.hasAttribute?.('data-gm-no-desc')) child.removeAttribute('data-gm-no-desc');
                const hasDesc = Boolean(child.querySelector?.('[class*="_itemDescription"]'));
                if (hasDesc) setAttrIfChanged(child, 'data-gm-has-desc', 'true');
                else if (child.hasAttribute?.('data-gm-has-desc')) child.removeAttribute('data-gm-has-desc');
                const nameEl = child.querySelector?.('[class*="_itemName"]');
                if (nameEl) {
                  const nextCls = typeof nameEl.nextElementSibling?.className === 'string' ? nameEl.nextElementSibling.className : '';
                  if (nextCls.includes('_itemAlias')) {
                    if (nameEl.hasAttribute?.('data-gm-no-alias')) nameEl.removeAttribute('data-gm-no-alias');
                  } else {
                    setAttrIfChanged(nameEl, 'data-gm-no-alias', 'true');
                  }
                }
              }
            }
          }
        };

        // Mark menu overlays synchronously on mount (Mode item descriptions + upward menu direction, zero :has() rules)
        const syncMenuOverlays = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const menus = root.matches?.('[data-menu-material]') ? [root] : root.querySelectorAll('[data-menu-material]');
          for (const menu of menus) {
            if (menu.querySelector?.('[role="menuitemradio"], [class*="_cell"]')) {
              setAttrIfChanged(menu, 'data-gm-up-menu', 'true');
            }
            const items = menu.querySelectorAll?.('[role="menuitem"]');
            if (!items) continue;
            for (const item of items) {
              const desc = item.querySelector?.('[class*="_itemDesc"]');
              if (desc) {
                setAttrIfChanged(item, 'data-gm-has-desc', 'true');
                const wrap = desc.parentElement;
                if (wrap && typeof wrap.className === 'string' && wrap.className.includes('_item')) {
                  setAttrIfChanged(wrap, 'data-gm-item-desc-wrap', 'true');
                }
              }
            }
          }
        };

        // Smooth WAAPI FLIP glide for composer hero <-> active transition:
        // tracks the mounted [data-conversation-content] instance, supports smooth bidirectional hero <-> active glides
        // (including panel swap when switching back to New Chat), ignores DraftEditor/ConnectionIndicator mutations,
        // locks paint transitions during glide, and prevents same-session bounce/wiggle.
        let lastContentEl = null;
        let lastStablePhase = '';
        let lastCardBottom = null;
        let lastSessionId = '';
        let lastActivatedAt = 0;
        let lastActivatedSession = '';
        let lastConversationSeenAt = 0;
        let activeSeatAnim = null;

        // Persistent single PlateWaves host inside [class*="_centerCol"] across all chats
        let wavesHostEl = null;
        let wavesWrapEl = null;
        let wavesEngine = null;
        let lastWavesMode = '';

        const detectCenterWavesMode = (centerCol) => {
          if (!centerCol || typeof centerCol.querySelector !== 'function') return 'hidden';
          const conv = centerCol.querySelector('[data-conversation-content]:not([class*="_embeddedBody"])');
          if (!conv) return 'hidden';
          const rootPhase = conv.closest?.('[data-phase]')?.getAttribute('data-phase') || '';
          const contentPhase = conv.getAttribute('data-content-phase') || '';
          const raw = rootPhase || contentPhase;
          return raw === 'hero' ? 'hero' : 'active';
        };

        const applyPersistentWavesMode = (mode) => {
          if (!wavesHostEl || !wavesWrapEl || !wavesEngine) return;
          const next = mode === 'hero' || mode === 'active' || mode === 'hidden' ? mode : 'hidden';
          if (next === lastWavesMode) return;
          lastWavesMode = next;
          setAttrIfChanged(wavesHostEl, 'data-gm-waves-host', next);
          wavesWrapEl.className = next === 'hero'
            ? 'gm-persistent-waves-wrap'
            : next === 'active'
              ? 'gm-persistent-waves-wrap is-quiet'
              : 'gm-persistent-waves-wrap is-hidden';
          wavesEngine.setMode(next !== 'hero', next !== 'hidden');
        };

        const syncPersistentWaves = (overrideMode) => {
          if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
          const centerCol = document.querySelector('[class*="_centerCol"]');
          if (!centerCol || typeof centerCol.prepend !== 'function') return;
          const mode = overrideMode || detectCenterWavesMode(centerCol);
          if (wavesHostEl !== centerCol || !wavesWrapEl || wavesWrapEl.isConnected === false) {
            if (wavesEngine) {
              try { wavesEngine.destroy(); } catch {}
              wavesEngine = null;
            }
            if (wavesWrapEl) {
              try { wavesWrapEl.remove(); } catch {}
              wavesWrapEl = null;
            }
            const existing = centerCol.querySelector?.('[data-gm-plate-waves-singleton="true"]');
            if (existing) existing.remove();
            const wrap = document.createElement('div');
            wrap.setAttribute('data-gm-plate-waves-singleton', 'true');
            wrap.setAttribute('aria-hidden', 'true');
            wrap.className = mode === 'hero'
              ? 'gm-persistent-waves-wrap'
              : mode === 'active'
                ? 'gm-persistent-waves-wrap is-quiet'
                : 'gm-persistent-waves-wrap is-hidden';
            centerCol.prepend(wrap);
            wavesHostEl = centerCol;
            wavesWrapEl = wrap;
            lastWavesMode = mode;
            setAttrIfChanged(centerCol, 'data-gm-waves-host', mode);
            wavesEngine = mountPlateWavesEngine(wrap, {
              host: centerCol,
              initialQuiet: mode !== 'hero',
              initialVisible: mode !== 'hidden',
            });
            return;
          }
          applyPersistentWavesMode(mode);
        };

        const onWavesModeEvent = (e) => {
          const mode = e?.detail?.mode;
          if (mode === 'hero' || mode === 'active' || mode === 'hidden') {
            syncPersistentWaves(mode);
          } else {
            syncPersistentWaves();
          }
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('gm-waves-mode', onWavesModeEvent);
        }

        // Smooth reveal when expanding a workspace accordion group so lower rows never visibly pass through newly shown sessions
        const expandedWorkspaces = new WeakMap();
        const activeSectionAnims = new WeakMap();

        const seedExpandedWorkspaces = (root) => {
          if (!root || typeof root.querySelectorAll !== 'function') return;
          const rows = root.matches?.('[data-row-key^="workspace:"]')
            ? [root]
            : root.querySelectorAll('[class*="_sidebarCol"] [data-row-key^="workspace:"]');
          for (const row of rows) {
            expandedWorkspaces.set(row, row.getAttribute('aria-expanded') === 'true');
          }
        };

        const cancelWorkspaceExpandAnim = (row) => {
          const section = row?.closest?.('[class*="_groupSection"]');
          if (!section) return;
          const prevAnim = activeSectionAnims.get(section);
          if (prevAnim) {
            try { prevAnim.cancel(); } catch {}
            activeSectionAnims.delete(section);
          }
        };

        const animateWorkspaceExpand = (row) => {
          if (!row) return;
          const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          if (reduced) return;
          const section = row.closest?.('[class*="_groupSection"]');
          if (!section || typeof section.getBoundingClientRect !== 'function' || typeof section.animate !== 'function') return;
          const revealH = Math.round(section.getBoundingClientRect().height - row.getBoundingClientRect().height);
          if (revealH < 4) return;
          const prevAnim = activeSectionAnims.get(section);
          if (prevAnim) {
            try { prevAnim.cancel(); } catch {}
          }
          const clipAnim = section.animate(
            [{ clipPath: `inset(0 0 ${revealH}px 0)` }, { clipPath: 'inset(0 0 0px 0)' }],
            { duration: 210, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
          );
          activeSectionAnims.set(section, clipAnim);
          const clear = () => {
            if (activeSectionAnims.get(section) === clipAnim) activeSectionAnims.delete(section);
          };
          clipAnim.onfinish = clear;
          clipAnim.oncancel = clear;
          for (const child of section.children || []) {
            if (child === row || typeof child.animate !== 'function') continue;
            child.animate(
              [{ transform: 'translate3d(0, -8px, 0)' }, { transform: 'translate3d(0, 0, 0)' }],
              { duration: 210, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
            );
          }
        };

        const animateWorkspaceCollapse = (row) => {
          cancelWorkspaceExpandAnim(row);
          if (!row || typeof row.getBoundingClientRect !== 'function') return;
          const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          if (reduced) return;
          const treeBody = row.closest?.('[class*="_treeBody"]');
          const exits = treeBody?.querySelector?.('[class*="_exits"]');
          if (!exits) return;
          const rowTop = row.getBoundingClientRect().top;
          const sched = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
          sched(() => {
            if (!exits.isConnected) return;
            const exitsRect = exits.getBoundingClientRect?.();
            if (!exitsRect) return;
            for (const clone of exits.children || []) {
              if (!clone || clone.dataset?.gmCollapseAnim === 'true' || typeof clone.animate !== 'function') continue;
              const top = parseFloat(clone.style?.top || '0') + exitsRect.top;
              if (top >= rowTop - 4) {
                clone.dataset.gmCollapseAnim = 'true';
                clone.animate(
                  [
                    { transform: 'translate3d(0, 0, 0)', opacity: 0.92 },
                    { transform: 'translate3d(0, -14px, 0)', opacity: 0 },
                  ],
                  { duration: 190, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' }
                );
              }
            }
          });
        };

        const readCardBottom = () => {
          const card = document.querySelector('[data-conversation-content]:not([class*="_embeddedBody"]) [data-composer-card]');
          if (!card || typeof card.getBoundingClientRect !== 'function') return null;
          const bottom = card.getBoundingClientRect().bottom;
          return bottom > 0 ? bottom : null;
        };

        // Keep card bottom fresh while user types or interacts in hero/active phase
        const syncHeroCardBottom = (e) => {
          if (activeSeatAnim || (lastStablePhase !== 'hero' && lastStablePhase !== 'active')) return;
          if (!e?.target?.closest?.('[data-composer-card]')) return;
          const bottom = readCardBottom();
          if (bottom !== null) lastCardBottom = bottom;
        };
        if (typeof document.addEventListener === 'function') {
          document.addEventListener('input', syncHeroCardBottom, true);
          document.addEventListener('keydown', syncHeroCardBottom, true);
        }

        const syncPhaseGlide = (root) => {
          if (!root || typeof root.querySelector !== 'function') return;
          const el = root.querySelector('[data-conversation-content][data-content-phase]:not([class*="_embeddedBody"])');
          if (!el) return;
          const rootPhase = el.closest?.('[data-phase]')?.getAttribute('data-phase') || '';
          const contentPhase = el.getAttribute('data-content-phase') || '';
          const rawPhase = rootPhase || contentPhase;
          const sessionId = el.getAttribute('data-conversation-session') || '';
          // 'settling' only occurs for non-blank active chats; treat it as 'active' so hero->settling glides immediately and active->settling->active never jumps
          if (rawPhase !== 'hero' && rawPhase !== 'active' && rawPhase !== 'settling') return;
          const phase = rawPhase === 'settling' ? 'active' : rawPhase;
          const seat = el.querySelector('[data-composer-seat]');
          const card = seat?.querySelector('[data-composer-card]');
          const stack = seat?.querySelector('[class*="_composerStack"]') || card;
          if (!seat || !card || !stack || typeof card.getBoundingClientRect !== 'function') return;
          const rectBottom = card.getBoundingClientRect().bottom;
          if (rectBottom <= 0) return;

          const now = Date.now();
          if (el !== lastContentEl) {
            const canCrossMountFlip = Boolean(
              lastStablePhase
              && lastStablePhase !== phase
              && lastCardBottom !== null
              && (now - lastConversationSeenAt) < 400
            );
            lastContentEl = el;
            lastConversationSeenAt = now;
            if (!canCrossMountFlip) {
              if (activeSeatAnim) {
                try { activeSeatAnim.cancel(); } catch {}
                activeSeatAnim = null;
              }
              if (glidePauseTimer) {
                clearTimeout(glidePauseTimer);
                glidePauseTimer = 0;
              }
              gliding = false;
              lastStablePhase = phase;
              lastCardBottom = rectBottom;
              lastSessionId = sessionId;
              return;
            }
          } else {
            lastConversationSeenAt = now;
          }

          const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

          if (lastStablePhase !== phase) {
            // Guard against transient same-session hero flicker right after sending a message (prevents down -> up -> down wiggle)
            if (phase === 'hero' && sessionId && sessionId === lastActivatedSession && now - lastActivatedAt < 600) {
              return;
            }
            const prevBottom = lastCardBottom;
            lastStablePhase = phase;
            lastSessionId = sessionId;
            if (phase === 'active') {
              lastActivatedAt = now;
              lastActivatedSession = sessionId;
            }
            if (activeSeatAnim) {
              try { activeSeatAnim.cancel(); } catch {}
              activeSeatAnim = null;
            }
            const delta = prevBottom !== null ? Math.round(prevBottom - rectBottom) : 0;
            lastCardBottom = rectBottom;
            if (!reduced && Math.abs(delta) >= 6 && typeof stack.animate === 'function') {
              gliding = true;
              el.setAttribute('data-gm-gliding', 'true');
              syncOverlayState();
              if (glidePauseTimer) clearTimeout(glidePauseTimer);
              glidePauseTimer = setTimeout(() => {
                glidePauseTimer = 0;
                gliding = false;
                el.removeAttribute('data-gm-gliding');
                syncOverlayState();
              }, 340);

              const anim = stack.animate(
                [{ transform: `translate3d(0, ${delta}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
                { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
              );
              activeSeatAnim = anim;
              const finish = () => {
                if (activeSeatAnim === anim) {
                  activeSeatAnim = null;
                  if (glidePauseTimer) {
                    clearTimeout(glidePauseTimer);
                    glidePauseTimer = 0;
                  }
                  gliding = false;
                  el.removeAttribute('data-gm-gliding');
                  syncOverlayState();
                  const settled = readCardBottom();
                  if (settled !== null) lastCardBottom = settled;
                }
              };
              anim.onfinish = finish;
              anim.oncancel = finish;

              if (phase === 'hero') {
                const headline = el.querySelector('[class*="_headline"]');
                headline?.animate?.(
                  [{ opacity: 0, transform: 'translate3d(0, 10px, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
                  { duration: 260, delay: 50, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' }
                );
              }
            }
          } else {
            if (phase === 'active' && sessionId && lastSessionId && sessionId !== lastSessionId && !reduced) {
              const viewArea = el.querySelector('[class*="_viewArea"]');
              viewArea?.animate?.(
                [{ opacity: 0 }, { opacity: 1 }],
                { duration: 150, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' }
              );
            }
            lastSessionId = sessionId;
            if (!activeSeatAnim) lastCardBottom = rectBottom;
          }
        };

        let winResizeTimer = 0;
        let isWindowResizing = false;
        const dispatchResizingEvent = (active) => {
          if (typeof window !== 'undefined' && typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('gm-window-resizing', { detail: { active } }));
          }
        };
        const onRootScrollLock = () => {
          if (typeof window !== 'undefined' && (window.scrollX !== 0 || window.scrollY !== 0)) {
            window.scrollTo?.(0, 0);
          }
          if (document?.documentElement) {
            if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
            if (document.documentElement.scrollLeft !== 0) document.documentElement.scrollLeft = 0;
          }
          if (document?.body) {
            if (document.body.scrollTop !== 0) document.body.scrollTop = 0;
            if (document.body.scrollLeft !== 0) document.body.scrollLeft = 0;
          }
        };
        const onWindowResize = () => {
          isWindowResizing = true;
          const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
          if (rootEl && rootEl.getAttribute?.('data-gm-resizing') !== 'true') {
            rootEl.setAttribute?.('data-gm-resizing', 'true');
            dispatchResizingEvent(true);
          }
          if (winResizeTimer) clearTimeout(winResizeTimer);
          winResizeTimer = setTimeout(() => {
            winResizeTimer = 0;
            isWindowResizing = false;
            rootEl?.removeAttribute?.('data-gm-resizing');
            dispatchResizingEvent(false);
            if (!activeSeatAnim && (lastStablePhase === 'hero' || lastStablePhase === 'active')) {
              const bottom = readCardBottom();
              if (bottom !== null) lastCardBottom = bottom;
            }
          }, 60);
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('resize', onWindowResize, { passive: true });
          window.addEventListener('scroll', onRootScrollLock, { passive: true });
        }

        const fixTitle = () => {
          if (typeof document.title === 'string' && /deepseek|\bDSH\b/i.test(document.title)) {
            document.title = sanitizeBrandCopy(document.title);
          }
        };

        replaceLegacyPromptIcons(document);
        syncHeroHeadline(document);
        syncDockTray(document);
        syncAddMenuSections(document);
        syncMenuOverlays(document);
        syncPhaseGlide(document);
        syncPersistentWaves();
        seedExpandedWorkspaces(document);
        syncCollapsedLogoToggle(document);
        syncUngroupedNewSessionBtn(document);
        fixTitle();

        if (typeof MutationObserver !== 'function') {
          return () => {
            if (glidePauseTimer) clearTimeout(glidePauseTimer);
            if (dockToggleTimer) clearTimeout(dockToggleTimer);
            if (winResizeTimer) clearTimeout(winResizeTimer);
            document?.documentElement?.removeAttribute?.('data-gm-resizing');
            wavesEngine?.destroy?.();
            wavesWrapEl?.remove?.();
            wavesHostEl?.removeAttribute?.('data-gm-waves-host');
            if (typeof document.removeEventListener === 'function') {
              document.removeEventListener('click', onAddCloseClick, true);
              document.removeEventListener('input', syncHeroCardBottom, true);
              document.removeEventListener('keydown', syncHeroCardBottom, true);
            }
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
              window.removeEventListener('resize', onWindowResize);
              window.removeEventListener('scroll', onRootScrollLock);
              window.removeEventListener('gm-waves-mode', onWavesModeEvent);
            }
          };
        }

        // Coalesce DOM hygiene into one rAF pass, skip streamed chat transcript subtrees completely, and yield background waves while overlays are open
        let hygieneRaf = 0;
        let needHero = false;
        let needDock = false;
        let needOverlay = false;
        let needAddMenu = false;
        let needWaves = false;
        const pendingRoots = new Set();
        const INLINE_SKIP_TAGS = new Set(['SPAN', 'P', 'CODE', 'PRE', 'LI', 'UL', 'OL', 'A', 'STRONG', 'EM', 'B', 'I', 'BR', 'HR', 'TD', 'TR', 'TH', 'THEAD', 'TBODY', 'TABLE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SMALL', 'MARK', 'DEL', 'SUP', 'SUB']);

        const flushHygiene = () => {
          hygieneRaf = 0;
          if (isWindowResizing) return;
          if (pendingRoots.size > 0) {
            for (const node of pendingRoots) {
              if (!node || node.isConnected === false) continue;
              const target = node.nodeName?.toLowerCase() === 'svg' ? (node.parentElement || node) : node;
              replaceLegacyPromptIcons(target);
              seedExpandedWorkspaces(target);
              syncCollapsedLogoToggle(target);
              syncUngroupedNewSessionBtn(target);
            }
            pendingRoots.clear();
          }
          if (needHero) {
            needHero = false;
            syncHeroHeadline(document);
          }
          if (needDock) {
            needDock = false;
            syncDockTray(document);
          }
          if (needAddMenu) {
            needAddMenu = false;
            syncAddMenuSections(document);
          }
          if (needWaves) {
            needWaves = false;
            syncPersistentWaves();
          }
          if (!lastStablePhase || (lastContentEl && lastContentEl.isConnected === false)) {
            syncPhaseGlide(document);
          } else if ((lastStablePhase === 'hero' || lastStablePhase === 'active') && !activeSeatAnim) {
            const bottom = readCardBottom();
            if (bottom !== null) {
              lastCardBottom = bottom;
              lastConversationSeenAt = Date.now();
            }
          }
          if (needOverlay) {
            needOverlay = false;
            syncOverlayState();
          }
          fixTitle();
        };
        const scheduleHygiene = () => {
          if (hygieneRaf) return;
          if (typeof requestAnimationFrame === 'function') hygieneRaf = requestAnimationFrame(flushHygiene);
          else flushHygiene();
        };

        const touchesOverlay = (node) => {
          if (!node || node.nodeType !== 1) return false;
          if (node.hasAttribute?.('data-menu-material') || node.getAttribute?.('role') === 'dialog' || node.hasAttribute?.('popover')) return true;
          if (node.childElementCount === 0) return false;
          return Boolean(node.querySelector?.('[data-menu-material], [role="dialog"], [popover]'));
        };

        const obs = new MutationObserver((mutations) => {
          let dirty = false;
          let phaseChanged = false;
          let dockMounted = false;
          let menuAdded = false;
          let overlayAdded = false;
          for (const m of mutations) {
            if (m.target?.nodeName === 'TITLE') fixTitle();
            if (m.type === 'attributes') {
              if (m.attributeName === 'lang') {
                needHero = true;
                needDock = true;
                dirty = true;
              } else if (m.attributeName === 'data-phase') {
                // Only treat ConversationMainPanel's data-phase as a layout phase change (ignore DraftEditor/ConnectionIndicator data-phase)
                if (m.target?.querySelector?.('[data-conversation-content]')) {
                  phaseChanged = true;
                }
              } else if (m.attributeName === 'data-content-phase' || m.attributeName === 'data-conversation-session') {
                if (m.target?.hasAttribute?.('data-conversation-content')) {
                  phaseChanged = true;
                }
              } else if (m.attributeName === 'aria-expanded') {
                const tEl = m.target;
                if (tEl?.getAttribute?.('data-row-key')?.startsWith('workspace:') && tEl.closest?.('[class*="_sidebarCol"]')) {
                  const isExpanded = tEl.getAttribute('aria-expanded') === 'true';
                  const wasExpanded = expandedWorkspaces.get(tEl);
                  expandedWorkspaces.set(tEl, isExpanded);
                  if (wasExpanded === false && isExpanded) {
                    animateWorkspaceExpand(tEl);
                  } else if (wasExpanded === true && !isExpanded) {
                    animateWorkspaceCollapse(tEl);
                  }
                }
              }
            } else if (m.type === 'childList') {
              const tEl = m.target?.nodeType === 1 ? m.target : null;
              // Fast-path skip ALL streamed message / markdown / Shiki token mutations inside the chat transcript (0.00ms streaming overhead)
              if (tEl && tEl.closest?.('[data-chat-flow]')) continue;
              if (isWindowResizing) {
                dirty = true;
                continue;
              }
              if (tEl && (tEl.hasAttribute?.('data-composer-dock') || tEl.closest?.('[data-composer-dock]'))) {
                dockMounted = true;
                needDock = true;
                dirty = true;
              }
              if (tEl && (tEl.hasAttribute?.('data-trigger-menu') || tEl.closest?.('[data-trigger-menu]'))) {
                menuAdded = true;
                needAddMenu = true;
                dirty = true;
              }
              if (m.addedNodes?.length) {
                for (const node of m.addedNodes) {
                  if (!node || node.nodeType !== 1) continue;
                  const tag = node.tagName || '';
                  const hasKids = (node.childElementCount || 0) > 0;
                  if (!hasKids && INLINE_SKIP_TAGS.has(tag)) continue;
                  if (tag === 'SVG' || tag === 'SYMBOL' || hasKids) {
                    pendingRoots.add(node);
                    dirty = true;
                  }
                  if (touchesOverlay(node)) {
                    needOverlay = true;
                    overlayAdded = true;
                    dirty = true;
                  }
                  if (node.hasAttribute?.('data-conversation-content') || (hasKids && node.querySelector?.('[data-conversation-content]'))) {
                    phaseChanged = true;
                  }
                  if (node.matches?.('[class*="_centerCol"], .gm-plugins-page, [data-testid="task-manager-page"], [class*="_mainPanel"]')
                    || (hasKids && node.querySelector?.('.gm-plugins-page, [data-testid="task-manager-page"]'))) {
                    needWaves = true;
                    dirty = true;
                  }
                  if (node.hasAttribute?.('data-trigger-menu') || (hasKids && node.querySelector?.('[data-trigger-menu]'))) {
                    menuAdded = true;
                    needAddMenu = true;
                  }
                  if (node.hasAttribute?.('data-composer-dock') || (hasKids && node.querySelector?.('[data-composer-dock]'))) {
                    dockMounted = true;
                    needDock = true;
                  }
                  if (node.matches?.('[class*="_titleGroup"], [data-phase="hero"]') || (hasKids && node.querySelector?.('[class*="_titleGroup"]'))) {
                    needHero = true;
                    dirty = true;
                  }
                }
              }
              if (m.removedNodes?.length) {
                for (const node of m.removedNodes) {
                  if (!node || node.nodeType !== 1) continue;
                  const hasKids = (node.childElementCount || 0) > 0;
                  if (!hasKids && INLINE_SKIP_TAGS.has(node.tagName || '')) continue;
                  if (touchesOverlay(node)) {
                    needOverlay = true;
                    dirty = true;
                  }
                  if (node.hasAttribute?.('data-conversation-content') || node.hasAttribute?.('data-phase')
                    || (hasKids && node.querySelector?.('[data-conversation-content]'))) {
                    needWaves = true;
                    dirty = true;
                  }
                  if (node.hasAttribute?.('data-trigger-menu') || (hasKids && node.querySelector?.('[data-trigger-menu]'))) {
                    menuAdded = true;
                    needAddMenu = true;
                  }
                }
              }
            }
          }
          // Phase changes, newly mounted composer docks, and menus run synchronously before paint for 0px flicker
          if (phaseChanged) {
            syncDockTray(document);
            syncPhaseGlide(document);
            syncPersistentWaves();
          } else if (dockMounted) {
            syncDockTray(document);
          }
          if (menuAdded) {
            syncAddMenuSections(document);
          }
          if (overlayAdded) {
            syncMenuOverlays(document);
          }
          if (needOverlay) syncOverlayState();
          if (dirty) {
            scheduleHygiene();
          }
        });
        obs.observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['lang', 'data-content-phase', 'data-phase', 'data-conversation-session', 'aria-expanded'],
        });
        const onPopoverToggle = () => { syncOverlayState(); };
        const onTaskTabClick = (e) => {
          const btn = e.target?.closest?.('[data-testid="task-manager-page"] button[class*="_filterTab"]');
          if (!btn) return;
          const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          if (reduced) return;
          const sched = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
          sched(() => {
            const list = document.querySelector?.('[data-testid="task-manager-page"] [class*="_list"]');
            list?.animate?.(
              [{ opacity: 0.45, transform: 'translate3d(0, 5px, 0)' }, { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
              { duration: 175, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
            );
          });
        };
        if (typeof document.addEventListener === 'function') {
          document.addEventListener('toggle', onPopoverToggle, true);
          document.addEventListener('click', onTaskTabClick, false);
        }
        return () => {
          obs.disconnect();
          if (glidePauseTimer) clearTimeout(glidePauseTimer);
          if (dockToggleTimer) clearTimeout(dockToggleTimer);
          wavesEngine?.destroy?.();
          wavesWrapEl?.remove?.();
          wavesHostEl?.removeAttribute?.('data-gm-waves-host');
          if (typeof document.removeEventListener === 'function') {
            document.removeEventListener('toggle', onPopoverToggle, true);
            document.removeEventListener('click', onTaskTabClick, false);
            document.removeEventListener('click', onAddCloseClick, true);
            document.removeEventListener('input', syncHeroCardBottom, true);
            document.removeEventListener('keydown', syncHeroCardBottom, true);
          }
          if (hygieneRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(hygieneRaf);
          if (winResizeTimer) clearTimeout(winResizeTimer);
          document?.documentElement?.removeAttribute?.('data-gm-resizing');
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', onWindowResize);
            window.removeEventListener('scroll', onRootScrollLock);
            window.removeEventListener('gm-waves-mode', onWavesModeEvent);
          }
        };
      };
      if (typeof ctx.effect === 'function') ctx.effect(mount, 'ghostmetal-brand: dom hygiene');
      else mount();
    }

    function installBrandStyles(ctx) {
      if (typeof document === 'undefined' || !document.head) return;
      const mount = () => {
        const existing = document.getElementById('gm-brand-theme');
        if (existing) existing.remove();
        const tag = document.createElement('style');
        tag.id = 'gm-brand-theme';
        tag.dataset.plugin = 'dsh-plugin-ghostmetal-brand';
        tag.textContent = BRAND_CSS + `
/* GhostMetal Models section ordering: place GM model catalog + default image model above upstream providers */
[data-slot="settings.section"] > div:has(> [data-slot="settings.models.footer"]) > h2,
[data-slot="settings.section"] > div:has(> [data-slot="settings.models.footer"]) > p {
  order: 0;
}
[data-slot="settings.section"] > div:has(> [data-slot="settings.models.footer"]) > [data-slot="settings.models.footer"] {
  order: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
[data-slot="settings.section"] > div:has(> [data-slot="settings.models.footer"]) > ul,
[data-slot="settings.section"] > div:has(> [data-slot="settings.models.footer"]) > div:not([data-slot="settings.models.footer"]) {
  order: 2;
}
`;
        document.head.appendChild(tag);
        return () => { tag.remove(); };
      };
      if (typeof ctx.effect === 'function') ctx.effect(mount, 'ghostmetal-brand: obsidian matte theme');
      else mount();
    }

    const PlateMark = (props = {}) => {
      const size = Math.min(props.size || 20, 22);
      return h(
        'svg',
        {
          viewBox: '0 0 40 40',
          width: size,
          height: size,
          role: 'img',
          'aria-label': 'GhostMetal',
          style: { display: 'block', flexShrink: 0, color: 'var(--dsw-alias-label-primary)' },
        },
        h('path', { fillRule: 'evenodd', d: PLATE_PATH, fill: 'currentColor' })
      );
    };

    const Wordmark = () =>
      h(
        'svg',
        {
          viewBox: '0 -714 9183 740',
          width: 124,
          height: 10,
          role: 'img',
          'aria-label': 'GHOSTMETAL',
          style: { display: 'block', flexShrink: 0, color: 'var(--dsw-alias-label-primary)' },
        },
        h('path', { d: WORDMARK_PATH, fill: 'currentColor' })
      );

    // Website-matched 52x52 rounded PlateMark badge (ghostmetal.io/chat hero)
    const HeroPlateBadge = () =>
      h(
        'span',
        {
          className: 'gm-brand-hero-mark gm-hero-mark-box',
          role: 'img',
          'aria-label': 'GhostMetal',
        },
        h(
          'svg',
          {
            viewBox: '0 0 40 40',
            width: 26,
            height: 26,
            'aria-hidden': true,
            style: { display: 'block', flexShrink: 0 },
          },
          h('path', { fillRule: 'evenodd', d: PLATE_PATH, fill: 'currentColor' })
        )
      );

    // GhostMetal geometric monolith-module glyph for Plugins (replaces upstream DeepSeek 4-petal pinwheel)
    const PluginsMonolithIcon = (props = {}) => {
      const size = props.size || 16;
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          'aria-hidden': true,
          'data-gm-plugins-icon': 'true',
          style: { display: 'block', flexShrink: 0 },
        },
        h('rect', { x: 2.2, y: 2.2, width: 5.4, height: 11.6, rx: 1.2 }),
        h('line', { x1: 4.9, y1: 5.2, x2: 4.9, y2: 10.8, strokeWidth: 1.4, strokeLinecap: 'square' }),
        h('rect', { x: 9.6, y: 2.2, width: 4.2, height: 4.8, rx: 1.1 }),
        h('rect', { x: 9.6, y: 9.0, width: 4.2, height: 4.8, rx: 1.1 })
      );
    };

    const readBrandLang = () => {
      const doc = typeof document !== 'undefined' ? document : typeof window !== 'undefined' ? window.document : null;
      return /^ru\b/i.test(doc?.documentElement?.lang || '') ? 'ru' : 'en';
    };

    function UpperTraySidebarToggle({ className = '' } = {}) {
      const readCollapsed = () => {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
        const frame = document.querySelector('[class*="_frame"][data-sidebar-collapsed]');
        return frame?.getAttribute?.('data-sidebar-collapsed') === 'true';
      };
      const useStateFn = typeof React.useState === 'function' ? React.useState : null;
      const useEffectFn = typeof React.useEffect === 'function' ? React.useEffect : null;
      const [lang, setLang] = useStateFn ? useStateFn(readBrandLang) : [readBrandLang(), () => {}];
      const [collapsed, setCollapsed] = useStateFn ? useStateFn(readCollapsed) : [readCollapsed(), () => {}];
      if (useEffectFn) {
        useEffectFn(() => {
          if (!useStateFn || typeof MutationObserver !== 'function' || typeof document === 'undefined' || !document.documentElement) return;
          const syncLang = () => setLang(readBrandLang());
          const syncCollapsed = () => setCollapsed(readCollapsed());
          syncLang();
          syncCollapsed();
          const langObs = new MutationObserver(syncLang);
          langObs.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
          const frame = typeof document.querySelector === 'function'
            ? document.querySelector('[class*="_frame"][data-sidebar-collapsed]')
            : null;
          let frameObs = null;
          if (frame) {
            frameObs = new MutationObserver(syncCollapsed);
            frameObs.observe(frame, { attributes: true, attributeFilter: ['data-sidebar-collapsed'] });
          }
          return () => {
            langObs.disconnect();
            frameObs?.disconnect();
          };
        }, []);
      }

      const label = lang === 'ru'
        ? (collapsed ? 'Развернуть панель' : 'Свернуть панель')
        : (collapsed ? 'Expand sidebar' : 'Collapse sidebar');

      const panelIcon = h('svg', {
        viewBox: '0 0 16 16',
        width: 15,
        height: 15,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('rect', { x: 2, y: 2.5, width: 12, height: 11, rx: 1.75 }),
      h('path', { d: 'M6 2.5v11' }),
      collapsed
        ? h('path', { d: 'M9 6.2 11 8l-2 1.8' })
        : h('path', { d: 'M10.8 6.2 8.8 8l2 1.8' }));

      return h('button', {
        type: 'button',
        className: className ? `gm-upper-tray-toggle ${className}` : 'gm-upper-tray-toggle',
        'data-gm-upper-tray-toggle': 'true',
        title: label,
        'aria-label': label,
        onClick: () => document.querySelector('[class*="_sidebarCol"] button[data-sidebar-toggle]')?.click(),
      }, panelIcon);
    }

    const PLUGINS_COPY = {
      en: {
        title: 'Plugins',
        refresh: 'Refresh',
        addPlugin: 'Add plugin',
        createPlugin: 'Create plugin',
        searchPlaceholder: 'Search plugins...',
        tabLocal: 'Local & Custom',
        tabBuiltin: 'Built-in',
        countSummary: (custom, builtin) => `${custom} custom · ${builtin} built-in`,
        loading: 'Loading plugins...',
        errorTitle: 'Could not read plugin inventory.',
        retry: 'Retry',
        emptySearch: 'No plugins match this filter.',
        emptyLocal: 'No user-added or custom plugins yet.',
        emptyBuiltin: 'No GhostMetal plugins loaded.',
        clearFilter: 'Clear filter',
        statusActive: 'Active',
        statusDisabled: 'Disabled',
        statusFailed: 'Failed',
        statusPending: 'Loading',
        detailModule: 'Module',
        detailEntry: 'Entry',
        detailStatus: 'Status',
        detailPhase: 'Phase',
        detailDiagnostic: 'Error',
        addDialogTitle: 'Add plugin',
        addDialogLabel: 'GitHub link or local repository path',
        addDialogPlaceholder: 'https://github.com/owner/repo or C:\\path\\to\\plugin',
        addDialogEmptyError: 'Enter a GitHub URL or a local folder path.',
        addDialogCancel: 'Cancel',
        addDialogSubmit: 'Set up with agent',
        addDialogClose: 'Close',
        createPrompt: 'Help me build a new custom local plugin for this GhostMetal workspace. Ask what capability I want to add, then scaffold and verify it locally.',
        addPluginPrompt: (source) => `Install and configure this plugin locally in my GhostMetal workspace from: ${source}\n\nInspect the repository or folder first, verify its files and dependencies, set it up cleanly in the local profile, and report what was configured.`,
      },
      ru: {
        title: 'Плагины',
        refresh: 'Обновить',
        addPlugin: 'Добавить плагин',
        createPlugin: 'Создать плагин',
        searchPlaceholder: 'Поиск плагинов...',
        tabLocal: 'Локальные',
        tabBuiltin: 'Встроенные',
        countSummary: (custom, builtin) => `${custom} польз. · ${builtin} встр.`,
        loading: 'Загрузка плагинов...',
        errorTitle: 'Не удалось прочитать список плагинов.',
        retry: 'Повторить',
        emptySearch: 'По этому фильтру плагины не найдены.',
        emptyLocal: 'Пользовательские и добавленные плагины пока отсутствуют.',
        emptyBuiltin: 'Плагины GhostMetal не загружены.',
        clearFilter: 'Сбросить фильтр',
        statusActive: 'Активен',
        statusDisabled: 'Отключён',
        statusFailed: 'Ошибка',
        statusPending: 'Загрузка',
        detailModule: 'Модуль',
        detailEntry: 'Точка входа',
        detailStatus: 'Состояние',
        detailPhase: 'Фаза',
        detailDiagnostic: 'Ошибка',
        addDialogTitle: 'Добавить плагин',
        addDialogLabel: 'Ссылка на GitHub или локальный путь к репозиторию',
        addDialogPlaceholder: 'https://github.com/owner/repo или C:\\path\\to\\plugin',
        addDialogEmptyError: 'Укажите ссылку на GitHub или локальный путь.',
        addDialogCancel: 'Отмена',
        addDialogSubmit: 'Настроить через агента',
        addDialogClose: 'Закрыть',
        createPrompt: 'Помоги создать новый локальный плагин для моего воркспейса GhostMetal. Спроси, какую возможность я хочу добавить, затем напиши и проверь его локально.',
        addPluginPrompt: (source) => `Установи и настрой плагин локально в моём воркспейсе GhostMetal из источника: ${source}\n\nСначала изучи репозиторий или папку, проверь файлы и зависимости, аккуратно подключи его в локальный профиль и сообщи о результате.`,
      },
    };

    const isUpstreamDefaultModule = (moduleName) => {
      const name = String(moduleName || '');
      return name.startsWith('@deepseek-ai/') || name.startsWith('cordis:');
    };

    const isGhostMetalBuiltinPlugin = (entry) => {
      const mod = String(entry?.moduleName || '').replace(/\\/g, '/');
      const id = String(entry?.entryId || '').replace(/^include:/, '');
      return /^ghostmetal-/i.test(id)
        || /^@ghostmetal\//i.test(mod)
        || /\/plugins\/ghostmetal-/i.test(mod);
    };

    const cleanModuleDisplay = (moduleName) => {
      const name = String(moduleName || '');
      if (name.startsWith('@deepseek-ai/')) {
        return 'core/' + name.slice('@deepseek-ai/'.length).replace(/^dsh-(?:host-|client-)?/, '');
      }
      if (name.startsWith('cordis:')) return 'core/' + name.slice('cordis:'.length);
      if (/^file:\/\//i.test(name) || /[\\/]plugins[\\/]/i.test(name)) {
        const norm = decodeURIComponent(name.replace(/^file:\/\/\/?/i, '')).replace(/\\/g, '/');
        const pIdx = norm.toLowerCase().lastIndexOf('/plugins/');
        if (pIdx >= 0) return sanitizeBrandCopy(norm.slice(pIdx + 1));
        const parts = norm.split('/').filter(Boolean);
        return sanitizeBrandCopy(parts.slice(-2).join('/'));
      }
      return sanitizeBrandCopy(name);
    };

    const humanizePluginSlug = (slug) => {
      const clean = String(slug || '')
        .replace(/^include:/, '')
        .replace(/^core\//, '')
        .replace(/^@ghostmetal\/harness-/, 'ghostmetal-')
        .replace(/\.(?:m?js|cjs|ts|tsx)$/i, '')
        .replace(/\/(?:index|client)$/i, '');
      const parts = clean.split(/[-_./:]+/).filter(Boolean);
      if (!parts.length) return 'Plugin';
      return parts.map(part => {
        const low = part.toLowerCase();
        if (low === 'ghostmetal' || low === 'gm') return 'GhostMetal';
        if (low === 'ui' || low === 'api' || low === 'rpc' || low === 'mcp' || low === 'ocr' || low === 'pdf' || low === 'cli' || low === 'ai') return low.toUpperCase();
        return part.charAt(0).toUpperCase() + part.slice(1);
      }).join(' ');
    };

    const formatPluginTitle = (entry, resolveText) => {
      const rawTitle = entry?.meta?.title;
      if (rawTitle && typeof rawTitle === 'object' && typeof resolveText === 'function') {
        const resolved = resolveText(rawTitle);
        if (resolved) return sanitizeBrandCopy(resolved);
      }
      if (typeof rawTitle === 'string' && rawTitle.trim() && !/^file:\/\//i.test(rawTitle.trim())) {
        return sanitizeBrandCopy(rawTitle.trim());
      }
      const entryId = String(entry?.entryId || '').replace(/^include:/, '').trim();
      if (entryId && !/^file:\/\//i.test(entryId) && !entryId.includes('/')) {
        return sanitizeBrandCopy(humanizePluginSlug(entryId));
      }
      const mod = cleanModuleDisplay(entry?.moduleName || entryId || 'plugin');
      const stripped = mod.replace(/^plugins\//i, '');
      return sanitizeBrandCopy(humanizePluginSlug(stripped));
    };

    const formatPluginDesc = (entry, resolveText) => {
      const rawDesc = entry?.meta?.description;
      if (!rawDesc) return '';
      if (typeof rawDesc === 'object' && typeof resolveText === 'function') {
        return sanitizeBrandCopy(resolveText(rawDesc) || '');
      }
      return typeof rawDesc === 'string' ? sanitizeBrandCopy(rawDesc) : '';
    };

    let cachedLocalPluginsEntries = null;

    const LocalPluginsPage = ({ listInventory, resolveText, startPluginSession }) => {
      const [lang, setLang] = React.useState(readBrandLang);
      const [tab, setTab] = React.useState('local');
      const [query, setQuery] = React.useState('');
      const [expandedKey, setExpandedKey] = React.useState(null);
      const [reloadSeq, setReloadSeq] = React.useState(0);
      const [view, setView] = React.useState(() => (
        Array.isArray(cachedLocalPluginsEntries)
          ? { status: 'ready', entries: cachedLocalPluginsEntries }
          : { status: 'loading', entries: [] }
      ));
      const [addOpen, setAddOpen] = React.useState(false);
      const [repoSource, setRepoSource] = React.useState('');
      const [addError, setAddError] = React.useState('');
      const addInputRef = React.useRef(null);

      React.useEffect(() => {
        const doc = typeof document !== 'undefined' ? document : null;
        const Obs = typeof MutationObserver === 'function' ? MutationObserver : null;
        if (!doc?.documentElement || !Obs) return;
        const sync = () => setLang(readBrandLang());
        const obs = new Obs(sync);
        obs.observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
        return () => obs.disconnect();
      }, []);

      React.useEffect(() => {
        if (!addOpen) return;
        const timer = setTimeout(() => { addInputRef.current?.focus?.(); }, 20);
        const onKey = (e) => { if (e.key === 'Escape') { setAddOpen(false); setAddError(''); } };
        document.addEventListener('keydown', onKey);
        return () => {
          clearTimeout(timer);
          document.removeEventListener('keydown', onKey);
        };
      }, [addOpen]);

      React.useEffect(() => {
        let alive = true;
        setView(prev => (prev.entries.length > 0 ? prev : { status: 'loading', entries: [] }));
        Promise.resolve()
          .then(() => listInventory())
          .then((snap) => {
            if (!alive) return;
            const entries = Array.isArray(snap?.entries) ? snap.entries : [];
            cachedLocalPluginsEntries = entries;
            setView({ status: 'ready', entries });
          })
          .catch(() => {
            if (!alive) return;
            setView(prev => (prev.entries.length > 0 ? { status: 'ready', entries: prev.entries } : { status: 'error', entries: [] }));
          });
        return () => { alive = false; };
      }, [listInventory, reloadSeq]);

      const t = PLUGINS_COPY[lang] || PLUGINS_COPY.en;

      // Drop upstream default runtime modules completely; split remaining into GhostMetal Built-in vs user Local & Custom
      const items = React.useMemo(() => {
        return view.entries
          .filter(entry => !isUpstreamDefaultModule(entry.moduleName))
          .map((entry, idx) => {
            const isBuiltin = isGhostMetalBuiltinPlugin(entry);
            const title = formatPluginTitle(entry, resolveText);
            const description = formatPluginDesc(entry, resolveText);
            const moduleDisplay = cleanModuleDisplay(entry.moduleName);
            const entryDisplay = sanitizeBrandCopy(String(entry.entryId || '').replace(/^include:/, ''));
            const failed = entry.fiberPhase === 'failed';
            const enabled = entry.enabled !== false;
            const status = failed ? 'failed' : (!enabled ? 'disabled' : (entry.fiberPhase === 'loading' || entry.fiberPhase === 'pending' ? 'pending' : 'active'));
            return {
              key: `${entry.entryId || entry.moduleName || 'p'}-${idx}`,
              entry,
              isBuiltin,
              title,
              description,
              moduleDisplay,
              entryDisplay,
              status,
            };
          });
      }, [view.entries, resolveText]);

      const localItems = React.useMemo(() => items.filter(i => !i.isBuiltin), [items]);
      const builtinItems = React.useMemo(() => items.filter(i => i.isBuiltin), [items]);

      const filtered = React.useMemo(() => {
        const pool = tab === 'builtin' ? builtinItems : localItems;
        const q = query.trim().toLowerCase();
        if (!q) return pool;
        return pool.filter(i =>
          i.title.toLowerCase().includes(q)
          || i.description.toLowerCase().includes(q)
          || i.moduleDisplay.toLowerCase().includes(q)
          || i.entryDisplay.toLowerCase().includes(q)
        );
      }, [tab, localItems, builtinItems, query]);

      const openAddDialog = () => {
        setRepoSource('');
        setAddError('');
        setAddOpen(true);
      };

      const submitAddPlugin = (e) => {
        e.preventDefault();
        const trimmed = repoSource.trim();
        if (!trimmed) {
          setAddError(t.addDialogEmptyError);
          addInputRef.current?.focus?.();
          return;
        }
        setAddOpen(false);
        setRepoSource('');
        setAddError('');
        startPluginSession(t.addPluginPrompt(trimmed));
      };

      const statusLabel = (s) => s === 'failed' ? t.statusFailed : s === 'disabled' ? t.statusDisabled : s === 'pending' ? t.statusPending : t.statusActive;
      const statusDotColor = (s) => s === 'failed' ? 'var(--dsw-alias-state-error-primary)' : s === 'active' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-tertiary)';

      const iconRefresh = h('svg', { viewBox: '0 0 24 24', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36L21 8' }),
        h('path', { d: 'M21 3v5h-5' }));
      const iconPlus = h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', 'aria-hidden': true },
        h('path', { d: 'M8 3v10M3 8h10' }));
      const iconClose = h('svg', { viewBox: '0 0 24 24', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
        h('path', { d: 'M18 6 6 18M6 6l12 12' }));
      const iconSearch = h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true, style: { color: 'var(--dsw-alias-label-tertiary)', flexShrink: 0 } },
        h('circle', { cx: 7, cy: 7, r: 4.5 }),
        h('path', { d: 'm10.5 10.5 3 3' }));
      const iconChevron = (open) => h('svg', { viewBox: '0 0 12 12', width: 11, height: 11, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { color: 'var(--dsw-alias-label-tertiary)', transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 160ms cubic-bezier(0.23, 1, 0.32, 1)', flexShrink: 0 } },
        h('path', { d: 'M2.5 4.5 6 8l3.5-3.5' }));

      return h('div', { className: 'gm-plugins-page', 'data-gm-plugins-page': 'true' },
        h('div', { className: 'gm-plugins-scroll' },
          h('header', { className: 'gm-plugins-head' },
            h('div', { className: 'gm-plugins-head-inner' },
              h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                h(UpperTraySidebarToggle, { className: 'gm-upper-tray-toggle-plugins' }),
                h('h1', { style: { margin: 0, display: 'inline-flex', alignItems: 'center', gap: 12, fontSize: 19, fontWeight: 500, letterSpacing: '-0.02em', lineHeight: 1.2, minWidth: 0 } },
                  h('span', { style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, borderRadius: 8, border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', flexShrink: 0, boxSizing: 'border-box' } },
                    h(PluginsMonolithIcon, { size: 17 })),
                  h('span', null, t.title))),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
                h('button', { type: 'button', className: 'gm-plugins-btn', title: t.refresh, 'aria-label': t.refresh, onClick: () => setReloadSeq(n => n + 1) }, iconRefresh),
                h('button', { type: 'button', className: 'gm-plugins-btn', onClick: openAddDialog }, t.addPlugin),
                h('button', { type: 'button', className: 'gm-plugins-btn gm-plugins-btn-primary', onClick: () => startPluginSession(t.createPrompt) }, iconPlus, t.createPlugin)))),

          h('div', { className: 'gm-plugins-body' },
            h('div', { className: 'gm-plugins-toolbar' },
              h('div', { className: 'gm-plugins-tabs', role: 'group', 'aria-label': t.title },
                h('button', { type: 'button', className: 'gm-plugins-tab', 'aria-pressed': tab === 'local', onClick: () => setTab('local') },
                  t.tabLocal,
                  h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } }, String(localItems.length))),
                h('button', { type: 'button', className: 'gm-plugins-tab', 'aria-pressed': tab === 'builtin', onClick: () => setTab('builtin') },
                  t.tabBuiltin,
                  h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } }, String(builtinItems.length)))),
              h('label', { className: 'gm-plugins-search' },
                iconSearch,
                h('input', { type: 'search', value: query, placeholder: t.searchPlaceholder, 'aria-label': t.searchPlaceholder, onChange: e => setQuery(e.target.value) }))),

            h('div', { key: tab, className: 'gm-tab-swap' },
              view.status === 'loading' && h('div', { className: 'gm-plugins-grid' },
                [0, 1, 2, 3].map(n => h('div', { key: n, className: 'gm-plugin-card', style: { height: 84, opacity: 0.55 } }))),

              view.status === 'error' && h('div', { style: { padding: '20px', borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
                h('span', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.errorTitle),
                h('button', { type: 'button', className: 'gm-plugins-btn', onClick: () => setReloadSeq(n => n + 1) }, t.retry)),

              view.status === 'ready' && filtered.length === 0 && h('div', { style: { padding: '36px 24px', borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 } },
                h('div', { style: { fontSize: 13.5, color: 'var(--dsw-alias-label-secondary)' } }, query.trim() ? t.emptySearch : (tab === 'builtin' ? t.emptyBuiltin : t.emptyLocal)),
                query.trim()
                  ? h('button', { type: 'button', className: 'gm-plugins-btn', onClick: () => setQuery('') }, t.clearFilter)
                  : h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' } },
                      h('button', { type: 'button', className: 'gm-plugins-btn', onClick: openAddDialog }, t.addPlugin),
                      h('button', { type: 'button', className: 'gm-plugins-btn gm-plugins-btn-primary', onClick: () => startPluginSession(t.createPrompt) }, iconPlus, t.createPlugin))),

              view.status === 'ready' && filtered.length > 0 && h('ul', { className: 'gm-plugins-grid' },
                filtered.map(item => {
                  const open = expandedKey === item.key;
                  return h('li', { key: item.key, className: 'gm-plugin-card', 'data-plugin-module': item.entry.moduleName },
                    h('button', {
                      type: 'button',
                      className: 'gm-plugin-card-btn',
                      'aria-expanded': open,
                      onClick: () => setExpandedKey(prev => prev === item.key ? null : item.key),
                    },
                      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: '100%' } },
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                          h('span', { className: 'gm-plugin-monogram', 'aria-hidden': true }, String(item.title || 'P').trim().charAt(0).toUpperCase()),
                          h('div', { style: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 } },
                            h('span', { style: { fontSize: 13.5, fontWeight: 500, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.title),
                            h('span', { style: { fontFamily: 'var(--ds-font-family-code)', fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.moduleDisplay))),
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
                          item.status !== 'active' && h('span', { style: { fontSize: 11, fontWeight: 500, padding: '2px 7px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l3)', color: item.status === 'failed' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-tertiary)' } }, statusLabel(item.status)),
                          iconChevron(open))),
                      item.description && h('div', { style: { fontSize: 12.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, item.description)),
                    open && h('div', { className: 'gm-plugin-card-details' },
                      h('div', { style: { display: 'grid', gridTemplateColumns: '76px minmax(0, 1fr)', gap: '4px 10px' } },
                        h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t.detailModule),
                        h('span', { style: { color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' } }, item.moduleDisplay),
                        item.entryDisplay && h(React.Fragment, null,
                          h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t.detailEntry),
                          h('span', { style: { overflowWrap: 'anywhere' } }, item.entryDisplay)),
                        h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t.detailStatus),
                        h('span', { style: { color: item.status === 'failed' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)' } }, statusLabel(item.status)),
                        item.entry.fiberPhase && h(React.Fragment, null,
                          h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t.detailPhase),
                          h('span', null, String(item.entry.fiberPhase))),
                        item.entry.diagnostic && h(React.Fragment, null,
                          h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, t.detailDiagnostic),
                          h('span', { style: { color: 'var(--dsw-alias-state-error-primary)', overflowWrap: 'anywhere' } }, sanitizeBrandCopy(String(item.entry.diagnostic)))))));
                }))))),

        addOpen && h('div', {
          style: { position: 'fixed', inset: 0, zIndex: 99999, background: 'var(--dsw-alias-bg-mask-1)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 },
          onClick: e => { if (e.target === e.currentTarget) { setAddOpen(false); setAddError(''); } },
        },
          h('div', {
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t.addDialogTitle,
            'data-gm-add-plugin-modal': 'true',
            style: { width: 460, maxWidth: '100%', borderRadius: 10, border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', boxSizing: 'border-box' },
          },
            h('div', { style: { position: 'relative', padding: '16px 16px 14px 20px', background: 'var(--dsw-alias-bg-module-platform)', borderBottom: '1px solid var(--dsw-alias-border-l2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
              h('div', { 'aria-hidden': true, style: { position: 'absolute', left: 20, top: 0, width: 44, height: 2, background: 'var(--dsw-alias-brand-primary)', pointerEvents: 'none' } }),
              h('h2', { style: { margin: 0, fontSize: 16, fontWeight: 500, letterSpacing: '-0.015em' } }, t.addDialogTitle),
              h('button', { type: 'button', 'aria-label': t.addDialogClose, onClick: () => { setAddOpen(false); setAddError(''); }, style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, padding: 0, borderRadius: 6, border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' } }, iconClose)),
            h('form', { onSubmit: submitAddPlugin, style: { padding: '18px 20px 20px' } },
              h('label', { htmlFor: 'gm-add-plugin-source', style: { display: 'block', marginBottom: 8, fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } }, t.addDialogLabel),
              h('input', {
                id: 'gm-add-plugin-source',
                ref: addInputRef,
                type: 'text',
                value: repoSource,
                placeholder: t.addDialogPlaceholder,
                autoComplete: 'off',
                spellCheck: false,
                onChange: e => { setRepoSource(e.target.value); if (addError) setAddError(''); },
                style: { width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontFamily: 'var(--ds-font-family-code)', fontSize: 13, lineHeight: '20px' },
              }),
              addError && h('p', { role: 'alert', style: { margin: '8px 0 0', fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, addError),
              h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
                h('button', { type: 'button', className: 'gm-plugins-btn', onClick: () => { setAddOpen(false); setAddError(''); } }, t.addDialogCancel),
                h('button', { type: 'submit', className: 'gm-plugins-btn gm-plugins-btn-primary' }, t.addDialogSubmit))))));
    };

    function installLocalPlugins(ctx) {
      if (typeof ctx.inject !== 'function') return;
      ctx.inject(['slots'], (scope) => {
        if (!scope?.slots) return;
        const listInventory = async () => {
          if (typeof fetch === 'function') {
            try {
              const httpRes = await fetch('/gm-brand/plugins-inventory', { credentials: 'same-origin' });
              if (httpRes && httpRes.ok) {
                const payload = await httpRes.json();
                if (payload && Array.isArray(payload.entries)) {
                  cachedLocalPluginsEntries = payload.entries;
                  return payload;
                }
              }
            } catch {}
          }
          const inv = scope.get?.('remote')?.pluginInventory || ctx.get?.('remote')?.pluginInventory;
          if (!inv) throw new Error('inventory error');
          const res = await inv.list();
          if (res && typeof res === 'object' && 'ok' in res) {
            if (!res.ok) throw new Error(res.error?.message || 'inventory error');
            return res.value;
          }
          return res;
        };
        if (typeof fetch === 'function' && typeof setTimeout === 'function' && !cachedLocalPluginsEntries) {
          const prefetchTimer = setTimeout(() => { listInventory().catch(() => {}); }, 600);
          prefetchTimer.unref?.();
          if (typeof scope.effect === 'function') scope.effect(() => () => clearTimeout(prefetchTimer));
        }
        const resolveText = (text) => {
          const loc = scope.get?.('locale') || ctx.get?.('locale');
          if (loc && typeof loc.resolveText === 'function') return loc.resolveText(text);
          if (typeof text === 'string') return text;
          if (text && typeof text === 'object') {
            const lang = readBrandLang();
            return text[lang] || text.en || Object.values(text)[0] || '';
          }
          return '';
        };
        const startPluginSession = (prompt) => {
          const ws = scope.get?.('uiWorkspace') || ctx.get?.('uiWorkspace');
          if (ws && typeof ws.startSession === 'function') {
            ws.startSession(undefined, { agentPreset: 'cordis', prompt, whenDraftExists: 'replace', clearPreviousDraft: true });
          }
        };

        // 1. Replace Plugins sidebar icon with GhostMetal monolith glyph (priority -10 beats upstream 0)
        scope.slots.inject('sidebar.panellist', () => {
          try {
            return scope.slots.register({
              name: 'sidebar.panellist',
              id: 'plugins',
              order: 0,
              priority: -10,
              locale: 'common',
              label: () => (readBrandLang() === 'ru' ? 'Плагины' : 'Plugins'),
            }, PluginsMonolithIcon);
          } catch {
            return () => {};
          }
        });

        // 2. Replace Settings -> Plugins nav icon with GhostMetal monolith glyph
        scope.slots.inject('settings.section.icon', () => {
          try {
            return scope.slots.register({
              name: 'settings.section.icon',
              id: 'plugins',
              priority: -10,
            }, PluginsMonolithIcon);
          } catch {
            return () => {};
          }
        });

        // 3. Replace Plugins main page with clean local plugins browser (zero "manageable profile" warning; no children re-declaration)
        scope.slots.inject('main', () => {
          try {
            return scope.slots.register({
              name: 'main',
              key: 'plugins',
              priority: -10,
              inject: () => ({ listInventory, resolveText, startPluginSession }),
            }, LocalPluginsPage);
          } catch {
            return () => {};
          }
        });

        // 4. Replace Settings -> Plugins inventory tab so it also opens in 0ms without slow RPC
        scope.slots.inject('settings.plugins.tab', () => {
          try {
            return scope.slots.register({
              name: 'settings.plugins.tab',
              id: 'all',
              order: 10,
              priority: -10,
              label: () => (readBrandLang() === 'ru' ? 'Плагины' : 'Plugins'),
              inject: () => ({ listInventory, resolveText, startPluginSession }),
            }, LocalPluginsPage);
          } catch {
            return () => {};
          }
        });
      });
    }

    function installSelectionAutoScroll(ctx) {
      if (typeof document === 'undefined' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
      const EDGE_ZONE = 56;
      const DRAG_THRESHOLD = 4;
      const NON_SELECTABLE_START = 'input, textarea, select, button, [contenteditable="true"], [data-composer-seat], [data-composer-card], [role="slider"], [draggable="true"]';
      const EXCLUDED_CARET = '[data-composer-seat], [data-text-interaction-exclude], button, input, textarea, select';

      const closestElement = (node) => {
        if (!node) return null;
        return node.nodeType === 1 ? node : (node.parentElement || null);
      };

      const findScrollContainer = (startEl) => {
        if (!startEl) return null;
        if (typeof startEl.closest === 'function' && startEl.closest(NON_SELECTABLE_START)) return null;
        try {
          if (typeof window.getComputedStyle === 'function' && window.getComputedStyle(startEl).userSelect === 'none') return null;
        } catch {}
        let cur = startEl;
        while (cur && cur !== document.documentElement && cur !== document.body) {
          if (cur.scrollHeight > cur.clientHeight + 2) {
            try {
              const oy = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(cur).overflowY : '';
              if (oy === 'auto' || oy === 'scroll' || cur.hasAttribute?.('data-conversation-scroll')) return cur;
            } catch {
              if (cur.hasAttribute?.('data-conversation-scroll')) return cur;
            }
          }
          cur = cur.parentElement;
        }
        return null;
      };

      const visibleBounds = (scroller) => {
        const rect = scroller.getBoundingClientRect();
        const vh = window.innerHeight || rect.bottom;
        const vw = window.innerWidth || rect.right;
        let top = Math.max(0, rect.top);
        let bottom = Math.min(vh, rect.bottom);
        const left = Math.max(0, rect.left);
        const right = Math.min(vw, rect.right);
        const composer = typeof scroller.querySelector === 'function' ? scroller.querySelector('[data-composer-seat]') : null;
        if (composer && typeof composer.getBoundingClientRect === 'function') {
          const cRect = composer.getBoundingClientRect();
          if (cRect.height > 0 && cRect.top < bottom && cRect.top > top + 24) {
            bottom = cRect.top;
          }
        }
        return { top, bottom, left, right, composer };
      };

      const caretAtPoint = (x, y) => {
        try {
          if (typeof document.caretPositionFromPoint === 'function') {
            const pos = document.caretPositionFromPoint(x, y);
            if (pos && pos.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
          }
          if (typeof document.caretRangeFromPoint === 'function') {
            const range = document.caretRangeFromPoint(x, y);
            if (range && range.startContainer) return { node: range.startContainer, offset: range.startOffset };
          }
        } catch {}
        return null;
      };

      const extendSelection = (scroller, bounds, pointerX, direction) => {
        const sel = typeof document.getSelection === 'function' ? document.getSelection() : null;
        if (!sel || sel.rangeCount === 0 || !sel.anchorNode || typeof sel.extend !== 'function') return;
        if (typeof scroller.contains === 'function' && !scroller.contains(sel.anchorNode)) return;
        if (bounds.composer && typeof bounds.composer.contains === 'function' && bounds.composer.contains(sel.anchorNode)) return;
        let minX = bounds.left + 12;
        let maxX = bounds.right - 12;
        const flow = typeof scroller.querySelector === 'function' ? scroller.querySelector('[data-chat-flow]') : null;
        if (flow && typeof flow.getBoundingClientRect === 'function') {
          const fRect = flow.getBoundingClientRect();
          if (fRect.width > 24) {
            minX = Math.max(minX, fRect.left + 8);
            maxX = Math.min(maxX, fRect.right - 8);
          }
        }
        const px = maxX >= minX ? Math.max(minX, Math.min(maxX, pointerX)) : pointerX;
        const baseY = direction < 0
          ? Math.min(bounds.bottom - 12, bounds.top + 14)
          : Math.max(bounds.top + 12, bounds.bottom - 14);
        const candidates = [baseY, direction < 0 ? baseY + 14 : baseY - 14];
        for (const py of candidates) {
          if (py < bounds.top + 2 || py > bounds.bottom - 2) continue;
          const hit = caretAtPoint(px, py);
          if (!hit || !hit.node) continue;
          if (typeof scroller.contains === 'function' && !scroller.contains(hit.node)) continue;
          const hitEl = closestElement(hit.node);
          if (hitEl && typeof hitEl.closest === 'function' && hitEl.closest(EXCLUDED_CARET)) continue;
          try {
            sel.extend(hit.node, hit.offset);
          } catch {}
          return;
        }
      };

      const computeVelocity = (clientY, bounds) => {
        const usableHeight = bounds.bottom - bounds.top;
        if (usableHeight < 32) return 0;
        const zone = Math.min(EDGE_ZONE, Math.floor(usableHeight * 0.25));
        if (zone <= 0) return 0;
        if (clientY < bounds.top + zone) {
          const t = Math.min(2.5, (bounds.top + zone - clientY) / zone);
          return -(180 + 520 * t * t);
        }
        if (clientY > bounds.bottom - zone) {
          const t = Math.min(2.5, (clientY - (bounds.bottom - zone)) / zone);
          return 180 + 520 * t * t;
        }
        return 0;
      };

      const mount = () => {
        let activeScroller = null;
        let downX = 0;
        let downY = 0;
        let pointerX = 0;
        let pointerY = 0;
        let dragging = false;
        let rafId = 0;
        let lastFrameTs = 0;

        const stopLoop = () => {
          if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
          rafId = 0;
          lastFrameTs = 0;
        };

        const reset = () => {
          stopLoop();
          activeScroller = null;
          dragging = false;
        };

        const tick = (now) => {
          rafId = 0;
          if (!activeScroller || !dragging || activeScroller.isConnected === false) {
            reset();
            return;
          }
          const bounds = visibleBounds(activeScroller);
          const velocity = computeVelocity(pointerY, bounds);
          if (velocity === 0) {
            lastFrameTs = 0;
            return;
          }
          const dt = lastFrameTs ? Math.min(50, Math.max(4, now - lastFrameTs)) : 16;
          lastFrameTs = now;
          const maxScroll = Math.max(0, activeScroller.scrollHeight - activeScroller.clientHeight);
          const prevTop = activeScroller.scrollTop;
          const delta = Math.max(-1800, Math.min(1800, velocity)) * (dt / 1000);
          const nextTop = Math.max(0, Math.min(maxScroll, prevTop + delta));
          if (nextTop !== prevTop) {
            activeScroller.scrollTop = nextTop;
            extendSelection(activeScroller, bounds, pointerX, velocity < 0 ? -1 : 1);
          } else if (bounds.composer && pointerY >= bounds.bottom) {
            extendSelection(activeScroller, bounds, pointerX, 1);
          }
          if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(tick);
          }
        };

        const ensureLoop = () => {
          if (!rafId && typeof requestAnimationFrame === 'function') {
            lastFrameTs = 0;
            rafId = requestAnimationFrame(tick);
          }
        };

        const onMouseDown = (e) => {
          if (e.button !== 0 || e.defaultPrevented) { reset(); return; }
          const el = closestElement(e.target);
          const scroller = findScrollContainer(el);
          if (!scroller) { reset(); return; }
          activeScroller = scroller;
          downX = e.clientX;
          downY = e.clientY;
          pointerX = e.clientX;
          pointerY = e.clientY;
          dragging = false;
          stopLoop();
        };

        const onMouseMove = (e) => {
          if (!activeScroller) return;
          if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) { reset(); return; }
          pointerX = e.clientX;
          pointerY = e.clientY;
          if (!dragging) {
            const dx = pointerX - downX;
            const dy = pointerY - downY;
            const sel = typeof document.getSelection === 'function' ? document.getSelection() : null;
            if (dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD && (!sel || sel.isCollapsed)) return;
            dragging = true;
          }
          const bounds = visibleBounds(activeScroller);
          if (computeVelocity(pointerY, bounds) !== 0) {
            ensureLoop();
          } else {
            stopLoop();
          }
        };

        const onKeyDown = (e) => {
          if (e.key === 'Escape') reset();
        };

        const onVisibility = () => {
          if (document.hidden) reset();
        };

        window.addEventListener('mousedown', onMouseDown, true);
        window.addEventListener('mousemove', onMouseMove, true);
        window.addEventListener('mouseup', reset, true);
        window.addEventListener('blur', reset);
        window.addEventListener('contextmenu', reset, true);
        window.addEventListener('dragstart', reset, true);
        window.addEventListener('keydown', onKeyDown, true);
        document.addEventListener?.('visibilitychange', onVisibility);

        return () => {
          reset();
          window.removeEventListener('mousedown', onMouseDown, true);
          window.removeEventListener('mousemove', onMouseMove, true);
          window.removeEventListener('mouseup', reset, true);
          window.removeEventListener('blur', reset);
          window.removeEventListener('contextmenu', reset, true);
          window.removeEventListener('dragstart', reset, true);
          window.removeEventListener('keydown', onKeyDown, true);
          document.removeEventListener?.('visibilitychange', onVisibility);
        };
      };
      if (typeof ctx.effect === 'function') ctx.effect(mount, 'ghostmetal-brand: selection auto-scroll');
      else mount();
    }

    function installGhostMetalSettingsSections(ctx) {
      const isRu = () => typeof document !== 'undefined' && /^ru\b/i.test(document.documentElement?.lang || '');
      const svgIcon = (paths) => (props = {}) => {
        const size = props.size || 16;
        return h('svg', {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block', flexShrink: 0 },
        }, ...paths);
      };
      const PromptsIcon = svgIcon([
        h('path', { key: 'a', d: 'M3 3.5h10M3 7.5h10M3 11.5h6.5' }),
      ]);
      const ConnectorsIcon = svgIcon([
        h('path', { key: 'a', d: 'M6 3v3M10 3v3M4.5 6h7v2.5a3.5 3.5 0 0 1-7 0V6Z' }),
        h('path', { key: 'b', d: 'M8 12v2' }),
      ]);
      const LocalModulesIcon = svgIcon([
        h('rect', { key: 'a', x: 3.5, y: 3.5, width: 9, height: 9, rx: 1.5 }),
        h('path', { key: 'b', d: 'M6 1.8v1.7M10 1.8v1.7M6 12.5v1.7M10 12.5v1.7M1.8 6h1.7M1.8 10h1.7M12.5 6h1.7M12.5 10h1.7' }),
      ]);
      const NetworkIcon = svgIcon([
        h('circle', { key: 'a', cx: 8, cy: 8, r: 5.8 }),
        h('path', { key: 'b', d: 'M2.4 8h11.2M8 2.2c1.7 1.6 2.6 3.6 2.6 5.8s-.9 4.2-2.6 5.8c-1.7-1.6-2.6-3.6-2.6-5.8S6.3 3.8 8 2.2Z' }),
      ]);
      function LocalModulesSection({ renderSlot }) {
        const ru = isRu();
        return h('div', {
          'data-gm-local-modules-section': true,
          style: { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 640, color: 'var(--dsw-alias-label-primary)' },
        },
          h('div', null,
            h('h2', { style: { margin: 0, fontSize: 16, lineHeight: '24px', fontWeight: 500 } }, ru ? 'Локальные модули' : 'Local Modules'),
            h('p', { style: { margin: '4px 0 0', fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' } },
              ru ? 'Необязательные локальные помощники маршрутизации (Laya) и вторичного поиска (Terraphim).' : 'Optional local routing assistant (Laya) and secondary local search (Terraphim).'),
          ),
          typeof renderSlot === 'function' ? renderSlot('gm.settings.local-modules.item', {}) : null);
      }
      ctx.slots.inject('settings.section', () => {
        try {
          return ctx.slots.register({
            name: 'settings.section',
            id: 'gm-local-modules',
            order: 35,
            label: () => (isRu() ? 'Локальные модули' : 'Local Modules'),
            children: { 'gm.settings.local-modules.item': { kind: 'list', scope: 'root' } },
          }, LocalModulesSection);
        } catch {
          return () => {};
        }
      });
      ctx.slots.inject('settings.section.icon', () => {
        const offs = [];
        for (const [id, Icon] of [
          ['gm-prompts', PromptsIcon],
          ['gm-connectors', ConnectorsIcon],
          ['gm-local-modules', LocalModulesIcon],
          ['gm-network-route', NetworkIcon],
        ]) {
          try { offs.push(ctx.slots.register({ name: 'settings.section.icon', id }, Icon)); } catch {}
        }
        return () => { for (const off of offs) { try { off(); } catch {} } };
      });
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        installBrandStyles(ctx);
        installLocaleHygiene(ctx);
        installDomHygiene(ctx);
        installSelectionAutoScroll(ctx);
        installLocalPlugins(ctx);
        installGhostMetalSettingsSections(ctx);
        ctx.slots.inject('conversation.header.leading', () => {
          try {
            return ctx.slots.register({ name: 'conversation.header.leading', priority: -10 }, UpperTraySidebarToggle);
          } catch {
            return () => {};
          }
        });
        ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.inject('sidebar.brand.name', function* () {
          yield ctx.slots.register({ name: 'sidebar.brand.mark', priority: -10 }, PlateMark);
          yield ctx.slots.register({ name: 'sidebar.brand.name', priority: -10 }, Wordmark);
        }));
        ctx.slots.inject('conversation.hero.brand.mark', function* () {
          yield ctx.slots.register({ name: 'conversation.hero.brand.mark', priority: -10 }, HeroPlateBadge);
        });
        ctx.slots.inject('conversation.hero.frame', () => {
          try {
            return ctx.slots.register({ name: 'conversation.hero.frame', id: 'gm-plate-waves' }, HeroPlateWaves);
          } catch {
            return () => {};
          }
        });
      },
    };
  },
});
