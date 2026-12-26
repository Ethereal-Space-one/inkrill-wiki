import { ReactNode } from 'react'

export default function ScrollableContainer({
  children,
  hidden,
  tree,
}: {
  children: ReactNode
  hidden?: boolean
  tree?: boolean
}) {
  return (
    <div
      data-tree-scroll={tree || undefined}
      className={`custom-scrollbar h-full w-full overflow-y-auto p-2 ${hidden ? 'hidden' : ''}`}
    >
      {children}
    </div>
  )
}
