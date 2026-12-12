const registry = new FinalizationRegistry((dispose) => { dispose() })

const hold = (owner, resource, dispose = () => { resource.close() }) => {
	registry.register(owner, dispose, resource)
	return resource
}

const release = (resource) => {
	registry.unregister(resource)
	resource.close()
}

const holdFeed = (owner, feed) => hold(owner, feed, () => { feed.destroy() })

const weakly = (target, alive = () => true) => {
	const ref = new WeakRef(target)
	return (fn, fallback) => (...args) => {
		if (!alive()) { return fallback }
		const current = ref.deref()
		return current === undefined ? fallback : fn(current, ...args)
	}
}

module.exports = {
	hold,
	release,
	holdFeed,
	weakly,
}
