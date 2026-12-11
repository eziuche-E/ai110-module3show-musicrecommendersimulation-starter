# Clipwave

Turn a song into a music video:

1. **Song:** load your own audio file (MP3, WAV, M4A), or use a song from Spotify or YouTube.
2. **1-minute part:** drag on the waveform to choose which minute to use. You can also play the whole song.
3. **Visual + sound:** each visual comes with its own sound effect:

   | Visual | Sound |
   |---|---|
   | Dream Spiral | Slowed + Reverb |
   | Neon Tunnel | Sped Up (Nightcore) |
   | Pulse Core | Bass Boosted |
   | Orbit Rings | 8D Audio |
   | Retro Sunset | Lo-fi |
   | Kaleido Bloom | Original sound |

   Picking a visual sets its matching effect in the **Sound effect** menu. You can change the effect there at any time, even while the song plays, and it applies right away. Effects only work with your own audio files.
4. **Drops:** while the song plays, tap **Mark drop here** at a big moment and the visual flashes there.
5. **Video look:** vertical, square or wide, a title and artist on screen, and an optional background photo.
6. **Record:** plays the clip (or the whole song) and saves it as a video file with the visuals and the changed sound.

## Ring Escape (game page)

Open **Ring Escape** from the menu at the top of the page. It's a game-style video instead of a looping visual:

- A ball starts in the middle, inside rings that spin and each have an opening.
- **While it's trapped,** the song sounds echoey and muffled, and every time the ball hits a wall it plays a note.
- **When it escapes a ring,** the ring shatters and the song sounds normal for about a second, until the next ring traps it again.
- **After the last ring,** at the length you chose (30 seconds to 1½ minutes), the ball breaks free. The rest of the song then plays with the effect you picked under **Sound after the escape**.
- **Moods** change the colours, the notes the ball plays and how fast it moves: Dreamy, Dark, Neon, Chill and Hype.

Drag on the waveform to choose where in the song the escape happens. Record saves either the escape (plus a few seconds) or the escape and the rest of the song. Spotify and YouTube songs work too: the ball, the notes and the visuals all run, but the song itself plays without the echo and can't be recorded.

## Run it

From this folder's parent (the repository root):

```
python -m http.server 5173 --bind 127.0.0.1 --directory web
```

Then open http://127.0.0.1:5173 in Chrome or Edge. Recording runs in real time, so keep the tab visible until it finishes.

Recent Chrome and Edge save MP4. Browsers that can't save MP4 (such as Firefox) save WebM instead.

## Spotify (optional)

Spotify songs can only be **searched and played**. Spotify's audio is copy-protected, so it can't get sound effects or be recorded. Its visuals follow a steady pulse instead of the music.

To connect it:

1. You need **Spotify Premium**.
2. Go to https://developer.spotify.com/dashboard and create an app. Choose **Web API** and **Web Playback SDK**.
3. Add the Redirect URI `http://127.0.0.1:5173/` exactly as written, including the `/` at the end. Spotify does not accept `localhost`, so use `127.0.0.1`. Clipwave signs in with PKCE, so it never needs the Client Secret; don't put the secret anywhere.
4. Under **User Management**, add the email address of your Spotify account.
5. Copy the app's **Client ID** into Clipwave's Spotify tab and click **Connect Spotify**.

## YouTube and YouTube Music (optional)

Like Spotify, YouTube songs can only be **played**. You can choose a 1-minute part and watch the visuals, but they get no sound effects and can't be recorded, because YouTube doesn't let other apps read or record its audio. The YouTube player stays visible under the song, as YouTube's rules require.

There are two ways to load a song:

- **Paste a link.** No setup is needed. YouTube links, YouTube Music links (`music.youtube.com/watch?v=…`), `youtu.be` links and Shorts links all work.
- **Search.** This needs a free YouTube API key:
  1. Go to https://console.cloud.google.com, create a project, and turn on **YouTube Data API v3**.
  2. Under **Credentials**, create an **API key**.
  3. To keep the key safe, restrict it to **Websites** with `http://127.0.0.1:5173/*` and to the YouTube Data API v3.
  4. Paste the key into Clipwave's YouTube tab.

Some videos are blocked by their owners from playing in other apps. If a song won't play, try another upload of it, such as a lyric video or the artist's "Topic" channel.
