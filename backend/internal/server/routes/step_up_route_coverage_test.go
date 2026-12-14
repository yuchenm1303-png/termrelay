package routes

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Wei-Shaw/sub2api/internal/handler"
	adminhandler "github.com/Wei-Shaw/sub2api/internal/handler/admin"
	servermiddleware "github.com/Wei-Shaw/sub2api/internal/server/middleware"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

// stepUpProbeStatus is an otherwise unused status code so the test can tell
// "rejected by the step-up gate" apart from anything a handler might return.
const stepUpProbeStatus = 599

// Admin operations that move money, change how money is collected or split,
// mint balance, destroy accounts or change global settings must sit behind
// step-up 2FA (GOVERNANCE_CN.md §5). Removing the gate from any of these
// routes must fail this test.
func TestMoneyAndHighRiskAdminRoutesRequireStepUp(t *testing.T) {
	router := newStepUpProbeRouter(t)

	gated := []struct{ method, path string }{
		{http.MethodPost, "/api/v1/admin/users/1/balance"},
		{http.MethodDelete, "/api/v1/admin/users/1"},
		{http.MethodPut, "/api/v1/admin/settings"},
		{http.MethodPost, "/api/v1/admin/redeem-codes/generate"},
		{http.MethodPost, "/api/v1/admin/redeem-codes/create-and-redeem"},
		{http.MethodPut, "/api/v1/admin/payment/config"},
		{http.MethodPost, "/api/v1/admin/payment/orders/1/simulate-paid"},
		{http.MethodPost, "/api/v1/admin/payment/orders/1/refund"},
		{http.MethodPost, "/api/v1/admin/payment/plans"},
		{http.MethodPut, "/api/v1/admin/payment/plans/1"},
		{http.MethodDelete, "/api/v1/admin/payment/plans/1"},
		{http.MethodPost, "/api/v1/admin/payment/providers"},
		{http.MethodPut, "/api/v1/admin/payment/providers/1"},
		{http.MethodDelete, "/api/v1/admin/payment/providers/1"},
		{http.MethodPut, "/api/v1/admin/payment/revenue-split/config"},
		{http.MethodPut, "/api/v1/admin/payment/revenue-split/rules"},
		{http.MethodPost, "/api/v1/admin/payment/revenue-split/settlements/1/pay"},
	}
	for _, route := range gated {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			require.Equal(t, stepUpProbeStatus, serveStepUpProbe(router, route.method, route.path),
				"route must be wrapped by the step-up middleware")
		})
	}
}

// Read-only views must stay reachable without step-up so that enabling the
// switch does not lock administrators out of routine work.
func TestReadOnlyAdminRoutesDoNotRequireStepUp(t *testing.T) {
	router := newStepUpProbeRouter(t)

	for _, route := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/admin/users"},
		{http.MethodGet, "/api/v1/admin/settings"},
		{http.MethodGet, "/api/v1/admin/payment/orders"},
		{http.MethodGet, "/api/v1/admin/payment/config"},
	} {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			require.NotEqual(t, stepUpProbeStatus, serveStepUpProbe(router, route.method, route.path))
		})
	}
}

func newStepUpProbeRouter(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)

	pass := func(c *gin.Context) { c.Next() }
	stepUp := servermiddleware.StepUpAuthMiddleware(func(c *gin.Context) {
		c.AbortWithStatus(stepUpProbeStatus)
	})

	router := gin.New()
	// Handlers are nil-backed; recover so ungated routes report 500 instead of
	// crashing the test binary.
	router.Use(gin.Recovery())
	v1 := router.Group("/api/v1")
	handlers := &handler.Handlers{Admin: &handler.AdminHandlers{}}
	require.NotPanics(t, func() {
		RegisterAdminRoutes(v1, handlers,
			servermiddleware.AdminAuthMiddleware(pass),
			servermiddleware.AuditLogMiddleware(pass),
			stepUp, nil, nil)
		RegisterPaymentRoutes(v1,
			handler.NewPaymentHandler(nil, nil),
			handler.NewPaymentWebhookHandler(nil, nil),
			adminhandler.NewPaymentHandler(nil, nil),
			servermiddleware.JWTAuthMiddleware(pass),
			servermiddleware.AdminAuthMiddleware(pass),
			servermiddleware.AuditLogMiddleware(pass),
			stepUp,
			nil,
			servermiddleware.NewPanelRateLimiter(nil, nil),
		)
	})
	return router
}

func serveStepUpProbe(router *gin.Engine, method, path string) int {
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(method, path, nil))
	return recorder.Code
}
