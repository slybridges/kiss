const { describe, it } = require("node:test")
const assert = require("assert/strict")
const { forEachWithConcurrency } = require("../../../src/helpers")

// Runs forEachWithConcurrency with calls that stay pending until the test
// resolves them, and records how many calls run at the same time.
const startControlled = (items, concurrency) => {
  const pending = []
  const started = []
  let running = 0
  let maxRunning = 0
  const done = forEachWithConcurrency(items, concurrency, (item, index) => {
    started.push([item, index])
    running++
    maxRunning = Math.max(maxRunning, running)
    return new Promise((resolve) => {
      pending.push(() => {
        running--
        resolve()
      })
    })
  })
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const resolveAll = async () => {
    while (pending.length > 0) {
      pending.shift()()
      await flush()
    }
    await done
  }
  return { started, pending, flush, resolveAll, maxRunning: () => maxRunning }
}

describe("forEachWithConcurrency", () => {
  it("runs at most `concurrency` calls at the same time, in order, each item once", async () => {
    const run = startControlled(["a", "b", "c", "d", "e"], 2)
    await run.flush()
    assert.equal(run.pending.length, 2)
    await run.resolveAll()
    assert.equal(run.maxRunning(), 2)
    assert.deepEqual(run.started, [
      ["a", 0],
      ["b", 1],
      ["c", 2],
      ["d", 3],
      ["e", 4],
    ])
  })

  it("resolves for an empty list", async () => {
    let called = false
    await forEachWithConcurrency([], 4, async () => {
      called = true
    })
    assert.equal(called, false)
  })

  it("starts no new call after a call rejects", async () => {
    const started = []
    await assert.rejects(
      forEachWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
        started.push(item)
        await new Promise((resolve) => setImmediate(resolve))
        if (item === 1) {
          throw new Error("failed")
        }
      }),
      /failed/,
    )
    // without the guard, the other worker would go on with 3, 4 and 5
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve))
    }
    assert.deepEqual(started, [1, 2])
  })

  it("starts every call at once for a concurrency of Infinity", async () => {
    const items = Array.from({ length: 50 }, (_, i) => i)
    const run = startControlled(items, Infinity)
    await run.flush()
    assert.equal(run.pending.length, 50)
    await run.resolveAll()
  })

  for (const [concurrency, expected] of [
    [2.7, 2],
    ["3", 3],
    ["abc", 1],
    [NaN, 1],
    [0, 1],
    [-1, 1],
    [undefined, 1],
  ]) {
    it(`runs ${expected} calls at the same time for a concurrency of ${concurrency}`, async () => {
      const run = startControlled([1, 2, 3, 4], concurrency)
      await run.resolveAll()
      assert.equal(run.started.length, 4)
      assert.equal(run.maxRunning(), expected)
    })
  }
})
