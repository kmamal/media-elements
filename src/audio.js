const { HTMLMediaElement } = require('./element')

class HTMLAudioElement extends HTMLMediaElement {
	constructor (src, options) {
		super(options)
		if (src !== undefined) { this.src = src }
	}
}

module.exports = { HTMLAudioElement }
