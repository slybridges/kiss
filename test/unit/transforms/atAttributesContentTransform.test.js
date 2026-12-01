const { describe, it, beforeEach, afterEach } = require("node:test")
const assert = require("assert/strict")
const atAttributesContentTransform = require("../../../src/transforms/atAttributesContentTransform")
const {
  createCapturingLogger,
  createMockConfig,
  createMockPage,
} = require("../../../test-utils/helpers")

describe("atAttributesContentTransform", () => {
  let config
  let context
  let options

  beforeEach(() => {
    options = {}
    config = createMockConfig({
      dirs: {
        content: "content",
      },
    })
    context = {
      site: {
        title: "Test Site",
        url: "https://example.com",
        lang: "en",
      },
      pages: {},
      _pageIndexes: null, // Will be set per test if needed
    }
  })

  describe("@data attributes", () => {
    it("should resolve @data attributes from context", () => {
      const page = createMockPage({
        title: "Page with @data:site.title",
        description: "URL is @data:site.url",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )

      assert.equal(result.title, "Page with Test Site")
      assert.equal(result.description, "URL is https://example.com")
    })

    it("should handle nested @data paths", () => {
      context.deeply = {
        nested: {
          value: "found it",
        },
      }

      const page = createMockPage({
        content: "Value: @data:deeply.nested.value",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.content, "Value: found it")
    })

    it("should handle missing @data attributes", () => {
      const page = createMockPage({
        content: "Missing: @data:nonexistent.path",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep original value on error
      assert.equal(result.content, "Missing: nonexistent.path")
    })
  })

  describe("@file attributes", () => {
    it("should resolve @file attributes to page permalinks", () => {
      const imagePage = createMockPage({
        permalink: "/images/test.jpg",
        _meta: {
          id: "./images/test.jpg",
          inputPath: "content/images/test.jpg",
        },
      })
      context.pages["./images/test.jpg"] = imagePage

      const page = createMockPage({
        image: "@file:/images/test.jpg",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.image, "/images/test.jpg")
    })

    it("should handle missing @file", () => {
      const page = createMockPage({
        image: "@file:/missing/image.jpg",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep the path part on error
      assert.equal(result.image, "/missing/image.jpg")
    })

    it("should require absolute paths for @file", () => {
      const page = createMockPage({
        image: "@file:relative/path.jpg",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep original value on error
      assert.equal(result.image, "relative/path.jpg")
    })
  })

  describe("@id attributes", () => {
    it("should resolve @id attributes to page permalinks", () => {
      const aboutPage = createMockPage({
        permalink: "/about/",
        _meta: { id: "./about" },
        id: "about",
        lang: "en",
      })
      context.pages["./about"] = aboutPage

      const page = createMockPage({
        link: "@id:about",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link, "/about/")
    })

    it("should handle @id with fallback", () => {
      const homePage = createMockPage({
        permalink: "/",
        _meta: { id: "./home" },
        id: "home",
        lang: "en",
      })
      context.pages["./home"] = homePage

      const page = createMockPage({
        link: "@id:missing:home",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link, "/")
    })

    it("should handle @id with language", () => {
      const aboutFr = createMockPage({
        permalink: "/fr/about/",
        _meta: { id: "./fr/about" },
        id: "about",
        lang: "fr",
      })
      context.pages["./fr/about"] = aboutFr

      const page = createMockPage({
        link: "@id:about::fr",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link, "/fr/about/")
    })

    it("should fallback to default language", () => {
      const aboutEn = createMockPage({
        permalink: "/about/",
        _meta: { id: "./about" },
        id: "about",
        lang: "en",
      })
      context.pages["./about"] = aboutEn
      context.site.lang = "en"

      const page = createMockPage({
        link: "@id:about",
        lang: "fr",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link, "/about/")
    })
  })

  describe("@permalink attributes", () => {
    it("should resolve @permalink attributes", () => {
      const targetPage = createMockPage({
        permalink: "/target/page/",
        _meta: { id: "./target" },
      })
      context.pages["./target"] = targetPage

      const page = createMockPage({
        ref: "@permalink:/target/page/",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.ref, "/target/page/")
    })

    it("should handle derivatives in @permalink", () => {
      const imagePage = createMockPage({
        permalink: "/images/original.jpg",
        derivatives: [
          { permalink: "/images/thumb.jpg" },
          { permalink: "/images/large.jpg" },
        ],
        _meta: { id: "./images/original" },
      })
      context.pages["./images/original"] = imagePage

      const page = createMockPage({
        thumb: "@permalink:/images/thumb.jpg",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.thumb, "/images/thumb.jpg")
    })

    it("should require @permalink to start with /", () => {
      const page = createMockPage({
        link: "@permalink:relative/path",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep original value on error
      assert.equal(result.link, "relative/path")
    })

    it("should suggest alternate permalink with/without trailing slash", () => {
      const targetPage = createMockPage({
        permalink: "/target/page/",
        _meta: { id: "./target" },
      })
      context.pages["./target"] = targetPage

      const page = createMockPage({
        link: "@permalink:/target/page",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep original value when not found but alternate exists
      assert.equal(result.link, "/target/page")
    })

    it("should handle missing @permalink", () => {
      const page = createMockPage({
        link: "@permalink:/missing/page/",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link, "/missing/page/")
    })
  })

  describe("performance optimizations", () => {
    it("should skip processing if no @ symbols", () => {
      const page = createMockPage({
        title: "No attributes here",
        content: "Just plain text",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )

      // Should return unchanged
      assert.equal(result, page)
      assert.equal(result.title, "No attributes here")
      assert.equal(result.content, "Just plain text")
    })

    it("should skip processing if @ present but no valid attributes", () => {
      const page = createMockPage({
        title: "Contact us at admin@example.com",
        content: "Email: support@test.org",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )

      // Should return unchanged (email addresses don't match attribute pattern)
      assert.equal(result, page)
      assert.equal(result.title, "Contact us at admin@example.com")
      assert.equal(result.content, "Email: support@test.org")
    })

    it("should handle multiple identical attributes efficiently", () => {
      const aboutPage = createMockPage({
        permalink: "/about/",
        _meta: { id: "./about" },
        id: "about",
        lang: "en",
      })
      context.pages["./about"] = aboutPage

      const page = createMockPage({
        link1: "@id:about",
        link2: "@id:about",
        link3: "@id:about",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link1, "/about/")
      assert.equal(result.link2, "/about/")
      assert.equal(result.link3, "/about/")
    })
  })

  describe("with indexes", () => {
    beforeEach(() => {
      context._pageIndexes = {
        byPermalink: new Map(),
        byInputPath: new Map(),
        byIdAndLang: new Map(),
        byDerivative: new Map(),
      }
    })

    it("should use indexes for faster lookups", () => {
      const aboutPage = createMockPage({
        permalink: "/about/",
        _meta: {
          id: "./about",
          inputPath: "content/about.md",
        },
        id: "about",
        lang: "en",
      })

      context.pages["./about"] = aboutPage
      context._pageIndexes.byPermalink.set("/about/", aboutPage)
      context._pageIndexes.byInputPath.set("content/about.md", aboutPage)
      context._pageIndexes.byIdAndLang.set("about:en", aboutPage)

      const page = createMockPage({
        link1: "@permalink:/about/",
        link2: "@file:/about.md",
        link3: "@id:about",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.link1, "/about/")
      assert.equal(result.link2, "/about/")
      assert.equal(result.link3, "/about/")
    })

    it("should use byDerivative index for derivative permalinks", () => {
      const imagePage = createMockPage({
        permalink: "/images/original.jpg",
        derivatives: [
          { permalink: "/images/thumb.jpg" },
          { permalink: "/images/large.jpg" },
        ],
        _meta: { id: "./images/original" },
      })

      context.pages["./images/original"] = imagePage
      context._pageIndexes.byPermalink.set("/images/original.jpg", imagePage)
      context._pageIndexes.byDerivative.set("/images/thumb.jpg", imagePage)
      context._pageIndexes.byDerivative.set("/images/large.jpg", imagePage)

      const page = createMockPage({
        thumb: "@permalink:/images/thumb.jpg",
        large: "@permalink:/images/large.jpg",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.thumb, "/images/thumb.jpg")
      assert.equal(result.large, "/images/large.jpg")
    })
  })

  describe("error handling", () => {
    it("should handle pages marked as excludeFromWrite", () => {
      const draftPage = createMockPage({
        permalink: "/draft/",
        excludeFromWrite: true,
        _meta: { id: "./draft" },
      })
      context.pages["./draft"] = draftPage

      const page = createMockPage({
        link: "@permalink:/draft/",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep original value
      assert.equal(result.link, "/draft/")
    })

    it("should handle page missing required attribute", () => {
      const brokenPage = createMockPage({
        _meta: { id: "./broken" },
        id: "broken",
        lang: "en",
      })
      // Explicitly remove permalink to test missing attribute error
      delete brokenPage.permalink
      context.pages["./broken"] = brokenPage

      const page = createMockPage({
        link: "@id:broken",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep original value on error
      assert.equal(result.link, "broken")
    })

    it("should handle @id fallback not found", () => {
      const page = createMockPage({
        link: "@id:missing:alsomissing",
        lang: "en",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep the id part
      assert.equal(result.link, "missing:alsomissing")
    })

    it("should handle @id not found in current language", () => {
      const page = createMockPage({
        link: "@id:nonexistent",
        lang: "fr",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep the id part
      assert.equal(result.link, "nonexistent")
    })

    it("should handle unknown @attribute types", () => {
      const page = createMockPage({
        unknown: "@unknown:value",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      // Should keep the value part
      assert.equal(result.unknown, "value")
    })

    it("should handle complex nested structures", () => {
      const page = createMockPage({
        nested: {
          deep: {
            attr: "@data:site.url",
          },
          array: [{ item: "@data:site.title" }, "@data:site.lang"],
        },
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.nested.deep.attr, "https://example.com")
      assert.equal(result.nested.array[0].item, "Test Site")
      assert.equal(result.nested.array[1], "en")
    })
  })

  describe("JSON safety", () => {
    it("should handle special characters in replacements", () => {
      context.site.title = 'Site with "quotes" and \\ backslashes'

      const page = createMockPage({
        title: "@data:site.title",
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.title, 'Site with "quotes" and \\ backslashes')
    })

    it("should preserve functions in an attribute that has @attributes", () => {
      const testFunc = () => "test"
      const page = createMockPage({
        seo: { title: "@data:site.title", myFunction: testFunc },
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.seo.title, "Test Site")
      assert.equal(result.seo.myFunction, testFunc)
    })

    it("should preserve dates and undefined in attributes that have @attributes", () => {
      const testDate = new Date("2024-01-01")
      const otherDate = new Date("2025-01-01")
      const page = createMockPage({
        seo: { title: "@data:site.title", date: testDate, empty: undefined },
        nav: { link: "@data:site.url", date: otherDate },
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )
      assert.equal(result.seo.title, "Test Site")
      assert.equal(result.seo.date, testDate)
      assert.ok("empty" in result.seo)
      assert.equal(result.seo.empty, undefined)
      // each attribute restores its own special values
      assert.equal(result.nav.link, "https://example.com")
      assert.equal(result.nav.date, otherDate)
    })
  })

  describe("in-place update", () => {
    it("updates the page in place and keeps the values that have no @attribute", () => {
      const keep = { x: 1 }
      const contact = { email: "a@b.com" }
      const shared = { link: "@data:site.url" }
      const created = new Date("2024-01-01")
      const fn = () => 1
      const page = createMockPage({
        title: "@data:site.title",
        keep,
        contact,
        nav: shared,
        created,
        fn,
        nothing: null,
        _meta: { id: "./test" },
      })

      const result = atAttributesContentTransform(
        page,
        options,
        config,
        context,
      )

      // page indexes and collections hold the page object: they see the result
      assert.equal(result, page)
      assert.equal(page.title, "Test Site")
      assert.equal(page.keep, keep)
      assert.equal(page.contact, contact)
      assert.equal(page.created, created)
      assert.equal(page.fn, fn)
      assert.equal(page.nothing, null)
      // a value shared with other pages is not changed
      assert.equal(shared.link, "@data:site.url")
      assert.equal(page.nav.link, "https://example.com")
    })

    it("skips a top-level object whose toJSON() returns undefined", () => {
      const odd = { toJSON: () => undefined }
      const page = createMockPage({
        odd,
        title: "@data:site.title",
        _meta: { id: "./test" },
      })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.odd, odd)
      assert.equal(page.title, "Test Site")
    })

    it("resolves @attributes in top-level class instances", () => {
      class Cta {
        constructor() {
          this.url = "@data:site.url"
        }
      }
      const page = createMockPage({ cta: new Cta(), _meta: { id: "./test" } })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.cta.url, "https://example.com")
    })

    it("does not replace the start of a longer @attribute", () => {
      context.pages["./home"] = createMockPage({
        permalink: "/home/",
        _meta: { id: "./home" },
        id: "home",
        lang: "en",
      })
      context.pages["./homepage"] = createMockPage({
        permalink: "/homepage/",
        _meta: { id: "./homepage" },
        id: "homepage",
        lang: "en",
      })
      const page = createMockPage({
        links: "@id:home and @id:homepage",
        lang: "en",
        _meta: { id: "./test" },
      })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.links, "/home/ and /homepage/")
    })
  })

  describe("@data value types", () => {
    let originalLogger
    let captured

    beforeEach(() => {
      originalLogger = global.logger
      const capturing = createCapturingLogger()
      global.logger = capturing.logger
      captured = capturing.captured
    })

    afterEach(() => {
      global.logger = originalLogger
    })

    it("writes numbers, booleans and dates as text", () => {
      context.site.year = 2026
      context.site.open = true
      context.site.built = new Date("2024-01-01T00:00:00.000Z")
      const page = createMockPage({
        footer: "© @data:site.year @data:site.open @data:site.built",
        _meta: { id: "./test" },
      })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.footer, "© 2026 true 2024-01-01T00:00:00.000Z")
      assert.equal(captured.error.length, 0)
    })

    it("logs an error for a value that holds an @attribute, and does not resolve it", () => {
      context.site.link = "@id:home"
      const page = createMockPage({
        footer: "see @data:site.link",
        _meta: { id: "./test" },
      })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.footer, "see @id:home")
      assert.equal(captured.error.length, 1)
      assert.match(captured.error[0][0], /Nested @attributes/)
    })

    it("does not log an error for text that is not an @attribute", () => {
      context.site.help = "Write @id: then the page id, or ops@host:8080"
      const page = createMockPage({
        footer: "@data:site.help",
        _meta: { id: "./test" },
      })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.footer, "Write @id: then the page id, or ops@host:8080")
      assert.equal(captured.error.length, 0)
    })

    it("logs an error for a page reference whose permalink is not text", () => {
      context.pages["./about"] = createMockPage({
        permalink: () => "/about/",
        _meta: { id: "./about" },
        id: "about",
        lang: "en",
      })
      const page = createMockPage({
        link: "@id:about",
        lang: "en",
        _meta: { id: "./test" },
      })

      atAttributesContentTransform(page, options, config, context)

      assert.equal(page.link, "about")
      assert.equal(captured.error.length, 1)
      assert.match(captured.error[0][0], /type 'function'/)
    })

    for (const [type, value] of [
      ["object", { a: 1 }],
      ["null", null],
      ["function", () => 1],
      ["invalid date", new Date("nope")],
    ]) {
      it(`logs an error for a value of type ${type} and keeps the path`, () => {
        context.site.value = value
        const page = createMockPage({
          seo: { value: "@data:site.value" },
          _meta: { id: "./test" },
        })

        atAttributesContentTransform(page, options, config, context)

        assert.equal(page.seo.value, "site.value")
        assert.equal(captured.error.length, 1)
        assert.match(captured.error[0][0], new RegExp(`type '${type}'`))
      })
    }
  })
})
