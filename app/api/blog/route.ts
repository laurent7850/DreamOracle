import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/db"
import { isAuthorizedBearer } from "@/lib/bearer-auth"
import { sanitizeBlogHtml } from "@/lib/sanitize-blog-html"

// SECURITY: no fallback value. The secret used to default to a string committed in
// this public repository; without BLOG_WEBHOOK_SECRET every publication is refused.
// Content is rendered as HTML on /blog/[slug], so only the trusted publisher may write.

const httpUrl = z
  .string()
  .url()
  .max(2000)
  .refine((u) => /^https?:\/\//i.test(u), "URL must be http(s)")

const blogPostSchema = z.object({
  title: z.string().trim().min(1).max(300),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug"),
  content: z.string().min(1).max(200_000),
  metaTitle: z.string().max(300).nullish(),
  metaDescription: z.string().max(500).nullish(),
  wordCount: z.number().int().min(0).max(1_000_000).nullish(),
  featuredImage: httpUrl.nullish(),
})

// GET: list published blog posts
export async function GET() {
  try {
    const posts = await prisma.blogPost.findMany({
      where: { status: "PUBLISHED" },
      orderBy: { publishedAt: "desc" },
      take: 50,
    })
    return NextResponse.json({ posts })
  } catch (error) {
    console.error("Blog GET error:", error)
    return NextResponse.json({ error: "Failed to fetch posts" }, { status: 500 })
  }
}

// POST: receive article from SEOPilot
export async function POST(request: NextRequest) {
  try {
    if (!isAuthorizedBearer(request.headers.get("authorization"), process.env.BLOG_WEBHOOK_SECRET)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const parsed = blogPostSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid payload", issues: parsed.error.issues.map((i) => i.path.join(".") + ": " + i.message) },
        { status: 400 }
      )
    }
    const { title, slug, metaTitle, metaDescription, wordCount, featuredImage } = parsed.data
    // SECURITY: store only the allowlisted markup; /blog/[slug] sanitizes again on render.
    const content = sanitizeBlogHtml(parsed.data.content)
    if (!content.trim()) {
      return NextResponse.json(
        { error: "Invalid payload", issues: ["content: empty after sanitization"] },
        { status: 400 }
      )
    }

    const post = await prisma.blogPost.upsert({
      where: { slug },
      update: {
        title,
        content,
        metaTitle: metaTitle || null,
        metaDescription: metaDescription || null,
        wordCount: wordCount || 0,
        featuredImage: featuredImage || null,
        status: "PUBLISHED",
      },
      create: {
        title,
        slug,
        content,
        metaTitle: metaTitle || null,
        metaDescription: metaDescription || null,
        wordCount: wordCount || 0,
        featuredImage: featuredImage || null,
        status: "PUBLISHED",
        publishedAt: new Date(),
      },
    })

    return NextResponse.json({ success: true, post })
  } catch (error) {
    console.error("Blog POST error:", error)
    return NextResponse.json(
      { error: "Failed to create post" },
      { status: 500 }
    )
  }
}
