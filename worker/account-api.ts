import { readGoogle, searchGoogle } from "./providers/google";
import { readMicrosoft, searchMicrosoft } from "./providers/microsoft";
import { getAccount, assertAccountActive, disconnectAccount, enableAccountSignIn, listAccounts, setAccountPaused, updateAccountLabel } from "./accounts";
import { errorResponse, HttpError, requireUserId } from "./auth";
import type { Env } from "./env";

const ACCOUNT_LIMIT = 10;

export async function handleAccountApi(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/accounts") return null;

  try {
    const userId = await requireUserId(request, env);
    if (request.method !== "GET" && request.headers.get("origin") !== url.origin) {
      throw new HttpError(403, "A same-origin request is required.");
    }

    if (request.method === "POST") {
      if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new HttpError(415, "JSON is required.");
      const body = await readJson(request);
      if (body.action === "mail_list" || body.action === "mail_read") {
        const account = await getAccount(env, userId, requiredString(body.accountId, "accountId"));
        assertAccountActive(account);
        if (body.action === "mail_list") {
          const query = typeof body.query === "string" ? body.query.trim() : "";
          const messages = account.provider === "google"
            ? await searchGoogle(env, account, query || "in:inbox", 10)
            : await searchMicrosoft(env, account, query, 10);
          return jsonResponse({messages});
        }
        const messageId = requiredString(body.messageId, "messageId");
        const message = account.provider === "google"
          ? await readGoogle(env, account, messageId)
          : await readMicrosoft(env, account, messageId);
        return jsonResponse({subject:message.subject, from:message.from, text:message.bodyText || message.snippet});
      }
      if (body.enableSignIn !== true || body.confirmed !== true) throw new HttpError(400, "Explicit sign-in approval is required.");
      await enableAccountSignIn(env, userId, requiredString(body.accountId, "accountId"));
      return jsonResponse({ signInEnabled: true });
    }

    if (request.method === "GET") {
      if (url.searchParams.get("view") === "settings") {
        const rows = await env.DB.prepare(`SELECT e.id,e.provider,e.email,e.label,e.paused,e.created_at,
          EXISTS(SELECT 1 FROM senderdeck_identities i WHERE i.user_id=e.user_id AND i.provider=e.provider
            AND i.provider_account_id=e.provider_account_id) AS enabled
          FROM email_accounts e WHERE e.user_id=? ORDER BY e.created_at`).bind(userId)
          .all<{id:string; provider:string; email:string; label:string; paused:number; created_at:number; enabled:number}>();
        return jsonResponse({ limit: ACCOUNT_LIMIT, accounts: rows.results.map(({paused, created_at, enabled, ...account}) =>
          ({ ...account, paused: Boolean(paused), connectedAt: new Date(created_at).toISOString(), signInEnabled: Boolean(enabled) })) });
      }
      if (url.searchParams.get("view") === "summary") {
        const rows = await env.DB.prepare(
          "SELECT id, provider, email, label, paused FROM email_accounts WHERE user_id=? ORDER BY created_at",
        ).bind(userId).all<{id:string; provider:string; email:string; label:string; paused:number}>();
        return jsonResponse({ accounts: rows.results.map(row => ({ ...row, paused: Boolean(row.paused) })) });
      }
      return jsonResponse({
        accounts: await listAccounts(env, userId, url.searchParams.get("view") !== "senders"),
        limit: ACCOUNT_LIMIT,
      });
    }

    if (request.method === "PATCH") {
      const body = await readJson(request);
      const accountId = requiredString(body.accountId, "accountId");
      if ("paused" in body) {
        if (typeof body.paused !== "boolean" || "label" in body) throw new HttpError(400, "Set paused to true or false separately from renaming.");
        return jsonResponse({ account: await setAccountPaused(env, userId, accountId, body.paused) });
      }
      const label = requiredString(body.label, "label");
      return jsonResponse({
        account: await updateAccountLabel(env, userId, accountId, label),
      });
    }

    if (request.method === "DELETE") {
      const body = await readJson(request);
      const accountId = requiredString(body.accountId, "accountId");
      if (body.confirmed !== true) {
        throw new HttpError(400, "Disconnect must be explicitly confirmed.");
      }
      await disconnectAccount(env, userId, accountId);
      return jsonResponse({ disconnected: true, accountId });
    }

    return new Response(null, {
      status: 405,
      headers: {
        allow: "GET, POST, PATCH, DELETE",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "no-store");
    return response;
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const value = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Request body must be a JSON object.");
  }
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `${field} is required.`);
  }
  return value;
}

function jsonResponse(body: unknown): Response {
  return Response.json(body, {
    headers: { "cache-control": "no-store" },
  });
}
