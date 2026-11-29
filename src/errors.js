const make = (name) => (message) => new DOMException(message, name)

const checkFinite = (value, what) => {
	const number = Number(value)
	if (!Number.isFinite(number)) { throw new TypeError(`${what} must be a finite number`) }
	return number
}

const toUnsignedLong = (value) => {
	const number = Number(value)
	if (!Number.isFinite(number)) { return 0 }
	const truncated = Math.trunc(number)
	return ((truncated % 2 ** 32) + 2 ** 32) % 2 ** 32
}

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

for (const [ name, value ] of Object.entries(MEDIA_ERROR_CODES)) {
	MediaError[name] = value
	MediaError.prototype[name] = value
}

module.exports = {
	MediaError,
	indexSizeError: make('IndexSizeError'),
	notSupportedError: make('NotSupportedError'),
	abortError: make('AbortError'),
	checkFinite,
	toUnsignedLong,
}
