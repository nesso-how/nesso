import { Button, Dialog, DialogActions, DialogPopup } from '@nesso-how/ui'
import { useTranslation } from '@/i18n'

export function UnavailableMapDialog({
  open,
  onOpenGraph,
}: {
  open: boolean
  onOpenGraph: () => void
}) {
  const t = useTranslation()
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onOpenGraph()
      }}
    >
      <DialogPopup>
        <Dialog.Title className="text-sm">{t('missingMap')}</Dialog.Title>
        <Dialog.Description className="mt-2 text-xs text-muted-foreground">
          {t('missingMapDescription')}
        </Dialog.Description>
        <DialogActions>
          <Dialog.Close render={<Button />}>{t('openGraph')}</Dialog.Close>
        </DialogActions>
      </DialogPopup>
    </Dialog.Root>
  )
}
