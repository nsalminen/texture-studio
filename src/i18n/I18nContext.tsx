import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { enMessages } from './en';
import { koMessages } from './ko';
import type { Locale, Messages } from './types';

const DICTIONARIES: Record<Locale, Messages> = {
  en: enMessages,
  ko: koMessages,
};

interface I18nContextValue {
  locale: Locale;
  t: Messages;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  t: enMessages,
});

export function I18nProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: DICTIONARIES[locale] ?? enMessages,
    }),
    [locale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function getMessages(locale: Locale): Messages {
  return DICTIONARIES[locale] ?? enMessages;
}
