import { TooltipWrapper } from '@/components/TooltipWrapper'
import { useFavoritesStore } from '@/stores/favorites'
import clsx from 'clsx'
import { type Ref, useState } from 'react'
import { Star } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type Props = {
  ref?: Ref<HTMLButtonElement>
  pageId: string
  size?: number
  className?: string
}

export function FavoriteToggleButton({
  ref,
  pageId,
  size = 13,
  className,
}: Props) {
  const { t } = useTranslation('viewer')
  const isFavorited = useFavoritesStore((s) => s.favoritePageIds.has(pageId))
  const addFavorite = useFavoritesStore((s) => s.addFavorite)
  const removeFavorite = useFavoritesStore((s) => s.removeFavorite)

  const [pending, setPending] = useState(false)
  const handleToggle = async (button: HTMLButtonElement) => {
    if (pending) return
    setPending(true)
    try {
      if (isFavorited) {
        await removeFavorite(pageId)
        toast.success(t('favorites.removeSuccess'))
      } else {
        await addFavorite(pageId)
        toast.success(t('favorites.addSuccess'))
        if (
          button.isConnected &&
          window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
        )
          button
            .querySelector('svg')
            ?.animate?.([{ scale: 1 }, { scale: 1.22 }, { scale: 1 }], {
              duration: 190,
              easing: 'ease-out',
            })
      }
    } catch {
      toast.error(t('favorites.favoriteError'))
    } finally {
      setPending(false)
    }
  }

  const label = isFavorited
    ? t('favorites.removeFavorite')
    : t('favorites.addFavorite')

  return (
    <TooltipWrapper label={label} side="top" align="start">
      <button
        ref={ref}
        type="button"
        className={clsx('favorite-toggle-button', className, {
          'favorite-toggle-button--active': isFavorited,
        })}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void handleToggle(e.currentTarget)
        }}
        aria-busy={pending}
        aria-disabled={pending}
        aria-label={label}
        aria-pressed={isFavorited}
        data-testid={`favorite-toggle-${pageId}`}
      >
        <Star size={size} fill={isFavorited ? 'currentColor' : 'none'} />
      </button>
    </TooltipWrapper>
  )
}
