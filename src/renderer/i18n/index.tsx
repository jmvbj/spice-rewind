import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { STRINGS, type Strings } from "./strings";
import { ZH } from "./zh";

export type Lang = "en" | "zh";
export const DEFAULT_LANG: Lang = "en";

type DeepPartial<T> = { [K in keyof T]?: T[K] extends string ? string : DeepPartial<T[K]> };

type Paths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];
/** Dotted key such as "desktop.status.watching". */
export type StringKey = Paths<Strings>;

const DICTS: Record<Lang, DeepPartial<Strings>> = { en: STRINGS, zh: ZH };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** Overlay `over` on `base`; any missing or non-string leaf keeps the English text. */
export function mergeStrings<T>(base: T, over: unknown): T {
  if (typeof base === "string") return (typeof over === "string" ? over : base) as T;
  if (!isRecord(base)) return base;
  const o = isRecord(over) ? over : {};
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(base)) out[k] = mergeStrings(base[k], o[k]);
  return out as T;
}

/** Full dictionary for a language, with English fallback for missing keys. */
export function resolveStrings(lang: Lang, dict?: DeepPartial<Strings>): Strings {
  return mergeStrings<Strings>(STRINGS, dict ?? DICTS[lang]);
}

/** Looks up a dotted key; falls back to English, then to the key itself. */
export function translate(lang: Lang, key: string, dict?: DeepPartial<Strings>): string {
  const find = (root: unknown): string | undefined => {
    let cur: unknown = root;
    for (const part of key.split(".")) {
      if (!isRecord(cur)) return undefined;
      cur = cur[part];
    }
    return typeof cur === "string" ? cur : undefined;
  };
  return find(dict ?? DICTS[lang]) ?? find(STRINGS) ?? key;
}

interface I18n {
  lang: Lang;
  setLang: (lang: Lang) => void;
  S: Strings;
  t: (key: StringKey) => string;
}

const EN_STRINGS = resolveStrings("en");
const DEFAULT_CTX: I18n = {
  lang: DEFAULT_LANG,
  setLang: () => undefined,
  S: EN_STRINGS,
  t: (key) => translate("en", key),
};

const I18nContext = createContext<I18n>(DEFAULT_CTX);

export const LANG_STORAGE_KEY = "spiceRewind.lang";

/** Narrows an unknown value to a Lang; anything else yields the default. */
export function parseLang(v: unknown): Lang {
  return v === "zh" || v === "en" ? v : DEFAULT_LANG;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch (e) {
    console.warn("i18n: localStorage unavailable:", e);
    return undefined;
  }
}

/** Reads the saved web language; missing, invalid or inaccessible storage yields "en". */
export function loadWebLang(storage: StorageLike | undefined = defaultStorage()): Lang {
  if (!storage) return DEFAULT_LANG;
  try {
    return parseLang(storage.getItem(LANG_STORAGE_KEY));
  } catch (e) {
    console.warn("i18n: cannot read saved language:", e);
    return DEFAULT_LANG;
  }
}

export function saveWebLang(lang: Lang, storage: StorageLike | undefined = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(LANG_STORAGE_KEY, lang);
  } catch (e) {
    console.warn("i18n: cannot save language:", e);
  }
}

export function htmlLangFor(lang: Lang): string {
  return lang === "zh" ? "zh-CN" : "en";
}

export function I18nProvider({
  initial = DEFAULT_LANG,
  onChange,
  children,
}: {
  initial?: Lang;
  /** Called when the user switches language (not when `initial` changes). */
  onChange?: (lang: Lang) => void;
  children: ReactNode;
}) {
  const [lang, setLangState] = useState<Lang>(initial);
  useEffect(() => setLangState(initial), [initial]);
  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = htmlLangFor(lang);
  }, [lang]);
  const setLang = useCallback(
    (next: Lang) => {
      setLangState(next);
      onChange?.(next);
    },
    [onChange],
  );
  const t = useCallback((key: StringKey) => translate(lang, key), [lang]);
  const value = useMemo<I18n>(() => ({ lang, setLang, S: resolveStrings(lang), t }), [lang, setLang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}

/** The merged dictionary for the active language. */
export function useStrings(): Strings {
  return useContext(I18nContext).S;
}

export function LanguageToggle() {
  const { lang, setLang, S } = useI18n();
  return (
    <span className="toggle lang-toggle" role="group" aria-label={S.language}>
      <button type="button" className="btn" aria-pressed={lang === "en"} disabled={lang === "en"} onClick={() => setLang("en")}>
        EN
      </button>
      {" | "}
      <button type="button" className="btn" aria-pressed={lang === "zh"} disabled={lang === "zh"} onClick={() => setLang("zh")}>
        中文
      </button>
    </span>
  );
}
