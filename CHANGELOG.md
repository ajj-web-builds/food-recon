# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Add an entry in every PR.

## [Unreleased]

### Fixed
- Claude workflow: gave the job token write access to contents, pull requests and issues so @claude can push its branch and open a PR; merging stays human-only.

### Added
- Starter app: home page and /api/health route.
- CI (lint, typecheck, unit, build, Playwright, Lighthouse, audit, secret scan), CodeQL, Dependabot.
- Claude Code workflow, issue and PR templates, builder rules (AGENTS.md, CLAUDE.md).
