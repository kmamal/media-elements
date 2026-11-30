const Decoders = require('@kmamal/media-decoders')

const WANT = 0
const HELD = 1
const VIDEO_CONTROL_SIZE = 2 * 4

class VideoControl {
	constructor (buffer = new SharedArrayBuffer(VIDEO_CONTROL_SIZE)) {
		if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength !== VIDEO_CONTROL_SIZE) {
			throw new TypeError("control must be a SharedArrayBuffer from captureStream()")
		}
		this.buffer = buffer
		this._ints = new Int32Array(buffer)
	}

	wanted () { return Atomics.load(this._ints, WANT) > 0 }

	want (delta) {
		Atomics.add(this._ints, WANT, delta)
		Atomics.notify(this._ints, WANT)
	}

	wantChanged () {
		const result = Atomics.waitAsync(this._ints, WANT, Atomics.load(this._ints, WANT))
		return result.async ? result.value : Promise.resolve()
	}

	hold () {
		Atomics.store(this._ints, HELD, 1)
		if (!this.wanted()) { return true }
		this.unhold()
		return false
	}

	unhold () {
		Atomics.store(this._ints, HELD, 0)
		Atomics.notify(this._ints, HELD)
	}

	held () { return Atomics.load(this._ints, HELD) !== 0 }

	unheld () {
		const result = Atomics.waitAsync(this._ints, HELD, 1)
		return result.async ? result.value : Promise.resolve()
	}
}

const watchVideoControl = (ref, control) => {
	control.wantChanged().then(() => {
		const element = ref.deref()
		if (element === undefined) { return }
		element._onVideoWant()
		watchVideoControl(ref, control)
	})
}

const abortable = (promise, signal) => {
	if (!signal) { return promise }
	if (signal.aborted) { return Promise.reject(signal.reason) }
	return new Promise((resolve, reject) => {
		const onAbort = () => { reject(signal.reason) }
		signal.addEventListener('abort', onAbort, { once: true })
		promise.then((value) => {
			signal.removeEventListener('abort', onAbort)
			resolve(value)
		}, (error) => {
			signal.removeEventListener('abort', onAbort)
			reject(error)
		})
	})
}

const readerClosedError = () => {
	const error = new Error("the reader is closed")
	error.code = 'ERR_READER_CLOSED'
	return error
}

const FORMATS = [ 'rgba', 'yuv420p', 'gray' ]

const checkOptions = (options) => {
	if (options === null || typeof options !== 'object') { throw new TypeError("options must be an object") }
	const { format, width, height } = options
	if (!FORMATS.includes(format)) { throw new TypeError(`invalid format: ${format}`) }
	for (const [ name, value ] of [ [ 'width', width ], [ 'height', height ] ]) {
		if (!Number.isInteger(value) || value <= 0) { throw new TypeError(`${name} must be a positive integer`) }
	}
}

class VideoFeedSampler {
	constructor (video, options) {
		if (video === null || typeof video !== 'object') { throw new TypeError("video must be a MediaStreamTrack or an object") }
		if (video.feed === null) { throw new TypeError("the track has no feed") }
		checkOptions(options)
		this._control = video.control === undefined || video.control === null ? null : new VideoControl(video.control)
		this._feed = video.feed
		this._options = options
		this._sampler = null
		this._closed = false
		this._unheld = null
		if (this._control === null) {
			this._open()
			return
		}
		this._control.want(1)
		try {
			this._tryOpen()
		}
		catch (error) {
			this._control.want(-1)
			throw error
		}
	}

	_open () {
		this._sampler = Decoders.createVideoFeedSampler(this._feed, this._options)
	}

	_tryOpen () {
		if (this._sampler === null && !this._control.held()) { this._open() }
		return this._sampler !== null
	}

	get format () { return this._options.format }
	get width () { return this._options.width }
	get height () { return this._options.height }
	get closed () { return this._closed }
	get ended () { return this._sampler?.ended ?? false }
	get error () { return this._sampler?.error ?? null }

	at (position) {
		if (this._closed) { throw readerClosedError() }
		if (!this._tryOpen()) { return { frame: null, ended: false } }
		return this._sampler.at(position)
	}

	async wait (position, options) {
		const signal = options?.signal
		for (;;) {
			if (this._closed) { throw readerClosedError() }
			if (this._tryOpen()) { break }
			this._unheld ??= this._control.unheld().finally(() => { this._unheld = null })
			await abortable(this._unheld, signal)
		}
		return this._sampler.wait(position, options)
	}

	release (frame) {
		this._sampler?.release(frame)
	}

	close () {
		if (this._closed) { throw readerClosedError() }
		this._closed = true
		this._sampler?.close()
		this._control?.want(-1)
	}
}

const createVideoFeedSampler = (video, options) => new VideoFeedSampler(video, options)

module.exports = {
	VideoControl,
	watchVideoControl,
	createVideoFeedSampler,
}
