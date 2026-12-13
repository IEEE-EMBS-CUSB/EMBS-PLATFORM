import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface EventDescriptionMarkdownProps {
  content: string;
  className?: string;
}

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const INLINE_TOKEN_RE =
  /\\([\\`*_{}[\]()#+\-.!~])|`([^`\n]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([\s\S]+?)\*\*\*|\*\*([\s\S]+?)\*\*|(?<![\w])__([\s\S]+?)__(?![\w])|~~([\s\S]+?)~~|\*([^*\n]+)\*|(?<![\w])_([^_\n]+)_(?![\w])|(https?:\/\/[^\s<]+)/g;

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;

  const tokenRe = new RegExp(INLINE_TOKEN_RE.source, "g");
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-t${tokenIndex++}`;
    const [
      fullMatch,
      escapedChar,
      inlineCode,
      linkLabel,
      linkUrl,
      boldItalic,
      boldStar,
      boldUnder,
      strike,
      italicStar,
      italicUnder,
      bareUrl,
    ] = match;

    if (escapedChar !== undefined) {
      nodes.push(escapedChar);
    } else if (inlineCode !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-[#f5edf7] px-1.5 py-0.5 font-mono text-[0.85em] text-[#5a1b63]"
        >
          {inlineCode}
        </code>
      );
    } else if (linkLabel !== undefined && linkUrl !== undefined) {
      const safeHref = sanitizeHref(linkUrl);
      if (safeHref) {
        nodes.push(
          <a
            key={key}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#00629b] underline decoration-[#00629b]/40 underline-offset-2 hover:text-[#002855] hover:decoration-[#002855]"
          >
            {renderInlineMarkdown(linkLabel, `${key}-l`)}
          </a>
        );
      } else {
        nodes.push(
          <Fragment key={key}>
            {renderInlineMarkdown(linkLabel, `${key}-u`)}
          </Fragment>
        );
      }
    } else if (boldItalic !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          <em>{renderInlineMarkdown(boldItalic, `${key}-bi`)}</em>
        </strong>
      );
    } else if (boldStar !== undefined || boldUnder !== undefined) {
      const inner = boldStar ?? boldUnder ?? "";
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {renderInlineMarkdown(inner, `${key}-b`)}
        </strong>
      );
    } else if (strike !== undefined) {
      nodes.push(
        <s key={key} className="opacity-80">
          {renderInlineMarkdown(strike, `${key}-s`)}
        </s>
      );
    } else if (italicStar !== undefined || italicUnder !== undefined) {
      const inner = italicStar ?? italicUnder ?? "";
      nodes.push(
        <em key={key}>{renderInlineMarkdown(inner, `${key}-i`)}</em>
      );
    } else if (bareUrl !== undefined) {
      let urlPart = bareUrl;
      let trailing = "";
      while (/[.,;:!?)]$/.test(urlPart)) {
        if (urlPart.endsWith(")")) {
          const opens = (urlPart.match(/\(/g) ?? []).length;
          const closes = (urlPart.match(/\)/g) ?? []).length;
          if (opens >= closes) break;
        }
        trailing = urlPart.slice(-1) + trailing;
        urlPart = urlPart.slice(0, -1);
      }
      const safeHref = sanitizeHref(urlPart);
      if (safeHref) {
        nodes.push(
          <Fragment key={key}>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all font-medium text-[#00629b] underline decoration-[#00629b]/40 underline-offset-2 hover:text-[#002855] hover:decoration-[#002855]"
            >
              {urlPart}
            </a>
            {trailing}
          </Fragment>
        );
      } else {
        nodes.push(fullMatch);
      }
    } else {
      nodes.push(fullMatch);
    }

    lastIndex = match.index + fullMatch.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

type MarkdownBlock =
  | { type: "blank" }
  | { type: "hr" }
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "code"; text: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "paragraph"; lines: string[] };

const HEADING_RE = /^(#{1,3})\s+(.*)$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const UL_RE = /^[ \t]*[-*+]\s+(.*)$/;
const OL_RE = /^[ \t]*\d+\.\s+(.*)$/;
const BLOCKQUOTE_RE = /^[ \t]*>[ \t]?(.*)$/;
const FENCE_RE = /^[ \t]*```/;

function isBlankLine(line: string): boolean {
  return line.trim().length === 0;
}

function isBlockStart(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line) ||
    BLOCKQUOTE_RE.test(line)
  );
}

function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blank line(s): 1 blank line separates blocks naturally; extra blank lines are preserved explicitly
    if (isBlankLine(line)) {
      let blankCount = 0;
      while (i < lines.length && isBlankLine(lines[i])) {
        blankCount += 1;
        i += 1;
      }
      const isBetweenBlocks = blocks.length > 0 && i < lines.length;
      const preservedBlanks = isBetweenBlocks
        ? Math.max(0, blankCount - 1)
        : blankCount;
      for (let b = 0; b < preservedBlanks; b += 1) {
        blocks.push({ type: "blank" });
      }
      continue;
    }

    // Fenced code block
    if (FENCE_RE.test(line)) {
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && FENCE_RE.test(lines[i])) {
        i += 1;
      }
      blocks.push({ type: "code", text: codeLines.join("\n") });
      continue;
    }

    // Heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length as 1 | 2 | 3,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qMatch = BLOCKQUOTE_RE.exec(lines[i]);
        if (!qMatch) break;
        quoteLines.push(qMatch[1]);
        i += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    // Unordered list
    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const ulMatch = UL_RE.exec(lines[i]);
        if (!ulMatch) break;
        items.push(ulMatch[1]);
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list
    if (OL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const olMatch = OL_RE.exec(lines[i]);
        if (!olMatch) break;
        items.push(olMatch[1]);
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Paragraph (preserve internal line breaks and spaces)
    const paraLines: string[] = [];
    while (i < lines.length && !isBlankLine(lines[i]) && !isBlockStart(lines[i])) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}

export function EventDescriptionMarkdown({
  content,
  className,
}: EventDescriptionMarkdownProps) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;

  return (
    <div
      className={cn(
        "space-y-2.5 text-sm leading-relaxed text-muted-foreground break-words",
        className
      )}
    >
      {blocks.map((block, idx) => {
        const key = `md-b-${idx}`;

        if (block.type === "blank") {
          return (
            <div
              key={key}
              data-md-blank-line="true"
              className="h-[1.25em]"
              aria-hidden="true"
            />
          );
        }

        if (block.type === "hr") {
          return <hr key={key} className="border-border" />;
        }

        if (block.type === "code") {
          return (
            <pre
              key={key}
              className="overflow-x-auto rounded-lg border border-border bg-[#f8f9fb] p-3 font-mono text-xs text-[#002855] whitespace-pre"
            >
              <code>{block.text}</code>
            </pre>
          );
        }

        if (block.type === "heading") {
          const rendered = renderInlineMarkdown(block.text, key);
          if (block.level === 1) {
            return (
              <h2
                key={key}
                className="font-heading text-base font-bold text-[#002855] whitespace-pre-wrap"
              >
                {rendered}
              </h2>
            );
          }
          if (block.level === 2) {
            return (
              <h3
                key={key}
                className="font-heading text-sm font-bold text-[#002855] whitespace-pre-wrap"
              >
                {rendered}
              </h3>
            );
          }
          return (
            <h4
              key={key}
              className="font-heading text-sm font-semibold text-[#5a1b63] whitespace-pre-wrap"
            >
              {rendered}
            </h4>
          );
        }

        if (block.type === "blockquote") {
          return (
            <blockquote
              key={key}
              className="border-l-2 border-[#772583]/50 bg-[#f8f9fb] py-1.5 pl-3 pr-2 text-muted-foreground whitespace-pre-wrap"
            >
              {renderInlineMarkdown(block.lines.join("\n"), key)}
            </blockquote>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={key} className="list-disc space-y-1 pl-5">
              {block.items.map((item, itemIdx) => (
                <li
                  key={`${key}-li-${itemIdx}`}
                  className="whitespace-pre-wrap break-words"
                >
                  {renderInlineMarkdown(item, `${key}-li-${itemIdx}`)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol key={key} className="list-decimal space-y-1 pl-5">
              {block.items.map((item, itemIdx) => (
                <li
                  key={`${key}-li-${itemIdx}`}
                  className="whitespace-pre-wrap break-words"
                >
                  {renderInlineMarkdown(item, `${key}-li-${itemIdx}`)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={key} className="whitespace-pre-wrap break-words">
            {renderInlineMarkdown(block.lines.join("\n"), key)}
          </p>
        );
      })}
    </div>
  );
}
