// Sharing, for the browser harness: records what would be shared (there is no share sheet on the web).
export const isAvailableAsync = async () => true;
export async function shareAsync(uri: string, options?: { mimeType?: string }) {
  ((window as unknown as { __shared?: unknown[] }).__shared ??= []).push({ uri, mimeType: options?.mimeType });
}
