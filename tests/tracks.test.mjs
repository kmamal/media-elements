import T from '@kmamal/testing'
import E from '../src/index.js'
import M from '@kmamal/media-decoders'
import { fixture, sleep, once, picture, recordEvents } from './helpers/common.mjs'

const describe = (track) => ({ id: track.id, kind: track.kind, label: track.label, language: track.language })

const firstSamples = async (element) => {
	const player = E.createAudioFeedPlayer(element.captureStream().getAudioTracks()[0], { sampleRate: 44100 })
	await element.play()
	const channels = [ new Float32Array(441) ]
	await player.wait(441)
	player.readInto(channels)
	element.pause()
	player.close()
	return channels[0]
}

const writerTrack = (value) => {
	const feed = M.createAudioFeed()
	const writer = M.createAudioFeedWriter(feed.buffer, { sampleRate: 48000 })
	const track = E.MediaStreamTrack._create({ kind: 'audio', feed: feed.buffer })
	const timer = setInterval(() => {
		writer.write([ new Float32Array(480).fill(value) ])
	}, 10)
	const stop = () => {
		clearInterval(timer)
		writer.end()
		track.stop()
	}
	return { track, stop }
}

const listenLevel = async (player, ms) => {
	const end = performance.now() + ms
	const samples = []
	while (performance.now() < end) {
		const channels = [ new Float32Array(1024) ]
		await player.wait(1024)
		const frames = player.readInto(channels)
		samples.push(...channels[0].subarray(0, frames).map(Math.abs))
		await sleep(10)
	}
	samples.sort((a, b) => a - b)
	return samples[samples.length >> 1] ?? 0
}

T.test("track classes can't be constructed", (t) => {
	t.throws(() => new E.AudioTrack(), TypeError)
	t.throws(() => new E.VideoTrack(), TypeError)
	t.throws(() => new E.AudioTrackList(), TypeError)
	t.throws(() => new E.VideoTrackList(), TypeError)
	const track = {}
	t.equal(new E.TrackEvent('addtrack', { track }).track, track)
	t.equal(new E.TrackEvent('addtrack').track, null)
})

T.test("the tracks of a file are listed before loadedmetadata", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	const { audioTracks, videoTracks } = video
	t.ok(audioTracks instanceof E.AudioTrackList)
	t.ok(videoTracks instanceof E.VideoTrackList)
	t.equal(audioTracks.length, 0)
	t.equal(videoTracks.selectedIndex, -1)

	const events = []
	const added = []
	for (const [ name, list ] of [ [ 'audio', audioTracks ], [ 'video', videoTracks ] ]) {
		list.onaddtrack = (event) => {
			t.ok(event instanceof E.TrackEvent)
			events.push(`${name}:addtrack`)
			added.push(event.track)
		}
		list.addEventListener('removetrack', () => { events.push(`${name}:removetrack`) })
	}
	video.addEventListener('loadedmetadata', () => { events.push('loadedmetadata') })
	video.src = fixture('tagged-tracks.mkv')
	await once(video, 'loadedmetadata')

	t.equal(events, [ 'video:addtrack', 'video:addtrack', 'audio:addtrack', 'audio:addtrack', 'loadedmetadata' ])
	t.equal(added, [ videoTracks[0], videoTracks[1], audioTracks[0], audioTracks[1] ])
	t.equal(audioTracks.length, 2)
	t.ok(audioTracks[0] instanceof E.AudioTrack)
	t.equal(describe(audioTracks[0]), { id: '3', kind: 'main', label: 'Commentary', language: 'en' })
	t.equal(describe(audioTracks[1]), { id: '4', kind: 'main', label: '', language: 'de' })
	t.equal([ ...audioTracks ].map((track) => track.enabled), [ false, true ])
	t.equal(videoTracks.length, 2)
	t.ok(videoTracks[0] instanceof E.VideoTrack)
	t.equal(describe(videoTracks[0]), { id: '1', kind: 'main', label: '', language: '' })
	t.equal(describe(videoTracks[1]), { id: '2', kind: 'main', label: '', language: '' })
	t.equal(videoTracks.selectedIndex, 1)
	t.equal(videoTracks[1].selected, true)
	t.equal(video.videoWidth, 32)
	t.equal(audioTracks.getTrackById('4'), audioTracks[1])
	t.equal(audioTracks.getTrackById('1'), null)
	t.equal(videoTracks.getTrackById(1), videoTracks[0])
	t.equal(audioTracks[2], undefined)

	const kept = audioTracks[0]
	video.src = ''
	await sleep(20)
	t.equal(audioTracks.length, 0)
	t.equal(videoTracks.length, 0)
	t.equal(audioTracks[0], undefined)
	t.equal(videoTracks.selectedIndex, -1)
	t.equal(events.length, 5)
	kept.enabled = true
	t.equal(kept.enabled, true)
})

T.test("an audio element plays a file with only video as silence", async (t) => {
	t.timeout(10e3)
	const audio = new E.Audio()
	audio.src = fixture('vp9.webm')
	await once(audio, 'canplaythrough')
	t.equal(audio.error, null)
	t.equal(audio.duration, 2)
	t.equal(audio.audioTracks.length, 0)
	t.equal(audio.videoTracks.length, 1)
	t.equal(audio.videoTracks[0].kind, 'main')
	t.equal(audio.videoTracks.selectedIndex, 0)
	t.equal(audio.captureStream().getVideoTracks().length, 0)

	audio.playbackRate = 4
	await audio.play()
	await once(audio, 'ended')
	t.equal(audio.currentTime, 2)

	audio.playbackRate = 1
	audio.currentTime = 0
	await once(audio, 'seeked')
	const samples = await firstSamples(audio)
	t.ok(samples.every((sample) => sample === 0))
	t.ok(audio.currentTime > 0)
	audio.src = ''
})

T.test("selecting a video track switches the picture", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('tagged-tracks.mkv')
	await once(video, 'canplay')
	const { videoTracks } = video
	t.equal(picture(video).width, 32)

	const events = recordEvents(video, [ 'resize' ])
	let changes = 0
	videoTracks.onchange = () => { changes += 1 }

	videoTracks[0].selected = true
	t.equal(videoTracks[1].selected, false)
	t.equal(videoTracks.selectedIndex, 0)
	t.equal(video.videoWidth, 64)
	await video.play()
	await sleep(200)
	t.equal(changes, 1)
	t.equal(events, [ 'resize' ])
	t.equal(picture(video).width, 64)
	t.ok(video.currentTime > 0.1, video.currentTime)

	videoTracks[0].selected = false
	t.equal(videoTracks.selectedIndex, -1)
	t.equal(video.videoWidth, 0)
	t.equal(picture(video), null)
	await sleep(200)
	t.equal(changes, 2)
	t.equal(events, [ 'resize', 'resize' ])
	t.equal(video.paused, false)
	const time = video.currentTime
	await sleep(100)
	t.ok(video.currentTime > time + 0.05, { time, now: video.currentTime })

	videoTracks[1].selected = true
	await sleep(200)
	t.equal(changes, 3)
	t.equal(picture(video).width, 32)
	await once(video, 'ended')
	video.src = ''
})

T.test("a seek finishes when the video track is unselected", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('tagged-tracks.mkv')
	await once(video, 'loadedmetadata')
	video.videoTracks[1].selected = false
	await once(video, 'canplay')
	video.currentTime = 0.5
	await once(video, 'seeked')
	t.equal(video.currentTime, 0.5)
	video.src = ''
})

T.test("the first enabled audio track is the one heard", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('tagged-tracks.mkv')
	await once(video, 'canplay')
	const { audioTracks } = video
	let changes = 0
	audioTracks.onchange = () => { changes += 1 }

	t.ok((await firstSamples(video))[5] < 0)

	audioTracks[1].enabled = false
	audioTracks[0].enabled = true
	video.currentTime = 0
	await once(video, 'seeked')
	t.equal(changes, 2)
	t.ok((await firstSamples(video))[5] > 0)

	audioTracks[1].enabled = true
	video.currentTime = 0
	await once(video, 'seeked')
	t.ok((await firstSamples(video))[5] > 0)

	audioTracks[0].enabled = false
	audioTracks[1].enabled = false
	video.currentTime = 0
	await once(video, 'seeked')
	t.equal((await firstSamples(video))[5], 0)
	video.src = ''
})

T.test("the tracks of a srcObject follow its stream", async (t) => {
	t.timeout(10e3)
	const first = writerTrack(0.2)
	const second = writerTrack(0.1)
	const camera = E.MediaStreamTrack._create({ kind: 'video', label: 'camera' })
	const stream = new E.MediaStream([ first.track, camera ])
	const video = new E.Video()
	const events = []
	video.audioTracks.onaddtrack = (event) => { events.push([ 'add', event.track.id ]) }
	video.audioTracks.onremovetrack = (event) => { events.push([ 'remove', event.track.id ]) }
	video.addEventListener('loadedmetadata', () => { events.push('loadedmetadata') })
	video.srcObject = stream
	await once(video, 'loadedmetadata')
	t.equal(events, [ [ 'add', first.track.id ], 'loadedmetadata' ])
	t.equal(describe(video.videoTracks[0]), { id: camera.id, kind: 'main', label: 'camera', language: '' })
	t.equal(video.videoTracks.selectedIndex, 0)

	const player = E.createAudioFeedPlayer(video.captureStream().getAudioTracks()[0], { sampleRate: 48000 })
	await video.play()
	stream.addTrack(second.track)
	await sleep(20)
	t.equal(events.at(-1), [ 'add', second.track.id ])
	t.equal(video.audioTracks.length, 2)
	t.equal(video.audioTracks[1].enabled, true)
	await sleep(300)
	let level = await listenLevel(player, 300)
	t.ok(Math.abs(level - 0.2) < 0.02, `level ${level}`)

	video.audioTracks[0].enabled = false
	await sleep(300)
	level = await listenLevel(player, 300)
	t.ok(Math.abs(level - 0.1) < 0.02, `level ${level}`)

	stream.removeTrack(first.track)
	await sleep(20)
	t.equal(events.at(-1), [ 'remove', first.track.id ])
	t.equal(video.audioTracks.length, 1)
	t.equal(video.audioTracks[0].id, second.track.id)

	player.close()
	video.srcObject = null
	first.stop()
	second.stop()
})

const pictureTrack = (width, height, label) => {
	let frame = null
	let shade = 100
	const next = () => { frame = { width, height, data: new Uint8Array(width * height * 4).fill(shade++) } }
	next()
	const track = E.MediaStreamTrack._create({ kind: 'video', label, picture: () => frame, settings: { width, height, frameRate: 50 } })
	return { track, frame: () => frame, next }
}

T.test("a srcObject video shows the picture of its selected track", async (t) => {
	t.timeout(10e3)
	const small = pictureTrack(4, 2, 'small')
	const big = pictureTrack(8, 6, 'big')
	const video = new E.Video()
	const events = recordEvents(video, [ 'resize', 'loadedmetadata' ])
	video.srcObject = new E.MediaStream([ small.track, big.track ])
	await once(video, 'loadedmetadata')
	t.equal(events, [ 'resize', 'loadedmetadata' ])
	t.equal([ video.videoWidth, video.videoHeight ], [ 4, 2 ])
	const captured = video.captureStream().getVideoTracks()[0]
	t.equal(captured.currentFrame, small.frame())

	video.videoTracks[1].selected = true
	t.equal([ video.videoWidth, video.videoHeight ], [ 8, 6 ])
	t.equal(captured.currentFrame, big.frame())
	await sleep(0)
	t.equal(events, [ 'resize', 'loadedmetadata', 'resize' ])
	t.equal(big.track.enabled, true)
	t.equal(small.track.enabled, true)

	big.next()
	t.notEqual(captured.currentFrame, big.frame())
	await video.play()
	t.equal(captured.currentFrame, big.frame())

	big.track.enabled = false
	t.equal(captured.currentFrame.data.slice(0, 4), new Uint8Array([ 0, 0, 0, 255 ]))
	big.track.enabled = true
	const shown = captured.currentFrame
	t.equal(shown, big.frame())
	video.pause()
	big.next()
	t.equal(captured.currentFrame, shown)

	video.srcObject = null
	t.equal(video.videoWidth, 0)
})

T.test("a srcObject video calls requestVideoFrameCallback for each new frame", async (t) => {
	t.timeout(10e3)
	const camera = pictureTrack(4, 2, 'camera')
	const video = new E.Video()
	video.srcObject = new E.MediaStream([ camera.track ])
	await video.play()
	const before = video.getVideoPlaybackQuality().totalVideoFrames
	const called = new Promise((resolve) => {
		video.requestVideoFrameCallback((_now, metadata) => { resolve(metadata) })
	})
	camera.next()
	const metadata = await called
	t.equal([ metadata.width, metadata.height ], [ 4, 2 ])
	t.equal(video.getVideoPlaybackQuality().totalVideoFrames, before + 1)
	video.srcObject = null
})

T.test("captured tracks are muted while the element isn't playing", async (t) => {
	t.timeout(10e3)
	const video = new E.Video()
	video.src = fixture('vp9.webm')
	const stream = video.captureStream()
	const [ audioTrack ] = stream.getAudioTracks()
	const [ videoTrack ] = stream.getVideoTracks()
	const copy = videoTrack.clone()
	t.ok(audioTrack.muted)
	t.ok(videoTrack.muted)
	t.ok(copy.muted)

	await once(video, 'canplaythrough')
	t.ok(videoTrack.muted)
	const unmuted = Promise.all([ once(audioTrack, 'unmute'), once(videoTrack, 'unmute'), once(copy, 'unmute') ])
	await video.play()
	await unmuted
	t.ok(!audioTrack.muted)
	t.ok(!videoTrack.muted)
	t.ok(!copy.muted)

	copy.stop()
	const muted = once(videoTrack, 'mute')
	video.pause()
	await muted
	t.ok(videoTrack.muted)
	t.ok(audioTrack.muted)
	t.ok(!copy.muted)

	const resumed = once(videoTrack, 'unmute')
	await video.play()
	await resumed
	const ended = once(videoTrack, 'mute')
	video.currentTime = video.duration
	await ended
	t.ok(video.ended)
	t.ok(videoTrack.muted)
})
