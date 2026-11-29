import T from '@kmamal/testing'
import E from '../src/index.js'
import { fixture, sleep, once, recordEvents } from './helpers/common.mjs'

const sink = ({ sampleRate = 48000, block = 240, latency = 0 } = {}) => {
	const log = { starts: 0, stops: 0, frames: 0, peak: 0 }
	const audioOutput = (feed) => {
		log.starts += 1
		const reader = E.createFeedPlayer(feed, { sampleRate })
		const channels = [ new Float32Array(block), new Float32Array(block) ]
		const start = performance.now()
		let done = 0
		const timer = setInterval(() => {
			const due = Math.floor((performance.now() - start) / 1e3 * sampleRate)
			while (done + block <= due) {
				log.frames += reader.readInto(channels, latency)
				for (const sample of channels[0]) { log.peak = Math.max(log.peak, Math.abs(sample)) }
				done += block
			}
		}, 4)
		return () => {
			log.stops += 1
			clearInterval(timer)
			reader.close()
		}
	}
	return { audioOutput, log }
}

T.test("audio plays through audioOutput and ends", async (t) => {
	t.timeout(10e3)
	const { audioOutput, log } = sink()
	const audio = new E.Audio(fixture('sine.wav'), { audioOutput })
	const events = recordEvents(audio, [ 'play', 'playing', 'pause', 'ended' ])
	const start = performance.now()
	await audio.play()
	t.equal(log.starts, 1)
	await sleep(500)
	t.ok(audio.currentTime > 0.35 && audio.currentTime < 0.6, audio.currentTime)
	await once(audio, 'ended')
	const elapsed = performance.now() - start
	t.ok(elapsed > 950 && elapsed < 1400, { elapsed })
	t.equal(events, [ 'play', 'playing', 'pause', 'ended' ])
	t.equal(audio.currentTime, 1)
	t.equal(log.stops, 1)
	t.equal(log.frames, 48000)
	t.ok(log.peak > 0.1)
	audio.src = ''
})

T.test("audioOutput follows pause, mute and unload", async (t) => {
	t.timeout(10e3)
	const { audioOutput, log } = sink()
	const audio = new E.Audio(fixture('sine.wav'), { audioOutput })
	audio.muted = true
	await audio.play()
	t.equal(log.starts, 0)
	await sleep(100)
	t.ok(audio.currentTime > 0.05)
	audio.muted = false
	t.equal(log.starts, 1)
	await sleep(100)
	audio.pause()
	t.equal(log.stops, 1)
	const held = audio.currentTime
	await sleep(100)
	t.equal(audio.currentTime, held)
	audio.muted = true
	audio.muted = false
	t.equal(log.starts, 1)
	await audio.play()
	t.equal(log.starts, 2)
	await sleep(50)
	t.ok(audio.currentTime >= held)
	audio.src = ''
	t.equal(log.stops, 2)
})

T.test("captureAudio returns one feed that drives the position", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const feed = audio.captureAudio()
	t.equal(audio.captureAudio(), feed)
	await audio.play()
	await sleep(150)
	t.equal(audio.currentTime, 0)
	t.equal(audio.ended, false)

	const reader = E.createFeedPlayer(feed, { sampleRate: 44100 })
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
	t.equal(audio.captureAudio(), feed)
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

T.test("a looping feed wraps the position", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	audio.loop = true
	const feed = audio.captureAudio()
	await audio.play()
	const reader = E.createFeedPlayer(feed, { sampleRate: 44100 })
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
	reader.close()
	audio.src = ''
})

T.test("a video without sound is paced by its audio output", async (t) => {
	t.timeout(10e3)
	const { audioOutput, log } = sink({ latency: 0.05 })
	const video = new E.Video({ videoOutput: { format: 'gray' }, audioOutput })
	video.src = fixture('vp9.webm')
	await video.play()
	await sleep(1000)
	t.ok(video.currentTime > 0.8 && video.currentTime < 1.05, video.currentTime)
	await once(video, 'ended')
	t.equal(video.currentTime, 2)
	t.equal(log.frames, 96000)
	t.equal(log.peak, 0)
	t.equal(log.stops, 1)
	video.src = ''
})

T.test("a muted video never hands out its feed", async (t) => {
	t.timeout(10e3)
	const { audioOutput, log } = sink()
	const video = new E.Video({ videoOutput: { format: 'gray' }, audioOutput })
	video.muted = true
	video.src = fixture('late-video.webm')
	await video.play()
	await once(video, 'ended')
	t.equal(log.starts, 0)
	video.src = ''
})

T.test("an audio track is padded to the video", async (t) => {
	t.timeout(10e3)
	const { audioOutput, log } = sink()
	const video = new E.Video({ videoOutput: { format: 'gray' }, audioOutput })
	video.src = fixture('short-audio.webm')
	await video.play()
	await once(video, 'ended')
	t.equal(video.currentTime, 2)
	t.ok(Math.abs(log.frames - 96000) < 480, log.frames)
	t.ok(log.peak > 0.1)
	video.src = ''
})
