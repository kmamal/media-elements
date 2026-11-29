import T from '@kmamal/testing'
import Fs from 'node:fs'
import Os from 'node:os'
import Path from 'node:path'
import { pathToFileURL } from 'node:url'
import E from '../src/index.js'
import { fixture, sleep, once, frameNumber, recordEvents } from './helpers/common.mjs'

const grayVideo = (options = {}) => new E.Video({ videoOutput: { format: 'gray' }, ...options })

T.test("load events and metadata", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	const events = recordEvents(video, [ 'loadstart', 'durationchange', 'resize', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough' ])
	t.equal(video.readyState, video.HAVE_NOTHING)
	t.equal(video.networkState, video.NETWORK_EMPTY)
	video.src = fixture('vp9.webm')
	t.equal(video.networkState, video.NETWORK_LOADING)
	await once(video, 'canplaythrough')
	t.equal(events, [ 'loadstart', 'durationchange', 'resize', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough' ])
	t.equal(video.duration, 2)
	t.equal(video.videoWidth, 64)
	t.equal(video.videoHeight, 48)
	t.equal(video.readyState, video.HAVE_ENOUGH_DATA)
	t.equal(video.networkState, video.NETWORK_IDLE)
	t.equal(video.paused, true)
	t.equal(video.currentTime, 0)
	t.equal(frameNumber(video.currentFrame), 0)
	t.equal(video.seekable.end(0), 2)
	t.equal(video.buffered.end(0), 2)
	video.src = ''
})

T.test("plays in real time and ends", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	const numbers = []
	const onFrame = (_, metadata) => {
		numbers.push(frameNumber(video.currentFrame))
		t.equal(metadata.mediaTime, video.currentFrame.timestamp)
		video.requestVideoFrameCallback(onFrame)
	}
	video.requestVideoFrameCallback(onFrame)
	const events = recordEvents(video, [ 'play', 'playing', 'pause', 'ended' ])
	await video.play()
	const start = performance.now()
	await once(video, 'ended')
	const elapsed = performance.now() - start
	t.ok(elapsed > 1900 && elapsed < 2300, { elapsed })
	t.equal(numbers, Array.from({ length: 20 }, (_, i) => i))
	t.equal(events, [ 'play', 'playing', 'pause', 'ended' ])
	t.equal(video.currentTime, 2)
	t.equal(video.ended, true)
	t.equal(video.paused, true)
	t.equal(video.played.length, 1)
	video.src = ''
})

T.test("play after end restarts", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	video.playbackRate = 4
	await video.play()
	await once(video, 'ended')
	await video.play()
	t.equal(video.ended, false)
	t.ok(video.currentTime < 0.2, { time: video.currentTime })
	await once(video, 'ended')
	video.src = ''
})

T.test("loops", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	video.loop = true
	video.playbackRate = 4
	const numbers = []
	const onFrame = () => {
		numbers.push(frameNumber(video.currentFrame))
		video.requestVideoFrameCallback(onFrame)
	}
	video.requestVideoFrameCallback(onFrame)
	await video.play()
	await sleep(1300)
	video.pause()
	t.ok(numbers.length >= 45, { count: numbers.length })
	for (let i = 1; i < numbers.length; i++) {
		t.ok(numbers[i] === (numbers[i - 1] + 1) % 20 || numbers[i] === (numbers[i - 1] + 2) % 20, { numbers })
	}
	t.ok(numbers.includes(0, 5))
	t.equal(video.ended, false)
	video.src = ''
})

T.test("seeks", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	await once(video, 'canplay')
	for (const [ time, number ] of [ [ 1.55, 15 ], [ 0.33, 3 ], [ 2, 19 ], [ 0, 0 ] ]) {
		const events = recordEvents(video, [ 'seeking', 'seeked' ])
		video.currentTime = time
		t.equal(video.seeking, true)
		t.equal(video.currentTime, time)
		await once(video, 'seeked')
		t.equal(events, [ 'seeking', 'seeked' ])
		t.equal(video.seeking, false)
		t.equal(video.currentTime, time)
		t.equal(frameNumber(video.currentFrame), number, { time })
	}
	video.src = ''
})

T.test("steps through frames", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	await once(video, 'canplay')
	for (let i = 1; i < 20; i++) {
		const frame = video.currentFrame
		video.currentTime = frame.timestamp + frame.duration
		await once(video, 'seeked')
		t.equal(frameNumber(video.currentFrame), i)
	}
	video.src = ''
})

T.test("pause holds the position", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(700)
	video.pause()
	const held = video.currentTime
	t.ok(held > 0.6 && held < 0.9, { held })
	await sleep(300)
	t.equal(video.currentTime, held)
	const frame = video.currentFrame
	t.ok(frame.timestamp <= held && held < frame.timestamp + frame.duration, { held, timestamp: frame.timestamp })
	await video.play()
	await sleep(200)
	t.ok(video.currentTime > held + 0.15, { time: video.currentTime })
	video.src = ''
})

T.test("currentFrame tracks the position between ticks", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	await video.play()
	for (let i = 0; i < 10; i++) {
		await sleep(37)
		const time = video.currentTime
		const frame = video.currentFrame
		t.ok(frame.timestamp <= time + 0.02 && time < frame.timestamp + frame.duration + 0.02, { time, timestamp: frame.timestamp })
	}
	video.src = ''
})

T.test("video frame callbacks", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	await once(video, 'canplay')
	let called = 0
	const id = video.requestVideoFrameCallback(() => { called++ })
	video.cancelVideoFrameCallback(id)
	let inside = false
	video.requestVideoFrameCallback(() => {
		called++
		t.equal(inside, false)
	})
	video.currentTime = 1
	await once(video, 'seeked')
	inside = true
	t.ok(video.currentFrame !== null)
	inside = false
	await sleep(10)
	t.equal(called, 1)
	video.src = ''
})

T.test("video output", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('sar.webm')
	await once(video, 'canplay')
	t.equal(video.videoWidth, 72)
	t.equal(video.videoHeight, 48)
	t.equal(video.currentFrame.format, 'rgba')
	t.equal(video.currentFrame.width, 72)
	t.equal(video.currentFrame.height, 48)
	t.equal(video.currentFrame.data.length, 72 * 48 * 4)
	video.src = ''

	const scaled = new E.Video({ videoOutput: { format: 'yuv420p', width: 32, height: 16 } })
	scaled.src = fixture('sar.webm')
	await once(scaled, 'canplay')
	t.equal(scaled.videoWidth, 72)
	t.equal(scaled.currentFrame.width, 32)
	t.equal(scaled.currentFrame.planes.length, 3)
	t.equal(scaled.currentFrame.colorMatrix, 'bt601')
	scaled.src = ''

	t.throws(() => new E.Video({ videoOutput: { format: 'bgra' } }))
	t.throws(() => new E.Video({ videoOutput: { width: 10 } }))
	t.throws(() => new E.Video({ videoOutput: null }))
	t.throws(() => new E.Video({ audioOutput: null }))

	const skipped = new E.Video({ videoOutput: false })
	skipped.src = fixture('late-video.webm')
	await once(skipped, 'canplay')
	t.equal(skipped.currentFrame, null)
	t.equal(skipped.duration, 2.5)
	skipped.src = ''
})

T.test("rotated video", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('orient-90.mp4')
	await once(video, 'canplay')
	t.equal(video.videoWidth, 18)
	t.equal(video.videoHeight, 34)
	t.equal(video.currentFrame.width, 18)
	t.equal(video.currentFrame.height, 34)
	t.equal(video.currentFrame.data.length, 18 * 34 * 4)
	video.src = ''
})

T.test("black frame before a late track", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('late-video.webm')
	await once(video, 'canplay')
	t.equal(video.currentFrame.timestamp, 0)
	t.equal(video.currentFrame.data[0], 16)
	video.currentTime = 0.6
	await once(video, 'seeked')
	t.equal(frameNumber(video.currentFrame), 1)
	video.src = ''
})

T.test("file URLs and relative paths", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = pathToFileURL(fixture('vp9.webm')).href
	await once(video, 'canplay')
	t.equal(video.duration, 2)
	video.src = ''

	const relative = grayVideo({ resolve: (src) => fixture(src) })
	relative.src = 'vp9.webm'
	await once(relative, 'canplay')
	t.equal(relative.duration, 2)
	relative.src = ''
})

T.test("errors", async (t) => {
	t.timeout(10e3)
	const missing = grayVideo()
	missing.src = fixture('missing.webm')
	await once(missing, 'error')
	t.equal(missing.error.code, E.MediaError.MEDIA_ERR_NETWORK)
	t.equal(missing.networkState, missing.NETWORK_NO_SOURCE)

	const dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'media-elements-'))
	const unreadablePath = Path.join(dir, 'unreadable.webm')
	Fs.copyFileSync(fixture('vp9.webm'), unreadablePath)
	Fs.chmodSync(unreadablePath, 0o000)
	const unreadable = grayVideo()
	unreadable.src = unreadablePath
	await once(unreadable, 'error')
	Fs.rmSync(dir, { recursive: true })
	t.equal(unreadable.error.code, E.MediaError.MEDIA_ERR_NETWORK)

	const unsupported = grayVideo()
	unsupported.src = fixture('mjpeg.mkv')
	const playing = unsupported.play()
	playing.catch(() => {})
	await once(unsupported, 'error')
	t.equal(unsupported.error.code, E.MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
	t.ok(unsupported.error.message.includes('mjpeg'), { message: unsupported.error.message })
	await t.throwsAsync(() => playing)

	const empty = grayVideo()
	await t.throwsAsync(() => empty.play())
})

const corruptCopy = (name, at) => {
	const bytes = Fs.readFileSync(fixture(name))
	const offset = Math.floor(bytes.length * at)
	for (let i = 0; i < 24; i++) { bytes[offset + i] ^= 0xff }
	const path = Path.join(Fs.mkdtempSync(Path.join(Os.tmpdir(), 'media-elements-')), name)
	Fs.writeFileSync(path, bytes)
	return path
}

T.test("decode errors", async (t) => {
	t.timeout(10e3)
	const broken = grayVideo()
	broken.src = corruptCopy('h264.mp4', 0.8)
	const playing = broken.play()
	playing.catch(() => {})
	await once(broken, 'error')
	t.equal(broken.error.code, E.MediaError.MEDIA_ERR_DECODE)
	broken.src = ''

	const damaged = grayVideo()
	damaged.src = corruptCopy('vp9.webm', 0.8)
	damaged.addEventListener('error', () => { t.fail({ message: "unexpected error event" }) })
	await damaged.play()
	await once(damaged, 'ended')
	t.equal(damaged.error, null)
	damaged.src = ''
})

T.test("src change", async (t) => {
	t.timeout(10e3)
	const video = grayVideo()
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(300)
	const events = recordEvents(video, [ 'emptied', 'loadstart', 'resize', 'loadedmetadata' ])
	video.src = fixture('sar.webm')
	t.equal(video.paused, true)
	t.equal(video.currentTime, 0)
	t.equal(video.currentFrame, null)
	t.equal(video.readyState, video.HAVE_NOTHING)
	await once(video, 'loadedmetadata')
	t.equal(events, [ 'emptied', 'loadstart', 'resize', 'loadedmetadata' ])
	t.equal(video.videoWidth, 72)
	video.src = ''
})

T.test("preload", async (t) => {
	t.timeout(10e3)
	const none = grayVideo()
	none.preload = 'none'
	none.src = fixture('vp9.webm')
	await sleep(100)
	t.equal(none.readyState, none.HAVE_NOTHING)
	t.equal(none.networkState, none.NETWORK_IDLE)
	await none.play()
	t.ok(none.readyState >= none.HAVE_FUTURE_DATA)
	none.src = ''

	const metadata = grayVideo()
	metadata.preload = 'metadata'
	metadata.src = fixture('vp9.webm')
	await once(metadata, 'loadedmetadata')
	await sleep(100)
	t.equal(metadata.readyState, metadata.HAVE_METADATA)
	t.equal(metadata.currentFrame, null)
	await metadata.play()
	t.ok(metadata.currentFrame !== null)
	metadata.src = ''
})

T.test("canPlayType", (t) => {
	const video = new E.Video()
	t.equal(video.canPlayType('video/webm'), 'maybe')
	t.equal(video.canPlayType('video/webm; codecs="vp8, vorbis"'), 'probably')
	t.equal(video.canPlayType('video/webm; codecs="vp09.00.10.08"'), 'probably')
	t.equal(video.canPlayType('video/mp4; codecs="av01.0.05M.08"'), 'probably')
	t.equal(video.canPlayType('video/ogg; codecs="theora, vorbis"'), 'probably')
	t.equal(video.canPlayType('video/webm; codecs="avc1.42E01E"'), '')
	t.equal(video.canPlayType('video/x-unknown'), '')
	t.equal(video.canPlayType('video/mp4; codecs="mp4v.20.8"'), '')
	const expected = E.decoders.availableCodecs.includes('h264') ? 'probably' : ''
	t.equal(video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), expected)
	const audio = new E.Audio()
	t.equal(audio.canPlayType('video/webm'), '')
	t.equal(audio.canPlayType('audio/mpeg'), 'maybe')
	t.equal(audio.canPlayType('audio/ogg; codecs=opus'), 'probably')
})
