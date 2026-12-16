const { queueTask } = require('./events')
const { defineEventHandlers } = require('./webidl')

const INTERNAL = Symbol('internal')

const toLanguage = (code) => {
	if (code === null || code === 'und') { return '' }
	try {
		return Intl.getCanonicalLocales(code)[0]
	}
	catch {
		return ''
	}
}

const fileTrackInit = (track, number) => ({
	id: String(track.id || number),
	kind: 'main',
	label: track.title ?? '',
	language: toLanguage(track.language),
	source: track,
})

const streamTrackInit = (track) => ({
	id: track.id,
	kind: 'main',
	label: track.label,
	language: '',
	source: track,
})

class TrackEvent extends Event {
	constructor (type, init = {}) {
		super(type, init)
		this._track = init.track ?? null
	}

	get track () { return this._track }
}

class MediaTrack {
	constructor (key, { id, kind, label, language, source }) {
		if (key !== INTERNAL) { throw new TypeError('Illegal constructor') }
		this._id = id
		this._kind = kind
		this._label = label
		this._language = language
		this._source = source
		this._list = null
	}

	get id () { return this._id }
	get kind () { return this._kind }
	get label () { return this._label }
	get language () { return this._language }
}

class AudioTrack extends MediaTrack {
	constructor (key, init, enabled) {
		super(key, init)
		this._enabled = enabled
	}

	get enabled () { return this._enabled }
	set enabled (value) {
		const enabled = Boolean(value)
		if (enabled === this._enabled) { return }
		this._enabled = enabled
		this._list?._changed()
	}
}

class VideoTrack extends MediaTrack {
	constructor (key, init, selected) {
		super(key, init)
		this._selected = selected
	}

	get selected () { return this._selected }
	set selected (value) {
		const selected = Boolean(value)
		if (selected === this._selected) { return }
		this._selected = selected
		this._list?._select(this)
	}
}

class TrackList extends EventTarget {
	constructor (key, onChange) {
		if (key !== INTERNAL) { throw new TypeError('Illegal constructor') }
		super()
		this._tracks = []
		this._onChange = onChange
	}

	get length () { return this._tracks.length }

	getTrackById (id) {
		const wanted = String(id)
		return this._tracks.find((track) => track.id === wanted) ?? null
	}

	[Symbol.iterator] () { return this._tracks.values() }

	_reindex (previous) {
		for (let i = this._tracks.length; i < previous; i++) { delete this[i] }
		for (const [ i, track ] of this._tracks.entries()) {
			Object.defineProperty(this, i, { value: track, enumerable: true, configurable: true })
		}
	}

	_add (track) {
		track._list = this
		this._tracks.push(track)
		this._reindex(this._tracks.length)
		queueTask(() => { this.dispatchEvent(new TrackEvent('addtrack', { track })) })
	}

	_remove (track) {
		const index = this._tracks.indexOf(track)
		if (index === -1) { return }
		track._list = null
		this._tracks.splice(index, 1)
		this._reindex(this._tracks.length + 1)
		queueTask(() => { this.dispatchEvent(new TrackEvent('removetrack', { track })) })
	}

	_clear () {
		const previous = this._tracks.length
		for (const track of this._tracks) { track._list = null }
		this._tracks = []
		this._reindex(previous)
	}

	_changed () {
		queueTask(() => { this.dispatchEvent(new Event('change')) })
		this._onChange()
	}
}

class AudioTrackList extends TrackList {
	_playing () {
		return this._tracks.find((track) => track._enabled)?._source ?? null
	}
}

class VideoTrackList extends TrackList {
	get selectedIndex () { return this._tracks.findIndex((track) => track._selected) }

	_select (selected) {
		if (selected._selected) {
			for (const track of this._tracks) {
				if (track !== selected) { track._selected = false }
			}
		}
		this._changed()
	}

	_playing () {
		return this._tracks.find((track) => track._selected)?._source ?? null
	}
}

defineEventHandlers(TrackList.prototype, [ 'change', 'addtrack', 'removetrack' ])

const createAudioTrack = (init, enabled) => new AudioTrack(INTERNAL, init, enabled)
const createVideoTrack = (init, selected) => new VideoTrack(INTERNAL, init, selected)
const createAudioTrackList = (onChange) => new AudioTrackList(INTERNAL, onChange)
const createVideoTrackList = (onChange) => new VideoTrackList(INTERNAL, onChange)

module.exports = {
	TrackEvent,
	AudioTrack,
	VideoTrack,
	AudioTrackList,
	VideoTrackList,
	fileTrackInit,
	streamTrackInit,
	createAudioTrack,
	createVideoTrack,
	createAudioTrackList,
	createVideoTrackList,
}
