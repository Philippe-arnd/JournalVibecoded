import { API_BASE_URL } from '../lib/apiUrl';

/**
 * The request of an application waiting to be connected (views/ConnectView.jsx), from the address
 * of the sign-in page, without what the server added to it; null when nobody asked. The server
 * checks it all over again.
 */
export function authorizationUrl(search) {
  const params = new URLSearchParams(search);
  if (!params.has('client_id') || !params.has('sig')) return null;
  for (const name of [...params.keys()]) {
    if (['sig', 'exp', 'prompt'].includes(name) || name.startsWith('ba_')) params.delete(name);
  }
  return `${API_BASE_URL}/api/auth/oauth2/authorize?${params}`;
}
