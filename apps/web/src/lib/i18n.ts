import i18n from 'i18next';
import { useCallback } from 'react';
import { initReactI18next, useTranslation } from 'react-i18next';

/**
 * Strings use stable keys with the English text inline as the default
 * (`t('dashboard.title', 'Dashboard')`). A translation catalog for another
 * language only needs the keys; English needs no catalog at all.
 */
void i18n.use(initReactI18next).init({
  lng: typeof navigator === 'undefined' ? 'en' : (navigator.language.split('-')[0] ?? 'en'),
  fallbackLng: 'en',
  resources: { en: { translation: {} } },
  interpolation: { escapeValue: false },
});

export type T = (key: string, fallback: string, vars?: Record<string, unknown>) => string;

export function useT(): T {
  const { t } = useTranslation();
  return useCallback<T>((key, fallback, vars) => t(key, { defaultValue: fallback, ...vars }) as string, [t]);
}

export default i18n;
