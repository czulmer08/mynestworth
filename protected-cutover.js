(() => {
  'use strict';
  if (typeof window.api !== 'function' || !window.crypto?.subtle) return;
  const request = window.api;
  const legacy = new Map([['0ffd330976d5fcc73b3e5504eab75563cb4e8722e15a6e280b2242d412d412ed', 'holland-house'], ['c248798e3f5eb487bac198760f3a97e370f7f7efc9eff6705b0f703c9a1b2a06', 'czuh']]);
  const checked = new Map();
  const encoder = new TextEncoder();
  const gateway = 'https://script.google.com/macros/s/AKfycbxFyHbwM9ddW3axfD9UWaLEmFvKoXMVZQjIuPGpWs-i05rKKzn4UWY0LG79PJEHD_p_/exec';
  async function protectedBudget(url) {
    const match = /^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/([A-Za-z0-9_-]+)(?:[\/:?]|$)/.exec(url);
    if (!match) return null;
    const id = match[1];
    if (!checked.has(id)) {
      checked.set(id, crypto.subtle.digest('SHA-256', encoder.encode(id)).then(bytes => {
        const key = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
        return legacy.get(key) ?? null;
      }));
    }
    return checked.get(id);
  }
  window.api = async function(url, options) {
    const destination = await protectedBudget(url);
    if (destination) {
      window.location.replace(gateway + '?view=app&book=' + destination);
      throw Error('This budget has moved to the protected NestBest app.');
    }
    return request(url, options);
  };
})();
