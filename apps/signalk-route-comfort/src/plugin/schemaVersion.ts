/**
 * The stored assessment format. It lives apart from the store so the web app can check it without reaching for the filesystem.
 * 3: conditions, hazards and discomfort by kind, with the boat profile, and the sail plan per departure; no score or ranking.
 * 4: each rule's source is held once in `sources`, and an option's conditions leave out what the option already holds.
 */
export const SCHEMA_VERSION = 4;
