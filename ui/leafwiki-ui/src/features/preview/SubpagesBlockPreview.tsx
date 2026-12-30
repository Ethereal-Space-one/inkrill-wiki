import { NODE_KIND_SECTION, type PageNode } from '@/lib/api/pages'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { toWikiLookupPath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { ChevronRight, FileText, Folder, ListTree } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useViewerStore } from '../viewer/viewer'
import './SubpagesBlockPreview.css'

// A child may change in a different tab without affecting this document's
// revision. Share a single refresh across all occurrences and open previews.
// Local changes continue to use the normal sidebar tree subscription.
let watcher: { scope: string; dispose: () => void } | undefined
const listeners = new Set<(valid: boolean) => void>()
// The renderer may remount a whole block after rebuilding its WikiLink
// index from the new tree. A verified snapshot must not request itself.
const verifiedTrees = new WeakMap<PageNode, string>()

function verifiedFor(scope: string) {
  const { tree, error } = useTreeStore.getState()
  return !!tree && !error && verifiedTrees.get(tree) === scope
}

function observe(scope: string, notify: (valid: boolean) => void) {
  if (watcher?.scope !== scope) {
    watcher?.dispose()
    let pending = false
    const refresh = async () => {
      const tree = useTreeStore.getState()
      if (document.hidden || pending || (tree.loading && verifiedFor(scope)))
        return
      pending = true
      try {
        await tree.reloadTree({ silent: true })
      } finally {
        pending = false
      }
    }
    const stop = useTreeStore.subscribe((tree, previous) => {
      // reloadTree clears its error at the start of a retry. Never expose
      // a previously denied snapshot until a new tree arrives.
      if (tree.tree === previous.tree && !tree.error) return
      if (tree.tree) {
        if (tree.error) verifiedTrees.delete(tree.tree)
        else verifiedTrees.set(tree.tree, scope)
      }
      for (const listener of listeners) listener(verifiedFor(scope))
    })
    const interval = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    watcher = {
      scope,
      dispose() {
        stop()
        window.clearInterval(interval)
        window.removeEventListener('focus', refresh)
        document.removeEventListener('visibilitychange', refresh)
      },
    }
    if (!verifiedFor(scope)) void refresh()
  }
  listeners.add(notify)
  notify(verifiedFor(scope))
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      watcher?.dispose()
      watcher = undefined
    }
  }
}

function useVisiblePage(path?: string) {
  const key = path && toWikiLookupPath(path)
  const user = useSessionStore((state) => state.user)
  const publicRead = useConfigStore((s) => s.publicAccess || s.authDisabled)
  const scope = user ? user.id + ':' + user.role : publicRead ? 'public' : null
  const [verifiedScope, setVerifiedScope] = useState<string | null>(() =>
    scope && verifiedFor(scope) ? scope : null,
  )
  const denied = useTreeStore((s) => !!s.error)
  const currentId = useViewerStore((s) =>
    s.page && toWikiLookupPath(s.page.path) === key ? s.page.id : null,
  )
  const node = useTreeStore((s) =>
    key ? (currentId ? s.byId[currentId] : s.byPath[key]) : undefined,
  )
  useEffect(() => {
    if (!scope || !key) return
    return observe(scope, (valid) => setVerifiedScope(valid ? scope : null))
  }, [scope, key])

  if (!scope || !key || denied) return null
  if (verifiedScope !== scope) return undefined
  return node ?? null
}

function directChild(parent: PageNode, child: PageNode) {
  // A local drag updates parent IDs before the server supplies new paths.
  // Never link the old URL into a different section in that interval.
  return (
    child.parentId === parent.id &&
    child.path === parent.path + '/' + child.slug
  )
}

export function SubpagesBlockPreview({ path }: { path?: string }) {
  const { t } = useTranslation('editor')
  const node = useVisiblePage(path)
  const children =
    node?.children?.filter((child) => directChild(node, child)) ?? []
  const label = t('subpagesBlock.title')
  return (
    <nav
      data-testid="subpages-block"
      className="subpages-block not-prose"
      aria-label={label}
      aria-busy={node === undefined}
    >
      <div className="subpages-block__header">
        <ListTree size={16} aria-hidden />
        {label}
      </div>
      {children.length ? (
        <ul>
          {children.map((child) => {
            const folder = child.kind === NODE_KIND_SECTION
            const Icon = folder ? Folder : FileText
            return (
              <li key={child.id}>
                <Link
                  to={'/' + child.path}
                  data-page-link-id={child.id}
                  state={createNavigationVisitState()}
                  aria-description={
                    folder ? t('subpagesBlock.section') : undefined
                  }
                >
                  <Icon size={16} aria-hidden />
                  <span>{child.title}</span>
                  <ChevronRight size={14} aria-hidden />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : (
        <p role="status">
          {node === undefined
            ? t('subpagesBlock.loading')
            : node
              ? t('subpagesBlock.empty')
              : t('subpagesBlock.unavailable')}
        </p>
      )}
    </nav>
  )
}
