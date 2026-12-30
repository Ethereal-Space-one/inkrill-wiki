import { useResolvedDesignMode } from '@/useApplyDesignMode'
import { normalizeAssetSrc } from '@/lib/assetSrc'
import { observeTableScroll } from '@/lib/tableScroll'
import { DEFAULT_MARKDOWN_TABLE_WIDTH } from '@/lib/markdownTableWidths'
import {
  buildWikiTitleIndex,
  preprocessWikilinks,
} from '@/lib/preprocessWikilinks'
import { useTreeStore } from '@/stores/tree'
import 'katex/dist/katex.min.css'
import {
  AnchorHTMLAttributes,
  AudioHTMLAttributes,
  BlockquoteHTMLAttributes,
  Children,
  ClassAttributes,
  HTMLAttributes,
  ImgHTMLAttributes,
  SourceHTMLAttributes,
  VideoHTMLAttributes,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import ReactMarkdown from 'react-markdown'
import { JSX } from 'react/jsx-runtime'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkFlexibleMarkers from 'remark-flexible-markers'
import remarkGfm from 'remark-gfm'
import { remarkParagraphAlignment } from './remarkParagraphAlignment'
import remarkMath from 'remark-math'
import { extractTocEntries } from './extractTocEntries'
import Headline from './Headline'
import MarkdownCodeBlock from './MarkdownCodeBlock'
import MarkdownInlineCode from './MarkdownInlineCode'
import { MarkdownImage } from './MarkdownImage'
import { MarkdownLink } from './MarkdownLink'
import { prepareLayoutMarkdown } from './prepareLayoutMarkdown'
import { LayoutBlockPreview } from './LayoutBlockPreview'
import { MarkdownShoutout } from './MarkdownShoutout'
import { MarkdownPdfEmbed } from './MarkdownPdfEmbed'
import './markdownPreviewCodeTheme.css'
import { PlantUmlPreview } from './PlantUmlPreview'
import MermaidBlock from './MermaidBlock'
import { normalizeMarkdownListIndentation } from '@/lib/normalizeMarkdownListIndentation'
import {
  normalizeMarkdownBlocks,
  remarkAlertParagraphs,
} from './normalizeMarkdownBlocks'
import { rehypeCodeFenceLineNumbers } from './rehypeCodeFenceLineNumbers'
import { rehypeLineNumber } from './rehypeLineNumber'
import { rehypeOrderedListNumbers } from './rehypeOrderedListNumbers'
import { rehypeWhitelistStyles } from './rehypeWhitelistStyles'
import { syntaxHighlightLanguages } from './syntaxHighlightLanguages'
import { TocDropdownButton } from './TocDropdownButton'
import { useHeadingsSection } from './useHeadingsSection'
import { remarkImageSize } from './remarkImageSize'
import { MarkdownPreviewErrorBoundary } from './MarkdownPreviewErrorBoundary'
import {
  findScrollParent,
  getShoutoutConfig,
  isPdfSrc,
  isPlainListParagraph,
  normalizeFootnoteHref,
  transformMarkdownUrl,
  type MarkdownNodeProp,
} from './previewHelpers'
import { previewSanitizeSchema } from './previewSanitizeSchema'
import {
  rehypeApplyTableWidths,
  remarkCollectTableWidths,
} from './previewTableWidths'

type Props = {
  content: string
  path?: string
  resolveAssetUrl?: (src: string) => string
  enableHeadlineLinks?: boolean
  showToc?: boolean
  tocClickable?: boolean
  onStickyTocChange?: (show: boolean) => void
}

export default function MarkdownPreview({
  content,
  path,
  resolveAssetUrl,
  enableHeadlineLinks = true,
  showToc = false,
  tocClickable = true,
  onStickyTocChange,
}: Props) {
  const treeById = useTreeStore((s) => s.byId)
  const resolvedMode = useResolvedDesignMode()

  // Where mermaid measures labels before the SVG goes into its block.
  const mermaidSandboxRef = useRef<HTMLDivElement>(null)

  const markdownLink = useCallback(
    ({
      node,
      ...props
    }: MarkdownNodeProp &
      ClassAttributes<HTMLAnchorElement> &
      AnchorHTMLAttributes<HTMLAnchorElement>) => {
      void node
      return (
        <MarkdownLink
          path={path}
          resolveAssetUrl={resolveAssetUrl}
          {...props}
          href={normalizeFootnoteHref(props.href)}
        />
      )
    },
    [path, resolveAssetUrl],
  )

  const wikiTitleIndex = useMemo(
    () => buildWikiTitleIndex(treeById),
    [treeById],
  )
  // A tree refresh must keep the renderer and its child components mounted.
  // In particular a subpage list watches that tree, and media can be playing.
  const prepared = useMemo(() => prepareLayoutMarkdown(content), [content])
  const layout = prepared?.blocks
  const normalizedContent = useMemo(() => {
    const text = preprocessWikilinks(
      prepared?.source ?? content,
      (title) => wikiTitleIndex.get(title.toLowerCase()) ?? [],
    )
    return normalizeMarkdownListIndentation(
      prepared ? text : normalizeMarkdownBlocks(text),
    )
  }, [content, prepared, wikiTitleIndex])
  const sheetSource = normalizedContent.includes('```inkrill-smartsheet')
    ? normalizedContent
    : undefined

  const components = useMemo(
    () => ({
      a: markdownLink,
      img: ({
        node,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLImageElement> &
        ImgHTMLAttributes<HTMLImageElement>) => {
        void node
        if (isPdfSrc(props.src)) {
          return (
            <MarkdownPdfEmbed {...props} resolveAssetUrl={resolveAssetUrl} />
          )
        }
        return <MarkdownImage {...props} resolveAssetUrl={resolveAssetUrl} />
      },
      audio: ({
        node,
        ...props
      }: MarkdownNodeProp & AudioHTMLAttributes<HTMLAudioElement>) => {
        void node
        const resolvedSrc = resolveAssetUrl?.(props.src ?? '') ?? props.src
        return (
          <audio
            {...props}
            src={resolvedSrc ? normalizeAssetSrc(resolvedSrc) : resolvedSrc}
          />
        )
      },
      video: ({
        node,
        ...props
      }: MarkdownNodeProp & VideoHTMLAttributes<HTMLVideoElement>) => {
        void node
        const resolvedSrc = resolveAssetUrl?.(props.src ?? '') ?? props.src
        return (
          <video
            {...props}
            src={resolvedSrc ? normalizeAssetSrc(resolvedSrc) : resolvedSrc}
          />
        )
      },
      source: ({
        node,
        src,
        ...props
      }: MarkdownNodeProp & SourceHTMLAttributes<HTMLSourceElement>) => {
        void node
        const resolvedSrc = src ? (resolveAssetUrl?.(src) ?? src) : src
        return (
          <source
            {...props}
            src={resolvedSrc ? normalizeAssetSrc(resolvedSrc) : resolvedSrc}
          />
        )
      },
      section: ({
        children,
        node,
        className,
        ...props
      }: MarkdownNodeProp &
        HTMLAttributes<HTMLElement> & {
          'data-footnotes'?: boolean | string
        }) => {
        void node
        if ('data-footnotes' in props) {
          return (
            <div
              {...props}
              className={`markdown-footnotes ${className ?? ''}`.trim()}
            >
              {children}
            </div>
          )
        }

        return (
          <section {...props} className={className}>
            {children}
          </section>
        )
      },
      li: ({
        children,
        node,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLLIElement> &
        HTMLAttributes<HTMLLIElement>) => {
        void node
        const childArray = Array.isArray(children) ? children : [children]
        const meaningfulChildren = childArray.filter(
          (child) => child !== null && child !== undefined && child !== false,
        )
        const onlyChild = meaningfulChildren[0]

        if (
          meaningfulChildren.length === 1 &&
          isPlainListParagraph(onlyChild)
        ) {
          return <li {...props}>{onlyChild.props.children}</li>
        }

        return <li {...props}>{children}</li>
      },
      u: ({ children }: HTMLAttributes<HTMLElement>) => <u>{children}</u>,
      blockquote: ({
        children,
        node,
        className,
        'data-line': dataLine,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLQuoteElement> &
        BlockquoteHTMLAttributes<HTMLQuoteElement> & {
          'data-line'?: string
        }) => {
        void node
        const shoutoutConfig = getShoutoutConfig(children)

        if (!shoutoutConfig) {
          return (
            <blockquote {...props} data-line={dataLine} className={className}>
              {children}
            </blockquote>
          )
        }

        const layoutValue =
          shoutoutConfig.kind === 'inkrill-block' &&
          layout?.get(Number(dataLine))
        if (layoutValue)
          return (
            <LayoutBlockPreview
              value={layoutValue}
              path={path}
              resolveAssetUrl={resolveAssetUrl}
              line={dataLine}
            />
          )
        const childArray = Children.toArray(children)
        const markerIndex = childArray.findIndex(
          (child) => isValidElement(child) && child.type === 'p',
        )
        const contentChildren = (
          markerIndex >= 0 ? childArray.slice(markerIndex + 1) : []
        ).filter((child) => typeof child !== 'string' || child.trim() !== '')

        return (
          <aside
            {...props}
            data-line={dataLine}
            className={`markdown-shoutout markdown-shoutout--${shoutoutConfig.kind} ${className ?? ''}`.trim()}
          >
            <MarkdownShoutout
              kind={shoutoutConfig.kind}
              blocks={contentChildren}
            />
          </aside>
        )
      },
      h1: ({
        children,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLHeadingElement> &
        HTMLAttributes<HTMLHeadingElement>) =>
        enableHeadlineLinks ? (
          <Headline level={1} {...props}>
            {children}
          </Headline>
        ) : (
          <h1 {...props} id={undefined}>
            {children}
          </h1>
        ),
      h2: ({
        children,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLHeadingElement> &
        HTMLAttributes<HTMLHeadingElement>) =>
        enableHeadlineLinks ? (
          <Headline level={2} {...props}>
            {children}
          </Headline>
        ) : (
          <h2 {...props} id={undefined}>
            {children}
          </h2>
        ),
      h3: ({
        children,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLHeadingElement> &
        HTMLAttributes<HTMLHeadingElement>) =>
        enableHeadlineLinks ? (
          <Headline level={3} {...props}>
            {children}
          </Headline>
        ) : (
          <h3 {...props} id={undefined}>
            {children}
          </h3>
        ),
      h4: ({
        children,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLHeadingElement> &
        HTMLAttributes<HTMLHeadingElement>) =>
        enableHeadlineLinks ? (
          <Headline level={4} {...props}>
            {children}
          </Headline>
        ) : (
          <h4 {...props} id={undefined}>
            {children}
          </h4>
        ),
      h5: ({
        children,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLHeadingElement> &
        HTMLAttributes<HTMLHeadingElement>) =>
        enableHeadlineLinks ? (
          <Headline level={5} {...props}>
            {children}
          </Headline>
        ) : (
          <h5 {...props} id={undefined}>
            {children}
          </h5>
        ),
      h6: ({
        children,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLHeadingElement> &
        HTMLAttributes<HTMLHeadingElement>) =>
        enableHeadlineLinks ? (
          <Headline level={6} {...props}>
            {children}
          </Headline>
        ) : (
          <h6 {...props} id={undefined}>
            {children}
          </h6>
        ),
      table: ({
        node,
        ...props
      }: MarkdownNodeProp &
        ClassAttributes<HTMLTableElement> &
        HTMLAttributes<HTMLTableElement>) => {
        const columns = Number(node?.properties.dataMarkdownColumns)
        return (
          <div
            ref={observeTableScroll}
            className="table-wrapper custom-scrollbar"
            style={
              columns
                ? ({
                    '--table-minimum': `${columns * DEFAULT_MARKDOWN_TABLE_WIDTH}px`,
                  } as React.CSSProperties)
                : undefined
            }
          >
            <table
              {...props}
              className={`custom-scrollbar ${props.className ?? ''}`.trim()}
            />
          </div>
        )
      },
      pre: (props: React.ComponentProps<typeof MarkdownCodeBlock>) => (
        <MarkdownCodeBlock {...props} sheetSource={sheetSource} />
      ),
      code: ({
        node,
        ...props
      }: MarkdownNodeProp &
        JSX.IntrinsicAttributes &
        ClassAttributes<HTMLElement> &
        HTMLAttributes<HTMLElement> & {
          'data-line'?: string
          'data-line-numbers'?: string | boolean
        }) => {
        void node
        const { className, children, 'data-line': dataLine } = props
        if (className && /(?:^|\s)language-plantuml(?:\s|$)/i.test(className)) {
          return (
            <div data-line={dataLine}>
              <PlantUmlPreview
                code={String(children ?? '').replace(/\n$/, '')}
              />
            </div>
          )
        }
        if (
          className &&
          /(?:^|\s)language-mermaid(?:=|\s|$)/i.test(className)
        ) {
          const code = String(children ?? '').trim()
          return (
            <MermaidBlock
              code={code}
              dataLine={dataLine}
              theme={resolvedMode === 'dark' ? 'dark' : 'default'}
              sandboxRef={mermaidSandboxRef}
            />
          )
        }

        if (className?.includes('language-')) {
          return (
            <code data-line={dataLine} className={className} {...props}>
              {children}
            </code>
          )
        }
        if (
          children &&
          typeof children === 'string' &&
          children.includes('\n')
        ) {
          return <code data-line={dataLine}>{children}</code>
        }
        return (
          <MarkdownInlineCode data-line={dataLine} className={className}>
            {children}
          </MarkdownInlineCode>
        )
      },
    }),
    [
      enableHeadlineLinks,
      markdownLink,
      resolveAssetUrl,
      resolvedMode,
      layout,
      path,
      sheetSource,
    ],
  )

  const tocEntries = useMemo(
    () => (showToc ? extractTocEntries(normalizedContent) : []),
    [showToc, normalizedContent],
  )

  const inFlowRef = useRef<HTMLDivElement>(null)
  const [showStickyToc, setShowStickyToc] = useState(false)
  const showInlineToc = showToc && tocEntries.length > 3 && !showStickyToc
  // Feed the headings only while the inline dropdown is mounted, so its
  // scroll spy listens exactly as long as the dropdown is visible.
  const inlineTocEntries = useMemo(
    () => (showInlineToc ? tocEntries : []),
    [showInlineToc, tocEntries],
  )
  const inlineTocSection = useHeadingsSection(inlineTocEntries, {
    clickable: tocClickable,
  })
  const inlineTocSections = useMemo(
    () => [inlineTocSection],
    [inlineTocSection],
  )

  useEffect(() => {
    if (!showToc || tocEntries.length <= 3) return
    const el = inFlowRef.current
    if (!el) return
    const root = findScrollParent(el)
    const observer = new IntersectionObserver(
      ([entry]) => {
        const sticky = !entry.isIntersecting
        setShowStickyToc(sticky)
        onStickyTocChange?.(sticky)
      },
      { root, threshold: 0 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [showToc, tocEntries.length, onStickyTocChange])

  // Memoized on the resolved markdown string: tree updates (e.g. drag reorder
  // in the sidebar) swap the store's byId identity on every change, and without
  // this the whole remark/rehype pipeline would re-parse and re-render the
  // article on each of those updates even though nothing in it changed.
  const markdownBody = useMemo(
    () => (
      <MarkdownPreviewErrorBoundary resetKey={`${path ?? ''}:${content}`}>
        <>
          <ReactMarkdown
            // singleDollarTextMath disabled: $var in bash/code prose would be parsed
            // as math delimiters and conflict with wikilink preprocessing. Use $$...$$ for math.
            remarkPlugins={[
              [remarkMath, { singleDollarTextMath: false }],
              remarkGfm,
              remarkParagraphAlignment,
              remarkAlertParagraphs,
              remarkCollectTableWidths,
              remarkFlexibleMarkers,
              remarkImageSize,
            ]}
            rehypePlugins={[
              rehypeRaw,
              rehypeLineNumber,
              rehypeCodeFenceLineNumbers,
              rehypeWhitelistStyles,
              [rehypeSanitize, previewSanitizeSchema],
              rehypeApplyTableWidths,
              rehypeOrderedListNumbers,
              // KaTeX runs after sanitizing, like highlighting: its markup is
              // generated from the TeX source (trust stays off, so \htmlClass,
              // \href and friends are refused), and the sanitizer never has to
              // allow KaTeX's class names or SVG for author-written HTML.
              [rehypeKatex, { output: 'html', strict: 'ignore' }],
              [
                rehypeHighlight,
                {
                  languages: syntaxHighlightLanguages,
                },
              ],
            ]}
            components={components}
            urlTransform={transformMarkdownUrl}
          >
            {normalizedContent}
          </ReactMarkdown>
          <div ref={mermaidSandboxRef}></div>
        </>
      </MarkdownPreviewErrorBoundary>
    ),
    [normalizedContent, components, path, content],
  )

  if (!showToc || tocEntries.length <= 3) {
    return markdownBody
  }

  return (
    <>
      <div ref={inFlowRef} className="print:hidden">
        {!showStickyToc && (
          <div className="markdown-preview__toc-inline mb-2 flex sm:mb-4">
            <TocDropdownButton sections={inlineTocSections} />
          </div>
        )}
      </div>
      {markdownBody}
    </>
  )
}
