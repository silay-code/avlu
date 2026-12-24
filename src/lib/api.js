/*
 * API istemcisi. Varsayılan olarak gerçek sunucuya (fetch) gider.
 * VITE_PREVIEW=1 ile derlenen sürümde aynı rota tablosu ve alan mantığı tarayıcıda çalışır;
 * bu yalnızca sunum içindir ve arayüzde açıkça belirtilir.
 */
export class ApiErr extends Error {
  constructor(status, body) {
    super(body?.message || 'Bir hata oluştu.');
    this.status = status;
    this.code = body?.error;
    this.body = body || {};
  }
}

export const PREVIEW = import.meta.env.VITE_PREVIEW === '1';

let transport = null;
async function getTransport() {
  if (transport) return transport;
  if (PREVIEW) {
    const m = await import('../preview/transport.js');
    transport = m.createPreviewTransport();
  } else {
    transport = async (method, path, body) => {
      const res = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-avlu': '1' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiErr(res.status, json);
      // Service worker ağ yokken son kaydedilen yanıtı verdiyse arayüz bunu söyler.
      if (res.headers.get('x-avlu-offline') === '1') dispatchEvent(new CustomEvent('avlu:offline-data'));
      return json;
    };
  }
  return transport;
}

const q = (query) => {
  const s = new URLSearchParams(Object.entries(query || {}).filter(([, v]) => v != null && v !== '')).toString();
  return s ? '?' + s : '';
};

export const api = {
  get: async (path, query) => (await getTransport())('GET', path + q(query)),
  post: async (path, body = {}) => (await getTransport())('POST', path, body),
  put: async (path, body = {}) => (await getTransport())('PUT', path, body),
};
