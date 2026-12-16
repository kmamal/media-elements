import T from '@kmamal/testing'
import Fs from 'node:fs'
import Os from 'node:os'
import Path from 'node:path'
import { pathToFileURL } from 'node:url'
import E from '../src/index.js'
import Decoders from '@kmamal/media-decoders'
import { fixture, sleep, once, frameNumber, picture, recordEvents } from './helpers/common.mjs'

T.test("load events and metadata", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const events = recordEvents(video, [ 'loadstart', 'progress', 'suspend', 'durationchange', 'resize', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough' ])
	t.equal(video.readyState, video.HAVE_NOTHING)
	t.equal(video.networkState, video.NETWORK_EMPTY)
	video.src = fixture('vp9.webm')
	t.equal(video.networkState, video.NETWORK_LOADING)
	await once(video, 'canplaythrough')
	t.equal(events, [ 'loadstart', 'progress', 'suspend', 'durationchange', 'resize', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough' ])
	t.equal(video.duration, 2)
	t.equal(video.videoWidth, 64)
	t.equal(video.videoHeight, 48)
	t.equal(video.readyState, video.HAVE_ENOUGH_DATA)
	t.equal(video.networkState, video.NETWORK_IDLE)
	t.equal(video.paused, true)
	t.equal(video.currentTime, 0)
	t.equal(frameNumber(picture(video)), 0)
	t.equal(video.seekable.end(0), 2)
	t.equal(video.buffered.end(0), 2)
	video.src = ''
})

T.test("plays in real time and ends", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const numbers = []
	const onFrame = (_, metadata) => {
		numbers.push(frameNumber(picture(video)))
		t.equal(metadata.mediaTime, picture(video).timestamp)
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

T.test("play before the element is ready", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const events = recordEvents(video, [ 'play', 'waiting', 'canplay', 'playing' ])
	const playing = video.play().then(() => { events.push('resolved') })
	t.equal(video.paused, false)
	await playing
	t.equal(events, [ 'play', 'waiting', 'canplay', 'playing', 'resolved' ])
	video.pause()
	await once(video, 'pause')
	const order = recordEvents(video, [ 'play', 'playing' ])
	await video.play().then(() => { order.push('resolved') })
	t.equal(order, [ 'play', 'playing', 'resolved' ])
	video.src = ''

	const paused = new E.Video()
	paused.src = fixture('vp9.webm')
	const promise = paused.play()
	const fired = recordEvents(paused, [ 'timeupdate', 'pause', 'playing' ])
	paused.pause()
	t.equal(paused.paused, true)
	await t.throwsAsync(() => promise)
	t.equal(fired, [ 'timeupdate', 'pause' ])
	await once(paused, 'canplaythrough')
	await sleep(50)
	t.equal(paused.paused, true)
	t.equal(paused.currentTime, 0)
	paused.src = ''
})

T.test("autoplay", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.autoplay = true
	video.src = fixture('vp9.webm')
	const events = recordEvents(video, [ 'canplay', 'canplaythrough', 'play', 'playing' ])
	await once(video, 'playing')
	t.equal(events, [ 'canplay', 'canplaythrough', 'play', 'playing' ])
	t.equal(video.paused, false)
	video.src = ''

	const late = new E.Video()
	late.src = fixture('vp9.webm')
	await once(late, 'canplaythrough')
	late.autoplay = true
	await sleep(50)
	t.equal(late.paused, true)
	late.src = ''

	const stopped = new E.Video()
	stopped.autoplay = true
	stopped.src = fixture('vp9.webm')
	stopped.pause()
	await once(stopped, 'canplaythrough')
	await sleep(50)
	t.equal(stopped.paused, true)
	stopped.src = ''
})

T.test("play after end restarts", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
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
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	video.loop = true
	video.playbackRate = 4
	const numbers = []
	const onFrame = () => {
		numbers.push(frameNumber(picture(video)))
		video.requestVideoFrameCallback(onFrame)
	}
	video.requestVideoFrameCallback(onFrame)
	const events = recordEvents(video, [ 'seeking', 'seeked', 'ended' ])
	await video.play()
	await sleep(1300)
	video.pause()
	t.equal(events, [ 'seeking', 'seeked', 'seeking', 'seeked' ])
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
	const video = new E.Video()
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
		t.equal(frameNumber(picture(video)), number, { time })
	}
	video.src = ''
})

T.test("currentTime before metadata is the start position", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.currentTime = 1.05
	t.equal(video.currentTime, 1.05)
	const events = recordEvents(video, [ 'loadedmetadata', 'seeking', 'seeked', 'loadeddata' ])
	video.src = fixture('vp9.webm')
	t.equal(video.currentTime, 1.05)
	await once(video, 'canplay')
	t.equal(events, [ 'loadedmetadata', 'seeking', 'seeked', 'loadeddata' ])
	t.equal(video.currentTime, 1.05)
	t.equal(frameNumber(picture(video)), 10)
	video.src = fixture('vp9.webm')
	await once(video, 'canplay')
	t.equal(video.currentTime, 0)
	video.src = ''
})

T.test("steps through frames", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await once(video, 'canplay')
	for (let i = 1; i < 20; i++) {
		const frame = picture(video)
		video.currentTime = frame.timestamp + frame.duration
		await once(video, 'seeked')
		t.equal(frameNumber(picture(video)), i)
	}
	video.src = ''
})

T.test("pause holds the position", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(700)
	video.pause()
	const held = video.currentTime
	t.ok(held > 0.6 && held < 0.9, { held })
	await sleep(300)
	t.equal(video.currentTime, held)
	const frame = picture(video)
	t.ok(frame.timestamp <= held && held < frame.timestamp + frame.duration, { held, timestamp: frame.timestamp })
	await video.play()
	await sleep(200)
	t.ok(video.currentTime > held + 0.15, { time: video.currentTime })
	video.src = ''
})

T.test("currentFrame tracks the position between ticks", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await video.play()
	for (let i = 0; i < 10; i++) {
		await sleep(37)
		const time = video.currentTime
		const frame = picture(video)
		t.ok(frame.timestamp <= time + 0.02 && time < frame.timestamp + frame.duration + 0.02, { time, timestamp: frame.timestamp })
	}
	video.src = ''
})

T.test("video frame callbacks", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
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
	t.ok(picture(video) !== null)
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
	t.equal(picture(video).format, 'rgba')
	t.equal(picture(video).width, 72)
	t.equal(picture(video).height, 48)
	t.equal(picture(video).data.length, 72 * 48 * 4)
	video.src = ''
})

T.test("rotated video", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('orient-90.mp4')
	await once(video, 'canplay')
	t.equal(video.videoWidth, 18)
	t.equal(video.videoHeight, 34)
	t.equal(picture(video).width, 18)
	t.equal(picture(video).height, 34)
	t.equal(picture(video).data.length, 18 * 34 * 4)
	video.src = ''
})

T.test("black frame before a late track", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('late-video.webm')
	await once(video, 'canplay')
	t.equal(picture(video).timestamp, 0)
	t.equal(picture(video).data[0], 0)
	video.currentTime = 0.6
	await once(video, 'seeked')
	t.equal(frameNumber(picture(video)), 1)
	video.src = ''
})

T.test("file URLs and relative paths", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = pathToFileURL(fixture('vp9.webm')).href
	await once(video, 'canplay')
	t.equal(video.duration, 2)
	video.src = ''

	const relative = new E.Video({ resolve: (src) => fixture(src) })
	relative.src = 'vp9.webm'
	await once(relative, 'canplay')
	t.equal(relative.duration, 2)
	relative.src = ''
})

T.test("errors", async (t) => {
	t.timeout(10e3)
	const missing = new E.Video()
	missing.src = fixture('missing.webm')
	const missingPlay = missing.play()
	missingPlay.catch(() => {})
	await once(missing, 'error')
	t.equal(missing.error.code, E.MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
	await t.throwsWithAsync(() => missingPlay, (error) => { t.equal(error.name, 'NotSupportedError') })
	t.equal(missing.networkState, missing.NETWORK_NO_SOURCE)

	const dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'media-elements-'))
	const unreadablePath = Path.join(dir, 'unreadable.webm')
	Fs.copyFileSync(fixture('vp9.webm'), unreadablePath)
	Fs.chmodSync(unreadablePath, 0o000)
	const unreadable = new E.Video()
	unreadable.src = unreadablePath
	await once(unreadable, 'error')
	Fs.rmSync(dir, { recursive: true })
	t.equal(unreadable.error.code, E.MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)

	const unsupported = new E.Video()
	unsupported.src = fixture('mjpeg.mkv')
	const playing = unsupported.play()
	playing.catch(() => {})
	await once(unsupported, 'error')
	t.equal(unsupported.error.code, E.MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
	t.ok(unsupported.error.message.includes('mjpeg'), { message: unsupported.error.message })
	await t.throwsAsync(() => playing)

	const empty = new E.Video()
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
	const broken = new E.Video()
	broken.src = corruptCopy('h264.mp4', 0.8)
	const playing = broken.play()
	playing.catch(() => {})
	await once(broken, 'error')
	t.equal(broken.error.code, E.MediaError.MEDIA_ERR_DECODE)
	broken.src = ''

	const damaged = new E.Video()
	damaged.src = corruptCopy('vp9.webm', 0.8)
	damaged.addEventListener('error', () => { t.fail({ message: "unexpected error event" }) })
	await damaged.play()
	await once(damaged, 'ended')
	t.equal(damaged.error, null)
	damaged.src = ''
})

T.test("src change", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(300)
	const events = recordEvents(video, [ 'abort', 'emptied', 'loadstart', 'resize', 'loadedmetadata' ])
	video.src = fixture('sar.webm')
	t.equal(video.paused, true)
	t.equal(video.currentTime, 0)
	t.equal(picture(video), null)
	t.equal(video.readyState, video.HAVE_NOTHING)
	await once(video, 'loadedmetadata')
	t.equal(events, [ 'abort', 'emptied', 'loadstart', 'resize', 'loadedmetadata' ])
	t.equal(video.videoWidth, 72)
	video.src = ''
})

T.test("preload", async (t) => {
	t.timeout(10e3)
	const none = new E.Video()
	none.preload = 'none'
	none.src = fixture('vp9.webm')
	await sleep(100)
	t.equal(none.readyState, none.HAVE_NOTHING)
	t.equal(none.networkState, none.NETWORK_IDLE)
	await none.play()
	t.ok(none.readyState >= none.HAVE_FUTURE_DATA)
	none.src = ''

	const metadata = new E.Video()
	t.equal(metadata.preload, 'metadata')
	metadata.src = fixture('vp9.webm')
	await once(metadata, 'loadeddata')
	t.equal(frameNumber(picture(metadata)), 0)
	metadata.src = ''

	t.equal(new E.Audio().preload, 'metadata')
	const values = new E.Video()
	values.preload = 'AUTO'
	t.equal(values.preload, 'auto')
	values.preload = 'bogus'
	t.equal(values.preload, 'metadata')
	values.preload = ''
	t.equal(values.preload, 'auto')
	values.preload = 'none'
	t.equal(values.preload, 'none')
})

T.test("crossOrigin", (t) => {
	const video = new E.Video()
	t.equal(video.crossOrigin, null)
	video.crossOrigin = ''
	t.equal(video.crossOrigin, 'anonymous')
	video.crossOrigin = 'USE-CREDENTIALS'
	t.equal(video.crossOrigin, 'use-credentials')
	video.crossOrigin = 'bogus'
	t.equal(video.crossOrigin, 'anonymous')
	video.crossOrigin = undefined
	t.equal(video.crossOrigin, 'anonymous')
	video.crossOrigin = null
	t.equal(video.crossOrigin, null)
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
	const expected = Decoders.availableCodecs.includes('h264') ? 'probably' : ''
	t.equal(video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), expected)
	const audio = new E.Audio()
	t.equal(audio.canPlayType('video/webm'), 'maybe')
	t.equal(audio.canPlayType('audio/mpeg'), 'maybe')
	t.equal(audio.canPlayType('audio/ogg; codecs=opus'), 'probably')
})

T.test("HTMLMediaElement can't be constructed directly", (t) => {
	t.throws(() => new E.HTMLMediaElement(), TypeError)
	t.ok(new E.Audio() instanceof E.HTMLMediaElement)
	t.ok(new E.Video() instanceof E.HTMLMediaElement)
})

T.test("a video picture follows the clock", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(500)
	t.equal(video._audio.feed?.track ?? null, null)
	t.equal(video._video.feed().track?.type, 'video')
	let frame = picture(video)
	while (frame === null) {
		await sleep(10)
		frame = picture(video)
	}
	for (let i = 0; i < 5; i++) {
		const expected = Math.floor(video.currentTime * 10)
		t.ok(Math.abs(frameNumber(picture(video)) - expected) <= 1, { expected, frame: frameNumber(picture(video)) })
		await sleep(100)
	}
	video.src = ''
})

T.test("picture-in-picture and remote playback do nothing", async (t) => {
	const video = new E.Video()
	t.equal(video.disablePictureInPicture, false)
	video.disablePictureInPicture = 1
	t.equal(video.disablePictureInPicture, true)
	await t.throwsWithAsync(() => video.requestPictureInPicture(), (error) => { t.equal(error.name, 'NotSupportedError') })
	t.ok('onenterpictureinpicture' in video && 'onleavepictureinpicture' in video)
	t.ok('onencrypted' in video && 'onwaitingforkey' in video)

	t.equal(video.remote.state, 'disconnected')
	t.equal(video.remote, video.remote)
	await t.throwsWithAsync(() => video.remote.prompt(), (error) => { t.equal(error.name, 'NotSupportedError') })
	await t.throwsWithAsync(() => video.remote.watchAvailability(() => {}), (error) => { t.equal(error.name, 'NotSupportedError') })
	await video.remote.cancelWatchAvailability()
	const disabled = new E.Video()
	disabled.disableRemotePlayback = true
	t.equal(disabled.disableRemotePlayback, true)
	await t.throwsWithAsync(() => disabled.remote.prompt(), (error) => { t.equal(error.name, 'InvalidStateError') })
})

T.test("loading again resets the playback quality", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await once(video, 'canplaythrough')
	picture(video)
	t.ok(video.getVideoPlaybackQuality().totalVideoFrames > 0)
	video.load()
	t.equal(video.getVideoPlaybackQuality().totalVideoFrames, 0)
	video.src = ''
})

T.test("getVideoPlaybackQuality() counts the frames skipped while the element was busy as dropped", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	await once(video, 'canplaythrough')
	await video.play()
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600)
	await once(video, 'ended')
	const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality()
	t.equal(totalVideoFrames, 20)
	t.ok(droppedVideoFrames >= 4)
	video.src = ''
})

T.test("a disabled video track gives black frames", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const [ track ] = video.captureStream().getVideoTracks()
	await once(video, 'loadeddata')
	t.equal(track.getSettings(), { width: 64, height: 48, frameRate: 10 })
	const frame = track.currentFrame
	track.enabled = false
	const black = track.currentFrame
	t.equal([ black.width, black.height, black.timestamp ], [ frame.width, frame.height, frame.timestamp ])
	t.equal(black.data.length, frame.data.length)
	t.ok(black.data.every((value, index) => value === (index % 4 === 3 ? 255 : 0)))
	t.equal(black.planes, [ black.data ])
	track.enabled = true
	t.equal(track.currentFrame.data, frame.data)
	track.stop()
	t.equal(track.currentFrame, null)
	t.equal(picture(video), null)
	video.src = ''
})
