// Mount every component under the app's real i18n instance (zh-CN by default),
// so pages that use useI18n() render the same text the app does.
import { config } from '@vue/test-utils'
import i18n from './core/i18n'

config.global.plugins = [...(config.global.plugins || []), i18n]
