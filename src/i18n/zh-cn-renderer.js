(function __agyZhCnRendererBundle(EMBEDDED_DICT) {
  "use strict";

  if (typeof window === "undefined" || window.__AGY_ZH_CN_RENDERER_INSTALLED__) {
    return;
  }
  window.__AGY_ZH_CN_RENDERER_INSTALLED__ = true;

  try {
    const electron = require("electron");
    const ipcRenderer = electron && electron.ipcRenderer;

    const IPC_GET_INIT_STATE = "agy-zh-cn:get-init-state";
    const IPC_SET_LOCALE = "agy-zh-cn:set-locale";
    const IPC_LOCALE_CHANGED = "agy-zh-cn:locale-changed";
    const SETTINGS_CARD_ATTR = "data-agy-i18n-settings-card";
    const SUPPORTED_LOCALES = ["zh-CN", "en-US"];

    // -------------------------------------------------------------------------
    // Embedded Sandbox-Safe Translator (zero Node fs/os/path dependencies)
    // -------------------------------------------------------------------------
    let currentLocale = "zh-CN";
    const exactMap = new Map(Object.entries((EMBEDDED_DICT && EMBEDDED_DICT.exact) || {}));
    const compiledPatterns = ((EMBEDDED_DICT && EMBEDDED_DICT.patterns) || []).map((entry) => ({
      regex: new RegExp(entry.match),
      replace: entry.replace,
    }));

    // Sync initial locale & optional ~/.antigravity-zh-cn-override.json from main process
    try {
      if (ipcRenderer && typeof ipcRenderer.sendSync === "function") {
        const initState = ipcRenderer.sendSync(IPC_GET_INIT_STATE);
        if (initState && typeof initState === "object") {
          if (SUPPORTED_LOCALES.includes(initState.locale)) {
            currentLocale = initState.locale;
          }
          const userDict = initState.overrides;
          if (userDict && typeof userDict.exact === "object") {
            for (const [k, v] of Object.entries(userDict.exact)) {
              if (typeof v === "string") exactMap.set(k, v);
            }
          }
          if (userDict && Array.isArray(userDict.patterns)) {
            for (const entry of userDict.patterns) {
              if (entry && typeof entry.match === "string" && typeof entry.replace === "string") {
                compiledPatterns.unshift({
                  regex: new RegExp(entry.match),
                  replace: entry.replace,
                });
              }
            }
          }
        }
      }
    } catch {
      // Fallback to default zh-CN if IPC unavailable
    }

    function getLocale() {
      return currentLocale;
    }

    function isZhEnabled() {
      return currentLocale === "zh-CN";
    }

    function hasLatinLetters(str) {
      return /[A-Za-z]/.test(str);
    }

    function isSkippableString(trimmed) {
      if (!trimmed || trimmed.length > 600) return true;
      if (!hasLatinLetters(trimmed)) return true;
      if (/^(https?:\/\/|file:\/\/|mailto:|\/[A-Za-z0-9._-]+|[A-Za-z]:\\|--?[a-z0-9-]+)/i.test(trimmed)) {
        return true;
      }
      return false;
    }

    function translateCore(trimmed, depth) {
      if (exactMap.has(trimmed)) return exactMap.get(trimmed);
      if (trimmed.endsWith("...") && exactMap.has(trimmed.slice(0, -3))) {
        return exactMap.get(trimmed.slice(0, -3)) + "...";
      }
      if (trimmed.endsWith("…") && exactMap.has(trimmed.slice(0, -1))) {
        return exactMap.get(trimmed.slice(0, -1)) + "…";
      }
      if (trimmed.endsWith(":") && exactMap.has(trimmed.slice(0, -1))) {
        return exactMap.get(trimmed.slice(0, -1)) + "：";
      }
      for (let i = 0; i < compiledPatterns.length; i++) {
        const { regex, replace } = compiledPatterns[i];
        const match = trimmed.match(regex);
        if (match) {
          let result = replace;
          for (let g = 1; g < match.length; g++) {
            let groupVal = match[g] || "";
            if (
              depth < 1 &&
              groupVal &&
              hasLatinLetters(groupVal) &&
              /(?:\bago\b|\bseconds?\b|\bminutes?\b|\bhours?\b|\bdays?\b|\bweeks?\b|\bmonths?\b|\byears?\b)/i.test(
                groupVal
              )
            ) {
              const nested = translateCore(groupVal.trim(), depth + 1);
              if (nested !== null) groupVal = nested;
            }
            result = result.replaceAll("$" + g, groupVal);
          }
          return result;
        }
      }
      return null;
    }

    function translateText(raw) {
      if (!isZhEnabled()) return raw;
      if (typeof raw !== "string") return raw;
      const trimmed = raw.trim();
      if (exactMap.has(trimmed)) {
        const leading = raw.match(/^\s*/)[0];
        const trailing = raw.match(/\s*$/)[0];
        return leading + exactMap.get(trimmed) + trailing;
      }
      if (isSkippableString(trimmed)) return raw;
      const translated = translateCore(trimmed, 0);
      if (translated === null) return raw;
      const leading = raw.match(/^\s*/)[0];
      const trailing = raw.match(/\s*$/)[0];
      return leading + translated + trailing;
    }

    // -------------------------------------------------------------------------
    // DOM Translation Engine
    // -------------------------------------------------------------------------
    const SKIP_TAGS = new Set([
      "SCRIPT",
      "STYLE",
      "NOSCRIPT",
      "TEXTAREA",
      "CODE",
      "PRE",
      "KBD",
      "SAMP",
      "VAR",
      "SVG",
      "MATH",
      "CANVAS",
      "IFRAME",
      "WEBVIEW",
    ]);

    const SKIP_SELECTOR = [
      "[contenteditable='true']",
      "[contenteditable='']",
      "[data-i18n-skip]",
      ".monaco-editor",
      ".xterm",
      ".cm-editor",
      ".katex",
      ".hljs",
      ".shiki",
      ".markdown-body",
      ".prose",
    ].join(",");

    const TRANSLATABLE_ATTRS = [
      "placeholder",
      "title",
      "aria-label",
      "data-tooltip",
      "data-tip",
    ];

    const originalTextMap = new WeakMap();
    const originalAttrMap = new WeakMap();
    const originalInputValueMap = new WeakMap();
    const multiTextStateMap = new WeakMap();
    let originalDocumentTitle = null;

    const untranslatedSeen = new Set();
    let isTranslating = false;
    let rafScheduled = false;
    const pendingRoots = new Set();

    function isDebugEnabled() {
      try {
        return window.localStorage && window.localStorage.getItem("agy_zh_cn_debug") === "1";
      } catch {
        return false;
      }
    }

    function shouldSkipElement(el) {
      if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (typeof el.closest === "function" && el.closest(SKIP_SELECTOR)) return true;
      return false;
    }

    function translateTextNode(node) {
      if (!node || node.nodeType !== Node.TEXT_NODE) return;
      const parent = node.parentElement;
      if (!parent || shouldSkipElement(parent)) return;

      if (!isZhEnabled()) {
        if (originalTextMap.has(node)) {
          const orig = originalTextMap.get(node);
          if (node.nodeValue !== orig) node.nodeValue = orig;
        }
        return;
      }

      const current = node.nodeValue;
      if (!current || !/[A-Za-z]/.test(current)) return;

      const translated = translateText(current);
      if (translated !== current) {
        if (!originalTextMap.has(node)) {
          originalTextMap.set(node, current);
        }
        node.nodeValue = translated;
      } else if (isDebugEnabled()) {
        const trimmed = current.trim();
        if (trimmed.length >= 2 && trimmed.length <= 80 && !untranslatedSeen.has(trimmed)) {
          untranslatedSeen.add(trimmed);
          console.debug("[agy-zh-cn untranslated]", trimmed);
        }
      }
    }

    function translateElementAttributes(el) {
      if (!el || el.nodeType !== Node.ELEMENT_NODE || shouldSkipElement(el)) return;

      if (!isZhEnabled()) {
        const savedAttrs = originalAttrMap.get(el);
        if (savedAttrs) {
          for (const [attr, origVal] of Object.entries(savedAttrs)) {
            if (el.getAttribute(attr) !== origVal) {
              el.setAttribute(attr, origVal);
            }
          }
        }
        if (originalInputValueMap.has(el)) {
          const origInput = originalInputValueMap.get(el);
          if (el.value !== origInput) el.value = origInput;
        }
        return;
      }

      for (let i = 0; i < TRANSLATABLE_ATTRS.length; i++) {
        const attr = TRANSLATABLE_ATTRS[i];
        if (!el.hasAttribute(attr)) continue;
        const val = el.getAttribute(attr);
        if (!val || !/[A-Za-z]/.test(val)) continue;
        const translated = translateText(val);
        if (translated !== val) {
          let saved = originalAttrMap.get(el);
          if (!saved) {
            saved = {};
            originalAttrMap.set(el, saved);
          }
          if (!(attr in saved)) saved[attr] = val;
          el.setAttribute(attr, translated);
        }
      }

      if (
        el.tagName === "INPUT" &&
        (el.type === "button" || el.type === "submit" || el.type === "reset") &&
        typeof el.value === "string" &&
        /[A-Za-z]/.test(el.value)
      ) {
        const translated = translateText(el.value);
        if (translated !== el.value) {
          if (!originalInputValueMap.has(el)) {
            originalInputValueMap.set(el, el.value);
          }
          el.value = translated;
        }
      }
    }

    /**
     * React-safe coalescing for pure-text leaf elements with multiple adjacent TEXT_NODEs,
     * e.g. <span>{q} / {d} tokens ({pct}%)</span> or <button>Show {n} breakdown</button>.
     * Keeps every Text node attached to its parent (preserving React fiber references)
     * by putting the full translation into textNodes[0] and "" into textNodes[1..k].
     */
    function translateMultiTextLeafElement(el) {
      if (!el || el.nodeType !== Node.ELEMENT_NODE || el.childElementCount !== 0) return false;
      if (shouldSkipElement(el)) return false;

      const textNodes = [];
      for (let i = 0; i < el.childNodes.length; i++) {
        if (el.childNodes[i].nodeType === Node.TEXT_NODE) {
          textNodes.push(el.childNodes[i]);
        }
      }
      if (textNodes.length < 2) return false;

      let state = multiTextStateMap.get(el);
      if (
        !state ||
        state.nodes.length !== textNodes.length ||
        state.nodes.some((n, idx) => n !== textNodes[idx])
      ) {
        state = {
          nodes: textNodes,
          origValues: textNodes.map((n) => n.nodeValue || ""),
          lastTranslated: null,
        };
        multiTextStateMap.set(el, state);
      } else {
        // Detect if React updated any individual text node since our last pass
        if (state.lastTranslated !== null) {
          if (textNodes[0].nodeValue !== state.lastTranslated) {
            state.origValues[0] = textNodes[0].nodeValue || "";
          }
          for (let i = 1; i < textNodes.length; i++) {
            if (textNodes[i].nodeValue !== "") {
              state.origValues[i] = textNodes[i].nodeValue || "";
            }
          }
        } else {
          for (let i = 0; i < textNodes.length; i++) {
            state.origValues[i] = textNodes[i].nodeValue || "";
          }
        }
      }

      if (!isZhEnabled()) {
        if (state.lastTranslated !== null) {
          for (let i = 0; i < textNodes.length; i++) {
            if (textNodes[i].nodeValue !== state.origValues[i]) {
              textNodes[i].nodeValue = state.origValues[i];
            }
          }
          state.lastTranslated = null;
        }
        return true;
      }

      const combinedOrig = state.origValues.join("");
      if (!combinedOrig || !/[A-Za-z]/.test(combinedOrig)) return false;

      const translated = translateText(combinedOrig);
      if (translated !== combinedOrig) {
        if (textNodes[0].nodeValue !== translated) {
          textNodes[0].nodeValue = translated;
        }
        for (let i = 1; i < textNodes.length; i++) {
          if (textNodes[i].nodeValue !== "") {
            textNodes[i].nodeValue = "";
          }
        }
        state.lastTranslated = translated;
        return true;
      }
      return false;
    }

    function translateSubtree(root) {
      if (!root) return;
      if (root.nodeType === Node.TEXT_NODE) {
        if (root.parentElement && translateMultiTextLeafElement(root.parentElement)) {
          return;
        }
        translateTextNode(root);
        return;
      }
      if (root.nodeType === Node.ELEMENT_NODE) {
        if (shouldSkipElement(root)) return;
        translateElementAttributes(root);
        if (translateMultiTextLeafElement(root)) return;
      }

      const doc = root.ownerDocument || document;
      if (!doc || typeof doc.createTreeWalker !== "function") return;

      if (typeof root.querySelectorAll === "function") {
        const attrSelector =
          "[placeholder],[title],[aria-label],[data-tooltip],[data-tip],input[type='button'],input[type='submit'],input[type='reset']";
        const attrEls = root.querySelectorAll(attrSelector);
        for (let i = 0; i < attrEls.length; i++) {
          translateElementAttributes(attrEls[i]);
        }
      }

      const handledParents = new WeakSet();
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent || SKIP_TAGS.has(parent.tagName)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.childElementCount === 0 && parent.childNodes.length > 1) {
            return NodeFilter.FILTER_ACCEPT;
          }
          if (isZhEnabled() && (!node.nodeValue || !/[A-Za-z]/.test(node.nodeValue))) {
            return NodeFilter.FILTER_SKIP;
          }
          if (!isZhEnabled() && !originalTextMap.has(node)) {
            return NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });

      let currentNode = walker.nextNode();
      while (currentNode) {
        const parent = currentNode.parentElement;
        if (parent && parent.childElementCount === 0 && parent.childNodes.length > 1) {
          if (!handledParents.has(parent)) {
            handledParents.add(parent);
            if (!translateMultiTextLeafElement(parent)) {
              translateTextNode(currentNode);
            }
          }
        } else {
          translateTextNode(currentNode);
        }
        currentNode = walker.nextNode();
      }
    }

    function translateDocumentTitle() {
      if (typeof document.title !== "string") return;
      if (!isZhEnabled()) {
        if (originalDocumentTitle !== null && document.title !== originalDocumentTitle) {
          document.title = originalDocumentTitle;
        }
        return;
      }
      if (/[A-Za-z]/.test(document.title)) {
        const translated = translateText(document.title);
        if (translated !== document.title) {
          if (originalDocumentTitle === null) originalDocumentTitle = document.title;
          document.title = translated;
        }
      }
    }

    // -------------------------------------------------------------------------
    // Settings UI Language Switcher Injection
    // -------------------------------------------------------------------------
    function updateSettingsCardLabels(card) {
      if (!card) return;
      const zh = isZhEnabled();
      const titleEl = card.querySelector("[data-agy-role='title']");
      const descEl = card.querySelector("[data-agy-role='desc']");
      const selectEl = card.querySelector("select");

      if (titleEl) titleEl.textContent = zh ? "显示语言 (Language)" : "Display Language (显示语言)";
      if (descEl) {
        descEl.textContent = zh
          ? "切换 Antigravity 界面语言（立即生效，并同步顶部菜单栏）"
          : "Switch Antigravity interface language (applies immediately and syncs menu bar)";
      }
      if (selectEl && selectEl.value !== getLocale()) {
        selectEl.value = getLocale();
      }
    }

    function applyLocaleChange(nextLocale, notifyMain) {
      if (!SUPPORTED_LOCALES.includes(nextLocale)) return;
      currentLocale = nextLocale;
      if (document.documentElement) {
        document.documentElement.setAttribute("lang", nextLocale);
      }

      isTranslating = true;
      try {
        translateDocumentTitle();
        translateSubtree(document.body || document.documentElement);
        const cards = document.querySelectorAll("[" + SETTINGS_CARD_ATTR + "]");
        for (let i = 0; i < cards.length; i++) {
          updateSettingsCardLabels(cards[i]);
        }
      } finally {
        isTranslating = false;
      }

      if (notifyMain && ipcRenderer && typeof ipcRenderer.invoke === "function") {
        ipcRenderer.invoke(IPC_SET_LOCALE, nextLocale).catch(() => {});
      }
    }

    function createLanguageSettingsCard() {
      const card = document.createElement("div");
      card.setAttribute(SETTINGS_CARD_ATTR, "1");
      card.setAttribute("data-i18n-skip", "1");
      card.style.cssText = [
        "display: flex",
        "align-items: center",
        "justify-content: space-between",
        "gap: 16px",
        "padding: 12px 16px",
        "margin: 44px 32px 0 32px",
        "border-radius: 10px",
        "border: 1px solid rgba(255, 255, 255, 0.12)",
        "background: rgba(128, 128, 128, 0.12)",
        "color: inherit",
        "box-sizing: border-box",
        "width: auto",
      ].join("; ");

      const left = document.createElement("div");
      left.style.cssText = "display: flex; flex-direction: column; gap: 3px; min-width: 0;";

      const title = document.createElement("div");
      title.setAttribute("data-agy-role", "title");
      title.style.cssText = "font-size: 13px; font-weight: 600; line-height: 1.4;";

      const desc = document.createElement("div");
      desc.setAttribute("data-agy-role", "desc");
      desc.style.cssText = "font-size: 12px; opacity: 0.68; line-height: 1.4;";

      left.appendChild(title);
      left.appendChild(desc);

      const select = document.createElement("select");
      select.setAttribute("aria-label", "Display Language / 显示语言");
      select.style.cssText = [
        "flex-shrink: 0",
        "padding: 6px 10px",
        "font-size: 13px",
        "border-radius: 6px",
        "border: 1px solid rgba(255, 255, 255, 0.18)",
        "background: rgba(128, 128, 128, 0.18)",
        "color: inherit",
        "cursor: pointer",
        "outline: none",
      ].join("; ");

      const optZh = document.createElement("option");
      optZh.value = "zh-CN";
      optZh.textContent = "简体中文 (zh-CN)";

      const optEn = document.createElement("option");
      optEn.value = "en-US";
      optEn.textContent = "English (en-US)";

      select.appendChild(optZh);
      select.appendChild(optEn);
      select.value = getLocale();

      select.addEventListener("change", () => {
        applyLocaleChange(select.value, true);
      });

      card.appendChild(left);
      card.appendChild(select);
      updateSettingsCardLabels(card);
      return card;
    }

    const SETTINGS_CUE_PATTERNS = [
      /\bTheme\b|主题/,
      /\bAppearance\b|外观/,
      /\bGeneral\b|通用/,
      /\bApplication\b|应用程序/,
      /\bNotifications?\b|通知/,
      /\bShortcuts?\b|快捷键/,
      /\bModels?\b|模型/,
      /\bBrowser\b|浏览器/,
      /\bContrast\b|对比度/,
      /\bFont\b|字体/,
      /\bDark Theme\b|深色主题/,
      /\bSearch settings\b|搜索设置/,
    ];

    function countSettingsCues(text) {
      if (!text) return 0;
      let count = 0;
      for (let i = 0; i < SETTINGS_CUE_PATTERNS.length; i++) {
        if (SETTINGS_CUE_PATTERNS[i].test(text)) count++;
      }
      return count;
    }

    function isVisibleElement(el) {
      if (!el || !el.isConnected) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    function findBestContentPane(root) {
      if (!root) return null;
      const rootRect = root.getBoundingClientRect();
      const candidates = root.querySelectorAll("main, section, [role='tabpanel'], div");
      let best = null;
      let bestScore = -1;

      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (!isVisibleElement(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 280 || rect.height < 160) continue;
        const style = window.getComputedStyle(el);
        if (style.display === "flex" && style.flexDirection === "row") continue;

        const isScrollable =
          style.overflowY === "auto" ||
          style.overflowY === "scroll" ||
          el.scrollHeight > el.clientHeight + 10;

        let score = 0;
        if (el.tagName === "MAIN" || el.getAttribute("role") === "tabpanel") score += 40;
        if (isScrollable) score += 30;
        if (rect.left > rootRect.left + 120) score += 25;
        if (rect.width >= rootRect.width * 0.45 && rect.width <= rootRect.width * 0.92) score += 15;
        if (countSettingsCues(el.textContent || "") >= 2) score += 20;

        if (score > bestScore) {
          bestScore = score;
          best = el;
        }
      }
      return best || root;
    }

    const SECTION_TITLES = new Set([
      "General",
      "通用",
      "Appearance",
      "外观",
      "Application",
      "应用程序",
    ]);

    function maybeInjectSettingsLanguageControl() {
      if (!document.body) return;

      const existing = document.querySelector("[" + SETTINGS_CARD_ATTR + "]");
      if (existing && existing.isConnected && isVisibleElement(existing)) {
        updateSettingsCardLabels(existing);
        return;
      }
      if (existing && !isVisibleElement(existing)) {
        existing.remove();
      }

      // Strategy 1: Open Settings modal / dialog ([role="dialog"] or [aria-modal="true"])
      const dialogs = document.querySelectorAll("[role='dialog'], [aria-modal='true']");
      for (let i = 0; i < dialogs.length; i++) {
        const dlg = dialogs[i];
        if (!isVisibleElement(dlg)) continue;
        const text = dlg.textContent || "";
        if (countSettingsCues(text) >= 3) {
          const pane = findBestContentPane(dlg);
          if (pane) {
            const card = createLanguageSettingsCard();
            pane.insertBefore(card, pane.firstChild);
            return;
          }
        }
      }

      // Strategy 2: Match Settings right-pane heading ("Appearance"/"外观", "General"/"通用", "Application"/"应用程序")
      const nodes = document.querySelectorAll("h1, h2, h3, h4, [role='heading'], div, span");
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (el.children.length > 0) continue;
        const text = (el.textContent || "").trim();
        if (!text || text.length > 20 || !SECTION_TITLES.has(text)) continue;
        if (!isVisibleElement(el)) continue;
        if (el.closest("nav, aside, [role='tablist'], button, a")) continue;

        const container =
          el.closest("[role='dialog'], [role='tabpanel'], main, section") ||
          el.parentElement?.parentElement;
        if (!container || !isVisibleElement(container)) continue;
        if (container.getBoundingClientRect().width < 320) continue;

        if (countSettingsCues(container.textContent || "") >= 2) {
          const card = createLanguageSettingsCard();
          const anchor =
            el.parentElement && el.parentElement.children.length <= 2 && el.parentElement.parentElement
              ? el.parentElement
              : el;
          if (anchor.parentElement) {
            anchor.parentElement.insertBefore(card, anchor.nextSibling);
            return;
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // MutationObserver & Lifecycle
    // -------------------------------------------------------------------------
    function flushPending() {
      rafScheduled = false;
      if (isTranslating) return;
      isTranslating = true;
      try {
        translateDocumentTitle();
        for (const root of pendingRoots) {
          if (root && root.isConnected !== false) {
            translateSubtree(root);
          }
        }
        pendingRoots.clear();
        maybeInjectSettingsLanguageControl();
      } finally {
        isTranslating = false;
      }
    }

    function scheduleTranslation(node) {
      if (!node) return;
      pendingRoots.add(node);
      if (!rafScheduled) {
        rafScheduled = true;
        window.requestAnimationFrame(flushPending);
      }
    }

    function startObserver() {
      if (!document.documentElement) return;
      document.documentElement.setAttribute("lang", getLocale());

      isTranslating = true;
      try {
        translateDocumentTitle();
        translateSubtree(document.body || document.documentElement);
        maybeInjectSettingsLanguageControl();
      } finally {
        isTranslating = false;
      }

      const observer = new MutationObserver((mutations) => {
        if (isTranslating) return;
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (m.type === "characterData") {
            scheduleTranslation(m.target);
          } else if (m.type === "attributes") {
            if (m.target && m.target.nodeType === Node.ELEMENT_NODE) {
              isTranslating = true;
              try {
                translateElementAttributes(m.target);
              } finally {
                isTranslating = false;
              }
            }
          } else if (m.type === "childList") {
            for (let j = 0; j < m.addedNodes.length; j++) {
              scheduleTranslation(m.addedNodes[j]);
            }
          }
        }
      });

      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: TRANSLATABLE_ATTRS,
      });

      document.addEventListener(
        "click",
        () => {
          setTimeout(() => {
            if (!isTranslating) {
              isTranslating = true;
              try {
                maybeInjectSettingsLanguageControl();
              } finally {
                isTranslating = false;
              }
            }
          }, 150);
          setTimeout(() => {
            if (!isTranslating) {
              isTranslating = true;
              try {
                maybeInjectSettingsLanguageControl();
              } finally {
                isTranslating = false;
              }
            }
          }, 450);
        },
        true
      );

      window.setInterval(() => {
        if (isTranslating) return;
        isTranslating = true;
        try {
          maybeInjectSettingsLanguageControl();
        } finally {
          isTranslating = false;
        }
      }, 1000);

      if (ipcRenderer && typeof ipcRenderer.on === "function") {
        ipcRenderer.on(IPC_LOCALE_CHANGED, (_event, nextLocale) => {
          if (nextLocale && nextLocale !== getLocale()) {
            applyLocaleChange(nextLocale, false);
          }
        });
      }
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", startObserver, { once: true });
    } else {
      startObserver();
    }
  } catch (err) {
    console.warn("[antigravity-zh-cn] Failed to initialize renderer localization:", err);
  }
})(__AGY_ZH_CN_DICT__);
