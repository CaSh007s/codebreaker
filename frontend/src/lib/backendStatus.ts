export async function backendReady(signal: AbortSignal): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    const response = await fetch("/wakeup", { cache: "no-store", signal });
    return response.ok && (await response.json()).status === "ok" && navigator.onLine;
  } catch {
    return false;
  }
}
