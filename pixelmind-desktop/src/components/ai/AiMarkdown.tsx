import { useMemo, useState } from 'react'
import { Check, Copy, Sparkles } from 'lucide-react'

/** Phân tích các thành phần nội dòng: in đậm, in nghiêng, code, liên kết URL. */
export const renderInline = (text: string) => {
  const parts = text
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\bhttps?:\/\/[^\s)<>]+)/g)
    .filter(Boolean)
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <b key={index}>{part.slice(2, -2)}</b>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a key={index} href={part} target="_blank" rel="noreferrer" className="pm-ai-link">
          {part}
        </a>
      )
    }
    return <span key={index}>{part}</span>
  })
}

const CodeBlock = ({ lang, code }: { lang: string; code: string }) => {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }
  return (
    <div className="pm-ai-codeblock">
      <div className="pm-ai-codeblock__bar">
        <span>{lang || 'code'}</span>
        <button className="pm-ai-codeblock__copy" onClick={handleCopy} type="button">
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? 'Đã sao chép' : 'Sao chép'}</span>
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  )
}

interface ParsedBlock {
  type: 'p' | 'ol' | 'ul' | 'quote' | 'heading' | 'code'
  level?: number
  lang?: string
  code?: string
  items?: string[]
  text?: string
}

function parseTextBlocks(text: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = []
  const rawParagraphs = text.split(/\r?\n\r?\n/)

  for (const para of rawParagraphs) {
    const trimmed = para.trim()
    if (!trimmed) continue

    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0)
    if (lines.length === 0) continue

    let currentList: { type: 'ol' | 'ul'; items: string[] } | null = null
    const flushList = () => {
      if (currentList) {
        blocks.push(currentList)
        currentList = null
      }
    }

    for (const rawLine of lines) {
      const line = rawLine.trim()
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/)
      const olMatch = line.match(/^(\d+)\.\s+(.*)$/)
      const ulMatch = line.match(/^[-*•]\s+(.*)$/)
      const quoteMatch = line.match(/^>\s+(.*)$/)

      if (headingMatch) {
        flushList()
        blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2] })
      } else if (olMatch) {
        if (!currentList || currentList.type !== 'ol') {
          flushList()
          currentList = { type: 'ol', items: [] }
        }
        currentList.items.push(olMatch[2])
      } else if (ulMatch) {
        if (!currentList || currentList.type !== 'ul') {
          flushList()
          currentList = { type: 'ul', items: [] }
        }
        currentList.items.push(ulMatch[1])
      } else if (quoteMatch) {
        flushList()
        blocks.push({ type: 'quote', text: quoteMatch[1] })
      } else {
        flushList()
        blocks.push({ type: 'p', text: line })
      }
    }
    flushList()
  }

  return blocks
}

function parseAiMessage(rawText: string): {
  agentBadge: string | null
  blocks: ParsedBlock[]
} {
  let text = rawText || ''
  let agentBadge: string | null = null

  const badgeMatch = text.match(/^▶\s*([^\r\n]+?)(?:\r?\n+|$)/)
  if (badgeMatch) {
    const candidate = badgeMatch[1].trim()
    if (candidate.length < 90) {
      agentBadge = candidate
      text = text.slice(badgeMatch[0].length).trim()
    }
  }

  const blocks: ParsedBlock[] = []
  const codeBlockRegex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = codeBlockRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      blocks.push(...parseTextBlocks(text.slice(lastIndex, match.index)))
    }
    blocks.push({
      type: 'code',
      lang: match[1] || '',
      code: match[2].trimEnd(),
    })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    const remaining = text.slice(lastIndex)
    const unclosedMatch = remaining.match(/```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*)$/)
    if (unclosedMatch) {
      const beforeCode = remaining.slice(0, unclosedMatch.index)
      if (beforeCode.trim()) blocks.push(...parseTextBlocks(beforeCode))
      blocks.push({
        type: 'code',
        lang: unclosedMatch[1] || '',
        code: unclosedMatch[2],
      })
    } else {
      blocks.push(...parseTextBlocks(remaining))
    }
  }

  return { agentBadge, blocks }
}

export const AiMessageContent = ({ text, isUser }: { text: string; isUser?: boolean }) => {
  const parsedSource = isUser ? '' : text
  const { agentBadge, blocks } = useMemo(() => parseAiMessage(parsedSource), [parsedSource])

  if (isUser) {
    return <div className="pm-ai-user-text">{renderInline(text)}</div>
  }

  return (
    <div className="pm-ai-message-content">
      {agentBadge && (
        <div className="pm-ai-agent-pill">
          <Sparkles size={10} className="pm-ai-agent-pill__icon" />
          <span>{agentBadge}</span>
        </div>
      )}
      <div className="pm-ai-markdown">
        {blocks.map((block, idx) => {
          if (block.type === 'code') {
            return <CodeBlock key={idx} lang={block.lang || ''} code={block.code || ''} />
          }
          if (block.type === 'heading') {
            if (block.level === 1) return <h2 key={idx} className="pm-ai-h2">{renderInline(block.text || '')}</h2>
            if (block.level === 2) return <h3 key={idx} className="pm-ai-h3">{renderInline(block.text || '')}</h3>
            return <h4 key={idx} className="pm-ai-h4">{renderInline(block.text || '')}</h4>
          }
          if (block.type === 'ol') {
            return (
              <ol key={idx} className="pm-ai-ol">
                {(block.items || []).map((item, itemIdx) => (
                  <li key={itemIdx} className="pm-ai-li">
                    {renderInline(item)}
                  </li>
                ))}
              </ol>
            )
          }
          if (block.type === 'ul') {
            return (
              <ul key={idx} className="pm-ai-ul">
                {(block.items || []).map((item, itemIdx) => (
                  <li key={itemIdx} className="pm-ai-li">
                    {renderInline(item)}
                  </li>
                ))}
              </ul>
            )
          }
          if (block.type === 'quote') {
            return (
              <blockquote key={idx} className="pm-ai-quote">
                {renderInline(block.text || '')}
              </blockquote>
            )
          }
          return (
            <p key={idx} className="pm-ai-p">
              {renderInline(block.text || '')}
            </p>
          )
        })}
      </div>
    </div>
  )
}
