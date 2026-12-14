import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pageMessages } from '../core/locales'
import i18n from '../core/i18n'

type Tree = { [key: string]: string | Tree }
function keys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => typeof value === 'string' ? [prefix + key] : keys(value, `${prefix}${key}.`))
}

describe('page locale bundles', () => {
  it('defines the same keys in Chinese and English', () => {
    const zh = pageMessages['zh-CN'] as Tree
    const en = pageMessages['en-US'] as Tree
    expect(Object.keys(zh).length).toBeGreaterThan(0)
    expect(keys(en).sort()).toEqual(keys(zh).sort())
  })

  it('compiles every page message in both locales without warnings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const previous = i18n.global.locale.value
    try {
      for (const locale of ['zh-CN', 'en-US'] as const) {
        i18n.global.locale.value = locale
        for (const key of keys(pageMessages[locale] as Tree)) {
          const value = i18n.global.t(key, { count: 1, value: 'x', amount: '1', name: 'x', days: 1, id: 1 })
          expect(value, `${locale} ${key}`).not.toBe(key)
        }
      }
      expect(warn).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    } finally {
      i18n.global.locale.value = previous
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('leaves no Chinese text in the English bundles', () => {
    const en = JSON.stringify(pageMessages['en-US'])
    expect(en).not.toMatch(/[一-鿿]/)
  })

  it('keeps translated pages free of hardcoded Chinese outside comments and styles', () => {
    const translated = readFileSync(resolve(__dirname, '../core/locales/TRANSLATED'), 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
    const root = resolve(__dirname, '..')
    for (const file of translated) {
      const source = readFileSync(resolve(root, file), 'utf8')
        .replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
      const offending = source.split('\n').filter((line) => /[一-鿿]/.test(line))
      expect(offending, file).toEqual([])
    }
  })
})
