import { useEffect, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

interface MarkdownViewerProps {
  content: string;
  docPath: string;
  onNavigateDoc?: (path: string) => void;
  authFetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

function resolveRelativeAssetPath(docPath: string, rawTarget: string): string {
  const clean = rawTarget.split('#')[0].split('?')[0].trim();
  if (/^https?:\/\//i.test(clean) || clean.startsWith('data:')) return clean;
  if (clean.startsWith('/')) {
    const trimmed = clean.replace(/^\/+/, '');
    if (
      (trimmed.startsWith('docs/') || trimmed.startsWith('assets/')) &&
      /\.(png|jpe?g|webp|svg|gif)$/i.test(trimmed)
    ) {
      return `/api/admin/memory/doc-asset?path=${encodeURIComponent(trimmed)}`;
    }
    return clean;
  }

  const baseParts = docPath.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  const resolved = baseParts.join('/');
  if (
    (resolved.startsWith('docs/') || resolved.startsWith('assets/')) &&
    /\.(png|jpe?g|webp|svg|gif)$/i.test(resolved)
  ) {
    return `/api/admin/memory/doc-asset?path=${encodeURIComponent(resolved)}`;
  }
  return resolved;
}

function resolveDocLinkTarget(docPath: string, rawHref: string): string | null {
  if (/^https?:\/\//i.test(rawHref) || rawHref.startsWith('#')) return null;
  const clean = rawHref.split('#')[0].trim();
  if (!clean.endsWith('.md') && !clean.endsWith('.json')) return null;
  if (clean.startsWith('/')) {
    return clean.replace(/^\/+/, '');
  }
  const baseParts = docPath.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

function CodeBlock({ className, children }: { className?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const langMatch = className?.match(/language-([\w-]+)/);
  const lang = langMatch?.[1] || '';
  const text = String(children ?? '').replace(/\n$/, '');

  const handleCopy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-3.5 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] overflow-hidden">
      <div className="px-3.5 py-1.5 border-b border-[#E5E0D5] dark:border-[#262B36] bg-[#F3F0EA]/80 dark:bg-[#171A21] flex items-center justify-between text-[11px] text-[#57534E] dark:text-[#9CA3AF]">
        <span className="font-mono">{lang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[#57534E] dark:text-[#9CA3AF] hover:text-[#1C1917] dark:hover:text-[#ECEEF2] transition-colors"
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono text-[#1C1917] dark:text-[#ECEEF2] overflow-x-auto leading-relaxed">
        <code>{text}</code>
      </pre>
    </div>
  );
}

function DocImage({
  src,
  alt,
  authFetch,
}: {
  src: string;
  alt: string;
  authFetch?: (input: string, init?: RequestInit) => Promise<Response>;
}) {
  const isProtected = src.startsWith('/api/admin/memory/doc-asset');
  const [resolvedUrl, setResolvedUrl] = useState<string>(isProtected ? '' : src);

  useEffect(() => {
    if (!isProtected || !authFetch) {
      setResolvedUrl(src);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    void authFetch(src)
      .then(async (res) => {
        if (!res.ok) return;
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [src, isProtected, authFetch]);

  return (
    <figure className="my-4 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] overflow-hidden">
      {resolvedUrl ? (
        <img
          src={resolvedUrl}
          alt={alt || 'Documentation diagram'}
          referrerPolicy="no-referrer"
          className="w-full h-auto block"
          loading="lazy"
        />
      ) : (
        <div className="py-8 text-center text-xs text-[#57534E] dark:text-[#9CA3AF]">
          Loading diagram...
        </div>
      )}
      {alt && (
        <figcaption className="px-3.5 py-2 text-xs text-[#57534E] dark:text-[#9CA3AF] border-t border-[#E5E0D5] dark:border-[#262B36] bg-[#FFFFFF]/70 dark:bg-[#171A21]">
          {alt}
        </figcaption>
      )}
    </figure>
  );
}

export function MarkdownViewer({
  content,
  docPath,
  onNavigateDoc,
  authFetch,
}: MarkdownViewerProps) {
  const renderedContent =
    docPath.endsWith('.json') && !content.trimStart().startsWith('```')
      ? `\`\`\`json\n${content}\n\`\`\``
      : content;

  return (
    <div className="space-y-1 text-sm text-[#1C1917] dark:text-[#ECEEF2] leading-relaxed">
      <Markdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url}
        components={{
          h1: ({ children }) => (
            <h1 className="text-xl font-semibold text-[#1C1917] dark:text-[#ECEEF2] tracking-tight mt-2 mb-3 pb-2 border-b border-[#E5E0D5] dark:border-[#262B36]">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#ECEEF2] mt-6 mb-2.5 pb-1.5 border-b border-[#E5E0D5] dark:border-[#262B36]">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#ECEEF2] mt-4 mb-2">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-xs font-semibold tracking-wide text-[#57534E] dark:text-[#9CA3AF] mt-3 mb-1.5">
              {children}
            </h4>
          ),
          p: ({ node, children }) => {
            const hasImage = Boolean(
              node?.children?.some(
                (child) => child.type === 'element' && child.tagName === 'img'
              )
            );
            if (hasImage) {
              return (
                <div className="my-2.5 text-sm text-[#1C1917] dark:text-[#ECEEF2] leading-relaxed">
                  {children}
                </div>
              );
            }
            return (
              <p className="my-2.5 text-sm text-[#1C1917] dark:text-[#ECEEF2] leading-relaxed">
                {children}
              </p>
            );
          },
          a: ({ href = '', children }) => {
            const internalDoc = resolveDocLinkTarget(docPath, href);
            if (internalDoc && onNavigateDoc) {
              return (
                <button
                  type="button"
                  onClick={() => onNavigateDoc(internalDoc)}
                  className="text-[#1D4ED8] dark:text-[#60A5FA] hover:underline underline-offset-2 text-left"
                >
                  {children}
                </button>
              );
            }
            if (/^https?:\/\//i.test(href)) {
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#1D4ED8] dark:text-[#60A5FA] hover:underline underline-offset-2"
                >
                  {children}
                </a>
              );
            }
            return (
              <span className="text-[#1C1917] dark:text-[#ECEEF2] underline decoration-[#D6D3D1] dark:decoration-[#4B5563]">
                {children}
              </span>
            );
          },
          img: ({ src = '', alt = '' }) => {
            const resolvedSrc = resolveRelativeAssetPath(docPath, src);
            return <DocImage src={resolvedSrc} alt={alt} authFetch={authFetch} />;
          },
          ul: ({ children }) => (
            <ul className="my-2.5 pl-5 list-disc space-y-1.5 text-sm text-[#1C1917] dark:text-[#ECEEF2] marker:text-[#57534E] dark:marker:text-[#9CA3AF]">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-2.5 pl-5 list-decimal space-y-1.5 text-sm text-[#1C1917] dark:text-[#ECEEF2] marker:text-[#57534E] dark:marker:text-[#9CA3AF]">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          input: ({ checked, type }) => {
            if (type !== 'checkbox') return null;
            return (
              <input
                type="checkbox"
                checked={Boolean(checked)}
                readOnly
                aria-label={checked ? 'Completed task' : 'Pending task'}
                className="mr-2 align-middle rounded border-[#D6D3D1] dark:border-[#374151] accent-emerald-600 dark:accent-emerald-500"
              />
            );
          },
          blockquote: ({ children }) => (
            <blockquote className="my-3 px-4 py-2.5 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] bg-[#FAF8F4] dark:bg-[#111317] text-xs text-[#57534E] dark:text-[#9CA3AF] space-y-1">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-5 border-[#E5E0D5] dark:border-[#262B36]" />,
          strong: ({ children }) => (
            <strong className="font-semibold text-[#1C1917] dark:text-[#ECEEF2]">{children}</strong>
          ),
          em: ({ children }) => (
            <em className="italic text-[#1C1917] dark:text-[#ECEEF2]">{children}</em>
          ),
          del: ({ children }) => (
            <del className="line-through text-[#57534E] dark:text-[#9CA3AF]">{children}</del>
          ),
          table: ({ children }) => (
            <div className="my-4 rounded-lg border border-[#E5E0D5] dark:border-[#262B36] overflow-x-auto bg-[#FAF8F4]/60 dark:bg-[#111317]/60">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[#FAF8F4] dark:bg-[#171A21] border-b border-[#E5E0D5] dark:border-[#262B36] text-[#1C1917] dark:text-[#ECEEF2]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-[#E5E0D5]/70 dark:divide-[#262B36]/70">
              {children}
            </tbody>
          ),
          tr: ({ children }) => (
            <tr className="hover:bg-[#FAF8F4]/70 dark:hover:bg-[#1E232D]/40">{children}</tr>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-semibold text-[#1C1917] dark:text-[#ECEEF2] whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2 text-[#57534E] dark:text-[#9CA3AF] align-top">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => {
            const isBlock =
              Boolean(className?.includes('language-')) || String(children).includes('\n');
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code className="px-1.5 py-0.5 rounded bg-[#FAF8F4] dark:bg-[#111317] border border-[#E5E0D5] dark:border-[#262B36] text-[#1C1917] dark:text-[#ECEEF2] font-mono text-[11px]">
                {children}
              </code>
            );
          },
        }}
      >
        {renderedContent}
      </Markdown>
    </div>
  );
}
