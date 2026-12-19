import sanitizeHtml from "sanitize-html";

// SECURITY: blog posts arrive as raw HTML from the SEOPilot webhook (POST /api/blog)
// and are rendered with dangerouslySetInnerHTML on /blog/[slug], on the app origin.
// The webhook is authenticated, but this allowlist is the second barrier (defense in
// depth): only the markup an SEO article needs survives. No script/style/iframe/form,
// no event handlers, no style/class attributes, only http(s) or relative URLs.
//
// sanitize-html was chosen over DOMPurify + jsdom: it is allowlist-based, runs in plain
// Node (htmlparser2, no simulated DOM) inside Server Components and Route Handlers, and
// checks URL schemes per tag after decoding entities and stripping control characters.

const SITE_HOSTS = new Set(["dreamoracle.eu", "www.dreamoracle.eu"]);

// rel tokens an article may carry; anything else is dropped.
const ALLOWED_REL_TOKENS = new Set(["nofollow", "sponsored", "ugc", "noopener", "noreferrer"]);

function isExternalHref(href: string | undefined): boolean {
  if (!href) return false;
  // Same normalization sanitize-html applies before its scheme check.
  const normalized = href.replace(/[\x00-\x20]+/g, "");
  if (!/^https?:\/\//i.test(normalized)) return false;
  try {
    return !SITE_HOSTS.has(new URL(normalized).hostname.toLowerCase());
  } catch {
    return true;
  }
}

const BLOG_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "h2", "h3", "h4", "h5", "h6",
    "p", "br", "hr",
    "ul", "ol", "li",
    "a", "img", "figure", "figcaption",
    "strong", "b", "em", "i", "u", "s", "sub", "sup", "mark", "small",
    "blockquote", "q", "cite",
    "code", "pre", "kbd",
    "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
  ],
  allowedAttributes: {
    a: ["href", "title", "rel", "target"],
    img: ["src", "alt", "title", "width", "height", "loading"],
    th: ["colspan", "rowspan", "scope"],
    td: ["colspan", "rowspan"],
  },
  // Links and images: http(s) or relative only. No javascript:, data:, vbscript:, mailto:.
  allowedSchemes: ["http", "https"],
  allowedSchemesByTag: { a: ["http", "https"], img: ["http", "https"] },
  allowedSchemesAppliedToAttributes: ["href", "src", "cite"],
  allowProtocolRelative: false,
  // Unknown tags (div, span, section...) are removed but their text is kept; these
  // tags are removed together with their content.
  disallowedTagsMode: "discard",
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "iframe", "object", "embed", "template", "title", "head", "svg", "math"],
  transformTags: {
    // The page title is the only <h1>; demote article-level <h1> to <h2>.
    h1: "h2",
    a: (tagName, attribs) => {
      const rel = new Set(
        (attribs.rel ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter((token) => ALLOWED_REL_TOKENS.has(token))
      );
      if (isExternalHref(attribs.href) || attribs.target === "_blank") {
        rel.add("noopener");
        rel.add("noreferrer");
      }
      const next = { ...attribs };
      if (next.target !== "_blank") delete next.target;
      if (rel.size > 0) next.rel = [...rel].join(" ");
      else delete next.rel;
      return { tagName, attribs: next };
    },
  },
};

export function sanitizeBlogHtml(html: string | null | undefined): string {
  if (!html) return "";
  return sanitizeHtml(html, BLOG_SANITIZE_OPTIONS);
}
