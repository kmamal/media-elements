const { MediaError, indexSizeError, notSupportedError, abortError } = require('./errors')
const { queueTask } = require('./events')
const { defineEventHandlers, defineConstants, checkFinite } = require('./webidl')
const { TimeRanges, PlayedRanges } = require('./time-ranges')
const { canPlayType } = require('./can-play-type')
const { PlaybackClock } = require('./playback-clock')
const { MediaResource, NETWORK_EMPTY, NETWORK_IDLE, NETWORK_LOADING, NETWORK_NO_SOURCE } = require('./media-resource')
const { weakly } = require('./resources')
const { AudioOutput } = require('./audio-output')
const { MediaStream, _setMediaStreamTrackMuted } = require('./stream')
const { RemotePlayback } = require('./remote-playback')
const {
	fileTrackInit,
	streamTrackInit,
	createAudioTrack,
	createVideoTrack,
	createAudioTrackList,
	createVideoTrackList,
} = require('./tracks')

const HAVE_NOTHING = 0
const HAVE_METADATA = 1
const HAVE_CURRENT_DATA = 2
const HAVE_FUTURE_DATA = 3
const HAVE_ENOUGH_DATA = 4

const STALL_TOLERANCE = 0.1
const EPSILON = 1e-6

const captureHooks = (owner) => {
	const bind = weakly(owner)
	return {
		onReaders: bind((element) => { element._syncReaders() }, false),
		picture: bind((element) => element._readFrame(), null),
		source: {
			onTrackAdded: bind((element, track) => { element._captured.add(track) }),
			onTrackStopped: bind((element, track) => { element._captured.delete(track) }),
		},
	}
}

const settle = (pending, error) => {
	for (const { resolve, reject } of pending) {
		if (error) { reject(error) }
		else { resolve() }
	}
}

const EVENTS = [
	'abort',
	'canplay',
	'canplaythrough',
	'durationchange',
	'emptied',
	'encrypted',
	'ended',
	'error',
	'loadeddata',
	'loadedmetadata',
	'loadstart',
	'pause',
	'play',
	'playing',
	'progress',
	'ratechange',
	'resize',
	'seeked',
	'seeking',
	'stalled',
	'suspend',
	'timeupdate',
	'volumechange',
	'waiting',
	'waitingforkey',
]

const preferredTrack = (tracks) => tracks.find((track) => track.default) ?? tracks[0] ?? null

const checkRate = (value, name) => {
	const rate = checkFinite(value, name)
	if (rate < 0) { throw notSupportedError(`${name} must be non-negative`) }
	return rate
}

class HTMLMediaElement extends EventTarget {
	constructor (options) {
		if (new.target === HTMLMediaElement) { throw new TypeError('Illegal constructor') }
		super()
		this._resource = new MediaResource({
			onStream: (source) => { this._onStream(source) },
			onStreamActive: () => { if (this._ended && this._autoplay) { this._internalPlay() } },
			onStreamInactive: () => { this._finish() },
			onStreamTracks: () => { this._onStreamTracks() },
			onOpen: (source) => { this._onOpen(source) },
			onUnsupported: (message) => { this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, message) },
			onError: (message) => { this._failLoading(message) },
			onDecodeError: (message) => { this._fail(MediaError.MEDIA_ERR_DECODE, message) },
			onProgress: () => {
				this._fire('progress')
				this._checkThrough()
			},
			onSuspend: () => {
				this._fire('suspend')
				this._checkThrough()
			},
			onStalled: () => { this._fire('stalled') },
			onComplete: () => {
				this._fire('progress')
				this._fire('suspend')
				this._checkThrough()
			},
		}, options)

		this._src = ''
		this._srcObject = null
		this._autoplay = false
		this._loop = false
		this._muted = false
		this._captured = new Set()
		this._mutingQueued = false
		this._defaultMuted = false
		this._volume = 1
		this._playbackRate = 1
		this._defaultPlaybackRate = 1
		this._preservesPitch = true
		this._preload = 'metadata'
		this._crossOrigin = null
		this._disableRemotePlayback = false
		this._remote = new RemotePlayback(this)

		this._paused = true
		this._ended = false
		this._seeking = false
		this._stalled = false
		this._readyState = HAVE_NOTHING
		this._error = null
		this._pendingPlay = []
		this._canAutoplay = true
		this._playRequested = false
		this._played = new PlayedRanges()
		this._defaultStart = 0
		this._duration = NaN

		this._audio = new AudioOutput({ essential: true })
		this._outputs = [ this._audio ]
		this._playback = new PlaybackClock(this._audio, () => { this._tick() })
		this._stream = null
		this._audioTracks = createAudioTrackList(() => { this._onAudioTracksChange() })
		this._videoTracks = createVideoTrackList(() => { this._onVideoTracksChange() })
	}

	get _file () { return this._resource.file }

	get src () { return this._src }
	set src (value) {
		this._src = String(value)
		this.load()
	}

	get currentSrc () { return this._resource.currentSrc }

	get srcObject () { return this._srcObject }
	set srcObject (value) {
		if (value !== null && !(value instanceof MediaStream)) { throw new TypeError("srcObject must be a MediaStream or null") }
		this._srcObject = value
		this.load()
	}

	get autoplay () { return this._autoplay }
	set autoplay (value) {
		this._autoplay = Boolean(value)
		this._applyHold()
	}

	get loop () { return this._loop }
	set loop (value) {
		this._loop = Boolean(value)
		this._file?.setLoop(this._loop)
	}

	get muted () { return this._muted }
	set muted (value) {
		const muted = Boolean(value)
		if (muted === this._muted) { return }
		this._muted = muted
		this._applyTransport()
		this._fire('volumechange')
	}

	get defaultMuted () { return this._defaultMuted }
	set defaultMuted (value) { this._defaultMuted = Boolean(value) }

	get volume () { return this._volume }
	set volume (value) {
		const v = checkFinite(value, 'volume')
		if (v < 0 || v > 1) { throw indexSizeError("volume must be between 0 and 1") }
		if (v === this._volume) { return }
		this._volume = v
		this._applyTransport()
		this._fire('volumechange')
	}

	get playbackRate () { return this._srcObject === null ? this._playbackRate : 1 }
	set playbackRate (value) {
		const v = checkRate(value, 'playbackRate')
		if (this._srcObject !== null || v === this._playbackRate) { return }
		this._retime(() => { this._playbackRate = v })
		this._fire('ratechange')
	}

	get defaultPlaybackRate () { return this._srcObject === null ? this._defaultPlaybackRate : 1 }
	set defaultPlaybackRate (value) {
		const v = checkRate(value, 'defaultPlaybackRate')
		if (this._srcObject !== null || v === this._defaultPlaybackRate) { return }
		this._defaultPlaybackRate = v
		this._fire('ratechange')
	}

	get preservesPitch () { return this._preservesPitch }
	set preservesPitch (value) {
		this._preservesPitch = Boolean(value)
		this._applyTransport()
	}

	get preload () { return this._preload }
	set preload (value) {
		const preload = String(value).toLowerCase()
		this._preload = preload === '' ? 'auto' : [ 'none', 'auto' ].includes(preload) ? preload : 'metadata'
		if (this._preload !== 'none') { this._resource.resume() }
		this._applyHold()
	}

	get crossOrigin () { return this._crossOrigin }
	set crossOrigin (value) {
		this._crossOrigin = value === null ? null
			: String(value).toLowerCase() === 'use-credentials' ? 'use-credentials'
			: 'anonymous'
	}

	get controls () { return false }
	set controls (_) {}

	get remote () { return this._remote }

	get disableRemotePlayback () { return this._disableRemotePlayback }
	set disableRemotePlayback (value) { this._disableRemotePlayback = Boolean(value) }

	get paused () { return this._paused }
	get ended () { return this._ended }
	get seeking () { return this._seeking }
	get readyState () { return this._readyState }
	get networkState () { return this._resource.networkState }
	get error () { return this._error }

	get duration () { return this._duration }

	get audioTracks () { return this._audioTracks }
	get videoTracks () { return this._videoTracks }

	get currentTime () {
		if (this._defaultStart !== 0) { return this._defaultStart }
		this._refresh()
		return this._position()
	}

	set currentTime (value) {
		const time = checkFinite(value, 'currentTime')
		if (this._srcObject !== null) { return }
		if (this._readyState === HAVE_NOTHING) {
			this._defaultStart = time
			return
		}
		this._seek(time)
	}

	fastSeek (time) { this.currentTime = time }

	get buffered () {
		if (this._file === null) { return new TimeRanges([]) }
		return new TimeRanges(this._resource.source.buffered(this._duration))
	}

	get seekable () {
		if (this._file === null) { return new TimeRanges([]) }
		return new TimeRanges(this._resource.source.seekable(this._duration))
	}

	get played () {
		return this._played.snapshot(this.currentTime, this._duration)
	}

	getStartDate () { return new Date(NaN) }

	canPlayType (type) {
		return canPlayType(type)
	}

	_fire (type) {
		queueTask(() => { this.dispatchEvent(new Event(type)) })
	}

	_endRun (end) {
		if (!this._played.running) { return }
		this._played.end(end ?? this._position(), this._duration)
	}

	_startRun () {
		if (this._potentiallyPlaying() && this._hasMedia()) { this._played.start(this._position()) }
	}

	captureStream () {
		if (this._stream === null) {
			const hooks = { ...captureHooks(this), muted: !this._potentiallyPlaying() }
			const tracks = []
			for (const output of this._outputs) { tracks.push(output.capture(this, hooks)) }
			this._stream = new MediaStream(tracks)
			this._applyTransport()
		}
		return this._stream
	}

	_syncReaders () {
		const reading = this._audio.hasReaders()
		if (reading === this._audio.reading) { return }
		this._retime(() => {
			this._audio.reading = reading
			if (reading) { this._attachFeed() }
			else { this._audio.detach() }
			this._updatePump()
		})
		this._tick()
	}

	_refresh () { this._tick() }

	_retime (mutate) {
		this._reanchor()
		mutate()
		this._applyTransport()
		this._schedule()
	}

	_commit () {
		this._reanchor()
		this._applyTransport()
		this._schedule()
	}

	_applyTransport () {
		const rate = this._rate()
		this._audio.setTransport({
			volume: this._volume,
			muted: this._muted,
			paused: this._transportPaused(),
			rate: rate > 0 ? rate : 1,
			preservesPitch: this._preservesPitch,
		})
		this._syncCapturedMuted()
	}

	_syncCapturedMuted () {
		if (this._mutingQueued || this._captured.size === 0) { return }
		this._mutingQueued = true
		queueTask(() => {
			this._mutingQueued = false
			const muted = !this._potentiallyPlaying()
			for (const track of [ ...this._captured ]) { _setMediaStreamTrackMuted(track, muted) }
		})
	}

	_transportPaused () { return !this._potentiallyPlaying() || this._rate() === 0 }

	_potentiallyPlaying () { return !this._paused && !this._ended && this._readyState >= HAVE_FUTURE_DATA }

	_shouldRun () { return this._potentiallyPlaying() && !this._seeking && !this._stalled }

	_rate () { return this.playbackRate }

	_hasMedia () { return this._file !== null || this._srcObject !== null && this._readyState >= HAVE_METADATA }

	_sampling () { return this._outputs.some((output) => output.sampling) }

	_timing () {
		return {
			feed: this._audio.reading && this._file !== null,
			rate: this._rate(),
			duration: this._duration,
			loop: this._loop,
			active: this._potentiallyPlaying() && !this._seeking,
			lagging: !this._transportPaused(),
		}
	}

	_attachFeed () {
		const file = this._file
		if (!this._audio.attach(file)) { return }
		if (this._sampling() || this._playback.time > EPSILON) {
			this._playback.segment = file.seek(this._playback.time)
		}
	}

	_updatePump () {
		this._resource.source?.output(this._audio.reading ? this._audio.feed : null)
	}

	_position () {
		return this._playback.position(this._timing())
	}

	_reanchor () {
		this._playback.reanchor(this._timing(), this._shouldRun())
	}

	_advanceClock (timing) {
		const { time, wrapped, ended } = this._playback.advance(timing)
		if (wrapped) {
			this._endRun(this._duration)
			this._played.start(time)
			this._fireLoop()
		}
		if (ended) { this._finish() }
		return time
	}

	_fireLoop () {
		this._fire('seeking')
		this._fire('timeupdate')
		this._fire('seeked')
	}

	_finish () {
		if (this._ended) { return }
		this._ended = true
		this._endRun()
		this._fire('timeupdate')
		if (!this._paused) {
			this._paused = true
			this._fire('pause')
		}
		this._fire('ended')
		this._commit()
	}

	_rejectPlayPromises (error) {
		settle(this._pendingPlay.splice(0), error)
	}

	_fail (code, message) {
		this._error = new MediaError(code, message)
		this._closeSource()
		this._resource.fail()
		this._fire('error')
		this._rejectPlayPromises(new DOMException(message, code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ? 'NotSupportedError' : 'AbortError'))
	}

	_closeSource () {
		for (const output of this._outputs) { output.stop() }
		this._resource.close()
		this._playback.stop()
	}

	load () {
		const wasActive = this._resource.active || this._readyState !== HAVE_NOTHING

		this._rejectPlayPromises(abortError("The play() request was interrupted by a new load request"))

		if (this._resource.started) { this._fire('abort') }

		this._closeSource()
		this._canAutoplay = true
		this._playRequested = false
		this._paused = true
		this._ended = false
		this._seeking = false
		this._stalled = false
		this._played.reset()
		this._duration = NaN
		this._error = null
		this._readyState = HAVE_NOTHING
		this._playbackRate = this._defaultPlaybackRate
		this._playback.reset()
		this._applyTransport()
		for (const output of this._outputs) { output.reset() }
		this._audioTracks._clear()
		this._videoTracks._clear()

		if (wasActive) {
			this._fire('emptied')
			this._fire('timeupdate')
		}

		if (this._srcObject !== null) {
			this._fire('loadstart')
			this._resource.selectStream(this._srcObject)
			return
		}

		if (this._src === '') {
			this._resource.empty()
			return
		}

		this._resource.select(this._src)
		this._fire('loadstart')

		if (this._preload === 'none' && !this._autoplay) {
			this._resource.idle()
			this._fire('suspend')
			return
		}

		this._resource.fetch()
	}

	_onStream (source) {
		this._duration = Infinity
		this._defaultStart = 0
		this._resource.idle()
		this._syncStreamTracks()
		source.pick(() => this._audioTracks._playing())
		this._setReadyState(HAVE_METADATA)
		source.start()
		this._updatePump()
		this._onFirstData()
	}

	_failLoading (message) {
		const code = this._readyState === HAVE_NOTHING
			? MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
			: MediaError.MEDIA_ERR_NETWORK
		this._fail(code, message)
	}

	_onOpen (source) {
		const { file } = source
		file.setLoop(this._loop)

		const audio = file.tracks.filter((track) => track.type === 'audio')
		const video = file.tracks.filter((track) => track.type === 'video')
		const chosen = { audio: preferredTrack(audio), video: preferredTrack(video) }
		const tracks = this._outputs.map((output) => chosen[output.kind])
		if (chosen.audio === null && chosen.video === null) {
			this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, "the file has no audio or video track")
			return
		}
		for (const [ index, output ] of this._outputs.entries()) {
			const track = tracks[index]
			if (track !== null && output.essential && !track.decodable) {
				this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, `no decoder for the ${track.codec} ${track.type} track`)
				return
			}
		}
		const listed = file.tracks.filter((track) => track.type === 'audio' || track.type === 'video')
		for (const [ index, track ] of listed.entries()) {
			if (track.type === 'audio') {
				this._audioTracks._add(createAudioTrack(fileTrackInit(track, index + 1), track === chosen.audio))
			}
			else {
				this._videoTracks._add(createVideoTrack(fileTrackInit(track, index + 1), track === chosen.video))
			}
		}
		for (const [ index, output ] of this._outputs.entries()) { output.select(tracks[index]) }
		this._attachFeed()

		this._duration = file.duration > 0 ? file.duration : Infinity
		if (source.local) {
			this._resource.idle()
			this._fire('progress')
			this._fire('suspend')
		}
		this._setReadyState(HAVE_METADATA)
		const start = this._defaultStart
		this._defaultStart = 0
		if (start > 0) { this._seek(start) }

		let sampling = false
		for (const output of this._outputs) {
			if (output.start()) { sampling = true }
		}
		if (sampling) {
			this._tick()
			return
		}
		this._onFirstData()
	}

	_syncStreamTracks () {
		const stream = this._srcObject
		const lists = { audio: this._audioTracks, video: this._videoTracks }
		const current = new Set(stream.getTracks())
		const known = new Set()
		for (const list of Object.values(lists)) {
			for (const track of [ ...list ]) {
				if (current.has(track._source)) { known.add(track._source) }
				else { list._remove(track) }
			}
		}
		for (const source of current) {
			if (known.has(source)) { continue }
			const init = streamTrackInit(source)
			if (source.kind === 'audio') { lists.audio._add(createAudioTrack(init, true)) }
			else if (source.kind === 'video') {
				lists.video._add(createVideoTrack(init, lists.video.selectedIndex === -1))
			}
		}
	}

	_onStreamTracks () {
		if (this._readyState < HAVE_METADATA) { return }
		this._syncStreamTracks()
	}

	_onAudioTracksChange () {
		if (this._srcObject !== null) {
			this._resource.source?.sync()
			return
		}
		const track = this._audioTracks._playing()
		if (this._file === null || track === this._audio.track) { return }
		this._retime(() => {
			this._audio.detach()
			this._audio.select(track)
			this._attachFeed()
		})
		this._tick()
	}

	_onVideoTracksChange () {}

	_stopSampling () {
		if (this._stalled) { this._unstall() }
		if (this._seeking) {
			queueTask(() => { this._finishSeek() })
		}
		if (this._readyState < HAVE_CURRENT_DATA) { this._onFirstData() }
	}

	_setReadyState (state) {
		const previous = this._readyState
		this._readyState = state
		if (previous < HAVE_METADATA && state >= HAVE_METADATA) {
			this._fire('durationchange')
			if (this._outputs.some((output) => output.hasPicture)) { this._fire('resize') }
			this._fire('loadedmetadata')
		}
		if (previous < HAVE_CURRENT_DATA && state >= HAVE_CURRENT_DATA) {
			this._fire('loadeddata')
		}
		if (previous >= HAVE_FUTURE_DATA && state < HAVE_FUTURE_DATA) {
			this._fire('timeupdate')
			this._fire('waiting')
		}
		if (previous < HAVE_FUTURE_DATA && state >= HAVE_FUTURE_DATA) {
			this._fire('canplay')
			if (!this._paused) { this._notifyPlaying() }
		}
		if (previous < HAVE_ENOUGH_DATA && state === HAVE_ENOUGH_DATA) {
			this._fire('canplaythrough')
			if (this._paused && this._autoplay && this._canAutoplay) { this._internalPlay() }
		}
		this._syncCapturedMuted()
	}

	_onFirstData () {
		if (this._readyState >= HAVE_CURRENT_DATA) { return }
		this._setReadyState(HAVE_CURRENT_DATA)
		this._applyHold()
		this._becomeReady()
	}

	_applyHold () {
		const limited = this._preload !== 'auto' && !this._autoplay && !this._playRequested
		this._resource.hold(limited && !this._seeking && this._readyState >= HAVE_CURRENT_DATA)
	}

	_becomeReady () {
		this._setReadyState(HAVE_FUTURE_DATA)
		this._run()
		this._checkThrough()
	}

	_checkThrough () {
		if (this._readyState !== HAVE_FUTURE_DATA) { return }
		const enough = this._resource.source.canPlayThrough(() => {
			const rate = this._rate()
			return rate > 0 ? (this._duration - this._position()) / rate : Infinity
		})
		if (!enough) { return }
		this._setReadyState(HAVE_ENOUGH_DATA)
	}

	_run () {
		if (!this._paused && !this._played.running) { this._startRun() }
		this._commit()
	}

	_internalPlay () {
		this._paused = false
		this._ended = false
		this._fire('play')
		if (this._readyState < HAVE_FUTURE_DATA) { this._fire('waiting') }
		else { this._notifyPlaying() }
		this._run()
	}

	_notifyPlaying () {
		const pending = this._pendingPlay.splice(0)
		queueTask(() => {
			this.dispatchEvent(new Event('playing'))
			settle(pending)
		})
	}

	play () {
		if (this._error && this._error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
			return Promise.reject(notSupportedError(this._error.message))
		}
		if (this._src === '' && this._srcObject === null) {
			return Promise.reject(notSupportedError("the media element has no source"))
		}

		this._resource.resume()
		this._playRequested = true
		this._applyHold()

		if (this._ended && this._duration > 0 && this._srcObject === null) { this._seek(0) }

		const promise = new Promise((resolve, reject) => { this._pendingPlay.push({ resolve, reject }) })
		this._canAutoplay = false

		if (this._paused) { this._internalPlay() }
		else if (this._readyState >= HAVE_FUTURE_DATA) {
			const pending = this._pendingPlay.splice(0)
			queueTask(() => { settle(pending) })
		}

		return promise
	}

	pause () {
		this._resource.resume()
		this._canAutoplay = false
		if (this._paused) { return }
		this._tick()
		const ready = this._readyState >= HAVE_FUTURE_DATA
		this._paused = true
		this._applyTransport()
		if (ready && !this._seeking && !this._ended) { this._playback.settle(this._timing()) }
		this._endRun()
		this._reanchor()
		const pending = this._pendingPlay.splice(0)
		queueTask(() => {
			this.dispatchEvent(new Event('timeupdate'))
			this.dispatchEvent(new Event('pause'))
			if (pending.length === 0) { return }
			settle(pending, abortError("The play() request was interrupted by a call to pause()"))
		})
		this._tick()
	}

	_seek (time) {
		let target = Math.max(0, time)
		if (this._duration > 0 && Number.isFinite(this._duration)) { target = Math.min(target, this._duration) }

		this._endRun()
		this._seeking = true
		this._ended = false
		this._stalled = false
		this._applyHold()
		this._fire('seeking')

		this._playback.seek(target, this._file ? this._file.seek(target) : this._playback.segment + 1)

		if (!this._sampling()) {
			queueTask(() => { this._finishSeek() })
			return
		}
		this._tick()
	}

	_finishSeek () {
		if (!this._seeking) { return }
		this._seeking = false
		this._applyHold()
		this._commit()
		this._startRun()
		this._fire('timeupdate')
		this._fire('seeked')
	}

	_tick () {
		this._syncReaders()
		if (!this._hasMedia()) { return }
		const timing = this._timing()

		const time = this._advanceClock(timing)

		const sample = this._sample(time)
		if (sample !== null) {
			const { hasCurrent, covers, ended, end } = sample

			if (this._readyState < HAVE_CURRENT_DATA && (hasCurrent || ended)) { this._onFirstData() }

			if (this._seeking && (hasCurrent || ended)) { this._finishSeek() }

			if (!this._stalled && this._playback.canStall(timing) && this._playback.running && !covers && !ended && hasCurrent && time > end + STALL_TOLERANCE) {
				this._stall(end)
			}
			else if (this._stalled && (covers || ended)) { this._unstall() }
		}

		if (!this._paused && !this._seeking && this._playback.dueTimeUpdate(time)) {
			this._fire('timeupdate')
		}

		this._schedule()
	}

	_sample (time) {
		const { segment } = this._playback
		let result = null
		for (const output of this._outputs) {
			if (!output.sampling) { continue }
			const sample = output.sample(segment, time)
			result = result === null ? sample : {
				hasCurrent: result.hasCurrent && sample.hasCurrent,
				covers: result.covers && sample.covers,
				ended: result.ended && sample.ended,
				end: Math.min(result.end, sample.end),
			}
		}
		return result
	}

	_stall (end) {
		this._stalled = true
		this._playback.anchor(end, false)
		this._setReadyState(HAVE_CURRENT_DATA)
		this._applyTransport()
	}

	_unstall () {
		this._stalled = false
		this._becomeReady()
	}

	_schedule () {
		if (!this._hasMedia()) {
			this._playback.stop()
			return
		}
		const { segment } = this._playback
		let deadline = null
		for (const output of this._outputs) {
			const end = output.deadline(segment)
			if (end !== null && (deadline === null || end < deadline)) { deadline = end }
		}
		this._playback.schedule(this._timing(), deadline)
	}
}

defineConstants(HTMLMediaElement, { HAVE_NOTHING, HAVE_METADATA, HAVE_CURRENT_DATA, HAVE_FUTURE_DATA, HAVE_ENOUGH_DATA, NETWORK_EMPTY, NETWORK_IDLE, NETWORK_LOADING, NETWORK_NO_SOURCE })

defineEventHandlers(HTMLMediaElement.prototype, EVENTS)

module.exports = {
	HTMLMediaElement,
	HAVE_METADATA,
}
