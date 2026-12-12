const { HTMLMediaElement, HAVE_METADATA } = require('./element')
const { VideoPresenter } = require('./video-presenter')
const { defineEventHandlers } = require('./webidl')
const { notSupportedError } = require('./errors')

class HTMLVideoElement extends HTMLMediaElement {
	constructor (options) {
		super(options)
		this._audio.essential = false
		this._video = new VideoPresenter(this)
		this._outputs.push(this._video)
		this._width = 0
		this._height = 0
		this._poster = ''
		this._playsInline = false
		this._disablePictureInPicture = false
	}

	get width () { return this._width }
	set width (value) { this._width = Math.max(0, Math.trunc(Number(value)) || 0) }

	get height () { return this._height }
	set height (value) { this._height = Math.max(0, Math.trunc(Number(value)) || 0) }

	get poster () { return this._poster }
	set poster (value) { this._poster = String(value) }

	get playsInline () { return this._playsInline }
	set playsInline (value) { this._playsInline = Boolean(value) }

	get disablePictureInPicture () { return this._disablePictureInPicture }
	set disablePictureInPicture (value) { this._disablePictureInPicture = Boolean(value) }

	requestPictureInPicture () {
		return Promise.reject(notSupportedError("Picture-in-Picture is not supported"))
	}

	get videoWidth () { return this._readyState >= HAVE_METADATA ? this._video.width : 0 }
	get videoHeight () { return this._readyState >= HAVE_METADATA ? this._video.height : 0 }

	_readFrame () {
		this._refresh()
		return this._video.frame
	}

	requestVideoFrameCallback (callback) {
		if (typeof callback !== 'function') { throw new TypeError("callback must be a function") }
		return this._video.requestCallback(callback)
	}

	cancelVideoFrameCallback (id) {
		this._video.cancelCallback(id)
	}

	getVideoPlaybackQuality () {
		return {
			creationTime: performance.now(),
			totalVideoFrames: this._video.presentedFrames,
			droppedVideoFrames: 0,
			corruptedVideoFrames: 0,
		}
	}
}

defineEventHandlers(HTMLVideoElement.prototype, [ 'enterpictureinpicture', 'leavepictureinpicture' ])

module.exports = { HTMLVideoElement }
