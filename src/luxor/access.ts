// Pure config check (no Workers runtime imports) so it is unit-testable.
/** True when the Worker can reach Luxor at all: an executor (URL + secret) when one is configured, else a direct key. */
export function checkAccess(e: Record<string, string | undefined>): boolean {
  const url = e["CHECK_EXECUTOR_URL"];
  if (!url) return !!e["LUXOR_API_KEY"];
  // A Lambda function URL is AWS_IAM: it also needs the invoker identity's credentials, or it is not usable.
  const lambdaUrl = /\.lambda-url\.[a-z0-9-]+\.on\.aws(\/|$)/.test(url);
  return !!e["CHECK_EXEC_SECRET"] && (!lambdaUrl || (!!e["CHECK_AWS_KEY_ID"] && !!e["CHECK_AWS_SECRET"]));
}

/** CHECK is advertised (HELP, home page, privacy notice) only when everyone can use it AND the route to the sandbox is configured. */
export function checkIsPublic(e: Record<string, string | undefined>): boolean {
  return e["CHECK_MODE"] === "on" && checkAccess(e);
}
