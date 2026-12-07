"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const dict = require("./dict.json");

const CONFIG_PATH = path.join(os.homedir(), ".antigravity-zh-cn-config.json");
const OVERRIDE_PATH = path.join(os.homedir(), ".antigravity-zh-cn-override.json");
const SUPPORTED_LOCALES = ["zh-CN", "en-US"];

let currentLocale = loadSavedLocale();

function loadSavedLocale() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      if (parsed && SUPPORTED_LOCALES.includes(parsed.locale)) {
        return parsed.locale;
      }
    }
  } catch {
    // Ignore malformed config file
  }
  return "zh-CN";
}

function getLocale() {
  return currentLocale;
}

function setLocale(nextLocale, persist = true) {
  if (!SUPPORTED_LOCALES.includes(nextLocale)) return currentLocale;
  currentLocale = nextLocale;
  if (persist) {
    try {
      fs.writeFileSync(
        CONFIG_PATH,
        JSON.stringify({ locale: currentLocale }, null, 2) + "\n",
        "utf8"
      );
    } catch {
      // Ignore write errors in read-only environments
    }
  }
  return currentLocale;
}

function isZhEnabled() {
  return currentLocale === "zh-CN";
}

const exactMap = new Map(Object.entries(dict.exact || {}));
const roleMap = new Map(Object.entries(dict.menuRoles || {}));
const compiledPatterns = (dict.patterns || []).map((entry) => ({
  regex: new RegExp(entry.match),
  replace: entry.replace,
}));

let loadedOverrides = null;

function loadUserOverrides() {
  try {
    if (!fs.existsSync(OVERRIDE_PATH)) return;
    const raw = fs.readFileSync(OVERRIDE_PATH, "utf8");
    const userDict = JSON.parse(raw);
    loadedOverrides = userDict;
    if (userDict && typeof userDict.exact === "object") {
      for (const [k, v] of Object.entries(userDict.exact)) {
        if (typeof v === "string") exactMap.set(k, v);
      }
    }
    if (userDict && typeof userDict.menuRoles === "object") {
      for (const [k, v] of Object.entries(userDict.menuRoles)) {
        if (typeof v === "string") roleMap.set(k, v);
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
  } catch {
    // Ignore malformed user override file
  }
}

loadUserOverrides();

function getUserOverrides() {
  return loadedOverrides;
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

function translateCore(trimmed, depth = 0) {
  if (exactMap.has(trimmed)) {
    return exactMap.get(trimmed);
  }

  if (trimmed.endsWith("...") && exactMap.has(trimmed.slice(0, -3))) {
    return exactMap.get(trimmed.slice(0, -3)) + "...";
  }
  if (trimmed.endsWith("…") && exactMap.has(trimmed.slice(0, -1))) {
    return exactMap.get(trimmed.slice(0, -1)) + "…";
  }
  if (trimmed.endsWith(":") && exactMap.has(trimmed.slice(0, -1))) {
    return exactMap.get(trimmed.slice(0, -1)) + "：";
  }

  for (const { regex, replace } of compiledPatterns) {
    const match = trimmed.match(regex);
    if (match) {
      let result = replace;
      for (let i = 1; i < match.length; i++) {
        let groupVal = match[i] ?? "";
        if (depth < 1 && groupVal && hasLatinLetters(groupVal)) {
          const nested = translateCore(groupVal.trim(), depth + 1);
          if (nested !== null) groupVal = nested;
        }
        result = result.replaceAll(`$${i}`, groupVal);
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
    return `${leading}${exactMap.get(trimmed)}${trailing}`;
  }
  if (isSkippableString(trimmed)) return raw;

  const translated = translateCore(trimmed, 0);
  if (translated === null) return raw;

  const leading = raw.match(/^\s*/)[0];
  const trailing = raw.match(/\s*$/)[0];
  return `${leading}${translated}${trailing}`;
}

function translateRole(role) {
  if (!isZhEnabled()) return null;
  if (typeof role !== "string") return null;
  const key = role.toLowerCase();
  for (const [k, v] of roleMap.entries()) {
    if (k.toLowerCase() === key) return v;
  }
  return null;
}

module.exports = {
  translateText,
  translateRole,
  getLocale,
  setLocale,
  isZhEnabled,
  getUserOverrides,
  SUPPORTED_LOCALES,
  CONFIG_PATH,
  exactMap,
  roleMap,
};
