const { defaultResolve } = require('./loader')
const { queueTask } = require('./events')
const { hold, release, weakly } = require('./resources')
const { LocalSource, NetworkSource, StreamSource } = require('./sources')

const NETWORK_EMPTY = 0
const NETWORK_IDLE = 1
const NETWORK_LOADING = 2
const NETWORK_NO_SOURCE = 3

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

const sourceHooks = (owner) => {
	const bind = weakly(owner)
	return {
		onDecodeError: bind((resource, error) => { resource._delegate.onDecodeError(error.message) }),
		onProgress: bind((resource) => { resource._delegate.onProgress() }),
		onSuspend: bind((resource) => {
			resource.networkState = NETWORK_IDLE
			resource._delegate.onSuspend()
		}),
		onResume: bind((resource) => { resource.networkState = NETWORK_LOADING }),
		onStalled: bind((resource) => { resource._delegate.onStalled() }),
		onComplete: bind((resource) => {
			resource.networkState = NETWORK_IDLE
			resource._delegate.onComplete()
		}),
		onError: bind((resource, error) => { resource._delegate.onError(error.message) }),
		onActive: bind((resource) => { resource._delegate.onStreamActive() }),
		onInactive: bind((resource) => { resource._delegate.onStreamInactive() }),
		onTracks: bind((resource) => { resource._delegate.onStreamTracks() }),
	}
}

class MediaResource {
	constructor (delegate, options) {
		this._delegate = delegate
		this._options = normalizeOptions(options)
		this.networkState = NETWORK_EMPTY
		this.currentSrc = ''
		this.source = null
	}

	get file () { return this.source?.file ?? null }
	get active () { return this.source?.active ?? false }
	get started () { return this.networkState === NETWORK_LOADING || this.networkState === NETWORK_IDLE }

	empty () {
		this.currentSrc = ''
		this.networkState = NETWORK_EMPTY
	}

	select (src) {
		this.currentSrc = src
		this.networkState = NETWORK_LOADING
	}

	idle () { this.networkState = NETWORK_IDLE }

	selectStream (stream) {
		this.select('')
		const source = hold(this, new StreamSource(stream, sourceHooks(this)))
		this.source = source
		queueTask(() => {
			if (!source.closed) { this._delegate.onStream(source) }
		})
	}

	resume () {
		if (this.networkState !== NETWORK_IDLE || this.source !== null || this.currentSrc === '') { return }
		this.fetch()
	}

	hold (held) { this.source?.hold(held) }

	fetch () {
		this.networkState = NETWORK_LOADING
		let input
		try {
			input = this._options.resolve(this.currentSrc)
		}
		catch (error) {
			this._delegate.onUnsupported(error.message)
			return
		}

		const hooks = sourceHooks(this)
		const source = input !== null && input !== undefined
			? new LocalSource(input, hooks)
			: new NetworkSource(this.currentSrc, this._options.fetch, hooks)
		this.source = hold(this, source)

		source.open().then(
			(file) => {
				if (file !== null && !source.closed) { this._delegate.onOpen(source) }
			},
			(error) => {
				if (!source.closed) { this._delegate.onError(error.message) }
			},
		)
	}

	fail () {
		this.networkState = NETWORK_NO_SOURCE
		this.close()
	}

	close () {
		if (this.source === null) { return }
		release(this.source)
		this.source = null
	}
}

module.exports = {
	MediaResource,
	NETWORK_EMPTY,
	NETWORK_IDLE,
	NETWORK_LOADING,
	NETWORK_NO_SOURCE,
}
