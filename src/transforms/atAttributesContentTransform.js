const _ = require("lodash")
const path = require("path")

const {
  AT_GENERIC_ATTRIBUTE_REGEX,
  jsonSafeStringify,
  jsonSafeParse,
} = require("../helpers")

// same @attributes as AT_GENERIC_ATTRIBUTE_REGEX, in its own regex, so that
// testing a resolved value never depends on the lastIndex of the shared one
const NESTED_AT_ATTRIBUTE_REGEX = new RegExp(
  AT_GENERIC_ATTRIBUTE_REGEX.source,
  "g",
)

/**
 * Transform that finds and resolves @attributes in page content.
 *
 * PERFORMANCE OPTIMIZATION HISTORY:
 * v1: Recursive object traversal - O(n*m*p) where n=pages, m=properties, p=depth
 * v2: JSON string manipulation - 4-5x faster on large sites
 * v3: Added centralized indexing with direct Map access - 7x faster
 * v4: Per top-level attribute, page updated in place - much less memory on
 *     large sites, and single-pass replacement
 *
 * CURRENT APPROACH:
 * Instead of recursively traversing every property of every page object,
 * we use JSON string manipulation combined with direct index lookups:
 *
 * 1. Convert each top-level attribute that can hold an @attribute to a JSON
 *    string - O(m)
 * 2. Replace all @attributes in a single regex pass of each string. The
 *    callback resolves each unique @attribute once, using direct Map
 *    lookups - O(s + a) where s=string length, a=unique attributes
 * 3. Parse back only the attributes that changed, and assign them to the
 *    same page object - O(m)
 * A resolved value is not searched again for @attributes: nested
 * @attributes are not supported, and are logged as errors.
 *
 * MEMORY NOTE:
 * - Do not go back to converting the whole page and returning a new object.
 *   Page indexes and collections hold the page object, so they would keep the
 *   old copy of every page in memory. And parsing back values that did not
 *   change makes new copies of strings that pages share (e.g. cascaded data).
 * - Only top-level attributes are replaced, so nested values stay shared
 *   between pages: transforms that run after this one must not change them in
 *   place. A page object held by another page stays shared only if it was
 *   transformed first. If not, the holder gets its own copy, resolved for the
 *   holder (lang, relative paths).
 *
 * FURTHER PERFORMANCE NOTE:
 * We use DIRECT Map.get() calls instead of helper  findPageBy* functions. This is intentional!
 * For sites with ~1M attribute lookups, wrapper function overhead is significant.
 * Each resolver uses context._pageIndexes?.byXXX?.get(key) directly.
 * DO NOT refactor to use helper functions without benchmarking first.
 */

const atAttributesContentTransform = (page, options, config, context) => {
  // PERFORMANCE OPTIMIZATION:
  // Create inline lookup helpers that use indexes when available, fallback when not.
  // These are defined INSIDE the transform to be inlined by V8's optimizer.
  // DO NOT move to external functions - adds measurable overhead at scale!
  const hasIndexes = !!context._pageIndexes
  const pages = context.pages

  // Inline helper for permalink lookups - most common type
  const findByPermalink = hasIndexes
    ? (permalink) => {
        // Check both main permalinks and derivative permalinks
        const page = context._pageIndexes.byPermalink.get(permalink)
        if (page) return page
        return context._pageIndexes.byDerivative.get(permalink)
      }
    : (permalink) =>
        Object.values(pages).find(
          (p) =>
            p.permalink === permalink ||
            p.derivatives?.find((d) => d.permalink === permalink),
        )

  // Inline helper for input path lookups
  const findByInputPath = hasIndexes
    ? (path) => context._pageIndexes.byInputPath.get(path)
    : (path) => Object.values(pages).find((p) => p._meta?.inputPath === path)

  // Inline helper for ID+lang lookups
  const findByIdAndLang = hasIndexes
    ? (id, lang) => context._pageIndexes.byIdAndLang.get(`${id}:${lang}`)
    : (id, lang) =>
        Object.values(pages).find((p) => p.id === id && p.lang === lang)

  const resolvers = [
    { key: "data", handler: dataAttributeResolver },
    { key: "file", handler: fileAttributeResolver, pageAttribute: "permalink" },
    { key: "id", handler: idAttributeResolver, pageAttribute: "permalink" },
    {
      key: "permalink",
      handler: permalinkAttributeResolver,
      pageAttribute: "permalink",
    },
  ]

  // Returns the text that replaces an @attribute. On error, the value without
  // its @attribute: prefix.
  const resolve = (attribute, value) => {
    // Find the appropriate resolver for this attribute type
    const resolver = resolvers.find((r) => r.key === attribute)
    if (!resolver) {
      global.logger.error(
        `Page '${page._meta.id}': unknown @attribute '${attribute}'`,
      )
      return value
    }

    // Resolve the attribute using the appropriate handler
    // Pass the inline lookup helpers for use by resolvers
    const [result, error] = resolver.handler(value, page, config, context, {
      findByPermalink,
      findByInputPath,
      findByIdAndLang,
    })
    if (error) {
      global.logger.error(`Page '${page._meta.id}': ${error}`)
      return value
    }

    // Handle page references vs direct values
    let resolved = result
    if (resolver.pageAttribute) {
      // Result is a page object - extract the requested attribute
      if (result.excludeFromWrite) {
        global.logger.error(
          `Page '${page._meta.id}': @${attribute} resolved '${value}' but page is marked as excludeFromWrite`,
        )
        return value
      }
      resolved = result[resolver.pageAttribute]
      if (!resolved) {
        global.logger.error(
          `Page '${page._meta.id}': @${attribute} resolved '${value}' but page is missing attribute '${resolver.pageAttribute}'`,
        )
        return value
      }
    }
    // The resolved value is written inside a string
    if (resolved instanceof Date && !isNaN(resolved)) {
      return resolved.toJSON()
    }
    if (["string", "number", "boolean", "bigint"].includes(typeof resolved)) {
      return String(resolved)
    }
    const type =
      resolved instanceof Date
        ? "invalid date"
        : resolved === null
          ? "null"
          : typeof resolved
    global.logger.error(
      `Page '${page._meta.id}': @${attribute} resolved '${value}' to a value of type '${type}'. Expected a string, a number, a boolean or a date.`,
    )
    return value
  }

  // Resolve each unique @attribute only once, and keep its replacement text
  // escaped for JSON (quotes, newlines, etc.), without the surrounding quotes
  const replacements = new Map()
  const replace = (fullMatch, attribute, value) => {
    if (!replacements.has(fullMatch)) {
      const text = JSON.stringify(resolve(attribute, value)).slice(1, -1)
      // test the text exactly as it is written in the JSON string, for
      // @attributes of a type that would be resolved (not e.g. user@host:8080)
      const nested = [...text.matchAll(NESTED_AT_ATTRIBUTE_REGEX)]
      if (nested.some(([, type]) => resolvers.some((r) => r.key === type))) {
        global.logger.error(
          `Page '${page._meta.id}': ${fullMatch} resolved to a value that holds an @attribute. Nested @attributes are not resolved.`,
        )
      }
      replacements.set(fullMatch, text)
    }
    return replacements.get(fullMatch)
  }

  // Replace the @attributes of each top-level attribute, and parse back only
  // the ones that changed (see MEMORY NOTE above)
  for (const key of Object.keys(page)) {
    const value = page[key]
    // functions, numbers, etc. can't hold @attributes
    if (typeof value !== "string" && typeof value !== "object") {
      continue
    }
    // Quick check first: JSON.stringify is much faster than jsonSafeStringify,
    // and a string check is much faster than regex. JSON.stringify returns
    // undefined for a toJSON() that returns undefined. Null and dates have no @.
    const quick = typeof value === "string" ? value : JSON.stringify(value)
    if (!quick?.includes("@")) {
      continue
    }
    const { jsonStr, specialValues } = jsonSafeStringify(value)
    const replaced = jsonStr.replace(AT_GENERIC_ATTRIBUTE_REGEX, replace)
    if (replaced !== jsonStr) {
      // jsonSafeParse restores the special values (functions, dates, undefined)
      page[key] = jsonSafeParse(replaced, specialValues)
    }
  }
  return page
}

module.exports = atAttributesContentTransform

/** Resolvers for different @attribute types */

/**
 * Resolves @data attributes by looking up values in the context object.
 * Example: @data:site.url -> context.site.url
 */

const dataAttributeResolver = (
  attributeParams,
  page,
  config,
  context,
  lookups, // eslint-disable-line no-unused-vars
) => {
  // Use lodash.get for safe nested property access
  const value = _.get(context, attributeParams)
  if (value !== undefined) {
    return [value, null]
  } else {
    return [null, `@data '${attributeParams}' attribute not found in context`]
  }
}

/**
 * Resolves @file attributes by finding pages with matching input paths.
 */
const fileAttributeResolver = (filepath, page, config, context, lookups) => {
  if (!path.isAbsolute(filepath)) {
    return [
      null,
      `@file '${filepath}' must be absolute at this point. When using @file in templates, always use absolute paths.`,
    ]
  }
  const fullPath = path.join(config.dirs.content, filepath)

  // Use inline helper - optimized by V8 to avoid function call overhead
  const pageFound = lookups.findByInputPath(fullPath)

  if (!pageFound) {
    return [null, `@file not found '${filepath}'`]
  }
  return [pageFound, null]
}

/**
 * Resolves @id attributes by finding pages with matching IDs and languages.
 * Supports fallback to default language and fallback IDs.
 *
 * Examples:
 * - @id:about -> Find 'about' page in current or default language
 * - @id:about:home -> Find 'about', fallback to 'home' if not found
 * - @id:about:home:fr -> Find 'about' in French, fallback to 'home' in French
 *
 */
const idAttributeResolver = (
  attributeParams,
  page,
  config,
  context,
  lookups,
) => {
  const defaultLang =
    _.get(context, "site.lang") || _.get(context, "site.locale[0]")
  const [id, fallback, langParam] = attributeParams.split(":")
  const isIdOnly = id && !fallback && !langParam
  let pageFound

  const lang = langParam || page.lang

  if (id) {
    pageFound = lookups.findByIdAndLang(id, lang)
    if (pageFound) {
      return [pageFound, null]
    }
  }

  // If only ID provided and not in current lang, try default language
  if (isIdOnly && lang !== defaultLang) {
    pageFound = lookups.findByIdAndLang(id, defaultLang)
    if (pageFound) {
      return [pageFound, null]
    }
    return [
      null,
      `@id '${id}' not found in lang '${lang}' nor default lang '${defaultLang}'`,
    ]
  }

  // Try fallback ID if provided
  if (fallback) {
    pageFound = lookups.findByIdAndLang(fallback, lang)
    if (pageFound) {
      return [pageFound, null]
    } else {
      return [null, `fallback @id '${fallback}' not found in lang '${lang}'`]
    }
  }
  return [null, `@id '${id}' not found in lang '${lang}'`]
}

/**
 * Resolves @permalink attributes by finding pages with exact permalink matches.
 * Also handles derivative permalinks by returning the correct permalink value.
 */
const permalinkAttributeResolver = (
  permalink,
  page,
  config,
  context,
  lookups,
  checkAlternate = true,
) => {
  const pageFound = lookups.findByPermalink(permalink)

  // permalinks must start with /
  if (!permalink.startsWith("/")) {
    return [null, `@permalink '${permalink}' must start with '/'`]
  }

  if (pageFound) {
    // If the page's permalink doesn't match what we searched for,
    // it means we found it via a derivative. Return a wrapper with the derivative permalink.
    if (pageFound.permalink !== permalink) {
      return [{ ...pageFound, permalink }, null]
    }
    return [pageFound, null]
  } else if (checkAlternate) {
    // if there is a trailing /, try without it and vice versa
    const altPermalink = permalink.endsWith("/")
      ? permalink.slice(0, -1)
      : permalink + "/"
    const alternate = permalinkAttributeResolver(
      altPermalink,
      page,
      config,
      context,
      lookups,
      false,
    )
    if (alternate[0]) {
      return [
        null,
        `@permalink not found '${permalink}'. Did you mean '${alternate[0].permalink}'?`,
      ]
    }
  }
  return [null, `@permalink not found '${permalink}'`]
}
