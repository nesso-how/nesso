import { defaultLocale } from '@nesso-how/i18n'
import { ActionIcon, MenuItem } from '@nesso-how/ui'
import { invokeContribution, useMapCommands } from '@/plugins'
import { useNessoStore } from '@/store'

export function MapActions({ mapId }: { mapId: string | null }) {
  const locale = useNessoStore((state) => state.preferences.locale ?? defaultLocale)
  const actions = useMapCommands()

  return actions.map((action) => (
    <MenuItem
      key={action.id}
      onClick={() => {
        void invokeContribution(action.id, mapId)
      }}
    >
      <ActionIcon name={action.icon} />
      {action.label[locale] ?? action.label.en}
    </MenuItem>
  ))
}
