# API Reference

## Overview

The elements work like the browser's: they open a file, play, pause, seek and loop it, keep `currentTime`, and fire the usual events.
But they produce no image or sound by themselves.
To see or hear an element, read it through the [`MediaStream`](#class-mediastream) that [`captureStream()`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/captureStream) returns.

To hear the sound, do one of the following:
- Use the `Audio` and `Video` of [`@kmamal/audio`](https://github.com/kmamal/audio), which play through the default output on `play()`, or connect the element to an `AudioContext` of that package with `createMediaElementSource()` or `createMediaStreamSource()`, as in browsers.
- Give the audio track to a [feed player](#createaudiofeedplayertrack-options), on any thread, and send the blocks it reads to a sink of your choice.

To see the picture, do one of the following:
- Read the `currentFrame` of the video track, which is the frame for the current position.
- Pass the element to [`@kmamal/gl`](https://github.com/kmamal/headless-gl) or [`@kmamal/gpu`](https://github.com/kmamal/gpu) as a texture source, as in browsers.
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
  - [class AudioTrackList](#class-audiotracklist)
  - [class VideoTrackList](#class-videotracklist)
  - [class MediaStream](#class-mediastream)
  - [class MediaStreamTrack](#class-mediastreamtrack)
    - [mediaStreamTrack.currentFrame](#mediastreamtrackcurrentframe)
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

- There is no DOM, so there are no `<source>` children.
- There is no user interacting with a page, so `play()` is never blocked by an autoplay policy.
- There is no page to draw the browser's controls on, so `controls` is always `false`.
- There is no encrypted media, so `mediaKeys` and `setMediaKeys()` are missing, and the `encrypted` and `waitingforkey` events never fire.
- There are no remote playback devices, so `remote.watchAvailability()` and `remote.prompt()` reject with a `NotSupportedError`.
- Elements make no sound by themselves, so there is no output device to choose, and `sinkId` and `setSinkId()` are missing.
- `textTracks` and `addTextTrack()` are not implemented.

## `class HTMLAudioElement extends HTMLMediaElement`

See [`Audio`](#class-audio-extends-htmlaudioelement).

## `class Audio extends HTMLAudioElement`

Works like [`Audio` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAudioElement/Audio) with all the exceptions of [`HTMLMediaElement`](#class-htmlmediaelement), plus the following:

- It can be constructed directly, as `new Audio([src[, options]])`, with an extra [options](#options) argument.

## `class HTMLVideoElement extends HTMLMediaElement`

See [`Video`](#class-video-extends-htmlvideoelement).

## `class Video extends HTMLVideoElement`

Works like [`HTMLVideoElement` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement) with all the exceptions of [`HTMLMediaElement`](#class-htmlmediaelement), plus the following:

- It can be constructed directly, as `new Video([options])`, with an extra [options](#options) argument.
-  There is no display to wait for, so `now`, `presentationTime` and `expectedDisplayTime` are all the time the frame became current, and `processingDuration` is `0`.
- `width`, `height`, `poster` and `playsInline` only affect how a browser shows the element on the page, so they are stored but have no effect.
- There is no display, so Picture-in-Picture is not supported: `requestPictureInPicture()` rejects with a `NotSupportedError`, `disablePictureInPicture` is stored but has no effect, and the `enterpictureinpicture` and `leavepictureinpicture` events never fire.

## `class MediaError`

Works like [`MediaError` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaError).

## `class TimeRanges`

Works like [`TimeRanges` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/TimeRanges).

## `class AudioTrackList`

Works like [`AudioTrackList` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/AudioTrackList), with its [`AudioTrack`](https://developer.mozilla.org/en-US/docs/Web/API/AudioTrack) and [`TrackEvent`](https://developer.mozilla.org/en-US/docs/Web/API/TrackEvent).

## `class VideoTrackList`

Works like [`VideoTrackList` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/VideoTrackList), with its [`VideoTrack`](https://developer.mozilla.org/en-US/docs/Web/API/VideoTrack) and [`TrackEvent`](https://developer.mozilla.org/en-US/docs/Web/API/TrackEvent).

## `class MediaStream`

Works like [`MediaStream` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaStream).

## `class MediaStreamTrack`

Works like [`MediaStreamTrack` in the browser](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack) with the following exceptions:

- `applyConstraints()` does nothing, `getCapabilities()` is empty, and `getConstraints()` returns the constraints the track was created with.

### `mediaStreamTrack.currentFrame`

The picture that a video track shows right now, which browsers don't expose.
It is how [`@kmamal/gl`](https://github.com/kmamal/headless-gl) and [`@kmamal/gpu`](https://github.com/kmamal/gpu) read an element that is passed to them as a texture source, and how to get the pixels for anything else, such as drawing them in a window or saving a thumbnail.

For the video track of an element's [`captureStream()`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/captureStream), it is a [`VideoFrame`](https://github.com/kmamal/media-decoders/tree/main/docs/api-reference.md#class-videoframe) of `@kmamal/media-decoders`, in the `rgba` format at the video's display size, for the element's current position.
Reading it brings the element up to date first, so it matches `currentTime` even between ticks.
It stays the same object for as long as the picture doesn't change, also while the element is paused.
Its pixels belong to the element and can be overwritten once a newer frame is shown, so copy them to keep them.
For an element with a `srcObject`, it is the frame of the selected video track.

It is a black frame of the same size while the track is disabled, and `null` for an audio track, for a track without a picture, before the first frame, and once the track has ended.

### `createAudioFeedPlayer(track[, options])`

Opens the sound of an element on any thread and returns a player for it.
`track` is the element's audio track, or its `{ feed, control }` buffers, which unlike the track can be posted to another thread.
Without `control`, the player plays the feed at full volume and normal speed.
`options` are those of the decoder's `createAudioFeedReader()`, such as `sampleRate` and `primary`, plus `applyVolume`, which is `true` by default; set it to `false` to apply `player.gain` yourself.

- `player.readInto(channels[, latency])` works like the decoder's `audioFeedReader.readInto()`, with the element's seeks, loops, `playbackRate`, `volume`, `muted` and pause applied.
  `latency` is the time in seconds until the block will be heard, so that `currentTime` matches what is heard.
- `player.wait([frames])` resolves when the next `readInto()` can fill `frames` frames, or at once while the element is paused.
- `player.close()`, `player.sampleRate`, `player.channels`, `player.ended` and `player.closed` are those of the decoder's feed reader.
- `player.gain` is the element's `volume`, or `0` while it is `muted`.

Several players can be open on one element, and each hears the same sound.
While any is open, `currentTime` follows what the primary player has played, which is the earliest one opened with `primary`, or else the earliest one; otherwise the element keeps time with the wall clock.
A player made from a track is silent while the track is disabled or has ended.

### `createVideoFeedSampler(track, options)`

Opens the picture of an element on any thread and returns a sampler for it.
`track` is the element's video track, or its `{ feed }` buffer.
`options` are those of the decoder's `createVideoFeedSampler()`: a `format` of `rgba`, `yuv420p` or `gray`, and a `width` and `height`.

- `sampler.at(position)` returns `{ frame, ended }` like the decoder's `videoFeedSampler.at()`; pass it the position from the decoder's `getAudioPosition(audioTrack.feed)` to stay in sync with the sound.
- `sampler.wait()`, `sampler.release()`, `sampler.close()` and the sampler's properties are those of the decoder's sampler.

The picture only advances while the sound is being read, so a video without sound can't be sampled.
Up to `7` samplers can be open on one element, and one more throws `'ERR_FEED_BUSY'`.
A sampler that is open but not read holds up the others and `currentFrame`.
A sampler made from a track gives black frames while the track is disabled, and ends when the track ends.
