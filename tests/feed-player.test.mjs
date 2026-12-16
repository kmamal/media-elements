import T from '@kmamal/testing'
import Fs from 'node:fs'
import { Worker } from 'node:worker_threads'
import E from '../src/index.js'
import M from '@kmamal/media-decoders'
import { ElementControl, ReaderControl } from '../src/control.js'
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

	audio.preservesPitch = false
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

T.test("the feed player preserves the pitch", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const player = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	t.equal(audio.preservesPitch, true)
	audio.playbackRate = 2
	await audio.play()
	const samples = await read(player, 8820)
	let crossings = 0
	for (let i = 1; i < samples.length; i++) {
		if ((samples[i - 1] < 0) !== (samples[i] < 0)) { crossings += 1 }
	}
	t.ok(Math.abs(crossings - 2 * 440 * 0.2) < 10, crossings)
	audio.pause()
	t.ok(near(audio.currentTime, 0.4, 0.005), audio.currentTime)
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
	const control = new ElementControl()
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

T.test("the element sees a player close while it handles the open", async (t) => {
	const control = new ElementControl()
	const reader = new ReaderControl(control.buffer)
	const seen = []
	control.watchReaders((readers) => {
		seen.push(readers > 0)
		if (readers > 0) { reader.addReaders(-1) }
	})
	reader.addReaders(1)
	await sleep(20)
	t.equal(seen.join(), 'true,false')
})

T.test("a reserved feed player holds the element until another thread opens it", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ track ] = audio.captureStream().getAudioTracks()
	E._reserveAudioFeedPlayer(track)
	await audio.play()
	await sleep(100)
	t.equal(audio.currentTime, 0)
	const script = `
		const { workerData, parentPort } = require('node:worker_threads')
		const E = require(${JSON.stringify(`${root}/src/index.js`)})
		const player = E.createAudioFeedPlayer(workerData.feed, { sampleRate: 44100, _reserved: true })
		const channels = [ new Float32Array(4410) ]
		player.wait(4410).then(() => {
			parentPort.postMessage(player.readInto(channels))
		})
		parentPort.once('message', () => {
			player.close()
			parentPort.postMessage('closed')
		})
	`
	const worker = new Worker(script, { eval: true, workerData: { feed: { feed: track.feed, control: track.control } } })
	t.equal(await new Promise((resolve) => { worker.once('message', resolve) }), 4410)
	await sleep(200)
	t.ok(near(audio.currentTime, 0.1, 1e-9), audio.currentTime)
	worker.postMessage('close')
	await new Promise((resolve) => { worker.once('message', resolve) })
	await sleep(20)
	const from = audio.currentTime
	await sleep(100)
	t.ok(audio.currentTime > from + 0.07, { from, now: audio.currentTime })
	await worker.terminate()
	audio.src = ''
})

T.test("a playing element stops its clock as soon as a player is reserved", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ track ] = audio.captureStream().getAudioTracks()
	await audio.play()
	await sleep(50)
	E._reserveAudioFeedPlayer(track)
	const from = audio.currentTime
	const until = performance.now() + 100
	let spins = 0
	while (performance.now() < until) { spins++ }
	t.ok(spins > 0)
	t.equal(audio.currentTime, from)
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
	const control = new ElementControl()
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

T.test("several feed players on one feed hear the same sound", async (t) => {
	t.timeout(10e3)
	const expected = await reference()
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const first = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	const second = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await audio.play()
	t.equal(maxDifference(await read(first, 4096), expected.subarray(0, 4096)), 0)
	t.equal(maxDifference(await read(second, 4096), expected.subarray(0, 4096)), 0)
	first.close()
	second.close()
	audio.src = ''
})

T.test("a feed player with applyVolume false plays at full volume", async (t) => {
	t.timeout(10e3)
	const expected = await reference()
	const audio = new E.Audio(fixture('sine.wav'))
	audio.muted = true
	const [ feed ] = audio.captureStream().getAudioTracks()
	const muted = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	const full = E.createAudioFeedPlayer(feed, { sampleRate: 44100, applyVolume: false })
	await audio.play()
	t.ok((await read(muted, 2048)).subarray(1024).every((x) => x === 0))
	t.equal(full.gain, 0)
	t.equal(maxDifference(await read(full, 2048), expected.subarray(0, 2048)), 0)
	audio.muted = false
	audio.volume = 0.25
	t.equal(full.gain, 0.25)
	await read(full, 1024)
	t.equal(maxDifference(await read(full, 1024), expected.subarray(3072, 4096)), 0)
	muted.close()
	full.close()
	audio.src = ''
})

T.test("the element's clock follows the primary feed player", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const other = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	const main = E.createAudioFeedPlayer(feed, { sampleRate: 44100, primary: true })
	await audio.play()
	await read(main, 4410, 0.05)
	await read(other, 4410)
	t.ok(main._reader.primary)
	await sleep(100)
	t.ok(audio.currentTime > 0.03 && audio.currentTime < 0.09, audio.currentTime)
	other.close()
	main.close()
	audio.src = ''
})

T.test("closing one feed player leaves the others playing", async (t) => {
	t.timeout(10e3)
	const expected = await reference()
	const audio = new E.Audio(fixture('sine.wav'))
	const [ feed ] = audio.captureStream().getAudioTracks()
	const first = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	const second = E.createAudioFeedPlayer(feed, { sampleRate: 44100 })
	await audio.play()
	await read(first, 4410)
	await read(second, 4410)
	first.close()
	t.equal(maxDifference(await read(second, 4410), expected.subarray(4410, 8820)), 0)
	await sleep(200)
	t.ok(near(audio.currentTime, 0.2, 1e-9), audio.currentTime)
	second.close()
	audio.src = ''
})
