// Opens Plex's sign-in page in a popup and polls Bridgarr until the person has finished.
// start() -> { id?, authUrl }; check(id) -> result, or { pending: true } while waiting.
export async function plexPopup({ start, check, timeoutMs = 3 * 60 * 1000 }) {
  // Open the popup synchronously (inside the click) so browsers don't block it.
  const popup = window.open('', 'plexauth', 'width=600,height=700');
  let s;
  try {
    s = await start();
  } catch (e) {
    popup?.close();
    throw e;
  }
  if (popup) popup.location.href = s.authUrl;
  else window.open(s.authUrl, '_blank', 'noopener');
  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    let r;
    try {
      r = await check(s.id);
    } catch (e) {
      popup?.close();
      throw e;
    }
    if (!r?.pending) {
      popup?.close();
      return r;
    }
    if (Date.now() - started > timeoutMs) {
      popup?.close();
      throw new Error('Timed out waiting for Plex. Try again.');
    }
  }
}

export const shortDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
