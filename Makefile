.PHONY: help verify lint typecheck build test release

VERSION ?= $(shell node -p "require('./packages/cli/package.json').version")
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
	@echo "  make release VERSION=0.5.0"
	@echo "  make release NOTES_FILE=release-notes-0.5.0.md"
	@echo "  make release DRY_RUN=1"
	@echo "  make release YES=1    - Skip the Makefile confirmation (release script still prompts unless YES is set)"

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
	@echo "Current branch: $(ORIGINAL_BRANCH)"
	@echo "Package version: $(VERSION)"
	@echo "Release tag: $(RELEASE_TAG)"
	@echo "Release notes: $(NOTES_FILE)"

	@echo "Starting release process..."

	@if [ "$(ORIGINAL_BRANCH)" != "main" ] && [ "$(ORIGINAL_BRANCH)" != "master" ]; then \
		echo "Error: Must be on main or master branch to release"; \
		echo "   Current branch: $(ORIGINAL_BRANCH)"; \
		exit 1; \
	fi

	@if [ -n "$(shell git status --porcelain)" ]; then \
		echo "Error: You have uncommitted changes"; \
		echo "   Commit or stash them before releasing"; \
		git status --short; \
		exit 1; \
	fi

	@if ! git ls-remote --heads origin $(ORIGINAL_BRANCH) | grep -q "$$(git rev-parse HEAD)"; then \
		echo "Error: $(ORIGINAL_BRANCH) is not pushed to origin or is not up to date"; \
		echo "   Push $(ORIGINAL_BRANCH) first"; \
		exit 1; \
	fi

	@if [ ! -f "$(NOTES_FILE)" ]; then \
		echo "Error: Release notes file not found: $(NOTES_FILE)"; \
		echo "   Create it or set NOTES_FILE=path/to/notes.md"; \
		exit 1; \
	fi

	@if git rev-parse -q --verify "refs/tags/$(RELEASE_TAG)" >/dev/null; then \
		echo "Error: Git tag $(RELEASE_TAG) already exists locally"; \
		exit 1; \
	fi

	@if git ls-remote --tags origin "refs/tags/$(RELEASE_TAG)" | grep -q "$(RELEASE_TAG)"; then \
		echo "Error: Git tag $(RELEASE_TAG) already exists on origin"; \
		exit 1; \
	fi

	@if npm view astroidal@$(VERSION) version >/dev/null 2>&1; then \
		echo "Error: astroidal@$(VERSION) is already published on npm"; \
		exit 1; \
	fi

	@if [ "$(DRY_RUN)" = "1" ]; then \
		echo "Dry run: verify gate, then print release steps"; \
		$(MAKE) verify; \
		npm run release -- $(VERSION) --dry-run --notes-file $(NOTES_FILE) --skip-lint --skip-tests \
			$(if $(filter 1,$(YES)),--yes,); \
		exit 0; \
	fi

	@echo "Are you sure you want to release astroidal@$(VERSION)?"
	@echo "   This will:"
	@echo "   - Run lint, typecheck, tests, and build"
	@echo "   - Bump packages/cli to $(VERSION) if needed"
	@echo "   - Create git tag $(RELEASE_TAG) and push"
	@echo "   - Create GitHub release with $(NOTES_FILE)"
	@echo "   - Publish astroidal@$(VERSION) to npm"
	@if [ "$(YES)" != "1" ]; then \
		read -p "   Continue? (y/N): " confirm && [ "$$confirm" = "y" ] || [ "$$confirm" = "Y" ] || exit 1; \
	fi

	@$(MAKE) verify

	@echo "Running release script..."
	npm run release -- $(VERSION) --notes-file $(NOTES_FILE) --skip-lint --skip-tests \
		$(if $(filter 1,$(YES)),--yes,)

	@echo "Release completed successfully."
	@echo "Published: astroidal@$(VERSION)"
	@echo "Git tag: $(RELEASE_TAG)"
	@echo "https://www.npmjs.com/package/astroidal/v/$(VERSION)"
	@echo "https://github.com/rizqirizqi/astroidal/releases/tag/$(RELEASE_TAG)"