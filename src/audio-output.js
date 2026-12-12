const Decoders = require('@kmamal/media-decoders')
const { ElementControl } = require('./control')
const { FeedClock } = require('./clock')
const { holdFeed, weakly } = require('./resources')
const { MediaStreamTrack } = require('./stream')

class AudioOutput {
	constructor ({ essential }) {
		this.essential = essential
		this.track = null
		this.feed = null
		this.reading = false
		this._control = null
		this._clock = new FeedClock()
		this._file = null
	}

	get sampling () { return false }
	get hasPicture () { return false }

	pick (file) { return file.tracks.find((track) => track.type === 'audio') ?? null }

	select (track) { this.track = track }

	start () { return false }

	sample () { return null }

	deadline () { return null }

	capture (owner, { onReaders }) {
		this.feed = holdFeed(owner, Decoders.createAudioFeed())
		this._control = new ElementControl()
		this._control.watchReaders(onReaders)
		const bind = weakly(this)
		return new MediaStreamTrack({
			kind: 'audio',
			feed: this.feed.buffer,
			control: this._control.buffer,
			settings: bind((output) => output.settings(), {}),
		})
	}

	hasReaders () { return this._control !== null && this._control.readers() > 0 }

	setTransport (transport) { this._control?.setTransport(transport) }

	settings () {
		const { track } = this
		return track ? { sampleRate: track.sampleRate, channelCount: track.channels } : {}
	}

	attach (file) {
		if (file === null || !this.reading || this._file === file) { return false }
		this._file = file
		this._clock.generation = this.track?.decodable ? this.track.attachFeed(this.feed) : file.attachSilentFeed(this.feed)
		return true
	}

	detach () {
		if (this._file === null) { return }
		this._file = null
		this.feed.detach()
	}

	stop () {
		this._file = null
		this.track = null
	}

	reset () {}

	read (lagging) {
		const lag = lagging ? this._control.lagFrames() : 0
		return this._clock.read(this.feed, lag)
	}
}

module.exports = { AudioOutput }
