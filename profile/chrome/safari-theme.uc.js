// safari-theme.uc.js: interface script of the "Firefox, Safari style" theme.
//
// Loaded by config.js (AutoConfig, in Firefox's installation folder) into every browser window. Sections:
//  1. Address bar: only the domain is shown when the bar is not in use (like Safari: "mail.google.com" instead of the full address).
//     The real address stays behind: a click in the bar, Ctrl+L or F6 shows the full address again, and copy, reload or bookmarking
//     always use the whole address. It relies on Firefox's native mechanism that shortens the address (removal of "http://", see
//     UrlbarInput.setValue): the reduction to the domain is added on top, reusing its _protocolIsTrimmed / _untrimmedValue flags so
//     that restoring the full address on focus stays Firefox's own.
//  2. Sidebar splitter handle.  3. Page tint.  4. Localised strings.  5. Compact mode.  6. New Tab button.  7. Page menu.  8. Tab-title fade fix.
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
      "vertical-tabs": {
        fr: "Onglets verticaux", en: "Vertical tabs", de: "Vertikale Tabs", es: "Pestañas verticales", it: "Schede verticali",
        pt: "Separadores verticais", nl: "Verticale tabbladen", pl: "Karty pionowe", ru: "Вертикальные вкладки", ja: "垂直タブ",
        ko: "세로 탭", zh: "垂直标签页", ar: "ألسنة عمودية", tr: "Dikey sekmeler", sv: "Vertikala flikar",
      },
      glass: {
        fr: "Verre", en: "Glass", de: "Glas", es: "Cristal", it: "Vetro",
        pt: "Vidro", nl: "Glas", pl: "Szkło", ru: "Стекло", ja: "ガラス",
        ko: "유리", zh: "玻璃", ar: "الزجاج", tr: "Cam", sv: "Glas",
      },
      "glass-clear": {
        fr: "Clair", en: "Clear", de: "Klar", es: "Claro", it: "Chiaro",
        pt: "Claro", nl: "Helder", pl: "Przezroczyste", ru: "Прозрачное", ja: "クリア",
        ko: "투명", zh: "透明", ar: "شفاف", tr: "Şeffaf", sv: "Klart",
      },
      "glass-tinted": {
        fr: "Teinté", en: "Tinted", de: "Getönt", es: "Tintado", it: "Colorato",
        pt: "Tingido", nl: "Getint", pl: "Przyciemnione", ru: "Тонированное", ja: "色合い調整",
        ko: "색조", zh: "着色", ar: "ملوّن", tr: "Renkli", sv: "Tonat",
      },
      "page-menu": {
        fr: "Menu de la page", en: "Page menu", de: "Seitenmenü", es: "Menú de la página", it: "Menu della pagina",
        pt: "Menu da página", nl: "Paginamenu", pl: "Menu strony", ru: "Меню страницы", ja: "ページメニュー",
        ko: "페이지 메뉴", zh: "页面菜单", ar: "قائمة الصفحة", tr: "Sayfa menüsü", sv: "Sidmeny",
      },
      share: {
        fr: "Partager…", en: "Share…", de: "Teilen…", es: "Compartir…", it: "Condividi…",
        pt: "Partilhar…", nl: "Delen…", pl: "Udostępnij…", ru: "Поделиться…", ja: "共有…",
        ko: "공유…", zh: "分享…", ar: "مشاركة…", tr: "Paylaş…", sv: "Dela…",
      },
      "add-bookmark": {
        fr: "Ajouter aux favoris", en: "Add to bookmarks", de: "Zu Lesezeichen hinzufügen", es: "Añadir a marcadores", it: "Aggiungi ai segnalibri",
        pt: "Adicionar aos marcadores", nl: "Aan bladwijzers toevoegen", pl: "Dodaj do zakładek", ru: "Добавить в закладки", ja: "ブックマークに追加",
        ko: "북마크에 추가", zh: "添加到书签", ar: "إضافة إلى العلامات", tr: "Yer imlerine ekle", sv: "Lägg till bokmärke",
      },
      "edit-bookmark": {
        fr: "Modifier le favori", en: "Edit bookmark", de: "Lesezeichen bearbeiten", es: "Editar marcador", it: "Modifica segnalibro",
        pt: "Editar marcador", nl: "Bladwijzer bewerken", pl: "Edytuj zakładkę", ru: "Изменить закладку", ja: "ブックマークを編集",
        ko: "북마크 편집", zh: "编辑书签", ar: "تحرير العلامة", tr: "Yer imini düzenle", sv: "Redigera bokmärke",
      },
      "show-reader": {
        fr: "Afficher le lecteur", en: "Show Reader", de: "Leseansicht öffnen", es: "Mostrar vista de lectura", it: "Mostra modalità lettura",
        pt: "Mostrar vista de leitura", nl: "Lezerweergave tonen", pl: "Pokaż widok czytania", ru: "Режим чтения", ja: "リーダーを表示",
        ko: "읽기 모드 표시", zh: "显示阅读模式", ar: "عرض القارئ", tr: "Okuyucuyu göster", sv: "Visa läsläge",
      },
      zoom: {
        fr: "Zoom", en: "Zoom", de: "Zoom", es: "Zoom", it: "Zoom",
        pt: "Zoom", nl: "Zoomen", pl: "Powiększenie", ru: "Масштаб", ja: "ズーム",
        ko: "확대/축소", zh: "缩放", ar: "التكبير", tr: "Yakınlaştırma", sv: "Zooma",
      },
      find: {
        fr: "Rechercher dans la page", en: "Find in page", de: "Auf der Seite suchen", es: "Buscar en la página", it: "Trova nella pagina",
        pt: "Localizar na página", nl: "Zoeken op pagina", pl: "Znajdź na stronie", ru: "Найти на странице", ja: "ページ内を検索",
        ko: "페이지에서 찾기", zh: "在页面中查找", ar: "بحث في الصفحة", tr: "Sayfada bul", sv: "Sök på sidan",
      },
      screenshot: {
        fr: "Capture d’écran", en: "Screenshot", de: "Bildschirmfoto", es: "Captura de pantalla", it: "Cattura schermata",
        pt: "Captura de ecrã", nl: "Schermafbeelding", pl: "Zrzut ekranu", ru: "Скриншот", ja: "スクリーンショット",
        ko: "스크린샷", zh: "截图", ar: "لقطة شاشة", tr: "Ekran görüntüsü", sv: "Skärmbild",
      },
      extensions: {
        fr: "Extensions", en: "Extensions", de: "Erweiterungen", es: "Extensiones", it: "Estensioni",
        pt: "Extensões", nl: "Extensies", pl: "Rozszerzenia", ru: "Расширения", ja: "拡張機能",
        ko: "확장 기능", zh: "扩展", ar: "الامتدادات", tr: "Uzantılar", sv: "Tillägg",
      },
      permissions: {
        fr: "Autorisations", en: "Permissions", de: "Berechtigungen", es: "Permisos", it: "Permessi",
        pt: "Permissões", nl: "Toestemmingen", pl: "Uprawnienia", ru: "Разрешения", ja: "サイトの許可",
        ko: "권한", zh: "权限", ar: "الأذونات", tr: "İzinler", sv: "Behörigheter",
      },
      "site-security": {
        fr: "Sécurité du site", en: "Site security", de: "Websitesicherheit", es: "Seguridad del sitio", it: "Sicurezza del sito",
        pt: "Segurança do site", nl: "Websitebeveiliging", pl: "Bezpieczeństwo witryny", ru: "Безопасность сайта", ja: "サイトの安全性",
        ko: "사이트 보안", zh: "网站安全", ar: "أمان الموقع", tr: "Site güvenliği", sv: "Webbplatsens säkerhet",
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
    Services.__ucStrings = Object.fromEntries(Object.keys(TRANSLATIONS).map((key) => [key, localised(key)]));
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
    const VERTICAL_PREF = "sidebar.verticalTabs"; // Firefox's own setting: the switch is only a shortcut to it
    const GLASS_PREF = "extensions.uc.glass"; // "tinted" (default) or "clear": background of the address list, of the page menu and of Firefox's menus
    const root = document.documentElement;
    const isActive = () => Services.prefs.getBoolPref(PREF_KEY, false);
    const alwaysShowTabs = () => Services.prefs.getBoolPref(ALWAYS_SHOW_TABS_PREF, false);
    const macOn = () => Services.prefs.getBoolPref(MAC_PREF, false);
    const glass = () => (Services.prefs.getStringPref(GLASS_PREF, "tinted") === "clear" ? "clear" : "tinted");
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
            const verticalSwitch = switchRow(strings["vertical-tabs"] || "Vertical tabs", VERTICAL_PREF);
            const macSwitch = switchRow(strings["mac-buttons"] || "macOS window buttons", MAC_PREF);
            // A row with two choices side by side; returns the [value, button] pairs.
            const choiceRow = (label, className, pref, choices) => {
              const row = make("div", `uc-option ${className}`);
              const text = make("span", "");
              text.textContent = label;
              const segments = make("div", "uc-seg");
              const buttons = choices.map(([value, name]) => {
                const b = make("button", "");
                b.textContent = name;
                b.addEventListener("click", () => {
                  Services.prefs.setStringPref(pref, value);
                  sync();
                });
                segments.appendChild(b);
                return [value, b];
              });
              row.append(text, segments);
              list.appendChild(row);
              return buttons;
            };
            const sides = choiceRow(strings.position || "Position", "uc-side", SIDE_PREF, ["left", "right"].map((side) => [side, strings[side] || side]));
            const glasses = choiceRow(strings.glass || "Glass", "uc-glass", GLASS_PREF, ["clear", "tinted"].map((kind) => [kind, strings["glass-" + kind] || kind]));
            // An open panel keeps the background it was opened with (Windows does not blur it afterwards): reopen it on a change of glass.
            for (const [kind, b] of glasses) {
              b.addEventListener("click", () => {
                if (panel.state !== "open" || kind === panel.ucGlass) {
                  return;
                }
                const focusVisible = b.matches(":focus-visible");
                panel.addEventListener("popuphidden", () => panel.openPopup(button, "after_start"), { once: true });
                panel.addEventListener("popupshown", () => b.focus({ focusVisible }), { once: true });
                panel.hidePopup();
              });
            }
            panel.addEventListener("popupshowing", () => (panel.ucGlass = glass()));
            const sync = () => {
              compactSwitch.checked = isActive();
              tabsSwitch.checked = alwaysShowTabs();
              verticalSwitch.checked = Services.prefs.getBoolPref(VERTICAL_PREF, false);
              macSwitch.checked = macOn();
              panel.toggleAttribute("uc-mac", macOn());
              for (const [buttons, current] of [[sides, macSide()], [glasses, glass()]]) {
                for (const [value, b] of buttons) {
                  b.setAttribute("aria-pressed", String(value === current));
                }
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
        // Reload sits over the address field (not a right-hand button): counting it would squeeze the field against itself.
        if (!/spring|spacer|stop-reload|urlbar/.test(el.id) && r.width > 0 && r.left > window.innerWidth / 2 && r.left < min) {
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
    // the slots of the buttons being moved. Same in a narrow window (half a screen): one row has no room left for the tabs. The
    // preference stays true: compact mode comes back when leaving the mode or widening the window.
    const wide = window.matchMedia("(min-width: 1000px)");
    const apply = () => {
      change(() => {
        if (isActive() && wide.matches && !root.hasAttribute("customizing")) {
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

    const applyGlass = () => root.toggleAttribute("uc-glass-clear", glass() === "clear");
    const glassWatcher = { observe: applyGlass };
    Services.prefs.addObserver(GLASS_PREF, glassWatcher);
    window.addEventListener("unload", () => Services.prefs.removeObserver(GLASS_PREF, glassWatcher), { once: true });
    applyGlass();

    // Side of the sidebar (Firefox's setting): the hairline of the vertical tabs column is on the page side.
    const POSITION_PREF = "sidebar.position_start";
    const applyPosition = () => root.toggleAttribute("uc-sidebar-right", !Services.prefs.getBoolPref(POSITION_PREF, true));
    const positionWatcher = { observe: applyPosition };
    Services.prefs.addObserver(POSITION_PREF, positionWatcher);
    window.addEventListener("unload", () => Services.prefs.removeObserver(POSITION_PREF, positionWatcher), { once: true });
    applyPosition();

    new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["customizing"] });
    wide.addEventListener("change", apply);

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
    // Vertical tabs: Firefox takes the button out of the top bar each time they are switched on (it has its own "+" under the tabs, hidden
    // by userChrome.css) and never puts it back. It is put back at the end of the bar after the switch, only if it was Firefox that removed
    // it: someone who removed the button keeps it that way.
    const VERTICAL_DONE = "extensions.uc.newTabVertical";
    const putBack = () => {
      if (!CustomizableUI.getPlacementOfWidget("new-tab-button")) {
        CustomizableUI.addWidgetToArea("new-tab-button", "nav-bar");
      }
      Services.prefs.setBoolPref(VERTICAL_DONE, true);
    };
    let vertical = CustomizableUI.verticalTabsEnabled;
    let removedByFirefox = false;
    const listener = {
      onWidgetRemoved(id) {
        // Removed while the orientation is changing (the new value is already set, ours is still the old one).
        if (id === "new-tab-button" && CustomizableUI.verticalTabsEnabled !== vertical) {
          removedByFirefox = true;
        }
      },
    };
    const orientation = {
      observe() {
        vertical = CustomizableUI.verticalTabsEnabled;
        if (removedByFirefox) {
          removedByFirefox = false;
          putBack();
        }
      },
    };
    CustomizableUI.addListener(listener);
    Services.obs.addObserver(orientation, "tabstrip-orientation-change");
    window.addEventListener("unload", () => {
      CustomizableUI.removeListener(listener);
      Services.obs.removeObserver(orientation, "tabstrip-orientation-change");
    }, { once: true });
    // Vertical tabs already on before this version of the theme: put the button back once.
    if (vertical && !Services.prefs.getBoolPref(VERTICAL_DONE, false)) {
      putBack();
    }
  } catch (e) {
    console.error("New Tab button (placement):", e);
  }
})();

// ---- Page menu, like Safari: opened by the three lines at the left of the address ----
// The three lines are Firefox's identity (or permissions) button: its click is intercepted before Firefox sees it and opens this menu,
// whose last rows give access to the panels the button used to open. Only on a site's address (uc-centered); everywhere else, and for
// the camera / microphone / screen sharing indicators, the button keeps Firefox's behaviour. An HTML popover in the window (see
// userChrome.css), built once per window; every row calls Firefox's own command.
(() => {
  try {
    const XHTML = "http://www.w3.org/1999/xhtml";
    const SVG = "http://www.w3.org/2000/svg";
    const bar = window.gURLBar;
    const strings = Services.__ucStrings || {};
    const make = (tag, className, text) => {
      const el = document.createElementNS(XHTML, tag);
      if (className) el.className = className;
      if (text) el.textContent = text;
      return el;
    };
    const icon = (d) => {
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      svg.append(path);
      return svg;
    };
    const shortcut = (keyId) => {
      const key = document.getElementById(keyId);
      try {
        return key ? ShortcutUtils.prettifyShortcut(key) : "";
      } catch (e) {
        return "";
      }
    };
    const menu = make("div");
    menu.id = "uc-page-menu";
    menu.setAttribute("popover", "manual");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", strings["page-menu"] || "Page menu");
    const isOpen = () => menu.matches(":popover-open");

    // Which of Firefox's two buttons is shown as the three lines.
    const opener = () => {
      const permission = document.getElementById("identity-permission-box");
      return permission?.getBoundingClientRect().width ? permission : document.getElementById("identity-icon-box");
    };
    let returnFocus = false; // opened with the keyboard: Escape gives the focus back to the button
    const close = () => {
      if (isOpen()) menu.hidePopover();
    };

    const item = (key, d, action, keyId) => {
      const row = make("button", "uc-item");
      row.setAttribute("role", "menuitem");
      const label = make("span", "uc-label", strings[key] || key);
      row.append(icon(d), label);
      const keys = keyId && shortcut(keyId);
      if (keys) row.append(make("span", "uc-key", keys));
      row.addEventListener("click", () => {
        close();
        try {
          action();
        } catch (e) {
          console.error("page menu:", e);
        }
      });
      menu.append(row);
      return { row, label };
    };
    const separator = () => menu.append(make("hr"));

    // Firefox's own click on the button, let through by the interception below.
    let passThrough = false;
    const nativeClick = (id) => {
      passThrough = true;
      try {
        document.getElementById(id).click();
      } finally {
        passThrough = false;
      }
    };

    const share = item("share", "M8 10V2M5.3 4.4 8 1.8l2.7 2.6M5 6.6H3.6v7.6h8.8V6.6H11", () =>
      SharingUtils.shareOnWindows({ contextBrowserToShare: Cu.getWeakReference(gBrowser.selectedBrowser) })
    );
    const bookmark = item("add-bookmark", "M4 2.2h8v11.6L8 10.9l-4 2.9z", () => PlacesCommandHook.bookmarkPage(), "addBookmarkAsKb");
    separator();
    const reader = item("show-reader", "M3 3.2h10M3 6.4h10M3 9.6h10M3 12.8h6", () => document.getElementById("reader-mode-button").click());

    const zoomRow = make("div", "uc-zoom-row");
    zoomRow.setAttribute("role", "group");
    zoomRow.setAttribute("aria-label", strings.zoom || "Zoom");
    const zoomButton = (className, text, action) => {
      const b = make("button", className, text);
      b.setAttribute("role", "menuitem");
      b.addEventListener("click", () => action(gBrowser.selectedBrowser)); // the menu stays open
      return b;
    };
    const zoomValue = zoomButton("uc-zoom-value", "", (browser) => FullZoom.reset(browser));
    const zoomOut = zoomButton("", "\u2212", (browser) => FullZoom.reduce(browser));
    const zoomIn = zoomButton("", "+", (browser) => FullZoom.enlarge(browser));
    // Names already translated by the zoom pill's Firefox strings would need async l10n; the sign and the row's name are enough.
    zoomOut.setAttribute("aria-label", `${strings.zoom || "Zoom"} \u2212`);
    zoomIn.setAttribute("aria-label", `${strings.zoom || "Zoom"} +`);
    zoomRow.append(icon("M7 2.4a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2M10.4 10.4 14 14M5 7h4M7 5v4"), make("span", "uc-label", strings.zoom || "Zoom"), zoomOut, zoomValue, zoomIn);
    menu.append(zoomRow);
    const setZoom = () => {
      const percent = Math.round(window.ZoomManager.zoom * 100);
      try {
        zoomValue.textContent = gNavigatorBundle.getFormattedString("zoom-button.label", [percent]);
      } catch (e) {
        zoomValue.textContent = percent + "%";
      }
    };

    item("find", "M3.4 1.8h6L12.6 5v3M3.4 1.8v12.4H7M9.8 9.2a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4M11.5 13l1.9 1.8", () => gLazyFindCommand("onFindCommand"), "key_find");
    item("screenshot", "M2 5V2.6h2.6M11.4 2.6H14V5M14 11v2.4h-2.6M4.6 13.4H2V11M5 5.6h6v4.8H5z", () => document.getElementById("Browser:Screenshot").doCommand(), "key_screenshot");
    separator();
    item("extensions", "M2 5.5h3.1a1.5 1.5 0 1 1 2.3 0h4v2.6a1.5 1.5 0 1 1 0 2.3v2.8H2z", () => {
      // Very narrow window: the button that anchors the panel is hidden, the extensions page opens instead.
      if (document.getElementById("unified-extensions-button")?.getBoundingClientRect().width) {
        gUnifiedExtensions.togglePanel();
      } else {
        BrowserAddonUI.openAddonsMgr("addons://list/extension");
      }
    });
    const permissions = item("permissions", "M2 4.6h6.2M12 4.6h2M2 11.4h2M7.8 11.4H14M10.1 2.7a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8M5.9 9.5a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8", () => nativeClick("identity-permission-box"));
    item("site-security", "M4 7h8v6.4H4zM5.6 7V5a2.4 2.4 0 0 1 4.8 0v2", () => {
      if (opener().id !== "identity-permission-box") {
        nativeClick("identity-icon-box");
        return;
      }
      // Permissions button shown: the identity button, anchor of the panel, takes its place until the panel closes.
      bar.setAttribute("uc-show-identity", "");
      const restore = (event) => {
        if (event && event.target.localName !== "panel") return;
        window.removeEventListener("popuphidden", restore, true);
        bar.removeAttribute("uc-show-identity");
      };
      window.addEventListener("popuphidden", restore, true);
      nativeClick("identity-icon-box");
      setTimeout(() => { if (!document.querySelector("panel[panelopen]")) restore(); }, 1500); // the panel did not open
    });
    document.getElementById("mainPopupSet").parentNode.append(menu);

    const open = (fromKeyboard) => {
      const browser = gBrowser.selectedBrowser;
      share.row.hidden = AppConstants.platform !== "win" || !BrowserUtils.getShareableURL(browser.currentURI);
      bookmark.label.textContent = BookmarkingUI.star?.hasAttribute("starred") ? strings["edit-bookmark"] || "Edit bookmark" : strings["add-bookmark"] || "Add to bookmarks";
      const readerButton = document.getElementById("reader-mode-button");
      reader.row.disabled = !readerButton || readerButton.hidden;
      permissions.row.hidden = !document.getElementById("identity-permission-box")?.hasAttribute("hasPermissions");
      setZoom();
      bar.view?.close();
      menu.showPopover();
      // Under the field, aligned with its start, kept inside the window.
      const field = bar.getBoundingClientRect();
      const width = menu.offsetWidth;
      const start = window.RTL_UI ? field.right - width : field.left;
      menu.style.left = `${Math.max(8, Math.min(start, window.innerWidth - width - 8))}px`;
      menu.style.top = `${field.bottom + 10}px`;
      menu.scrollTop = 0;
      returnFocus = fromKeyboard;
      if (fromKeyboard) menu.querySelector(".uc-item:not(:disabled, [hidden])")?.focus();
    };

    const inButton = (event) => {
      if (passThrough || !bar.hasAttribute("uc-centered") || !event.target.closest) return false;
      return event.target.closest("#identity-icon-box, #identity-permission-box") && !event.target.closest("#webrtc-sharing-icon");
    };
    const intercept = (event) => {
      const key = event.type === "keypress";
      if (!inButton(event) || (key ? event.key !== "Enter" && event.key !== " " : event.button !== 0)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (isOpen()) close();
      else open(key);
    };
    window.addEventListener("click", intercept, true);
    window.addEventListener("keypress", intercept, true);

    // Closing: a press anywhere else (page included), Escape, another tab, another page, the window losing focus or changing size.
    window.addEventListener("mousedown", (event) => {
      if (isOpen() && !menu.contains(event.target) && !inButton(event)) close();
    }, true);
    window.addEventListener("keydown", (event) => {
      if (!isOpen()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        if (returnFocus) opener()?.focus();
        return;
      }
      const step = { ArrowDown: 1, ArrowUp: -1, Home: "first", End: "last" }[event.key];
      if (!step) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const rows = [...menu.querySelectorAll("button:not(:disabled)")].filter((b) => !b.hidden);
      const at = rows.indexOf(document.activeElement);
      const next = step === "first" ? 0 : step === "last" ? rows.length - 1 : at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length;
      rows[next].focus({ focusVisible: true });
    }, true);
    gBrowser.tabContainer.addEventListener("TabSelect", close);
    const pages = {
      onLocationChange(browser, webProgress) {
        if (webProgress.isTopLevel && browser === gBrowser.selectedBrowser) close();
      },
    };
    gBrowser.addTabsProgressListener(pages);
    window.addEventListener("FullZoomChange", () => { if (isOpen()) setZoom(); });
    window.addEventListener("deactivate", close);
    window.addEventListener("resize", close);
    window.addEventListener("popupshowing", (event) => { if (event.target.localName !== "tooltip") close(); }, true);
    window.addEventListener("unload", () => {
      gBrowser?.removeTabsProgressListener(pages);
      menu.remove();
    }, { once: true });
  } catch (e) {
    console.error("page menu:", e);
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
      address.toggleAttribute("uc-address-expanded", extra > 0);
      root.style.setProperty("--uc-address-extra", `${extra}px`);
      if (extra) address.style.setProperty("--uc-address-leading-inset", `${leadingInset}px`);
      if (!extra) return;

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
