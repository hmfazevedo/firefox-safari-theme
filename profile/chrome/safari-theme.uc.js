// safari-theme.uc.js: interface script of the "Firefox, Safari style" theme.
//
// Loaded by config.js (AutoConfig, in Firefox's installation folder) into every browser window. Sections:
//  1. Address bar: only the domain is shown when the bar is not in use (like Safari: "mail.google.com" instead of the full address).
//     The real address stays behind: a click in the bar, Ctrl+L or F6 shows the full address again, and copy, reload or bookmarking
//     always use the whole address. It relies on Firefox's native mechanism that shortens the address (removal of "http://", see
//     UrlbarInput.setValue): the reduction to the domain is added on top, reusing its _protocolIsTrimmed / _untrimmedValue flags so
//     that restoring the full address on focus stays Firefox's own.
//  2. Sidebar splitter handle.  3. Page tint.  4. Localised strings.  5. Compact mode.  6. New Tab button.  7. Tab-title fade fix.
(() => {
  const bar = window.gURLBar;
  if (!bar || bar.__domainOnly) {
    return;
  }
  bar.__domainOnly = true;

  // Web addresses only: internal pages (about:, file:, extensions) keep their text.
  const isWeb = (val) => typeof val === "string" && /^https?:\/\/[^/?#\s]+/i.test(val);

  // Centring of the "globe + text" group: active (attribute uc-centered) when the bar shows a site's address (uc-web) and nobody is
  // typing (usertyping): at rest (bare domain) AND with the active bar (full address selected). The globe is stuck to the left of the
  // field by the CSS; while typing, the text stays left-aligned (otherwise it would move at every letter).
  const updateCentering = () => {
    try {
      if (!bar.hasAttribute("uc-web") || bar.hasAttribute("usertyping") || !bar.inputField.value) {
        bar.removeAttribute("uc-centered");
        return;
      }
      bar.setAttribute("uc-centered", "");
    } catch (e) {
      console.error("safari-theme (updateCentering):", e);
    }
  };

  const nativeSetValue = bar.setValue;
  bar.setValue = function (val, options) {
    const result = nativeSetValue.call(this, val, options);
    try {
      // uc-web: the bar shows a site's address (shortened OR full, selected on focus). Used for the globe of the active bar, as at rest
      // (bare domain).
      this.toggleAttribute("uc-web", isWeb(val));
      // allowTrim = the "at rest" display requested by Firefox; not when typing or editing.
      if (options && options.allowTrim && !this.focused && isWeb(val)) {
        const domain = new URL(val).host.replace(/^www\./i, "");
        if (domain) {
          this._protocolIsTrimmed = true; // so that focusing restores the full address
          this.inputField.value = domain;
          this.formatValue();
          updateCentering();
          return domain;
        }
      }
      updateCentering();
    } catch (e) {
      console.error("safari-theme:", e);
    }
    return result;
  };

  // Restores the "domain" display when the bar is at rest and still shows something else (page already open when the script loads;
  // Escape then a click elsewhere, which Firefox only shows shortened, with the path).
  const refresh = () => {
    try {
      bar.toggleAttribute("uc-web", isWeb(bar.untrimmedValue));
      if (!bar.focused && !bar.valueIsTyped && isWeb(bar.untrimmedValue)) {
        const domain = new URL(bar.untrimmedValue).host.replace(/^www\./i, "");
        if (bar.value !== domain) {
          bar.value = bar.untrimmedValue;
        }
      }
    } catch (e) {
      console.error("safari-theme (refresh):", e);
    }
  };
  // After Firefox's blur handler (setTimeout 0), not before.
  bar.inputField.addEventListener("blur", () => setTimeout(refresh, 0));
  refresh();

  // Safety net: Firefox sometimes changes the field text without going through setValue (tab switch, redirect, restore) and the window
  // can be resized. The centring state is therefore re-checked; almost free (two attribute reads).
  const sync = updateCentering;
  new ResizeObserver(sync).observe(bar);
  setInterval(sync, 400);
  // Immediate reaction to focus / typing: Firefox changes the text (full address) and the attributes a moment after the event, hence the
  // staggered passes; the interval above is only the net.
  new MutationObserver(sync).observe(bar, { attributes: true, attributeFilter: ["focused", "usertyping", "uc-web"] });
  for (const evt of ["focus", "input"]) {
    bar.inputField.addEventListener(evt, () => {
      for (const ms of [0, 60, 200]) {
        setTimeout(sync, ms);
      }
    });
  }
  sync();
})();

// ---- Collapsed sidebar: remove the small white handle under the tab card ----
// The #sidebar-tools-and-extensions-splitter separator (32 x 2 px handle, drawn with gradients) is in the inner (shadow) DOM of
// <sidebar-main>: the profile's CSS cannot reach it. A style sheet is added there, with a few retries if the element is not ready when
// the window loads. The separator keeps its role (resizing between tabs and tools): only its drawing disappears.
(() => {
  const apply = () => {
    const root = document.querySelector("sidebar-main")?.shadowRoot;
    if (!root) {
      return false;
    }
    if (!root.getElementById("uc-handle")) {
      const sheet = document.createElementNS("http://www.w3.org/1999/xhtml", "style");
      sheet.id = "uc-handle";
      sheet.textContent = "#sidebar-tools-and-extensions-splitter { background-image: none !important; }";
      root.appendChild(sheet);
    }
    return true;
  };
  try {
    if (!apply()) {
      for (const ms of [300, 1000, 3000, 8000]) {
        setTimeout(() => {
          try {
            apply();
          } catch (e) {
            console.error("sidebar handle:", e);
          }
        }, ms);
      }
    }
  } catch (e) {
    console.error("sidebar handle (init):", e);
  }
})();

// ---- Toolbar tinted like Safari 26 ----
// The colour is measured on the page side (tint-child.sys.mjs: fixed element at the top, otherwise <body> / <html> background,
// otherwise white; the theme-color meta tag is ignored, as in Safari 26). Here: it is stored per tab, published in --uc-tint (userChrome.css
// uses it for the bars, the tab row and the address field) and the uc-light attribute is set when the bar is LIGHT: Safari uses dark
// text if the Rec. 709 luma (0.2126 R + 0.7152 G + 0.0722 B, on 0 to 255) exceeds 127.5, light text otherwise. Internal pages (about:,
// extensions): neutral grey.
// DELAY: a loading page often goes through white (default background) before turning dark, and the bar used to follow that white. A new
// colour is therefore only applied after TINT_DELAY_MS without another measure: if the page changes colour in the meantime the pending
// colour is replaced and the bar never goes through the first one. A tab switch stays immediate (colour already known). A page that
// stays white longer than this delay still makes the bar go through white: raise the value.
(() => {
  try {
    const root = document.documentElement;
    const isPrivateWindow = !!(window.PrivateBrowsingUtils && window.PrivateBrowsingUtils.isWindowPrivate(window));
    if (!Services.__ucTintActor) {
      Services.__ucTintActor = true;
      try {
        ChromeUtils.registerWindowActor("UcTint", {
          parent: { esModuleURI: "chrome://safari-theme/content/tint-parent.sys.mjs" },
          child: {
            esModuleURI: "chrome://safari-theme/content/tint-child.sys.mjs",
            events: {
              DOMContentLoaded: {},
              pageshow: {},
              load: { capture: true },
              scroll: { capture: true, passive: true },
            },
          },
          allFrames: false,
          matches: ["http://*/*", "https://*/*"],
          // Without this Firefox refuses the actor in a web content process ("doesn't match remote type"): the actor only reads background
          // colours and accepts no order from a page.
          safeForUntrustedWebProcess: true,
        });
      } catch (e) {
        console.error("tint: registering the actor", e);
      }
    }
    if (isPrivateWindow) {
      return; // private window: fixed black bars (userChrome.css), no page tint
    }
    const TINT_DELAY_MS = 300;
    let timer = null;
    let appliedKey = "";
    const cancel = () => {
      clearTimeout(timer);
      timer = null;
    };
    // Text and icons switch from light to dark (uc-light attribute) when the background colour crosses the middle of its transition
    // (100 ms out of 300: the luminance crosses 128 there): at instant 0 they would be dark on a bar that is still dark.
    let lightTimer = null;
    const setLight = (light) => {
      root.toggleAttribute("uc-light-bg", light); // the background (strip hollow, active field) aims at its final colour at once: otherwise its transition would restart halfway
      clearTimeout(lightTimer);
      if (light === root.hasAttribute("uc-light")) {
        return;
      }
      lightTimer = setTimeout(() => root.toggleAttribute("uc-light", light), 100);
    };
    const apply = (c) => {
      cancel();
      appliedKey = c ? c.join(",") : "";
      if (!c) {
        root.style.removeProperty("--uc-tint");
        setLight(false);
        return;
      }
      root.style.setProperty("--uc-tint", `rgb(${c[0]} ${c[1]} ${c[2]})`);
      const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      setLight(luma > 127.5);
    };
    const isWeb = (browser) => /^https?:/i.test(browser.currentURI?.spec || "");
    // Asks the page for a measure (useful when this tab's colour is not known yet: page already loaded before the actor
    // was registered, tab restored in the background).
    const requestMeasure = (browser) => {
      try {
        if (isWeb(browser)) {
          browser.browsingContext?.currentWindowGlobal?.getActor("UcTint").sendAsyncMessage("UcTint:Measure");
        }
      } catch (e) {
        // no actor for this page yet
      }
    };
    window.ucTintReceived = (browser, c) => {
      browser._ucTint = c;
      if (browser !== gBrowser.selectedBrowser) {
        return;
      }
      // Each measure replaces the pending colour; going back to the colour already displayed cancels the wait.
      cancel();
      if ((c ? c.join(",") : "") === appliedKey) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        if (browser === gBrowser.selectedBrowser) {
          apply(browser._ucTint || null);
        }
      }, TINT_DELAY_MS);
    };
    const onTabSelect = () => {
      const b = gBrowser.selectedBrowser;
      if (!isWeb(b)) {
        apply(null);
        return;
      }
      apply(b._ucTint || null);
      if (!b._ucTint) {
        requestMeasure(b);
      }
    };
    gBrowser.tabContainer.addEventListener("TabSelect", onTabSelect);
    gBrowser.addTabsProgressListener({
      onLocationChange(browser, webProgress) {
        if (!webProgress.isTopLevel) {
          return;
        }
        if (!isWeb(browser)) {
          browser._ucTint = null;
          if (browser === gBrowser.selectedBrowser) {
            apply(null);
          }
        }
      },
    });
    setTimeout(onTabSelect, 500);
    setTimeout(() => requestMeasure(gBrowser.selectedBrowser), 2000);
  } catch (e) {
    console.error("toolbar tint:", e);
  }
})();

// ---- Theme strings adapted to Firefox's language (Services.locale) ----
// The visible strings of the theme are translated into the user's language; a language that is not listed falls back to English.
//  - Options button (label + tooltip) and its "Compact mode" row: set on the widget below;
//  - "Address bar" label (Customize mode) and "Private Browsing" mention: set as CSS variables on the root, read by userChrome.css with
//    var() (English fallback if the variable is not set). The values are set as CSS strings (JSON.stringify): the apostrophe of a
//    translation would otherwise be an invalid token in a bare value.
// To add a language: add its two-letter code to each entry below.
(() => {
  try {
    const LANG = (Services.locale.appLocaleAsBCP47 || "en").split("-")[0].toLowerCase();
    const TRANSLATIONS = {
      compact: {
        fr: "Mode compact", en: "Compact mode", de: "Kompakter Modus", es: "Modo compacto", it: "Modalità compatta",
        pt: "Modo compacto", nl: "Compacte modus", pl: "Tryb kompaktowy", ru: "Компактный режим", ja: "コンパクトモード",
        ko: "컴팩트 모드", zh: "紧凑模式", ar: "وضع مدمج", tr: "Sıkıştırılmış mod", sv: "Kompakt läge",
      },
      options: {
        fr: "Options", en: "Options", de: "Optionen", es: "Opciones", it: "Opzioni",
        pt: "Opções", nl: "Opties", pl: "Opcje", ru: "Параметры", ja: "オプション",
        ko: "옵션", zh: "选项", ar: "خيارات", tr: "Seçenekler", sv: "Alternativ",
      },
      "always-show-tabs": {
        fr: "Toujours afficher les onglets", en: "Always show tabs", de: "Tabs immer anzeigen", es: "Mostrar siempre las pestañas",
        it: "Mostra sempre le schede", pt: "Mostrar sempre os separadores", nl: "Tabbladen altijd tonen", pl: "Zawsze pokazuj karty",
        ru: "Всегда показывать вкладки", ja: "タブを常に表示", ko: "항상 탭 표시", zh: "始终显示标签页",
        ar: "إظهار الألسنة دائمًا", tr: "Sekmeleri her zaman göster", sv: "Visa alltid flikar",
      },
      "mac-buttons": {
        fr: "Boutons de fenêtre macOS", en: "macOS window buttons", de: "Fensterknöpfe im macOS-Stil", es: "Botones de ventana de macOS",
        it: "Pulsanti finestra macOS", pt: "Botões de janela do macOS", nl: "macOS-vensterknoppen", pl: "Przyciski okna w stylu macOS",
        ru: "Кнопки окна в стиле macOS", ja: "macOSスタイルのウインドウボタン", ko: "macOS 스타일 창 버튼", zh: "macOS 风格窗口按钮",
        ar: "أزرار نافذة بنمط macOS", tr: "macOS pencere düğmeleri", sv: "Fönsterknappar i macOS-stil",
      },
      position: {
        fr: "Position", en: "Position", de: "Position", es: "Posición", it: "Posizione",
        pt: "Posição", nl: "Positie", pl: "Położenie", ru: "Расположение", ja: "位置",
        ko: "위치", zh: "位置", ar: "الموضع", tr: "Konum", sv: "Placering",
      },
      left: {
        fr: "Gauche", en: "Left", de: "Links", es: "Izquierda", it: "Sinistra",
        pt: "Esquerda", nl: "Links", pl: "Lewo", ru: "Слева", ja: "左",
        ko: "왼쪽", zh: "左", ar: "يسار", tr: "Sol", sv: "Vänster",
      },
      right: {
        fr: "Droite", en: "Right", de: "Rechts", es: "Derecha", it: "Destra",
        pt: "Direita", nl: "Rechts", pl: "Prawo", ru: "Справа", ja: "右",
        ko: "오른쪽", zh: "右", ar: "يمين", tr: "Sağ", sv: "Höger",
      },
      "address-bar": {
        fr: "Barre d'adresse", en: "Address bar", de: "Adressleiste", es: "Barra de direcciones", it: "Barra degli indirizzi",
        pt: "Barra de endereço", nl: "Adresbalk", pl: "Pasek adresu", ru: "Строка адреса", ja: "アドレスバー",
        ko: "주소창", zh: "地址栏", ar: "شريط العنوان", tr: "Adres çubuğu", sv: "Adressfält",
      },
      "private-browsing": {
        fr: "Navigation privée", en: "Private Browsing", de: "Privater Modus", es: "Navegación privada", it: "Navigazione privata",
        pt: "Navegação privada", nl: "Privé browsen", pl: "Tryb prywatny", ru: "Секретный режим", ja: "プライベートブラウジング",
        ko: "개인정보 보호", zh: "隐私浏览", ar: "التصفح الخاص", tr: "Gizli gezinme", sv: "Privat webbläsning",
      },
    };
    const localised = (key) => TRANSLATIONS[key][LANG] || TRANSLATIONS[key].en;
    Services.__ucStrings = Object.fromEntries(["compact", "options", "always-show-tabs", "mac-buttons", "position", "left", "right"].map((key) => [key, localised(key)]));
    const root = document.documentElement;
    root.style.setProperty("--uc-label-address-bar", JSON.stringify(localised("address-bar")));
    root.style.setProperty("--uc-label-private", JSON.stringify(localised("private-browsing")));
  } catch (e) {
    console.error("string localisation:", e);
  }
})();

// ---- Compact mode: tabs and address on a single row (see userChrome.css, "COMPACT MODE" block) ----
// The Options button (created here; a button in its own right, like the others: it can be moved, removed, or placed next to the
// sidebar button) opens a small panel. Its first row, the "Compact mode" switch, toggles the extensions.uc.compact preference; every window
// observes it and sets the uc-compact attribute on the root. Further options go in the same panel.
(() => {
  try {
    const PREF_KEY = "extensions.uc.compact";
    const ALWAYS_SHOW_TABS_PREF = "extensions.uc.alwaysShowTabs";
    const ID = "uc-compact-button";
    const PANEL_ID = "uc-options-panel";
    const MAC_PREF = "extensions.uc.macButtons"; // macOS-style window buttons (red / yellow / green)
    const SIDE_PREF = "extensions.uc.macButtonsSide"; // "left" (default) or "right", only used with the macOS style
    const root = document.documentElement;
    const isActive = () => Services.prefs.getBoolPref(PREF_KEY, false);
    const alwaysShowTabs = () => Services.prefs.getBoolPref(ALWAYS_SHOW_TABS_PREF, false);
    const macOn = () => Services.prefs.getBoolPref(MAC_PREF, false);
    const macSide = () => (Services.prefs.getStringPref(SIDE_PREF, "left") === "right" ? "right" : "left");
    if (!Services.__ucCompactButton) {
      Services.__ucCompactButton = true;
      const strings = Services.__ucStrings || {};
      CustomizableUI.createWidget({
        id: ID,
        type: "custom",
        defaultArea: "nav-bar",
        onBuild(doc) {
          const XHTML = "http://www.w3.org/1999/xhtml";
          const button = doc.createXULElement("toolbarbutton");
          button.id = ID;
          button.className = "toolbarbutton-1 chromeclass-toolbar-additional";
          button.setAttribute("label", strings.options || "Options");
          button.setAttribute("tooltiptext", strings.options || "Options");
          // The panel lives in the window's popup set (one per window; the palette of "Customize Toolbar" builds the button again).
          let panel = doc.getElementById(PANEL_ID);
          if (!panel) {
            panel = doc.createXULElement("panel");
            panel.id = PANEL_ID;
            panel.setAttribute("type", "arrow");
            // One row per option. Add further options as more rows.
            const make = (tag, className) => Object.assign(doc.createElementNS(XHTML, tag), { className });
            const list = make("div", "uc-options");
            panel.appendChild(list);
            const switchRow = (label, pref) => {
              const row = make("label", "uc-option");
              const text = make("span", "");
              text.textContent = label;
              const toggle = Object.assign(make("input", "uc-switch"), { type: "checkbox" });
              toggle.setAttribute("role", "switch");
              toggle.addEventListener("change", () => {
                Services.prefs.setBoolPref(pref, toggle.checked);
                sync();
              });
              row.append(text, toggle);
              list.appendChild(row);
              return toggle;
            };
            const compactSwitch = switchRow(strings.compact || "Compact mode", PREF_KEY);
            const tabsSwitch = switchRow(strings["always-show-tabs"] || "Always show tabs", ALWAYS_SHOW_TABS_PREF);
            const macSwitch = switchRow(strings["mac-buttons"] || "macOS window buttons", MAC_PREF);
            const sideRow = make("div", "uc-option uc-side");
            const sideText = make("span", "");
            sideText.textContent = strings.position || "Position";
            const segments = make("div", "uc-seg");
            const sides = ["left", "right"].map((side) => {
              const b = make("button", "");
              b.textContent = strings[side] || side;
              b.addEventListener("click", () => {
                Services.prefs.setStringPref(SIDE_PREF, side);
                sync();
              });
              segments.appendChild(b);
              return [side, b];
            });
            sideRow.append(sideText, segments);
            list.appendChild(sideRow);
            const sync = () => {
              compactSwitch.checked = isActive();
              tabsSwitch.checked = alwaysShowTabs();
              macSwitch.checked = macOn();
              panel.toggleAttribute("uc-mac", macOn());
              for (const [side, b] of sides) {
                b.setAttribute("aria-pressed", String(macSide() === side));
              }
            };
            panel.addEventListener("popupshowing", sync);
            doc.getElementById("mainPopupSet").appendChild(panel);
          }
          button.addEventListener("command", () => panel.openPopup(button, "after_start"));
          return button;
        },
      });
    }
    // Placement on first use only: createWidget appends the button at the END of the bar, so it is moved once to the leftmost slot (a
    // button already moved by the user, i.e. not last, is left alone). user.js does not impose the toolbar layout: the placement saved in
    // the profile is kept, including the one chosen by the user.
    const place = () => {
      try {
        const PLACED_PREF = "extensions.uc.compactPlaced";
        if (Services.prefs.getBoolPref(PLACED_PREF, false)) {
          return;
        }
        const widgets = CustomizableUI.getWidgetIdsInArea("nav-bar");
        const index = widgets.indexOf(ID);
        if (index === -1) {
          return; // not placed yet: try again on the next call
        }
        Services.prefs.setBoolPref(PLACED_PREF, true);
        if (index === widgets.length - 1) {
          CustomizableUI.addWidgetToArea(ID, "nav-bar", 0);
        }
      } catch (e) {
        console.error("compact mode (placement):", e);
      }
    };
    place();
    setTimeout(place, 1500);

    // Right edge of the "forward" button and width of the right-hand buttons, in CSS pixels. The downloads button is one of them: hidden
    // while the list is empty (zero width), it appears on the left of the others during a download and the tab strip used to cover it; its
    // size is therefore watched (ResizeObserver, below) and re-measured as soon as it appears or disappears.
    const measure = () => {
      const forward = document.getElementById("forward-button");
      const left = forward ? Math.ceil(forward.getBoundingClientRect().right) : 150;
      let min = Infinity;
      for (const id of ["reset-pbm-toolbar-button", "downloads-button", "unified-extensions-button", "new-tab-button", "PanelUI-menu-button"]) {
        const el = document.getElementById(id);
        const r = el && el.getBoundingClientRect();
        if (r && r.width > 0 && r.left < min) {
          min = r.left;
        }
      }
      // Any other button in the right half of the buttons area (Firefox account button, an extension's button...): a button this list
      // does not know would be covered by the tab strip (the account button, visible in private windows, was).
      const area = document.getElementById("nav-bar-customization-target");
      for (const el of area ? area.children : []) {
        const r = el.getBoundingClientRect();
        if (!/spring|spacer/.test(el.id) && r.width > 0 && r.left > window.innerWidth / 2 && r.left < min) {
          min = r.left;
        }
      }
      const right = isFinite(min) ? Math.ceil(window.innerWidth - min) + 6 : 260;
      root.style.setProperty("--uc-left", left + "px");
      root.style.setProperty("--uc-right", right + "px");
    };
    // The buttons settle a moment after a layout switch (springs resizing): measure now, then again once they have.
    const measureSoon = () => {
      measure();
      requestAnimationFrame(() => requestAnimationFrame(measure));
      setTimeout(measure, 150);
      setTimeout(measure, 600);
    };
    // Effective compact layout: preference on and the horizontal tab strip visible.
    const isEffective = () =>
      root.hasAttribute("uc-compact") && root.hasAttribute("uc-multi") && gBrowser.tabContainer.getAttribute("orient") === "horizontal";
    let animTimer = null;
    let ready = false; // no animation while the window starts
    setTimeout(() => (ready = true), 3000);
    // Only the address position and tab opacity animate during a layout switch.
    // Do not animate the toolbox height: that reflows the page for every frame.
    const change = (mutate) => {
      if (!ready) {
        mutate();
        measureSoon();
        return;
      }
      const wasEffective = isEffective();
      mutate();
      if (isEffective() === wasEffective) {
        return; // nothing changes: no animation, normal mode keeps its own transitions
      }
      measureSoon();
      root.setAttribute("uc-anim", "");
      clearTimeout(animTimer);
      const duration = parseFloat(getComputedStyle(root).getPropertyValue("--uc-duration-layout")) || 220;
      animTimer = setTimeout(() => root.removeAttribute("uc-anim"), duration + 80);
    };
    // "Customize Toolbar" mode (customizing attribute set by Firefox on the root): no compact layout, the overlaid tab strip would cover
    // the slots of the buttons being moved. The preference stays true: compact mode comes back when leaving it.
    const apply = () => {
      change(() => {
        if (isActive() && !root.hasAttribute("customizing")) {
          root.setAttribute("uc-compact", "");
        } else {
          root.removeAttribute("uc-compact");
        }
      });
      measureSoon();
    };
    const mutationWatcher = { observe: apply };
    Services.prefs.addObserver(PREF_KEY, mutationWatcher);
    window.addEventListener("unload", () => Services.prefs.removeObserver(PREF_KEY, mutationWatcher), { once: true });

    // Window buttons: uc-mac-buttons (macOS style) and uc-mac-left (macOS style on the left) on the root; the CSS does the rest. The
    // right-hand buttons move when the window buttons change side, so the compact layout is measured again.
    const applyButtons = () => {
      root.toggleAttribute("uc-mac-buttons", macOn());
      root.toggleAttribute("uc-mac-left", macOn() && macSide() === "left");
      measureSoon();
    };
    const buttonsWatcher = { observe: applyButtons };
    for (const pref of [MAC_PREF, SIDE_PREF]) {
      Services.prefs.addObserver(pref, buttonsWatcher);
      window.addEventListener("unload", () => Services.prefs.removeObserver(pref, buttonsWatcher), { once: true });
    }
    applyButtons();
    new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["customizing"] });

    // Compact layout follows the same visibility rules as the CSS collapse.
    const countTabs = (excluded) => {
      const always = alwaysShowTabs();
      root.toggleAttribute("uc-always-show-tabs", always);
      const tabs = gBrowser.visibleTabs.filter((t) => !t.closing && t !== excluded);
      const shown = always || tabs.length > 1 || tabs.some((t) => t.pinned) || gBrowser.tabGroups.length > 0;
      if (shown !== root.hasAttribute("uc-multi")) {
        change(() => root.toggleAttribute("uc-multi", shown));
      }
    };
    const tabsWatcher = { observe: () => countTabs() };
    Services.prefs.addObserver(ALWAYS_SHOW_TABS_PREF, tabsWatcher);
    window.addEventListener("unload", () => Services.prefs.removeObserver(ALWAYS_SHOW_TABS_PREF, tabsWatcher), { once: true });
    for (const ev of ["TabOpen", "TabClose", "TabPinned", "TabUnpinned", "TabHide", "TabShow", "TabGroupCreate", "TabGroupRemoved", "TabGrouped", "TabUngrouped"]) {
      gBrowser.tabContainer.addEventListener(ev, (e) => {
        countTabs(e.type === "TabClose" ? e.target : null); // the closing tab is still there: leave it out
        setTimeout(countTabs, 0);
        setTimeout(countTabs, 400);
      });
    }
    countTabs();
    apply();
    setTimeout(apply, 800);
    setTimeout(apply, 2500);
    window.addEventListener("resize", measure);
    // Buttons that appear or disappear (downloads; flame + "Private Browsing" label of private windows, account button): re-measure on
    // every size change.
    for (const id of ["downloads-button", "reset-pbm-toolbar-button", "fxa-toolbar-menu-button"]) {
      const button = document.getElementById(id);
      if (button) {
        new ResizeObserver(measure).observe(button);
      }
    }
    // The right-hand buttons also move (without resizing) when the flexible spaces around the address bar change size.
    const buttonsArea = document.getElementById("nav-bar-customization-target");
    if (buttonsArea) {
      const observer = new ResizeObserver(measure);
      for (const el of buttonsArea.querySelectorAll("toolbarspring")) {
        observer.observe(el);
      }
    }
  } catch (e) {
    console.error("compact mode:", e);
  }
})();

// ---- "New Tab" button at the end of the top bar (right side, like Safari) ----
// user.js does not impose the toolbar layout: the layout saved in the profile is kept, including the user's choices. On a profile
// where the button is not in the top bar yet (Firefox's default: in the tab row, hidden by userChrome.css), the script moves it once to
// the end of the bar; afterwards the placement chosen by the user is kept.
(() => {
  try {
    if (CustomizableUI.getPlacementOfWidget("new-tab-button")?.area !== "nav-bar") {
      if (!Services.prefs.getBoolPref("extensions.uc.newTabMoved", false)) {
        CustomizableUI.addWidgetToArea("new-tab-button", "nav-bar");
        Services.prefs.setBoolPref("extensions.uc.newTabMoved", true);
      }
    }
  } catch (e) {
    console.error("New Tab button (placement):", e);
  }
})();

// ---- Shared surfaces behind the toolbar's two end groups ----
(() => {
  try {
    const nav = document.getElementById("nav-bar");
    const area = document.getElementById("nav-bar-customization-target");
    if (!nav || !area || nav.hasAttribute("uc-toolbar-capsules-ready")) return;
    nav.setAttribute("uc-toolbar-capsules-ready", "");

    const root = document.documentElement;
    const address = window.gURLBar;
    const addressInput = address?.inputField?.closest(".urlbar-input-box");
    const addressContents = addressInput?.parentElement;
    const buttonMarker = "uc-capsule-button";
    let marked = new Set();
    let frame = null;

    const visibleRect = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width && rect.height && getComputedStyle(element).visibility === "visible" ? rect : null;
    };
    const leadingAddressItems = () => {
      const items = Array.from(addressContents?.children ?? []);
      return items.slice(0, items.indexOf(addressInput));
    };
    const measureAddress = (widgets, navLeft, navRight) => {
      if (!addressContents) return;
      // Firefox expands the input container when opening suggestions. The
      // capsule itself stays put and defines the space available for text.
      const capsule = address.getBoundingClientRect();
      const rtl = getComputedStyle(addressContents).direction === "rtl";
      const inset = parseFloat(getComputedStyle(address).getPropertyValue("--uc-address-inset")) || 40;
      let occupied = 0;
      for (const item of leadingAddressItems()) {
        const rect = visibleRect(item);
        if (!rect || getComputedStyle(item).position === "fixed") continue;
        occupied = Math.max(occupied, rtl ? capsule.right - rect.left : rect.right - capsule.left);
      }
      const indicatorGap = 6;
      const leadingInset = Math.ceil(occupied + indicatorGap);
      const extra = Math.max(0, leadingInset - inset);
      const label = addressContents.querySelector("#identity-box.extensionPage #identity-icon-label");
      address.toggleAttribute("uc-address-expanded", extra > 0);
      root.style.setProperty("--uc-address-extra", `${extra}px`);
      if (extra) address.style.setProperty("--uc-address-leading-inset", `${leadingInset}px`);
      if (label) {
        const overhead = Math.ceil(occupied + indicatorGap - label.getBoundingClientRect().width);
        address.style.setProperty("--uc-address-label-overhead", `${overhead}px`);
      }
      if (!extra && !label) return;

      // Measure the free space around the address, including native controls
      // outside the customization target, so growth keeps them clickable.
      const middle = (navLeft + navRight) / 2;
      let left = navLeft;
      let right = navRight;
      for (const widget of widgets) {
        const rect = visibleRect(widget);
        if (!rect || widget.localName === "toolbarspring" || getComputedStyle(widget).position === "absolute") continue;
        if (rect.left < middle) {
          left = Math.max(left, rect.right);
        } else {
          right = Math.min(right, rect.left);
        }
      }
      root.style.setProperty("--uc-address-toolbar-width", `${nav.clientWidth}px`);
      root.style.setProperty("--uc-address-left-limit", `${left - navLeft + 8}px`);
      root.style.setProperty("--uc-address-right-limit", `${navRight - right + 8}px`);
    };
    const measure = () => {
      frame = null;
      const buttons = new Set();
      const widgets = Array.from(area.children);
      // Only the controls outside the address and its flexible spaces join the
      // capsules. Native menu and overflow controls sit outside the widget area.
      const separatesGroups = (node) =>
        node.id === "urlbar-container" || (node.localName === "toolbarspring" && visibleRect(node));
      const firstSplit = widgets.findIndex(separatesGroups);
      const lastSplit = widgets.findLastIndex(separatesGroups);
      const customizing = root.hasAttribute("customizing");
      const leading = firstSplit < 0 || customizing ? [] : widgets.slice(0, firstSplit);
      const isHistoryButton = (widget) => widget.id === "back-button" || widget.id === "forward-button";
      const history = leading.filter((widget) => isHistoryButton(widget) && visibleRect(widget));
      const icons = leading.filter((widget) => !isHistoryButton(widget));
      // Keep the history pair beside the icons even when a widget is dropped
      // between its arrows. Firefox retains the saved customization order.
      for (const widget of widgets) {
        widget.toggleAttribute("uc-left-icon-widget", history.length > 0 && icons.includes(widget));
        const index = history.indexOf(widget);
        if (index < 0) {
          widget.removeAttribute("uc-left-history");
        } else {
          widget.setAttribute("uc-left-history", history.length === 1 ? "single" : index === 0 ? "start" : "end");
        }
      }
      const native = Array.from(nav.children);
      const areaIndex = native.indexOf(area);
      const groups = {
        left: native.slice(0, areaIndex).concat(icons),
        right: widgets.slice(lastSplit + 1).concat(native.slice(areaIndex + 1)),
      };
      const navLeft = nav.getBoundingClientRect().left + nav.clientLeft;
      const navRight = navLeft + nav.clientWidth;
      measureAddress(widgets.concat(native.filter((node) => node !== area)), navLeft, navRight);
      for (const [side, candidates] of Object.entries(groups)) {
        let left = Infinity;
        let right = -Infinity;
        for (const widget of customizing ? [] : candidates) {
          if (getComputedStyle(widget).position === "absolute") continue;
          let controls;
          if (widget.localName === "toolbarbutton") {
            controls = [widget];
          } else if (widget.localName === "toolbaritem") {
            controls = widget.querySelectorAll("toolbarbutton");
          } else {
            continue;
          }
          for (const button of controls) {
            const rect = visibleRect(button);
            if (!rect) continue;
            const style = getComputedStyle(button);
            left = Math.min(left, rect.left + (parseFloat(style.paddingLeft) || 0));
            right = Math.max(right, rect.right - (parseFloat(style.paddingRight) || 0));
            buttons.add(button);
          }
        }
        const visible = right > left;
        if (visible) {
          nav.style.setProperty(`--uc-${side}-capsule-left`, `${left - navLeft}px`);
          nav.style.setProperty(`--uc-${side}-capsule-right`, `${navRight - right}px`);
        }
        nav.toggleAttribute(`uc-${side}-capsule`, visible);
      }

      for (const button of marked) {
        if (!buttons.has(button)) button.removeAttribute(buttonMarker);
      }
      for (const button of buttons) {
        if (!marked.has(button)) button.setAttribute(buttonMarker, "");
      }
      marked = buttons;
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure);
    };

    // Direct widget changes cover moves to/from the palette and overflow.
    // Size changes also cover automatic visibility and flexible-space changes.
    const sizes = new ResizeObserver(schedule);
    const changes = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) watch();
      schedule();
    });
    function watch() {
      sizes.disconnect();
      changes.disconnect();
      changes.observe(root, { attributes: true, attributeFilter: ["customizing", "uidensity"] });
      if (addressContents) {
        changes.observe(addressContents, { childList: true });
        for (const item of leadingAddressItems()) sizes.observe(item);
        // The Reader button and the zoom badge each change the reserved inset (--uc-address-inset) when they show or hide.
        for (const id of ["#reader-mode-button", "#urlbar-zoom-button"]) {
          const button = address.querySelector(id);
          if (button) changes.observe(button, { attributes: true, attributeFilter: ["hidden"] });
        }
      }
      for (const parent of [nav, area]) {
        sizes.observe(parent);
        changes.observe(parent, { childList: true });
        for (const widget of parent.children) {
          if (widget === area) continue;
          sizes.observe(widget);
          const hasControls = widget.localName === "toolbaritem" && widget.id !== "urlbar-container";
          changes.observe(widget, { childList: hasControls, attributes: true, attributeFilter: ["hidden", "collapsed"] });
          if (hasControls) {
            for (const button of widget.querySelectorAll("toolbarbutton")) {
              sizes.observe(button);
              changes.observe(button, { attributes: true, attributeFilter: ["hidden", "collapsed"] });
            }
          }
        }
      }
    }
    watch();
    schedule();
    window.addEventListener("unload", () => {
      sizes.disconnect();
      changes.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    }, { once: true });
  } catch (e) {
    console.error("toolbar capsules:", e);
  }
})();

// ---- Tab title faded by mistake ----
// Firefox fades the end of a tab title (textoverflow attribute, mask-image in tabs.css) when the title container overflows; the
// attribute is set and removed by the container's "overflow" / "underflow" events (tab.js: on_overflow / on_underflow), so only when the
// state CHANGES. It can stay set although the title fits easily (seen: "Firefox" with a faded "x" in a very wide pill). The real state
// (text wider than the container by more than 1 px) is recomputed every second and after every animation, tab change or resize. A real
// overflow keeps its fade; pinned tabs (zero-width container) are ignored.
(() => {
  try {
    const fixTitleFade = () => {
      for (const tab of gBrowser.tabs) {
        const container = tab.querySelector(".tab-label-container");
        const label = container && container.querySelector(".tab-label");
        if (!label || tab.hasAttribute("pinned") || !container.clientWidth) {
          continue;
        }
        const overflows = label.scrollWidth - container.clientWidth > 1;
        if (container.hasAttribute("textoverflow") !== overflows) {
          container.toggleAttribute("textoverflow", overflows);
        }
      }
    };
    setInterval(fixTitleFade, 1000);
    gBrowser.tabContainer.addEventListener("transitionend", () => setTimeout(fixTitleFade, 60));
    gBrowser.tabContainer.addEventListener("TabSelect", () => setTimeout(fixTitleFade, 60));
    window.addEventListener("resize", () => setTimeout(fixTitleFade, 200));
  } catch (e) {
    console.error("tab title:", e);
  }
})();

// ---- Zoom control (Ctrl+ / Ctrl- / Ctrl+0): a Safari-style pill at the top centre of the page with
// clickable − and + buttons that zoom the CURRENT tab. Appears when the user changes the zoom, stays while hovered. ----
(() => {
  try {
    const pill = document.createElement("div");
    pill.id = "uc-zoom-indicator";
    const btnOut = document.createElement("button");
    btnOut.id = "uc-zoom-out";
    btnOut.type = "button";
    btnOut.textContent = "\u2212"; // minus sign
    btnOut.setAttribute("title", "Zoom out");
    const label = document.createElement("span");
    label.id = "uc-zoom-label";
    const btnIn = document.createElement("button");
    btnIn.id = "uc-zoom-in";
    btnIn.type = "button";
    btnIn.textContent = "+";
    btnIn.setAttribute("title", "Zoom in");
    pill.append(btnOut, label, btnIn);
    // Tooltips in Firefox's language: the labels of its own View > Zoom menu items (the English above if they cannot be read).
    document.l10n?.formatMessages([{ id: "menu-view-full-zoom-reduce" }, { id: "menu-view-full-zoom-enlarge" }]).then((messages) => {
      messages.forEach((message, i) => {
        const text = message?.attributes?.find((attribute) => attribute.name === "label")?.value;
        if (text) [btnOut, btnIn][i].setAttribute("title", text);
      });
    }, () => {});
    // Every tab has its own .browserContainer: the pill moves into the selected tab's one before showing. Attached once to the first
    // tab's container, it stayed invisible on every other tab and disappeared when that tab was closed.
    const attach = () => {
      const host = gBrowser.selectedBrowser?.closest(".browserContainer");
      if (!host || pill.parentElement === host) return;
      host.appendChild(pill);
      void getComputedStyle(pill).opacity; // styled hidden first, so that showing it still fades in
    };
    attach();
    let hideTimer;
    // Time of the last zoom asked for by the user: zoom commands (keyboard shortcuts, View menu, app menu and toolbar zoom buttons),
    // Ctrl + mouse wheel (DoZoomEnlarge / DoZoomReduce events) and the pill's own buttons. FullZoomChange also fires when switching to a
    // tab with another zoom or opening a page at its site's saved zoom: those only update the label.
    let lastRequest = 0;
    const requested = () => {
      lastRequest = Date.now();
    };
    const setLabel = () => {
      const percent = Math.round(window.ZoomManager.zoom * 100);
      try {
        label.textContent = gNavigatorBundle.getFormattedString("zoom-button.label", [percent]); // same text as Firefox's zoom badge
      } catch (e) {
        label.textContent = percent + "%";
      }
    };
    setLabel();
    const show = () => {
      attach();
      pill.classList.add("show");
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!pill.matches(":hover")) pill.classList.remove("show"); }, 900);
    };
    const zoomBy = (dir) => {
      const browser = gBrowser.selectedBrowser;
      if (!browser) return;
      requested();
      if (dir > 0) FullZoom.enlarge(browser);
      else FullZoom.reduce(browser);
    };
    btnOut.addEventListener("click", (e) => { e.stopPropagation(); zoomBy(-1); });
    btnIn.addEventListener("click", (e) => { e.stopPropagation(); zoomBy(1); });
    // Keep the pill open while hovered so the buttons can be clicked.
    pill.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    pill.addEventListener("mouseleave", () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => pill.classList.remove("show"), 300);
    });
    window.addEventListener("command", (e) => {
      if (/^cmd_fullZoom(Enlarge|Reduce|Reset)$/.test(e.target.id)) requested();
    }, true);
    window.addEventListener("DoZoomEnlarge", requested, true);
    window.addEventListener("DoZoomReduce", requested, true);
    gBrowser.tabContainer.addEventListener("TabSelect", setLabel);
    window.addEventListener("FullZoomChange", () => {
      setLabel();
      if (Date.now() - lastRequest < 1000) show();
    });
    window.addEventListener("unload", () => { clearTimeout(hideTimer); pill.remove(); }, { once: true });
  } catch (e) {
    console.error("zoom control:", e);
  }
})();
