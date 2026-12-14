# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue: use [Report a vulnerability](https://github.com/asnider6/route-comfort/security/advisories/new) on this repository's Security tab. Include what you found, how to reproduce it, and which version or commit it affects.

You can expect an acknowledgement within a week. This is a one-person project, so a fix may take longer; you'll be kept informed.

## Scope

The Signal K plugins in `apps/` and the libraries in `packages/`. The plugins run inside a Signal K server and only fetch forecasts from Open-Meteo; they never steer the boat or write to course or autopilot paths. Problems in Signal K server itself, or in other plugins, belong with their own projects.

## Supported versions

Only the latest commit on `main` is supported; nothing is published to npm or the Signal K App Store yet.
