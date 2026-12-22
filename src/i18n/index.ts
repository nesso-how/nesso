import { createTranslator, defaultLocale } from '@nesso-how/i18n'
import { useNessoStore } from '@/store'
import type { HostStore } from '@/store/types'
import en from './en.json'
import es from './es.json'
import it from './it.json'
import ptBR from './pt-BR.json'
import zhCN from './zh-CN.json'

export const translate = createTranslator(en, { es, it, 'pt-BR': ptBR, 'zh-CN': zhCN })

export function useTranslation(store?: HostStore) {
  return translate(useNessoStore((state) => state.preferences.locale ?? defaultLocale, store))
}
