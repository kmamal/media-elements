# @kmamal/media-elements

`HTMLMediaElement`, `HTMLAudioElement` and `HTMLVideoElement` for Node.js.
Uses FFmpeg for decoding via [`@kmamal/media-decoders`](https://github.com/kmamal/media-decoders).

```js
const { Video } = require('@kmamal/media-elements')

const video = new Video({ videoOutput: { format: 'rgba' } })
video.src = 'movie.webm'
video.loop = true
await video.play()

setInterval(() => {
	const frame = video.currentFrame
	if (frame) { upload(frame.width, frame.height, frame.data) }
}, 16)
```

An element loads and decodes a file, keeps its transport state (`paused`, `loop`, `playbackRate`, `volume`, `muted`), and reports its position.
It produces no sound or picture by itself: the sound goes out through a feed that some audio sink reads, and the picture is the element's `currentFrame`.
[`@kmamal/audio`](https://github.com/kmamal/audio) provides a sink and plays elements through the Web Audio API, and [`@kmamal/three`](https://github.com/kmamal/three.js) uses video elements as textures.

## Installation

```sh
npm install @kmamal/media-elements
```

It is pure JS, and its only dependency is the native `@kmamal/media-decoders`, which comes with prebuilt binaries.
The decoders module is re-exported as `decoders`.

## Options

Options go to the constructor after the standard arguments: `new Audio(src, options)` and `new Video(options)`.
There is no global configuration.

- `resolve(src)` returns the local path for a source, or `null` for one that has to be fetched.
  By default `file:` URLs and everything that is not an `http:`, `https:`, `data:` or `blob:` URL are paths.
- `fetch(url, init)` loads the other sources and should honour `Range` requests.
  It defaults to the global `fetch`.
- `audioOutput(audio)` plugs in a sink for the sound (see below).
- `videoOutput: { format, width, height }` sets the frame format (`rgba`, `yuv420p` or `gray`) and an optional size, or `false` skips the video track.

## Sound

An element's sound leaves it as `{ feed, control }`: `feed` is the `buffer` of a decoder feed that the file fills, and `control` is a `SharedArrayBuffer` that holds the element's transport.
Both are `SharedArrayBuffer`s, so the object can be posted to another thread.
Any thread can play it with `createFeedPlayer(audio, { sampleRate })`, which returns a player with these methods:

- `player.readInto(channels[, latency])` fills one `Float32Array` per channel and returns how many frames came from the file, like the decoder's `audioFeedReader.readInto()`.
  The blocks come with seeks and loops, and the player applies the element's `playbackRate`, `volume`, `muted` and pause to them.
  `latency` is the time in seconds from now until the block will be heard, which the element uses to compute `currentTime`.
- `player.wait([frames])` resolves when the next `readInto()` can fill `frames` frames, for a reader that isn't tied to real time.
  It also resolves at once while the element is paused, and it follows changes of `playbackRate` while it waits.
- `player.close()` closes the player, so that another one can open on the feed.
  A pending `wait()` resolves, and later calls to `readInto()` throw, like the decoder's.
- `player.sampleRate`, `player.channels`, `player.ended` and `player.closed` are those of the decoder's feed reader.

The element and the player share the transport through `control`.
A player made from a feed alone, `createFeedPlayer({ feed }, options)`, where `feed` is a decoder feed or its `buffer`, plays it at full volume and normal speed.
A change of `volume` or `muted` ramps linearly over the next block, so that it doesn't click, while a pause silences the next block at once.

- `audioOutput(audio)` is called when the element starts playing unmuted or is unmuted while playing, and the function that it returns is called on pause, at the end and when the source is unloaded.
- `captureAudio()` hands the sound out for good, and returns the same object on every call and across `src` changes.

The audio track is only decoded once the feed has been handed out.
From then on `currentTime` is the position being heard, as the player reports it, and `ended` fires when the end has been heard.
A feed that has been handed out and that nothing reads does not advance.
Until then the element follows the wall clock, so an element without a sink still plays, loops and ends on time.

A file without an audio track plays silence through the feed, so a video without sound is paced by its reader like any other.

## Picture

`currentFrame` is the frame for the current position, or `null`, and stays valid until the next one replaces it.
Reading it brings the frame up to date, so a texture upload gets the frame for that moment.
Frames have the shape of `media-decoders`' frames: `width`, `height`, `format`, `planes`, `data` for single-plane formats, `timestamp` and colour information.
Without a size in `videoOutput` they have the display size, `videoWidth` × `videoHeight`, which differs from the coded size when the pixels are not square.
Rotated videos, such as portrait phone recordings, are turned upright, and their `videoWidth` and `videoHeight` are measured after rotation is applied.

The frames follow the element's position, so a video with sound stays in sync with what is being heard, through pauses, rate changes, underruns, seeks and loops.
When decoding falls behind, the decoder skips the frames that are already late, so the picture catches up instead of lagging.
`requestVideoFrameCallback()` runs callbacks when a new frame is presented, and `getVideoPlaybackQuality()` counts them.

To step through frames, pause and set `currentTime`, then await `seeked`.
Seeking to `frame.timestamp + frame.duration` lands exactly on the next frame.

## Loading

A local file is opened by path, so it always has random access and is read on the decoder's thread without passing through JS.
Other sources are requested with `Range: bytes=0-`.
A 206 response gives random access: a seek outside the downloaded part starts a new request at the wanted offset.
A 200 response is a sequential stream: everything downloaded is kept, and a seek past it waits for the download.
`buffered`, `seekable`, `preload`, `networkState` and `readyState` reflect this.

Setting `src` to `''` or calling `load()` closes the file and its download at once.
An element that is no longer referenced closes them when it is garbage collected, but a playing element is kept alive until it pauses or ends, as in browsers.

`canPlayType()` answers from the decoders that are installed: `maybe` for a supported container and `probably` when its `codecs` are supported too.
A file whose track has no decoder fails with `MEDIA_ERR_SRC_NOT_SUPPORTED`, naming the codec.
Damaged data that the decoders can skip doesn't stop playback, and an error that ends a track fails the element with `MEDIA_ERR_DECODE`.

## Differences from browsers

- There is no DOM, so there are no `<source>` children; set `src` to the URL you want.
- `srcObject` only accepts `null`.
- `preservesPitch` has no effect, so changing `playbackRate` changes the pitch.
- `controls` and `crossOrigin` have no effect.
- There are no text, audio or video track lists.

The TypeScript declarations are in `src/index.d.ts`.
