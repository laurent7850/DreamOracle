import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Check an `Authorization: Bearer <secret>` header against a shared secret.
 *
 * SECURITY: fails closed. A missing or empty secret rejects every request, so an
 * unset environment variable can never turn into `Bearer undefined` being accepted.
 * The comparison runs in constant time over SHA-256 digests, which also hides the
 * secret's length.
 */
export function isAuthorizedBearer(
  authorizationHeader: string | null | undefined,
  secret: string | null | undefined
): boolean {
  if (typeof secret !== "string" || secret.length === 0) return false;
  if (typeof authorizationHeader !== "string") return false;

  const prefix = "Bearer ";
  if (!authorizationHeader.startsWith(prefix)) return false;
  const provided = authorizationHeader.slice(prefix.length);
  if (provided.length === 0) return false;

  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

/** Shortcut for routes called by the cron container with CRON_SECRET. */
export function isCronAuthorized(request: Request): boolean {
  return isAuthorizedBearer(request.headers.get("authorization"), process.env.CRON_SECRET);
}
