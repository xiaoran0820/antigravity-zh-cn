"use strict";

/**
 * Antigravity Simplified Chinese (zh-CN) Localization — Electron Main Process Hook
 *
 * Features:
 *  - Respects persisted locale (~/.antigravity-zh-cn-config.json: "zh-CN" | "en-US")
 *  - Reversible native menu translation (supports instant zh-CN <-> en-US switching)
 *  - Adds a native "语言 / Language" submenu in the View / 视图 menu
 *  - IPC handlers ("agy-zh-cn:get-locale", "agy-zh-cn:set-locale") to sync Settings UI <-> Main process
 *  - Translates native Electron dialogs and Tray tooltips/menus
 */

if (!globalThis.__AGY_ZH_CN_MAIN_INSTALLED__) {
  globalThis.__AGY_ZH_CN_MAIN_INSTALLED__ = true;

  try {
    const electron = require("electron");
    const {
      translateText,
      translateRole,
      getLocale,
      setLocale,
      isZhEnabled,
      getUserOverrides,
    } = require("./translator");

    const IPC_GET_INIT_STATE = "agy-zh-cn:get-init-state";
    const IPC_GET_LOCALE = "agy-zh-cn:get-locale";
    const IPC_SET_LOCALE = "agy-zh-cn:set-locale";
    const IPC_LOCALE_CHANGED = "agy-zh-cn:locale-changed";
    const LANGUAGE_SUBMENU_ID = "__agy_zh_cn_language_submenu__";

    // 1. Force Chromium UI locale when Simplified Chinese is active
    try {
      if (isZhEnabled() && electron.app && electron.app.commandLine) {
        electron.app.commandLine.appendSwitch("lang", "zh-CN");
      }
    } catch {
      // Ignore if app is not ready or switch cannot be appended
    }

    const RESERVED_TOP_LEVEL = new Set(["File", "Edit", "View", "Window", "Help"]);
    const originalItemState = new WeakMap();
    let currentAppMenu = null;
    let origSetApplicationMenu = null;

    function recordOriginalItem(item) {
      if (!originalItemState.has(item)) {
        originalItemState.set(item, {
          label: item.label,
          sublabel: item.sublabel,
          toolTip: item.toolTip,
          role: item.role,
        });
      }
      return originalItemState.get(item);
    }

    function applyLocaleToMenuInstance(menu) {
      if (!menu || !Array.isArray(menu.items)) return;
      const zh = isZhEnabled();

      for (const item of menu.items) {
        try {
          if (item.id === LANGUAGE_SUBMENU_ID) {
            item.label = zh ? "语言 (Language)" : "Language (语言)";
            if (item.submenu && Array.isArray(item.submenu.items)) {
              for (const sub of item.submenu.items) {
                if (sub.id === "__agy_locale_zh__") sub.checked = zh;
                if (sub.id === "__agy_locale_en__") sub.checked = !zh;
              }
            }
            continue;
          }

          const orig = recordOriginalItem(item);
          if (zh) {
            if (typeof orig.label === "string" && orig.label) {
              const next = translateText(orig.label);
              if (next !== item.label) item.label = next;
            } else if (typeof orig.role === "string" && orig.role) {
              const roleLabel = translateRole(orig.role);
              if (roleLabel) item.label = roleLabel;
            }
            if (typeof orig.sublabel === "string" && orig.sublabel) {
              item.sublabel = translateText(orig.sublabel);
            }
            if (typeof orig.toolTip === "string" && orig.toolTip) {
              item.toolTip = translateText(orig.toolTip);
            }
          } else {
            if (typeof orig.label === "string" && item.label !== orig.label) {
              item.label = orig.label;
            }
            if (typeof orig.sublabel === "string") {
              item.sublabel = orig.sublabel;
            }
            if (typeof orig.toolTip === "string") {
              item.toolTip = orig.toolTip;
            }
          }

          if (item.submenu) {
            applyLocaleToMenuInstance(item.submenu);
          }
        } catch {
          // Some native macOS menu items may have read-only properties
        }
      }
    }

    function broadcastLocaleChange(locale) {
      try {
        if (electron.webContents && typeof electron.webContents.getAllWebContents === "function") {
          for (const wc of electron.webContents.getAllWebContents()) {
            if (wc && !wc.isDestroyed()) {
              wc.send(IPC_LOCALE_CHANGED, locale);
            }
          }
        }
      } catch {
        // Ignore broadcast errors
      }
    }

    function switchLocale(nextLocale) {
      const updated = setLocale(nextLocale, true);
      if (currentAppMenu && origSetApplicationMenu) {
        applyLocaleToMenuInstance(currentAppMenu);
        try {
          origSetApplicationMenu(currentAppMenu);
        } catch {
          // Ignore menu refresh errors
        }
      }
      broadcastLocaleChange(updated);
      return updated;
    }

    function ensureLanguageSubmenu(menu) {
      if (!menu || !Array.isArray(menu.items) || !electron.MenuItem || !electron.Menu) return;

      // Avoid adding duplicate language submenus
      for (const top of menu.items) {
        if (top.submenu && Array.isArray(top.submenu.items)) {
          if (top.submenu.items.some((sub) => sub.id === LANGUAGE_SUBMENU_ID)) {
            return;
          }
        }
      }

      // Attach to View / 视图 menu (or fallback to first non-app submenu)
      const viewItem =
        menu.items.find((item) => {
          const orig = originalItemState.get(item);
          const lbl = (orig && orig.label) || item.label || "";
          const role = String(item.role || "").toLowerCase();
          return lbl === "View" || lbl === "视图" || role === "viewmenu";
        }) || menu.items.find((item, idx) => idx > 0 && item.submenu);
      const target = viewItem && viewItem.submenu ? viewItem.submenu : null;
      if (!target) return;

      try {
        target.append(new electron.MenuItem({ type: "separator" }));
        target.append(
          new electron.MenuItem({
            id: LANGUAGE_SUBMENU_ID,
            label: isZhEnabled() ? "语言 (Language)" : "Language (语言)",
            submenu: electron.Menu.buildFromTemplate([
              {
                id: "__agy_locale_zh__",
                label: "简体中文 (zh-CN)",
                type: "radio",
                checked: isZhEnabled(),
                click: () => switchLocale("zh-CN"),
              },
              {
                id: "__agy_locale_en__",
                label: "English (en-US)",
                type: "radio",
                checked: !isZhEnabled(),
                click: () => switchLocale("en-US"),
              },
            ]),
          })
        );
      } catch {
        // Ignore if MenuItem construction fails in headless/test environments
      }
    }

    // 2. Hook Menu.setApplicationMenu & Menu.prototype.popup
    if (electron.Menu) {
      origSetApplicationMenu = electron.Menu.setApplicationMenu.bind(electron.Menu);
      electron.Menu.setApplicationMenu = function patchedSetApplicationMenu(menu) {
        currentAppMenu = menu;
        if (menu) {
          ensureLanguageSubmenu(menu);
          applyLocaleToMenuInstance(menu);
        }
        return origSetApplicationMenu(menu);
      };

      if (electron.Menu.prototype && typeof electron.Menu.prototype.popup === "function") {
        const origPopup = electron.Menu.prototype.popup;
        electron.Menu.prototype.popup = function patchedPopup(...args) {
          applyLocaleToMenuInstance(this);
          return origPopup.apply(this, args);
        };
      }
    }

    // 3. Hook Tray tooltips and context menus
    if (electron.Tray && electron.Tray.prototype) {
      const origSetToolTip = electron.Tray.prototype.setToolTip;
      if (typeof origSetToolTip === "function") {
        electron.Tray.prototype.setToolTip = function patchedSetToolTip(toolTip) {
          return origSetToolTip.call(this, translateText(toolTip));
        };
      }
      const origSetContextMenu = electron.Tray.prototype.setContextMenu;
      if (typeof origSetContextMenu === "function") {
        electron.Tray.prototype.setContextMenu = function patchedSetContextMenu(menu) {
          if (menu) applyLocaleToMenuInstance(menu);
          return origSetContextMenu.call(this, menu);
        };
      }
    }

    // 4. Hook native Dialogs
    function translateDialogOptions(opts) {
      if (!opts || typeof opts !== "object" || !isZhEnabled()) return opts;
      const next = { ...opts };
      for (const field of ["title", "message", "detail", "checkboxLabel", "buttonLabel"]) {
        if (typeof next[field] === "string") {
          next[field] = translateText(next[field]);
        }
      }
      if (Array.isArray(next.buttons)) {
        next.buttons = next.buttons.map((btn) => (typeof btn === "string" ? translateText(btn) : btn));
      }
      return next;
    }

    if (electron.dialog) {
      for (const method of [
        "showMessageBox",
        "showMessageBoxSync",
        "showOpenDialog",
        "showOpenDialogSync",
        "showSaveDialog",
        "showSaveDialogSync",
      ]) {
        if (typeof electron.dialog[method] === "function") {
          const orig = electron.dialog[method].bind(electron.dialog);
          electron.dialog[method] = function patchedDialog(...args) {
            if (args.length >= 2 && args[1] && typeof args[1] === "object") {
              args[1] = translateDialogOptions(args[1]);
            } else if (args.length >= 1 && args[0] && typeof args[0] === "object" && !("webContents" in args[0])) {
              args[0] = translateDialogOptions(args[0]);
            }
            return orig(...args);
          };
        }
      }

      if (typeof electron.dialog.showErrorBox === "function") {
        const origErrorBox = electron.dialog.showErrorBox.bind(electron.dialog);
        electron.dialog.showErrorBox = function patchedErrorBox(title, content) {
          return origErrorBox(translateText(title), translateText(content));
        };
      }
    }

    // 5. Register IPC handlers for Settings UI <-> Main Process synchronization
    if (electron.ipcMain) {
      try {
        if (typeof electron.ipcMain.on === "function") {
          electron.ipcMain.on(IPC_GET_INIT_STATE, (event) => {
            event.returnValue = {
              locale: getLocale(),
              overrides: getUserOverrides(),
            };
          });
        }
        if (typeof electron.ipcMain.handle === "function") {
          electron.ipcMain.handle(IPC_GET_LOCALE, () => getLocale());
          electron.ipcMain.handle(IPC_SET_LOCALE, (_event, nextLocale) => switchLocale(nextLocale));
        }
      } catch {
        // Ignore if already registered
      }
    }

    // Silence unused variable lint
    void RESERVED_TOP_LEVEL;

    console.log(`[antigravity-zh-cn] Main process localization active (locale=${getLocale()}).`);
  } catch (err) {
    console.warn("[antigravity-zh-cn] Failed to initialize main process localization:", err);
  }
}
