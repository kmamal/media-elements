const Decoders = require('@kmamal/media-decoders')
const { NetworkLoader } = require('./loader')
const { StreamPump } = require('./stream-pump')
const { addRange } = require('./time-ranges')

class Source {
	constructor (hooks = {}) {
		this.file = null
		this.closed = false
		this._hooks = hooks
	}

	get local () { return false }
	get active () { return this.file !== null }

	_hook (name, ...args) {
		if (!this.closed) { this._hooks[name]?.(...args) }
	}

	async open () {
		const file = await this._open()
		if (file === null) { return null }
		if (this.closed) {
			file.close()
			return null
		}
		this.file = file
		file.on('decodeError', ({ error }) => {
			if (error.fatal) { this._hook('onDecodeError', error) }
		})
		return file
	}

	buffered (duration) { return [ [ 0, duration ] ] }
	seekable (duration) { return [ [ 0, duration ] ] }
	canPlayThrough () { return true }
	output () {}
	hold () {}

	close () {
		if (this.closed) { return }
		this.closed = true
		const { file } = this
		this.file = null
		this._close()
		file?.close()
		this._closeLast()
	}

	_close () {}
	_closeLast () {}
}

class LocalSource extends Source {
	constructor (input, hooks) {
		super(hooks)
		this._input = input
	}

	get local () { return true }

	_open () { return Decoders.open(this._input) }
}

class NetworkSource extends Source {
	constructor (url, fetch, hooks) {
		super(hooks)
		this._loader = new NetworkLoader(url, fetch, {
			onProgress: () => { this._hook('onProgress') },
			onSuspend: () => { this._hook('onSuspend') },
			onResume: () => { this._hook('onResume') },
			onStalled: () => { this._hook('onStalled') },
			onComplete: () => { this._hook('onComplete') },
			onError: (error) => { this._hook('onError', error) },
		})
	}

	get active () { return true }

	async _open () {
		const input = await this._loader.start()
		if (this.closed) { return null }
		return await Decoders.open(input)
	}

	buffered (duration) {
		if (this._loader.complete) { return [ [ 0, duration ] ] }
		const ranges = []
		for (const [ start, end ] of this._loader.bufferedFraction()) {
			addRange(ranges, start * duration, end * duration)
		}
		return ranges
	}

	seekable (duration) {
		if (this._loader.randomAccess || this._loader.complete) { return [ [ 0, duration ] ] }
		return this.buffered(duration)
	}

	canPlayThrough (remaining) { return this._loader.canPlayThrough(remaining()) }

	hold (held) { this._loader.hold(held) }

	_closeLast () { this._loader.close() }
}

class StreamSource extends Source {
	constructor (stream, hooks) {
		super(hooks)
		this._stream = stream
		this._pump = null
		this._pick = () => null
		this._started = false
		this._active = stream.active
		this._unwatch = stream._watch(() => { this._changed() })
	}

	_changed () {
		this._hook('onTracks')
		this.sync()
		const { active } = this._stream
		if (active === this._active) { return }
		this._active = active
		this._hook(active ? 'onActive' : 'onInactive')
	}

	start () { this._started = true }

	pick (choose) { this._pick = choose }

	sync () { this._pump?.sync() }

	output (feed) {
		const wanted = feed !== null && this._started
		if (wanted === (this._pump !== null)) { return }
		if (wanted) {
			this._pump = new StreamPump(feed, () => this._pick())
			return
		}
		this._pump.close()
		this._pump = null
	}

	_close () {
		this._unwatch()
		this._pump?.close()
		this._pump = null
	}
}

module.exports = {
	LocalSource,
	NetworkSource,
	StreamSource,
}
