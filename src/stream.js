const { randomUUID } = require('node:crypto')
const { defineEventHandlers } = require('./webidl')

class MediaStreamTrack extends EventTarget {
	constructor ({ kind = 'audio', label = '', source = null, settings = {}, constraints = {}, feed = null, control = null, picture = null, enabled = true, readyState = 'live', id = randomUUID() } = {}) {
		super()
		this._id = id
		this._kind = kind
		this._label = label
		this._source = source
		this._settings = settings
		this._constraints = constraints
		this._feed = feed
		this._control = control
		this._picture = picture
		this._enabled = Boolean(enabled)
		this._readyState = readyState === 'ended' ? 'ended' : 'live'
		source?.onTrackAdded?.(this)
	}

	get id () { return this._id }
	get kind () { return this._kind }
	get label () { return this._label }
	get muted () { return false }
	get readyState () { return this._readyState }
	get contentHint () { return '' }
	get feed () { return this._feed }
	get control () { return this._control }
	get currentFrame () {
		if (this._picture === null || this._readyState === 'ended') { return null }
		const frame = this._picture()
		if (frame === null || this._enabled) { return frame }
		if (this._black?.length !== frame.data.length) {
			this._black = new Uint8Array(frame.data.length)
			for (let i = 3; i < this._black.length; i += 4) { this._black[i] = 255 }
		}
		return { ...frame, planes: [ this._black ], data: this._black }
	}

	get enabled () { return this._enabled }
	set enabled (value) { this._enabled = Boolean(value) }

	stop () {
		if (this._readyState === 'ended') { return }
		this._readyState = 'ended'
		this._source?.onTrackStopped?.(this)
	}

	clone () {
		return new MediaStreamTrack({
			kind: this._kind,
			label: this._label,
			source: this._source,
			settings: this._settings,
			constraints: this._constraints,
			feed: this._feed,
			control: this._control,
			picture: this._picture,
			enabled: this._enabled,
			readyState: this._readyState,
		})
	}

	getSettings () {
		const settings = typeof this._settings === 'function' ? this._settings() : this._settings
		return { ...settings }
	}

	getCapabilities () { return {} }
	getConstraints () { return structuredClone(this._constraints) }
	applyConstraints () { return Promise.resolve() }
}

defineEventHandlers(MediaStreamTrack.prototype, [ 'ended', 'mute', 'unmute' ])

const endMediaStreamTrack = (track) => {
	if (!(track instanceof MediaStreamTrack)) { throw new TypeError("track must be a MediaStreamTrack") }
	if (track._readyState === 'ended') { return false }
	track._readyState = 'ended'
	track.dispatchEvent(new Event('ended'))
	return true
}

class MediaStream extends EventTarget {
	constructor (init) {
		super()
		this._id = randomUUID()
		this._tracks = []
		if (init instanceof MediaStream) {
			this._tracks = init.getTracks()
		}
		else if (init !== undefined) {
			if (typeof init?.[Symbol.iterator] !== 'function') { throw new TypeError("init must be a MediaStream or a sequence of MediaStreamTracks") }
			for (const track of init) { this.addTrack(track) }
		}
	}

	get id () { return this._id }
	get active () { return this._tracks.some((track) => track.readyState === 'live') }

	getTracks () { return this._tracks.slice() }
	getAudioTracks () { return this._tracks.filter((track) => track.kind === 'audio') }
	getVideoTracks () { return this._tracks.filter((track) => track.kind === 'video') }
	getTrackById (id) { return this._tracks.find((track) => track.id === id) ?? null }

	addTrack (track) {
		if (!(track instanceof MediaStreamTrack)) { throw new TypeError("track must be a MediaStreamTrack") }
		if (!this._tracks.includes(track)) { this._tracks.push(track) }
	}

	removeTrack (track) {
		const index = this._tracks.indexOf(track)
		if (index !== -1) { this._tracks.splice(index, 1) }
	}

	clone () {
		return new MediaStream(this._tracks.map((track) => track.clone()))
	}
}

defineEventHandlers(MediaStream.prototype, [ 'addtrack', 'removetrack', 'active', 'inactive' ])

module.exports = {
	MediaStream,
	MediaStreamTrack,
	endMediaStreamTrack,
}
