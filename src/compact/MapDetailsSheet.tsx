import { BottomSheet } from '@nesso-how/ui'
import { useTranslation } from '@/i18n'
import { useNessoStore } from '@/store'
import { SheetNotes } from './ConceptSheet'

export function MapDetailsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslation()
  const map = useNessoStore((state) =>
    state.workspace.maps.find(({ id }) => id === state.workspace.activeMapId),
  )
  return (
    <BottomSheet
      className="compact-detail-sheet"
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      closeLabel={t('close')}
      expandLabel={t('expandSheet')}
      collapseLabel={t('collapseSheet')}
      title={map?.name}
    >
      {map?.notes && <SheetNotes key={map.id} notes={map.notes} />}
    </BottomSheet>
  )
}
