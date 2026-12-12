const Decoders = require('@kmamal/media-decoders')
const { MediaError, indexSizeError, notSupportedError, abortError, checkFinite } = require('./errors')
const { queueTask, defineEventHandlers } = require('./events')
const { TimeRanges, addRange } = require('./time-ranges')
const { defaultResolve, NetworkLoader } = require('./loader')
const { canPlayType } = require('./can-play-type')
const { Control, watchControl } = require('./feed-player')
const { MediaStream, MediaStreamTrack } = require('./stream')
const { StreamPump } = require('./stream-pump')

const HAVE_NOTHING = 0
const HAVE_METADATA = 1
const HAVE_CURRENT_DATA = 2
const HAVE_FUTURE_DATA = 3
const HAVE_ENOUGH_DATA = 4

const NETWORK_EMPTY = 0
const NETWORK_IDLE = 1
const NETWORK_LOADING = 2
const NETWORK_NO_SOURCE = 3

const TIMEUPDATE_INTERVAL = 0.25
const EPSILON = 1e-6
const STALL_TOLERANCE = 0.1
const VIDEO_FRAMES = 6
const FEED_MIN_DELAY = 0.005

const feeds = new FinalizationRegistry((feed) => { feed.destroy() })

const releaseSource = (source) => {
	const { reader, file, loader } = source
	source.reader = null
	source.file = null
	source.loader = null
	reader?.close()
	file?.close()
	loader?.close()
}

const sources = new FinalizationRegistry(releaseSource)

const pictureOf = (ref) => () => ref.deref()?._readFrame() ?? null

const EVENTS = [
	'abort',
	'canplay',
	'canplaythrough',
	'durationchange',
	'emptied',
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
]

const checkRate = (value, name) => {
	const rate = checkFinite(value, name)
	if (rate < 0) { throw notSupportedError(`${name} must be non-negative`) }
	return rate
}

const wallNow = () => performance.now() / 1e3

const normalizeOptions = (options = {}) => {
	if (options === null || typeof options !== 'object') { throw new TypeError("options must be an object") }
	const { resolve, fetch } = options
	if (resolve !== undefined && typeof resolve !== 'function') { throw new TypeError("resolve must be a function") }
	if (fetch !== undefined && typeof fetch !== 'function') { throw new TypeError("fetch must be a function") }
	return {
		resolve: resolve ?? defaultResolve,
		fetch: fetch ?? ((...args) => globalThis.fetch(...args)),
	}
}

class HTMLMediaElement extends EventTarget {
	constructor (options) {
		if (new.target === HTMLMediaElement) { throw new TypeError('Illegal constructor') }
		super()
		this._options = normalizeOptions(options)
		this._isVideo = false

		this._src = ''
		this._srcObject = null
		this._pump = null
		this._currentSrc = ''
		this._autoplay = false
		this._loop = false
		this._muted = false
		this._defaultMuted = false
		this._volume = 1
		this._playbackRate = 1
		this._defaultPlaybackRate = 1
		this._preservesPitch = true
		this._preload = 'auto'
		this._crossOrigin = null

		this._paused = true
		this._ended = false
		this._seeking = false
		this._readyState = HAVE_NOTHING
		this._networkState = NETWORK_EMPTY
		this._error = null
		this._loadId = 0
		this._pendingPlay = []
		this._played = []
		this._runStart = null
		this._lastTimeUpdate = 0

		this._source = null
		this._local = false
		this._duration = NaN
		this._videoTrack = null
		this._currentFrame = null
		this._presentedFrames = 0
		this._frameCallbacks = new Map()
		this._nextFrameCallbackId = 1
		this._waitingForFrames = false
		this._waited = null
		this._timer = null
		this._decoding = false

		this._segment = 0
		this._clockTime = 0
		this._clockWall = 0
		this._clockRunning = false
		this._stalled = false

		this._audioTrack = null
		this._feed = null
		this._control = null
		this._videoFeed = null
		this._videoAttached = false
		this._stream = null
		this._heard = { generation: -1, segment: -1, time: 0 }
		this._feedOut = false
		this._attachedFile = null
		this._generation = -1
	}

	get _file () { return this._source?.file ?? null }
	set _file (file) { this._hold('file', file) }

	get _reader () { return this._source?.reader ?? null }
	set _reader (reader) { this._hold('reader', reader) }

	get _loader () { return this._source?.loader ?? null }
	set _loader (loader) { this._hold('loader', loader) }

	_hold (key, value) {
		if (this._source === null) {
			if (value === null) { return }
			this._source = { reader: null, file: null, loader: null }
			sources.register(this, this._source, this)
		}
		this._source[key] = value
	}

	get src () { return this._src }
	set src (value) {
		this._src = String(value)
		this.load()
	}

	get currentSrc () { return this._currentSrc }

	get srcObject () { return this._srcObject }
	set srcObject (value) {
		if (value !== null && !(value instanceof MediaStream)) { throw new TypeError("srcObject must be a MediaStream or null") }
		this._srcObject = value
		this.load()
	}

	get autoplay () { return this._autoplay }
	set autoplay (value) {
		this._autoplay = Boolean(value)
		if (this._autoplay && this._readyState >= HAVE_FUTURE_DATA && this._paused) { this.play().catch(() => {}) }
	}

	get loop () { return this._loop }
	set loop (value) {
		this._loop = Boolean(value)
		if (this._file) { this._file.setLoop(this._loop) }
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

	get playbackRate () { return this._playbackRate }
	set playbackRate (value) {
		const v = checkRate(value, 'playbackRate')
		if (v === this._playbackRate) { return }
		this._reanchor()
		this._playbackRate = v
		this._applyTransport()
		this._fire('ratechange')
		this._schedule()
	}

	get defaultPlaybackRate () { return this._defaultPlaybackRate }
	set defaultPlaybackRate (value) {
		const v = checkRate(value, 'defaultPlaybackRate')
		if (v === this._defaultPlaybackRate) { return }
		this._defaultPlaybackRate = v
		this._fire('ratechange')
	}

	get preservesPitch () { return this._preservesPitch }
	set preservesPitch (value) { this._preservesPitch = Boolean(value) }

	get preload () { return this._preload }
	set preload (value) {
		const preload = String(value).toLowerCase()
		this._preload = [ 'none', 'metadata', 'auto' ].includes(preload) ? preload : 'auto'
		if (this._preload !== 'none' && this._file === null && this._loader === null && this._networkState === NETWORK_IDLE && this._src !== '' && this._srcObject === null) {
			this._startLoading(this._loadId)
		}
		else if (this._preload === 'auto') {
			this._ensureDecoding()
		}
	}

	get crossOrigin () { return this._crossOrigin }
	set crossOrigin (value) { this._crossOrigin = value === null ? null : String(value) }

	get controls () { return false }
	set controls (_) {}

	get paused () { return this._paused }
	get ended () { return this._ended }
	get seeking () { return this._seeking }
	get readyState () { return this._readyState }
	get networkState () { return this._networkState }
	get error () { return this._error }

	get duration () { return this._duration }

	get currentTime () {
		this._syncReaders(true)
		return this._position()
	}

	set currentTime (value) {
		const time = checkFinite(value, 'currentTime')
		if (this._readyState === HAVE_NOTHING || this._srcObject !== null) { return }
		this._seek(time)
	}

	fastSeek (time) { this.currentTime = time }

	get buffered () {
		if (this._file === null) { return new TimeRanges([]) }
		if (this._local || this._loader?.complete) { return new TimeRanges([ [ 0, this._duration ] ]) }
		const ranges = []
		for (const [ start, end ] of this._loader?.bufferedFraction() ?? []) {
			addRange(ranges, start * this._duration, end * this._duration)
		}
		return new TimeRanges(ranges)
	}

	get seekable () {
		if (this._file === null) { return new TimeRanges([]) }
		if (this._local || this._loader?.randomAccess || this._loader?.complete) { return new TimeRanges([ [ 0, this._duration ] ]) }
		return this.buffered
	}

	get played () {
		const ranges = this._played.map((range) => [ ...range ])
		this._addRun(ranges, this.currentTime)
		return new TimeRanges(ranges)
	}

	getStartDate () { return new Date(NaN) }

	canPlayType (type) {
		return canPlayType(type)
	}

	_fire (type) {
		queueTask(() => { this.dispatchEvent(new Event(type)) })
	}

	_addRun (ranges, now) {
		const start = this._runStart
		if (start === null) { return }
		if (now < start) {
			addRange(ranges, start, this._duration)
			addRange(ranges, 0, now)
		}
		else {
			addRange(ranges, start, now)
		}
	}

	_endRun () {
		if (this._runStart === null) { return }
		this._addRun(this._played, this.currentTime)
		this._runStart = null
	}

	_startRun () {
		if (!this._paused && this._hasMedia()) { this._runStart = this.currentTime }
	}

	captureStream () {
		if (this._feed === null) {
			this._feed = Decoders.createAudioFeed()
			feeds.register(this, this._feed)
			this._control = new Control()
			watchControl(new WeakRef(this), this._control)
			const tracks = [ new MediaStreamTrack({ kind: 'audio', feed: this._feed.buffer, control: this._control.buffer }) ]
			if (this._isVideo) {
				tracks.push(new MediaStreamTrack({
					kind: 'video',
					feed: this._ensureVideoFeed().buffer,
					picture: pictureOf(new WeakRef(this)),
				}))
			}
			this._stream = new MediaStream(tracks)
			this._applyTransport()
		}
		return this._stream
	}

	_syncReaders (fromGetter = false) {
		if (this._control !== null) { this._onReaders(this._control.readers() > 0, fromGetter) }
	}

	_onReaders (read, fromGetter = false) {
		if (read === this._feedOut) { return }
		this._reanchor()
		this._feedOut = read
		if (read) {
			this._attachFeed()
			this._updatePump()
		}
		else if (this._attachedFile !== null) {
			this._attachedFile = null
			this._feed.detach()
		}
		else { this._updatePump() }
		this._tick(fromGetter)
	}

	_ensureVideoFeed () {
		if (this._videoFeed === null) {
			this._videoFeed = Decoders.createVideoFeed()
			feeds.register(this, this._videoFeed)
		}
		return this._videoFeed
	}

	_openSampler () {
		this._reader = Decoders.createVideoFeedSampler(this._ensureVideoFeed(), {
			format: 'rgba',
			width: this._videoTrack.displayWidth,
			height: this._videoTrack.displayHeight,
			frames: VIDEO_FRAMES,
		})
	}

	_applyTransport () {
		if (this._feed === null) { return }
		const rate = this._rate()
		this._control.setTransport({
			volume: this._volume,
			muted: this._muted,
			paused: this._transportPaused(),
			rate: rate > 0 ? rate : 1,
		})
	}

	_transportPaused () { return this._paused || this._ended || this._rate() === 0 }

	_rate () { return this._srcObject === null ? this._playbackRate : 1 }

	_heardPosition () {
		const lag = this._transportPaused() ? 0 : this._control.lagFrames()
		const position = Decoders.getAudioPosition(this._feed, lag)
		if (position.generation === -1) { return position }
		const heard = this._heard
		if (Decoders.compareAudioPositions(position, heard) < 0) { return { ...heard, ended: position.ended } }
		this._heard = { generation: position.generation, segment: position.segment, time: position.time }
		return position
	}

	_attachFeed () {
		const file = this._file
		if (file === null || !this._feedOut || this._attachedFile === file) { return }
		this._attachedFile = file
		const track = this._audioTrack
		this._generation = track?.decodable ? track.attachFeed(this._feed) : file.attachSilentFeed(this._feed)
		if (this._videoAttached || this._clockTime > EPSILON) {
			this._segment = file.seek(this._clockTime)
		}
	}

	_updatePump () {
		const wanted = this._feedOut && this._srcObject !== null && this._networkState === NETWORK_IDLE
		if (wanted === (this._pump !== null)) { return }
		if (wanted) {
			this._pump = new StreamPump(this._feed, this._srcObject)
			return
		}
		this._pump.close()
		this._pump = null
	}

	_hasMedia () { return this._file !== null || this._srcObject !== null && this._readyState >= HAVE_METADATA }

	_usesFeed () { return this._feedOut && this._file !== null }

	_feedSegment (position) {
		if (position.generation !== this._generation) { return -1 }
		return position.segment
	}

	_feedPosition () {
		if (this._paused || this._seeking || this._ended) { return this._clockTime }
		const position = this._heardPosition()
		if (this._feedSegment(position) < this._segment) { return this._clockTime }
		return position.time
	}

	_advanceFeed () {
		if (this._paused || this._seeking || this._ended) { return this._clockTime }
		const position = this._heardPosition()
		const { time, ended } = position
		const segment = this._feedSegment(position)
		if (segment < this._segment) { return this._clockTime }
		if (segment > this._segment) {
			this._endRun()
			this._segment = segment
			this._lastTimeUpdate = time
			this._runStart = time
		}
		if (ended) {
			this._clockTime = this._duration
			this._finish()
			return this._duration
		}
		this._clockTime = time
		return time
	}

	_position () {
		if (this._usesFeed()) { return this._feedPosition() }
		if (!this._clockRunning) { return this._clockTime }
		return this._clockTime + (wallNow() - this._clockWall) * this._rate()
	}

	_shouldRun () {
		return !this._paused
			&& !this._ended
			&& !this._seeking
			&& !this._stalled
			&& this._readyState >= HAVE_FUTURE_DATA
	}

	_reanchor () {
		this._clockTime = this._position()
		this._clockWall = wallNow()
		this._clockRunning = this._shouldRun()
	}

	_advanceClock () {
		if (this._usesFeed()) { return this._advanceFeed() }
		let time = this._position()
		const duration = this._duration
		if (!(duration > 0) || time < duration) { return time }

		if (this._loop) {
			this._endRun()
			const wraps = Math.floor(time / duration)
			time -= wraps * duration
			this._segment += wraps
			this._clockTime = time
			this._clockWall = wallNow()
			this._lastTimeUpdate = time
			this._runStart = time
			return time
		}

		this._clockTime = duration
		this._clockWall = wallNow()
		this._clockRunning = false
		this._finish()
		return duration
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
		this._reanchor()
		this._applyTransport()
	}

	_fail (code, message) {
		this._error = new MediaError(code, message)
		this._networkState = NETWORK_NO_SOURCE
		this._closeSource()
		this._fire('error')
		const error = new DOMException(message, code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ? 'NotSupportedError' : 'AbortError')
		for (const { reject } of this._pendingPlay.splice(0)) { reject(error) }
	}

	_closeSource () {
		this._pump?.close()
		this._pump = null
		this._attachedFile = null
		this._audioTrack = null
		this._clearTimer()
		this._reader?.close()
		this._reader = null
		this._videoTrack = null
		this._videoAttached = false
		this._waitingForFrames = false
		this._waited = null
		this._decoding = false
		this._file?.close()
		this._file = null
		this._loader?.close()
		this._loader = null
		if (this._source !== null) {
			sources.unregister(this)
			this._source = null
		}
	}

	load () {
		const loadId = ++this._loadId
		const wasActive = this._file !== null || this._loader !== null || this._readyState !== HAVE_NOTHING

		if (this._pendingPlay.length > 0) {
			const error = abortError("The play() request was interrupted by a new load request")
			for (const { reject } of this._pendingPlay.splice(0)) { reject(error) }
		}

		if (this._networkState === NETWORK_LOADING || this._networkState === NETWORK_IDLE) {
			if (this._readyState === HAVE_NOTHING && this._networkState === NETWORK_LOADING) { this._fire('abort') }
		}

		this._closeSource()
		this._currentFrame = null
		this._paused = true
		this._ended = false
		this._seeking = false
		this._stalled = false
		this._played = []
		this._runStart = null
		this._duration = NaN
		this._local = false
		this._error = null
		this._readyState = HAVE_NOTHING
		this._playbackRate = this._defaultPlaybackRate
		this._segment = 0
		this._clockTime = 0
		this._clockWall = wallNow()
		this._clockRunning = false
		this._lastTimeUpdate = 0
		this._applyTransport()
		this._onUnload()

		if (wasActive) {
			this._fire('emptied')
			this._fire('timeupdate')
		}

		if (this._srcObject !== null) {
			this._currentSrc = ''
			this._networkState = NETWORK_LOADING
			this._fire('loadstart')
			queueTask(() => { this._onStream(loadId) })
			return
		}

		if (this._src === '') {
			this._currentSrc = ''
			this._networkState = NETWORK_EMPTY
			return
		}

		this._currentSrc = this._src
		this._networkState = NETWORK_LOADING
		this._fire('loadstart')

		if (this._preload === 'none' && !this._autoplay) {
			this._networkState = NETWORK_IDLE
			this._fire('suspend')
			return
		}

		this._startLoading(loadId)
	}

	_onUnload () {}

	_onStream (loadId) {
		if (loadId !== this._loadId) { return }
		this._duration = Infinity
		this._networkState = NETWORK_IDLE
		this._readyState = HAVE_METADATA
		this._fire('durationchange')
		this._onMetadata()
		this._fire('loadedmetadata')
		this._updatePump()
		this._onFirstData()
	}

	_startLoading (loadId) {
		this._networkState = NETWORK_LOADING
		const task = this._open(loadId)
		task.catch((error) => {
			if (loadId !== this._loadId) { return }
			this._fail(MediaError.MEDIA_ERR_NETWORK, error.message)
		})
	}

	async _open (loadId) {
		const src = this._src
		let path
		try {
			path = this._options.resolve(src)
		}
		catch (error) {
			this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, error.message)
			return
		}

		let source
		if (path !== null && path !== undefined) {
			this._local = true
			source = path
		}
		else {
			const ref = new WeakRef(this)
			const owner = () => {
				const element = ref.deref()
				return element?._loader === loader ? element : null
			}
			const loader = new NetworkLoader(src, this._options.fetch, {
				onProgress: () => {
					owner()?._fire('progress')
				},
				onSuspend: () => {
					owner()?._fire('suspend')
				},
				onComplete: () => {
					const element = owner()
					if (element === null) { return }
					element._networkState = NETWORK_IDLE
					element._fire('progress')
					element._fire('suspend')
				},
				onError: (error) => {
					owner()?._fail(MediaError.MEDIA_ERR_NETWORK, error.message)
				},
			})
			this._loader = loader
			source = await loader.start()
			if (loadId !== this._loadId) {
				loader.close()
				return
			}
		}

		let file
		try {
			file = await Decoders.open(source)
		}
		catch (error) {
			if (loadId !== this._loadId) { return }
			const code = this._local && (error.errno === -2 || error.errno === -13)
				? MediaError.MEDIA_ERR_NETWORK
				: MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
			this._fail(code, error.message)
			return
		}
		if (loadId !== this._loadId) {
			file.close()
			return
		}

		this._onOpen(file, loadId)
	}

	_selectTracks (file) {
		const videoTrack = this._isVideo
			? file.tracks.find((track) => track.type === 'video') ?? null
			: null
		const audioTrack = file.tracks.find((track) => track.type === 'audio') ?? null
		return { videoTrack, audioTrack }
	}

	_onOpen (file, loadId) {
		this._file = file
		file.setLoop(this._loop)
		const ref = new WeakRef(this)
		file.on('decodeError', ({ error }) => {
			const element = ref.deref()
			if (element === undefined || loadId !== element._loadId || file !== element._file || !error.fatal) { return }
			element._fail(MediaError.MEDIA_ERR_DECODE, error.message)
		})

		const { videoTrack, audioTrack } = this._selectTracks(file)
		const anyVideo = file.tracks.some((track) => track.type === 'video')
		if (!videoTrack && !audioTrack && !(anyVideo && this._isVideo)) {
			this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, "the file has no audio or video track")
			return
		}
		if (videoTrack && !videoTrack.decodable) {
			this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, `no decoder for the ${videoTrack.codec} video track`)
			return
		}
		if (!this._isVideo && audioTrack && !audioTrack.decodable) {
			this._fail(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, `no decoder for the ${audioTrack.codec} audio track`)
			return
		}
		this._videoTrack = videoTrack
		this._audioTrack = audioTrack
		this._attachFeed()

		this._duration = file.duration > 0 ? file.duration : Infinity
		this._readyState = HAVE_METADATA
		if (this._local && !this._loader) { this._networkState = NETWORK_IDLE }
		this._fire('durationchange')
		this._onMetadata()
		this._fire('loadedmetadata')

		if (this._preload === 'metadata' && !this._autoplay && this._pendingPlay.length === 0) {
			if (this._networkState === NETWORK_LOADING) { this._fire('suspend') }
			return
		}
		this._ensureDecoding()
	}

	_onMetadata () {}

	_ensureDecoding () {
		if (this._file === null || this._decoding) { return }
		this._decoding = true

		if (this._videoTrack) {
			this._openSampler()
			this._videoAttached = true
			this._videoTrack.attachFeed(this._ensureVideoFeed())
			this._tick()
			return
		}

		this._onFirstData()
	}

	_onFirstData () {
		if (this._readyState >= HAVE_CURRENT_DATA) { return }
		this._readyState = HAVE_CURRENT_DATA
		this._fire('loadeddata')
		this._readyState = HAVE_ENOUGH_DATA
		this._fire('canplay')
		this._fire('canplaythrough')
		this._afterLoad()
	}

	_afterLoad () {
		if (this._pendingPlay.length > 0 || this._autoplay) {
			this._begin()
			for (const { resolve } of this._pendingPlay.splice(0)) { resolve() }
		}
	}

	play () {
		if (this._error && this._error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
			return Promise.reject(notSupportedError(this._error.message))
		}
		if (this._src === '' && this._srcObject === null) {
			return Promise.reject(notSupportedError("the media element has no source"))
		}

		if (this._networkState === NETWORK_IDLE && this._file === null && this._loader === null && this._srcObject === null) {
			this._startLoading(this._loadId)
		}

		if (this._ended && this._duration > 0) { this._seek(0) }

		if (this._readyState >= HAVE_FUTURE_DATA) {
			this._begin()
			return Promise.resolve()
		}

		this._ensureDecoding()
		return new Promise((resolve, reject) => { this._pendingPlay.push({ resolve, reject }) })
	}

	_begin () {
		if (!this._paused) { return }
		this._paused = false
		this._ended = false
		this._startRun()
		this._fire('play')
		this._applyTransport()
		this._reanchor()
		if (this._readyState >= HAVE_FUTURE_DATA) { this._fire('playing') }
		this._onPlay()
		this._schedule()
	}

	_onPlay () {}

	pause () {
		if (this._readyState < HAVE_FUTURE_DATA && this._pendingPlay.length > 0) {
			const error = abortError("The play() request was interrupted by a call to pause()")
			for (const { reject } of this._pendingPlay.splice(0)) { reject(error) }
		}
		if (this._networkState === NETWORK_IDLE && this._file === null && this._loader === null && this._src !== '' && this._srcObject === null) {
			this._startLoading(this._loadId)
		}
		if (this._paused) { return }
		this._tick()
		this._paused = true
		this._applyTransport()
		if (this._usesFeed() && !this._seeking && !this._ended) {
			const position = this._heardPosition()
			if (this._feedSegment(position) >= this._segment) { this._clockTime = position.time }
		}
		this._endRun()
		this._reanchor()
		this._fire('timeupdate')
		this._fire('pause')
		this._onPause()
		this._tick()
	}

	_onPause () {}

	_seek (time) {
		let target = Math.max(0, time)
		if (this._duration > 0 && Number.isFinite(this._duration)) { target = Math.min(target, this._duration) }

		this._endRun()
		this._seeking = true
		this._ended = false
		this._stalled = false
		this._fire('seeking')

		this._segment = this._file ? this._file.seek(target) : this._segment + 1
		this._clockTime = target
		this._clockWall = wallNow()
		this._clockRunning = false
		this._lastTimeUpdate = target

		if (!this._reader) {
			queueTask(() => { this._finishSeek() })
			return
		}
		this._tick()
	}

	_finishSeek () {
		if (!this._seeking) { return }
		this._seeking = false
		this._clockWall = wallNow()
		this._reanchor()
		this._startRun()
		this._fire('timeupdate')
		this._fire('seeked')
		this._schedule()
	}

	_clearTimer () {
		if (this._timer !== null) {
			clearTimeout(this._timer)
			this._timer = null
		}
	}

	_waitForFrame (segment, time) {
		if (this._waitingForFrames || !this._reader) { return }
		if (this._waited?.segment === segment && this._waited.time === time) { return }
		this._waitingForFrames = true
		const reader = this._reader
		reader.wait({ segment, time }).then(() => {
			if (reader !== this._reader) { return }
			this._waitingForFrames = false
			this._waited = { segment, time }
			this._tick()
		}, (error) => {
			if (reader.closed) { return }
			throw error
		})
	}

	_tick (fromGetter = false) {
		if (!this._hasMedia()) { return }
		this._syncReaders(fromGetter)

		const time = this._advanceClock()

		if (this._reader) {
			const segment = this._segment
			const { frame, ended } = this._reader.at({ segment, time })
			if (frame !== this._currentFrame) { this._present(frame, fromGetter) }

			const hasCurrent = frame !== null && frame.segment === segment
			const end = hasCurrent ? frame.timestamp + frame.duration : 0
			const covers = hasCurrent && frame.timestamp <= time + EPSILON && time < end

			if (this._readyState < HAVE_CURRENT_DATA && (hasCurrent || ended)) { this._onFirstData() }

			if (this._seeking && (hasCurrent || ended)) { this._finishSeek() }

			if (!covers && !ended) { this._waitForFrame(segment, time) }

			if (!this._stalled && !this._usesFeed() && this._clockRunning && !covers && !ended && hasCurrent && time > end + STALL_TOLERANCE) {
				this._stalled = true
				this._clockTime = end
				this._clockWall = wallNow()
				this._clockRunning = false
				this._readyState = HAVE_CURRENT_DATA
				this._fire('waiting')
			}
			else if (this._stalled && (covers || ended)) { this._unstall() }
		}

		if (!this._paused && !this._seeking && Math.abs(time - this._lastTimeUpdate) >= TIMEUPDATE_INTERVAL) {
			this._lastTimeUpdate = time
			this._fire('timeupdate')
		}

		this._schedule()
	}

	_unstall () {
		this._stalled = false
		this._readyState = HAVE_ENOUGH_DATA
		this._reanchor()
		this._fire('canplay')
		if (!this._paused) { this._fire('playing') }
	}

	_schedule () {
		this._clearTimer()
		if (!this._hasMedia() || !this._clockRunning) { return }

		const time = this._position()
		let delay = Math.max(0, this._lastTimeUpdate + TIMEUPDATE_INTERVAL - time)
		if (this._duration > 0 && Number.isFinite(this._duration)) {
			delay = Math.min(delay, Math.max(0, this._duration - time))
		}
		const frame = this._currentFrame
		if (frame !== null && frame.segment === this._segment && !this._waitingForFrames) {
			delay = Math.min(delay, Math.max(0, frame.timestamp + frame.duration - time))
		}

		if (this._usesFeed()) { delay = Math.max(delay, FEED_MIN_DELAY) }

		const rate = this._rate() > 0 ? this._rate() : 1
		this._timer = setTimeout(() => {
			this._timer = null
			this._tick()
		}, Math.max(1, (delay / rate) * 1e3))
	}

	_present (frame, fromGetter) {
		this._currentFrame = frame
		this._presentedFrames += 1
		this._onPresent(frame, fromGetter)
	}

	_onPresent () {}
}

for (const [ name, value ] of Object.entries({ HAVE_NOTHING, HAVE_METADATA, HAVE_CURRENT_DATA, HAVE_FUTURE_DATA, HAVE_ENOUGH_DATA, NETWORK_EMPTY, NETWORK_IDLE, NETWORK_LOADING, NETWORK_NO_SOURCE })) {
	HTMLMediaElement[name] = value
	HTMLMediaElement.prototype[name] = value
}

defineEventHandlers(HTMLMediaElement.prototype, EVENTS)

module.exports = {
	HTMLMediaElement,
	HAVE_NOTHING,
	HAVE_METADATA,
	HAVE_CURRENT_DATA,
	HAVE_FUTURE_DATA,
	HAVE_ENOUGH_DATA,
	wallNow,
}
