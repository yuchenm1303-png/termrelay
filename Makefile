.PHONY: build build-backend build-frontend test test-backend test-frontend test-frontend-critical test-frontend-e2e

FRONTEND_CRITICAL_VITEST := \
	src/smirel/__tests__/purity.spec.ts \
	src/smirel/__tests__/api-key-card-motion.spec.ts \
	src/smirel/__tests__/async-data-reveal.spec.ts \
	src/smirel/__tests__/api-keys-latency.spec.ts \
	src/smirel/__tests__/home-seams.spec.ts \
	src/smirel/__tests__/home-aurora-subtle.spec.ts \
	src/smirel/__tests__/seo-metadata.spec.ts \
	src/smirel/__tests__/workspace-ambient.spec.ts \
	src/smirel/__tests__/admin-accounts-polish.spec.ts \
	src/smirel/__tests__/admin-channels-polish.spec.ts \
	src/smirel/__tests__/model-card-finish.spec.ts \
	src/smirel/__tests__/admin-ops-polish.spec.ts

# 一键编译前后端
build: build-backend build-frontend

# 编译后端（复用 backend/Makefile）
build-backend:
	@$(MAKE) -C backend build

# 编译前端（需要已安装依赖）
build-frontend:
	@pnpm --dir frontend run build

# 运行测试（后端 + 前端）
test: test-backend test-frontend

test-backend:
	@$(MAKE) -C backend test

# CI entry point: run the whole vitest suite. A whitelist let broken specs
# (e.g. the Cangyuan paid-POST guards) merge without ever running.
test-frontend:
	@pnpm --dir frontend run lint:check
	@pnpm --dir frontend run typecheck
	@pnpm --dir frontend exec vitest run

# Browser smoke tests against the production build with a mocked API. Needs
# a Chromium for Playwright: `pnpm --dir frontend exec playwright install chromium`.
test-frontend-e2e:
	@pnpm --dir frontend exec vite build
	@pnpm --dir frontend exec tsc -p e2e
	@pnpm --dir frontend run test:e2e

test-frontend-critical:
	@pnpm --dir frontend exec vitest run $(FRONTEND_CRITICAL_VITEST)
