import T from '@kmamal/testing'
import E from '../src/index.js'

T.test("media stream tracks", (t) => {
	const feed = new SharedArrayBuffer(8)
	const control = new SharedArrayBuffer(8)
	const track = E.MediaStreamTrack._create({ kind: 'audio', label: 'a', feed, control })
	t.equal(track.feed, feed)
	t.equal(track.control, control)
	t.equal(track.readyState, 'live')

	const copy = track.clone()
	t.ok(copy.id !== track.id)
	t.equal(copy.feed, feed)
	t.equal(copy.control, control)

	const stream = new E.MediaStream([ track, copy ])
	t.equal(stream.getAudioTracks().length, 2)
	t.equal(stream.getVideoTracks().length, 0)
	t.equal(stream.getTrackById(copy.id), copy)
	t.ok(stream.active)
	track.stop()
	copy.stop()
	t.equal(track.readyState, 'ended')
	t.ok(!stream.active)
	t.throws(() => stream.addTrack({}))

	t.throws(() => new E.MediaStreamTrack(), TypeError)

	const bare = E.MediaStreamTrack._create()
	t.equal(bare.feed, null)
	t.equal(bare.control, null)
	t.throws(() => E.createAudioFeedPlayer(bare))
})

T.test("media streams have no active or inactive events, as in the spec", (t) => {
	const stream = new E.MediaStream()
	t.ok(!('onactive' in stream))
	t.ok(!('oninactive' in stream))
	t.ok('onaddtrack' in stream)
	t.ok('onremovetrack' in stream)
})

T.test("media stream tracks keep their constraints", (t) => {
	const constraints = { channelCount: { ideal: 2 }, advanced: [ { deviceId: 'a' } ] }
	const track = E.MediaStreamTrack._create({ constraints })
	const got = track.getConstraints()
	t.equal(got, constraints)
	got.channelCount.ideal = 3
	t.equal(track.getConstraints(), constraints)
	t.equal(track.clone().getConstraints(), constraints)
	t.equal(E.MediaStreamTrack._create().getConstraints(), {})
})

T.test("clones keep the state of the track", (t) => {
	const track = E.MediaStreamTrack._create()
	track.enabled = false
	t.equal(track.clone().enabled, false)
	track.stop()
	t.equal(track.clone().readyState, 'ended')
})

T.test("media streams take any iterable of tracks", (t) => {
	const tracks = [ E.MediaStreamTrack._create(), E.MediaStreamTrack._create({ kind: 'video' }) ]
	t.equal(new E.MediaStream(new Set(tracks)).getTracks(), tracks)
	t.equal(new E.MediaStream(tracks.values()).getTracks(), tracks)
	t.equal(new E.MediaStream().getTracks(), [])
	t.throws(() => new E.MediaStream(tracks[0]))
	t.throws(() => new E.MediaStream([ {} ]))
})
