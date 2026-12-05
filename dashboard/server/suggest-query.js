'use strict';

const CATEGORY_PREFIX = /^category:/i;

/**
 * The categories asked for by the repeated `prefer` query values. Each value is split on commas and trimmed; empty
 * pieces are dropped and a leading `category:` is stripped, whatever its case. Order is kept.
 * @param {string[]} values
 * @returns {string[]}
 */
function preferList(values) {
  return values
    .flatMap(value => String(value).split(','))
    .map(piece => piece.trim().replace(CATEGORY_PREFIX, '').trim())
    .filter(Boolean);
}

module.exports = { preferList };
