// Data access layer: authorization checks that live next to the data.
//
// SECURITY: Next.js does not treat Proxy (proxy.ts) as an authorization boundary
// (December 2026 security release), and layouts are skipped on partial renders.
// Every Server Component, Route Handler and Server Action that reads user data must
// resolve the user here, then scope each query with `ownerScope()`.
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

/** The signed-in user's id, or null. Memoized per request. */
export const getCurrentUserId = cache(async (): Promise<string | null> => {
  const session = await auth();
  const id = session?.user?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
});

/** For Server Components: the signed-in user's id, or a redirect to /login. */
export async function requireUserId(): Promise<string> {
  const userId = await getCurrentUserId();
  if (!userId) {
    redirect("/login");
  }
  return userId;
}

/**
 * Prisma `where` fragment restricting a query to one owner.
 *
 * SECURITY: Prisma drops a filter whose value is `undefined`, so
 * `where: { userId: session?.user?.id }` silently matches every user's rows when
 * there is no session. This throws instead, so a missing user can never widen a query.
 */
export function ownerScope(userId: string | null | undefined): { userId: string } {
  if (typeof userId !== "string" || userId.length === 0) {
    throw new Error("ownerScope: a user id is required");
  }
  return { userId };
}
