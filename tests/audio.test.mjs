import T from '@kmamal/testing'
import E from '../src/index.js'
import { fixture, sleep, once, frameNumber, picture, recordEvents } from './helpers/common.mjs'

const sink = (element, { sampleRate = 48000, block = 240, latency = 0 } = {}) => {
	const log = { frames: 0, peak: 0 }
	const [ track ] = element.captureStream().getAudioTracks()
	const reader = E.createAudioFeedPlayer(track, { sampleRate })
	const channels = [ new Float32Array(block), new Float32Array(block) ]
	let last = performance.now()
	let due = 0
	const timer = setInterval(() => {
		const now = performance.now()
		due += (now - last) / 1e3 * sampleRate
		last = now
		while (due >= block) {
			log.frames += reader.readInto(channels, latency)
			for (const sample of channels[0]) { log.peak = Math.max(log.peak, Math.abs(sample)) }
			due -= block
		}
	}, 4)
	const stop = () => {
		clearInterval(timer)
		reader.close()
	}
	return { log, stop }
}

T.test("audio plays through a feed player and ends", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const { log, stop } = sink(audio)
	const events = recordEvents(audio, [ 'play', 'playing', 'pause', 'ended' ])
	const start = performance.now()
	await audio.play()
	await sleep(500)
	t.ok(audio.currentTime > 0.35 && audio.currentTime < 0.6, audio.currentTime)
	await once(audio, 'ended')
	const elapsed = performance.now() - start
	t.ok(elapsed > 950 && elapsed < 1400, { elapsed })
	t.equal(events, [ 'play', 'playing', 'pause', 'ended' ])
	t.equal(audio.currentTime, 1)
	t.equal(log.frames, 48000)
	t.ok(log.peak > 0.1)
	stop()
	audio.src = ''
})

T.test("a feed player follows pause and mute", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const { log, stop } = sink(audio)
	audio.muted = true
	await audio.play()
	await sleep(100)
	t.ok(audio.currentTime > 0.05)
	t.equal(log.peak, 0)
	audio.muted = false
	await sleep(100)
	t.ok(log.peak > 0.1)
	audio.pause()
	const held = audio.currentTime
	const frames = log.frames
	await sleep(100)
	t.equal(audio.currentTime, held)
	t.equal(log.frames, frames)
	await audio.play()
	await sleep(50)
	t.ok(audio.currentTime > held)
	stop()
	audio.src = ''
})

T.test("captureStream returns one stream whose feed player drives the position", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const stream = audio.captureStream()
	t.equal(audio.captureStream(), stream)
	const [ feed ] = stream.getAudioTracks()
	t.ok(feed instanceof E.MediaStreamTrack)
	t.equal(feed.kind, 'audio')
	t.equal(feed.currentFrame, null)
	t.ok(feed.feed instanceof SharedArrayBuffer)
	t.ok(feed.control instanceof SharedArrayBuffer)
	const reader = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await audio.play()
	await sleep(150)
	t.equal(audio.currentTime, 0)
	t.equal(audio.ended, false)

	const channels = [ new Float32Array(4410) ]
	await reader.wait(4410)
	t.equal(reader.readInto(channels), 4410)
	await reader.wait(4410)
	t.equal(reader.readInto(channels), 4410)
	audio.pause()
	t.ok(Math.abs(audio.currentTime - 0.2) < 1e-6, audio.currentTime)

	audio.currentTime = 0.75
	t.equal(audio.currentTime, 0.75)
	await once(audio, 'seeked')
	await sleep(50)
	await audio.play()
	await reader.wait(4410)
	t.equal(reader.readInto(channels), 4410)
	t.ok(Math.abs(audio.currentTime - 0.75) < 0.11, audio.currentTime)

	const ended = once(audio, 'ended')
	while (!reader.ended) {
		await reader.wait(4410)
		reader.readInto(channels)
	}
	await ended
	t.equal(audio.currentTime, 1)

	audio.src = fixture('sine.ogg')
	t.equal(audio.captureStream(), stream)
	await once(audio, 'canplay')
	await audio.play()
	let frames = 0
	while (!reader.ended) {
		await reader.wait(4410)
		frames += reader.readInto(channels)
	}
	t.equal(frames, 44100)
	await once(audio, 'ended')
	reader.close()
	audio.src = ''
})

T.test("the clock follows a feed player only while one is open", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	await audio.play()
	await sleep(150)
	t.ok(audio.currentTime > 0.1, audio.currentTime)

	const reader = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await sleep(20)
	const held = audio.currentTime
	await sleep(150)
	t.ok(Math.abs(audio.currentTime - held) < 0.02, { held, now: audio.currentTime })
	const channels = [ new Float32Array(4410) ]
	await reader.wait(4410)
	t.equal(reader.readInto(channels), 4410)
	await sleep(100)
	t.ok(audio.currentTime > held + 0.07 && audio.currentTime < held + 0.11, { held, now: audio.currentTime })

	reader.close()
	await sleep(20)
	const from = audio.currentTime
	await sleep(150)
	t.ok(audio.currentTime > from + 0.1, { from, now: audio.currentTime })

	const again = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await sleep(20)
	const position = audio.currentTime
	let frames = 0
	while (!again.ended) {
		await again.wait(4410)
		frames += again.readInto(channels)
	}
	t.ok(Math.abs(frames / 44100 - (1 - position)) < 0.05, { frames, position })
	again.close()
	audio.src = ''
})

T.test("a looping feed wraps the position", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	audio.loop = true
	const [ feed ] = audio.captureStream().getAudioTracks()
	const reader = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	const events = recordEvents(audio, [ 'seeking', 'seeked', 'ended' ])
	await audio.play()
	const channels = [ new Float32Array(4410) ]
	let played = 0
	while (played < 44100 * 1.5) {
		await reader.wait(4410)
		played += reader.readInto(channels)
		await sleep(1)
	}
	audio.pause()
	t.ok(Math.abs(audio.currentTime - 0.5) < 1e-6, audio.currentTime)
	t.equal(audio.ended, false)
	await sleep(10)
	t.equal(events, [ 'seeking', 'seeked' ])
	reader.close()
	audio.src = ''
})

T.test("a video without sound is paced by its audio output", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const { log, stop } = sink(video, { latency: 0.05 })
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(1000)
	t.ok(video.currentTime > 0.8 && video.currentTime < 1.05, video.currentTime)
	await once(video, 'ended')
	t.equal(video.currentTime, 2)
	t.equal(log.frames, 96000)
	t.equal(log.peak, 0)
	stop()
	video.src = ''
})

T.test("an audio track is padded to the video", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const { log, stop } = sink(video)
	video.src = fixture('short-audio.webm')
	await video.play()
	await once(video, 'ended')
	t.equal(video.currentTime, 2)
	t.ok(Math.abs(log.frames - 96000) < 480, log.frames)
	t.ok(log.peak > 0.1)
	stop()
	video.src = ''
})

T.test("a video decodes its picture and its sound", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const { log, stop } = sink(video)
	video.src = fixture('short-audio.webm')
	await video.play()
	await sleep(300)
	t.equal(video._audio.feed.track?.type, 'audio')
	t.equal(video._video.feed().track?.type, 'video')
	await once(video, 'ended')
	t.equal(video.currentTime, 2)
	t.ok(Math.abs(log.frames - 96000) < 480, log.frames)
	stop()
	video.src = ''
})

T.test("a video picture follows its audio feed", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const { stop } = sink(video, { latency: 0.05 })
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(500)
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
	stop()
	video.src = ''
})

T.test("a disabled or stopped track gives silence to its feed player", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ track ] = audio.captureStream().getAudioTracks()
	t.equal(track.getSettings(), {})
	const player = E.createAudioFeedPlayer(track, { sampleRate: 44100 })
	await audio.play()
	t.equal(track.getSettings(), { sampleRate: 44100, channelCount: 1 })
	const channels = [ new Float32Array(441) ]
	const peak = async () => {
		await player.wait(441)
		t.equal(player.readInto(channels), 441)
		return Math.max(...channels[0].map(Math.abs))
	}
	t.ok(await peak() > 0.1)
	track.enabled = false
	t.equal(player.gain, 0)
	await peak()
	t.equal(await peak(), 0)
	track.enabled = true
	await peak()
	t.ok(await peak() > 0.1)
	track.stop()
	await peak()
	t.equal(await peak(), 0)
	t.ok(audio.currentTime > 0.05)
	player.close()
	audio.src = ''
})
