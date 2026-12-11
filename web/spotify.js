// Spotify search and playback (Authorization Code + PKCE, Web Playback SDK).
// Playback needs Spotify Premium. Spotify audio is copy-protected, so it can't be
// changed with effects or recorded: this only searches and plays.
(() => {
  const AUTH = 'https://accounts.spotify.com/authorize';
  const TOKEN = 'https://accounts.spotify.com/api/token';
  const API = 'https://api.spotify.com/v1';
  const SCOPES = 'streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state';

  function randomString(n) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const a = new Uint8Array(n);
    crypto.getRandomValues(a);
    return Array.from(a, (x) => chars[x % chars.length]).join('');
  }

  async function pkceChallenge(verifier) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function tokenRequest(params) {
    const r = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Spotify login failed: ${j.error_description || j.error || r.status}`);
    return j;
  }

  const SP = {
    clientId: localStorage.getItem('cw_sp_client') || '',
    token: null,
    refresh: null,
    expiresAt: 0,
    player: null,
    deviceId: null,
    ready: null,

    // Always the site's front page, so the address you register with Spotify
    // stays the same whichever Clipwave page you connect from.
    redirectUri() {
      return `${location.origin}/`;
    },

    setClientId(id) {
      this.clientId = id;
      localStorage.setItem('cw_sp_client', id);
    },

    async login() {
      const verifier = randomString(64);
      sessionStorage.setItem('cw_sp_verifier', verifier);
      sessionStorage.setItem('cw_sp_return', location.pathname);
      const params = new URLSearchParams({
        client_id: this.clientId,
        response_type: 'code',
        redirect_uri: this.redirectUri(),
        scope: SCOPES,
        code_challenge_method: 'S256',
        code_challenge: await pkceChallenge(verifier),
      });
      location.href = `${AUTH}?${params}`;
    },

    // Finishes a login after Spotify redirects back, or restores a saved session.
    async handleRedirect() {
      const params = new URLSearchParams(location.search);
      const error = params.get('error');
      const code = params.get('code');
      if (error || code) history.replaceState(null, '', location.pathname);
      if (error) throw new Error(`Spotify login was cancelled (${error}).`);
      if (code) {
        this.saveToken(await tokenRequest({
          client_id: this.clientId,
          grant_type: 'authorization_code',
          code,
          redirect_uri: this.redirectUri(),
          code_verifier: sessionStorage.getItem('cw_sp_verifier') || '',
        }));
        // Go back to the page you connected from (for example Ring Escape).
        const back = sessionStorage.getItem('cw_sp_return');
        sessionStorage.removeItem('cw_sp_return');
        if (back && back !== location.pathname && !(back === '/index.html' && location.pathname === '/')) {
          location.replace(back);
        }
        return true;
      }
      const saved = JSON.parse(sessionStorage.getItem('cw_sp_token') || 'null');
      if (!saved) return false;
      this.token = saved.token;
      this.refresh = saved.refresh;
      this.expiresAt = saved.expiresAt;
      try {
        await this.getToken();
        return true;
      } catch (e) {
        sessionStorage.removeItem('cw_sp_token');
        return false;
      }
    },

    saveToken(j) {
      this.token = j.access_token;
      this.expiresAt = Date.now() + j.expires_in * 1000;
      if (j.refresh_token) this.refresh = j.refresh_token;
      sessionStorage.setItem('cw_sp_token', JSON.stringify({
        token: this.token, refresh: this.refresh, expiresAt: this.expiresAt,
      }));
    },

    async getToken() {
      if (Date.now() > this.expiresAt - 60000) {
        if (!this.refresh) throw new Error('Spotify login expired. Connect again.');
        this.saveToken(await tokenRequest({
          client_id: this.clientId, grant_type: 'refresh_token', refresh_token: this.refresh,
        }));
      }
      return this.token;
    },

    async api(path, opts = {}) {
      const token = await this.getToken();
      const r = await fetch(API + path, {
        ...opts,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
      if (r.status === 202 || r.status === 204) return null;
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        const msg = (j && j.error && j.error.message) || r.status;
        if (r.status === 401) throw new Error('Spotify login expired. Connect again.');
        if (r.status === 403) {
          throw new Error(`Spotify refused (${msg}). Playback needs Premium, and your Spotify account must be added under User Management in your Spotify app.`);
        }
        throw new Error(`Spotify error: ${msg}`);
      }
      return j;
    },

    search(q) {
      return this.api(`/search?type=track&limit=10&q=${encodeURIComponent(q)}`);
    },

    initPlayer() {
      if (this.ready) return this.ready;
      this.ready = new Promise((resolve, reject) => {
        window.onSpotifyWebPlaybackSDKReady = () => {
          const player = new Spotify.Player({
            name: 'Clipwave',
            getOAuthToken: (cb) => { this.getToken().then(cb).catch(() => {}); },
            volume: 0.8,
          });
          player.addListener('ready', ({ device_id }) => { this.deviceId = device_id; resolve(device_id); });
          player.addListener('not_ready', () => { this.deviceId = null; });
          player.addListener('initialization_error', ({ message }) => reject(new Error(`Spotify player couldn't start: ${message}`)));
          player.addListener('authentication_error', ({ message }) => reject(new Error(`Spotify login problem: ${message}`)));
          player.addListener('account_error', () => reject(new Error('Playing songs here needs Spotify Premium.')));
          player.connect();
          this.player = player;
        };
        const s = document.createElement('script');
        s.src = 'https://sdk.scdn.co/spotify-player.js';
        s.onerror = () => reject(new Error("Couldn't load the Spotify player. Check your internet connection."));
        document.head.appendChild(s);
      });
      this.ready.catch(() => { this.ready = null; });
      return this.ready;
    },

    async play(uri, positionMs) {
      // Lets the browser start audio; must run before any await to count as part of the click.
      if (this.player && this.player.activateElement) this.player.activateElement();
      await this.initPlayer();
      await this.api(`/me/player/play?device_id=${encodeURIComponent(this.deviceId)}`, {
        method: 'PUT',
        body: JSON.stringify({ uris: [uri], position_ms: Math.max(0, Math.floor(positionMs)) }),
      });
    },

    async pause() {
      if (this.player) await this.player.pause();
    },
  };

  window.SP = SP;
})();
