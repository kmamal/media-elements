import T from '@kmamal/testing'
import Fs from 'node:fs'
import { Worker } from 'node:worker_threads'
import E from '../src/index.js'
import M from '@kmamal/media-decoders'
import { Control } from '../src/feed-player.js'
import { root, fixture, sleep } from './helpers/common.mjs'

const near = (a, b, epsilon) => Math.abs(a - b) <= epsilon

const maxDifference = (a, b) => {
	let max = 0
	for (let i = 0; i < a.length; i++) { max = Math.max(max, Math.abs(a[i] - b[i])) }
	return max
}

const read = async (player, frames, latency = 0) => {
	const channels = [ new Float32Array(frames) ]
	await player.wait(frames)
	const count = player.readInto(channels, latency)
	return channels[0].subarray(0, count)
}

const reference = async () => (await M.decodeAudio(Fs.readFileSync(fixture('sine.wav')))).channels[0]

T.test("the feed player applies the element's transport", async (t) => {
	t.timeout(10e3)
	const expected = await reference()
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const player = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await audio.play()

	t.equal(maxDifference(await read(player, 1024), expected.subarray(0, 1024)), 0)

	const ramp = (from, to, offset, step = 1) => expected
		.subarray(offset, offset + 1024 * step)
		.filter((_, i) => i % step === 0)
		.map((x, i) => x * (from + (to - from) * (i + 1) / 1024))

	audio.volume = 0.5
	let samples = await read(player, 1024)
	t.equal(samples.length, 1024)
	t.ok(maxDifference(samples, ramp(1, 0.5, 1024)) < 1e-6)
	samples = await read(player, 1024)
	t.ok(maxDifference(samples, expected.subarray(2048, 3072).map((x) => x * 0.5)) < 1e-6)

	audio.muted = true
	samples = await read(player, 1024)
	t.ok(maxDifference(samples, ramp(0.5, 0, 3072)) < 1e-6)
	samples = await read(player, 1024)
	t.equal(samples.length, 1024)
	t.ok(samples.every((x) => x === 0))

	audio.muted = false
	audio.volume = 1
	audio.pause()
	const channels = [ new Float32Array(128).fill(1) ]
	await player.wait(32768)
	t.equal(player.readInto(channels), 0)
	t.ok(channels[0].every((x) => x === 0))
	t.ok(near(audio.currentTime, 5120 / 44100, 1e-9), audio.currentTime)

	audio.playbackRate = 2
	await audio.play()
	samples = await read(player, 1024)
	t.ok(maxDifference(samples, ramp(0, 1, 5120, 2)) < 1e-6)
	samples = await read(player, 1024)
	t.ok(maxDifference(samples, expected.filter((_, i) => i >= 7168 && i < 9216 && i % 2 === 0)) < 1e-6)
	audio.pause()
	t.ok(near(audio.currentTime, 9216 / 44100, 1e-9), audio.currentTime)

	player.close()
	audio.src = ''
})

T.test("the element's position follows the player's latency", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const player = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await audio.play()
	await read(player, 4410, 0.05)
	t.ok(audio.currentTime >= 0 && audio.currentTime < 0.01, audio.currentTime)
	await sleep(100)
	t.ok(audio.currentTime > 0.03 && audio.currentTime < 0.09, { now: audio.currentTime })
	await sleep(100)
	t.ok(near(audio.currentTime, 0.1, 1e-9), audio.currentTime)
	player.close()
	audio.src = ''
})

T.test("the element's position does not go backwards", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const player = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await audio.play()
	await read(player, 4410)
	await sleep(200)
	const before = audio.currentTime
	t.ok(near(before, 0.1, 1e-9), before)
	await read(player, 441, 0.5)
	t.equal(audio.currentTime, before)
	player.close()
	audio.src = ''
})

T.test("a feed player on a feed without an element plays it as is", async (t) => {
	t.timeout(10e3)
	const expected = await reference()
	const file = await M.open(fixture('sine.wav'))
	const feed = M.createAudioFeed()
	file.tracks[0].attachFeed(feed)
	const player = E.createAudioFeedPlayer({ feed }, { sampleRate: 44100 })
	t.equal(maxDifference(await read(player, 4096), expected.subarray(0, 4096)), 0)
	player.close()
	file.close()
})

const sine = (seconds, rate = 44100) => {
	const frames = seconds * rate
	const bytes = Buffer.alloc(44 + frames * 2)
	bytes.write('RIFF', 0)
	bytes.writeUInt32LE(36 + frames * 2, 4)
	bytes.write('WAVEfmt ', 8)
	bytes.writeUInt32LE(16, 16)
	bytes.writeUInt16LE(1, 20)
	bytes.writeUInt16LE(1, 22)
	bytes.writeUInt32LE(rate, 24)
	bytes.writeUInt32LE(rate * 2, 28)
	bytes.writeUInt16LE(2, 32)
	bytes.writeUInt16LE(16, 34)
	bytes.write('data', 36)
	bytes.writeUInt32LE(frames * 2, 40)
	for (let i = 0; i < frames; i++) {
		bytes.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 440) * 16000), 44 + i * 2)
	}
	return bytes
}

T.test("a waiting feed player wakes when the transport changes", async (t) => {
	t.timeout(10e3)
	const bytes = sine(10)
	const split = 44 + 6 * 44100 * 2
	const source = M.createByteSource({ size: bytes.length })
	source.push(0, bytes.subarray(0, split))
	const file = await M.open(source)
	const feed = M.createAudioFeed()
	file.tracks[0].attachFeed(feed)
	const control = new Control()
	control.setTransport({ volume: 1, muted: false, paused: false, rate: 1 })
	const player = E.createAudioFeedPlayer({ feed, control: control.buffer }, { sampleRate: 44100 })
	let frames = 0
	while (frames < 44100 * 5.5) { frames += (await read(player, 4410)).length }

	let done = false
	const waiting = player.wait(32768).then(() => { done = true })
	await sleep(50)
	t.equal(done, false)
	control.setTransport({ volume: 1, muted: false, paused: false, rate: 1.5 })
	await sleep(50)
	t.equal(done, false)
	control.setTransport({ volume: 1, muted: false, paused: true, rate: 1.5 })
	await waiting
	t.equal(done, true)

	player.close()
	file.close()
	source.close()
})

T.test("the element follows a feed player on a worker thread", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ track ] = audio.captureStream().getAudioTracks()
	const script = `
		const { workerData, parentPort } = require('node:worker_threads')
		const E = require(${JSON.stringify(`${root}/src/index.js`)})
		const player = E.createAudioFeedPlayer(workerData.feed, { sampleRate: 44100 })
		parentPort.postMessage('open')
		const channels = [ new Float32Array(4410) ]
		player.wait(4410).then(() => {
			parentPort.postMessage(player.readInto(channels, 0.05))
		})
		parentPort.once('message', () => {
			player.close()
			parentPort.postMessage('closed')
		})
	`
	const worker = new Worker(script, { eval: true, workerData: { feed: { feed: track.feed, control: track.control } } })
	await new Promise((resolve) => { worker.once('message', resolve) })
	await audio.play()
	const frames = await new Promise((resolve) => { worker.once('message', resolve) })
	t.equal(frames, 4410)
	t.ok(audio.currentTime < 0.01, audio.currentTime)
	await sleep(100)
	t.ok(audio.currentTime > 0.03 && audio.currentTime < 0.09, audio.currentTime)
	worker.postMessage('close')
	await new Promise((resolve) => { worker.once('message', resolve) })
	await sleep(20)
	const from = audio.currentTime
	await sleep(100)
	t.ok(audio.currentTime > from + 0.07, { from, now: audio.currentTime })
	await worker.terminate()
	audio.src = ''
})

T.test("closing a feed player ends its wait", async (t) => {
	t.timeout(10e3)
	const bytes = sine(10)
	const source = M.createByteSource({ size: bytes.length })
	source.push(0, bytes.subarray(0, 44 + 6 * 44100 * 2))
	const file = await M.open(source)
	const feed = M.createAudioFeed()
	file.tracks[0].attachFeed(feed)
	const control = new Control()
	control.setTransport({ volume: 1, muted: false, paused: false, rate: 1 })
	const player = E.createAudioFeedPlayer({ feed, control: control.buffer }, { sampleRate: 44100 })
	let frames = 0
	while (frames < 44100 * 5.5) { frames += (await read(player, 4410)).length }

	let done = false
	const waiting = player.wait(32768).then(() => { done = true })
	await sleep(50)
	t.equal(done, false)
	player.close()
	await waiting
	t.ok(player.closed)
	t.throwsWith(() => player.readInto([ new Float32Array(128) ]), (error) => { t.equal(error.code, 'ERR_READER_CLOSED') })
	control.setTransport({ volume: 1, muted: false, paused: true, rate: 1 })
	t.throwsWith(() => player.readInto([ new Float32Array(128) ]), (error) => { t.equal(error.code, 'ERR_READER_CLOSED') })
	file.close()
	source.close()
})
