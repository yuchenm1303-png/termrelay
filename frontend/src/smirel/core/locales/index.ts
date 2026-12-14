// Per-page message bundles. Each module exports { zh, en } with identical key
// trees; they are mounted under their namespace in both locales (see i18n.ts).
type Tree = { [key: string]: string | Tree }
export interface PageMessages { zh: Tree; en: Tree }

const modules = import.meta.glob<{ default: PageMessages }>('./*.ts', { eager: true })

export const pageMessages: Record<'zh-CN' | 'en-US', Record<string, Tree>> = { 'zh-CN': {}, 'en-US': {} }

for (const [path, mod] of Object.entries(modules)) {
  const namespace = path.replace(/^\.\//, '').replace(/\.ts$/, '')
  if (namespace === 'index') continue
  pageMessages['zh-CN'][namespace] = mod.default.zh
  pageMessages['en-US'][namespace] = mod.default.en
}
