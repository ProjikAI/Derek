import { useMemo } from "react";

/**
 * Renders the discovery brief Markdown the engine produces. A deliberately small renderer:
 * headings, lists, block quotes, bold, inline code, links and the transcript anchors.
 */
export function BriefView({ markdown, email, onCopy }: { markdown: string; email?: string; onCopy?: (text: string) => void }) {
  const html = useMemo(() => renderMarkdown(markdown), [markdown]);
  return (
    <div className="qp-brief">
      <div className="qp-brief-actions">
        {onCopy && (
          <>
            <button className="qp-btn" onClick={() => onCopy(markdown)}>
              Copy brief (Markdown)
            </button>
            {email && (
              <button className="qp-btn" onClick={() => onCopy(email)}>
                Copy follow-up email
              </button>
            )}
          </>
        )}
      </div>
      <article className="qp-md" dangerouslySetInnerHTML={{ __html: html }} />
      {email && (
        <section>
          <h2>Draft follow-up email</h2>
          <pre className="qp-email">{email}</pre>
        </section>
      )}
    </div>
  );
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inline(s: string): string {
  return esc(s)
    .replace(/&lt;a id=&quot;(L\d+)&quot;&gt;&lt;\/a&gt;/g, '<a id="$1"></a>')
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((#L\d+)\)/g, '<a href="$2">$1</a>');
}

export function renderMarkdown(md: string): string {
  const out: string[] = [];
  let list = false;
  for (const raw of md.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const li = line.match(/^- (.*)$/);
    if (!li && list) {
      out.push("</ul>");
      list = false;
    }
    if (li) {
      if (!list) out.push("<ul>");
      list = true;
      out.push(`<li>${inline(li[1]!)}</li>`);
    } else if (/^### /.test(line)) out.push(`<h3>${inline(line.slice(4))}</h3>`);
    else if (/^## /.test(line)) out.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (/^# /.test(line)) out.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (/^> /.test(line)) out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push("</ul>");
  return out.join("\n");
}
