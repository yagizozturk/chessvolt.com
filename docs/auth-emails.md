# Auth emails (Supabase Auth + Resend)

Supabase Auth still owns sign-up, password reset and every other auth flow. It does not send the emails itself:
the **Send Email Hook** makes Supabase call our endpoint, and we send them through Resend from
`ChessVolt <hello@chessvolt.com>`.

```
signup-form / forgot-password-form (browser)
  → supabase.auth.signUp / resetPasswordForEmail
  → Supabase Auth creates the token
  → POST /http/auth/send-email  (signed by Supabase)
  → lib/email.ts → Resend
  → user clicks the link → /auth/confirm?token_hash=…&type=…&next=…
  → verifyOtp sets the session → redirect to next
```

## Files

| File                                                | Role                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| `app/http/auth/send-email/route.ts`                 | The hook endpoint: verifies the signature, sends, always answers 200   |
| `features/auth/services/auth-email-hook.service.ts` | Payload parsing, link building, which email goes to whom               |
| `lib/http/standard-webhook.ts`                      | Standard Webhooks signature check                                      |
| `lib/email.ts`                                      | Resend client (server only), retries and idempotency keys              |
| `app/(auth)/auth/confirm/route.ts`                  | Where email links land: `verifyOtp`, profile row, redirect             |
| `app/(auth)/auth/callback/route.ts`                 | Unchanged: Google OAuth (and links sent before the hook was turned on) |

`lib/email.ts` holds the Resend API key: import it only from server code (route handlers, server actions), never
from a Client Component.

## Which email for which action type

| `email_action_type` | Email                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signup`            | Resend template `signup-confirm` (`CONFIRM_URL`, `USER_NAME`)                                                                                                             |
| `recovery`          | Resend template `password-reset` (`RESET_URL`, `USER_NAME`, `EXPIRES_IN`)                                                                                                 |
| `magiclink`         | Inline html+text: sign-in link                                                                                                                                            |
| `invite`            | Inline html+text: accept-invitation link                                                                                                                                  |
| `email_change`      | Inline html+text to the new address (`token_hash`) and, with secure email change on, to the current address (`token_hash_new`). Supabase names these the other way round. |
| `reauthentication`  | Inline html+text with the 6-digit code (no link)                                                                                                                          |
| anything else       | Nothing is sent; logged as a warning                                                                                                                                      |

`USER_NAME` comes from `user_metadata.full_name` (the sign-up form) or `user_metadata.name` (Google).

## Links

- `redirect_to` is a website URL: the link is `<its origin>/auth/confirm?token_hash=…&type=…&next=…`. Supabase has
  already checked `redirect_to` against the allowed Redirect URLs, so production links use `https://chessvolt.com`,
  and localhost and preview deployments link to themselves. `next` is taken from the redirect's `next` parameter
  (the forms send `/auth/callback?next=…`), else from its path, else `/update-password` for resets and
  `/dashboard` otherwise. Only same-site paths are accepted.
- `redirect_to` is empty: the same link on `PUBLIC_SITE_URL`, else `https://chessvolt.com`.
- `redirect_to` is an app deep link (`chessvolt://…`): the link goes through Supabase's own
  `/auth/v1/verify`, which redirects to the app as it did before the hook.

## Failures and retries

- A Resend error is logged, reported to Sentry and answered with **200**: sign-up and reset never fail because of
  delivery, and a reset for a registered address looks the same as one for an unknown address. The user can ask
  for a new email.
- Rate limits and 5xx errors are retried once (Supabase's hook times out after about 5 seconds).
- Each email has an idempotency key `<type>/<user id>/<sha256 of token_hash>`: a retry of the same request never
  sends a second email, and a new request (a new token) sends a new one. Resend keeps keys for 24 hours.
- Requests with a missing or wrong signature, or a timestamp more than five minutes off, get 401.

## Setup

### Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable                 | Value                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| `RESEND_API_KEY`         | Resend key with sending access only, restricted to `chessvolt.com` (already set)  |
| `SEND_EMAIL_HOOK_SECRET` | The secret Supabase generates for the hook, as shown (`v1,whsec_…`)               |
| `PUBLIC_SITE_URL`        | Optional. Base for links when there is no redirect URL (also used by the sitemap) |

For local development, put them in `.env.local`.

### Supabase dashboard

Deploy the endpoint first, then:

1. **Authentication → Sign In / Providers → Email → Confirm email** must be **on**. Otherwise sign-up creates a
   session at once and no confirmation email is sent.
2. **Authentication → Hooks → Send Email Hook**: add an HTTPS hook with URL
   `https://chessvolt.com/http/auth/send-email`, generate a secret, and put it in Vercel as
   `SEND_EMAIL_HOOK_SECRET`. Redeploy so the new variable is picked up, then enable the hook.
   From then on Supabase sends **no** auth email itself, for any type.
3. **Authentication → URL Configuration → Redirect URLs** must contain the site
   (`https://chessvolt.com/**`, plus `http://localhost:3000/**` for local testing). A `redirect_to` that is not
   allowed is replaced by the Site URL.
4. **Authentication → Sign In / Providers → Email → Email OTP Expiration**: links say they expire in 1 hour
   (`AUTH_LINK_EXPIRES_IN` in the hook service). If you change this setting, change that constant too.
5. **Authentication → Rate Limits**: check the "emails sent per hour" limit; it still applies with the hook.

### Testing

Use `delivered@resend.dev` (or your own address), never made-up addresses. Resend → Emails shows each send and its
idempotency key.

To turn the integration off, disable the hook in Supabase: Supabase goes back to sending its own emails.
