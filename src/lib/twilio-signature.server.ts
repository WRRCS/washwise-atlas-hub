// Server-only: Twilio request validation.
// https://www.twilio.com/docs/usage/security#validating-requests
import { validateRequest } from "twilio/lib/webhooks/webhooks";

/**
 * Rebuilds the public URL Twilio signed. Behind the edge proxy the incoming
 * request URL can be http://; Twilio always signs the https:// public URL.
 */
function publicUrl(request: Request): string {
  const url = new URL(request.url);
  const forwardedProto = request.headers.get("x-forwarded-proto");
  url.protocol = `${forwardedProto?.split(",")[0]?.trim() || "https"}:`;
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) url.host = forwardedHost.split(",")[0]!.trim();
  return url.toString();
}

/**
 * Verifies the X-Twilio-Signature header for a form-encoded Twilio webhook.
 * Fails closed: without TWILIO_AUTH_TOKEN configured, no request is trusted.
 */
export function verifyTwilioSignature(request: Request, form: FormData, authToken: string | undefined = process.env.TWILIO_AUTH_TOKEN): boolean {
  if (!authToken) return false;

  const signature = request.headers.get("x-twilio-signature");
  if (!signature) return false;

  const params: Record<string, string | string[]> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") {
      const prior = params[key];
      params[key] = prior === undefined ? value : [...(Array.isArray(prior) ? prior : [prior]), value];
    }
  }

  return validateRequest(authToken, signature, publicUrl(request), params);
}
