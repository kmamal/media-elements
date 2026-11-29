const Path = require('node:path')
const { fileURLToPath } = require('node:url')
const Decoders = require('@kmamal/media-decoders')

const REMOTE = /^(?:https?|data|blob):/iu
const PROGRESS_INTERVAL = 350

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
		this.source = null
		this.size = undefined
		this.randomAccess = false
		this.complete = false
	}

	async start () {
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
		try {
			if (!response.body) {
				const bytes = new Uint8Array(await response.arrayBuffer())
				if (generation !== this._generation || source.closed) { return }
				source.push(position, bytes)
				position += bytes.byteLength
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
					this._progress()
					if (!wantMore) {
						this._callbacks.onSuspend?.()
						await source.drain()
						if (generation !== this._generation || source.closed) {
							reader.cancel().catch(() => {})
							return
						}
					}
				}
			}
		}
		catch (error) {
			if (generation !== this._generation || this._closed || source.closed) { return }
			source.fail(error.message)
			this._callbacks.onError?.(error)
			return
		}

		if (this.size === undefined || position >= this.size) {
			source.end()
			if (offset === 0 || this.randomAccess) {
				this.complete = offset === 0
				this._callbacks.onComplete?.()
			}
		}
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
		let response
		try {
			response = await this._request(offset)
		}
		catch (error) {
			if (generation !== this._generation || this._closed || this.source.closed) { return }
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

	bufferedFraction () {
		if (!this.source || !this.size) { return [] }
		return this.source.bufferedRanges.map(([ start, end ]) => [ start / this.size, end / this.size ])
	}

	close () {
		if (this._closed) { return }
		this._closed = true
		this._generation++
		this._controller?.abort()
		this.source?.close()
	}
}

module.exports = {
	defaultResolve,
	NetworkLoader,
}
