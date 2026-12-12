const queueTask = (callback) => { setImmediate(callback) }

module.exports = { queueTask }
