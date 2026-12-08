import { BottomSheet } from '@nesso-how/ui'
import { useTranslation } from '@/i18n'
import { MapVisibility } from '@/components/app/MapVisibility'
import { host, useNessoStore } from '@/store'
import { SheetNotes } from './ConceptSheet'

export function MapDetailsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslation()
  const map = useNessoStore((state) =>
    state.workspace.maps.find(({ id }) => id === state.workspace.activeMapId),
  )
  const groupName = useNessoStore(
    (s) => s.workspace.mapGroups?.find((g) => g.id === s.groupGraphId)?.name,
  )
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      closeLabel={t('close')}
      expandLabel={t('expandSheet')}
      collapseLabel={t('collapseSheet')}
      title={map?.name ?? groupName ?? t('completeGraph')}
    >
      {!map && <MapVisibility store={host.store} />}
      {map?.notes && <SheetNotes key={map.id} notes={map.notes} />}
    </BottomSheet>
  )
}
