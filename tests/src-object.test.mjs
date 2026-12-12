import T from '@kmamal/testing'
import E from '../src/index.js'
import M from '@kmamal/media-decoders'
import { fixture, sleep, once, recordEvents } from './helpers/common.mjs'

const peak = (samples) => samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0)

const read = async (player, frames) => {
	const channels = [ new Float32Array(frames) ]
	await player.wait(frames)
	const count = player.readInto(channels)
	return channels[0].subarray(0, count)
}

const listen = async (player, ms) => {
	const end = performance.now() + ms
	let max = 0
	while (performance.now() < end) {
		max = Math.max(max, peak(await read(player, 1024)))
		await sleep(10)
	}
	return max
}

T.test("srcObject takes only a MediaStream or null", (t) => {
	const audio = new E.Audio()
	t.equal(audio.srcObject, null)
	t.throws(() => { audio.srcObject = {} }, TypeError)
	t.throws(() => { audio.srcObject = 'x' }, TypeError)
	const stream = new E.MediaStream()
	audio.srcObject = stream
	t.equal(audio.srcObject, stream)
	audio.srcObject = null
	t.equal(audio.srcObject, null)
})

T.test("an element with a srcObject loads as a live stream", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio()
	const events = recordEvents(audio, [ 'loadstart', 'durationchange', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough' ])
	audio.srcObject = new E.MediaStream()
	await once(audio, 'canplaythrough')
	t.equal(events, [ 'loadstart', 'durationchange', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough' ])
	t.equal(audio.duration, Infinity)
	t.equal(audio.currentSrc, '')
	t.equal(audio.readyState, E.HTMLMediaElement.HAVE_ENOUGH_DATA)
	t.equal(audio.networkState, E.HTMLMediaElement.NETWORK_IDLE)
	await audio.play()
	t.ok(!audio.paused)
	await sleep(200)
	t.ok(audio.currentTime > 0.1)
	audio.currentTime = 0
	t.ok(audio.currentTime > 0.1)
	audio.playbackRate = 4
	t.equal(audio.playbackRate, 4)
	const before = audio.currentTime
	await sleep(500)
	const advanced = audio.currentTime - before
	t.ok(advanced > 0.4 && advanced < 0.8, `advanced ${advanced}`)
	audio.pause()
})

T.test("an element plays the stream of another element", async (t) => {
	t.timeout(10e3)
	const source = new E.Audio(fixture('sine.wav'))
	source.loop = true
	const sink = new E.Audio()
	sink.srcObject = source.captureStream()
	const player = E.createAudioFeedPlayer(sink.captureStream().getAudioTracks()[0], { sampleRate: 44100 })
	await source.play()
	await sink.play()
	t.ok(await listen(player, 300) > 0.1)

	sink.volume = 0
	await read(player, 1024)
	t.equal(await listen(player, 200), 0)
	sink.volume = 1
	await read(player, 1024)
	t.ok(await listen(player, 200) > 0.1)

	sink.pause()
	await read(player, 1024)
	t.equal(await listen(player, 200), 0)

	player.close()
	source.pause()
})

T.test("an element plays a track fed by a writer", async (t) => {
	t.timeout(10e3)
	const feed = M.createAudioFeed()
	const writer = M.createAudioFeedWriter(feed.buffer, { sampleRate: 48000 })
	const track = new E.MediaStreamTrack({ kind: 'audio', feed: feed.buffer })
	const timer = setInterval(() => {
		const samples = new Float32Array(480)
		for (let i = 0; i < samples.length; i++) { samples[i] = Math.sin(2 * Math.PI * i / 48) * 0.5 }
		writer.write([ samples ])
	}, 10)

	const sink = new E.Audio()
	sink.srcObject = new E.MediaStream([ track ])
	const player = E.createAudioFeedPlayer(sink.captureStream().getAudioTracks()[0], { sampleRate: 48000 })
	await sink.play()
	const level = await listen(player, 300)
	t.ok(level > 0.3 && level < 0.6, `level ${level}`)

	player.close()
	sink.pause()
	clearInterval(timer)
	writer.end()
	track.stop()
})

T.test("an element switches from a srcObject back to a file", async (t) => {
	t.timeout(10e3)
	const source = new E.Audio(fixture('sine.wav'))
	source.loop = true
	const sink = new E.Audio()
	sink.srcObject = source.captureStream()
	const player = E.createAudioFeedPlayer(sink.captureStream().getAudioTracks()[0], { sampleRate: 44100 })
	await source.play()
	await sink.play()
	t.ok(await listen(player, 300) > 0.1)
	source.pause()

	sink.srcObject = null
	sink.src = fixture('sine.wav')
	sink.loop = true
	await sink.play()
	t.ok(Number.isFinite(sink.duration))
	t.ok(await listen(player, 300) > 0.1)

	player.close()
	sink.pause()
})
