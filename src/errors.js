const { defineConstants } = require('./webidl')

const make = (name) => (message) => new DOMException(message, name)

class MediaError {
	constructor (code, message) {
		this.code = code
		this.message = message
	}
}

const MEDIA_ERROR_CODES = {
	MEDIA_ERR_ABORTED: 1,
	MEDIA_ERR_NETWORK: 2,
	MEDIA_ERR_DECODE: 3,
	MEDIA_ERR_SRC_NOT_SUPPORTED: 4,
}

defineConstants(MediaError, MEDIA_ERROR_CODES)

module.exports = {
	MediaError,
	indexSizeError: make('IndexSizeError'),
	notSupportedError: make('NotSupportedError'),
	abortError: make('AbortError'),
	invalidStateError: make('InvalidStateError'),
}
