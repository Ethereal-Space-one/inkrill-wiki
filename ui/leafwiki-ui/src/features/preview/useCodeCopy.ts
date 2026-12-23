import { useCopyFeedback } from '@/lib/useCopyFeedback'
import { ReactNode, isValidElement } from 'react'
import { useTranslation } from 'react-i18next'

export function readTextContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }

  if (Array.isArray(node)) {
    return node.map(readTextContent).join('')
  }

  if (isValidElement<{ children?: ReactNode }>(node)) {
    return readTextContent(node.props.children)
  }

  return ''
}

export function useCodeCopy(code: string) {
  const { t } = useTranslation('viewer')
  const { copied, copyText } = useCopyFeedback(
    code,
    t('codeBlock.copiedToast'),
    t('codeBlock.copyErrorToast'),
  )
  return { copied, copyCode: copyText }
}
