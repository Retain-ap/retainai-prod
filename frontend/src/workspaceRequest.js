// Dashboard reads must finish including the body, even if the connection stalls
// after headers. Keep cancellation by the caller separate from a visible timeout.
export async function workspaceRequest(url, options = {}, request = fetch) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) cancel();
  options.signal?.addEventListener("abort", cancel);
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("The request took too long. Please try again."));
        cancel();
      }, 12000);
    });
    const read = async () => {
      const response = await request(url, { ...options, signal: controller.signal });
      let data = {};
      try {
        data = await response.json();
      } catch (error) {
        if (response.ok) throw error;
      }
      return { ok: response.ok, status: response.status, data };
    };
    return await Promise.race([read(), deadline]);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}
