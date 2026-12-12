const { defineEventHandlers } = require('./webidl')
const { notSupportedError, invalidStateError } = require('./errors')

class RemotePlayback extends EventTarget {
	constructor (element) {
		super()
		this._element = element
	}

	get state () { return 'disconnected' }

	watchAvailability (callback) {
		if (typeof callback !== 'function') { return Promise.reject(new TypeError("callback must be a function")) }
		if (this._element.disableRemotePlayback) { return Promise.reject(invalidStateError("remote playback is disabled")) }
		return Promise.reject(notSupportedError("remote playback is not supported"))
	}

	cancelWatchAvailability () {
		if (this._element.disableRemotePlayback) { return Promise.reject(invalidStateError("remote playback is disabled")) }
		return Promise.resolve()
	}

	prompt () {
		if (this._element.disableRemotePlayback) { return Promise.reject(invalidStateError("remote playback is disabled")) }
		return Promise.reject(notSupportedError("remote playback is not supported"))
	}
}

defineEventHandlers(RemotePlayback.prototype, [ 'connecting', 'connect', 'disconnect' ])

module.exports = { RemotePlayback }
