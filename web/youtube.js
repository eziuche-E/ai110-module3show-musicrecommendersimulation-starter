// YouTube search (Data API v3, needs an API key) and playback (IFrame Player API).
// YouTube doesn't let other sites read or record the audio, so this only searches
// and plays. YouTube's rules also require the player to stay visible on the page.
(() => {
  const API = 'https://www.googleapis.com/youtube/v3';

  function decodeHtml(s) {
    return new DOMParser().parseFromString(s, 'text/html').documentElement.textContent;
  }
  function cleanChannel(name) {
    return name.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  }
  function parseDuration(iso) {
    const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
    return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  }

  const YTS = {
    key: localStorage.getItem('cw_yt_key') || '',
    player: null,
    ready: null,
    onStateChange: null,
    onError: null,

    setKey(key) {
      this.key = key;
      localStorage.setItem('cw_yt_key', key);
    },

    // Accepts youtube.com, music.youtube.com, youtu.be and shorts links, or a bare video ID.
    parseId(text) {
      text = text.trim();
      if (/^[\w-]{11}$/.test(text)) return text;
      try {
        const u = new URL(text);
        if (u.hostname.endsWith('youtu.be')) return u.pathname.slice(1, 12) || null;
        const v = u.searchParams.get('v');
        if (v && /^[\w-]{11}$/.test(v)) return v;
        const m = u.pathname.match(/\/(shorts|embed|live)\/([\w-]{11})/);
        if (m) return m[2];
      } catch (e) { /* not a URL */ }
      return null;
    },

    errorText(code) {
      if (code === 153) return 'YouTube needs Clipwave to be opened from http://127.0.0.1:5173, not as a file.';
      if (code === 101 || code === 150) {
        return "This video's owner doesn't allow it to play in other apps. Try another upload of the song, like a lyric video or the artist's \"Topic\" channel.";
      }
      if (code === 100) return 'That video was removed or is private.';
      if (code === 2) return "That doesn't look like a valid YouTube video.";
      return `YouTube couldn't play this video (error ${code}).`;
    },

    async api(path, params) {
      if (!this.key) throw new Error('Add a YouTube API key to search, or paste a YouTube link below instead.');
      const r = await fetch(`${API}/${path}?${new URLSearchParams({ ...params, key: this.key })}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`YouTube error: ${(j.error && j.error.message) || r.status}`);
      return j;
    },

    async search(q) {
      const s = await this.api('search', {
        part: 'snippet', type: 'video', videoEmbeddable: 'true', videoCategoryId: '10', maxResults: '10', q,
      });
      const ids = (s.items || []).map((i) => i.id && i.id.videoId).filter(Boolean);
      if (!ids.length) return [];
      const v = await this.api('videos', { part: 'snippet,contentDetails', id: ids.join(',') });
      return (v.items || []).map((it) => ({
        id: it.id,
        title: decodeHtml(it.snippet.title),
        artist: cleanChannel(it.snippet.channelTitle),
        duration: parseDuration(it.contentDetails.duration),
        thumb: it.snippet.thumbnails && it.snippet.thumbnails.default && it.snippet.thumbnails.default.url,
      }));
    },

    init() {
      if (this.ready) return this.ready;
      this.ready = new Promise((resolve, reject) => {
        window.onYouTubeIframeAPIReady = () => {
          this.player = new YT.Player('ytPlayer', {
            width: '100%',
            height: '200',
            playerVars: { playsinline: 1, rel: 0, origin: location.origin },
            events: {
              onReady: () => resolve(this.player),
              onStateChange: (e) => { if (this.onStateChange) this.onStateChange(e.data); },
              onError: (e) => { if (this.onError) this.onError(e.data); },
            },
          });
        };
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        s.onerror = () => {
          this.ready = null;
          reject(new Error("Couldn't load the YouTube player. Check your internet connection."));
        };
        document.head.appendChild(s);
      });
      return this.ready;
    },

    async cue(id) {
      const p = await this.init();
      p.cueVideoById(id);
    },

    // Loads a pasted link into the player without playing it, to learn its length,
    // title and channel. (Starting it muted and unmuting later makes the browser
    // pause it, so it is never started here.)
    async probe(id) {
      const p = await this.init();
      const meta = fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
      const duration = await new Promise((resolve, reject) => {
        const prevError = this.onError;
        let poll = null;
        const finish = (fn, value) => {
          clearInterval(poll);
          clearTimeout(timer);
          this.onError = prevError;
          fn(value);
        };
        const timer = setTimeout(() => finish(reject, new Error("Couldn't load that video.")), 15000);
        this.onError = (code) => finish(reject, new Error(this.errorText(code)));
        p.cueVideoById(id);
        poll = setInterval(() => {
          // Make sure the length is for this video, not the one loaded before it.
          const current = p.getVideoData ? p.getVideoData().video_id : id;
          const d = p.getDuration();
          if (d > 0 && current === id) finish(resolve, d);
        }, 250);
      });
      const m = await meta;
      const data = p.getVideoData ? p.getVideoData() : {};
      return {
        id,
        duration,
        title: m.title || data.title || 'YouTube video',
        artist: cleanChannel(m.author_name || data.author || ''),
      };
    },

    async play(id, from) {
      const p = await this.init();
      const data = p.getVideoData ? p.getVideoData() : {};
      if (data.video_id !== id) {
        p.loadVideoById({ videoId: id, startSeconds: from });
      } else {
        p.seekTo(from, true);
        p.playVideo();
      }
    },

    pause() {
      if (this.player && this.player.pauseVideo) this.player.pauseVideo();
    },

    time() {
      return this.player && this.player.getCurrentTime ? this.player.getCurrentTime() : 0;
    },
  };

  window.YTS = YTS;
})();
