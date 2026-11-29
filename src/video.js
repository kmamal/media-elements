const { HTMLMediaElement, HAVE_METADATA, wallNow } = require('./element')
const { queueTask } = require('./events')

class HTMLVideoElement extends HTMLMediaElement {
	constructor (options) {
		super(options)
		this._isVideo = true
		this._width = 0
		this._height = 0
		this._poster = ''
		this._playsInline = false
		this._videoWidth = 0
		this._videoHeight = 0
	}

	get width () { return this._width }
	set width (value) { this._width = Math.max(0, Math.trunc(Number(value)) || 0) }

	get height () { return this._height }
	set height (value) { this._height = Math.max(0, Math.trunc(Number(value)) || 0) }

	get poster () { return this._poster }
	set poster (value) { this._poster = String(value) }

	get playsInline () { return this._playsInline }
	set playsInline (value) { this._playsInline = Boolean(value) }

	get videoWidth () { return this._readyState >= HAVE_METADATA ? this._videoWidth : 0 }
	get videoHeight () { return this._readyState >= HAVE_METADATA ? this._videoHeight : 0 }

	get currentFrame () {
		this._tick(true)
		return this._currentFrame
	}

	requestVideoFrameCallback (callback) {
		if (typeof callback !== 'function') { throw new TypeError("callback must be a function") }
		const id = this._nextFrameCallbackId++
		this._frameCallbacks.set(id, callback)
		return id
	}

	cancelVideoFrameCallback (id) {
		this._frameCallbacks.delete(id)
	}

	getVideoPlaybackQuality () {
		return {
			creationTime: performance.now(),
			totalVideoFrames: this._presentedFrames,
			droppedVideoFrames: 0,
			corruptedVideoFrames: 0,
		}
	}

	_onUnload () {
		this._videoWidth = 0
		this._videoHeight = 0
	}

	_onMetadata () {
		const track = this._videoTrack
		if (!track) { return }
		this._videoWidth = track.displayWidth
		this._videoHeight = track.displayHeight
		this._fire('resize')
	}

	_onPresent (frame, fromGetter) {
		if (this._frameCallbacks.size === 0) { return }
		const callbacks = [ ...this._frameCallbacks.values() ]
		this._frameCallbacks.clear()
		const now = wallNow() * 1e3
		const metadata = {
			presentationTime: now,
			expectedDisplayTime: now,
			width: frame.width,
			height: frame.height,
			mediaTime: frame.timestamp,
			presentedFrames: this._presentedFrames,
			processingDuration: 0,
		}
		const run = () => {
			for (const callback of callbacks) {
				try {
					callback(now, metadata)
				}
				catch (error) {
					queueTask(() => { throw error })
				}
			}
		}
		if (fromGetter) { queueTask(run) }
		else { run() }
	}
}

module.exports = { HTMLVideoElement }
