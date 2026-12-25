/** Calls the dashboard's own API from the browser. Throws an Error whose message can be shown to the user. */
export async function request<Result>(url: string, options?: RequestInit): Promise<Result> {
  const response = await fetch(url, options).catch(() => {
    throw new Error("Could not reach the dashboard. Check your connection and try again.");
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? "Something went wrong. Please try again.");
  return body as Result;
}
