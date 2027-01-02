"use client";

import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { safeUrl } from "./lib/url";
import { CopyButton } from "./primitives";

function plainText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).join("");
  if (node && typeof node === "object" && "props" in node) return plainText((node.props as { children?: React.ReactNode }).children);
  return "";
}

const components: Components = {
  a: ({ href, children }) =>
    href ? <a href={href} title={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <span>{children}</span>,
  // Never loaded: an address in a reply could carry private text to another server.
  img: ({ src, alt }) => {
    const url = typeof src === "string" ? src : "";
    return url ? <a href={url} title={url} target="_blank" rel="noopener noreferrer nofollow">Image: {alt || url}</a> : <span>Image: {alt || "no address"}</span>;
  },
  pre: ({ children }) => {
    const text = plainText(children).replace(/\n$/, "");
    const language = /language-([\w+-]+)/.exec((children as { props?: { className?: string } })?.props?.className ?? "")?.[1];
    return (
      <div className="md-code">
        <div className="flex h-8 items-center justify-between pr-1 pl-3 text-xs text-muted-foreground">
          <span>{language ?? "text"}</span>
          <CopyButton text={text} label="Copy code" />
        </div>
        <pre tabIndex={0}>{children}</pre>
      </div>
    );
  },
  table: ({ children }) => <div className="md-table" tabIndex={0}><table>{children}</table></div>,
};

const plugins = [remarkGfm];

/** Text from the model is untrusted. Raw HTML in it is shown as text, because no HTML plugin is used. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={safeUrl}>{text}</ReactMarkdown>
    </div>
  );
});
