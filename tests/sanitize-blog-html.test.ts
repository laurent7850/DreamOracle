// Blog HTML sanitization tests.
//
// SECURITY: /blog/[slug] renders post.content with dangerouslySetInnerHTML on the app
// origin. These tests pin the allowlist: active content is removed, article markup stays.
import { randomUUID } from "node:crypto";

import { NextRequest } from "next/server";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import * as blogRoute from "@/app/api/blog/route";
import BlogPostPage from "@/app/(marketing)/blog/[slug]/page";
import { prisma } from "@/lib/db";
import { sanitizeBlogHtml } from "@/lib/sanitize-blog-html";

const XSS_CONTENT =
  '<h2>Titre</h2><p>Texte</p><script>alert(1)</script><img src="x" onerror="alert(2)">' +
  '<a href="javascript:alert(3)">lien</a><iframe src="https://evil.example"></iframe>';

/** The __html strings a React element tree passes to dangerouslySetInnerHTML. */
function collectInnerHtml(node: unknown, seen = new Set<unknown>(), out: string[] = []): string[] {
  if (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const value = node as Record<string, unknown>;
    const inner = value.dangerouslySetInnerHTML as { __html?: unknown } | undefined;
    if (inner && typeof inner.__html === "string") out.push(inner.__html);
    for (const child of Object.values(value)) collectInnerHtml(child, seen, out);
  }
  return out;
}

function publish(body: unknown, secret: string) {
  return blogRoute.POST(
    new NextRequest(new URL("/api/blog", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify(body),
    })
  );
}

describe("sanitizeBlogHtml: removes active content", () => {
  it("strips <script> elements and their content", () => {
    const out = sanitizeBlogHtml('<p>Avant</p><script>alert(document.cookie)</script><p>Après</p>');
    expect(out).toBe("<p>Avant</p><p>Après</p>");
    expect(out).not.toMatch(/script|alert/i);
  });

  it("strips scripts hidden behind case, attributes and nesting", () => {
    const out = sanitizeBlogHtml(
      '<SCRIPT src="https://evil.example/x.js"></SCRIPT><div><scr<script>x</script>ipt>alert(1)</div>'
    );
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toContain("evil.example");
  });

  it("strips inline event handlers such as onerror and onclick", () => {
    const out = sanitizeBlogHtml(
      '<img src="https://cdn.example.com/a.jpg" onerror="alert(1)" alt="rêve">' +
        '<p onclick="alert(2)" onmouseover="alert(3)">Texte</p>'
    );
    expect(out).not.toMatch(/\bon\w+=/i);
    expect(out).not.toContain("alert");
    expect(out).toContain('<img src="https://cdn.example.com/a.jpg" alt="rêve" />');
    expect(out).toContain("<p>Texte</p>");
  });

  it("removes javascript:, data: and vbscript: URLs, including obfuscated ones", () => {
    const payloads = [
      '<a href="javascript:alert(1)">a</a>',
      '<a href="JaVaScRiPt:alert(1)">b</a>',
      '<a href="  javascript:alert(1)">c</a>',
      '<a href="java&#x09;script:alert(1)">d</a>',
      '<a href="&#106;avascript:alert(1)">e</a>',
      '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">f</a>',
      '<a href="vbscript:msgbox(1)">g</a>',
      '<img src="javascript:alert(1)" alt="h">',
      '<img src="data:image/svg+xml,<svg onload=alert(1)>" alt="i">',
    ];
    for (const payload of payloads) {
      const out = sanitizeBlogHtml(payload);
      expect(out, payload).not.toMatch(/javascript|vbscript|data:|alert|msgbox/i);
      expect(out, payload).not.toMatch(/\b(href|src)=/i);
    }
  });

  it("refuses protocol-relative links that would leave the site", () => {
    expect(sanitizeBlogHtml('<a href="//evil.example/x">x</a>')).toBe("<a>x</a>");
  });

  it("strips iframes, objects, embeds, forms, styles and SVG", () => {
    const out = sanitizeBlogHtml(
      '<iframe src="https://evil.example"></iframe>' +
        '<object data="https://evil.example/x.swf"></object>' +
        '<embed src="https://evil.example/x.swf">' +
        '<form action="https://evil.example"><input name="password"><button>OK</button></form>' +
        "<style>body{display:none}</style>" +
        '<svg><script>alert(1)</script><a xlink:href="javascript:alert(2)">s</a></svg>' +
        '<math><mi xlink:href="javascript:alert(3)">m</mi></math>' +
        "<p>Reste</p>"
    );
    expect(out).not.toMatch(/<(iframe|object|embed|form|input|button|style|svg|math|script)\b/i);
    expect(out).not.toMatch(/evil\.example|alert|display:none/);
    expect(out).toContain("<p>Reste</p>");
  });

  it("drops style, class and id attributes and arbitrary data", () => {
    const out = sanitizeBlogHtml(
      '<p style="position:fixed;inset:0" class="x" id="__next" data-x="1">Texte</p>'
    );
    expect(out).toBe("<p>Texte</p>");
  });

  it("drops heading ids that do not match the strict slug pattern", () => {
    const rejected = [
      "__NEXT_DATA__", // framework global (DOM clobbering)
      "dataLayer", // camelCase analytics global
      "_private",
      "$jquery",
      "Section",
      "1-chiffre", // must start with a letter
      "-tiret",
      "tiret-",
      "double--tiret",
      "avec espace",
      'x" onmouseover="alert(1)',
      "x><script>alert(1)</script>",
      "rêve", // non-ASCII
      "a".repeat(65), // too long
      "",
    ];
    for (const id of rejected) {
      const out = sanitizeBlogHtml(`<h2 id="${id.replace(/"/g, "&quot;")}">T</h2>`);
      expect(out, id).toBe("<h2>T</h2>");
    }
    expect(sanitizeBlogHtml(`<h2 id="${"a".repeat(64)}">T</h2>`)).toBe(`<h2 id="${"a".repeat(64)}">T</h2>`);
  });

  it("keeps ids off every non-heading element", () => {
    expect(sanitizeBlogHtml('<p id="intro">a</p><a id="lien" href="/x">b</a><td id="c">c</td>')).not.toContain("id=");
  });

  it("drops target values other than _blank", () => {
    expect(sanitizeBlogHtml('<a href="/blog" target="_top">x</a>')).toBe('<a href="/blog">x</a>');
  });
});

describe("sanitizeBlogHtml: keeps article markup", () => {
  it("keeps headings, paragraphs, emphasis, lists, quotes and code", () => {
    const article =
      "<h2>Que signifie rêver de l&#39;eau ?</h2>" +
      "<p>Un <strong>rêve</strong> d'eau est <em>souvent</em> lié aux émotions.</p>" +
      "<h3>Les interprétations</h3>" +
      "<ul><li>Eau calme</li><li>Eau agitée</li></ul>" +
      "<ol><li>Premier</li><li>Second</li></ol>" +
      "<blockquote><p>Les rêves sont la voie royale.</p></blockquote>" +
      "<pre><code>const reve = true;</code></pre>" +
      "<p>Ligne<br />suivante</p><hr />";
    const out = sanitizeBlogHtml(article);
    expect(out).toBe(article.replace("&#39;", "'"));
  });

  it("keeps tables with their structure attributes", () => {
    const table =
      "<table><caption>Symboles</caption>" +
      '<thead><tr><th scope="col">Symbole</th><th scope="col">Sens</th></tr></thead>' +
      '<tbody><tr><td>Eau</td><td colspan="2">Émotions</td></tr></tbody></table>';
    expect(sanitizeBlogHtml(table)).toBe(table);
  });

  it("keeps relative and same-site links unchanged", () => {
    expect(sanitizeBlogHtml('<a href="/symbols">Symboles</a>')).toBe('<a href="/symbols">Symboles</a>');
    expect(sanitizeBlogHtml('<a href="#interpretation">Plus bas</a>')).toBe(
      '<a href="#interpretation">Plus bas</a>'
    );
    expect(sanitizeBlogHtml('<a href="https://dreamoracle.eu/blog">Blog</a>')).toBe(
      '<a href="https://dreamoracle.eu/blog">Blog</a>'
    );
  });

  it('adds rel="noopener noreferrer" to external links and keeps SEO rel tokens', () => {
    expect(sanitizeBlogHtml('<a href="https://fr.wikipedia.org/wiki/R%C3%AAve">Wiki</a>')).toBe(
      '<a href="https://fr.wikipedia.org/wiki/R%C3%AAve" rel="noopener noreferrer">Wiki</a>'
    );
    expect(
      sanitizeBlogHtml('<a href="https://partner.example" rel="sponsored opener" target="_blank">P</a>')
    ).toBe('<a href="https://partner.example" rel="sponsored noopener noreferrer" target="_blank">P</a>');
  });

  it("keeps http(s) and relative images with alt text", () => {
    expect(sanitizeBlogHtml('<img src="https://cdn.example.com/lune.webp" alt="Lune" width="800" height="400" loading="lazy">')).toBe(
      '<img src="https://cdn.example.com/lune.webp" alt="Lune" width="800" height="400" loading="lazy" />'
    );
    expect(sanitizeBlogHtml('<img src="/images/lune.webp" alt="">')).toBe('<img src="/images/lune.webp" alt="" />');
  });

  it("demotes <h1> to <h2> (the page title is the only <h1>)", () => {
    expect(sanitizeBlogHtml("<h1>Titre</h1>")).toBe("<h2>Titre</h2>");
  });

  it("keeps slug ids on headings so table-of-contents anchors work", () => {
    const toc =
      '<ul><li><a href="#symboles-courants">Symboles</a></li></ul>' +
      '<h2 id="symboles-courants">Symboles courants</h2>' +
      '<h3 id="introduction">Introduction</h3>' +
      '<h4 id="etape-2">Étape 2</h4>';
    expect(sanitizeBlogHtml(toc)).toBe(toc);
    expect(sanitizeBlogHtml('<h1 id="titre-principal" class="x">T</h1>')).toBe('<h2 id="titre-principal">T</h2>');
  });

  it("unwraps layout tags but keeps their text", () => {
    expect(sanitizeBlogHtml('<div class="wrap"><section><p>Texte</p></section><span>libre</span></div>')).toBe(
      "<p>Texte</p>libre"
    );
  });

  it("returns an empty string for empty content", () => {
    expect(sanitizeBlogHtml(null)).toBe("");
    expect(sanitizeBlogHtml(undefined)).toBe("");
    expect(sanitizeBlogHtml("")).toBe("");
  });
});

describe("blog HTML on the write and render paths", () => {
  const slugs = ["xss-already-stored", "xss-via-webhook", "xss-only-script"];

  afterEach(() => {
    delete process.env.BLOG_WEBHOOK_SECRET;
  });

  afterAll(async () => {
    await prisma.blogPost.deleteMany({ where: { slug: { in: slugs } } });
    await prisma.$disconnect();
  });

  it("renders a post stored before sanitization without its active content", async () => {
    // Simulates a row written by the old, unprotected webhook.
    await prisma.blogPost.create({
      data: { title: "Ancien article", slug: "xss-already-stored", content: XSS_CONTENT },
    });
    const tree = await BlogPostPage({ params: Promise.resolve({ slug: "xss-already-stored" }) });
    const [html] = collectInnerHtml(tree).filter((h) => h.includes("Titre"));
    expect(html).toBe('<h2>Titre</h2><p>Texte</p><img src="x" /><a>lien</a>');
  });

  it("stores only sanitized HTML when the trusted publisher posts an article", async () => {
    const secret = randomUUID();
    process.env.BLOG_WEBHOOK_SECRET = secret;
    const res = await publish({ title: "Nouvel article", slug: "xss-via-webhook", content: XSS_CONTENT }, secret);
    expect(res.status).toBe(200);
    const stored = await prisma.blogPost.findUniqueOrThrow({ where: { slug: "xss-via-webhook" } });
    expect(stored.content).toBe('<h2>Titre</h2><p>Texte</p><img src="x" /><a>lien</a>');
  });

  it("refuses an article whose content is empty once sanitized", async () => {
    const secret = randomUUID();
    process.env.BLOG_WEBHOOK_SECRET = secret;
    const res = await publish(
      { title: "Vide", slug: "xss-only-script", content: "<script>alert(1)</script>" },
      secret
    );
    expect(res.status).toBe(400);
    expect(await prisma.blogPost.count({ where: { slug: "xss-only-script" } })).toBe(0);
  });
});
