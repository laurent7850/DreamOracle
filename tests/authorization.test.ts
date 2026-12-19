// Authorization and cross-user isolation tests.
//
// SECURITY: Proxy (proxy.ts) is not an authorization boundary, so these tests call
// Route Handlers and Server Components directly, as a request that skipped Proxy and
// the layouts would reach them, and check that user A never reads or changes user B's data.
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type TestSession = { user: { id: string; email: string; name: string } } | null;

const authMock = vi.hoisted(() => vi.fn<() => Promise<TestSession>>());
vi.mock("@/lib/auth", () => ({ auth: authMock }));

import { prisma } from "@/lib/db";
import { isAuthorizedBearer } from "@/lib/bearer-auth";
import { ownerScope } from "@/lib/dal";
import * as dreamsRoute from "@/app/api/dreams/route";
import * as dreamRoute from "@/app/api/dreams/[id]/route";
import * as symbolRoute from "@/app/api/symbols/[id]/route";
import * as interpretRoute from "@/app/api/interpret/route";
import * as adminStatsRoute from "@/app/api/admin/stats/route";
import * as checkDuplicatesRoute from "@/app/api/admin/check-duplicates/route";
import * as trialExpireRoute from "@/app/api/trial/expire/route";
import * as blogRoute from "@/app/api/blog/route";
import DreamsPage from "@/app/(dashboard)/dreams/page";
import DashboardPage from "@/app/(dashboard)/dashboard/page";
import SettingsPage from "@/app/(dashboard)/settings/page";
import DreamDetailPage, { generateMetadata } from "@/app/(dashboard)/dreams/[id]/page";

const A = { id: "", email: "alice@isolation.test", name: "Alice" };
const B = { id: "", email: "bob@isolation.test", name: "Bob" };
let dreamA = "";
let dreamB = "";
let symbolB = "";
const SECRET_TITLE_B = "Bob secret dream title";
const SECRET_CONTENT_B = "Bob private dream content that Alice must never see";

function signInAs(user: typeof A | null): void {
  authMock.mockResolvedValue(user ? { user: { ...user } } : null);
}

function req(url: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) {
  return new NextRequest(new URL(url, "http://localhost:3000"), {
    method: init?.method ?? "GET",
    headers: { "content-type": "application/json", ...init?.headers },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Every string reachable from a React element tree (props, children, nested data). */
function collectStrings(node: unknown, seen = new Set<unknown>(), out: string[] = []): string[] {
  if (typeof node === "string") {
    out.push(node);
  } else if (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const value = node as Record<string, unknown>;
    const next = "$typeof" in value ? value.props : value;
    if (next && typeof next === "object") {
      for (const child of Object.values(next as Record<string, unknown>)) collectStrings(child, seen, out);
    }
  }
  return out;
}

/** Next.js redirect() and notFound() throw an error carrying a `digest`. */
async function nextDigest(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest === "string") return digest;
    throw error;
  }
  return "no-throw";
}

beforeAll(async () => {
  const alice = await prisma.user.create({
    data: { email: A.email, name: A.name, subscriptionTier: "PREMIUM", subscriptionStatus: "active" },
  });
  const bob = await prisma.user.create({ data: { email: B.email, name: B.name } });
  A.id = alice.id;
  B.id = bob.id;

  dreamA = (
    await prisma.dream.create({
      data: { userId: A.id, title: "Alice dream", content: "Alice dream content, long enough." },
    })
  ).id;
  dreamB = (
    await prisma.dream.create({
      data: { userId: B.id, title: SECRET_TITLE_B, content: SECRET_CONTENT_B },
    })
  ).id;
  symbolB = (
    await prisma.userSymbol.create({ data: { userId: B.id, name: "serpent", meaning: "Bob meaning" } })
  ).id;
});

beforeEach(() => {
  authMock.mockReset();
  // Importing Prisma loads the developer's .env; the secret-protected routes must be
  // exercised with their secrets truly unset, the case that used to fail open.
  delete process.env.CRON_SECRET;
  delete process.env.BLOG_WEBHOOK_SECRET;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("ownerScope", () => {
  it("refuses a missing user id instead of widening the query", () => {
    expect(() => ownerScope(undefined)).toThrow();
    expect(() => ownerScope(null)).toThrow();
    expect(() => ownerScope("")).toThrow();
    expect(ownerScope("abc")).toEqual({ userId: "abc" });
  });
});

describe("isAuthorizedBearer", () => {
  it("fails closed when the secret is not configured", () => {
    expect(isAuthorizedBearer("Bearer undefined", undefined)).toBe(false);
    expect(isAuthorizedBearer("Bearer ", "")).toBe(false);
    expect(isAuthorizedBearer("Bearer x", "")).toBe(false);
  });

  it("accepts only the exact secret with the Bearer scheme", () => {
    expect(isAuthorizedBearer("Bearer s3cret-value", "s3cret-value")).toBe(true);
    expect(isAuthorizedBearer("Bearer s3cret-valuE", "s3cret-value")).toBe(false);
    expect(isAuthorizedBearer("s3cret-value", "s3cret-value")).toBe(false);
    expect(isAuthorizedBearer(null, "s3cret-value")).toBe(false);
  });
});

describe("Route Handlers: dreams", () => {
  it("rejects anonymous requests", async () => {
    signInAs(null);
    expect((await dreamsRoute.GET(req("/api/dreams"))).status).toBe(401);
    expect((await dreamRoute.GET(req(`/api/dreams/${dreamB}`), params(dreamB))).status).toBe(401);
  });

  it("lists only the caller's dreams", async () => {
    signInAs(A);
    const res = await dreamsRoute.GET(req("/api/dreams?limit=100"));
    expect(res.status).toBe(200);
    const body = JSON.stringify(await res.json());
    expect(body).toContain("Alice dream");
    expect(body).not.toContain(SECRET_TITLE_B);
    expect(body).not.toContain(B.id);
  });

  it("does not let A read, edit or delete B's dream", async () => {
    signInAs(A);
    const read = await dreamRoute.GET(req(`/api/dreams/${dreamB}`), params(dreamB));
    expect(read.status).toBe(404);
    expect(JSON.stringify(await read.json())).not.toContain(SECRET_CONTENT_B);

    const edit = await dreamRoute.PATCH(
      req(`/api/dreams/${dreamB}`, { method: "PATCH", body: { title: "pwned" } }),
      params(dreamB)
    );
    expect(edit.status).toBe(404);

    const del = await dreamRoute.DELETE(req(`/api/dreams/${dreamB}`, { method: "DELETE" }), params(dreamB));
    expect(del.status).toBe(404);

    const stored = await prisma.dream.findUnique({ where: { id: dreamB } });
    expect(stored?.title).toBe(SECRET_TITLE_B);
  });

  it("still serves the owner", async () => {
    signInAs(A);
    const res = await dreamRoute.GET(req(`/api/dreams/${dreamA}`), params(dreamA));
    expect(res.status).toBe(200);
  });

  it("does not interpret B's dream for A", async () => {
    signInAs(A);
    const res = await interpretRoute.POST(
      req("/api/interpret", { method: "POST", body: { dreamId: dreamB } })
    );
    expect(res.status).toBe(404);
  });
});

describe("Route Handlers: symbols", () => {
  it("does not let A edit or delete B's symbol", async () => {
    signInAs(A);
    const edit = await symbolRoute.PATCH(
      req(`/api/symbols/${symbolB}`, { method: "PATCH", body: { meaning: "pwned" } }),
      params(symbolB)
    );
    expect(edit.status).toBe(404);
    const del = await symbolRoute.DELETE(req(`/api/symbols/${symbolB}`, { method: "DELETE" }), params(symbolB));
    expect(del.status).toBe(404);
    const stored = await prisma.userSymbol.findUnique({ where: { id: symbolB } });
    expect(stored?.meaning).toBe("Bob meaning");
  });
});

describe("Route Handlers: admin and secret-protected", () => {
  it("refuses admin stats to a regular user", async () => {
    signInAs(A);
    const res = await adminStatsRoute.GET();
    expect([401, 403]).toContain(res.status);
  });

  it("refuses cron routes when CRON_SECRET is unset, even with 'Bearer undefined'", async () => {
    signInAs(A);
    const headers = { authorization: "Bearer undefined" };
    expect((await checkDuplicatesRoute.GET(req("/api/admin/check-duplicates", { headers }))).status).toBe(401);
    expect((await trialExpireRoute.POST(req("/api/trial/expire", { method: "POST", headers }))).status).toBe(401);
  });

  it("refuses blog publication when BLOG_WEBHOOK_SECRET is unset", async () => {
    const res = await blogRoute.POST(
      req("/api/blog", {
        method: "POST",
        headers: { authorization: "Bearer undefined" },
        body: { title: "x", slug: "x", content: "<script>alert(1)</script>" },
      })
    );
    expect(res.status).toBe(401);
    expect(await prisma.blogPost.count({ where: { slug: "x" } })).toBe(0);
  });
});

describe("Server Components", () => {
  it("redirect anonymous visitors instead of querying every user's dreams", async () => {
    signInAs(null);
    expect(await nextDigest(() => DreamsPage({ searchParams: Promise.resolve({}) }))).toMatch(/^NEXT_REDIRECT;.*\/login/);
    expect(await nextDigest(() => DashboardPage())).toMatch(/^NEXT_REDIRECT;.*\/login/);
    expect(await nextDigest(() => SettingsPage())).toMatch(/^NEXT_REDIRECT;.*\/login/);
  });

  it("render only the caller's dreams in the list", async () => {
    signInAs(A);
    const tree = collectStrings(await DreamsPage({ searchParams: Promise.resolve({}) })).join("\n");
    expect(tree).toContain("Alice dream");
    expect(tree).not.toContain(SECRET_TITLE_B);
  });

  it("answer 404 when A opens B's dream", async () => {
    signInAs(A);
    expect(await nextDigest(() => DreamDetailPage(params(dreamB)))).toMatch(/^NEXT_HTTP_ERROR_FALLBACK;404/);
  });

  it("do not leak B's dream title through metadata", async () => {
    signInAs(A);
    const meta = await generateMetadata(params(dreamB));
    expect(meta.title).not.toBe(SECRET_TITLE_B);
  });
});
