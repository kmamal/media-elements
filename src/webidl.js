const defineEventHandler = (prototype, type) => {
	const key = Symbol(`on${type}`)
	Object.defineProperty(prototype, `on${type}`, {
		configurable: true,
		enumerable: true,
		get () { return this[key]?.handler ?? null },
		set (handler) {
			const current = this[key]
			if (current) {
				this.removeEventListener(type, current.listener)
				this[key] = null
			}
			if (typeof handler !== 'function') { return }
			const listener = (event) => { handler.call(this, event) }
			this[key] = { handler, listener }
			this.addEventListener(type, listener)
		},
	})
}

const defineEventHandlers = (prototype, types) => {
	for (const type of types) { defineEventHandler(prototype, type) }
}

const defineConstants = (target, constants) => {
	for (const [ name, value ] of Object.entries(constants)) {
		target[name] = value
		target.prototype[name] = value
	}
}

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

module.exports = {
	defineConstants,
	defineEventHandler,
	defineEventHandlers,
	checkFinite,
	toUnsignedLong,
}
