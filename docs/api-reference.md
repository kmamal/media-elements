# API Reference

## Overview

The elements work like the browser's: they open a file, play, pause, seek and loop it, keep `currentTime`, and fire the usual events.
But they produce no image or sound by themselves.
To see or hear an element, read it through the [`MediaStream`](#class-mediastream) that [`captureStream()`](#capturestream) returns.

To hear the sound, do one of the following:
- Give the stream to `playMediaStream()` of [`@kmamal/audio`](https://github.com/kmamal/audio), or use the `Audio` and `Video` of that package, which play through the default output on `play()`.
- Give the audio track to a [feed player](#createaudiofeedplayertrack-options), on any thread, and send the blocks it reads to a sink of your choice.

To see the picture, do one of the following:
- Read the `currentFrame` of the video track, which is the frame for the current position.
- Pass the element to `@kmamal/gl` or `@kmamal/gpu` as a texture source, as in browsers.
- Give the video track to a [feed sampler](#createvideofeedsamplertrack-options), to read the picture on another thread or in another format.

## Contents

- [API](#api)
  - [Options](#options)
    - [resolve(src)](#resolvesrc)
    - [fetch(url, init)](#fetchurl-init)
  - [class HTMLMediaElement](#class-htmlmediaelement)
  - [class HTMLAudioElement extends HTMLMediaElement](#class-htmlaudioelement-extends-htmlmediaelement)
  - [class Audio extends HTMLAudioElement](#class-audio-extends-htmlaudioelement)
  - [class HTMLVideoElement extends HTMLMediaElement](#class-htmlvideoelement-extends-htmlmediaelement)
  - [class Video extends HTMLVideoElement](#class-video-extends-htmlvideoelement)
  - [class MediaError](#class-mediaerror)
  - [class TimeRanges](#class-timeranges)
  - [class MediaStream](#class-mediastream)
  - [class MediaStreamTrack](#class-mediastreamtrack)
  - [createAudioFeedPlayer(track[, options])](#createaudiofeedplayertrack-options)
  - [createVideoFeedSampler(track, options)](#createvideofeedsamplertrack-options)

## API

## Options

The [`HTMLAudioElement`](#class-htmlaudioelement-extends-htmlmediaelement) and [`HTMLVideoElement`](#class-htmlvideoelement-extends-htmlmediaelement) classes can be directly constructed using the `new` operator and passing an `options` object at the end, for example `new Audio(src, options)` and `new Video(options)`.

- `options: <object>`
  - [`resolve(src): <function>`](#resolvesrc) Decides which sources are local files. Default: paths and `file:` URLs are local
  - [`fetch(url, init): <function>`](#fetchurl-init) Loads the sources that are not local files. Default: the global Node.js `fetch`

**Example:**

```js
const video = new Video({
	resolve: (src) => src.startsWith('assets/') ? Path.join(assetDir, src.slice(7)) : null,
	fetch: (url, init) => fetch(url, { ...init, headers: { ...init.headers, authorization: token } }),
})
video.src = 'assets/movie.webm'
```

### `resolve(src)`

- `src: <string>` The element's `src`, exactly as it was set.
- Returns: `<string>|<null>` The path of a local file, or `null` for a source that has to be fetched.

Called each time the element starts loading a source.
A local file is opened by path and read on the decoder's thread, while any other source goes through [`fetch`](#fetchurl-init).

By default `file:` URLs and everything that is not an `http:`, `https:`, `data:` or `blob:` URL are paths.
Paths are percent-decoded when they can be, and relative paths are resolved against the working directory.

### `fetch(url, init)`

- `url: <string>` The element's `src`, exactly as it was set.
- `init: <object>`
  - `headers: <object>` Holds a `Range` header, such as `bytes=0-`.
  - `signal: <AbortSignal>` Aborts the request when a seek starts a new one or the source is unloaded.
- Returns: `<Promise<Response>>` A `Response`, or any object with its `ok`, `status` and `headers.get()`, and either `body` or `arrayBuffer()`.

Called to load a source that [`resolve`](#resolvesrc) did not turn into a path, first from the start and then again from the offset of each seek outside the downloaded part.
It should honour `Range` requests: a `206` response with a `Content-Range` header makes the whole file seekable, while a `200` response is played as a stream, as described under [`HTMLMediaElement`](#class-htmlmediaelement).

## `class HTMLMediaElement`

Works like [`HTMLMediaElement` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement) with the following exceptions:

- `src` is not resolved against a base URL, and `currentSrc` is the same string.
  The [`resolve`](#resolvesrc) option decides whether it is a path or a URL, and by default relative paths are relative to the working directory.
- There is no DOM, so there are no `<source>` children; set `src` to the URL you want.
- There is no page to unload the element.
  Setting `src` to `''` or calling `load()` closes the file and its download at once, and an element that is no longer referenced closes them when it is garbage collected.
  A playing element is kept alive until it pauses or ends, as in browsers.
- `srcObject` only accepts `null`.
- `play()` is never blocked by an autoplay policy.
- `preservesPitch` has no effect, so changing `playbackRate` changes the pitch.
- `canPlayType()` answers from the installed decoders: `maybe` for a supported container, and `probably` when its `codecs` are supported too.
- `buffered`, `seekable`, `preload`, `networkState` and `readyState` reflect how the source is loaded:
  - A local file is opened by path, so it is always seekable, and it is read on the decoder's thread without passing through JS.
  - Other sources are requested with `Range: bytes=0-`.
    A 206 response makes the whole file seekable, and a seek outside the downloaded part starts a new request at that offset.
    A 200 response is a stream that is kept as it downloads, so only the downloaded part is seekable, and a seek past it waits for the download.
- `controls` is always `false`, and `crossOrigin` and `defaultMuted` are stored but have no effect.
- `fastSeek()` is the same as setting `currentTime`.
- `audioTracks`, `videoTracks`, `textTracks`, `addTextTrack()`, `sinkId`, `setSinkId()`, `mediaKeys` and `setMediaKeys()` are missing.

## `class HTMLAudioElement extends HTMLMediaElement`

See [`Audio`](#class-audio).

## `class Audio extends HTMLAudioElement`

Works like [`Audio` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAudioElement/Audio) with all the exceptions of [`HTMLMediaElement`](#class-htmlmediaelement), plus the following:

- It can be constructed directly, as `new Audio([src[, options]])`, with an extra [options](#options) argument.

## `class HTMLVideoElement extends HTMLMediaElement`

See [`Video`](#class-video).

## `class Video extends HTMLVideoElement`

Works like [`HTMLVideoElement` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement) with all the exceptions of [`HTMLMediaElement`](#class-htmlmediaelement), plus the following:

- It can be constructed directly, as `new Video([options])`, with an extra [options](#options) argument.
- `requestVideoFrameCallback()` runs its callbacks when a new frame is presented, and `presentationTime` and `expectedDisplayTime` in their metadata are both the time of presentation.
- `getVideoPlaybackQuality()` counts the presented frames, and always reports `0` dropped and corrupted frames.
- `width`, `height`, `poster` and `playsInline` are stored but have no effect.

## `class MediaError`

Works like [`MediaError` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaError).

## `class TimeRanges`

Works like [`TimeRanges` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/TimeRanges).

## `class MediaStream`

Works like [`MediaStream` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaStream) with the following exceptions:

- The `active` and `inactive` events never fire.

## `class MediaStreamTrack`

Works like [`MediaStreamTrack` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack) with the following exceptions:

- `applyConstraints()` does nothing, `getCapabilities()` and `getConstraints()` are empty, and `muted` is always `false`.

### `createAudioFeedPlayer(track[, options])`

Opens the sound of an element on any thread and returns a player for it.
`track` is the element's audio track, or a `{ feed, control }` object with its buffers, since a track can't be posted to another thread but its buffers can.
`options` are those of the decoder's `createAudioFeedReader()`, such as `sampleRate`.
A player made from a feed alone, `createAudioFeedPlayer({ feed })`, where `feed` is a decoder feed or its `buffer`, plays it at full volume and normal speed.

While a feed player is open, `currentTime` follows what the player has played, so the element only advances while something reads the sound.
While none is open, the element keeps time with the wall clock.
A player that opens during playback starts at the current position, and when the last player closes, the element goes back to the wall clock from where the player left off.

- `player.readInto(channels[, latency])` fills one `Float32Array` per channel and returns how many frames came from the file, like the decoder's `audioFeedReader.readInto()`.
  The blocks come with seeks and loops, and the player applies the element's `playbackRate`, `volume`, `muted` and pause to them.
  `latency` is the time in seconds from now until the block will be heard, so that `currentTime` matches what is heard.
  A change of `volume` or `muted` ramps linearly over the next block, so that it doesn't click, while a pause silences the next block at once.
- `player.wait([frames])` resolves when the next `readInto()` can fill `frames` frames, for a reader that isn't tied to real time.
  It also resolves at once while the element is paused, and it follows changes of `playbackRate` while it waits.
- `player.close()` closes the player, so that another one can open on the feed.
  A pending `wait()` resolves, and later calls to `readInto()` throw, like the decoder's.
- `player.sampleRate`, `player.channels`, `player.ended` and `player.closed` are those of the decoder's feed reader.

### `createVideoFeedSampler(track, options)`

Opens the picture of an element on any thread and returns a sampler for it.
`track` is the element's video track, or a `{ feed, control }` object with its buffers.
`options` are those of the decoder's `createVideoFeedSampler()`: a `format` of `rgba`, `yuv420p` or `gray`, and a `width` and `height`.
A sampler made from a feed alone, `createVideoFeedSampler({ feed }, options)`, reads it directly, without handing it over from an element.

- `sampler.at(position)` returns `{ frame, ended }` for a position, like the decoder's `videoFeedSampler.at()`.
  Pass it the position of the sound being heard, from the decoder's `getAudioPosition(audioTrack.feed[, lagFrames])`, to keep the picture in sync with the sound.
  The picture only advances while the sound is read, since that is what moves the element's clock.
- `sampler.wait(position[, options])` resolves once `at(position)` returns its final frame, like the decoder's `videoFeedSampler.wait()`.
- `sampler.release(frame)` and `sampler.close()` are those of the decoder's sampler.
  Closing it lets the video track show `currentFrame` again, or another sampler open on the feed.
- `sampler.format`, `sampler.width`, `sampler.height`, `sampler.ended`, `sampler.error` and `sampler.closed` describe the sampler.

The sampler opens once the element has let go of the feed, and until then `at()` returns no frame and `wait()` waits for it.
Each handover starts decoding again at the last frame shown, so the new side shows that same frame, even while the element is paused.
While the sound keeps playing, the segment stays the same.
When the sound's reader changes as well, for example when a new feed player opens, the file seeks into a new segment, and the picture is missing until the sound of that segment is heard.
A video without sound has no position to sample at.
