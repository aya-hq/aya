// Rich text pasted into a conversation composer becomes Markdown: an agent reads links, lists, headings, emphasis,
// code and tables as Markdown, and the clipboard's plain text loses all of them. Text without that structure (a code
// editor's coloured spans, a plain paragraph) keeps the clipboard's plain text.
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";

const SKIPPED = new Set(["script", "style", "head", "meta", "title", "noscript", "template", "svg", "button", "input", "select", "textarea"]);
const BLOCKS = new Set(["p", "div", "section", "article", "header", "footer", "main", "aside", "nav", "figure", "figcaption", "address", "details", "summary", "dl", "dt", "dd"]);
const STRUCTURE = /<(a\s[^>]*href|ul|ol|h[1-6]|table|blockquote|pre|code|strong|em|del|s)\b|<(b|i)\b(?![^>]*font-weight:\s*(normal|400))|font-weight:\s*(bold|[6-9]00)|font-style:\s*italic/i;

const isElement = (node: ChildNode): node is Element => node.type === "tag" || node.type === "script" || node.type === "style";
const style = (el: Element) => (el.attribs.style || "").toLowerCase();
const bold = (el: Element) => {
  const css = style(el);
  if (/font-weight:\s*(normal|[1-4]00)\b/.test(css)) return false;
  return el.name === "strong" || el.name === "b" || /font-weight:\s*(bold|[6-9]00)\b/.test(css);
};
const italic = (el: Element) => !/font-style:\s*normal/.test(style(el)) && (el.name === "em" || el.name === "i" || /font-style:\s*italic/.test(style(el)));
const textOf = (node: ChildNode): string => node.type === "text" ? node.data : isElement(node) ? node.children.map(textOf).join("") : "";
const safeUrl = (url: string | undefined) => url && /^(https?:|mailto:)/i.test(url.trim()) ? url.trim() : null;
const wrap = (mark: string, text: string) => {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return match[2] ? `${match[1]}${mark}${match[2]}${mark}${match[3]}` : text;
};

function inline(nodes: ChildNode[], inPre = false): string {
  return nodes.map(node => {
    if (node.type === "text") return inPre ? node.data : node.data.replace(/\s+/g, " ");
    if (!isElement(node) || SKIPPED.has(node.name)) return "";
    if (node.name === "br") return "\n";
    if (node.name === "img") {
      const src = safeUrl(node.attribs.src), alt = (node.attribs.alt || "").trim();
      return src ? `![${alt}](${src})` : alt;
    }
    if (node.name === "code" && !inPre) { const code = textOf(node); return code ? `\`${code.replace(/`/g, "\\`")}\`` : ""; }
    let content = inline(node.children, inPre);
    if (node.name === "a") { const href = safeUrl(node.attribs.href); const label = content.trim(); if (href && label) content = label === href ? `<${href}>` : `[${label}](${href})`; }
    if (bold(node)) content = wrap("**", content);
    if (italic(node)) content = wrap("*", content);
    if (node.name === "del" || node.name === "s" || node.name === "strike") content = wrap("~~", content);
    return content;
  }).join("");
}

function table(el: Element): string {
  const rows: string[][] = [];
  const collect = (node: ChildNode) => {
    if (!isElement(node)) return;
    if (node.name === "tr") rows.push(node.children.filter(isElement).filter(c => c.name === "td" || c.name === "th").map(c => inline(c.children).trim().replace(/\|/g, "\\|").replace(/\n+/g, " ")));
    else node.children.forEach(collect);
  };
  el.children.forEach(collect);
  if (!rows.length) return "";
  const width = Math.max(...rows.map(r => r.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  return [line(rows[0]), `| ${Array(width).fill("---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n");
}

function blocks(nodes: ChildNode[], indent = ""): string {
  const out: string[] = [];
  let run: ChildNode[] = [];
  const flush = () => {
    const text = inline(run).split("\n").map(l => l.trim()).join("\n").trim();
    if (text) out.push(text);
    run = [];
  };
  for (const node of nodes) {
    if (!isElement(node)) { run.push(node); continue; }
    if (SKIPPED.has(node.name)) continue;
    const heading = /^h([1-6])$/.exec(node.name);
    if (heading) { flush(); const text = inline(node.children).trim(); if (text) out.push(`${"#".repeat(Number(heading[1]))} ${text}`); continue; }
    if (node.name === "ul" || node.name === "ol") {
      flush();
      let n = Number(node.attribs.start) || 1;
      const items = node.children.filter(isElement).filter(c => c.name === "li").map(li => {
        const marker = node.name === "ol" ? `${n++}. ` : "- ";
        // A list inside an item follows its text on the next line, as Markdown nests it.
        const body = blocks(li.children, " ".repeat(marker.length)).trimStart().replace(/\n\n(?=\s*(?:- |\d+\. ))/g, "\n");
        return marker + body;
      });
      if (items.length) out.push(items.join("\n"));
      continue;
    }
    if (node.name === "pre") {
      flush();
      const lang = /(?:^|\s)(?:language|lang)-([\w+-]+)/.exec(`${node.attribs.class || ""} ${node.children.filter(isElement).map(c => c.attribs.class || "").join(" ")}`)?.[1] ?? "";
      const code = textOf(node).replace(/\n$/, "");
      out.push(`\`\`\`${lang}\n${code}\n\`\`\``);
      continue;
    }
    if (node.name === "blockquote") { flush(); const text = blocks(node.children); if (text) out.push(text.split("\n").map(l => l ? `> ${l}` : ">").join("\n")); continue; }
    if (node.name === "table") { flush(); const text = table(node); if (text) out.push(text); continue; }
    if (node.name === "hr") { flush(); out.push("---"); continue; }
    if (BLOCKS.has(node.name) || node.name === "li") {
      // A wrapper that holds only inline content stays in the current run unless it is a paragraph-like block.
      flush(); const text = blocks(node.children); if (text) out.push(text); continue;
    }
    run.push(node);
  }
  flush();
  const joined = out.join("\n\n");
  return indent ? joined.split("\n").map((l, i) => i === 0 || !l ? l : indent + l).join("\n") : joined;
}

/** Markdown for a rich paste, or null when the clipboard's plain text says the same. */
export function clipboardMarkdown(html: string, plain: string): string | null {
  if (!html || !STRUCTURE.test(html)) return null;
  // Code editors copy coloured spans in preformatted blocks: the plain text is the code, indentation and all.
  if (/white-space:\s*pre/i.test(html) && !/<(ul|ol|h[1-6]|table|a\s)/i.test(html)) return null;
  const body = html.replace(/^[\s\S]*?<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, "");
  const markdown = blocks(parseDocument(body, { decodeEntities: true }).children).replace(/\n{3,}/g, "\n\n").trim();
  if (!markdown) return null;
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  return normalize(markdown) === normalize(plain) ? null : markdown;
}
