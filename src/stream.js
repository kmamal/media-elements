const { randomUUID } = require('node:crypto')
const { defineEventHandlers } = require('./webidl')

const CREATE = Symbol('create')

class MediaStreamTrack extends EventTarget {
	static _create (init) { return new MediaStreamTrack(CREATE, init) }

	constructor (token, { kind = 'audio', label = '', source = null, settings = {}, constraints = {}, feed = null, control = null, picture = null, muted = false, enabled = true, readyState = 'live', id = randomUUID() } = {}) {
		if (token !== CREATE) { throw new TypeError("Illegal constructor") }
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
		this._muted = Boolean(muted)
		this._enabled = Boolean(enabled)
		this._readyState = readyState === 'ended' ? 'ended' : 'live'
		this._observers = new Set()
		source?.onTrackAdded?.(this)
	}

	get id () { return this._id }
	get kind () { return this._kind }
	get label () { return this._label }
	get muted () { return this._muted }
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
		this._notify()
	}

	_notify () {
		for (const observer of this._observers) { observer() }
	}

	clone () {
		return MediaStreamTrack._create({
			kind: this._kind,
			label: this._label,
			source: this._source,
			settings: this._settings,
			constraints: this._constraints,
			feed: this._feed,
			control: this._control,
			picture: this._picture,
			muted: this._muted,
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

const _endMediaStreamTrack = (track) => {
	if (!(track instanceof MediaStreamTrack)) { throw new TypeError("track must be a MediaStreamTrack") }
	if (track._readyState === 'ended') { return false }
	track._readyState = 'ended'
	track._notify()
	track.dispatchEvent(new Event('ended'))
	return true
}

const _setMediaStreamTrackMuted = (track, muted) => {
	if (track._muted === muted || track._readyState === 'ended') { return }
	track._muted = muted
	track.dispatchEvent(new Event(muted ? 'mute' : 'unmute'))
}

class MediaStream extends EventTarget {
	constructor (init) {
		super()
		this._id = randomUUID()
		this._tracks = []
		this._watchers = new Set()
		this._onTrackChange = () => { this._notify() }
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
		if (this._tracks.includes(track)) { return }
		this._tracks.push(track)
		if (this._watchers.size === 0) { return }
		track._observers.add(this._onTrackChange)
		this._notify()
	}

	removeTrack (track) {
		const index = this._tracks.indexOf(track)
		if (index === -1) { return }
		this._tracks.splice(index, 1)
		if (this._watchers.size === 0) { return }
		track._observers.delete(this._onTrackChange)
		this._notify()
	}

	_watch (watcher) {
		if (this._watchers.size === 0) {
			for (const track of this._tracks) { track._observers.add(this._onTrackChange) }
		}
		this._watchers.add(watcher)
		return () => {
			if (!this._watchers.delete(watcher) || this._watchers.size > 0) { return }
			for (const track of this._tracks) { track._observers.delete(this._onTrackChange) }
		}
	}

	_notify () {
		for (const watcher of this._watchers) { watcher() }
	}

	clone () {
		return new MediaStream(this._tracks.map((track) => track.clone()))
	}
}

defineEventHandlers(MediaStream.prototype, [ 'addtrack', 'removetrack' ])

module.exports = {
	MediaStream,
	MediaStreamTrack,
	_endMediaStreamTrack,
	_setMediaStreamTrackMuted,
}
