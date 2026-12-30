import { Link } from 'react-router'
import { tokenAttributes } from '../collaboration/inlineTokenSyntax'
import '../collaboration/inlineTokens.css'

import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { isVideoAsset } from '@/lib/assetMarkdown'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import {
  DIALOG_CREATE_PAGE_BY_PATH,
  DIALOG_VIDEO_PREVIEW,
  DIALOG_WIKILINK_DISAMBIGUATION,
} from '@/lib/registries'
import { buildViewUrl, stripBasePath, withBasePath } from '@/lib/routePath'
import {
  getWikiLinkSearchAndHash,
  normalizeWikiRoutePath,
  pageLinkTarget,
  toWikiLookupPath,
} from '@/lib/wikiPath'
import { suggestSlug } from '@/lib/api/pages'
import { useAppMode } from '@/lib/useAppMode'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { AnchorHTMLAttributes, ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'

function BrokenLinkTooltip({
  children,
  label,
  target,
}: {
  target: string
  children: ReactNode
  label: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onClick={(event) => {
          // A reader on a touch screen has no hover or browser title bubble.
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          setOpen(true)
        }}
      >
        <span
          tabIndex={0}
          data-broken-link={target}
          title={label}
          className="text-error cursor-help"
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent
        collisionPadding={10}
        className="bg-tooltip text-tooltip-text border-border max-w-[min(20rem,90vw)] border break-all shadow-sm"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function safeDecodeURIComponent(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function isWebHref(href: string): boolean {
  return /^(https?:|\/\/)/i.test(href)
}

function isInternalHref(href: string): boolean {
  return (
    href !== '' &&
    !isWebHref(href) &&
    !href.startsWith('http') &&
    !href.startsWith('mailto:') &&
    !href.startsWith('#')
  )
}

function isAssetHref(href: string): boolean {
  return href.startsWith('assets/') || href.startsWith('/assets/')
}

interface MarkdownLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href?: string
  children?: ReactNode
  path?: string
  node?: unknown
  resolveAssetUrl?: (src: string) => string
}

export function MarkdownLink({
  href,
  children,
  node,
  resolveAssetUrl,
  ...props
}: MarkdownLinkProps) {
  void node
  const { t } = useTranslation('viewer')
  const missingLabel = (target: string) =>
    t('missingTarget', { ns: 'brokenLinks', target })
  const openDialog = useDialogsStore((s) => s.openDialog)
  const getPageByPath = useTreeStore((s) => s.getPageByPath)
  const getPageById = useTreeStore((s) => s.getPageById)

  const editMode = useAppMode() === 'edit'
  const readOnly = useIsReadOnly()

  const getCurrentWikiPath = (): string => {
    let locationPath = window.location.pathname
    const stripped = stripBasePath(locationPath)
    if (stripped !== null) {
      locationPath = stripped
    }
    return normalizeWikiRoutePath(props.path ?? buildViewUrl(locationPath))
  }

  // Resolve the wiki target before any early return so the tree subscription
  // below is unconditional. A stable lookup function such as `getPageByPath`
  // never triggers a re-render when the tree arrives or changes, so the link
  // would keep its stale resolved/broken state.
  const normalizedHref = href
    ? pageLinkTarget(getCurrentWikiPath(), href)
    : null
  // lookupPath is the path without leading /, without query and hash
  const lookupPath =
    normalizedHref === null ? null : toWikiLookupPath(normalizedHref)
  const targetPage = useTreeStore((s) =>
    lookupPath === null ? null : (s.byPath[lookupPath] ?? null),
  )

  if (href === undefined) {
    return <>{children}</>
  }

  const token = !props.title && tokenAttributes(href)
  if (token) {
    const date = token['data-token-date']
    return date ? (
      <time {...token} dateTime={date}>
        {children}
      </time>
    ) : (
      <span {...token}>{children}</span>
    )
  }

  if (href.startsWith('wikilink-ambiguous:')) {
    const title = safeDecodeURIComponent(
      href.slice('wikilink-ambiguous:'.length),
    )
    return (
      <Button
        variant="link"
        onClick={() => openDialog(DIALOG_WIKILINK_DISAMBIGUATION, { title })}
        className="text-brand hover:text-brand-dark m-0 p-0 text-base no-underline hover:no-underline"
      >
        {children}
      </Button>
    )
  }

  if (href.startsWith('wikilink-notfound:')) {
    const title = safeDecodeURIComponent(
      href.slice('wikilink-notfound:'.length),
    )
    if (!readOnly) {
      return (
        <Button
          variant="link"
          data-broken-link={'wikilink:' + title}
          title={missingLabel(title)}
          onClick={async () => {
            // Create the new page in the same folder as the page containing
            // the link, not at the wiki root.
            const currentPage = getPageByPath(
              toWikiLookupPath(getCurrentWikiPath()),
            )
            const parentId = currentPage?.parentId ?? ''
            const folderPath = parentId
              ? (getPageById(parentId)?.path ?? '')
              : ''

            // Ask the server for a valid slug so the create-page dialog
            // receives a proper path instead of the raw title (which may
            // contain spaces or special characters).
            const slug = await suggestSlug(parentId, title).catch(() => '')
            const initialPath = [folderPath, slug || title]
              .filter(Boolean)
              .join('/')
            openDialog(DIALOG_CREATE_PAGE_BY_PATH, {
              initialPath,
              initialTitle: title,
              forwardToEditMode: !editMode,
            })
          }}
          className="text-error hover:text-error/80 m-0 p-0 text-base no-underline hover:no-underline"
        >
          {children}
        </Button>
      )
    }
    return (
      <BrokenLinkTooltip
        label={missingLabel(title)}
        target={'wikilink:' + title}
      >
        {children}
      </BrokenLinkTooltip>
    )
  }

  const isWebLink = isWebHref(href)
  let isSameOrigin = false
  if (isWebLink) {
    try {
      const url = new URL(href, window.location.href)
      isSameOrigin =
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        url.origin === window.location.origin
    } catch {
      // Malformed web URLs must not enter wiki path resolution.
    }
  }

  const handleOpenCreatePageDialog = (path: string) => {
    openDialog(DIALOG_CREATE_PAGE_BY_PATH, {
      initialPath: path,
      readOnlyPath: true,
      forwardToEditMode: !editMode,
    })
  }

  if (isInternalHref(href) && isAssetHref(href)) {
    const path = href.startsWith('/assets/')
      ? href
      : '/assets/' + href.slice('assets/'.length)

    const resolvedPath = resolveAssetUrl?.(path) ?? path
    const assetHref = withBasePath(resolvedPath)
    const filename = safeDecodeURIComponent(
      path.split(/[?#]/, 1)[0].split('/').pop() ?? '',
    )
    return (
      <a
        href={assetHref}
        {...props}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          props.onClick?.(event)
          if (
            event.defaultPrevented ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey ||
            !isVideoAsset(filename)
          )
            return
          event.preventDefault()
          openDialog(DIALOG_VIDEO_PREVIEW, { src: assetHref, filename })
        }}
        className="text-brand hover:text-brand-dark no-underline hover:underline"
      >
        {children}
      </a>
    )
  }

  if (normalizedHref !== null && lookupPath !== null) {
    /**
     *  When a page link is internal and not an asset link and the page doesn't exist yet,
     * we will color the link in red and offer to create the page. Via the CreatePageByPathDialog.
     * we should handle and calculate relative paths here as well.
     * normalizedHref contains now the absolute path. We can use it directly.
     **/
    const normalizedTargetPath = lookupPath
    const pageExists = !!targetPage
    if (!pageExists && !readOnly) {
      return (
        <Button
          variant="link"
          data-broken-link={normalizedHref}
          title={missingLabel(normalizedHref)}
          onClick={() => {
            handleOpenCreatePageDialog(normalizedTargetPath)
          }}
          className="text-error hover:text-error/80 m-0 p-0 text-base no-underline hover:no-underline"
        >
          {children}
        </Button>
      )
    }

    if (!pageExists) {
      return (
        <BrokenLinkTooltip
          label={missingLabel(normalizedHref)}
          target={normalizedHref}
        >
          {children}
        </BrokenLinkTooltip>
      )
    }

    return (
      <Link
        to={{ pathname: normalizedHref, ...getWikiLinkSearchAndHash(href) }}
        state={createNavigationVisitState()}
        {...props}
        data-page-link-id={targetPage.id}
        className="no-underline hover:underline"
      >
        {children}
      </Link>
    )
  }

  return (
    <a
      href={href}
      {...props}
      target={isSameOrigin || href.startsWith('#') ? undefined : '_blank'}
      rel="noopener noreferrer"
      className="text-brand hover:text-brand-dark no-underline hover:underline"
    >
      {children}
    </a>
  )
}
