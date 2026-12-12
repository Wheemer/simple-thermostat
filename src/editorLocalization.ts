import type { HASS } from './types'

const cardEditor = 'ui.panel.lovelace.editor.card.button.data'

const labelKeys: Record<string, string> = {
  'Entity (required)': `${cardEditor}.entity`,
  Entity: `${cardEditor}.entity`,
  Name: 'ui.common.name',
  'Name override': 'ui.common.name',
  Icon: `${cardEditor}.icon`,
  Default: 'ui.common.default',
  Automatic: 'ui.panel.lovelace.editor.section.automatic',
  'Move up': 'ui.common.move_up',
  'Move down': 'ui.common.move_down',
  Remove: 'ui.common.remove',
  Close: 'ui.common.close',
  Configure: 'ui.common.edit',
}

type EditorHass = HASS & { selectedLanguage?: string; language?: string }

export function localizeEditorLabel(
  hass: EditorHass | undefined,
  label: string
) {
  const key = labelKeys[label]
  if (!key) return label
  const language = hass?.selectedLanguage || hass?.language
  if (typeof language === 'string' && /^en(?:[-_]|$)/i.test(language))
    return label
  const translated = hass?.localize?.(key)
  return typeof translated === 'string' && translated && translated !== key
    ? translated
    : label
}
