# @kmamal/media-elements

`HTMLAudioElement` and `HTMLVideoElement` for Node.js.
Uses FFmpeg for decoding via [`@kmamal/media-decoders`](https://github.com/kmamal/media-decoders).

An element plays a file, but produces no sound or picture by itself.
Both are read through the `MediaStream` of its `captureStream()`, as described in the [overview](https://github.com/kmamal/media-elements/tree/main/docs/api-reference.md#overview).

Supported formats are the ones that the installed [`@kmamal/media-decoders`](https://github.com/kmamal/media-decoders) can read. See also that package's section on [patented codecs](https://github.com/kmamal/media-decoders#patented-codecs).

## Installation

```sh
npm install @kmamal/media-elements
```

This package depends on [`@kmamal/media-decoders`](https://github.com/kmamal/media-decoders), whose prebuilt binaries come in a separate package for each platform, which npm installs automatically as optional dependencies.
On a platform without prebuilt binaries, build them from source by following the instructions of [`@kmamal/media-decoders`](https://github.com/kmamal/media-decoders/blob/main/docs/building-from-source.md).
Don't install with `--omit=optional`, since that leaves out the binaries.

## Examples

### Picture (using requestVideoFrameCallback)

```js
const { Video } = require('@kmamal/media-elements')

const video = new Video()
video.src = 'movie.webm'

// Read the output data from the MediaStream
const [ picture ] = video.captureStream().getVideoTracks()

const log = () => {
	const frame = picture.currentFrame
	console.log(frame.timestamp, frame.width, frame.height, frame.data.length)
	// Prints `0 1280 720 3686400` for the first frame, then one line per frame in real time.
	// Assumes that `movie.webm` is 1280×720.
	video.requestVideoFrameCallback(log)
}
video.requestVideoFrameCallback(log)

await video.play()
```

### Sound (using a feed player)

```js
const { Audio, createAudioFeedPlayer } = require('@kmamal/media-elements')

const song = new Audio('song.ogg')

// Read the output data from the MediaStream
const [ track ] = song.captureStream().getAudioTracks()
const player = createAudioFeedPlayer(track, { sampleRate: 48000 })

await song.play()
const channels = [ new Float32Array(4800), new Float32Array(4800) ]
while (!player.ended) {
	await player.wait(4800)
	const frames = player.readInto(channels)
	console.log(song.currentTime, frames)
	// Prints `0 4800`, then `0.1 4800` and so on, since the element's clock follows what the player reads.
	// Nothing waits for real time here, so the song plays as fast as it decodes.
}
player.close()
```

### Thumbnails (stepping through a paused video)

```js
const { once } = require('node:events')
const { Video } = require('@kmamal/media-elements')

const video = new Video()
video.src = 'movie.webm'
await once(video, 'loadedmetadata')

// Read the output data from the MediaStream
const [ picture ] = video.captureStream().getVideoTracks()

for (let time = 0; time < video.duration; time += 10) {
	video.currentTime = time
	await once(video, 'seeked')
	const frame = picture.currentFrame
	console.log(frame.timestamp, frame.width, frame.height, frame.data.length)
	// Prints `0 1280 720 3686400`, then one line every 10 seconds of the video.
}
video.src = ''
```

## Documentation

The full [API Reference](https://github.com/kmamal/media-elements/tree/main/docs/api-reference.md) documents every function.
