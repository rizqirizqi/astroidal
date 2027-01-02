.PHONY: help verify lint typecheck build test release

CURRENT_VERSION := $(shell node -p "require('./packages/cli/package.json').version")
VERSION ?= $(CURRENT_VERSION)
NOTES_FILE ?= release-notes-$(VERSION).md
RELEASE_TAG := v$(VERSION)

help:
	@echo "Available commands:"
	@echo "  make release          - Verify gate, then publish astroidal to npm and GitHub (tag $(RELEASE_TAG))"
	@echo "  make verify           - Lint, typecheck, test, and build"
	@echo "  make lint             - ESLint and Prettier check"
	@echo "  make typecheck        - TypeScript check (all workspaces)"
	@echo "  make build            - Production build (CLI)"
	@echo "  make test             - CLI unit tests"
	@echo "  make help             - Show this help message"
	@echo ""
	@echo "Release options (examples):"
	@echo "  make release VERSION=0.4.3"
	@echo "  make release NOTES_FILE=release-notes-0.4.3.md"
	@echo "  make release DRY_RUN=1"
	@echo "  make release YES=1    - Skip confirmation prompt"
	@echo ""
	@echo "Release notes may stay untracked; NOTES_FILE and release-notes-*.md are ignored for the clean-tree check."

lint:
	@echo "Running lint..."
	npm run lint

typecheck:
	@echo "Running typecheck..."
	npm run check-types

build:
	@echo "Running build..."
	npm run build

test:
	@echo "Running tests..."
	npm test

verify: lint typecheck test build

release:
	$(eval ORIGINAL_BRANCH := $(shell git branch --show-current))
	@set -e; \
	VERSION="$(VERSION)"; \
	RELEASE_TAG="$(RELEASE_TAG)"; \
	NOTES_FILE="$(NOTES_FILE)"; \
	ORIGINAL_BRANCH="$(ORIGINAL_BRANCH)"; \
	DRY_RUN="$(DRY_RUN)"; \
	YES="$(YES)"; \
	RELEASE_MSG="chore(release): release $$RELEASE_TAG"; \
	\
	VERSION="$$VERSION" node -e 'const v=process.env.VERSION; const re=/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$$/; if(!re.test(v)) { console.error("Invalid version:", v); process.exit(1); }'; \
	echo "Current branch: $$ORIGINAL_BRANCH"; \
	echo "Target version: $$VERSION (package is $(CURRENT_VERSION))"; \
	echo "Release tag: $$RELEASE_TAG"; \
	echo "Release notes: $$NOTES_FILE"; \
	echo "Starting release process..."; \
	\
	if [ "$$ORIGINAL_BRANCH" != "main" ] && [ "$$ORIGINAL_BRANCH" != "master" ]; then \
		echo "Error: Must be on main or master branch to release"; \
		exit 1; \
	fi; \
	\
	notes_rel="$$NOTES_FILE"; \
	dirty=$$(git status --porcelain | while IFS= read -r line; do \
		[ -z "$$line" ] && continue; \
		path=$$(printf '%s' "$$line" | cut -c4-); \
		case "$$path" in *" -> "*) path=$${path#* -> };; esac; \
		[ "$$path" = "$$notes_rel" ] && continue; \
		case "$$path" in release-notes-*.md) continue;; esac; \
		printf '%s\n' "$$line"; \
	done); \
	if [ -n "$$dirty" ]; then \
		echo "Error: You have uncommitted changes (release notes are allowed untracked)"; \
		printf '%s\n' "$$dirty"; \
		exit 1; \
	fi; \
	\
	if ! git ls-remote --heads origin "$$ORIGINAL_BRANCH" | grep -q "$$(git rev-parse HEAD)"; then \
		echo "Error: $$ORIGINAL_BRANCH is not pushed to origin or is not up to date"; \
		exit 1; \
	fi; \
	\
	if [ ! -f "$$NOTES_FILE" ]; then \
		echo "Error: Release notes file not found: $$NOTES_FILE"; \
		exit 1; \
	fi; \
	\
	if git rev-parse -q --verify "refs/tags/$$RELEASE_TAG" >/dev/null; then \
		echo "Error: Git tag $$RELEASE_TAG already exists locally"; \
		exit 1; \
	fi; \
	\
	if git ls-remote --tags origin "refs/tags/$$RELEASE_TAG" | grep -q "$$RELEASE_TAG"; then \
		echo "Error: Git tag $$RELEASE_TAG already exists on origin"; \
		exit 1; \
	fi; \
	\
	if npm view "astroidal@$$VERSION" version >/dev/null 2>&1; then \
		echo "Error: astroidal@$$VERSION is already published on npm"; \
		exit 1; \
	fi; \
	\
	for tool in git npm gh; do \
		command -v "$$tool" >/dev/null || { echo "Error: missing $$tool"; exit 1; }; \
	done; \
	\
	if [ "$$DRY_RUN" != "1" ]; then \
		npm whoami >/dev/null || { echo "Error: Not logged in to npm (npm login)"; exit 1; }; \
		gh auth status >/dev/null 2>&1 || { echo "Error: GitHub CLI not authenticated (gh auth login)"; exit 1; }; \
	fi; \
	\
	run() { \
		if [ "$$DRY_RUN" = "1" ]; then printf '$$ %s\n' "$$*"; else "$$@"; fi; \
	}; \
	\
	if [ "$$DRY_RUN" = "1" ]; then \
		echo "Dry run: verify gate, then print release steps"; \
		$(MAKE) verify; \
		current=$$(node -p "require('./packages/cli/package.json').version"); \
		if [ "$$current" != "$$VERSION" ]; then \
			run npm version "$$VERSION" -w astroidal --no-git-tag-version; \
		fi; \
		run git add packages/cli/package.json package-lock.json; \
		run git commit -m "$$RELEASE_MSG"; \
		run git tag -a "$$RELEASE_TAG" -m "$$RELEASE_MSG"; \
		run git push origin HEAD; \
		run git push origin "$$RELEASE_TAG"; \
		run gh release create "$$RELEASE_TAG" --title "$$RELEASE_TAG" --notes-file "$$NOTES_FILE"; \
		run npm publish -w astroidal --access public; \
		echo "Dry run complete."; \
		exit 0; \
	fi; \
	\
	echo "Release astroidal@$$VERSION?"; \
	echo "  - verify (lint, typecheck, test, build)"; \
	echo "  - bump packages/cli to $$VERSION if needed"; \
	echo "  - commit, tag $$RELEASE_TAG, push"; \
	echo "  - GitHub release from $$NOTES_FILE"; \
	echo "  - npm publish"; \
	if [ "$$YES" != "1" ]; then \
		printf 'Continue? [y/N] '; \
		read -r confirm; \
		case "$$confirm" in y|Y|yes|YES) ;; *) echo "Aborted."; exit 1;; esac; \
	fi; \
	\
	$(MAKE) verify; \
	\
	current=$$(node -p "require('./packages/cli/package.json').version"); \
	if [ "$$current" != "$$VERSION" ]; then \
		npm version "$$VERSION" -w astroidal --no-git-tag-version; \
	fi; \
	git add packages/cli/package.json package-lock.json; \
	if ! git diff --staged --quiet; then \
		git commit -m "$$RELEASE_MSG"; \
	fi; \
	git tag -a "$$RELEASE_TAG" -m "$$RELEASE_MSG"; \
	git push origin HEAD; \
	git push origin "$$RELEASE_TAG"; \
	gh release create "$$RELEASE_TAG" --title "$$RELEASE_TAG" --notes-file "$$NOTES_FILE"; \
	npm publish -w astroidal --access public; \
	\
	echo ""; \
	echo "Release completed successfully."; \
	echo "Published: astroidal@$$VERSION"; \
	echo "Git tag: $$RELEASE_TAG"; \
	echo "https://www.npmjs.com/package/astroidal/v/$$VERSION"; \
	echo "https://github.com/rizqirizqi/astroidal/releases/tag/$$RELEASE_TAG"