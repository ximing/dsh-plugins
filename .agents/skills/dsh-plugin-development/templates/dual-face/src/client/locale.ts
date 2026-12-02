import { ROW_ID } from './contract.js'

/** Must equal the patch row id. That id is the configForms namespace. */
export const NS = ROW_ID

export const en: Record<string, string> = {
  'summary': 'Example is {state}.',
  'title': 'Example',
}

export const zh: Record<string, string> = {
  'summary': '示例当前为{state}。',
  'title': '示例',
}

export const DICTIONARIES: Record<string, Record<string, string>> = { en, zh }
