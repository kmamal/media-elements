const Path = require('node:path')
const { fileURLToPath } = require('node:url')
const Timers = require('node:timers')
const Decoders = require('@kmamal/media-decoders')

const REMOTE = /^(?:https?|data|blob):/iu
const PROGRESS_INTERVAL = 350
const STALL_TIMEOUT = 3e3

const defaultResolve = (src) => {
	const location = String(src)
	if (location.startsWith('file:')) { return fileURLToPath(location) }
	if (REMOTE.test(location)) { return null }
	let path = location
	try { path = decodeURIComponent(location) }
	catch {}
	return Path.resolve(path)
}

const parseContentRange = (header) => {
	const match = header?.match(/^bytes\s+(?<start>\d+)-(?<end>\d+)\/(?<size>\d+|\*)$/u)
	if (!match) { return null }
	const { start, size } = match.groups
	return {
		start: Number(start),
		size: size === '*' ? undefined : Number(size),
	}
}

const contentLength = (response) => {
	if (response.headers.get('content-encoding')) { return undefined }
	const length = Number(response.headers.get('content-length'))
	return Number.isFinite(length) && length > 0 ? length : undefined
}

class NetworkLoader {
	constructor (url, fetch, callbacks) {
		this._url = url
		this._fetch = fetch
		this._callbacks = callbacks
		this._controller = null
		this._generation = 0
		this._closed = false
		this._lastProgress = 0
		this._stallTimer = null
		this._suspended = false
		this._held = false
		this._release = null
		this._position = 0
		this._pumpStart = null
		this._pumpBytes = 0
		this.source = null
		this.size = undefined
		this.randomAccess = false
		this.complete = false
	}

	async start () {
		this._watch()
		const response = await this._request(0)
		if (response.status === 206) {
			const range = parseContentRange(response.headers.get('content-range'))
			this.randomAccess = true
			this.size = range?.size
		}
		else {
			this.size = contentLength(response)
		}

		this.source = Decoders.createByteSource({
			size: this.size,
			window: this.randomAccess ? {} : undefined,
		})
		this.source.on('request', ({ offset }) => { this._onRequest(offset) })
		this._pump(response, 0, this._generation)
		return this.source
	}

	async _request (offset) {
		this._controller?.abort()
		const controller = new AbortController()
		this._controller = controller
		const response = await this._fetch(this._url, {
			headers: { Range: `bytes=${offset}-` },
			signal: controller.signal,
		})
		if (!response.ok) {
			throw new Error(`failed to load ${this._url} (${response.status})`)
		}
		return response
	}

	async _pump (response, offset, generation) {
		const source = this.source
		let position = offset
		this._position = offset
		this._pumpStart = null
		this._pumpBytes = 0
		this._suspended = false
		try {
			if (!response.body) {
				const bytes = new Uint8Array(await response.arrayBuffer())
				if (generation !== this._generation || source.closed) { return }
				source.push(position, bytes)
				position += bytes.byteLength
				this._position = position
			}
			else {
				const reader = response.body.getReader()
				for (;;) {
					const { done, value } = await reader.read()
					if (generation !== this._generation || source.closed) {
						reader.cancel().catch(() => {})
						return
					}
					if (done) { break }
					const wantMore = source.push(position, value)
					position += value.byteLength
					this._position = position
					if (this._pumpStart === null) { this._pumpStart = performance.now() }
					else { this._pumpBytes += value.byteLength }
					this._progress()
					this._watch()
					if (this._held) {
						this._unwatch()
						this._callbacks.onSuspend?.()
						await new Promise((resolve) => { this._release = resolve })
						if (generation !== this._generation || source.closed) {
							reader.cancel().catch(() => {})
							return
						}
						this._watch()
					}
					if (!wantMore) {
						this._unwatch()
						this._suspended = true
						this._callbacks.onSuspend?.()
						await source.drain()
						if (generation !== this._generation || source.closed) {
							reader.cancel().catch(() => {})
							return
						}
						this._suspended = false
						this._callbacks.onResume?.()
						this._pumpStart = null
						this._pumpBytes = 0
						this._watch()
					}
				}
			}
		}
		catch (error) {
			if (generation !== this._generation || this._closed || source.closed) { return }
			this._unwatch()
			source.fail(error.message)
			this._callbacks.onError?.(error)
			return
		}

		this._unwatch()
		if (this.size === undefined || position >= this.size) {
			source.end()
			if (offset === 0 || this.randomAccess) {
				this.complete = offset === 0
				this._callbacks.onComplete?.()
			}
		}
	}

	_watch () {
		if (this._stallTimer) { Timers.clearTimeout(this._stallTimer) }
		this._stallTimer = Timers.setTimeout(() => {
			this._stallTimer = null
			if (!this._closed) { this._callbacks.onStalled?.() }
		}, STALL_TIMEOUT)
		this._stallTimer.unref()
	}

	_unwatch () {
		if (!this._stallTimer) { return }
		Timers.clearTimeout(this._stallTimer)
		this._stallTimer = null
	}

	_progress () {
		const now = Date.now()
		if (now - this._lastProgress < PROGRESS_INTERVAL) { return }
		this._lastProgress = now
		this._callbacks.onProgress?.()
	}

	async _onRequest (offset) {
		if (!this.randomAccess || this._closed) { return }
		const generation = ++this._generation
		this.complete = false
		this._callbacks.onResume?.()
		this._watch()
		let response
		try {
			response = await this._request(offset)
		}
		catch (error) {
			if (generation !== this._generation || this._closed || this.source.closed) { return }
			this._unwatch()
			this.source.fail(error.message)
			this._callbacks.onError?.(error)
			return
		}
		if (generation !== this._generation || this._closed || this.source.closed) { return }

		let start = offset
		if (response.status !== 206) { start = 0 }
		this.source.restart(start)
		this._pump(response, start, generation)
	}

	hold (held) {
		this._held = held
		if (held) { return }
		const release = this._release
		if (!release) { return }
		this._release = null
		this._callbacks.onResume?.()
		release()
	}

	canPlayThrough (seconds) {
		if (this.complete || this._suspended || this.size === undefined) { return true }
		const remaining = this.size - this._position
		if (remaining <= 0) { return true }
		if (this._pumpBytes === 0) { return false }
		const elapsed = (performance.now() - this._pumpStart) / 1e3
		return remaining / (this._pumpBytes / elapsed) <= seconds
	}

	bufferedFraction () {
		if (!this.source || !this.size) { return [] }
		return this.source.bufferedRanges.map(([ start, end ]) => [ start / this.size, end / this.size ])
	}

	close () {
		if (this._closed) { return }
		this._closed = true
		this._unwatch()
		this._generation++
		this._controller?.abort()
		this.source?.close()
		this.hold(false)
	}
}

module.exports = {
	defaultResolve,
	NetworkLoader,
}
