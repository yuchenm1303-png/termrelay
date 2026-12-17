package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	middleware2 "github.com/Wei-Shaw/sub2api/internal/server/middleware"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestCreativeMediaPresetsListApprovedRulesWithoutProviderCost(t *testing.T) {
	gin.SetMode(gin.TestMode)
	registry, video := creativePriceFixture()
	require.NoError(t, registry.Put(context.Background(), video))
	image := video
	image.ID, image.Model, image.Kind = "img-1", "image-fixture", service.CangyuanImageGeneration
	image.Options = map[string]json.RawMessage{"n": json.RawMessage("1"), "size": json.RawMessage(`"1024x1024"`)}
	image.Snapshot.Tier, image.Snapshot.UnitSalePriceUSD = "1024", "0.04"
	require.NoError(t, registry.Put(context.Background(), image))
	ref := video
	ref.ID, ref.Options = "video-ref", map[string]json.RawMessage{"first_image_url_present": json.RawMessage("true")}
	require.NoError(t, registry.Put(context.Background(), ref))
	disabled := video
	disabled.ID, disabled.Enabled = "video-off", false
	disabled.Options = map[string]json.RawMessage{"duration": json.RawMessage("10")}
	require.NoError(t, registry.Put(context.Background(), disabled))

	h := &CreativeCanvasHandler{prices: registry}
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware2.ContextKeyUser), middleware2.AuthSubject{UserID: 7})
	})
	router.GET("/presets", h.ListMediaPresets)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/presets", nil))
	require.Equal(t, http.StatusOK, w.Code)
	require.NotContains(t, w.Body.String(), "provider_cost")
	require.NotContains(t, w.Body.String(), "1.00", "provider cost must stay private")

	var body struct {
		Data struct {
			Presets []creativeMediaPreset `json:"presets"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	byID := map[string]creativeMediaPreset{}
	for _, preset := range body.Data.Presets {
		byID[preset.ID] = preset
	}
	require.Len(t, byID, 3, "disabled rules are hidden")
	require.Equal(t, "image", byID["img-1"].Kind)
	require.JSONEq(t, `"1024x1024"`, string(byID["img-1"].Options["size"]))
	require.Equal(t, "0.04000000", byID["img-1"].TotalSaleUSD)
	require.True(t, byID["video-ref"].NeedsReference)
	require.Empty(t, byID["video-ref"].Options, "reference flags are not typed options")
	require.False(t, byID["video-720p"].NeedsReference)

	unauth := gin.New()
	unauth.GET("/presets", h.ListMediaPresets)
	w = httptest.NewRecorder()
	unauth.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/presets", nil))
	require.Equal(t, http.StatusUnauthorized, w.Code)
}

func TestCreativeMediaKeyProblemExplainsEachRule(t *testing.T) {
	groupID := int64(3)
	good := func() *service.APIKey {
		return &service.APIKey{Status: service.StatusActive, GroupID: &groupID, Group: &service.Group{
			ID: groupID, Status: service.StatusActive, Platform: service.PlatformOpenAI, AllowImageGeneration: true,
		}}
	}
	require.Equal(t, "", creativeMediaKeyProblem(good(), service.CangyuanImageGeneration))
	require.Equal(t, "key_missing", creativeMediaKeyProblem(nil, service.CangyuanVideoGeneration))

	k := good()
	k.Status = "disabled"
	require.Equal(t, "key_inactive", creativeMediaKeyProblem(k, service.CangyuanVideoGeneration))
	k = good()
	k.Group.Platform = service.PlatformAnthropic
	require.Equal(t, "group_platform", creativeMediaKeyProblem(k, service.CangyuanVideoGeneration))
	k = good()
	k.Group.SubscriptionType = service.SubscriptionTypeSubscription
	require.Equal(t, "group_subscription", creativeMediaKeyProblem(k, service.CangyuanVideoGeneration))
	k = good()
	k.Group.AllowImageGeneration = false
	require.Equal(t, "group_image_disabled", creativeMediaKeyProblem(k, service.CangyuanImageGeneration))
	require.Equal(t, "", creativeMediaKeyProblem(k, service.CangyuanVideoGeneration), "image switch does not block video")
}
